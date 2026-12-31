import {
  buildCreateTableSql,
  buildIndexesSql,
  buildSchemaSql,
} from '../core/schemaBuilder.js';
import { MODELS, VIEWS } from './models.js';
import {
  extraerIdsMpPagoDesdeMeta,
  extraerIdsMpPreferenciaDesdeMeta,
} from '../modules/woocommerce/services/mpMeta.js';
import { BaseRepository } from '../core/BaseRepository.js';
import { ahoraSql, columnasDeTabla, existeTabla, listarTablas } from './dialect.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('MIGRACIONES');
const AHORA_SQL = ahoraSql();

/**
 * Transacción anidable para migraciones: si ya hay una transacción abierta
 * usa SAVEPOINT; si no, BEGIN IMMEDIATE. Rollback parcial sin perder el
 * trabajo previo del que llamó.
 */
function conTransaccion(db, fn) {
  if (db.isTransaction) {
    const sp = `mig_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    db.exec(`SAVEPOINT ${sp}`);
    try {
      const resultado = fn();
      db.exec(`RELEASE SAVEPOINT ${sp}`);
      return resultado;
    } catch (err) {
      try { db.exec(`ROLLBACK TO SAVEPOINT ${sp}`); } catch { /* ignore */ }
      try { db.exec(`RELEASE SAVEPOINT ${sp}`); } catch { /* ignore */ }
      throw err;
    }
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const resultado = fn();
    db.exec('COMMIT');
    return resultado;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

/**
 * Registro versionado de migraciones aplicadas (§18): qué paso corrió, cuándo
 * y en qué base (un archivo/base = un registro). Los pasos históricos se
 * registran la primera vez que corren con este código: sus guardas internas
 * de existencia los vuelven no-op en bases ya migradas.
 */
function asegurarRegistroMigraciones(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migraciones (
    id TEXT PRIMARY KEY,
    aplicada_en TEXT NOT NULL DEFAULT (${AHORA_SQL}),
    detalle TEXT DEFAULT ''
  )`);
  return db;
}

function pasoAplicado(db, id) {
  try {
    return Boolean(db.prepare('SELECT 1 FROM schema_migraciones WHERE id = ?').get(id));
  } catch {
    return false;
  }
}

function registrarPaso(db, id, detalle = '') {
  db.prepare('INSERT INTO schema_migraciones (id, detalle) VALUES (?, ?) ON CONFLICT(id) DO NOTHING')
    .run(id, String(detalle || '').slice(0, 200));
}

/**
 * Versión de esquema de la base (§18): no hay un número único porque el DDL
 * sale de los modelos declarativos (expansión aditiva en cada arranque);
 * la versión ES el conjunto de pasos registrados en `schema_migraciones`.
 * Toda base declara así su versión revisando este registro.
 */
export function versionEsquema(db) {
  const aplicadas = listarMigracionesAplicadas(db);
  const ultima = aplicadas[aplicadas.length - 1] || null;
  return {
    pasos_aplicados: aplicadas.length,
    ultimo_paso: ultima?.id || null,
    ultimo_en: ultima?.aplicada_en || null,
    pasos: aplicadas.map((p) => p.id),
  };
}

/**
 * Gate de respaldo antes de migrar (§18): en producción (o con
 * VAGNORA_REQUIRE_BACKUP_GATE=1) una base EXISTENTE no se migra sin un
 * restore drill verificado (resultado 'ok') dentro de la ventana. Bases
 * nuevas (sin tablas) no se gatean; DEMO_MODE y el bypass explícito
 * VAGNORA_SKIP_BACKUP_GATE=1 omiten el gate (emergencia documentada).
 */
export function gateRespaldoHabilitado(env = process.env) {
  if (env.VAGNORA_SKIP_BACKUP_GATE === '1') return false;
  if (env.DEMO_MODE === 'true') return false;
  return env.VAGNORA_REQUIRE_BACKUP_GATE === '1' || env.NODE_ENV === 'production';
}

export function respaldoVerificadoReciente(db, { dias = 35, ahora = new Date() } = {}) {
  if (!existeTabla(db, 'restore_drills')) return null;
  try {
    const row = db.prepare("SELECT ejecutado_en FROM restore_drills WHERE resultado = 'ok' ORDER BY ejecutado_en DESC LIMIT 1").get();
    if (!row?.ejecutado_en) return null;
    const fecha = new Date(String(row.ejecutado_en).replace(' ', 'T'));
    if (Number.isNaN(fecha.getTime())) return null;
    const edadDias = (ahora.getTime() - fecha.getTime()) / 86400000;
    return edadDias <= dias ? { ejecutado_en: row.ejecutado_en, edad_dias: Math.round(edadDias * 10) / 10 } : null;
  } catch {
    return null;
  }
}

export function verificarGateRespaldo(db, { env = process.env } = {}) {
  if (!gateRespaldoHabilitado(env)) return { omitido: true, motivo: 'gate no activo' };
  if (!existeTabla(db, 'usuarios')) return { omitido: true, motivo: 'base nueva' };
  const dias = Math.max(1, Number(env.VAGNORA_BACKUP_GATE_DIAS) || 35);
  const respaldo = respaldoVerificadoReciente(db, { dias });
  if (respaldo) return { ok: true, ...respaldo };
  throw new Error(
    `Migración bloqueada: esta base no tiene un restore drill verificado (ok) en los últimos ${dias} días. `
    + 'Hacé un respaldo y corré el ensayo de recuperación desde Seguridad operativa antes de actualizar, '
    + 'o definí VAGNORA_SKIP_BACKUP_GATE=1 para forzar el arranque (emergencia).',
  );
}

export function listarMigracionesAplicadas(db) {
  asegurarRegistroMigraciones(db);
  return db.prepare('SELECT id, aplicada_en, detalle FROM schema_migraciones ORDER BY aplicada_en ASC, id ASC').all();
}

/**
 * Ejecuta un paso con atomicidad propia (savepoint si ya hay transacción) y
 * registro. Si falla: rollback del paso, warn con el id, el arranque sigue y
 * el paso NO queda registrado (se reintenta en el próximo arranque). Si el
 * paso devuelve `false`, se considera «sin condiciones» (nada que aplicar
 * todavía) y tampoco se registra.
 */
export function ejecutarPasoMigracion(db, id, fn, { transaccional = true } = {}) {
  asegurarRegistroMigraciones(db);
  if (pasoAplicado(db, id)) return { id, estado: 'omitida' };
  const t0 = Date.now();
  try {
    const aplicar = () => {
      const resultado = fn();
      if (resultado !== false) registrarPaso(db, id);
      return resultado;
    };
    const resultado = transaccional ? conTransaccion(db, aplicar) : aplicar();
    const estado = resultado === false ? 'sin_condiciones' : 'aplicada';
    if (estado === 'aplicada') {
      log.info(`paso ${id} aplicado`, { duracion_ms: Date.now() - t0 });
    }
    return { id, estado, resultado };
  } catch (err) {
    log.warn(`paso ${id} omitido: ${err?.message || err}`, { duracion_ms: Date.now() - t0 });
    return { id, estado: 'fallida', error: String(err?.message || err) };
  }
}

function refreshOutdatedViews(db) {
  const vProdCols = columnasDeTabla(db, 'v_productos');
  if (!vProdCols.has('costo') || !vProdCols.has('costo_promedio') || !vProdCols.has('woo_backorders') || !vProdCols.has('custom_fields_json') || !vProdCols.has('stock_fisico')) {
    db.exec('DROP VIEW IF EXISTS v_productos');
    db.exec(buildSchemaSql([], VIEWS.filter(v => v.name === 'v_productos')));
  }
  const vPltCols = columnasDeTabla(db, 'v_plantillas');
  if (!vPltCols.has('imagen_url')) {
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
  const idxRow = db.prepare("SELECT indexdef AS sql FROM pg_indexes WHERE indexname = 'idx_quants_prod_ubic_lote_uniq'").get();
  if (idxRow?.sql && !idxRow.sql.includes('empresa_id')) {
    db.exec('DROP INDEX IF EXISTS idx_quants_prod_ubic_lote_uniq');
  }
  // PG exige paréntesis extra en columnas-expresión de índice.
  const exprLote = '(COALESCE(lote_id, 0))';
  db.exec(`
    DELETE FROM stock_quants
    WHERE id NOT IN (
      SELECT MIN(id)
      FROM stock_quants
      GROUP BY empresa_id, producto_id, ubicacion_id, COALESCE(lote_id, 0), COALESCE(TRIM(lote), '')
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_quants_prod_ubic_lote_uniq
    ON stock_quants(empresa_id, producto_id, ubicacion_id, ${exprLote}, lote);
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
      const empCols = columnasDeTabla(db, 'empresas');
      const copyCols = Object.keys(legacy).filter(k => empCols.has(k));
      if (!copyCols.includes('activa') && empCols.has('activa')) copyCols.push('activa');
      const vals = copyCols.map(k => (k === 'activa' ? 1 : legacy[k]));
      db.prepare(`INSERT INTO empresas (${copyCols.join(', ')}) VALUES (${copyCols.map(() => '?').join(', ')})`).run(...vals);
    } else {
      db.prepare('INSERT INTO empresas (id, activa) VALUES (1, TRUE)').run();
    }
  }
  db.exec(`
    INSERT INTO usuario_empresas (usuario_id, empresa_id, es_default)
    SELECT u.id, (SELECT MIN(id) FROM empresas), TRUE
    FROM usuarios u
    WHERE NOT EXISTS (SELECT 1 FROM usuario_empresas ue WHERE ue.usuario_id = u.id)
    ON CONFLICT(usuario_id, empresa_id) DO NOTHING
  `);
}

/**
 * Renombre pedidos→requerimientos (tablas y columnas) SIN copiar datos:
 * ALTER TABLE/COLUMN RENAME conserva filas, ids e índices, y Postgres
 * actualiza las referencias FK de las tablas vecinas. Corre ANTES de crear
 * el schema nuevo; si no, el builder crearía tablas vacías con el nombre
 * nuevo y los datos viejos quedarían huérfanos. Idempotente.
 */
export function renombrarTablasPedidosARequerimientos(db) {
  const existe = (name) => existeTabla(db, name);
  const renombrarTabla = (vieja, nueva) => {
    if (existe(vieja) && !existe(nueva)) db.exec(`ALTER TABLE "${vieja}" RENAME TO "${nueva}"`);
  };
  renombrarTabla('pedidos', 'requerimientos');
  renombrarTabla('pedido_lineas', 'requerimiento_lineas');
  renombrarTabla('pedido_insumos', 'requerimiento_insumos');
  const renombrarColumna = (tabla, vieja, nueva) => {
    if (!existe(tabla)) return;
    const cols = columnasDeTabla(db, tabla);
    if (cols.has(vieja) && !cols.has(nueva)) db.exec(`ALTER TABLE "${tabla}" RENAME COLUMN "${vieja}" TO "${nueva}"`);
  };
  renombrarColumna('requerimientos', 'pedido', 'requerimiento');
  for (const tabla of ['requerimiento_lineas', 'requerimiento_insumos', 'entregas', 'ordenes_produccion', 'crm_oportunidades']) {
    renombrarColumna(tabla, 'pedido_id', 'requerimiento_id');
  }
}

function migrateCompositeUniqueTables(db) {
  const targets = [
    { model: MODELS.puntos_venta, expected: 'UNIQUE(empresa_id, numero)' },
    { model: MODELS.secuencias, expected: 'UNIQUE(empresa_id, codigo, punto_venta_id)' },
    { model: MODELS.diarios, expected: 'UNIQUE(empresa_id, codigo)' },
    { model: MODELS.cuentas, expected: 'UNIQUE(empresa_id, nombre)' },
    { model: MODELS.requerimientos, expected: 'UNIQUE(empresa_id, requerimiento)' },
    { model: MODELS.ordenes_produccion, expected: 'UNIQUE(empresa_id, codigo)' },
    { model: MODELS.empleados, expected: 'UNIQUE(empresa_id, legajo)' },
    { model: MODELS.ubicaciones, expected: 'UNIQUE(empresa_id, codigo)' },
  ];
  const pending = targets.filter(({ model, expected }) => {
    const row = db.prepare(
      "SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid WHERE t.relname = ? AND c.contype = 'u'",
    ).all(model.table);
    const normalizar = (s) => String(s || '').replace(/\s+/g, '');
    return !row.some((r) => normalizar(r.def).includes(normalizar(expected)));
  });
  if (!pending.length) return;
  // La constraint UNIQUE faltante se agrega directo (sin rebuilds).
  for (const { model, expected } of pending) {
    const cols = /UNIQUE\(([^)]+)\)/.exec(expected)?.[1];
    if (cols) db.exec(`ALTER TABLE ${model.table} ADD CONSTRAINT uq_${model.table}_mig UNIQUE (${cols})`);
  }
}

export function runSchemaDataMigrations(db) {
  db.exec("UPDATE diarios SET es_fiscal = TRUE WHERE caracter = 'fiscal' AND es_fiscal IS NOT TRUE");
  db.exec("UPDATE contactos SET condicion_iva = 'Consumidor Final' WHERE condicion_iva = 'consumidor_final'");
  normalizeCuentasTipo(db);
  refreshOutdatedViews(db);
  normalizeLegacyGroupPermissions(db);
  try {
    // El default historico de pref_enter_envia era 0 (Enter no enviaba); el
    // comportamiento por defecto pasa a Enter envia. La marca configurada
    // distingue al que ya eligio: solo se toca a quien nunca la configuro.
    db.exec('UPDATE usuarios SET pref_enter_envia = TRUE, pref_enter_configurada = TRUE WHERE pref_enter_configurada IS NOT TRUE');
  } catch { /* la columna puede no existir todavia en bases minimas de test */ }
  reconcileStockQuantsSchemaAndReserves(db);
}

/**
 * Normaliza cuentas.tipo a los siete valores canónicos del SSOT.
 * Valores históricos fuera del set (mayúsculas, «cheques», textos libres)
 * se mapean o caen a «efectivo». Idempotente en cada arranque.
 */
function normalizeCuentasTipo(db) {
  try {
    const canonicos = new Set(['efectivo', 'caja', 'banco', 'billetera', 'cheque', 'digital', 'otro']);
    const legacy = { cheques: 'cheque' };
    const filas = db.prepare('SELECT id, tipo FROM cuentas').all();
    const upd = db.prepare('UPDATE cuentas SET tipo = ? WHERE id = ?');
    for (const fila of filas) {
      let t = String(fila.tipo ?? '').trim().toLowerCase();
      t = legacy[t] || t;
      if (!canonicos.has(t)) t = 'efectivo';
      if (t !== fila.tipo) upd.run(t, fila.id);
    }
  } catch { /* la tabla puede no existir en bases mínimas de test */ }
}

/**
 * Unicidad de numeración comercial (ventas/compras): índice único PARCIAL
 * sobre (empresa, tipo, punto de venta, número) para comprobantes numerados.
 * Si una DB histórica ya tiene duplicados, se omite el índice (no debe
 * impedir el arranque) y el pre-chequeo de los servicios sigue actuando.
 */
function ensureNumeroUnicoIndexes(db) {
  let completo = true;
  for (const tabla of ['ventas', 'compras']) {
    const dup = db.prepare(
      `SELECT 1 FROM ${tabla} WHERE numero IS NOT NULL AND TRIM(numero) <> ''
       GROUP BY empresa_id, tipo_comprobante, punto_venta, numero HAVING COUNT(*) > 1 LIMIT 1`,
    ).get();
    if (dup) {
      console.warn(`[migraciones] ${tabla}: hay números duplicados; se omite el índice único idx_${tabla}_numero_uniq.`);
      completo = false;
      continue;
    }
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_${tabla}_numero_uniq ON ${tabla}(empresa_id, tipo_comprobante, punto_venta, numero) WHERE numero IS NOT NULL AND TRIM(numero) <> ''`);
  }
  return completo;
}

/**
 * Paso 1 del mapeo producto↔tienda: puebla `vinculos_producto_tienda` desde
 * los espejos ya vinculados y desde los escalares legacy (productos/plantillas).
 * Idempotente (ON CONFLICT DO NOTHING contra la UNIQUE de producto); se registra como paso aplicado (§18).
 * La tienda de los escalares es la principal de su empresa (es_default, o la
 * primera configurada, o 0 si todavía no hay ninguna). Devuelve filas creadas.
 */
export function backfillVinculosProductoTienda(db) {
  if (!existeTabla(db, 'vinculos_producto_tienda')) return 0;
  const tiendaDefault = (tabla, aliasEmp) => `COALESCE((SELECT id FROM ${tabla} c WHERE c.empresa_id = ${aliasEmp} ORDER BY c.es_default DESC, c.id ASC LIMIT 1), 0)`;
  const colsDe = (tabla) => {
    try { return columnasDeTabla(db, tabla); } catch { return new Set(); }
  };
  const prodCols = colsDe('productos');
  const pltCols = colsDe('producto_plantillas');
  const stmts = [
    // Espejos Woo vinculados (producto_id ERP ya resuelto al importar/publicar)
    `INSERT INTO vinculos_producto_tienda (empresa_id, canal, tienda_id, producto_id, item_id, variation_id, sku_override, activo)
     SELECT empresa_id, 'woo', tienda_id, producto_id, CAST(woo_id AS TEXT), 0, '', TRUE
     FROM woo_productos WHERE producto_id IS NOT NULL AND woo_id IS NOT NULL
     ON CONFLICT(empresa_id, canal, tienda_id, producto_id) DO NOTHING`,
    // Espejos MeLi vinculados
    `INSERT INTO vinculos_producto_tienda (empresa_id, canal, tienda_id, producto_id, item_id, variation_id, sku_override, activo)
     SELECT empresa_id, 'meli', tienda_id, producto_id, meli_item_id, meli_variation_id, '', TRUE
     FROM meli_publicaciones WHERE producto_id IS NOT NULL AND meli_item_id IS NOT NULL AND meli_item_id <> ''
     ON CONFLICT(empresa_id, canal, tienda_id, producto_id) DO NOTHING`,
  ];
  // Fuentes escalares legacy: solo mientras las columnas todavía existan
  // (el retiro corre después del backfill en el mismo arranque).
  if (prodCols.has('woo_id')) {
    stmts.push(
      `INSERT INTO vinculos_producto_tienda (empresa_id, canal, tienda_id, producto_id, item_id, variation_id, sku_override, activo)
       SELECT COALESCE(p.empresa_id, 1), 'woo', ${tiendaDefault('woo_config', 'COALESCE(p.empresa_id, 1)')}, p.id, CAST(p.woo_id AS TEXT), 0, '', TRUE
       FROM productos p WHERE p.woo_id IS NOT NULL
       ON CONFLICT(empresa_id, canal, tienda_id, producto_id) DO NOTHING`,
    );
  }
  if (pltCols.has('woo_id')) {
    stmts.push(
      `INSERT INTO vinculos_producto_tienda (empresa_id, canal, tienda_id, producto_id, item_id, variation_id, sku_override, activo)
       SELECT COALESCE(p.empresa_id, 1), 'woo', ${tiendaDefault('woo_config', 'COALESCE(p.empresa_id, 1)')}, p.id, CAST(pt.woo_id AS TEXT), 0, '', TRUE
       FROM productos p JOIN producto_plantillas pt ON pt.id = p.plantilla_id
       WHERE ${prodCols.has('woo_id') ? 'p.woo_id IS NULL AND ' : ''}pt.woo_id IS NOT NULL
       ON CONFLICT(empresa_id, canal, tienda_id, producto_id) DO NOTHING`,
    );
  }
  if (pltCols.has('meli_item_id')) {
    const varExpr = prodCols.has('meli_variation_id') ? 'COALESCE(p.meli_variation_id, 0)' : '0';
    stmts.push(
      `INSERT INTO vinculos_producto_tienda (empresa_id, canal, tienda_id, producto_id, item_id, variation_id, sku_override, activo)
       SELECT COALESCE(p.empresa_id, 1), 'meli', ${tiendaDefault('meli_config', 'COALESCE(p.empresa_id, 1)')}, p.id, pt.meli_item_id, ${varExpr}, '', TRUE
       FROM productos p JOIN producto_plantillas pt ON pt.id = p.plantilla_id
       WHERE pt.meli_item_id IS NOT NULL AND pt.meli_item_id <> ''
       ON CONFLICT(empresa_id, canal, tienda_id, producto_id) DO NOTHING`,
    );
  }
  let created = 0;
  for (const sql of stmts) {
    try {
      created += db.prepare(sql).run().changes;
    } catch (err) {
      console.warn(`[migraciones] backfill vinculos_producto_tienda omitido en una fuente: ${err.message}`);
    }
  }
  return created;
}

/**
 * Paso 3 del mapeo producto↔tienda: retira las columnas escalares de
 * productos/plantillas una vez poblados los vínculos. Debe correr DESPUÉS
 * de backfillVinculosProductoTienda en el mismo arranque, para no perder
 * mapeos que solo existían en el escalar. Idempotente.
 */
export function retirarEscalaresMapeoTienda(db) {
  const objetivos = [
    ['productos', 'woo_id'],
    ['productos', 'meli_variation_id'],
    ['producto_plantillas', 'woo_id'],
    ['producto_plantillas', 'meli_item_id'],
  ];
  let retiradas = 0;
  for (const [tabla, columna] of objetivos) {
    try {
      const cols = columnasDeTabla(db, tabla);
      if (!cols.has(columna)) continue;
      db.exec(`ALTER TABLE ${tabla} DROP COLUMN ${columna}`);
      retiradas += 1;
    } catch (err) {
      console.warn(`[migraciones] retiro de escalar ${tabla}.${columna} omitido: ${err.message}`);
    }
  }
  return retiradas;
}

/**
 * Indexa los IDs de Mercado Pago que el plugin de WooCommerce deja en las
 * meta keys de la orden. Idempotente: solo completa filas sin ID indexado.
 */
export function backfillWooMercadoPagoIds(db) {
  if (!existeTabla(db, 'woo_pedidos')) return 0;
  const cols = columnasDeTabla(db, 'woo_pedidos');
  if (!cols.has('mp_payment_id') || !cols.has('mp_payment_ids_json') || !cols.has('mp_preference_ids_json')) return 0;

  const rows = db.prepare(`
    SELECT id, meta_data_json, raw_json
    FROM woo_pedidos
    WHERE COALESCE(mp_payment_id, '') = ''
      AND COALESCE(mp_preference_ids_json, '') IN ('', '[]')
      AND (
        meta_data_json LIKE '%Mercado_Pago_Payment%'
        OR meta_data_json LIKE '%Mercado_Pago_Preference%'
        OR meta_data_json LIKE '%Mercado Pago -%'
      )
  `).all();
  if (!rows.length) return 0;

  const upd = db.prepare(`
    UPDATE woo_pedidos
    SET mp_payment_id = ?,
        mp_payment_ids_json = ?,
        mp_preference_ids_json = ?,
        transaction_id = CASE WHEN transaction_id IS NULL OR TRIM(transaction_id) = '' THEN ? ELSE transaction_id END
    WHERE id = ?
  `);
  let updated = 0;
  conTransaccion(db, () => {
    for (const row of rows) {
      let meta = [];
      try { meta = JSON.parse(row.meta_data_json || '[]'); } catch { meta = []; }
      const paymentIds = extraerIdsMpPagoDesdeMeta(meta);
      const preferenceIds = extraerIdsMpPreferenciaDesdeMeta(meta);
      let transactionId = '';
      try { transactionId = String(JSON.parse(row.raw_json || '{}')?.transaction_id || ''); } catch { transactionId = ''; }
      upd.run(
        paymentIds[0] || '',
        JSON.stringify(paymentIds),
        JSON.stringify(preferenceIds),
        transactionId,
        row.id,
      );
      updated++;
    }
  });
  return updated;
}

/**
 * CCT Fase 1: puebla convenios_cct/cct_categorias desde los textos libres
 * actuales de empleados y contratos, y enlaza las FKs. Idempotente: solo
 * completa filas/convenios que faltan y FKs nulas.
 */
export function backfillCctDesdeTextos(db) {
  const hasTable = (name) => existeTabla(db, name);
  if (!hasTable('convenios_cct') || !hasTable('cct_categorias') || !hasTable('empleados')) return 0;
  const colsEmp = columnasDeTabla(db, 'empleados');
  if (!colsEmp.has('convenio_cct_id') || !colsEmp.has('convenio_cct') || !colsEmp.has('categoria_laboral')) return 0;

  const mkCodigo = (nombre) => {
    const paren = String(nombre || '').match(/\(([^)]+)\)/);
    if (paren) return paren[1].trim().toUpperCase().slice(0, 20);
    const slug = String(nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toUpperCase().slice(0, 20);
    return slug || 'CCT';
  };

  const combos = new Map();
  const filas = [
    ...db.prepare("SELECT empresa_id, convenio_cct, categoria_laboral, sueldo_basico FROM empleados WHERE TRIM(COALESCE(convenio_cct,'')) <> ''").all(),
    ...(hasTable('empleado_contratos') && columnasDeTabla(db, 'empleado_contratos').has('convenio_cct')
      ? db.prepare("SELECT empresa_id, convenio_cct, categoria_laboral, sueldo_basico FROM empleado_contratos WHERE TRIM(COALESCE(convenio_cct,'')) <> ''").all()
      : []),
  ];
  for (const r of filas) {
    const empresaId = Number(r.empresa_id || 1);
    const conv = String(r.convenio_cct || '').trim();
    const cat = String(r.categoria_laboral || '').trim() || 'Sin categoría';
    const key = `${empresaId}|${conv}|${cat}`;
    const prev = combos.get(key) || { empresaId, conv, cat, catOriginal: String(r.categoria_laboral || '').trim(), sueldo: 0 };
    prev.sueldo = Math.max(prev.sueldo, Number(r.sueldo_basico || 0));
    combos.set(key, prev);
  }
  if (!combos.size) return 0;

  let linked = 0;
  conTransaccion(db, () => {
    // Lecturas por clave e inserciones por lote vía BaseRepository (con la
    // conexión cruda del arranque, scope por empresa explícito).
    const convRepoBase = new BaseRepository({ model: MODELS.convenios_cct, db });
    const catRepoBase = new BaseRepository({ model: MODELS.cct_categorias, db });
    const convIdPorClave = new Map();
    const catIdPorClave = new Map();
    const combosPorEmpresa = new Map();
    for (const c of combos.values()) {
      if (!combosPorEmpresa.has(c.empresaId)) combosPorEmpresa.set(c.empresaId, []);
      combosPorEmpresa.get(c.empresaId).push(c);
    }
    for (const [empresaId, delEmpresa] of combosPorEmpresa) {
      const convRepo = convRepoBase.withEmpresa(empresaId);
      const catRepo = catRepoBase.withEmpresa(empresaId);
      const convsNuevos = [];
      const convsVistos = new Set();
      for (const c of delEmpresa) {
        const cKey = `${empresaId}|${c.conv}`;
        if (convIdPorClave.has(cKey) || convsVistos.has(cKey)) continue;
        convsVistos.add(cKey);
        const existente = convRepo.findBy({ nombre: c.conv });
        if (existente) convIdPorClave.set(cKey, existente.id);
        else convsNuevos.push(c);
      }
      if (convsNuevos.length) {
        const ids = convRepo.insertMany(convsNuevos.map((c) => ({
          codigo: mkCodigo(c.conv),
          nombre: c.conv,
          sindicato: c.conv.match(/\(([^)]+)\)/)?.[1]?.trim() || '',
          norma_homologatoria: '',
          codigo_afip: '',
          vigencia_desde: '',
          vigencia_hasta: '',
          activo: 1,
        })));
        convsNuevos.forEach((c, i) => convIdPorClave.set(`${empresaId}|${c.conv}`, ids[i]));
      }
      const catsNuevas = [];
      for (const c of delEmpresa) {
        const cKey = `${empresaId}|${c.conv}`;
        const catKey = `${cKey}|${c.cat}`;
        if (catIdPorClave.has(catKey)) continue;
        const convId = convIdPorClave.get(cKey);
        const existente = catRepo.query().where('convenio_id', convId).where('nombre', c.cat).where('vigencia_desde', '').first();
        if (existente) catIdPorClave.set(catKey, existente.id);
        else catsNuevas.push({ ...c, convId, catKey });
      }
      if (catsNuevas.length) {
        const ids = catRepo.insertMany(catsNuevas.map((c) => ({
          convenio_id: c.convId,
          codigo: '',
          nombre: c.cat,
          sueldo_basico: c.sueldo,
          adicionales_pct: 0,
          vigencia_desde: '',
          vigencia_hasta: '',
          activo: 1,
        })));
        catsNuevas.forEach((c, i) => catIdPorClave.set(c.catKey, ids[i]));
      }
    }
    for (const c of combos.values()) {
      c.convenioId = convIdPorClave.get(`${c.empresaId}|${c.conv}`);
      c.categoriaId = catIdPorClave.get(`${c.empresaId}|${c.conv}|${c.cat}`);
    }
    const updEmp = db.prepare('UPDATE empleados SET convenio_cct_id = ?, categoria_cct_id = ? WHERE empresa_id = ? AND TRIM(COALESCE(convenio_cct,\'\')) = ? AND TRIM(COALESCE(categoria_laboral,\'\')) = ? AND convenio_cct_id IS NULL');
    const updCon = hasTable('empleado_contratos') && columnasDeTabla(db, 'empleado_contratos').has('convenio_cct')
      ? db.prepare('UPDATE empleado_contratos SET convenio_cct_id = ?, categoria_cct_id = ? WHERE empresa_id = ? AND TRIM(COALESCE(convenio_cct,\'\')) = ? AND TRIM(COALESCE(categoria_laboral,\'\')) = ? AND convenio_cct_id IS NULL')
      : null;
    for (const c of combos.values()) {
      linked += updEmp.run(c.convenioId, c.categoriaId, c.empresaId, c.conv, c.catOriginal).changes;
      if (updCon) linked += updCon.run(c.convenioId, c.categoriaId, c.empresaId, c.conv, c.catOriginal).changes;
    }
  });
  return linked;
}

export function backfillContactoTesoreriaDesdeComprobante(db) {
  // Pagos/cobros cargados desde una compra/venta quedaron sin contacto cuando
  // el formulario rápido no lo enviaba: se deriva del comprobante origen.
  db.exec(`
    UPDATE pagos
    SET contacto_id = (SELECT contacto_id FROM compras WHERE compras.id = pagos.compra_id),
        categoria_gasto = CASE
          WHEN categoria_gasto IS NULL OR categoria_gasto = '' OR categoria_gasto = 'Gastos operativos'
          THEN 'Proveedores' ELSE categoria_gasto END
    WHERE contacto_id IS NULL AND compra_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM compras WHERE compras.id = pagos.compra_id);
    UPDATE cobros
    SET contacto_id = (SELECT contacto_id FROM ventas WHERE ventas.id = cobros.venta_id)
    WHERE contacto_id IS NULL AND venta_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM ventas WHERE ventas.id = cobros.venta_id);
  `);
}

const SEQ_ALIAS_LEGADO_A_CANONICO = Object.freeze({
  venta: 'FA-A',
  venta_b: 'FA-B',
  venta_c: 'FA-C',
  venta_x: 'FX',
  nc_venta: 'NC-A',
  nc_venta_b: 'NC-B',
  nc_venta_c: 'NC-C',
  nc_venta_x: 'NCX',
  nd_venta: 'ND-A',
  nd_venta_b: 'ND-B',
  nd_venta_c: 'ND-C',
  nd_venta_x: 'NDX',
});

const SEQ_TIPOS_EQUIVALENTES_X = Object.freeze({
  FX: { tipos: ['FX', 'INT', 'FC-X'], clase: 'factura' },
  NCX: { tipos: ['NCX', 'INT'], clase: 'nota_credito' },
  NDX: { tipos: ['NDX', 'INT'], clase: 'nota_debito' },
});

function seqNumeroFinalDe(numero) {
  const m = String(numero || '').match(/-(\d+)[^\d]*$/);
  return m ? Number(m[1]) || 0 : 0;
}

function seqPvDeNumero(numero) {
  const m = String(numero || '').match(/\b(\d{4})-\d+/);
  return m ? Number(m[1]) || 0 : 0;
}

function maxEmitidoVentasSeq(db, empresaId, codigoCanonico, pvNumero) {
  const equiv = SEQ_TIPOS_EQUIVALENTES_X[codigoCanonico];
  const tipos = equiv ? equiv.tipos : [codigoCanonico];
  const placeholders = tipos.map(() => '?').join(', ');
  const rows = db.prepare(
    `SELECT numero, punto_venta, clase_documento FROM ventas WHERE empresa_id = ? AND tipo_comprobante IN (${placeholders})`,
  ).all(empresaId, ...tipos);
  let max = 0;
  for (const r of rows) {
    if (equiv && String(r.clase_documento || '') !== equiv.clase) continue;
    const pvRow = seqPvDeNumero(r.numero) || Number(r.punto_venta || 0);
    if (pvRow && pvRow !== pvNumero) continue;
    max = Math.max(max, seqNumeroFinalDe(r.numero));
  }
  return max;
}

function maxEmitidoOperacionesSeq(db, empresaId) {
  const rows = db.prepare('SELECT numero FROM operaciones_stock WHERE empresa_id = ?').all(empresaId);
  let max = 0;
  for (const r of rows) max = Math.max(max, seqNumeroFinalDe(r.numero));
  return max;
}

// Secuencias §13 Fase 3: filas canónicas por PV con siguiente_final igual al
// máximo entre las filas legadas que mapean, las canónicas existentes y lo ya
// emitido. Las legadas y las globales canónicas quedan inactivas, no borradas.
// Idempotente: si no quedan filas legadas activas ni globales activas, no toca nada.
export function consolidarSecuenciasCanonicas(db) {
  const codigosLegados = Object.keys(SEQ_ALIAS_LEGADO_A_CANONICO);
  const placeholdersLegados = codigosLegados.map(() => '?').join(', ');
  const pendientes = db.prepare(`
    SELECT COUNT(*) AS n FROM secuencias
    WHERE activo IS TRUE AND (
      codigo IN (${placeholdersLegados})
      OR codigo = 'remito'
      OR (codigo LIKE 'cbte:%' AND punto_venta_id IS NULL AND usa_punto_venta IS TRUE)
      OR EXISTS (
        SELECT 1 FROM secuencias s
        JOIN tipos_comprobante tc ON tc.code = substr(s.codigo, 6)
        WHERE s.codigo LIKE 'cbte:%' AND tc.caracter = 'interno' AND s.activo IS TRUE
          AND (s.punto_venta_id IS NOT NULL OR s.usa_punto_venta IS TRUE)
      )
      OR EXISTS (
        SELECT 1 FROM secuencias
        WHERE codigo = 'operacion_stock' AND punto_venta_id IS NULL AND activo IS TRUE
        GROUP BY empresa_id HAVING COUNT(*) > 1
      )
    )
  `).get(...codigosLegados);
  if (!Number(pendientes?.n || 0)) return 0;

  const inversoCanonico = new Map(Object.entries(SEQ_ALIAS_LEGADO_A_CANONICO).map(([legado, canon]) => [canon, legado]));
  let consolidadas = 0;

  conTransaccion(db, () => {
    const empresas = db.prepare('SELECT id FROM empresas').all();
    const upsertSeq = db.prepare(`
      INSERT INTO secuencias (codigo, nombre, dominio, prefijo, sufijo, padding, siguiente_numero, usa_punto_venta, punto_venta_id, tipo_comprobante_code, activo, empresa_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, ?, ${AHORA_SQL}, ${AHORA_SQL})
      ON CONFLICT(empresa_id, codigo, punto_venta_id) DO UPDATE SET
        usa_punto_venta = excluded.usa_punto_venta,
        prefijo = excluded.prefijo,
        sufijo = excluded.sufijo,
        padding = excluded.padding,
        siguiente_numero = excluded.siguiente_numero,
        tipo_comprobante_code = excluded.tipo_comprobante_code,
        activo = TRUE,
        updated_at = ${AHORA_SQL}
    `);
    const insertOp = db.prepare(`
      INSERT INTO secuencias (codigo, nombre, dominio, prefijo, sufijo, padding, siguiente_numero, usa_punto_venta, punto_venta_id, tipo_comprobante_code, activo, empresa_id, created_at, updated_at)
      VALUES ('operacion_stock', ?, 'inventario', ?, ?, ?, ?, FALSE, NULL, '', TRUE, ?, ${AHORA_SQL}, ${AHORA_SQL})
    `);
    const updateOp = db.prepare(`
      UPDATE secuencias SET siguiente_numero = ?, activo = TRUE, updated_at = ${AHORA_SQL} WHERE id = ?
    `);

    for (const emp of empresas) {
      const empresaId = Number(emp.id);
      const pvs = db.prepare("SELECT id, numero FROM puntos_venta WHERE empresa_id = ? AND activo IS TRUE ORDER BY numero ASC").all(empresaId);
      if (!pvs.length) continue;
      const tipos = db.prepare("SELECT code, nombre, label, prefijo, caracter FROM tipos_comprobante WHERE activo IS TRUE AND COALESCE(usa_ventas, true) IS TRUE").all();
      const filasSeq = db.prepare('SELECT * FROM secuencias WHERE empresa_id = ?').all(empresaId);
      const porCodigoPv = (codigo, pvId) => filasSeq.find(s => s.codigo === codigo && Number(s.punto_venta_id || 0) === Number(pvId || 0)) || null;
      const globalDe = (codigo) => porCodigoPv(codigo, null);

      const codigosProcesados = new Set();
      for (const tc of tipos) {
        const canonico = `cbte:${tc.code}`;
        const legado = inversoCanonico.get(tc.code) || null;
        codigosProcesados.add(tc.code);
        if (tc.caracter === 'interno') {
          const filasInternas = filasSeq.filter(f => f.codigo === canonico || (legado && f.codigo === legado));
          const siguienteInterno = Math.max(
            1,
            ...filasInternas.map(f => Number(f.siguiente_numero || 0)),
            ...pvs.map(pv => maxEmitidoVentasSeq(db, empresaId, tc.code, Number(pv.numero)) + 1),
          );
          const principal = filasSeq.find(f => f.codigo === canonico && !f.punto_venta_id)
            || filasSeq.filter(f => f.codigo === canonico || (legado && f.codigo === legado))
              .reduce((a, b) => (Number(b.siguiente_numero || 0) > Number(a?.siguiente_numero || 0) ? b : a), null);
          if (principal) {
            db.prepare(`UPDATE secuencias SET punto_venta_id = NULL, usa_punto_venta = FALSE, siguiente_numero = ?, activo = TRUE, updated_at = ${AHORA_SQL} WHERE id = ?`)
              .run(siguienteInterno, principal.id);
            for (const extra of filasInternas) {
              if (extra.id !== principal.id) {
                db.prepare(`UPDATE secuencias SET activo = FALSE, updated_at = ${AHORA_SQL} WHERE id = ?`).run(extra.id);
              }
            }
          } else {
            db.prepare(`INSERT INTO secuencias (codigo, nombre, dominio, prefijo, sufijo, padding, siguiente_numero, usa_punto_venta, punto_venta_id, tipo_comprobante_code, activo, empresa_id, created_at, updated_at) VALUES (?, ?, 'ventas', ?, '', 8, ?, FALSE, NULL, ?, TRUE, ?, ${AHORA_SQL}, ${AHORA_SQL})`)
              .run(canonico, `Comprobante ${tc.label || tc.nombre || tc.code}`, tc.prefijo || String(tc.code).replace(/-/g, ''), siguienteInterno, tc.code, empresaId);
          }
          consolidadas += 1;
          continue;
        }
        for (const pv of pvs) {
          const filaLegacyPv = legado ? porCodigoPv(legado, pv.id) : null;
          const filaLegacyGlobal = legado ? globalDe(legado) : null;
          const filaCbtePv = porCodigoPv(canonico, pv.id);
          const filaCbteGlobal = globalDe(canonico);
          const siguienteFinal = Math.max(
            1,
            Number(filaLegacyPv?.siguiente_numero || 0),
            Number(filaLegacyGlobal?.siguiente_numero || 0),
            Number(filaCbtePv?.siguiente_numero || 0),
            Number(filaCbteGlobal?.siguiente_numero || 0),
            maxEmitidoVentasSeq(db, empresaId, tc.code, Number(pv.numero)) + 1,
          );
          const formato = filaLegacyPv || filaLegacyGlobal || filaCbtePv || filaCbteGlobal;
          upsertSeq.run(
            canonico,
            filaCbtePv?.nombre || filaCbteGlobal?.nombre || `Comprobante ${tc.label || tc.nombre || tc.code}`,
            'ventas',
            formato?.prefijo ?? (tc.prefijo || ''),
            formato?.sufijo ?? '',
            Math.max(1, Number(formato?.padding || 8)),
            siguienteFinal,
            1,
            pv.id,
            tc.code,
            empresaId,
          );
          consolidadas += 1;
        }
      }

      const filaOp = globalDe('operacion_stock');
      const filasRemito = filasSeq.filter(s => s.codigo === 'remito');
      const siguienteOp = Math.max(
        1,
        Number(filaOp?.siguiente_numero || 0),
        ...filasRemito.map(s => Number(s.siguiente_numero || 0)),
        maxEmitidoOperacionesSeq(db, empresaId) + 1,
      );
      const globalesOp = filasSeq.filter(s => s.codigo === 'operacion_stock' && !s.punto_venta_id);
      if (globalesOp.length) {
        const principalOp = globalesOp.reduce((a, b) => (Number(b.siguiente_numero || 0) > Number(a.siguiente_numero || 0) ? b : a));
        updateOp.run(siguienteOp, principalOp.id);
        for (const extra of globalesOp) {
          if (extra.id !== principalOp.id) {
            db.prepare(`UPDATE secuencias SET activo = FALSE, updated_at = ${AHORA_SQL} WHERE id = ?`).run(extra.id);
          }
        }
      } else {
        insertOp.run(
          'Operaciones de Stock',
          'STK-',
          '',
          5,
          siguienteOp,
          empresaId,
        );
      }
      consolidadas += 1;

      const desactivar = db.prepare(`UPDATE secuencias SET activo = FALSE, updated_at = ${AHORA_SQL} WHERE id = ? AND empresa_id = ? AND activo IS TRUE`);
      const idsDesactivar = new Set();
      const codigosInternos = new Set(tipos.filter(t => t.caracter === 'interno').map(t => t.code));
      for (const legado of codigosProcesados) {
        const codigoLegacy = inversoCanonico.get(legado);
        if (codigoLegacy) filasSeq.filter(s => s.codigo === codigoLegacy).forEach(s => idsDesactivar.add(s.id));
        if (!codigosInternos.has(legado)) {
          filasSeq.filter(s => s.codigo === `cbte:${legado}` && !s.punto_venta_id).forEach(s => idsDesactivar.add(s.id));
        }
      }
      filasSeq.filter(s => s.codigo === 'remito').forEach(s => idsDesactivar.add(s.id));
      for (const idDesact of idsDesactivar) {
        desactivar.run(idDesact, empresaId);
      }
    }
  });
  return consolidadas;
}

/**
 * Ajuste de PV: las series internas genéricas (compra interna, cobro, pago)
 * son de empresa, no por PV. Consolida las filas clonadas por PV en la fila
 * sin PV con el siguiente mayor, la marca usa_punto_venta = 0 y desactiva las
 * demás. De paso renombra los prefijos que colisionaban con los de venta
 * (FC/NCC/NDC) solo si todavía están con el valor viejo. Idempotente.
 */
export function ajustarSecuenciasInternasSinPv(db) {
  const internos = [
    { codigo: 'compra', prefijoNuevo: 'CCI', prefijoViejo: 'FC' },
    { codigo: 'nc_compra', prefijoNuevo: 'CNC', prefijoViejo: 'NCC' },
    { codigo: 'nd_compra', prefijoNuevo: 'CND', prefijoViejo: 'NDC' },
    { codigo: 'cobro', prefijoNuevo: null, prefijoViejo: null },
    { codigo: 'pago', prefijoNuevo: null, prefijoViejo: null },
  ];
  let ajustadas = 0;
  conTransaccion(db, () => {
    const empresas = db.prepare('SELECT id FROM empresas').all();
    for (const emp of empresas) {
      const empresaId = Number(emp.id);
      for (const { codigo, prefijoNuevo, prefijoViejo } of internos) {
        const filas = db.prepare('SELECT * FROM secuencias WHERE empresa_id = ? AND codigo = ?').all(empresaId, codigo);
        if (!filas.length) continue;
        const siguienteFinal = Math.max(1, ...filas.map(f => Number(f.siguiente_numero || 0)));
        const principal = filas.find(f => !f.punto_venta_id && Number(f.activo) !== 0)
          || filas.filter(f => Number(f.activo) !== 0)
            .reduce((a, b) => (Number(b.siguiente_numero || 0) > Number(a?.siguiente_numero || 0) ? b : a), null)
          || filas.reduce((a, b) => (Number(b.siguiente_numero || 0) > Number(a?.siguiente_numero || 0) ? b : a), null);
        if (!principal) continue;
        const prefijoFinal = (prefijoNuevo && String(principal.prefijo || '') === prefijoViejo) ? prefijoNuevo : principal.prefijo;
        const necesitaCambio = Number(principal.activo) === 0
          || principal.punto_venta_id !== null
          || Number(principal.usa_punto_venta || 0) !== 0
          || Number(principal.siguiente_numero || 0) !== siguienteFinal
          || prefijoFinal !== principal.prefijo
          || filas.some(f => f.id !== principal.id && Number(f.activo) !== 0);
        if (!necesitaCambio) continue;
        db.prepare(`UPDATE secuencias SET punto_venta_id = NULL, usa_punto_venta = FALSE, siguiente_numero = ?, prefijo = ?, activo = TRUE, updated_at = ${AHORA_SQL} WHERE id = ?`)
          .run(siguienteFinal, prefijoFinal, principal.id);
        for (const extra of filas) {
          if (extra.id !== principal.id && Number(extra.activo) !== 0) {
            db.prepare(`UPDATE secuencias SET activo = FALSE, updated_at = ${AHORA_SQL} WHERE id = ?`).run(extra.id);
          }
        }
        ajustadas += 1;
      }
    }
  });
  return ajustadas;
}

// Control permanente de la Fase 4: el siguiente_numero de cada fila canónica
// debe superar todo lo ya emitido para su tipo y PV. Devuelve los desvíos;
// una base sana devuelve lista vacía. No corrige nada.
export function verificarConsolidacionSecuencias(db) {
  const desvios = [];
  const empresas = db.prepare('SELECT id FROM empresas').all();
  const tipos = db.prepare("SELECT code, caracter FROM tipos_comprobante WHERE activo IS TRUE AND COALESCE(usa_ventas, true) IS TRUE").all();
  for (const emp of empresas) {
    const empresaId = Number(emp.id);
    const pvs = db.prepare("SELECT id, numero FROM puntos_venta WHERE empresa_id = ? AND activo IS TRUE ORDER BY numero ASC").all(empresaId);
    const filasSeq = db.prepare("SELECT codigo, punto_venta_id, siguiente_numero, activo, usa_punto_venta FROM secuencias WHERE empresa_id = ?").all(empresaId);
    for (const tc of tipos) {
      if (tc.caracter === 'interno') {
        const fila = filasSeq.find(s => s.codigo === `cbte:${tc.code}` && !s.punto_venta_id && Number(s.activo) !== 0) || null;
        const conPvActivas = filasSeq.filter(s => s.codigo === `cbte:${tc.code}` && s.punto_venta_id && Number(s.activo) !== 0);
        const maxEmitido = pvs.length
          ? Math.max(0, ...pvs.map(pv => maxEmitidoVentasSeq(db, empresaId, tc.code, Number(pv.numero))))
          : maxEmitidoVentasSeq(db, empresaId, tc.code, 0);
        if (!fila || conPvActivas.length > 0) {
          desvios.push({ empresa_id: empresaId, codigo: `cbte:${tc.code}`, punto_venta_id: null, siguiente_numero: fila ? Number(fila.siguiente_numero || 0) : null, max_emitido: maxEmitido });
        } else if (Number(fila.siguiente_numero || 0) <= maxEmitido) {
          desvios.push({ empresa_id: empresaId, codigo: `cbte:${tc.code}`, punto_venta_id: null, siguiente_numero: Number(fila.siguiente_numero || 0), max_emitido: maxEmitido });
        }
        continue;
      }
      for (const pv of pvs) {
        const fila = filasSeq.find(s => s.codigo === `cbte:${tc.code}` && Number(s.punto_venta_id || 0) === Number(pv.id) && Number(s.activo) !== 0) || null;
        const maxEmitido = maxEmitidoVentasSeq(db, empresaId, tc.code, Number(pv.numero));
        if (!fila) {
          desvios.push({ empresa_id: empresaId, codigo: `cbte:${tc.code}`, punto_venta_id: pv.id, siguiente_numero: null, max_emitido: maxEmitido });
        } else if (Number(fila.siguiente_numero || 0) <= maxEmitido) {
          desvios.push({ empresa_id: empresaId, codigo: `cbte:${tc.code}`, punto_venta_id: pv.id, siguiente_numero: Number(fila.siguiente_numero || 0), max_emitido: maxEmitido });
        }
      }
    }
    const filaOp = filasSeq.find(s => s.codigo === 'operacion_stock' && !s.punto_venta_id && Number(s.activo) !== 0) || null;
    const maxOp = maxEmitidoOperacionesSeq(db, empresaId);
    if (!filaOp || Number(filaOp.siguiente_numero || 0) <= maxOp) {
      desvios.push({ empresa_id: empresaId, codigo: 'operacion_stock', punto_venta_id: null, siguiente_numero: filaOp ? Number(filaOp.siguiente_numero || 0) : null, max_emitido: maxOp });
    }
  }
  return desvios;
}


/**
 * Normaliza cuentas totalizadoras: toda cuenta con hijas activas pasa a
 * imputable 0 y deja de recibir asientos. Si la cuenta padre tenia lineas
 * directas (o referencias desde configuracion), se crea o reutiliza una
 * hoja espejo bajo ella y se le mudan las lineas y referencias. Las tablas
 * y columnas a remapear se descubren por esquema (plan_cuenta_id,
 * cuenta_contable_id y cta_*_id de empresa_config) con identificadores
 * validados. Idempotente: en la segunda corrida la padre ya es 0 y no
 * tiene lineas directas. Devuelve la cantidad de cuentas normalizadas.
 */
export function normalizarCuentasTotalizadoras(db) {
  const hasTable = (name) => existeTabla(db, name);
  if (!hasTable('plan_cuentas')) return 0;
  const colsPlan = columnasDeTabla(db, 'plan_cuentas');
  if (!colsPlan.has('padre_id') || !colsPlan.has('imputable')) return 0;

  const identOk = (x) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(x);
  const paresRemap = [];
  const tablas = listarTablas(db);
  for (const tabla of tablas) {
    if (tabla === 'plan_cuentas' || tabla === 'sqlite_sequence' || !identOk(tabla)) continue;
    const cols = [...columnasDeTabla(db, tabla)];
    for (const col of cols) {
      if (!identOk(col)) continue;
      if (col === 'plan_cuenta_id' || col === 'cuenta_contable_id'
        || (tabla === 'empresa_config' && col.startsWith('cta_') && col.endsWith('_id'))) {
        paresRemap.push({ tabla, col });
      }
    }
  }

  const cuentas = db.prepare('SELECT * FROM plan_cuentas').all();
  const hijosPorPadre = new Map();
  for (const c of cuentas) {
    if (c.padre_id) {
      const clave = Number(c.padre_id);
      if (!hijosPorPadre.has(clave)) hijosPorPadre.set(clave, []);
      hijosPorPadre.get(clave).push(c);
    }
  }

  const hayLineas = hasTable('asiento_lineas')
    ? db.prepare('SELECT 1 FROM asiento_lineas WHERE plan_cuenta_id = ? LIMIT 1')
    : null;
  const updPlan = (sql) => db.prepare(sql);

  let normalizadas = 0;
  conTransaccion(db, () => {
    for (const padre of cuentas) {
      const hijos = (hijosPorPadre.get(Number(padre.id)) || [])
        .filter(h => Number(h.activo) !== 0);
      if (!hijos.length) continue;

      const conLineas = hayLineas ? Boolean(hayLineas.get(padre.id)) : false;
      const refs = paresRemap.filter(({ tabla, col }) => {
        try {
          return Boolean(db.prepare('SELECT 1 FROM ' + tabla + ' WHERE ' + col + ' = ? LIMIT 1').get(padre.id));
        } catch { return false; }
      });

      if (conLineas || refs.length) {
        // Destino: hijo con el mismo nombre (hoja propia ya existente) o espejo nuevo.
        let destino = hijos.find(h =>
          String(h.nombre || '').trim().toLowerCase() === String(padre.nombre || '').trim().toLowerCase()
          && Number(h.imputable) !== 0) || null;
        if (!destino) {
          let maxN = 0;
          for (const h of hijos) {
            const m = /\.(\d+)$/.exec(String(h.codigo || ''));
            if (m) maxN = Math.max(maxN, Number(m[1]));
          }
          const codigoEspejo = `${padre.codigo}.${String(maxN + 1).padStart(2, '0')}`;
          const colsIns = ['codigo', 'nombre', 'tipo', 'naturaleza', 'imputable', 'padre_id', 'activo'];
          const valsIns = [codigoEspejo, padre.nombre, padre.tipo, padre.naturaleza, 1, padre.id, 1];
          if (colsPlan.has('empresa_id')) { colsIns.push('empresa_id'); valsIns.push(padre.empresa_id ?? null); }
          if (colsPlan.has('created_at')) { colsIns.push('created_at'); valsIns.push(new Date().toISOString()); }
          const sqlIns = 'INSERT INTO plan_cuentas ('
            + colsIns.join(', ') + ') VALUES (' + colsIns.map(() => '?').join(', ') + ')';
          const filaIns = db.prepare(`${sqlIns} RETURNING id`).get(...valsIns);
          destino = filaIns ? db.prepare('SELECT * FROM plan_cuentas WHERE id = ?').get(filaIns.id) : null;
        }
        if (destino && Number(destino.id) !== Number(padre.id)) {
          for (const { tabla, col } of paresRemap) {
            db.prepare('UPDATE ' + tabla + ' SET ' + col + ' = ? WHERE ' + col + ' = ?')
              .run(destino.id, padre.id);
          }
        }
      }

      if (Number(padre.imputable) !== 0) {
        updPlan('UPDATE plan_cuentas SET imputable = FALSE WHERE id = ?').run(padre.id);
      }
      normalizadas++;
    }
  });
  return normalizadas;
}

/**
 * Integridad contable a nivel base (§25 P0): la partida doble y la
 * inalterabilidad de lo confirmado se garantizan con triggers, además de la
 * validación del servicio. Se instalan en cada arranque (`CREATE TRIGGER IF
 * NOT EXISTS`), así las bases existentes los reciben sin migración aparte.
 *   - Confirmar un asiento exige líneas y Debe = Haber (tolerancia 0,005).
 *   - Las líneas de un asiento Confirmado no cambian importes ni de asiento
 *     ni se borran (sí se permite remapear la cuenta contable sin tocar
 *     montos, p. ej. al totalizar una cuenta o crear una subcuenta MP).
 *   - Un asiento Confirmado no se borra ni vuelve a Borrador (solo a
 *     Revertido, vía contra-asiento).
 * En Postgres (§6) el equivalente es constraint/trigger diferido homólogo.
 */
export function instalarTriggersIntegridad(db) {
  // Funciones PL/pgSQL + CREATE OR REPLACE TRIGGER, mismos mensajes que el diseño original.
  db.exec(`
      CREATE OR REPLACE FUNCTION trg_fn_asiento_confirmar_balanceado() RETURNS trigger AS $fn$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM asiento_lineas WHERE asiento_id = NEW.id)
           OR ABS(COALESCE((SELECT SUM(debe) FROM asiento_lineas WHERE asiento_id = NEW.id), 0)
                - COALESCE((SELECT SUM(haber) FROM asiento_lineas WHERE asiento_id = NEW.id), 0)) > 0.005 THEN
          RAISE EXCEPTION 'Asiento desbalanceado: Debe != Haber (integridad DB)';
        END IF;
        RETURN NEW;
      END;
      $fn$ LANGUAGE plpgsql;
      CREATE OR REPLACE FUNCTION trg_fn_asiento_linea_no_editar() RETURNS trigger AS $fn$
      BEGIN
        IF (SELECT estado FROM asientos WHERE id = OLD.asiento_id) <> 'Confirmado' THEN
          RETURN NEW;
        END IF;
        IF NEW.debe IS DISTINCT FROM OLD.debe OR NEW.haber IS DISTINCT FROM OLD.haber OR NEW.asiento_id IS DISTINCT FROM OLD.asiento_id THEN
          RAISE EXCEPTION 'Asiento confirmado inalterable: revertilo para corregirlo';
        END IF;
        RETURN NEW;
      END;
      $fn$ LANGUAGE plpgsql;
      CREATE OR REPLACE FUNCTION trg_fn_asiento_linea_no_borrar() RETURNS trigger AS $fn$
      BEGIN
        IF (SELECT estado FROM asientos WHERE id = OLD.asiento_id) = 'Confirmado' THEN
          RAISE EXCEPTION 'Asiento confirmado inalterable: revertilo para corregirlo';
        END IF;
        RETURN OLD;
      END;
      $fn$ LANGUAGE plpgsql;
      CREATE OR REPLACE FUNCTION trg_fn_asiento_no_borrar_confirmado() RETURNS trigger AS $fn$
      BEGIN
        RAISE EXCEPTION 'Asiento confirmado inalterable: no se puede borrar';
      END;
      $fn$ LANGUAGE plpgsql;
      CREATE OR REPLACE FUNCTION trg_fn_asiento_no_regresar_estado() RETURNS trigger AS $fn$
      BEGIN
        RAISE EXCEPTION 'Un asiento confirmado no vuelve a Borrador: revertilo';
      END;
      $fn$ LANGUAGE plpgsql;
      CREATE OR REPLACE FUNCTION trg_fn_asiento_hash_no_editar() RETURNS trigger AS $fn$
      BEGIN
        IF NEW.hash_asiento IS DISTINCT FROM OLD.hash_asiento
           OR NEW.hash_secuencia IS DISTINCT FROM OLD.hash_secuencia
           OR NEW.hash_anterior IS DISTINCT FROM OLD.hash_anterior THEN
          RAISE EXCEPTION 'La cadena hash de un asiento confirmado es inalterable';
        END IF;
        RETURN NEW;
      END;
      $fn$ LANGUAGE plpgsql;
      CREATE OR REPLACE TRIGGER trg_asiento_confirmar_balanceado
        BEFORE UPDATE OF estado ON asientos FOR EACH ROW
        WHEN (NEW.estado = 'Confirmado' AND OLD.estado <> 'Confirmado')
        EXECUTE FUNCTION trg_fn_asiento_confirmar_balanceado();
      CREATE OR REPLACE TRIGGER trg_asiento_linea_no_editar
        BEFORE UPDATE ON asiento_lineas FOR EACH ROW
        EXECUTE FUNCTION trg_fn_asiento_linea_no_editar();
      CREATE OR REPLACE TRIGGER trg_asiento_linea_no_borrar
        BEFORE DELETE ON asiento_lineas FOR EACH ROW
        EXECUTE FUNCTION trg_fn_asiento_linea_no_borrar();
      CREATE OR REPLACE TRIGGER trg_asiento_no_borrar_confirmado
        BEFORE DELETE ON asientos FOR EACH ROW
        WHEN (OLD.estado = 'Confirmado')
        EXECUTE FUNCTION trg_fn_asiento_no_borrar_confirmado();
      CREATE OR REPLACE TRIGGER trg_asiento_no_regresar_estado
        BEFORE UPDATE OF estado ON asientos FOR EACH ROW
        WHEN (OLD.estado = 'Confirmado' AND NEW.estado NOT IN ('Confirmado', 'Revertido'))
        EXECUTE FUNCTION trg_fn_asiento_no_regresar_estado();
      CREATE OR REPLACE TRIGGER trg_asiento_hash_no_editar
        BEFORE UPDATE OF hash_asiento, hash_secuencia, hash_anterior ON asientos FOR EACH ROW
        WHEN (OLD.hash_asiento IS NOT NULL AND OLD.hash_asiento <> '')
        EXECUTE FUNCTION trg_fn_asiento_hash_no_editar();
  `);
}

/**
 * Backfill de `requerimientos.codigo`: asigna REQ-AÑO-###### según el número interno
 * vigente de cada fila y el año de su fecha (preserva identidad) y deja la secuencia
 * `requerimiento` de cada empresa lista para el año corriente (formato año activo,
 * siguiente = máximo interno + 1). Sin filas pendientes devuelve false (sin condiciones:
 * bases nuevas reciben la fila de secuencia del seed en 1).
 */
export function backfillCodigoRequerimientos(db) {
  if (!existeTabla(db, 'requerimientos')) return false;
  const colsReq = columnasDeTabla(db, 'requerimientos');
  if (!colsReq.has('codigo')) return false;
  const filas = db.prepare(
    "SELECT id, requerimiento, fecha, COALESCE(empresa_id, 1) AS empresa_id FROM requerimientos WHERE codigo IS NULL OR codigo = '' ORDER BY empresa_id, requerimiento ASC, id ASC",
  ).all();
  if (!filas.length) return false;
  const updReq = db.prepare("UPDATE requerimientos SET codigo = ? WHERE id = ?");
  const seqExistente = db.prepare(
    "SELECT id, siguiente_numero FROM secuencias WHERE codigo = 'requerimiento' AND COALESCE(empresa_id, 1) = ? AND punto_venta_id IS NULL LIMIT 1",
  );
  const insSeq = db.prepare(
    "INSERT INTO secuencias (empresa_id, codigo, nombre, dominio, prefijo, sufijo, padding, siguiente_numero, usa_punto_venta, formato_anio, anio_vigente, activo) VALUES (?, 'requerimiento', 'Requerimientos de Producción', 'produccion', 'REQ-', '', 6, ?, FALSE, TRUE, ?, TRUE)",
  );
  const updSeq = db.prepare('UPDATE secuencias SET siguiente_numero = ?, formato_anio = TRUE, anio_vigente = ? WHERE id = ?');
  const maxPorEmpresa = db.prepare("SELECT COALESCE(MAX(requerimiento), 0) AS mx FROM requerimientos WHERE COALESCE(empresa_id, 1) = ?");
  const porEmpresa = new Map();
  for (const f of filas) {
    const emp = Number(f.empresa_id || 1);
    if (!porEmpresa.has(emp)) porEmpresa.set(emp, []);
    porEmpresa.get(emp).push(f);
  }
  const anioActual = new Date().getFullYear();
  for (const [empId, rows] of porEmpresa) {
    for (const f of rows) {
      const anioFila = Number(String(f.fecha || '').slice(0, 4)) || anioActual;
      updReq.run(`REQ-${anioFila}-${String(Number(f.requerimiento || 0)).padStart(6, '0')}`, f.id);
    }
    const maxNum = Number(maxPorEmpresa.get(empId)?.mx || 0);
    const seq = seqExistente.get(empId);
    if (seq) updSeq.run(Math.max(Number(seq.siguiente_numero || 1), maxNum + 1), anioActual, seq.id);
    else insSeq.run(empId, maxNum + 1, anioActual);
  }
  return true;
}

/**
 * Activa el formato año en las secuencias operativas anuales (requerimiento,
 * orden y orden de compra) de bases existentes: la fila del seed solo se crea
 * si falta, así que sin este paso las bases viejas quedarían sin año.
 * `anio_vigente` arranca en el año corriente para no reiniciar el correlativo
 * vigente a mitad de año.
 */
export function activarFormatoAnioSecuencias(db) {
  if (!existeTabla(db, 'secuencias')) return false;
  const cols = columnasDeTabla(db, 'secuencias');
  if (!cols.has('formato_anio') || !cols.has('anio_vigente')) return false;
  const anioActual = new Date().getFullYear();
  const r = db.prepare(
    "UPDATE secuencias SET formato_anio = TRUE, anio_vigente = CASE WHEN COALESCE(anio_vigente, 0) = 0 THEN ? ELSE anio_vigente END WHERE codigo IN ('requerimiento', 'orden', 'orden_compra') AND usa_punto_venta IS NOT TRUE",
  ).run(anioActual);
  return Number(r?.changes || 0) > 0;
}

/**
 * Backfill de `centro_trabajo_id` en etapas (§29): desde la configuración de
 * etapa, luego por taller (centro tipo taller del contacto) y, para internas,
 * solo si hay un único centro interno activo por empresa. El resto queda sin
 * asignar a propósito (visible en capacidad, no imputado a ciegas).
 */
export function backfillCentroTrabajoEtapas(db) {
  if (!existeTabla(db, 'centros_trabajo') || !existeTabla(db, 'receta_etapas') || !existeTabla(db, 'orden_etapas')) return false;
  let cambios = 0;
  // centros_trabajo es catálogo compartido (sin empresa_id): el backfill no
  // segmenta por empresa, igual que el resto de los consumidores.
  const centros = db.prepare("SELECT id, tipo, contacto_id, activo FROM centros_trabajo").all();
  const centroPorTaller = new Map();
  const internos = [];
  for (const c of centros) {
    if (c.tipo === 'taller' && c.contacto_id) centroPorTaller.set(Number(c.contacto_id), Number(c.id));
    if (c.tipo === 'interno' && Number(c.activo ?? 1) === 1) internos.push(Number(c.id));
  }
  const unicoInterno = () => (internos.length === 1 ? internos[0] : null);

  if (existeTabla(db, 'etapas_config') && columnasDeTabla(db, 'etapas_config').has('centro_trabajo_id')
    && columnasDeTabla(db, 'receta_etapas').has('centro_trabajo_id')) {
    cambios += db.prepare(`
      UPDATE receta_etapas SET centro_trabajo_id = (
        SELECT ec.centro_trabajo_id FROM etapas_config ec WHERE ec.id = receta_etapas.etapa_config_id
      ) WHERE (centro_trabajo_id IS NULL OR centro_trabajo_id = 0)
        AND etapa_config_id IN (SELECT id FROM etapas_config WHERE centro_trabajo_id IS NOT NULL)
    `).run().changes || 0;
  }

  const resolverUpdate = (tabla) => db.prepare(`UPDATE ${tabla} SET centro_trabajo_id = ? WHERE id = ?`);
  if (columnasDeTabla(db, 'receta_etapas').has('centro_trabajo_id')) {
    const upd = resolverUpdate('receta_etapas');
    const filas = db.prepare("SELECT id, taller_id FROM receta_etapas WHERE centro_trabajo_id IS NULL OR centro_trabajo_id = 0").all();
    for (const f of filas) {
      const dest = (f.taller_id && centroPorTaller.get(Number(f.taller_id))) || unicoInterno();
      if (dest) cambios += upd.run(dest, f.id).changes || 0;
    }
  }
  if (columnasDeTabla(db, 'orden_etapas').has('centro_trabajo_id')) {
    const upd = resolverUpdate('orden_etapas');
    // Primero hereda de su receta; después taller; después único interno.
    if (columnasDeTabla(db, 'orden_etapas').has('receta_etapa_id')) {
      cambios += db.prepare(`
        UPDATE orden_etapas SET centro_trabajo_id = (
          SELECT re.centro_trabajo_id FROM receta_etapas re WHERE re.id = orden_etapas.receta_etapa_id
        ) WHERE (centro_trabajo_id IS NULL OR centro_trabajo_id = 0)
          AND receta_etapa_id IN (SELECT id FROM receta_etapas WHERE centro_trabajo_id IS NOT NULL)
      `).run().changes || 0;
    }
    const filas = db.prepare(`
      SELECT oe.id, oe.taller_id
      FROM orden_etapas oe
      WHERE oe.centro_trabajo_id IS NULL OR oe.centro_trabajo_id = 0
    `).all();
    for (const f of filas) {
      const dest = (f.taller_id && centroPorTaller.get(Number(f.taller_id))) || unicoInterno();
      if (dest) cambios += upd.run(dest, f.id).changes || 0;
    }
  }
  return cambios > 0;
}

/**
 * Convierte a `boolean` nativo de PG las columnas que el modelo marca
 * `boolean: true` y que en bases existentes quedaron `bigint` (eran INTEGER
 * en la era SQLite). En bases nuevas el DDL ya las crea boolean y el paso
 * solo se registra. Va primero: el resto de los pasos ya opera sobre
 * booleanos (literales `IS TRUE`, defaults `true/false`).
 */
export function convertirBooleanosNativos(db) {
  const t0 = Date.now();
  const deseadas = new Map();
  for (const model of Object.values(MODELS)) {
    if (!model?.table || !model?.fields) continue;
    for (const [name, f] of Object.entries(model.fields)) {
      if (!f.boolean) continue;
      if (!deseadas.has(model.table)) deseadas.set(model.table, []);
      deseadas.get(model.table).push([name, f]);
    }
  }
  if (!deseadas.size) return true;
  const actuales = new Map();
  for (const r of db.prepare(
    "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = current_schema()",
  ).all()) {
    actuales.set(`${r.table_name}.${r.column_name}`, String(r.data_type || '').toLowerCase());
  }
  let tablas = 0;
  let columnas = 0;
  let vistasBorradas = false;
  for (const [tabla, campos] of deseadas) {
    const pendientes = campos.filter(([name]) => {
      const tipo = actuales.get(`${tabla}.${name}`);
      return tipo && tipo !== 'boolean';
    });
    if (!pendientes.length) continue;
    if (!vistasBorradas) {
      for (const v of VIEWS) db.exec(`DROP VIEW IF EXISTS ${v.name} CASCADE`);
      vistasBorradas = true;
    }
    // Una sola pasada ALTER TABLE por tabla (evita reescribirla por cada columna)
    // y DROP DEFAULT previo para que defaults enteros 0/1 no frenen el cast.
    const dropDefs = pendientes.map(([name]) => `ALTER COLUMN "${name}" DROP DEFAULT`);
    const cambios = pendientes.map(([name]) => `ALTER COLUMN "${name}" TYPE boolean USING (COALESCE("${name}" <> 0, false))`);
    const setDefs = [];
    for (const [name, f] of pendientes) {
      if (f.default === undefined) continue;
      const def = f.default === null ? 'NULL'
        : (f.default === true || f.default === 1 || f.default === '1' || f.default === 'true') ? 'true' : 'false';
      setDefs.push(`ALTER COLUMN "${name}" SET DEFAULT ${def}`);
    }
    db.exec(`ALTER TABLE "${tabla}" ${[...dropDefs, ...cambios, ...setDefs].join(', ')}`);
    tablas += 1;
    columnas += pendientes.length;
  }
  if (columnas) {
    log.info(`booleanos_nativos_pg: ${columnas} columnas en ${tablas} tablas`, { duracion_ms: Date.now() - t0 });
  }
  return true;
}

// Track E.1 (plan de optimizacion PG): indices declarados en modelos que duplican
// exactamente un UNIQUE de la misma tabla o quedan cubiertos por su prefijo
// izquierdo. Se retiran de los modelos y este paso los baja en bases existentes.
const INDICES_REDUNDANTES = [
  'idx_adjunto_versiones_adjunto',
  'idx_indices_serie_fecha',
  'idx_legal_concursos_expediente',
  'idx_legal_libro_asientos_libro',
  'idx_logistica_config_empresa',
  'idx_taller_diligencias_contacto',
  'idx_woo_ped_globales_tienda',
  'idx_usuario_empresas_usr',
  'idx_seriales_producto',
  'idx_plt_impuestos_plt',
  'idx_presupuesto_lineas_pres',
  'idx_sellos_entidad',
  'idx_caea_periodo',
  'idx_diligencia_items_diligencia',
  'idx_mensajes_reacciones_mensaje',
  'idx_mensajes_encuesta_votos_encuesta',
];

function limpiarIndicesRedundantes(db) {
  for (const nombre of INDICES_REDUNDANTES) {
    db.exec(`DROP INDEX IF EXISTS ${nombre}`);
  }
  return true;
}

// Track E.3 (plan de optimizacion PG): las PK surrogate y las FK a PK pasan de
// bigint a integer (nunca llegan a 2^31 filas); los ids externos quedan bigint.
// Corre fuera de transaccion (miles de ALTERs): baja FKs y vistas, convierte
// las columnas todavia bigint y las recrea. Re-ejecutable ante una corrida
// interrumpida: solo convierte lo que sigue en bigint y no duplica constraints.
function convertirPksFksAInteger(db) {
  const t0 = Date.now();
  const deseadas = [];
  for (const model of Object.values(MODELS)) {
    if (!model?.table) continue;
    if (model.primaryKey !== false) deseadas.push([model.table, 'id']);
    if (model.audit) deseadas.push([model.table, 'autor_id'], [model.table, 'actualizado_por_id']);
    for (const [name, f] of Object.entries(model.fields || {})) {
      if (f.primaryKey || f.references) deseadas.push([model.table, name]);
    }
  }
  const esBigint = new Set(
    db.prepare("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema() AND data_type = 'bigint'").all()
      .map((r) => `${r.table_name}.${r.column_name}`),
  );
  const porTabla = new Map();
  let totalCols = 0;
  for (const [tabla, columna] of deseadas) {
    if (!esBigint.has(`${tabla}.${columna}`)) continue;
    if (!porTabla.has(tabla)) porTabla.set(tabla, new Set());
    if (!porTabla.get(tabla).has(columna)) {
      porTabla.get(tabla).add(columna);
      totalCols += 1;
    }
  }
  if (!totalCols) return true;

  const fks = db.prepare(
    "SELECT con.conname AS nombre, rel.relname AS tabla, pg_get_constraintdef(con.oid) AS definicion "
    + 'FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid '
    + 'JOIN pg_namespace nsp ON nsp.oid = con.connamespace '
    + "WHERE con.contype = 'f' AND nsp.nspname = current_schema()",
  ).all();
  for (const v of VIEWS) db.exec(`DROP VIEW IF EXISTS ${v.name} CASCADE`);

  const fksPorTabla = new Map();
  for (const fk of fks) {
    if (!fksPorTabla.has(fk.tabla)) fksPorTabla.set(fk.tabla, []);
    fksPorTabla.get(fk.tabla).push(fk);
  }
  for (const [tabla, lista] of fksPorTabla) {
    const drops = lista.map((fk) => `DROP CONSTRAINT IF EXISTS "${fk.nombre}"`).join(', ');
    db.exec(`ALTER TABLE "${tabla}" ${drops}`);
  }
  for (const [tabla, cols] of porTabla) {
    const alters = [...cols].map((c) => `ALTER COLUMN "${c}" TYPE integer USING "${c}"::integer`).join(', ');
    db.exec(`ALTER TABLE "${tabla}" ${alters}`);
  }
  const fksExistentes = new Set(
    db.prepare(
      'SELECT con.conname AS nombre FROM pg_constraint con '
      + 'JOIN pg_namespace nsp ON nsp.oid = con.connamespace '
      + "WHERE con.contype = 'f' AND nsp.nspname = current_schema()",
    ).all().map((r) => r.nombre),
  );
  for (const [tabla, lista] of fksPorTabla) {
    const adds = lista
      .filter((fk) => !fksExistentes.has(fk.nombre))
      .map((fk) => `ADD CONSTRAINT "${fk.nombre}" ${fk.definicion}`);
    if (adds.length) db.exec(`ALTER TABLE "${tabla}" ${adds.join(', ')}`);
  }
  db.exec(buildSchemaSql([], VIEWS));
  log.info(`pks_fks_integer: ${totalCols} columnas en ${porTabla.size} tablas, ${fks.length} FKs`, { duracion_ms: Date.now() - t0 });
  return true;
}

// Track E.2 (plan de optimizacion PG): created_at/updated_at pasan de text a
// timestamptz (8 bytes fijos en vez de 25-32). Las cadenas vacias de columnas
// NOT NULL se completan con CURRENT_TIMESTAMP antes de convertir; el resto
// usa NULLIF(col, '')::timestamptz. Fuera de transaccion (agrupado por tabla).
function convertirTimestamps(db) {
  const t0 = Date.now();
  const columnas = db.prepare(
    "SELECT c.table_name, c.column_name, c.is_nullable FROM information_schema.columns c "
    + "JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name "
    + "WHERE c.table_schema = current_schema() AND t.table_type = 'BASE TABLE' "
    + "AND c.data_type = 'text' AND c.column_name IN ('created_at', 'updated_at')",
  ).all();
  if (!columnas.length) return true;
  const porTabla = new Map();
  for (const col of columnas) {
    if (!porTabla.has(col.table_name)) porTabla.set(col.table_name, []);
    porTabla.get(col.table_name).push(col);
  }
  for (const v of VIEWS) db.exec(`DROP VIEW IF EXISTS ${v.name} CASCADE`);
  for (const [tabla, cols] of porTabla) {
    for (const col of cols) {
      if (col.is_nullable === 'NO') {
        db.exec(`UPDATE "${tabla}" SET "${col.column_name}" = CURRENT_TIMESTAMP WHERE "${col.column_name}" = ''`);
      }
    }
    const alters = cols.flatMap((col) => [
      `ALTER COLUMN "${col.column_name}" DROP DEFAULT`,
      `ALTER COLUMN "${col.column_name}" TYPE timestamptz USING NULLIF("${col.column_name}", '')::timestamptz`,
      `ALTER COLUMN "${col.column_name}" SET DEFAULT CURRENT_TIMESTAMP`,
    ]).join(', ');
    db.exec(`ALTER TABLE "${tabla}" ${alters}`);
  }
  db.exec(buildSchemaSql([], VIEWS));
  log.info(`timestamps_timestamptz: ${columnas.length} columnas en ${porTabla.size} tablas`, { duracion_ms: Date.now() - t0 });
  return true;
}

export function aplicarIndicesParcialesColas(db) {
  // Track F: reemplaza índices completos de colas por índices parciales (solo
  // filas pendientes/en curso/con error) y suma el índice parcial de reintentos SMTP.
  const viejos = ['idx_export_jobs_estado', 'idx_print_jobs_emp_estado', 'idx_crm_outbox_estado'];
  for (const nombre of viejos) {
    db.exec(`DROP INDEX IF EXISTS ${nombre}`);
  }
  const parciales = [
    ['export_jobs', "CREATE INDEX IF NOT EXISTS idx_export_jobs_activos ON export_jobs(empresa_id, estado, id) WHERE estado IN ('Pendiente', 'Procesando')"],
    ['print_jobs', "CREATE INDEX IF NOT EXISTS idx_print_jobs_emp_activos ON print_jobs(empresa_id, estado, id) WHERE estado IN ('Pendiente', 'Imprimiendo', 'Error')"],
    ['crm_outbox', "CREATE INDEX IF NOT EXISTS idx_crm_outbox_activos ON crm_outbox(empresa_id, estado, id) WHERE estado IN ('Queued', 'Failed', 'Uncertain')"],
    ['mail_envios', 'CREATE INDEX IF NOT EXISTS idx_mail_envios_reintento ON mail_envios(empresa_id, proximo_reintento_at, id) WHERE pendiente_reintento = true'],
  ];
  for (const [tabla, ddl] of parciales) {
    if (!existeTabla(db, tabla)) continue;
    db.exec(ddl);
  }
  return true;
}

export function runPostSchemaMigrations(db) {
  const resultados = [];
  const paso = (id, fn, opciones) => {
    const resultado = ejecutarPasoMigracion(db, id, fn, opciones);
    resultados.push(resultado);
    return resultado;
  };
  paso('booleanos_nativos_pg', () => convertirBooleanosNativos(db));
  paso('multi_empresa_legacy', () => migrateMultiEmpresaLegacy(db));
  // composite_unique_tables maneja sus propios PRAGMA/BEGIN: no se envuelve.
  paso('composite_unique_tables', () => migrateCompositeUniqueTables(db), { transaccional: false });
  paso('numero_unico_indexes', () => ensureNumeroUnicoIndexes(db));
  paso('backfill_vinculos_producto_tienda', () => backfillVinculosProductoTienda(db));
  paso('retirar_escalares_mapeo_tienda', () => retirarEscalaresMapeoTienda(db));
  paso('backfill_woo_mp_ids', () => backfillWooMercadoPagoIds(db));
  paso('backfill_cct_desde_textos', () => backfillCctDesdeTextos(db));
  paso('backfill_contacto_tesoreria', () => backfillContactoTesoreriaDesdeComprobante(db));
  paso('normalizar_cuentas_totalizadoras', () => normalizarCuentasTotalizadoras(db));
  paso('consolidar_secuencias_canonicas', () => consolidarSecuenciasCanonicas(db));
  paso('ajustar_secuencias_internas_sin_pv', () => ajustarSecuenciasInternasSinPv(db));
  paso('backfill_codigo_requerimientos', () => backfillCodigoRequerimientos(db));
  paso('activar_formato_anio_secuencias', () => activarFormatoAnioSecuencias(db));
  paso('backfill_centro_trabajo_etapas', () => backfillCentroTrabajoEtapas(db));
  paso('limpiar_indices_redundantes', () => limpiarIndicesRedundantes(db));
  paso('pks_fks_integer', () => convertirPksFksAInteger(db), { transaccional: false });
  paso('timestamps_timestamptz', () => convertirTimestamps(db), { transaccional: false });
  paso('indices_parciales_colas', () => aplicarIndicesParcialesColas(db));
  return resultados;
}
