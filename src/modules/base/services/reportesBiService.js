import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { hasPermission } from './authService.js';

/**
 * BI a medida (§21, MVP): constructor de reportes sobre fuentes conocidas.
 * Todo pasa por allowlists (fuente, campos, operadores, agregados) y por
 * QueryBuilder parametrizado: el usuario nunca escribe SQL. Las definiciones
 * guardadas son JSON validado al guardar y al ejecutar.
 */

const CAMPOS_VENTAS = ['numero', 'fecha', 'estado', 'clase_documento', 'caracter', 'tipo_comprobante', 'contacto_id', 'vendedor_usuario_id', 'comisionista_contacto_id', 'external_source', 'proyecto_id', 'total', 'neto', 'iva_monto', 'alicuota_iva'];
const CAMPOS_COMPRAS = ['numero', 'fecha', 'estado', 'clase_documento', 'caracter', 'tipo_comprobante', 'contacto_id', 'proyecto_id', 'numero_remito_proveedor', 'total', 'neto', 'iva_monto', 'alicuota_iva'];
const CAMPOS_NUMERICOS = new Set(['total', 'neto', 'iva_monto', 'alicuota_iva', 'contacto_id', 'vendedor_usuario_id', 'comisionista_contacto_id', 'proyecto_id']);
const OPERADORES = new Set(['=', '!=', '<', '<=', '>', '>=']);
const FUNCIONES_AGREGADO = new Set(['sum', 'count', 'avg', 'min', 'max']);

const FUENTES = {
  ventas: {
    label: 'Ventas',
    permiso: 'ventas.ver',
    alias: 'v',
    campos: CAMPOS_VENTAS,
    repoKey: 'ventaRepo',
  },
  compras: {
    label: 'Compras',
    permiso: 'compras.ver',
    alias: 'c',
    campos: CAMPOS_COMPRAS,
    repoKey: 'compraRepo',
  },
};

function etiquetaDe(campo) {
  return String(campo || '')
    .split('_')
    .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : p))
    .join(' ')
    .replace(/\bIva\b/g, 'IVA')
    .replace(/\bId\b/g, 'ID');
}

function errorPermiso(fuente) {
  const err = new Error(`No tenés permiso para ver la fuente «${fuente.label}» (${fuente.permiso}).`);
  err.status = 403;
  return err;
}

export class ReportesBiService {
  constructor(deps = {}) {
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ model: MODELS.ventas });
    this.compraRepo = deps.compraRepo || new BaseRepository({ model: MODELS.compras });
    this.definicionRepo = deps.definicionRepo || new BaseRepository({ model: MODELS.reportes_guardados });
  }

  _fuente(nombre, user = null) {
    const fuente = FUENTES[String(nombre || '')];
    if (!fuente) throw new Error(`Fuente de reporte no soportada: ${nombre || '(vacía)'}.`);
    if (user && !hasPermission(user, fuente.permiso)) throw errorPermiso(fuente);
    return fuente;
  }

  /** Catálogo para el constructor: solo fuentes que el usuario puede ver. */
  listarFuentes(user = null) {
    return Object.entries(FUENTES)
      .filter(([, f]) => !user || hasPermission(user, f.permiso))
      .map(([clave, f]) => ({
        clave,
        label: f.label,
        campos: f.campos.map((campo) => ({ campo, label: etiquetaDe(campo), numerico: CAMPOS_NUMERICOS.has(campo) })),
        camposNumericos: f.campos.filter((c) => CAMPOS_NUMERICOS.has(c)),
      }));
  }

  /** Valida y normaliza una definición. Lanza errores legibles. */
  normalizarDefinicion(definicion = {}, user = null) {
    const fuente = this._fuente(definicion?.fuente, user);
    const permitidos = new Set(fuente.campos);
    const campoValido = (campo, contexto) => {
      if (!esIdentValido(campo) || !permitidos.has(campo)) {
        throw new Error(`Campo no permitido en ${contexto}: ${campo || '(vacío)'}.`);
      }
      return campo;
    };

    const columnas = [...new Set((Array.isArray(definicion.columnas) ? definicion.columnas : []).map((c) => campoValido(c, 'columnas')))].slice(0, 20);
    const agrupar = definicion.agrupar ? campoValido(definicion.agrupar, 'agrupar por') : null;

    const agregados = (Array.isArray(definicion.agregados) ? definicion.agregados : []).slice(0, 5).map((a) => {
      const campo = campoValido(a?.campo, 'agregados');
      if (!CAMPOS_NUMERICOS.has(campo)) throw new Error(`Solo se puede agregar un campo numérico: ${campo}.`);
      const fn = String(a?.fn || 'sum').toLowerCase();
      if (!FUNCIONES_AGREGADO.has(fn)) throw new Error(`Función de agregado no soportada: ${fn}.`);
      return { campo, fn, alias: `agg_${fn}_${campo}` };
    });

    if (!columnas.length && !agrupar && !agregados.length) {
      throw new Error('La definición necesita al menos una columna, una agrupación o un agregado.');
    }

    const filtros = (Array.isArray(definicion.filtros) ? definicion.filtros : []).slice(0, 10).map((f) => {
      const campo = campoValido(f?.campo, 'filtros');
      const op = String(f?.op || '=').trim();
      if (op === 'between') {
        if (!Array.isArray(f.valor) || f.valor.length !== 2) throw new Error(`El filtro between de ${campo} necesita [desde, hasta].`);
        return { campo, op, valor: f.valor };
      }
      if (op === 'in') {
        if (!Array.isArray(f.valor) || f.valor.length > 100) throw new Error(`El filtro in de ${campo} necesita una lista de hasta 100 valores.`);
        return { campo, op, valor: f.valor };
      }
      if (op === 'contiene') {
        return { campo, op, valor: String(f.valor ?? '').replace(/[%_]/g, '') };
      }
      if (!OPERADORES.has(op)) throw new Error(`Operador no soportado: ${op}.`);
      return { campo, op, valor: f.valor };
    });

    let orden = null;
    if (definicion.orden?.campo) {
      const esAlias = agregados.some((a) => a.alias === definicion.orden.campo);
      const campo = esAlias ? definicion.orden.campo : campoValido(definicion.orden.campo, 'orden');
      const direccion = String(definicion.orden.direccion || 'DESC').toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
      orden = { campo, direccion, esAlias };
    }

    const limite = Math.min(5000, Math.max(1, Math.trunc(Number(definicion.limite) || 500)));
    return { fuente: definicion.fuente, columnas, agrupar, agregados, filtros, orden, limite };
  }

  /** Ejecuta una definición validada. `user` filtra fuentes sin permiso. */
  ejecutar(definicion = {}, user = null) {
    const def = this.normalizarDefinicion(definicion, user);
    const fuente = this._fuente(def.fuente, user);
    const repo = this[fuente.repoKey];
    const alias = fuente.alias;
    const qb = repo.query(alias);

    const salida = [];
    if (def.agrupar) salida.push(`${alias}.${def.agrupar} AS ${def.agrupar}`);
    for (const col of def.columnas) {
      if (col !== def.agrupar) salida.push(`${alias}.${col} AS ${col}`);
    }
    for (const agg of def.agregados) {
      salida.push(`${agg.fn.toUpperCase()}(${alias}.${agg.campo}) AS ${agg.alias}`);
    }
    qb.select(...salida);

    for (const f of def.filtros) {
      const col = `${alias}.${f.campo}`;
      if (f.op === 'between') qb.whereBetween(col, f.valor);
      else if (f.op === 'in') qb.whereIn(col, f.valor);
      else if (f.op === 'contiene') qb.where(col, 'LIKE', `%${f.valor}%`);
      else qb.where(col, f.op, f.valor);
    }

    if (def.agrupar) qb.groupBy(`${alias}.${def.agrupar}`);
    if (def.orden) {
      const colOrden = def.orden.esAlias ? def.orden.campo : `${alias}.${def.orden.campo}`;
      qb.orderBy(colOrden, def.orden.direccion);
    }
    qb.limit(def.limite);

    const filas = qb.all();
    const columnasSalida = [
      ...(def.agrupar ? [{ campo: def.agrupar, label: etiquetaDe(def.agrupar) }] : []),
      ...def.columnas.filter((c) => c !== def.agrupar).map((c) => ({ campo: c, label: etiquetaDe(c) })),
      ...def.agregados.map((a) => ({ campo: a.alias, label: `${a.fn.toUpperCase()} de ${etiquetaDe(a.campo)}` })),
    ];
    return { fuente: def.fuente, columnas: columnasSalida, filas, total: filas.length, limite: def.limite };
  }

  guardarDefinicion({ nombre, fuente, definicion } = {}, user = null) {
    const nombreLimpio = String(nombre || '').trim();
    if (!nombreLimpio) throw new Error('La definición necesita un nombre.');
    const def = this.normalizarDefinicion({ ...(definicion || {}), fuente: fuente || definicion?.fuente }, user);
    const id = this.definicionRepo.create({
      nombre: nombreLimpio,
      fuente: def.fuente,
      definicion_json: JSON.stringify(def),
      activo: 1,
    }, user);
    return this.definicionRepo.findById(id);
  }

  listarDefiniciones(user = null) {
    const rows = this.definicionRepo.query().where('activo', 1).orderBy('id', 'DESC').all();
    return rows
      .map((r) => ({ ...r, definicion: safeParse(r.definicion_json) }))
      .filter((r) => {
        if (!user) return true;
        const f = FUENTES[r.fuente];
        return f ? hasPermission(user, f.permiso) : false;
      });
  }

  ejecutarDefinicion(id, user = null) {
    const fila = this.definicionRepo.findById(Number(id));
    if (!fila) return null;
    const def = safeParse(fila.definicion_json);
    if (!def) throw new Error('La definición guardada está corrupta.');
    return this.ejecutar(def, user);
  }

  eliminarDefinicion(id, user = null) {
    const fila = this.definicionRepo.findById(Number(id));
    if (!fila) return false;
    if (Number(fila.activo) === 0) return true;
    this.definicionRepo.update(fila.id, { activo: 0 }, user);
    return true;
  }
}

function esIdentValido(campo) {
  return /^[a-z][a-z0-9_]*$/.test(String(campo || ''));
}

function safeParse(texto) {
  try { return JSON.parse(texto || '{}'); } catch { return null; }
}

export const defaultReportesBiService = new ReportesBiService();
