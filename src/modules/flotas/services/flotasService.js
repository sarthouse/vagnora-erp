import { BaseRepository } from '../../../core/BaseRepository.js';
import { createStateMachine, ESTADOS_HOJA_RUTA } from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';

const EHR = ESTADOS_HOJA_RUTA;
export const HOJA_RUTA_SM = createStateMachine({
  [EHR.BORRADOR]: [EHR.CONFIRMADA, EHR.CANCELADA],
  [EHR.CONFIRMADA]: [EHR.COMPLETADA, EHR.CANCELADA],
  [EHR.COMPLETADA]: [],
  [EHR.CANCELADA]: [],
}, { label: 'Hoja de ruta' });

const ESTADOS_PARADA = ['Pendiente', 'Entregada', 'Omitida'];

function siguienteNumero(repo, prefijo) {
  const rows = repo.query().select('numero').all();
  let max = 0;
  for (const r of rows) {
    const m = String(r.numero || '').match(/(\d+)$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefijo}-${String(max + 1).padStart(6, '0')}`;
}

function textoDireccionContacto(c) {
  if (!c) return '';
  return [c.direccion || c.direccion_fiscal, c.localidad, c.provincia]
    .map((p) => String(p || '').trim()).filter(Boolean).join(', ');
}

export class FlotasService {
  constructor(deps = {}) {
    this.vehiculoRepo = deps.vehiculoRepo || new BaseRepository({ model: MODELS.flotas_vehiculos });
    this.hojaRepo = deps.hojaRepo || new BaseRepository({ model: MODELS.hojas_ruta });
    this.paradaRepo = deps.paradaRepo || new BaseRepository({ model: MODELS.hoja_ruta_paradas });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ model: MODELS.contactos });
    this.operacionRepo = deps.operacionRepo || new BaseRepository({ model: MODELS.operaciones_stock });
  }

  // ── Vehículos ──────────────────────────────────────────────────────────────

  listVehiculos({ soloActivos = false } = {}) {
    const qb = this.vehiculoRepo.query('v')
      .select('v.*', "COALESCE(ct.nombre, '') as transportista_nombre")
      .leftJoin('contactos', 'ct', 'ct.id', 'v.transportista_contacto_id')
      .orderBy('v.patente', 'ASC');
    if (soloActivos) qb.where('v.activo', 1);
    return qb.all();
  }

  getVehiculo(id) {
    return this.vehiculoRepo.findById(Number(id));
  }

  createVehiculo(b = {}, user = null) {
    const patente = String(b.patente || '').trim().toUpperCase();
    if (!patente) throw new Error('La patente del vehículo es obligatoria.');
    const duplicado = this.vehiculoRepo.query().where('patente', patente).get();
    if (duplicado) throw new Error(`Ya existe un vehículo con la patente ${patente} en esta empresa.`);
    const ahora = new Date().toISOString();
    const id = this.vehiculoRepo.create({
      patente,
      descripcion: String(b.descripcion || '').trim(),
      transportista_contacto_id: b.transportista_contacto_id ? Number(b.transportista_contacto_id) : null,
      vencimiento_vtv: b.vencimiento_vtv ? String(b.vencimiento_vtv).slice(0, 10) : '',
      vencimiento_seguro: b.vencimiento_seguro ? String(b.vencimiento_seguro).slice(0, 10) : '',
      vencimiento_ruta: b.vencimiento_ruta ? String(b.vencimiento_ruta).slice(0, 10) : '',
      activo: b.activo === undefined ? 1 : (b.activo ? 1 : 0),
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.vehiculoRepo.findById(id);
  }

  updateVehiculo(id, b = {}, user = null) {
    const ex = this.vehiculoRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: new Date().toISOString() };
    if (b.patente !== undefined) {
      const patente = String(b.patente || '').trim().toUpperCase();
      if (!patente) throw new Error('La patente es obligatoria.');
      const duplicado = this.vehiculoRepo.query().where('patente', patente).get();
      if (duplicado && Number(duplicado.id) !== Number(ex.id)) throw new Error(`Ya existe un vehículo con la patente ${patente} en esta empresa.`);
      patch.patente = patente;
    }
    if (b.descripcion !== undefined) patch.descripcion = String(b.descripcion || '').trim();
    if (b.transportista_contacto_id !== undefined) patch.transportista_contacto_id = b.transportista_contacto_id ? Number(b.transportista_contacto_id) : null;
    for (const campo of ['vencimiento_vtv', 'vencimiento_seguro', 'vencimiento_ruta']) {
      if (b[campo] !== undefined) patch[campo] = b[campo] ? String(b[campo]).slice(0, 10) : '';
    }
    if (b.activo !== undefined) patch.activo = b.activo ? 1 : 0;
    this.vehiculoRepo.update(ex.id, patch, user);
    return this.vehiculoRepo.findById(ex.id);
  }

  deleteVehiculo(id) {
    const ex = this.vehiculoRepo.findById(Number(id));
    if (!ex) return false;
    const margen = this.hojaRepo.query().where('vehiculo_id', ex.id).whereIn('estado', [ESTADOS_HOJA_RUTA.BORRADOR, ESTADOS_HOJA_RUTA.CONFIRMADA]).count();
    if (margen > 0) throw new Error('El vehículo tiene hojas de ruta abiertas; cancelalas o completalas primero.');
    return this.vehiculoRepo.delete(ex.id);
  }

  // ── Hojas de ruta ──────────────────────────────────────────────────────────

  listHojas({ estado = null, fecha = null } = {}) {
    const qb = this.hojaRepo.query('hr')
      .select(
        'hr.*',
        "COALESCE(v.patente, '') as vehiculo_patente",
        "COALESCE(ct.nombre, '') as chofer_nombre",
      )
      .leftJoin('flotas_vehiculos', 'v', 'v.id', 'hr.vehiculo_id')
      .leftJoin('contactos', 'ct', 'ct.id', 'hr.chofer_contacto_id')
      .orderBy('hr.fecha', 'DESC').orderBy('hr.id', 'DESC');
    if (estado) qb.where('hr.estado', String(estado));
    if (fecha) qb.where('hr.fecha', String(fecha).slice(0, 10));
    return qb.all();
  }

  getHoja(id) {
    const hoja = this.hojaRepo.findById(Number(id));
    if (!hoja) return null;
    const paradas = this.paradaRepo.query('p')
      .select('p.*', "COALESCE(ct.nombre, '') as contacto_nombre", "COALESCE(os.numero, '') as operacion_numero", "COALESCE(os.codigo_seguimiento, '') as codigo_seguimiento", "COALESCE(me.nombre, COALESCE(os.envio, '')) as proveedor_envio")
      .leftJoin('contactos', 'ct', 'ct.id', 'p.contacto_id')
      .leftJoin('operaciones_stock', 'os', 'os.id', 'p.operacion_stock_id')
      .leftJoin('metodos_envio', 'me', 'me.id', 'os.metodo_envio_id')
      .where('p.hoja_ruta_id', Number(id))
      .orderBy('p.orden', 'ASC').orderBy('p.id', 'ASC')
      .all();
    return { ...hoja, paradas };
  }

  createHoja(b = {}, user = null) {
    const fecha = String(b.fecha || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const ahora = new Date().toISOString();
    return this.hojaRepo.transaction(() => {
      const id = this.hojaRepo.create({
        numero: siguienteNumero(this.hojaRepo, 'HR'),
        fecha,
        vehiculo_id: b.vehiculo_id ? Number(b.vehiculo_id) : null,
        chofer_contacto_id: b.chofer_contacto_id ? Number(b.chofer_contacto_id) : null,
        estado: ESTADOS_HOJA_RUTA.BORRADOR,
        observaciones: String(b.observaciones || '').trim(),
        creado_en: ahora,
        actualizado_en: ahora,
      }, user);
      return this.getHoja(id);
    });
  }

  updateHoja(id, b = {}, user = null) {
    const ex = this.hojaRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: new Date().toISOString() };
    if (b.fecha !== undefined) patch.fecha = String(b.fecha || '').slice(0, 10);
    if (b.vehiculo_id !== undefined) patch.vehiculo_id = b.vehiculo_id ? Number(b.vehiculo_id) : null;
    if (b.chofer_contacto_id !== undefined) patch.chofer_contacto_id = b.chofer_contacto_id ? Number(b.chofer_contacto_id) : null;
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();
    this.hojaRepo.update(ex.id, patch, user);
    return this.getHoja(ex.id);
  }

  cambiarEstadoHoja(id, estado, user = null) {
    const ex = this.hojaRepo.findById(Number(id));
    if (!ex) return null;
    HOJA_RUTA_SM.assertTransition(ex.estado, String(estado || ''), { allowSame: true });
    this.hojaRepo.update(ex.id, { estado: String(estado), actualizado_en: new Date().toISOString() }, user);
    return this.getHoja(ex.id);
  }

  /**
   * Agrega una parada desde un remito (operación de stock): snapshot de
   * contacto/dirección/coordenadas y vínculo inverso en la operación
   * (hoja_ruta_id + vehiculo_id de la hoja, con patente autocompletada).
   */
  agregarParadaDesdeRemito(hojaId, { operacion_stock_id, orden = null, direccion = null, observaciones = '' } = {}, user = null) {
    const hoja = this.hojaRepo.findById(Number(hojaId));
    if (!hoja) throw new Error('Hoja de ruta no encontrada.', );
    if (hoja.estado === ESTADOS_HOJA_RUTA.COMPLETADA || hoja.estado === ESTADOS_HOJA_RUTA.CANCELADA) {
      throw new Error('La hoja de ruta ya está cerrada: no acepta nuevas paradas.');
    }
    const op = this.operacionRepo.findById(Number(operacion_stock_id));
    if (!op) throw new Error('La operación de stock indicada no existe.');
    const contacto = op.contacto_id ? this.contactoRepo.findById(Number(op.contacto_id)) : null;
    return this.paradaRepo.transaction(() => {
      const maxOrden = this.paradaRepo.query().where('hoja_ruta_id', hoja.id).orderBy('orden', 'DESC').get();
      const id = this.paradaRepo.create({
        hoja_ruta_id: hoja.id,
        orden: orden !== null && orden !== undefined ? Number(orden) : Number(maxOrden?.orden || 0) + 1,
        operacion_stock_id: op.id,
        contacto_id: op.contacto_id ? Number(op.contacto_id) : null,
        direccion: direccion !== null && direccion !== undefined ? String(direccion) : textoDireccionContacto(contacto),
        lat: contacto?.lat ?? null,
        lng: contacto?.lng ?? null,
        estado_parada: 'Pendiente',
        observaciones: String(observaciones || '').trim(),
      }, user);
      this.operacionRepo.update(op.id, {
        hoja_ruta_id: hoja.id,
        vehiculo_id: hoja.vehiculo_id || null,
        ...(op.patente ? {} : (hoja.vehiculo_id ? { patente: this.vehiculoRepo.findById(Number(hoja.vehiculo_id))?.patente || '' } : {})),
      }, user);
      return this.paradaRepo.findById(id);
    });
  }

  cambiarEstadoParada(paradaId, estadoParada, user = null) {
    const ex = this.paradaRepo.findById(Number(paradaId));
    if (!ex) return null;
    if (!ESTADOS_PARADA.includes(estadoParada)) throw new Error(`Estado de parada inválido: ${estadoParada}.`);
    this.paradaRepo.update(ex.id, { estado_parada: estadoParada }, user);
    return this.paradaRepo.findById(ex.id);
  }

  deleteParada(paradaId) {
    return this.paradaRepo.delete(Number(paradaId));
  }
}

export const defaultFlotasService = new FlotasService();
