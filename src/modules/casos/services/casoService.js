import { BaseRepository } from '../../../core/BaseRepository.js';
import { createStateMachine, ESTADOS_CASO } from '../../../core/stateMachine.js';
export { ESTADOS_CASO };
import { MODELS } from '../../../db/models.js';
import { domainBus } from '../../../core/eventBus.js';

const ESTADOS_CASO_LISTA = Object.values(ESTADOS_CASO);

const E = ESTADOS_CASO;
export const CASO_SM = createStateMachine({
  [E.ABIERTO]: [E.EN_ANALISIS, E.EN_REPARACION, E.ESPERANDO_CLIENTE, E.RESUELTO, E.CERRADO, E.CANCELADO],
  [E.EN_ANALISIS]: [E.EN_REPARACION, E.ESPERANDO_CLIENTE, E.RESUELTO, E.CERRADO, E.CANCELADO, E.ABIERTO],
  [E.EN_REPARACION]: [E.ESPERANDO_CLIENTE, E.RESUELTO, E.CERRADO, E.CANCELADO, E.EN_ANALISIS],
  [E.ESPERANDO_CLIENTE]: [E.EN_ANALISIS, E.EN_REPARACION, E.RESUELTO, E.CERRADO, E.CANCELADO],
  [E.RESUELTO]: [E.CERRADO, E.EN_ANALISIS],
  [E.CERRADO]: [],
  [E.CANCELADO]: [],
}, { label: 'Caso' });

const TIPOS_CASO = ['soporte', 'garantia', 'rma', 'reparacion', 'mantenimiento'];
const PRIORIDADES_CASO = ['baja', 'media', 'alta', 'urgente'];
const TERMINALES = new Set([ESTADOS_CASO.RESUELTO, ESTADOS_CASO.CERRADO]);

function siguienteNumero(repo) {
  const rows = repo.query().select('numero').all();
  let max = 0;
  for (const r of rows) {
    const m = String(r.numero || '').match(/(\d+)$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `CAS-${String(max + 1).padStart(6, '0')}`;
}

export class CasoService {
  constructor(deps = {}) {
    this.casoRepo = deps.casoRepo || new BaseRepository({ model: MODELS.casos });
    this.bus = deps.bus || domainBus;
  }

  listCasos({ tipo = null, estado = null, prioridad = null, contacto_id = null } = {}) {
    const qb = this.casoRepo.query('c')
      .select(
        'c.*',
        "COALESCE(ct.nombre, '') as contacto_nombre",
        "COALESCE(u.nombre, '') as responsable_nombre",
        "COALESCE(p.nombre, '') as producto_nombre",
      )
      .leftJoin('contactos', 'ct', 'ct.id', 'c.contacto_id')
      .leftJoin('usuarios', 'u', 'u.id', 'c.responsable_id')
      .leftJoin('productos', 'p', 'p.id', 'c.producto_id')
      .orderBy('c.id', 'DESC');
    if (tipo) qb.where('c.tipo', String(tipo));
    if (estado) qb.where('c.estado', String(estado));
    if (prioridad) qb.where('c.prioridad', String(prioridad));
    if (contacto_id) qb.where('c.contacto_id', Number(contacto_id));
    return qb.all();
  }

  getCaso(id) {
    return this.casoRepo.findById(Number(id));
  }

  createCaso(b = {}, user = null) {
    const tipo = String(b.tipo || 'soporte');
    if (!TIPOS_CASO.includes(tipo)) throw new Error(`Tipo de caso inválido: ${tipo}.`);
    const prioridad = String(b.prioridad || 'media');
    if (!PRIORIDADES_CASO.includes(prioridad)) throw new Error(`Prioridad inválida: ${prioridad}.`);
    const titulo = String(b.titulo || '').trim();
    if (!titulo) throw new Error('El título del caso es obligatorio.');
    const ahora = new Date().toISOString();
    return this.casoRepo.transaction(() => {
      const id = this.casoRepo.create({
        numero: siguienteNumero(this.casoRepo),
        tipo,
        estado: 'Abierto',
        prioridad,
        contacto_id: b.contacto_id ? Number(b.contacto_id) : null,
        venta_id: b.venta_id ? Number(b.venta_id) : null,
        producto_id: b.producto_id ? Number(b.producto_id) : null,
        serial_id: b.serial_id ? Number(b.serial_id) : null,
        lote_id: b.lote_id ? Number(b.lote_id) : null,
        responsable_id: b.responsable_id ? Number(b.responsable_id) : (user?.id || null),
        titulo,
        descripcion: String(b.descripcion || '').trim(),
        fecha_compromiso: b.fecha_compromiso ? String(b.fecha_compromiso).slice(0, 10) : '',
        resolucion: '',
        creado_en: ahora,
        cerrado_en: '',
      }, user);
      return this.casoRepo.findById(id);
    });
  }

  updateCaso(id, b = {}, user = null) {
    const ex = this.casoRepo.findById(Number(id));
    if (!ex) return null;
    const patch = {};
    if (b.titulo !== undefined) patch.titulo = String(b.titulo || '').trim();
    if (b.descripcion !== undefined) patch.descripcion = String(b.descripcion || '').trim();
    if (b.tipo !== undefined) {
      if (!TIPOS_CASO.includes(b.tipo)) throw new Error(`Tipo de caso inválido: ${b.tipo}.`);
      patch.tipo = b.tipo;
    }
    if (b.prioridad !== undefined) {
      if (!PRIORIDADES_CASO.includes(b.prioridad)) throw new Error(`Prioridad inválida: ${b.prioridad}.`);
      patch.prioridad = b.prioridad;
    }
    if (b.fecha_compromiso !== undefined) patch.fecha_compromiso = b.fecha_compromiso ? String(b.fecha_compromiso).slice(0, 10) : '';
    if (b.resolucion !== undefined) patch.resolucion = String(b.resolucion || '').trim();
    if (b.responsable_id !== undefined) patch.responsable_id = b.responsable_id ? Number(b.responsable_id) : null;
    if (b.contacto_id !== undefined) patch.contacto_id = b.contacto_id ? Number(b.contacto_id) : null;
    if (b.venta_id !== undefined) patch.venta_id = b.venta_id ? Number(b.venta_id) : null;
    this.casoRepo.update(ex.id, patch, user);
    return this.casoRepo.findById(ex.id);
  }

  cambiarEstado(id, estado, { resolucion = null } = {}, user = null) {
    const ex = this.casoRepo.findById(Number(id));
    if (!ex) return null;
    const destino = String(estado || '').trim();
    if (!ESTADOS_CASO_LISTA.includes(destino)) throw new Error(`Estado de caso inválido: ${estado}.`);
    CASO_SM.assertTransition(ex.estado, destino, { allowSame: true });
    const patch = { estado: destino };
    if (resolucion !== null && resolucion !== undefined) patch.resolucion = String(resolucion).trim();
    const recienCerrado = TERMINALES.has(destino) && !TERMINALES.has(ex.estado);
    if (recienCerrado) patch.cerrado_en = new Date().toISOString();
    if (destino === 'Abierto' || destino === 'En análisis') patch.cerrado_en = '';
    this.casoRepo.update(ex.id, patch, user);
    const actualizado = this.casoRepo.findById(ex.id);
    if (recienCerrado) {
      try {
        this.bus.emit('caso.cerrado', {
          caso: actualizado,
          caso_id: actualizado.id,
          numero: actualizado.numero,
          tipo: actualizado.tipo,
          contacto_id: actualizado.contacto_id,
          venta_id: actualizado.venta_id,
          user,
        });
      } catch { /* un listener nunca rompe el cierre ya persistido */ }
    }
    return actualizado;
  }

  deleteCaso(id) {
    const ex = this.casoRepo.findById(Number(id));
    if (!ex) return false;
    if (![ESTADOS_CASO.ABIERTO, ESTADOS_CASO.CANCELADO].includes(ex.estado)) {
      throw new Error('Solo se pueden eliminar casos Abiertos o Cancelados.');
    }
    return this.casoRepo.delete(ex.id);
  }
}

export const defaultCasoService = new CasoService();
