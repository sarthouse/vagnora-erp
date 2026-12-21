import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_OP_STOCK } from '../../../core/stateMachine.js';
import { createOperacionStock, confirmarOperacionStock } from './operacionStockService.js';
import { featureEnabled } from '../../base/services/featureFlagsService.js';

const TIPO_OP_MAP = { recepcion: 'recepcion', interno: 'traslado', despacho: 'entrega' };
export const STOCK_RUTAS_MAX_PROFUNDIDAD = 5;

function ahoraIso() {
  return new Date().toISOString();
}

export class StockRutasService {
  constructor(deps = {}) {
    this.rutaRepo = deps.rutaRepo || new BaseRepository({ model: MODELS.stock_rutas });
    this.reglaRepo = deps.reglaRepo || new BaseRepository({ model: MODELS.stock_ruta_reglas });
    this.operacionRepo = deps.operacionRepo || new BaseRepository({ model: MODELS.operaciones_stock });
    this.crearOperacionFn = deps.crearOperacionFn || createOperacionStock;
    this.stockQuantRepo = deps.stockQuantRepo || new BaseRepository({ model: MODELS.stock_quants });
    this.ubicacionRepo = deps.ubicacionRepo || new BaseRepository({ model: MODELS.ubicaciones });
    this.confirmarOperacionFn = deps.confirmarOperacionFn || confirmarOperacionStock;
  }

  listRutas() {
    return this.rutaRepo.query().orderBy('id', 'DESC').all().map((r) => ({
      ...r,
      reglas: this.reglaRepo.query().where('ruta_id', r.id).orderBy('secuencia', 'ASC').all(),
    }));
  }

  getRuta(id) {
    const ruta = this.rutaRepo.findById(Number(id));
    if (!ruta) return null;
    return { ...ruta, reglas: this.reglaRepo.query().where('ruta_id', ruta.id).orderBy('secuencia', 'ASC').all() };
  }

  createRuta(b = {}, user = null) {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw new Error('El nombre de la ruta es obligatorio.');
    const ahora = ahoraIso();
    const id = this.rutaRepo.create({
      nombre,
      activa: b.activa === undefined ? 1 : (b.activa ? 1 : 0),
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.rutaRepo.findById(id);
  }

  updateRuta(id, b = {}, user = null) {
    const ex = this.rutaRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: ahoraIso() };
    if (b.nombre !== undefined) patch.nombre = String(b.nombre || '').trim() || ex.nombre;
    if (b.activa !== undefined) patch.activa = b.activa ? 1 : 0;
    this.rutaRepo.update(ex.id, patch, user);
    return this.rutaRepo.findById(ex.id);
  }

  deleteRuta(id) {
    return this.rutaRepo.delete(Number(id));
  }

  listReglas({ ruta_id = null } = {}) {
    const qb = this.reglaRepo.query('r')
      .select('r.*', "COALESCE(uo.nombre, '') as origen_nombre", "COALESCE(ud.nombre, '') as destino_nombre")
      .leftJoin('ubicaciones', 'uo', 'uo.id', 'r.ubicacion_origen_id')
      .leftJoin('ubicaciones', 'ud', 'ud.id', 'r.ubicacion_destino_id')
      .where('r.ruta_id', Number(ruta_id || 0))
      .orderBy('r.secuencia', 'ASC');
    return ruta_id ? qb.all() : this.reglaRepo.query().orderBy('ruta_id', 'ASC').orderBy('secuencia', 'ASC').all();
  }

  createRegla(b = {}, user = null) {
    const rutaId = Number(b.ruta_id || 0);
    if (!rutaId || !this.rutaRepo.findById(rutaId)) throw new Error('La ruta indicada no existe.');
    const tipo = String(b.tipo || 'push');
    if (!['push', 'pull'].includes(tipo)) throw new Error(`Tipo de regla inválido: ${tipo}.`);
    const tipoOp = String(b.tipo_operacion || 'interno');
    if (!['recepcion', 'interno', 'despacho'].includes(tipoOp)) throw new Error(`Tipo de operación inválido: ${tipoOp}.`);
    const id = this.reglaRepo.create({
      ruta_id: rutaId,
      secuencia: Math.max(1, Math.trunc(Number(b.secuencia) || 1)),
      tipo,
      ubicacion_origen_id: Number(b.ubicacion_origen_id),
      ubicacion_destino_id: Number(b.ubicacion_destino_id),
      tipo_operacion: tipoOp,
      auto_confirmar: b.auto_confirmar ? 1 : 0,
      requiere_qc: b.requiere_qc ? 1 : 0,
      producto_id: b.producto_id ? Number(b.producto_id) : null,
      stock_minimo: b.stock_minimo !== undefined && b.stock_minimo !== null && b.stock_minimo !== '' ? Number(b.stock_minimo) : null,
      cantidad_reposicion: b.cantidad_reposicion !== undefined && b.cantidad_reposicion !== null && b.cantidad_reposicion !== '' ? Number(b.cantidad_reposicion) : null,
      horario_push: String(b.horario_push || '').trim().slice(0, 5),
    }, user);
    return this.reglaRepo.findById(id);
  }

  updateRegla(id, b = {}, user = null) {
    const ex = this.reglaRepo.findById(Number(id));
    if (!ex) return null;
    const patch = {};
    if (b.secuencia !== undefined) patch.secuencia = Math.max(1, Math.trunc(Number(b.secuencia) || 1));
    if (b.tipo !== undefined) patch.tipo = b.tipo;
    if (b.ubicacion_origen_id !== undefined) patch.ubicacion_origen_id = Number(b.ubicacion_origen_id);
    if (b.ubicacion_destino_id !== undefined) patch.ubicacion_destino_id = Number(b.ubicacion_destino_id);
    if (b.tipo_operacion !== undefined) patch.tipo_operacion = b.tipo_operacion;
    if (b.auto_confirmar !== undefined) patch.auto_confirmar = b.auto_confirmar ? 1 : 0;
    if (b.requiere_qc !== undefined) patch.requiere_qc = b.requiere_qc ? 1 : 0;
    if (b.producto_id !== undefined) patch.producto_id = b.producto_id ? Number(b.producto_id) : null;
    if (b.stock_minimo !== undefined) patch.stock_minimo = b.stock_minimo === null || b.stock_minimo === '' ? null : Number(b.stock_minimo);
    if (b.cantidad_reposicion !== undefined) patch.cantidad_reposicion = b.cantidad_reposicion === null || b.cantidad_reposicion === '' ? null : Number(b.cantidad_reposicion);
    if (b.horario_push !== undefined) patch.horario_push = String(b.horario_push || '').trim().slice(0, 5);
    this.reglaRepo.update(ex.id, patch, user);
    return this.reglaRepo.findById(ex.id);
  }

  deleteRegla(id) {
    return this.reglaRepo.delete(Number(id));
  }

  _reglasActivasDe(tipo) {
    const rutasActivas = new Set(this.rutaRepo.query().where('activa', 1).all().map((r) => Number(r.id)));
    return this.reglaRepo.query().where('tipo', tipo).orderBy('secuencia', 'ASC').all()
      .filter((r) => rutasActivas.has(Number(r.ruta_id)));
  }

  _generarOperacionEncadenada({ regla, lineas, origenOperacionId, referenciaId, user }) {
    const tipoOp = TIPO_OP_MAP[regla.tipo_operacion] || 'traslado';
    const creadaId = this.crearOperacionFn({
      tipo: tipoOp,
      estado: ESTADOS_OP_STOCK.BORRADOR,
      ubicacion_origen_id: Number(regla.ubicacion_origen_id),
      ubicacion_destino_id: Number(regla.ubicacion_destino_id),
      referencia_tipo: 'stock_ruta',
      referencia_id: referenciaId || null,
      origen_operacion_id: origenOperacionId || null,
      motivo: `Ruta de stock #${regla.ruta_id} (${regla.tipo})`,
      lineas: (lineas || []).map((l) => ({
        producto_id: Number(l.producto_id),
        lote_id: l.lote_id || null,
        lote: String(l.lote_codigo || l.lote || ''),
        descripcion: l.descripcion || '',
        cantidad: Number(l.cantidad || 0),
        udm: l.udm || 'unidades',
      })),
    }, user);
    const opId = typeof creadaId === 'object' ? (creadaId.id ?? creadaId) : creadaId;
    if (Number(regla.auto_confirmar) === 1 && Number(regla.requiere_qc) !== 1) {
      try { this.confirmarOperacionFn(opId, {}, user); } catch { /* queda en borrador si la confirmación no aplica */ }
    }
    return opId;
  }

  _profundidadDe(origenOperacionId, tope = STOCK_RUTAS_MAX_PROFUNDIDAD) {
    let prof = 0;
    let actualId = origenOperacionId ? Number(origenOperacionId) : null;
    const vistos = new Set();
    while (actualId && prof < tope + 2) {
      if (vistos.has(actualId)) return tope + 1;
      vistos.add(actualId);
      const op = this.operacionRepo.findById(actualId);
      if (!op?.origen_operacion_id) break;
      prof += 1;
      actualId = Number(op.origen_operacion_id);
    }
    return prof;
  }

  /**
   * Push: al confirmar una operación, si su destino es el origen de una
   * regla push activa, se encadena la operación siguiente. Guarda anti-bucle
   * por profundidad (origen_operacion_id) con máximo 5.
   */
  evaluarReglasPush(operacionConfirmada, lineas = [], user = null) {
    if (!featureEnabled('inventario', 'rutas_stock')) return { generadas: [], motivo: 'funcion_deshabilitada' };
    const op = operacionConfirmada?.operacion || operacionConfirmada;
    if (!op?.id || !op.ubicacion_destino_id) return { generadas: [] };
    const profundidad = this._profundidadDe(op.origen_operacion_id);
    if (profundidad >= STOCK_RUTAS_MAX_PROFUNDIDAD) return { generadas: [], motivo: 'profundidad_maxima' };
    const productosLineas = new Set((lineas || []).map((l) => Number(l.producto_id)).filter(Boolean));
    const horaActual = new Date().toTimeString().slice(0, 5);
    const reglas = this._reglasActivasDe('push')
      .filter((r) => Number(r.ubicacion_origen_id) === Number(op.ubicacion_destino_id))
      .filter((r) => !r.producto_id || productosLineas.has(Number(r.producto_id)))
      .filter((r) => !r.horario_push || horaActual >= String(r.horario_push).slice(0, 5));
    const generadas = [];
    for (const regla of reglas) {
      const opId = this._generarOperacionEncadenada({
        regla, lineas, origenOperacionId: op.id, referenciaId: op.referencia_id || null, user,
      });
      if (opId) generadas.push(Number(opId));
    }
    return { generadas };
  }

  /**
   * Pull: para abastecer `ubicacionDestinoId` con `cantidad` de un producto,
   * se genera la cadena de movimientos hacia atrás (cada regla trae stock
   * desde su origen, y recursivamente se abastece ese origen).
   */
  evaluarReglasPull({ productoId, ubicacionDestinoId, cantidad = 1, user = null, profundidad = 0, origenOperacionId = null } = {}) {
    if (!featureEnabled('inventario', 'rutas_stock')) return { generadas: [], motivo: 'funcion_deshabilitada' };
    if (profundidad > STOCK_RUTAS_MAX_PROFUNDIDAD) return { generadas: [], motivo: 'profundidad_maxima' };
    const reglas = this._reglasActivasDe('pull')
      .filter((r) => Number(r.ubicacion_destino_id) === Number(ubicacionDestinoId));
    const generadas = [];
    for (const regla of reglas) {
      const opId = this._generarOperacionEncadenada({
        regla,
        lineas: [{ producto_id: Number(productoId), cantidad: Number(cantidad) || 1, udm: 'unidades' }],
        origenOperacionId,
        referenciaId: null,
        user,
      });
      if (opId) generadas.push(Number(opId));
      const haciaAtras = this.evaluarReglasPull({
        productoId,
        ubicacionDestinoId: Number(regla.ubicacion_origen_id),
        cantidad,
        user,
        profundidad: profundidad + 1,
        origenOperacionId: opId,
      });
      generadas.push(...haciaAtras.generadas);
    }
    return { generadas };
  }
  _stockEnUbicacion(productoId, ubicacionId) {
    const fisicas = new Set(this.ubicacionRepo.query().whereIn('tipo', ['interna', 'dedicada']).all().map((u) => Number(u.id)));
    if (!fisicas.has(Number(ubicacionId))) fisicas.add(Number(ubicacionId));
    return this.stockQuantRepo.query()
      .where('producto_id', Number(productoId))
      .where('ubicacion_id', Number(ubicacionId))
      .all()
      .reduce((s2, q) => s2 + Math.max(0, Number(q.cantidad || 0) - Number(q.cantidad_reservada || 0)), 0);
  }

  /**
   * Pull por stock mínimo: para cada regla pull con stock_minimo definido,
   * si el stock del destino está debajo del mínimo se genera la operación
   * por cantidad_reposicion (o el faltante hasta el mínimo).
   */
  evaluarPullPorStockMinimo(b = {}, userArg = null) {
    if (!featureEnabled('inventario', 'rutas_stock')) return { generadas: [], evaluadas: [], motivo: 'funcion_deshabilitada' };
    const user = userArg || b?.user || null;
    const generadas = [];
    const evaluadas = [];
    for (const regla of this._reglasActivasDe('pull')) {
      if (regla.stock_minimo === null || regla.stock_minimo === undefined) continue;
      if (!regla.producto_id) continue;
      const actual = this._stockEnUbicacion(regla.producto_id, regla.ubicacion_destino_id);
      const minimo = Number(regla.stock_minimo);
      const cantidad = regla.cantidad_reposicion !== null && regla.cantidad_reposicion !== undefined
        ? Number(regla.cantidad_reposicion)
        : Math.max(0, minimo - actual);
      evaluadas.push({ regla_id: regla.id, producto_id: regla.producto_id, stock_actual: actual, stock_minimo: minimo, cantidad_a_reponer: cantidad });
      if (actual >= minimo || !(cantidad > 0)) continue;
      const opId = this._generarOperacionEncadenada({
        regla,
        lineas: [{ producto_id: Number(regla.producto_id), cantidad }],
        origenOperacionId: null,
        referenciaId: null,
        user,
      });
      if (opId) generadas.push(Number(opId));
    }
    return { generadas, evaluadas };
  }

  /** Tablero de flujo: resumen por ruta y estado de las operaciones encadenadas. */
  getTableroFlujo() {
    const rutas = this.listRutas();
    const encadenadas = this.operacionRepo.query().all().filter((o) => o.origen_operacion_id || o.referencia_tipo === 'stock_ruta');
    const porEstado = {};
    for (const op of encadenadas) porEstado[op.estado] = (porEstado[op.estado] || 0) + 1;
    return {
      rutas: rutas.map((r) => ({
        id: r.id,
        nombre: r.nombre,
        activa: r.activa,
        reglas_push: (r.reglas || []).filter((g) => g.tipo === 'push').length,
        reglas_pull: (r.reglas || []).filter((g) => g.tipo === 'pull').length,
        reglas_qc: (r.reglas || []).filter((g) => Number(g.requiere_qc) === 1).length,
      })),
      operaciones_encadenadas: encadenadas.length,
      por_estado: porEstado,
      pendientes_qc: encadenadas.filter((o) => o.estado === ESTADOS_OP_STOCK.BORRADOR).length,
    };
  }
}

export const defaultStockRutasService = new StockRutasService();
