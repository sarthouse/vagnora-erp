import { BaseRepository, conCorrelationId, nuevoCorrelationId } from '../../../core/BaseRepository.js';
import { createStateMachine, ESTADOS_CASO, ESTADOS_VENTA } from '../../../core/stateMachine.js';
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
export const MOTIVOS_GARANTIA = ['descosido', 'rotura_suela', 'rotura_cuero', 'despegado_suela', 'otros'];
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
    this.serialRepo = deps.serialRepo || new BaseRepository({ model: MODELS.stock_seriales });
    this.ventaService = deps.ventaService || null;
    this.bus = deps.bus || domainBus;
  }

  /** Enriquece el caso con la garantía de su serie vinculada (si hay). */
  _conGarantia(caso) {
    if (!caso) return caso;
    if (!caso.serial_id) return { ...caso, garantia_hasta: '', garantia_vencida: false };
    const serial = this.serialRepo.findById(Number(caso.serial_id));
    const hasta = String(serial?.garantia_hasta || '').slice(0, 10);
    return {
      ...caso,
      garantia_hasta: hasta,
      garantia_vencida: Boolean(hasta && hasta < new Date().toISOString().slice(0, 10)),
      serial_codigo: serial?.codigo || '',
      serial_estado: serial?.estado || '',
    };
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
    return qb.all().map((c) => this._conGarantia(c));
  }

  getCaso(id) {
    return this._conGarantia(this.casoRepo.findById(Number(id)));
  }

  createCaso(b = {}, user = null) {
    const tipo = String(b.tipo || 'soporte');
    if (!TIPOS_CASO.includes(tipo)) throw new Error(`Tipo de caso inválido: ${tipo}.`);
    const prioridad = String(b.prioridad || 'media');
    if (!PRIORIDADES_CASO.includes(prioridad)) throw new Error(`Prioridad inválida: ${prioridad}.`);
    const titulo = String(b.titulo || '').trim();
    if (!titulo) throw new Error('El título del caso es obligatorio.');
    const motivoGarantia = String(b.motivo_garantia || '').trim();
    if (tipo === 'garantia') {
      if (motivoGarantia && !MOTIVOS_GARANTIA.includes(motivoGarantia)) {
        throw new Error(`Motivo de garantía inválido: ${motivoGarantia}.`);
      }
      if (motivoGarantia === 'otros' && !String(b.descripcion || '').trim()) {
        throw new Error('Cuando el motivo de garantía es Otros, describí la falla en la descripción.');
      }
    }
    const ahora = new Date().toISOString();
    return this.casoRepo.transaction(() => {
      const id = this.casoRepo.create({
        numero: siguienteNumero(this.casoRepo),
        tipo,
        estado: ESTADOS_CASO.ABIERTO,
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
        motivo_garantia: tipo === 'garantia' ? motivoGarantia : '',
        creado_en: ahora,
        cerrado_en: '',
      }, user);
      return this._conGarantia(this.casoRepo.findById(id));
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
    if (b.motivo_garantia !== undefined) {
      const motivoG = String(b.motivo_garantia || '').trim();
      if (motivoG && !MOTIVOS_GARANTIA.includes(motivoG)) throw new Error(`Motivo de garantía inválido: ${motivoG}.`);
      patch.motivo_garantia = motivoG;
    }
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

  /**
   * Cambio guiado desde el caso: nota de crédito por lo que vuelve (la serie
   * regresa a stock como devuelta por el circuito normal de NC) y venta de
   * reemplazo por lo que sale, ambos vinculados al caso. Con destino
   * `qc_hold` el caso no se cierra hasta resolver el destino final.
   */
  async generarCambioCaso(casoId, b = {}, user = null) {
    return conCorrelationId(nuevoCorrelationId(), () => this._generarCambioCasoInterno(casoId, b, user));
  }

  async _generarCambioCasoInterno(casoId, b = {}, user = null) {
    const ex = this.casoRepo.findById(Number(casoId));
    if (!ex) return null;
    if (!['garantia', 'rma'].includes(String(ex.tipo || ''))) {
      throw new Error('El cambio guiado aplica a casos de garantía o RMA/devolución.');
    }
    if (TERMINALES.has(ex.estado) || ex.estado === ESTADOS_CASO.CANCELADO) {
      throw new Error('Un caso cerrado o cancelado no puede generar un cambio.');
    }
    if (Number(ex.nc_id || 0) > 0) {
      throw new Error('Este caso ya generó su cambio (tiene nota de crédito asociada).');
    }
    if (!ex.venta_id) {
      throw new Error('El caso no tiene venta origen vinculada: cargala antes de generar el cambio.');
    }
    const disposicion = String(b.disposicion || (ex.tipo === 'garantia' ? 'qc_hold' : 'restock')).trim();
    const permitidas = ex.tipo === 'garantia'
      ? ['qc_hold', 'factory_rework', 'outlet', 'discard']
      : ['restock', 'qc_hold', 'outlet', 'discard'];
    if (!permitidas.includes(disposicion)) {
      throw new Error(`Destino de la unidad devuelta inválido para ${ex.tipo === 'garantia' ? 'una garantía' : 'una devolución'}: ${disposicion || '(vacío)'}.`);
    }
    let serial = null;
    if (ex.serial_id) {
      serial = this.serialRepo.findById(Number(ex.serial_id));
      if (serial && serial.estado !== 'vendido') {
        throw new Error(`La serie del caso ya no está vendida (estado: ${serial.estado}): no puede devolverse dos veces.`);
      }
    }
    const ventaSvc = this.ventaService || (await import('../../ventas/services/ventaService.js')).defaultVentaService;
    const origDet = ventaSvc.getVentaById(Number(ex.venta_id));
    const orig = origDet?.venta;
    if (!orig) throw new Error('La venta origen del caso no existe.');
    const devueltoProductoId = Number(ex.producto_id || serial?.producto_id || 0);
    if (!devueltoProductoId) throw new Error('El caso no identifica el producto devuelto (cargá producto o serie).');
    const cantidad = Math.max(1, Number(b.cantidad || 1));
    const lineaOrigen = (origDet.lineas || []).find((l) => Number(l.producto_id) === devueltoProductoId);
    if (lineaOrigen && cantidad > Number(lineaOrigen.cantidad || 0) + 0.0001) {
      throw new Error(`La cantidad a devolver (${cantidad}) supera la vendida (${lineaOrigen.cantidad}) para ese producto.`);
    }

    const idDe = (res) => (typeof res === 'number' ? res : Number(res?.id ?? res?.venta_id ?? 0));
    const resultado = await this.casoRepo.transaction(async () => {
      const ncRes = ventaSvc.generarNotaCreditoDesdeVenta(Number(ex.venta_id), {
        lineas: [{ producto_id: devueltoProductoId, cantidad }],
        // Motivo del sistema: sin este valor la NC no revierte stock.
        motivo_ajuste: 'devolucion_mercaderia',
        observaciones: `Cambio por caso ${ex.numero} · Devolución: ${disposicion}`,
      }, user);
      const ncId = idDe(ncRes);
      if (!(ncId > 0)) throw new Error('No se pudo generar la nota de crédito del cambio.');

      let reemplazoVentaId = null;
      const reemplazoProductoId = Number(b.producto_reemplazo_id || 0);
      if (reemplazoProductoId > 0) {
        const ventaNueva = ventaSvc.createVenta({
          contacto_id: orig.contacto_id,
          caracter: orig.caracter || 'interno',
          tipo_comprobante: b.tipo_comprobante || orig.tipo_comprobante,
          estado: ESTADOS_VENTA.CONFIRMADA,
          fecha: new Date().toISOString().slice(0, 10),
          moneda: orig.moneda || 'ARS',
          observaciones: `Reemplazo por caso ${ex.numero}`,
          lineas: [{
            producto_id: reemplazoProductoId,
            cantidad,
            precio_unitario: b.precio_reemplazo !== undefined ? Number(b.precio_reemplazo) : Number(lineaOrigen?.precio_unitario || 0),
            alicuota_iva: lineaOrigen?.alicuota_iva ?? 21,
            udm: lineaOrigen?.udm || 'unidades',
            seriales: Array.isArray(b.seriales_reemplazo) ? b.seriales_reemplazo : [],
          }],
        }, user);
        reemplazoVentaId = idDe(ventaNueva) || null;
      }
      const resolucion = `Cambio generado: nota de crédito #${ncId}${reemplazoVentaId ? ` y venta de reemplazo #${reemplazoVentaId}` : ''} · Devolución: ${disposicion}`;
      this.casoRepo.update(ex.id, {
        nc_id: ncId,
        venta_reemplazo_id: reemplazoVentaId,
        devolucion_disposicion: disposicion,
        resolucion,
      }, user);
      return { ncId, reemplazoVentaId, resolucion };
    });
    if (disposicion !== 'qc_hold') {
      this.cambiarEstado(ex.id, ESTADOS_CASO.RESUELTO, { resolucion: resultado.resolucion }, user);
    } else {
      this.cambiarEstado(ex.id, ESTADOS_CASO.EN_ANALISIS, { resolucion: resultado.resolucion }, user);
    }
    return { ...this.getCaso(ex.id), nc_id: resultado.ncId, venta_reemplazo_id: resultado.reemplazoVentaId };
  }

  /** Cierra una devolución retenida en QC con su destino final. */
  resolverQcHoldCaso(casoId, b = {}, user = null) {
    const ex = this.casoRepo.findById(Number(casoId));
    if (!ex) return null;
    if (String(ex.devolucion_disposicion || '') !== 'qc_hold') {
      throw new Error('Este caso no tiene una devolución retenida en control de calidad.');
    }
    const destino = String(b.destino || '').trim();
    if (!['restock', 'outlet', 'factory_rework', 'discard'].includes(destino)) {
      throw new Error(`Destino final inválido: ${destino || '(vacío)'}.`);
    }
    const nota = String(b.nota || '').trim();
    this.casoRepo.update(ex.id, { devolucion_disposicion: destino }, user);
    return this.cambiarEstado(ex.id, ESTADOS_CASO.RESUELTO, {
      resolucion: `${ex.resolucion || ''} · QC resuelto: ${destino}${nota ? ` · ${nota}` : ''}`.trim(),
    }, user);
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
