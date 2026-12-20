import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { TareaService } from './tareaService.js';

const MAX_MINUTOS_POR_PARTE = 24 * 60;

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/**
 * Partes de horas por tarea. Mantiene `tareas.horas_reales` sincronizado dentro de la misma transacción.
 */
export class TiempoService {
  constructor(deps = {}) {
    this.tiempoRepo = deps.tiempoRepo || new BaseRepository({ model: MODELS.tarea_tiempos });
    this.tareaService = deps.tareaService || new TareaService();
  }

  listTiempos({ tarea_id, proyecto_id, usuario_id, desde, hasta } = {}) {
    const qb = this.tiempoRepo.query('tt')
      .select('tt.*', "COALESCE(u.nombre, '') as usuario_nombre", 'ta.titulo as tarea_titulo', "COALESCE(p.nombre, '') as proyecto_nombre")
      .leftJoin('usuarios', 'u', 'u.id', 'tt.usuario_id')
      .leftJoin('tareas', 'ta', 'ta.id', 'tt.tarea_id')
      .leftJoin('proyectos', 'p', 'p.id', 'tt.proyecto_id')
      .orderBy('tt.fecha', 'DESC')
      .orderBy('tt.id', 'DESC');
    if (tarea_id) qb.where('tt.tarea_id', Number(tarea_id));
    if (proyecto_id) qb.where('tt.proyecto_id', Number(proyecto_id));
    if (usuario_id) qb.where('tt.usuario_id', Number(usuario_id));
    if (desde) qb.where('tt.fecha', '>=', String(desde).slice(0, 10));
    if (hasta) qb.where('tt.fecha', '<=', String(hasta).slice(0, 10));
    return qb.all();
  }

  registrarTiempo(b, user = null) {
    const minutos = Math.round(Number(b.minutos));
    if (!Number.isFinite(minutos) || minutos <= 0) throw badRequest('Los minutos deben ser mayores a cero.');
    if (minutos > MAX_MINUTOS_POR_PARTE) throw badRequest('Un parte de horas no puede superar las 24 horas.');
    const fecha = String(b.fecha || new Date().toISOString()).slice(0, 10);
    return this.tiempoRepo.transaction(() => {
      const tarea = this.tareaService.tareaRepo.findById(Number(b.tarea_id));
      if (!tarea) throw badRequest('La tarea indicada no existe.', 404);
      const id = this.tiempoRepo.create({
        tarea_id: tarea.id,
        proyecto_id: tarea.proyecto_id || null,
        usuario_id: b.usuario_id ? Number(b.usuario_id) : (user?.id || null),
        fecha,
        minutos,
        facturable: b.facturable ? 1 : 0,
        descripcion: String(b.descripcion || '').trim(),
      }, user);
      this.tareaService.recalcHorasReales(tarea.id);
      return id;
    });
  }

  /** Inicia el cronómetro de una tarea (una sola corrida en curso por usuario). */
  iniciarTimer(tareaId, { usuario_id = null, descripcion = '' } = {}, user = null) {
    const tarea = this.tareaService.tareaRepo.findById(Number(tareaId));
    if (!tarea) throw badRequest('La tarea indicada no existe.', 404);
    const uid = usuario_id ? Number(usuario_id) : (user?.id || null);
    const yaEnCurso = this.tiempoRepo.query().where('tarea_id', tarea.id).where('en_curso', 1)
      .all().find((t) => !uid || Number(t.usuario_id || 0) === Number(uid));
    if (yaEnCurso) return yaEnCurso;
    const ahora = new Date();
    const id = this.tiempoRepo.create({
      tarea_id: tarea.id,
      proyecto_id: tarea.proyecto_id || null,
      usuario_id: uid,
      fecha: ahora.toISOString().slice(0, 10),
      minutos: 0,
      facturable: 0,
      descripcion: String(descripcion || '').trim(),
      en_curso: 1,
      inicio_en: ahora.toISOString(),
      fin_en: '',
    }, user);
    return this.tiempoRepo.findById(id);
  }

  /** Detiene el cronómetro y cierra el parte con los minutos transcurridos. */
  detenerTimer(tareaId, { usuario_id = null, facturable = false } = {}, user = null) {
    const tarea = this.tareaService.tareaRepo.findById(Number(tareaId));
    if (!tarea) throw badRequest('La tarea indicada no existe.', 404);
    const uid = usuario_id ? Number(usuario_id) : (user?.id || null);
    const enCurso = this.tiempoRepo.query().where('tarea_id', tarea.id).where('en_curso', 1)
      .all().find((t) => !uid || Number(t.usuario_id || 0) === Number(uid));
    if (!enCurso) throw badRequest('No hay un cronómetro en curso para esta tarea.');
    const fin = new Date();
    const inicioMs = new Date(enCurso.inicio_en || enCurso.created_at || fin.toISOString()).getTime();
    const minutos = Math.max(1, Math.round((fin.getTime() - inicioMs) / 60000));
    return this.tiempoRepo.transaction(() => {
      this.tiempoRepo.update(enCurso.id, {
        minutos,
        en_curso: 0,
        fin_en: fin.toISOString(),
        facturable: facturable ? 1 : 0,
      }, user);
      this.tareaService.recalcHorasReales(tarea.id);
      return this.tiempoRepo.findById(enCurso.id);
    });
  }

  deleteTiempo(id) {
    return this.tiempoRepo.transaction(() => {
      const ex = this.tiempoRepo.findById(Number(id));
      if (!ex) return false;
      this.tiempoRepo.delete(ex.id);
      this.tareaService.recalcHorasReales(ex.tarea_id);
      return true;
    });
  }

  /** Total de horas del usuario por día (para "Mi Día"). */
  resumenPorUsuario({ usuario_id, desde, hasta } = {}) {
    const rows = this.listTiempos({ usuario_id, desde, hasta });
    const total = rows.reduce((a, r) => a + r.minutos, 0);
    const facturable = rows.filter((r) => r.facturable).reduce((a, r) => a + r.minutos, 0);
    return { minutos_total: total, minutos_facturables: facturable, horas_total: Math.round((total / 60) * 100) / 100, partes: rows.length };
  }
}

export const defaultTiempoService = new TiempoService();
