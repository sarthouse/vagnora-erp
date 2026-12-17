import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_OP_STOCK, REFERENCIAS_TIPO, TIPOS_OPERACION_STOCK } from '../../../core/stateMachine.js';
import { sanitizeRichHtml } from '../../../core/sanitize.js';
import { getJurisdiccionByProvincia } from '../../../../public/lib/jurisdicciones.js';
import { esCuitCuilValido, formatearCuitCuil } from '../../../../public/lib/ssotConstants.js';
import { canonicalizeCondicionIva, normalizeRegimenIibb } from '../../afip/services/fiscalRules.js';
import { createContacto, updateContacto } from '../../contactos/services/contactoService.js';
import { createPlantilla, updatePlantilla, updateProducto } from '../../inventario/services/productoService.js';
import { getPlantillasConMovimientos } from '../../inventario/services/inventarioService.js';
import { createOperacionStock } from '../../inventario/services/operacionStockService.js';
import { createReceta, addRecetaEtapa, addRecetaLinea } from '../../mrp/services/recetaService.js';
import { createProductoProveedor, updateProductoProveedor } from '../../comercial/services/condicionesComercialesService.js';
import { readXlsxRowsFromBuffer, writeXlsxBuffer } from '../../../core/xlsxEngine.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const productoProveedorRepo = new BaseRepository({ model: MODELS.producto_proveedores });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const recetaRepo = new BaseRepository({ model: MODELS.recetas });
const recetaEtapaRepo = new BaseRepository({ model: MODELS.receta_etapas });
const recetaLineaRepo = new BaseRepository({ model: MODELS.receta_lineas });
const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });

const MAX_IMPORT_ROWS = 5000;

/**
 * Resuelve las filas de una importación masiva desde el body recibido:
 * `rows` ya parseadas (CSV parseado en el navegador) o `archivo_base64`
 * de un .xlsx (Excel/LibreOffice) parseado en el servidor con el motor
 * XLSX sin dependencias. Ambas fuentes convergen a objetos por encabezado.
 */
export function resolverFilasImportacion(body = {}) {
  if (Array.isArray(body.rows)) return body.rows;
  const base64 = String(body.archivo_base64 || body.base64 || '').trim();
  if (!base64) return [];
  const filas = readXlsxRowsFromBuffer(Buffer.from(base64, 'base64'));
  if (!filas.length) return [];
  const headers = (filas[0] || []).map(h => String(h || '').trim().toLowerCase());
  return filas.slice(1)
    .filter(r => Array.isArray(r) && r.some(c => String(c ?? '').trim() !== ''))
    .map(r => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ''])));
}

/** Plantillas de ejemplo por entidad (espejo de las del frontend). */
export const PLANTILLAS_IMPORTACION = {
  contactos: {
    headers: ['nombre', 'razon_social', 'tipo_documento', 'cuit', 'condicion_iva', 'iibb_numero', 'regimen_iibb', 'categoria', 'es_cliente', 'es_proveedor', 'es_taller', 'contacto_padre', 'tipo_contacto', 'sector', 'telefono', 'email', 'direccion', 'localidad', 'provincia', 'codigo_postal', 'banco', 'cbu_cvu', 'alias', 'observaciones'],
    rows: [
      ['Zapatería Centro', 'Zapatería Centro SRL', 'CUIT', '30-12345678-9', 'Responsable Inscripto', '901-123456-7', 'convenio_multilateral', 'Mayorista', '1', '0', '0', '', 'principal', '', '11-4455-6677', 'compras@ejemplo.com', 'Av. Principal 123', 'CABA', 'CABA', '1000', '', '', '', 'Cliente mayorista'],
      ['Curtiembre Sur', 'Curtiembre Sur SA', 'CUIT', '30-98765432-1', 'Responsable Inscripto', '902-987654-3', 'local', 'Insumos / Productos', '0', '1', '0', '', 'principal', '', '11-4400-1122', 'ventas@curtiembre.com', 'Calle Industrial 450', 'Avellaneda', 'Buenos Aires', '1870', 'Galicia', '0070012345678901234567', 'CURTIEMBRE.SUR', 'Proveedor principal'],
    ],
  },
  productos: {
    headers: ['codigo', 'nombre', 'tipo', 'categoria', 'se_fabrica', 'se_compra', 'se_vende', 'requiere_lote', 'costo', 'precio', 'alicuota_iva', 'udm', 'stock', 'proveedor', 'codigo_proveedor', 'precio_proveedor', 'moneda_proveedor', 'cantidad_minima', 'multiplo_compra', 'lead_time_dias', 'prioridad_proveedor'],
    rows: [
      ['MOD-01', 'Bota Urbana Clásica', 'almacenable', 'Calzado', '1', '0', '1', '1', '22000', '48000', '21', 'pares', '0', '', '', '', '', '', '', '', ''],
      ['INS-CUERO', 'Cuero Vacuno Negro', 'almacenable', 'Insumos', '0', '1', '0', '0', '8500', '0', '21', 'metros', '50', 'Curtiembre Sur', 'CS-CUERO-01', '8500', 'ARS', '10', '10', '5', '1'],
    ],
  },
  recetas: {
    headers: ['plantilla_codigo', 'plantilla_nombre', 'receta_nombre', 'referencia', 'activa', 'notas', 'etapa_orden', 'etapa_nombre', 'etapa_dias', 'etapa_costo', 'taller_nombre', 'cuenta_codigo', 'insumo_sku', 'insumo_nombre', 'coeficiente', 'udm_receta', 'variantes'],
    rows: [
      ['MOD-01', 'Bota Urbana Clásica', 'Receta Bota Urbana', 'BOM-001', '1', 'Producción estándar', '1', 'Cortado', '2', '500', '', '', 'INS-CUERO', 'Cuero Vacuno Negro', '0.45', 'metros', ''],
      ['MOD-01', 'Bota Urbana Clásica', 'Receta Bota Urbana', 'BOM-001', '1', 'Producción estándar', '2', 'Armado', '3', '800', '', '', 'BASE-38', 'Base Goma (38)', '1', 'pares', 'Talle: 38'],
    ],
  },
};

/** Buffer XLSX de la plantilla de ejemplo de una entidad importable. */
export function plantillaImportacionXlsx(entity) {
  const tpl = PLANTILLAS_IMPORTACION[entity];
  if (!tpl) throw new Error(`Entidad sin plantilla XLSX: ${entity}`);
  return writeXlsxBuffer([tpl.headers, ...tpl.rows], { sheetName: entity });
}

class DryRunRollback extends Error {
  constructor(result) {
    super('DRY_RUN_ROLLBACK');
    this.result = result;
  }
}

function importAbort(rowIdx, campo, motivo) {
  const err = new Error(`Importación abortada (rollback completo) — Fila ${rowIdx + 1}, campo "${campo}": ${motivo}`);
  err.statusCode = 400;
  throw err;
}

function sanitizeCsvText(val, campo = 'texto') {
  if (val === undefined || val === null) return '';
  const s = String(val).replace(/^\uFEFF/, '').trim();
  if (/^[=+@]/.test(s) || /^-[A-Za-z=(]/.test(s)) {
    throw new Error(`Posible CSV Formula Injection en "${campo}" (prefijo peligroso no permitido)`);
  }
  return s;
}

function parseArNumber(val, fallback = 0) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  let s = String(val).replace(/^\uFEFF/, '').trim().replace(/\s+/g, '');
  if (!s) return fallback;
  // Formato argentino: 1.250,50 -> 1250.50 (o 1250,50 -> 1250.50)
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d+,\d+$/.test(s)) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : fallback;
}

function parseBool(v) {
  if (typeof v === 'boolean') return v;
  const s = String(v ?? '').trim().toLowerCase();
  return s === '1' || s === 'si' || s === 'sí' || s === 'true' || s === 'x';
}

function extractCsvCustomFields(rawRow = {}) {
  const out = {};
  for (const [k, v] of Object.entries(rawRow || {})) {
    const clean = String(k || '').trim();
    const m = clean.match(/^cf[:_]([a-z][a-z0-9_]*)$/i);
    if (m && v !== undefined && String(v).trim() !== '') {
      out[m[1].toLowerCase()] = sanitizeCsvText(v, clean);
    }
  }
  return out;
}

function normalizeHeaderKey(k) {
  return String(k || '')
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const CONTACTO_ALIASES = {
  tipo_doc: 'tipo_documento',
  documento: 'cuit',
  condicion_iva: 'condicion_iva',
  cliente: 'es_cliente',
  proveedor: 'es_proveedor',
  taller: 'es_taller',
  empresa: 'contacto_padre',
  padre: 'contacto_padre',
  parent: 'contacto_padre',
  sector: 'contacto_nombre',
  cargo: 'contacto_nombre',
};

const PRODUCTO_ALIASES = {
  fabrica: 'se_fabrica',
  compra: 'se_compra',
  vende: 'se_vende',
  precio_venta: 'precio',
  iva_venta: 'alicuota_iva',
  iva_compra: 'alicuota_iva_compra',
};

const RECETA_ALIASES = {
  plantilla: 'plantilla_nombre',
  producto: 'plantilla_nombre',
  codigo_plantilla: 'plantilla_codigo',
  receta: 'receta_nombre',
  nombre: 'receta_nombre',
  etapa: 'etapa_nombre',
  taller: 'taller_nombre',
  cuenta: 'cuenta_codigo',
  insumo: 'insumo_nombre',
  producto_nombre: 'insumo_nombre',
  sku: 'insumo_sku',
  producto_sku: 'insumo_sku',
  cantidad: 'coeficiente',
  unidad: 'udm_receta',
};

function normalizeRow(raw, aliases = {}) {
  const out = {};
  for (const [k, v] of Object.entries(raw || {})) {
    const norm = normalizeHeaderKey(k);
    if (!norm) continue;
    const mapped = aliases[norm] || norm;
    if (out[mapped] === undefined || out[mapped] === '') {
      out[mapped] = v;
    }
  }
  return out;
}

export function importContactos(rows, defaults = {}, { dryRun = false } = {}) {
  if (!Array.isArray(rows)) throw new Error('Se esperaba un array de filas.');
  if (rows.length > MAX_IMPORT_ROWS) throw new Error(`Límite máximo de ${MAX_IMPORT_ROWS} filas por lote excedido.`);

  try {
    return contactoRepo.transaction(() => {
      let created = 0;
      let updated = 0;
      const errors = [];

      const allContactos = contactoRepo.findAll();
      const byCuit = new Map();
      const byEmail = new Map();
      const byNombre = new Map();
      for (const c of allContactos) {
        const cd = String(c.cuit || '').replace(/\D+/g, '');
        if (cd) byCuit.set(cd, c);
        const em = String(c.email || '').trim().toLowerCase();
        if (em) byEmail.set(em, c);
        const nm = String(c.nombre || '').trim().toLowerCase();
        if (nm) byNombre.set(nm, c);
      }

      // 2 pasadas: primero empresas/principales (sin contacto_padre), luego subcontactos
      const indexedRows = rows.map((raw, idx) => {
        const norm = normalizeRow(raw, CONTACTO_ALIASES);
        const hasParent = Boolean(String(norm.contacto_padre || '').trim());
        return { raw, norm, idx, hasParent };
      });
      const orderedRows = [
        ...indexedRows.filter(x => !x.hasParent),
        ...indexedRows.filter(x => x.hasParent),
      ];

      for (const { raw: rawRow, norm: r, idx: i } of orderedRows) {
        try {
          const nombre = sanitizeCsvText(r.nombre || '', 'nombre');
          if (!nombre) {
            if (dryRun) {
              errors.push({ fila: i + 1, campo: 'nombre', motivo: 'falta nombre obligatorio' });
              continue;
            }
            importAbort(i, 'nombre', 'falta nombre obligatorio');
          }

          const padreRef = sanitizeCsvText(r.contacto_padre || '', 'contacto_padre');
          let parent_id = null;
          if (padreRef) {
            const padreDigits = padreRef.replace(/\D+/g, '');
            const parentRec = (padreDigits && byCuit.get(padreDigits))
              || byNombre.get(padreRef.toLowerCase());
            if (!parentRec) {
              throw new Error(`Contacto padre no encontrado: "${padreRef}"`);
            }
            parent_id = parentRec.id;
          }
          const tipoContactoRaw = sanitizeCsvText(r.tipo_contacto || (parent_id ? 'contacto' : 'principal'), 'tipo_contacto').toLowerCase();
          const tipo_contacto = ['principal', 'contacto', 'entrega', 'facturacion'].includes(tipoContactoRaw)
            ? tipoContactoRaw
            : (parent_id ? 'contacto' : 'principal');

          const hasProv = r.es_proveedor !== undefined && String(r.es_proveedor).trim() !== '';
          const hasCli = r.es_cliente !== undefined && String(r.es_cliente).trim() !== '';
          const hasTaller = r.es_taller !== undefined && String(r.es_taller).trim() !== '';
          const tipoDoc = sanitizeCsvText(r.tipo_documento || 'CUIT', 'tipo_documento') || 'CUIT';
          const cuitRaw = sanitizeCsvText(r.cuit || '', 'cuit');
          const cuitDigits = cuitRaw.replace(/\D+/g, '');
          if ((tipoDoc === 'CUIT' || tipoDoc === 'CUIL') && cuitDigits) {
            if (cuitDigits.length !== 11) {
              throw new Error(`CUIT/CUIL inválido (${cuitRaw}): debe tener 11 dígitos`);
            }
            if (!esCuitCuilValido(cuitDigits)) {
              throw new Error(`CUIT/CUIL inválido (${cuitRaw}): dígito verificador incorrecto`);
            }
          }
          const emailNorm = sanitizeCsvText(r.email || '', 'email').toLowerCase();
          const rawProvincia = sanitizeCsvText(r.provincia || '', 'provincia');
          const jurisRaw = sanitizeCsvText(r.jurisdiccion_codigo || '', 'jurisdiccion_codigo');
          const jurMatch = getJurisdiccionByProvincia(rawProvincia || jurisRaw);
          const provincia = jurMatch ? jurMatch.nombre : rawProvincia;
          const jurisdiccion_codigo = jurisRaw || jurMatch?.codigo || '';

          const payload = {
            nombre,
            razon_social: sanitizeCsvText(r.razon_social || '', 'razon_social'),
            tipo_documento: tipoDoc,
            cuit: (tipoDoc === 'CUIT' || tipoDoc === 'CUIL') && cuitDigits ? formatearCuitCuil(cuitDigits) : cuitRaw,
            condicion_iva: canonicalizeCondicionIva(sanitizeCsvText(r.condicion_iva || 'Consumidor Final', 'condicion_iva')),
            jurisdiccion_codigo,
            iibb_numero: sanitizeCsvText(r.iibb_numero || '', 'iibb_numero'),
            regimen_iibb: normalizeRegimenIibb(sanitizeCsvText(r.regimen_iibb || '', 'regimen_iibb')),
            direccion: sanitizeCsvText(r.direccion || '', 'direccion'),
            direccion_fiscal: sanitizeCsvText(r.direccion_fiscal || r.direccion || '', 'direccion_fiscal'),
            localidad: sanitizeCsvText(r.localidad || '', 'localidad'),
            provincia,
            codigo_postal: sanitizeCsvText(r.codigo_postal || '', 'codigo_postal'),
            pais: sanitizeCsvText(r.pais || 'Argentina', 'pais') || 'Argentina',
            contacto_nombre: sanitizeCsvText(r.contacto_nombre || '', 'contacto_nombre'),
            telefono: sanitizeCsvText(r.telefono || '', 'telefono'),
            email: sanitizeCsvText(r.email || '', 'email'),
            banco: sanitizeCsvText(r.banco || '', 'banco'),
            cbu_cvu: sanitizeCsvText(r.cbu_cvu || '', 'cbu_cvu'),
            alias: sanitizeCsvText(r.alias || '', 'alias'),
            parent_id,
            tipo_contacto,
            categoria: sanitizeCsvText(r.categoria || r.rubro || '', 'categoria'),
            es_proveedor: hasProv ? parseBool(r.es_proveedor) : Boolean(defaults.es_proveedor),
            es_cliente: hasCli ? parseBool(r.es_cliente) : Boolean(defaults.es_cliente),
            es_taller: hasTaller ? parseBool(r.es_taller) : Boolean(defaults.es_taller),
            observaciones: sanitizeCsvText(r.observaciones || '', 'observaciones'),
          };
          const cf = extractCsvCustomFields(rawRow);
          if (Object.keys(cf).length > 0) payload.custom_fields = cf;

          const existing = (cuitDigits && byCuit.get(cuitDigits))
            || (emailNorm && byEmail.get(emailNorm))
            || byNombre.get(nombre.toLowerCase());

          contactoRepo.validate({
            ...payload,
            es_proveedor: payload.es_proveedor ? 1 : 0,
            es_cliente: payload.es_cliente ? 1 : 0,
            es_taller: payload.es_taller ? 1 : 0,
          }, { partial: Boolean(existing) });

          if (existing) {
            updateContacto(existing.id, payload);
            Object.assign(existing, payload);
            if (cuitDigits) byCuit.set(cuitDigits, existing);
            if (emailNorm) byEmail.set(emailNorm, existing);
            byNombre.set(nombre.toLowerCase(), existing);
            updated++;
          } else {
            const newId = createContacto(payload);
            const rec = { id: newId, ...payload };
            if (cuitDigits) byCuit.set(cuitDigits, rec);
            if (emailNorm) byEmail.set(emailNorm, rec);
            byNombre.set(nombre.toLowerCase(), rec);
            created++;
          }
        } catch (e) {
          if (dryRun) {
            errors.push({ fila: i + 1, campo: 'registro', motivo: e.message });
          } else {
            if (e.statusCode === 400 && String(e.message).includes('Importación abortada')) throw e;
            importAbort(i, 'registro', e.message);
          }
        }
      }

      if (dryRun) {
        throw new DryRunRollback({ ok: errors.length === 0, dryRun: true, created, updated, errors });
      }
      return { created, updated, errors: [] };
    });
  } catch (err) {
    if (err instanceof DryRunRollback) return err.result;
    throw err;
  }
}

export function importProductos(rows, { dryRun = false } = {}) {
  if (!Array.isArray(rows)) throw new Error('Se esperaba un array de filas.');
  if (rows.length > MAX_IMPORT_ROWS) throw new Error(`Límite máximo de ${MAX_IMPORT_ROWS} filas por lote excedido.`);

  try {
    return plantillaRepo.transaction(() => {
      let created = 0;
      let updated = 0;
      const errors = [];

      const allContactos = contactoRepo.findAll();
      const provByName = new Map(
        allContactos
          .filter(c => Number(c.es_proveedor) === 1 || Number(c.es_taller) === 1)
          .map(p => [String(p.nombre || '').trim().toLowerCase(), p.id]),
      );

      const allPlantillas = plantillaRepo.findAll();
      const byCodigo = new Map();
      const byNombre = new Map();
      for (const pt of allPlantillas) {
        const cod = String(pt.codigo || '').trim().toLowerCase();
        if (cod) byCodigo.set(cod, pt);
        const nm = String(pt.nombre || '').trim().toLowerCase();
        if (nm) byNombre.set(nm, pt);
      }

      const allProductos = productoRepo.findAll();
      const varsByPlantillaId = new Map();
      for (const v of allProductos) {
        if (!varsByPlantillaId.has(v.plantilla_id)) varsByPlantillaId.set(v.plantilla_id, []);
        varsByPlantillaId.get(v.plantilla_id).push(v);
      }

      const plantillasConMov = getPlantillasConMovimientos();

      const allUbicaciones = ubicacionRepo.findAll();
      const ubicByCodigo = new Map(allUbicaciones.map(u => [String(u.codigo || '').trim(), u.id]));
      const virtAjusteId = ubicByCodigo.get('VIRT-AJUSTE') || null;
      const depCentralId = ubicByCodigo.get('DEP-CENTRAL') || null;
      const prodTermId = ubicByCodigo.get('PROD-TERM') || depCentralId;

      const upsertProveedorLinea = (plantillaId, r) => {
        if (!r.proveedor_id) return;
        const codigoProv = sanitizeCsvText(r.codigo_proveedor || '', 'codigo_proveedor');
        const precioProv = r.precio_proveedor !== undefined && String(r.precio_proveedor).trim() !== ''
          ? parseArNumber(r.precio_proveedor, 0)
          : r.costo;
        const monedaProv = sanitizeCsvText(r.moneda_proveedor || 'ARS', 'moneda_proveedor') || 'ARS';
        const cantMin = r.cantidad_minima !== undefined && String(r.cantidad_minima).trim() !== ''
          ? parseArNumber(r.cantidad_minima, 1)
          : (r.minimo_compra > 0 ? r.minimo_compra : 1);
        const multiplo = r.multiplo_compra !== undefined && String(r.multiplo_compra).trim() !== ''
          ? Math.max(1, parseArNumber(r.multiplo_compra, 1))
          : 1;
        const leadTime = r.lead_time_dias !== undefined && String(r.lead_time_dias).trim() !== ''
          ? parseArNumber(r.lead_time_dias, 0)
          : 0;
        const prioridad = r.prioridad_proveedor !== undefined && String(r.prioridad_proveedor).trim() !== ''
          ? parseArNumber(r.prioridad_proveedor, 1)
          : 1;
        const existingProv = productoProveedorRepo
          .findWhere({ plantilla_id: Number(plantillaId), contacto_id: Number(r.proveedor_id) })
          .find(p => !codigoProv || !p.codigo_proveedor || String(p.codigo_proveedor).trim() === codigoProv);
        const provPayload = {
          plantilla_id: Number(plantillaId),
          contacto_id: Number(r.proveedor_id),
          codigo_proveedor: codigoProv,
          precio: precioProv,
          moneda: monedaProv,
          cantidad_minima: cantMin,
          multiplo_compra: multiplo,
          lead_time_dias: leadTime,
          prioridad,
          activo: 1,
        };
        if (existingProv) {
          updateProductoProveedor(existingProv.id, provPayload);
        } else {
          createProductoProveedor(provPayload);
        }
      };

      const stockInicialPendiente = [];

      for (let i = 0; i < rows.length; i++) {
        try {
          const r = normalizeRow(rows[i], PRODUCTO_ALIASES);
          const nombre = sanitizeCsvText(r.nombre || '', 'nombre');
          if (!nombre) {
            if (dryRun) {
              errors.push({ fila: i + 1, campo: 'nombre', motivo: 'falta nombre obligatorio' });
              continue;
            }
            importAbort(i, 'nombre', 'falta nombre obligatorio');
          }

          const codigo = sanitizeCsvText(r.codigo || r.sku || '', 'codigo');
          const provKey = sanitizeCsvText(r.proveedor || '', 'proveedor').toLowerCase();
          const proveedor_id = provKey ? (provByName.get(provKey) || null) : null;
          const hasFab = r.se_fabrica !== undefined && String(r.se_fabrica).trim() !== '';
          const hasComp = r.se_compra !== undefined && String(r.se_compra).trim() !== '';
          const hasVend = r.se_vende !== undefined && String(r.se_vende).trim() !== '';
          const hasLote = r.requiere_lote !== undefined && String(r.requiere_lote).trim() !== '';

          const se_fabrica = hasFab ? parseBool(r.se_fabrica) : false;
          const se_compra = hasComp ? parseBool(r.se_compra) : !se_fabrica;
          const se_vende = hasVend ? parseBool(r.se_vende) : true;
          const requiere_lote = hasLote ? parseBool(r.requiere_lote) : false;
          const precio = parseArNumber(r.precio, 0);
          const costo = r.costo !== undefined && r.costo !== ''
            ? parseArNumber(r.costo, 0)
            : (se_compra && !se_fabrica ? precio : 0);
          const initialStock = parseArNumber(r.stock, 0);

          const payload = {
            codigo,
            nombre,
            descripcion: sanitizeRichHtml(sanitizeCsvText(r.descripcion || '', 'descripcion')),
            tipo: sanitizeCsvText(r.tipo || 'almacenable', 'tipo') || 'almacenable',
            categoria: sanitizeCsvText(r.categoria || (se_fabrica ? 'Calzado' : 'Otros insumos'), 'categoria'),
            proveedor_id,
            se_fabrica,
            se_compra,
            se_vende,
            requiere_lote,
            costo,
            precio,
            alicuota_iva: r.alicuota_iva !== undefined && r.alicuota_iva !== '' ? parseArNumber(r.alicuota_iva, 21) : 21,
            alicuota_iva_compra: r.alicuota_iva_compra !== undefined && r.alicuota_iva_compra !== ''
              ? parseArNumber(r.alicuota_iva_compra, 21)
              : (r.alicuota_iva !== undefined && r.alicuota_iva !== '' ? parseArNumber(r.alicuota_iva, 21) : 21),
            udm: sanitizeCsvText(r.udm || (se_fabrica ? 'pares' : 'unidades'), 'udm'),
            minimo_compra: parseArNumber(r.minimo_compra, 0),
            stock_minimo: parseArNumber(r.stock_minimo, 0),
          };
          const cf = extractCsvCustomFields(rows[i]);
          if (Object.keys(cf).length > 0) payload.custom_fields = cf;

          const existing = (codigo && byCodigo.get(codigo.toLowerCase()))
            || byNombre.get(nombre.toLowerCase());

          if (existing && plantillasConMov.has(Number(existing.id)) && existing.tipo && payload.tipo !== existing.tipo) {
            throw new Error(`No se puede cambiar el tipo estructural ("${existing.tipo}" -> "${payload.tipo}") de una plantilla con movimientos de stock`);
          }

          plantillaRepo.validate({
            ...payload,
            se_fabrica: payload.se_fabrica ? 1 : 0,
            se_compra: payload.se_compra ? 1 : 0,
            se_vende: payload.se_vende ? 1 : 0,
            requiere_lote: payload.requiere_lote ? 1 : 0,
          }, { partial: Boolean(existing) });

          if (existing) {
            updatePlantilla(existing.id, payload);
            const vars = varsByPlantillaId.get(existing.id) || [];
            for (const v of vars) {
              updateProducto(v.id, {
                costo,
                precio,
                minimo_compra: payload.minimo_compra,
                stock_minimo: payload.stock_minimo,
              }, { origen: 'importacion', observacion: 'Importación CSV' });
            }
            upsertProveedorLinea(existing.id, { ...r, proveedor_id, costo, minimo_compra: payload.minimo_compra });
            updated++;
          } else {
            const createdRes = createPlantilla(payload);
            const pltId = createdRes?.plantilla_id || createdRes?.id || createdRes;
            const rec = { id: pltId, codigo, nombre, tipo: payload.tipo };
            if (codigo) byCodigo.set(codigo.toLowerCase(), rec);
            byNombre.set(nombre.toLowerCase(), rec);
            upsertProveedorLinea(pltId, { ...r, proveedor_id, costo, minimo_compra: payload.minimo_compra });

            if (initialStock > 0 && virtAjusteId) {
              const destId = se_fabrica ? prodTermId : depCentralId;
              if (destId) stockInicialPendiente.push({ pltId, destId, cantidad: initialStock });
            }
            created++;
          }
        } catch (e) {
          if (dryRun) {
            errors.push({ fila: i + 1, campo: 'registro', motivo: e.message });
          } else {
            if (e.statusCode === 400 && String(e.message).includes('Importación abortada')) throw e;
            importAbort(i, 'registro', e.message);
          }
        }
      }

      // Batching: resolver variantes nuevas en 1 sola consulta y crear 1 operación de stock por ubicación destino
      if (stockInicialPendiente.length > 0 && virtAjusteId) {
        const newPltIds = [...new Set(stockInicialPendiente.map(s => Number(s.pltId)))];
        const newVars = productoRepo.whereIn('plantilla_id', newPltIds).all();
        const firstVarByPlt = new Map();
        for (const v of newVars) {
          if (!firstVarByPlt.has(Number(v.plantilla_id))) firstVarByPlt.set(Number(v.plantilla_id), v);
        }
        const stockInicialPorDestino = new Map();
        for (const item of stockInicialPendiente) {
          const targetVar = firstVarByPlt.get(Number(item.pltId));
          if (!targetVar) continue;
          if (!stockInicialPorDestino.has(item.destId)) stockInicialPorDestino.set(item.destId, []);
          stockInicialPorDestino.get(item.destId).push({ producto_id: targetVar.id, cantidad: item.cantidad });
        }
        for (const [destId, lineas] of stockInicialPorDestino.entries()) {
          if (lineas.length > 0) {
            createOperacionStock({
              tipo: TIPOS_OPERACION_STOCK.AJUSTE,
              estado: ESTADOS_OP_STOCK.CONFIRMADO,
              ubicacion_origen_id: virtAjusteId,
              ubicacion_destino_id: destId,
              motivo: 'Stock inicial por importación CSV (lote)',
              referencia_tipo: REFERENCIAS_TIPO.IMPORTACION,
              referencia_id: null,
              lineas,
            });
          }
        }
      }

      if (dryRun) {
        throw new DryRunRollback({ ok: errors.length === 0, dryRun: true, created, updated, errors });
      }
      return { created, updated, errors: [] };
    });
  } catch (err) {
    if (err instanceof DryRunRollback) return err.result;
    throw err;
  }
}

export function importRecetas(rows, { dryRun = false } = {}) {
  if (!Array.isArray(rows)) throw new Error('Se esperaba un array de filas.');
  if (rows.length > MAX_IMPORT_ROWS) throw new Error(`Límite máximo de ${MAX_IMPORT_ROWS} filas por lote excedido.`);

  try {
    return recetaRepo.transaction(() => {
      let created = 0;
      let updated = 0;
      const errors = [];

      const allPlantillas = plantillaRepo.findAll();
      const ptByCodigo = new Map();
      const ptByNombre = new Map();
      for (const pt of allPlantillas) {
        const cod = String(pt.codigo || '').trim().toLowerCase();
        if (cod) ptByCodigo.set(cod, pt);
        const nm = String(pt.nombre || '').trim().toLowerCase();
        if (nm) ptByNombre.set(nm, pt);
      }

      const allProductos = productoRepo.findAll();
      const prodBySku = new Map();
      const prodByNombre = new Map();
      for (const p of allProductos) {
        const sku = String(p.sku || p.codigo || '').trim().toLowerCase();
        if (sku) prodBySku.set(sku, p);
        const nm = String(p.nombre || '').trim().toLowerCase();
        if (nm) prodByNombre.set(nm, p);
      }

      const contactosByNombre = new Map(
        contactoRepo.findAll().map(c => [String(c.nombre || '').trim().toLowerCase(), c]),
      );
      const cuentasByCodigo = new Map(
        planCuentaRepo.findAll().map(c => [String(c.codigo || '').trim(), c]),
      );
      const recetasByKey = new Map(
        recetaRepo.findAll().map(r => [`${r.plantilla_id}::${String(r.nombre || '').trim().toLowerCase()}`, r]),
      );

      // Agrupar filas por receta (plantilla + nombre de receta)
      const groups = new Map();
      for (let i = 0; i < rows.length; i++) {
        try {
          const r = normalizeRow(rows[i], RECETA_ALIASES);
          const ptCodigo = sanitizeCsvText(r.plantilla_codigo || '', 'plantilla_codigo');
          const ptNombre = sanitizeCsvText(r.plantilla_nombre || '', 'plantilla_nombre');
          const recetaNombre = sanitizeCsvText(r.receta_nombre || '', 'receta_nombre');

          if (!ptCodigo && !ptNombre) {
            throw new Error('falta plantilla_codigo o plantilla_nombre');
          }
          if (!recetaNombre) {
            throw new Error('falta receta_nombre');
          }

          const pt = (ptCodigo && ptByCodigo.get(ptCodigo.toLowerCase()))
            || (ptNombre && ptByNombre.get(ptNombre.toLowerCase()));
          if (!pt) {
            throw new Error(`Plantilla de producto no encontrada: "${ptNombre || ptCodigo}"`);
          }

          const gKey = `${pt.id}::${recetaNombre.toLowerCase()}`;
          if (!groups.has(gKey)) {
            groups.set(gKey, {
              pt,
              nombre: recetaNombre,
              referencia: sanitizeCsvText(r.referencia || '', 'referencia'),
              activa: r.activa !== undefined && String(r.activa).trim() !== '' ? parseBool(r.activa) : true,
              notas: sanitizeCsvText(r.notas || '', 'notas'),
              items: [],
            });
          }
          groups.get(gKey).items.push({ rowIdx: i, r });
        } catch (e) {
          if (dryRun) {
            errors.push({ fila: i + 1, campo: 'receta', motivo: e.message });
          } else {
            importAbort(i, 'receta', e.message);
          }
        }
      }

      const existingRecetaIds = [...groups.keys()]
        .map(k => recetasByKey.get(k)?.id)
        .filter(Boolean);
      if (existingRecetaIds.length > 0) {
        recetaLineaRepo.query().whereIn('receta_id', existingRecetaIds).delete();
        recetaEtapaRepo.query().whereIn('receta_id', existingRecetaIds).delete();
      }

      for (const [gKey, grp] of groups.entries()) {
        const existing = recetasByKey.get(gKey);
        let recetaId;
        if (existing) {
          recetaRepo.update(existing.id, {
            referencia: grp.referencia,
            activa: grp.activa ? 1 : 0,
            notas: grp.notas,
          });
          recetaId = existing.id;
          updated++;
        } else {
          recetaId = createReceta({
            plantilla_id: grp.pt.id,
            producto_id: null,
            nombre: grp.nombre,
            referencia: grp.referencia,
            activa: grp.activa,
            notas: grp.notas,
          });
          recetasByKey.set(gKey, { id: recetaId, plantilla_id: grp.pt.id, nombre: grp.nombre });
          created++;
        }

        const etapaIdByNombre = new Map();
        let nextOrden = 1;
        for (const { rowIdx, r } of grp.items) {
          try {
            const etapaNombre = sanitizeCsvText(r.etapa_nombre || '', 'etapa_nombre');
            let etapaId = null;
            if (etapaNombre) {
              const etKey = etapaNombre.toLowerCase();
              if (etapaIdByNombre.has(etKey)) {
                etapaId = etapaIdByNombre.get(etKey);
              } else {
                const tallerNombre = sanitizeCsvText(r.taller_nombre || '', 'taller_nombre');
                const taller = tallerNombre ? contactosByNombre.get(tallerNombre.toLowerCase()) : null;
                const ctaCodigo = sanitizeCsvText(r.cuenta_codigo || '', 'cuenta_codigo');
                const cta = ctaCodigo ? cuentasByCodigo.get(ctaCodigo) : null;
                etapaId = addRecetaEtapa(recetaId, {
                  nombre: etapaNombre,
                  orden: r.etapa_orden !== undefined && String(r.etapa_orden).trim() !== ''
                    ? parseArNumber(r.etapa_orden, nextOrden)
                    : nextOrden,
                  dias_estimados: parseArNumber(r.etapa_dias, 0),
                  costo_unidad: parseArNumber(r.etapa_costo, 0),
                  taller_id: taller?.id || null,
                  plan_cuenta_id: cta?.id || null,
                });
                etapaIdByNombre.set(etKey, etapaId);
                nextOrden++;
              }
            }

            const insSku = sanitizeCsvText(r.insumo_sku || '', 'insumo_sku');
            const insNombre = sanitizeCsvText(r.insumo_nombre || '', 'insumo_nombre');
            if (insSku || insNombre) {
              const ins = (insSku && prodBySku.get(insSku.toLowerCase()))
                || (insNombre && prodByNombre.get(insNombre.toLowerCase()));
              if (!ins) {
                throw new Error(`Insumo no encontrado: "${insNombre || insSku}"`);
              }
              const varRaw = sanitizeCsvText(r.variantes || '', 'variantes');
              const variantes = varRaw
                ? varRaw.split(/\s*[|;]\s*/).map(s => s.trim()).filter(Boolean)
                : [];
              addRecetaLinea(recetaId, {
                producto_id: ins.id,
                receta_etapa_id: etapaId,
                coeficiente: parseArNumber(r.coeficiente, 1),
                udm_receta: sanitizeCsvText(r.udm_receta || 'unidades', 'udm_receta') || 'unidades',
                variantes,
                emparejar_variante: 0,
              });
            }
          } catch (e) {
            if (dryRun) {
              errors.push({ fila: rowIdx + 1, campo: 'registro', motivo: e.message });
            } else {
              if (e.statusCode === 400 && String(e.message).includes('Importación abortada')) throw e;
              importAbort(rowIdx, 'registro', e.message);
            }
          }
        }
      }

      if (dryRun) {
        throw new DryRunRollback({ ok: errors.length === 0, dryRun: true, created, updated, errors });
      }
      return { created, updated, errors: [] };
    });
  } catch (err) {
    if (err instanceof DryRunRollback) return err.result;
    throw err;
  }
}

export class ImportService {
  constructor(deps = {}) {
    this.importContactosFn = deps.importContactos || importContactos;
    this.importProductosFn = deps.importProductos || importProductos;
    this.importRecetasFn = deps.importRecetas || importRecetas;
  }

  importContactos(rows, opts = {}, user = null) {
    return this.importContactosFn(rows, opts, user);
  }

  importProductos(rows, opts = {}, user = null) {
    return this.importProductosFn(rows, opts, user);
  }

  importRecetas(rows, opts = {}, user = null) {
    return this.importRecetasFn(rows, opts, user);
  }
}

export const defaultImportService = new ImportService();
