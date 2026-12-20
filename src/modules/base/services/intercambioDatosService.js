import {
  importContactos,
  importProductos,
  importRecetas,
  resolverFilasImportacion,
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

  importar(entidad, body = {}, { dryRun = false } = {}) {
    const proveedor = this.proveedores[entidad];
    if (!proveedor) throw new Error(`Entidad no soportada para intercambio: ${entidad}.`);
    const rows = resolverFilasImportacion(body);
    if (!Array.isArray(rows)) throw new Error('Se esperaba un array de filas (rows/items) o un archivo XLSX en base64.');
    const result = proveedor.importar(rows, { dryRun: Boolean(dryRun) }) || {};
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
}

export const defaultDataExchangeService = new DataExchangeService();
