import {
  buildCreateTableSql,
  buildIndexesSql,
  buildSchemaSql,
} from '../core/schemaBuilder.js';
import { MODELS, VIEWS } from './models.js';

function refreshOutdatedViews(db) {
  const vProdCols = db.prepare('PRAGMA table_info(v_productos)').all();
  if (!vProdCols.some(c => c.name === 'costo') || !vProdCols.some(c => c.name === 'custom_fields_json') || !vProdCols.some(c => c.name === 'stock_fisico')) {
    db.exec('DROP VIEW IF EXISTS v_productos');
    db.exec(buildSchemaSql([], VIEWS.filter(v => v.name === 'v_productos')));
  }
  const vPltCols = db.prepare('PRAGMA table_info(v_plantillas)').all();
  if (!vPltCols.some(c => c.name === 'imagen_url')) {
    db.exec('DROP VIEW IF EXISTS v_plantillas');
    db.exec(buildSchemaSql([], VIEWS.filter(v => v.name === 'v_plantillas')));
  }
}

function normalizeLegacyGroupPermissions(db) {
  const grupos = db.prepare('SELECT id, permisos_json FROM grupos').all();
  const updGrupo = db.prepare('UPDATE grupos SET permisos_json = ? WHERE id = ?');
  for (const g of grupos) {
    let perms;
    try { perms = JSON.parse(g.permisos_json || '[]'); } catch { continue; }
    if (!Array.isArray(perms)) continue;
    let changed = false;
    const next = [];
    const seen = new Set();
    // Scopes finos: quien ya tenía el editar/config general conserva el acceso
    // sumando los finos de su módulo (los grupos nuevos pueden omitirlos).
    const FINE_EXPANSION = {
      'tesoreria.editar': ['tesoreria.cobrar', 'tesoreria.pagar'],
      'ventas.editar': ['ventas.anular', 'comisiones.liquidar'],
      'compras.editar': ['compras.anular'],
      'inventario.editar': ['inventario.ajustar'],
      'contabilidad.editar': ['contabilidad.cerrar'],
      'rrhh.editar': ['rrhh.liquidar'],
      'sistema.config': ['canales.config', 'fiscal.config', 'sistema.importar'],
    };
    for (const p of perms) {
      for (const sub of FINE_EXPANSION[p] || []) {
        if (!seen.has(sub)) { seen.add(sub); next.push(sub); changed = true; }
      }
      if (p === 'comercial.ver') {
        for (const sub of ['contactos.ver', 'compras.ver', 'ventas.ver']) {
          if (!seen.has(sub)) { seen.add(sub); next.push(sub); }
        }
        changed = true;
      } else if (p === 'comercial.editar') {
        for (const sub of ['contactos.editar', 'compras.editar', 'ventas.editar']) {
          if (!seen.has(sub)) { seen.add(sub); next.push(sub); }
        }
        changed = true;
      } else if (!seen.has(p)) {
        seen.add(p);
        next.push(p);
      }
    }
    if (changed) updGrupo.run(JSON.stringify(next), g.id);
  }
}

function reconcileStockQuantsSchemaAndReserves(db) {
  const idxRow = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_quants_prod_ubic_lote_uniq'").get();
  if (idxRow?.sql && !idxRow.sql.includes('empresa_id')) {
    db.exec('DROP INDEX IF EXISTS idx_quants_prod_ubic_lote_uniq');
  }
  db.exec(`
    DELETE FROM stock_quants
    WHERE id NOT IN (
      SELECT MIN(id)
      FROM stock_quants
      GROUP BY empresa_id, producto_id, ubicacion_id, COALESCE(lote_id, 0), COALESCE(TRIM(lote), '')
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_quants_prod_ubic_lote_uniq
    ON stock_quants(empresa_id, producto_id, ubicacion_id, COALESCE(lote_id, 0), lote);
  `);

  db.exec(`
    UPDATE stock_quants
    SET cantidad_reservada = COALESCE((
      SELECT SUM(osl.cantidad)
      FROM operacion_stock_lineas osl
      JOIN operaciones_stock os ON os.id = osl.operacion_id
      JOIN ubicaciones u ON u.id = os.ubicacion_origen_id
      WHERE os.estado = 'Borrador'
        AND os.tipo IN ('entrega', 'remito_taller', 'traslado')
        AND u.tipo IN ('interna', 'dedicada')
        AND os.empresa_id = stock_quants.empresa_id
        AND osl.producto_id = stock_quants.producto_id
        AND os.ubicacion_origen_id = stock_quants.ubicacion_id
        AND COALESCE(TRIM(osl.lote), '') = COALESCE(TRIM(stock_quants.lote), '')
    ), 0)
  `);
}

function migrateMultiEmpresaLegacy(db) {
  const empCount = Number(db.prepare('SELECT COUNT(*) as total FROM empresas').get()?.total || 0);
  if (empCount === 0) {
    const legacy = db.prepare('SELECT * FROM empresa_config WHERE id = 1').get();
    if (legacy) {
      const empCols = new Set(db.prepare('PRAGMA table_info(empresas)').all().map(c => c.name));
      const copyCols = Object.keys(legacy).filter(k => empCols.has(k));
      if (!copyCols.includes('activa') && empCols.has('activa')) copyCols.push('activa');
      const vals = copyCols.map(k => (k === 'activa' ? 1 : legacy[k]));
      db.prepare(`INSERT INTO empresas (${copyCols.join(', ')}) VALUES (${copyCols.map(() => '?').join(', ')})`).run(...vals);
    } else {
      db.prepare('INSERT INTO empresas (id, activa) VALUES (1, 1)').run();
    }
  }
  db.exec(`
    INSERT OR IGNORE INTO usuario_empresas (usuario_id, empresa_id, es_default)
    SELECT u.id, (SELECT MIN(id) FROM empresas), 1
    FROM usuarios u
    WHERE NOT EXISTS (SELECT 1 FROM usuario_empresas ue WHERE ue.usuario_id = u.id)
  `);
}

function migrateCompositeUniqueTables(db) {
  const targets = [
    { model: MODELS.puntos_venta, expected: 'UNIQUE(empresa_id, numero)' },
    { model: MODELS.secuencias, expected: 'UNIQUE(empresa_id, codigo, punto_venta_id)' },
    { model: MODELS.diarios, expected: 'UNIQUE(empresa_id, codigo)' },
    { model: MODELS.cuentas, expected: 'UNIQUE(empresa_id, nombre)' },
    { model: MODELS.pedidos, expected: 'UNIQUE(empresa_id, pedido)' },
    { model: MODELS.ordenes_produccion, expected: 'UNIQUE(empresa_id, codigo)' },
    { model: MODELS.empleados, expected: 'UNIQUE(empresa_id, legajo)' },
  ];
  const pending = targets.filter(({ model, expected }) => {
    const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name = ?").get(model.table);
    return Boolean(row?.sql && !row.sql.includes(expected));
  });
  if (!pending.length) return;

  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('PRAGMA legacy_alter_table = ON');
  db.exec('BEGIN');
  try {
    for (const { model } of pending) {
      const oldCols = new Set(db.prepare(`PRAGMA table_info(${model.table})`).all().map(c => c.name));
      const backup = `_mig_old_${model.table}`;
      db.exec(`DROP TABLE IF EXISTS ${backup}`);
      db.exec(`ALTER TABLE ${model.table} RENAME TO ${backup}`);
      db.exec(buildCreateTableSql(model));
      const copyCols = db.prepare(`PRAGMA table_info(${model.table})`).all()
        .map(c => c.name)
        .filter(c => oldCols.has(c));
      if (copyCols.length) {
        db.exec(`INSERT INTO ${model.table} (${copyCols.join(', ')}) SELECT ${copyCols.join(', ')} FROM ${backup}`);
      }
      db.exec(`DROP TABLE ${backup}`);
      const idxSql = buildIndexesSql(model);
      if (idxSql) db.exec(idxSql);
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  } finally {
    try { db.exec('PRAGMA legacy_alter_table = OFF'); } catch { /* ignore */ }
    try { db.exec('PRAGMA foreign_keys = ON'); } catch { /* ignore */ }
  }
}

export function runSchemaDataMigrations(db) {
  db.exec("UPDATE diarios SET es_fiscal = 1 WHERE caracter = 'fiscal' AND es_fiscal = 0");
  db.exec("UPDATE contactos SET condicion_iva = 'Consumidor Final' WHERE condicion_iva = 'consumidor_final'");
  refreshOutdatedViews(db);
  normalizeLegacyGroupPermissions(db);
  reconcileStockQuantsSchemaAndReserves(db);
}

/**
 * Unicidad de numeración comercial (ventas/compras): índice único PARCIAL
 * sobre (empresa, tipo, punto de venta, número) para comprobantes numerados.
 * Si una DB histórica ya tiene duplicados, se omite el índice (no debe
 * impedir el arranque) y el pre-chequeo de los servicios sigue actuando.
 */
function ensureNumeroUnicoIndexes(db) {
  for (const tabla of ['ventas', 'compras']) {
    const dup = db.prepare(
      `SELECT 1 FROM ${tabla} WHERE numero IS NOT NULL AND TRIM(numero) <> ''
       GROUP BY empresa_id, tipo_comprobante, punto_venta, numero HAVING COUNT(*) > 1 LIMIT 1`,
    ).get();
    if (dup) {
      console.warn(`[migraciones] ${tabla}: hay números duplicados; se omite el índice único idx_${tabla}_numero_uniq.`);
      continue;
    }
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_${tabla}_numero_uniq ON ${tabla}(empresa_id, tipo_comprobante, punto_venta, numero) WHERE numero IS NOT NULL AND TRIM(numero) <> ''`);
  }
}

export function runPostSchemaMigrations(db) {
  migrateMultiEmpresaLegacy(db);
  migrateCompositeUniqueTables(db);
  ensureNumeroUnicoIndexes(db);
}
