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
const CAMPOS_STOCK = ['sku', 'nombre', 'costo', 'costo_promedio', 'precio', 'minimo_compra', 'stock', 'stock_minimo', 'activo', 'plantilla_id'];
const CAMPOS_NUMERICOS = new Set(['total', 'neto', 'iva_monto', 'alicuota_iva', 'contacto_id', 'vendedor_usuario_id', 'comisionista_contacto_id', 'proyecto_id', 'costo', 'costo_promedio', 'precio', 'minimo_compra', 'stock', 'stock_minimo', 'activo', 'plantilla_id']);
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
  stock: {
    label: 'Stock',
    permiso: 'inventario.ver',
    alias: 'p',
    campos: CAMPOS_STOCK,
    repoKey: 'productoRepo',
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
    this.productoRepo = deps.productoRepo || new BaseRepository({ model: MODELS.productos });
    this.definicionRepo = deps.definicionRepo || new BaseRepository({ model: MODELS.reportes_guardados });
    this.tableroRepo = deps.tableroRepo || new BaseRepository({ model: MODELS.tableros_guardados });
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
    // Pivote de dos dimensiones: la segunda agrupación exige la primera.
    const agrupar2 = definicion.agrupar2 ? campoValido(definicion.agrupar2, 'agrupar por (2º)') : null;
    if (agrupar2 && !agrupar) throw new Error('La segunda agrupación necesita una primera agrupación.');
    if (agrupar2 && agrupar2 === agrupar) throw new Error('Las dos agrupaciones no pueden ser el mismo campo.');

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
    return { fuente: definicion.fuente, columnas, agrupar, agrupar2, agregados, filtros, orden, limite };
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
    if (def.agrupar2) salida.push(`${alias}.${def.agrupar2} AS ${def.agrupar2}`);
    for (const col of def.columnas) {
      if (col !== def.agrupar && col !== def.agrupar2) salida.push(`${alias}.${col} AS ${col}`);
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
    if (def.agrupar2) qb.groupBy(`${alias}.${def.agrupar2}`);
    if (def.orden) {
      const colOrden = def.orden.esAlias ? def.orden.campo : `${alias}.${def.orden.campo}`;
      qb.orderBy(colOrden, def.orden.direccion);
    }
    qb.limit(def.limite);

    const filas = qb.all();
    const columnasSalida = [
      ...(def.agrupar ? [{ campo: def.agrupar, label: etiquetaDe(def.agrupar) }] : []),
      ...(def.agrupar2 ? [{ campo: def.agrupar2, label: etiquetaDe(def.agrupar2) }] : []),
      ...def.columnas.filter((c) => c !== def.agrupar && c !== def.agrupar2).map((c) => ({ campo: c, label: etiquetaDe(c) })),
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

  /**
   * PDF por el motor declarativo (§21): una tabla genérica por sección con
   * las mismas columnas que devuelve `ejecutar`. `secciones`:
   * [{ titulo, columnas: [{campo,label}], filas }].
   */
  async generarPdfSecciones({ titulo = 'Reporte', secciones = [] } = {}) {
    const { renderDocument } = await import('../../../core/print/declarative.js');
    const { getEmpresaConfig } = await import('./configService.js');
    const bloques = [];
    for (const sec of secciones) {
      const columnas = Array.isArray(sec.columnas) ? sec.columnas : [];
      if (!columnas.length) continue;
      if (sec.titulo) bloques.push({ tipo: 'seccion', titulo: String(sec.titulo) });
      const anchoCol = Math.max(14, Math.floor(160 / columnas.length));
      bloques.push({
        tipo: 'tabla',
        columnas: columnas.map((c) => {
          const esAgg = String(c.campo || '').startsWith('agg_');
          const esMoney = esAgg || ['total', 'neto', 'precio', 'costo', 'costo_promedio'].includes(c.campo);
          const esNum = esAgg || CAMPOS_NUMERICOS.has(c.campo);
          return {
            clave: c.campo,
            label: c.label || etiquetaDe(c.campo),
            ancho: anchoCol,
            ...(esNum ? { align: 'right', formato: esMoney ? 'money' : 'num' } : {}),
          };
        }),
        filas: (sec.filas || []).slice(0, 300),
      });
    }
    if (!bloques.length) bloques.push({ tipo: 'parrafos', items: [{ texto: 'Sin resultados para mostrar.' }] });
    const emp = getEmpresaConfig() || {};
    const buffer = renderDocument({
      formato: 'A4',
      encabezado: { tipo: 'empresa', titulo: String(titulo || 'Reporte') },
      bloques,
      pieTexto: `Generado el ${new Date().toISOString().slice(0, 10)}`,
    }, emp);
    const slug = String(titulo || 'reporte').normalize('NFD').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'reporte';
    return { buffer, filename: `${slug}.pdf` };
  }

  /** PDF de una ejecución de reporte (mismo contenido que el CSV). */
  async generarPdfReporte({ titulo = 'Reporte', resultado = null } = {}) {
    return this.generarPdfSecciones({
      titulo,
      secciones: [{ columnas: resultado?.columnas || [], filas: resultado?.filas || [] }],
    });
  }

  // ── Tableros: composición de widgets sobre reportes guardados ──

  _normalizarWidgets(widgets = []) {
    const lista = Array.isArray(widgets) ? widgets : [];
    if (lista.length > 12) throw new Error('Un tablero puede tener hasta 12 widgets.');
    return lista.map((w) => {
      const reporteId = Math.trunc(Number(w?.reporte_id) || 0);
      if (!reporteId) throw new Error('Cada widget necesita un reporte guardado (reporte_id).');
      if (!this.definicionRepo.findById(reporteId)) throw new Error(`El reporte guardado #${reporteId} no existe.`);
      const tipo = ['tabla', 'grafico', 'kpi'].includes(w?.tipo) ? w.tipo : 'tabla';
      const ancho = [3, 4, 6, 12].includes(Number(w?.ancho)) ? Number(w.ancho) : 6;
      return { reporte_id: reporteId, tipo, ancho, titulo: String(w?.titulo || '').trim().slice(0, 80) };
    });
  }

  guardarTablero({ nombre, widgets } = {}, user = null) {
    const nombreLimpio = String(nombre || '').trim();
    if (!nombreLimpio) throw new Error('El tablero necesita un nombre.');
    const widgetsNorm = this._normalizarWidgets(widgets);
    const id = this.tableroRepo.create({
      nombre: nombreLimpio,
      definicion_json: JSON.stringify({ widgets: widgetsNorm }),
      activo: 1,
    }, user);
    return this.tableroRepo.findById(id);
  }

  listarTableros() {
    return this.tableroRepo.query().where('activo', 1).orderBy('id', 'DESC').all()
      .map((r) => ({ ...r, definicion: safeParse(r.definicion_json) }));
  }

  agregarWidgetTablero(id, widget = {}, user = null) {
    const fila = this.tableroRepo.findById(Number(id));
    if (!fila || Number(fila.activo) === 0) return null;
    const def = safeParse(fila.definicion_json) || { widgets: [] };
    const actuales = Array.isArray(def.widgets) ? def.widgets : [];
    const nuevos = this._normalizarWidgets([...actuales, widget]);
    this.tableroRepo.update(fila.id, { definicion_json: JSON.stringify({ widgets: nuevos }) }, user);
    return this.tableroRepo.findById(fila.id);
  }

  ejecutarTablero(id, user = null) {
    const fila = this.tableroRepo.findById(Number(id));
    if (!fila || Number(fila.activo) === 0) return null;
    const def = safeParse(fila.definicion_json);
    const widgetsDef = Array.isArray(def?.widgets) ? def.widgets : [];
    const widgets = widgetsDef.map((w) => {
      const reporte = this.definicionRepo.findById(Number(w.reporte_id));
      const base = {
        reporte_id: Number(w.reporte_id),
        tipo: w.tipo || 'tabla',
        ancho: Number(w.ancho) || 6,
        titulo: String(w.titulo || reporte?.nombre || 'Widget'),
      };
      try {
        const res = this.ejecutarDefinicion(Number(w.reporte_id), user);
        if (!res) return { ...base, error: 'El reporte ya no existe.' };
        let valor = null;
        if (base.tipo === 'kpi') {
          const colAgg = (res.columnas || []).find((c) => String(c.campo).startsWith('agg_')) || (res.columnas || [])[(res.columnas || []).length - 1];
          valor = colAgg ? (res.filas?.[0]?.[colAgg.campo] ?? null) : null;
        }
        return { ...base, columnas: res.columnas, filas: res.filas, total: res.total, valor };
      } catch (err) {
        return { ...base, error: String(err?.message || err) };
      }
    });
    return { tablero: { id: fila.id, nombre: fila.nombre }, widgets };
  }

  eliminarTablero(id, user = null) {
    const fila = this.tableroRepo.findById(Number(id));
    if (!fila) return false;
    if (Number(fila.activo) === 0) return true;
    this.tableroRepo.update(fila.id, { activo: 0 }, user);
    return true;
  }

  /**
   * Preset «Panel del dueño»: definiciones + tablero de arranque, idempotente
   * por nombre dentro de la empresa. Las fechas nacen al crear (primer día
   * del mes / últimos 14 días); para refrescar el período se borra el tablero
   * y se vuelve a crear.
   */
  asegurarPanelDueno(user = null) {
    const hoy = new Date();
    const isoDia = (d) => d.toISOString().slice(0, 10);
    const primerDiaMes = isoDia(new Date(hoy.getFullYear(), hoy.getMonth(), 1));
    const hace13 = new Date(hoy); hace13.setDate(hace13.getDate() - 13);
    const desde14 = isoDia(hace13);
    const confirmadas = [{ campo: 'estado', op: 'in', valor: ['Confirmada', 'Entregada'] }];

    const definicionesPreset = [
      {
        nombre: 'Panel: Ventas del mes',
        definicion: {
          fuente: 'ventas',
          agregados: [{ campo: 'total', fn: 'sum' }],
          filtros: [...confirmadas, { campo: 'fecha', op: '>=', valor: primerDiaMes }],
        },
      },
      {
        nombre: 'Panel: Cantidad de ventas',
        definicion: {
          fuente: 'ventas',
          agregados: [{ campo: 'total', fn: 'count' }],
          filtros: [...confirmadas, { campo: 'fecha', op: '>=', valor: primerDiaMes }],
        },
      },
      {
        nombre: 'Panel: Ticket promedio',
        definicion: {
          fuente: 'ventas',
          agregados: [{ campo: 'total', fn: 'avg' }],
          filtros: [...confirmadas, { campo: 'fecha', op: '>=', valor: primerDiaMes }],
        },
      },
      {
        nombre: 'Panel: Ventas por canal',
        definicion: {
          fuente: 'ventas',
          agrupar: 'external_source',
          agregados: [{ campo: 'total', fn: 'sum' }],
          filtros: [...confirmadas, { campo: 'fecha', op: '>=', valor: primerDiaMes }],
          orden: { campo: 'agg_sum_total', direccion: 'DESC' },
        },
      },
      {
        nombre: 'Panel: Flujo ventas 14 días',
        definicion: {
          fuente: 'ventas',
          agrupar: 'fecha',
          columnas: ['fecha'],
          agregados: [{ campo: 'total', fn: 'sum' }],
          filtros: [...confirmadas, { campo: 'fecha', op: '>=', valor: desde14 }],
          orden: { campo: 'fecha', direccion: 'ASC' },
        },
      },
      {
        nombre: 'Panel: Flujo compras 14 días',
        definicion: {
          fuente: 'compras',
          agrupar: 'fecha',
          columnas: ['fecha'],
          agregados: [{ campo: 'total', fn: 'sum' }],
          filtros: [{ campo: 'estado', op: '=', valor: 'Confirmado' }, { campo: 'fecha', op: '>=', valor: desde14 }],
          orden: { campo: 'fecha', direccion: 'ASC' },
        },
      },
    ];

    const idsPorNombre = new Map();
    for (const preset of definicionesPreset) {
      const existente = this.definicionRepo.query().where('nombre', preset.nombre).where('activo', 1).get();
      if (existente) {
        idsPorNombre.set(preset.nombre, existente.id);
      } else {
        const creada = this.guardarDefinicion({ nombre: preset.nombre, fuente: preset.definicion.fuente, definicion: preset.definicion }, user);
        idsPorNombre.set(preset.nombre, creada.id);
      }
    }

    const tableroExistente = this.tableroRepo.query().where('nombre', 'Panel del dueño').where('activo', 1).get();
    if (tableroExistente) return tableroExistente;

    return this.guardarTablero({
      nombre: 'Panel del dueño',
      widgets: [
        { reporte_id: idsPorNombre.get('Panel: Ventas del mes'), tipo: 'kpi', ancho: 4, titulo: 'Ventas del mes' },
        { reporte_id: idsPorNombre.get('Panel: Cantidad de ventas'), tipo: 'kpi', ancho: 4, titulo: 'Cantidad de ventas' },
        { reporte_id: idsPorNombre.get('Panel: Ticket promedio'), tipo: 'kpi', ancho: 4, titulo: 'Ticket promedio' },
        { reporte_id: idsPorNombre.get('Panel: Ventas por canal'), tipo: 'grafico', ancho: 6, titulo: 'Ventas por canal (mes)' },
        { reporte_id: idsPorNombre.get('Panel: Ventas por canal'), tipo: 'tabla', ancho: 6, titulo: 'Ventas por canal (mes)' },
        { reporte_id: idsPorNombre.get('Panel: Flujo ventas 14 días'), tipo: 'grafico', ancho: 6, titulo: 'Ventas — últimos 14 días' },
        { reporte_id: idsPorNombre.get('Panel: Flujo compras 14 días'), tipo: 'grafico', ancho: 6, titulo: 'Compras — últimos 14 días' },
      ],
    }, user);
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
