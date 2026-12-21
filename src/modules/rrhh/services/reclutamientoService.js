import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { createEmpleado } from './nominaService.js';
import { featureEnabled } from '../../base/services/featureFlagsService.js';

const ESTADOS_VACANTE = ['Borrador', 'Abierta', 'En pausa', 'Cerrada'];
const ETAPAS_POSTULANTE = ['Postulado', 'Entrevista', 'Propuesta', 'Contratado', 'Descartado'];

function ahoraIso() {
  return new Date().toISOString();
}

function puntajeValido(valor) {
  if (valor === undefined || valor === null || valor === '') return null;
  const n = Math.trunc(Number(valor));
  if (!Number.isFinite(n) || n < 1 || n > 5) throw new Error('El puntaje debe estar entre 1 y 5.');
  return n;
}

export class ReclutamientoService {
  constructor(deps = {}) {
    this.vacanteRepo = deps.vacanteRepo || new BaseRepository({ model: MODELS.rrhh_vacantes });
    this.postulanteRepo = deps.postulanteRepo || new BaseRepository({ model: MODELS.rrhh_postulantes });
    this.empleadoRepo = deps.empleadoRepo || new BaseRepository({ model: MODELS.empleados });
    this.crearEmpleadoFn = deps.crearEmpleadoFn || createEmpleado;
  }

  // ── Vacantes ───────────────────────────────────────────────────────────────

  _exigirHabilitado() {
    if (!featureEnabled('rrhh', 'reclutamiento')) {
      const err = new Error('El reclutamiento está desactivado en Aplicaciones y Módulos.');
      err.status = 403;
      throw err;
    }
  }

  listVacantes({ estado = null } = {}) {
    this._exigirHabilitado();
    const qb = this.vacanteRepo.query('v')
      .select('v.*', "(SELECT COUNT(*) FROM rrhh_postulantes p WHERE p.vacante_id = v.id) AS postulantes_count")
      .orderBy('v.id', 'DESC');
    if (estado) qb.where('v.estado', String(estado));
    return qb.all();
  }

  getVacante(id) {
    this._exigirHabilitado();
    const vacante = this.vacanteRepo.findById(Number(id));
    if (!vacante) return null;
    const postulantes = this.postulanteRepo.query()
      .where('vacante_id', vacante.id)
      .orderBy('id', 'ASC')
      .all();
    return { ...vacante, postulantes };
  }

  createVacante(b = {}, user = null) {
    this._exigirHabilitado();
    const titulo = String(b.titulo || '').trim();
    if (!titulo) throw new Error('El título de la vacante es obligatorio.');
    const estado = String(b.estado || 'Borrador');
    if (!ESTADOS_VACANTE.includes(estado)) throw new Error(`Estado de vacante inválido: ${estado}.`);
    const ahora = ahoraIso();
    const id = this.vacanteRepo.create({
      titulo,
      area: String(b.area || '').trim(),
      descripcion: String(b.descripcion || '').trim(),
      estado,
      puestos_cantidad: Math.max(1, Math.trunc(Number(b.puestos_cantidad) || 1)),
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.vacanteRepo.findById(id);
  }

  updateVacante(id, b = {}, user = null) {
    this._exigirHabilitado();
    const ex = this.vacanteRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: ahoraIso() };
    if (b.titulo !== undefined) patch.titulo = String(b.titulo || '').trim() || ex.titulo;
    if (b.area !== undefined) patch.area = String(b.area || '').trim();
    if (b.descripcion !== undefined) patch.descripcion = String(b.descripcion || '').trim();
    if (b.estado !== undefined) {
      if (!ESTADOS_VACANTE.includes(b.estado)) throw new Error(`Estado de vacante inválido: ${b.estado}.`);
      patch.estado = b.estado;
    }
    if (b.puestos_cantidad !== undefined) patch.puestos_cantidad = Math.max(1, Math.trunc(Number(b.puestos_cantidad) || 1));
    this.vacanteRepo.update(ex.id, patch, user);
    return this.vacanteRepo.findById(ex.id);
  }

  deleteVacante(id) {
    this._exigirHabilitado();
    const ex = this.vacanteRepo.findById(Number(id));
    if (!ex) return false;
    return this.vacanteRepo.delete(ex.id);
  }

  // ── Postulantes ────────────────────────────────────────────────────────────

  listPostulantes({ vacante_id = null, etapa = null } = {}) {
    this._exigirHabilitado();
    const qb = this.postulanteRepo.query('p')
      .select('p.*', "COALESCE(v.titulo, '') as vacante_titulo")
      .leftJoin('rrhh_vacantes', 'v', 'v.id', 'p.vacante_id')
      .orderBy('p.id', 'DESC');
    if (vacante_id) qb.where('p.vacante_id', Number(vacante_id));
    if (etapa) qb.where('p.etapa', String(etapa));
    return qb.all();
  }

  getPostulante(id) {
    this._exigirHabilitado();
    return this.postulanteRepo.findById(Number(id));
  }

  createPostulante(b = {}, user = null) {
    this._exigirHabilitado();
    const vacanteId = Number(b.vacante_id);
    if (!vacanteId || !this.vacanteRepo.findById(vacanteId)) throw new Error('La vacante indicada no existe.');
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw new Error('El nombre del postulante es obligatorio.');
    const ahora = ahoraIso();
    const id = this.postulanteRepo.create({
      vacante_id: vacanteId,
      nombre,
      email: String(b.email || '').trim(),
      telefono: String(b.telefono || '').trim(),
      etapa: 'Postulado',
      puntaje: puntajeValido(b.puntaje),
      notas: String(b.notas || '').trim(),
      empleado_id: null,
      creado_en: ahora,
      actualizado_en: ahora,
    }, user);
    return this.postulanteRepo.findById(id);
  }

  updatePostulante(id, b = {}, user = null) {
    this._exigirHabilitado();
    const ex = this.postulanteRepo.findById(Number(id));
    if (!ex) return null;
    const patch = { actualizado_en: ahoraIso() };
    if (b.nombre !== undefined) patch.nombre = String(b.nombre || '').trim() || ex.nombre;
    if (b.email !== undefined) patch.email = String(b.email || '').trim();
    if (b.telefono !== undefined) patch.telefono = String(b.telefono || '').trim();
    if (b.puntaje !== undefined) patch.puntaje = puntajeValido(b.puntaje);
    if (b.notas !== undefined) patch.notas = String(b.notas || '').trim();
    if (b.etapa !== undefined) {
      if (!ETAPAS_POSTULANTE.includes(b.etapa)) throw new Error(`Etapa inválida: ${b.etapa}.`);
      if (b.etapa === 'Contratado' && ex.empleado_id) patch.empleado_id = ex.empleado_id;
      patch.etapa = b.etapa;
    }
    this.postulanteRepo.update(ex.id, patch, user);
    return this.postulanteRepo.findById(ex.id);
  }

  cambiarEtapa(id, etapa, user = null) {
    this._exigirHabilitado();
    return this.updatePostulante(id, { etapa }, user);
  }

  deletePostulante(id) {
    this._exigirHabilitado();
    return this.postulanteRepo.delete(Number(id));
  }

  /**
   * Convierte un postulante en empleado: crea el legajo en la misma
   * transacción, vincula empleado_id y pasa la etapa a Contratado.
   * La segunda conversión devuelve el empleado ya creado sin duplicar.
   */
  convertirAEmpleado(id, b = {}, user = null) {
    this._exigirHabilitado();
    const postulante = this.postulanteRepo.findById(Number(id));
    if (!postulante) return null;
    if (postulante.empleado_id) {
      const empleado = this.empleadoRepo.findById(Number(postulante.empleado_id));
      return { postulante, empleado, yaConvertido: true };
    }
    const vacante = this.vacanteRepo.findById(Number(postulante.vacante_id));
    const partes = String(postulante.nombre || '').trim().split(/\s+/).filter(Boolean);
    const apellido = partes.length > 1 ? partes[partes.length - 1] : '';
    const nombre = partes.length > 1 ? partes.slice(0, -1).join(' ') : (partes[0] || '');
    return this.postulanteRepo.transaction(() => {
      const empleadoId = this.crearEmpleadoFn({
        nombre,
        apellido,
        cuil: String(b.cuil || '').trim(),
        fecha_ingreso: String(b.fecha_ingreso || new Date().toISOString().slice(0, 10)).slice(0, 10),
        puesto: String(b.puesto || vacante?.titulo || '').trim(),
        sector: b.sector || 'Producción',
        sueldo_basico: Number(b.sueldo_basico) || 0,
        observaciones: `Convertido desde reclutamiento (postulante #${postulante.id}${vacante ? ` · vacante ${vacante.titulo}` : ''}).`,
      }, user);
      const empleadoIdNum = Number(typeof empleadoId === 'object' ? (empleadoId?.id ?? empleadoId) : empleadoId);
      this.postulanteRepo.update(postulante.id, {
        empleado_id: empleadoIdNum,
        etapa: 'Contratado',
        actualizado_en: ahoraIso(),
      }, user);
      return {
        postulante: this.postulanteRepo.findById(postulante.id),
        empleado: this.empleadoRepo.findById(empleadoIdNum),
        yaConvertido: false,
      };
    });
  }
}

export const defaultReclutamientoService = new ReclutamientoService();
