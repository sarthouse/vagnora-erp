import {
  importContactos,
  importProductos,
  importRecetas,
  resolverFilasImportacion,
  PLANTILLAS_IMPORTACION,
} from '../../exchange/services/importService.js';
import {
  listExchangeEntities,
  getTemplateJson,
  exportEntityJson,
  importEntityJson,
} from '../../exchange/services/jsonExchangeService.js';

/**
 * Registro unificado de importación/exportación por entidad (§15 intercambio):
 * un contrato común (dryRun, total, importados, errores[]) sobre los dos
 * proveedores existentes — `importService` (CSV/XLSX por filas) y
 * `jsonExchangeService` (registro JSON con upsert) — sin duplicar lógica.
 */
const PROVEEDORES = {
  contactos: {
    importar: (rows, opts) => importContactos(rows, {}, opts),
  },
  productos: {
    importar: (rows, opts) => importProductos(rows, opts),
  },
  recetas: {
    importar: (rows, opts) => importRecetas(rows, opts),
  },
  categorias: {
    importar: (rows, opts) => importEntityJson('categorias', { items: rows }, { mode: 'upsert', ...opts }),
  },
  variantes: {
    importar: (rows, opts) => importEntityJson('variantes', { items: rows }, { mode: 'upsert', ...opts }),
  },
  cuentas_contables: {
    importar: (rows, opts) => importEntityJson('cuentas_contables', { items: rows }, { mode: 'upsert', ...opts }),
  },
};

const OBLIGATORIAS = {
  contactos: ['nombre'],
  productos: ['nombre'],
  recetas: ['receta_nombre'],
};

function normalizarDefaults(defaults) {
  const out = {};
  for (const [k, v] of Object.entries(defaults || {})) {
    const clave = String(k || '').trim().toLowerCase();
    if (!clave || v === undefined || v === null || String(v).trim() === '') continue;
    out[clave] = String(v);
  }
  return out;
}

function aplicarDefaults(rows, defaults) {
  const defs = normalizarDefaults(defaults);
  const conteo = {};
  if (!Object.keys(defs).length) return { rows, conteo };
  const filas = rows.map((fila) => {
    const out = { ...(fila || {}) };
    const clavesPorLower = new Map(Object.keys(out).map((k) => [String(k).trim().toLowerCase(), k]));
    for (const [columna, valor] of Object.entries(defs)) {
      const claveReal = clavesPorLower.get(columna);
      const actual = claveReal === undefined ? '' : String(out[claveReal] ?? '').trim();
      if (actual === '') {
        out[claveReal ?? columna] = valor;
        conteo[columna] = (conteo[columna] || 0) + 1;
      }
    }
    return out;
  });
  return { rows: filas, conteo };
}

function extraerItems(body = {}) {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body.items)) return body.items;
  return resolverFilasImportacion(body);
}

function columnasEsperadas(entidad, proveedor, body = {}) {
  if (body.fuente !== 'json') {
    const tplCsv = PLANTILLAS_IMPORTACION[entidad];
    if (tplCsv?.headers?.length) return [...tplCsv.headers];
  }
  try {
    const ejemplo = getTemplateJson(entidad)?.items?.[0];
    if (ejemplo && typeof ejemplo === 'object') return Object.keys(ejemplo);
  } catch { /* entidad sin plantilla JSON */ }
  return proveedor ? [] : [];
}

export class DataExchangeService {
  constructor(deps = {}) {
    this.proveedores = deps.proveedores || PROVEEDORES;
  }

  listEntidades() {
    const delExchange = new Map(listExchangeEntities().map((e) => [e.key, e]));
    return Object.keys(this.proveedores).map((key) => ({
      entidad: key,
      label: delExchange.get(key)?.label || key,
      description: delExchange.get(key)?.description || '',
      exportable: delExchange.has(key),
    }));
  }

  getTemplate(entidad) {
    if (!this.proveedores[entidad]) throw new Error(`Entidad no soportada para intercambio: ${entidad}.`);
    return getTemplateJson(entidad);
  }

  exportar(entidad) {
    if (!this.proveedores[entidad]) throw new Error(`Entidad no soportada para intercambio: ${entidad}.`);
    return exportEntityJson(entidad);
  }

  proveedorPara(entidad, body = {}) {
    if (body.fuente === 'json') {
      try { getTemplateJson(entidad); } catch { return null; }
      return { importar: (rows, opts) => importEntityJson(entidad, { items: rows }, { mode: opts.mode || 'upsert', dryRun: Boolean(opts.dryRun) }) };
    }
    return this.proveedores[entidad] || null;
  }

  importar(entidad, body = {}, { dryRun = false } = {}) {
    const proveedor = this.proveedorPara(entidad, body);
    if (!proveedor) throw new Error(`Entidad no soportada para intercambio: ${entidad}.`);
    const rowsCrudas = extraerItems(body);
    if (!Array.isArray(rowsCrudas)) throw new Error('Se esperaba un array de filas (rows/items) o un archivo XLSX en base64.');
    const { rows } = aplicarDefaults(rowsCrudas, body.defaults || {});
    const mode = body.mode === 'skip_existing' ? 'skip_existing' : 'upsert';
    const result = proveedor.importar(rows, { dryRun: Boolean(dryRun), mode }) || {};
    const creados = Number(result.created || 0);
    const actualizados = Number(result.updated || 0);
    return {
      entidad,
      dryRun: Boolean(dryRun),
      total: rows.length,
      importados: creados + actualizados,
      creados,
      actualizados,
      omitidos: Number(result.skipped || 0),
      errores: Array.isArray(result.errors) ? result.errors : [],
    };
  }

  previsualizar(entidad, body = {}) {
    const proveedor = this.proveedorPara(entidad, body);
    if (!proveedor) throw new Error(`Entidad no soportada para intercambio: ${entidad}.`);
    const rowsCrudas = extraerItems(body);
    if (!Array.isArray(rowsCrudas)) throw new Error('Se esperaba un array de filas (rows/items) o un archivo XLSX en base64.');
    const { rows, conteo } = aplicarDefaults(rowsCrudas, body.defaults || {});
    const esperadas = columnasEsperadas(entidad, proveedor, body);
    const detectadasSet = new Set();
    for (const fila of rows) {
      for (const k of Object.keys(fila || {})) detectadasSet.add(String(k).trim().toLowerCase());
    }
    const detectadas = [...detectadasSet];
    const faltantes = esperadas.filter((c) => !detectadasSet.has(c));
    const desconocidas = detectadas.filter((c) => esperadas.length && !esperadas.includes(c));
    const obligatorias = OBLIGATORIAS[entidad] || [];
    const obligatoriasFaltantes = obligatorias.filter((c) => faltantes.includes(c));
    const resultado = this.importar(entidad, { rows, mode: body.mode, fuente: body.fuente }, { dryRun: true });
    const erroresPorFila = new Map();
    for (const e of resultado.errores || []) {
      const fila = Number(e.fila);
      if (!erroresPorFila.has(fila)) erroresPorFila.set(fila, []);
      erroresPorFila.get(fila).push(e);
    }
    const muestra = rows.slice(0, 50).map((fila, idx) => {
      const normalizada = {};
      for (const [k, v] of Object.entries(fila || {})) normalizada[String(k).trim().toLowerCase()] = v;
      return { fila: idx + 1, valores: normalizada, errores: erroresPorFila.get(idx + 1) || [] };
    });
    return {
      entidad,
      total: rows.length,
      columnas: { esperadas, detectadas, faltantes, desconocidas, obligatoriasFaltantes },
      defaultsAplicados: conteo,
      creados: resultado.creados,
      actualizados: resultado.actualizados,
      omitidos: resultado.omitidos,
      errores: resultado.errores,
      muestra,
    };
  }
}

export const defaultDataExchangeService = new DataExchangeService();
