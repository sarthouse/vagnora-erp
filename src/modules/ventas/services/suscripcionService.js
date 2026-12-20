import { BaseRepository } from '../../../core/BaseRepository.js';
import { ESTADOS_VENTA } from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import { domainBus } from '../../../core/eventBus.js';
// createVenta se importa perezosamente en generarCicloSuscripcion: este
// servicio es importado por domainEvents y ventaService importa
// domainEvents (ciclo); el import estatico dejaba createVenta en TDZ
// segun el orden de entrada.
import { getFacturaImputado } from '../../tesoreria/services/imputacionService.js';

export const FRECUENCIAS_SUSCRIPCION = ['semanal', 'quincenal', 'mensual', 'bimestral', 'trimestral', 'anual'];
export const ESTADOS_SUSCRIPCION = ['activa', 'pausada', 'morosa', 'cancelada'];
export const MODOS_COBRO_SUSCRIPCION = ['manual', 'link_mp', 'debito_mp'];
export const POLITICAS_PRECIO_SUSCRIPCION = ['fijo', 'catalogo'];

// Transiciones de estado permitidas (cancelada es terminal).
const TRANSICIONES_ESTADO = {
  activa: ['pausada', 'morosa', 'cancelada'],
  pausada: ['activa', 'cancelada'],
  morosa: ['activa', 'cancelada'],
  cancelada: [],
};

const MESES_POR_FRECUENCIA = { mensual: 1, bimestral: 2, trimestral: 3, anual: 12 };

function hoyIso() {
  return new Date().toISOString().slice(0, 10);
}

function esFechaIso(valor) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(valor || ''));
}

/** Clave de periodo del ciclo: YYYY-MM para frecuencias mensuales+, fecha exacta para semanal/quincenal. */
export function periodoDeSuscripcion(frecuencia, fechaAnchor) {
  const fecha = esFechaIso(fechaAnchor) ? String(fechaAnchor) : hoyIso();
  return MESES_POR_FRECUENCIA[frecuencia] ? fecha.slice(0, 7) : fecha;
}

/** Avanza una fecha según la frecuencia, fijando el día de emisión (1–28) en las mensuales. */
export function avanzarFechaSuscripcion(fechaBase, frecuencia, diaEmision = 1) {
  const base = esFechaIso(fechaBase) ? String(fechaBase) : hoyIso();
  const [anio, mes, dia] = base.split('-').map(Number);
  if (MESES_POR_FRECUENCIA[frecuencia]) {
    const totalMeses = (anio * 12 + (mes - 1)) + MESES_POR_FRECUENCIA[frecuencia];
    const nuevoAnio = Math.floor(totalMeses / 12);
    const nuevoMes = (totalMeses % 12) + 1;
    const diaSeguro = Math.min(28, Math.max(1, Number(diaEmision) || dia || 1));
    return `${nuevoAnio}-${String(nuevoMes).padStart(2, '0')}-${String(diaSeguro).padStart(2, '0')}`;
  }
  const dias = frecuencia === 'quincenal' ? 14 : 7;
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

function proximoCobroPorDefecto(frecuencia, diaEmision) {
  const hoy = hoyIso();
  const [anio, mes, dia] = hoy.split('-').map(Number);
  if (!MESES_POR_FRECUENCIA[frecuencia]) return hoy;
  const diaSeguro = Math.min(28, Math.max(1, Number(diaEmision) || 1));
  const candidatoEsteMes = `${anio}-${String(mes).padStart(2, '0')}-${String(diaSeguro).padStart(2, '0')}`;
  return candidatoEsteMes >= hoy
    ? candidatoEsteMes
    : avanzarFechaSuscripcion(candidatoEsteMes, frecuencia, diaSeguro);
}

export class SuscripcionService {
  constructor({
    suscripcionRepo = new BaseRepository({ model: MODELS.suscripciones }),
    itemRepo = new BaseRepository({ model: MODELS.suscripciones_items }),
    cicloRepo = new BaseRepository({ model: MODELS.suscripciones_ciclos }),
    contactoRepo = new BaseRepository({ model: MODELS.contactos }),
    productoRepo = new BaseRepository({ model: MODELS.productos }),
    ventaRepo = new BaseRepository({ model: MODELS.ventas }),
    bus = domainBus,
    crearVentaFn = null,
    crearPreferenciaMpFn = null,
    imputadoFn = getFacturaImputado,
  } = {}) {
    this.suscripcionRepo = suscripcionRepo;
    this.itemRepo = itemRepo;
    this.cicloRepo = cicloRepo;
    this.contactoRepo = contactoRepo;
    this.productoRepo = productoRepo;
    this.ventaRepo = ventaRepo;
    this.bus = bus;
    this.crearVentaFn = crearVentaFn;
    this.crearPreferenciaMpFn = crearPreferenciaMpFn;
    this.imputadoFn = imputadoFn;
  }

  _validarItems(items) {
    if (!Array.isArray(items) || !items.length) {
      throw new Error('La suscripción debe tener al menos un ítem.');
    }
    return items.map((item, idx) => {
      const productoId = Number(item?.producto_id || 0);
      if (!productoId || !this.productoRepo.findById(productoId)) {
        throw new Error(`El ítem ${idx + 1} no referencia un producto válido.`);
      }
      const cantidad = Number(item?.cantidad ?? 1);
      if (!(cantidad > 0)) throw new Error(`El ítem ${idx + 1} debe tener cantidad mayor a 0.`);
      const precio = Math.max(0, Number(item?.precio_unitario || 0));
      const descuento = Math.min(100, Math.max(0, Number(item?.descuento_pct || 0)));
      return { producto_id: productoId, cantidad, precio_unitario: precio, descuento_pct: descuento };
    });
  }

  _validarPayload(b = {}, { parcial = false, actual = null } = {}) {
    const payload = {};
    const contactoId = b.contacto_id !== undefined ? Number(b.contacto_id) : Number(actual?.contacto_id || 0);
    if (!parcial || b.contacto_id !== undefined || !actual) {
      if (!contactoId || !this.contactoRepo.findById(contactoId)) {
        throw new Error('Debe seleccionar un cliente válido para la suscripción.');
      }
      payload.contacto_id = contactoId;
    }
    if (b.descripcion !== undefined || !parcial) {
      const descripcion = String(b.descripcion ?? actual?.descripcion ?? '').trim();
      if (!descripcion) throw new Error('La descripción es obligatoria.');
      payload.descripcion = descripcion;
    }
    if (b.frecuencia !== undefined || !parcial) {
      const frecuencia = String(b.frecuencia || actual?.frecuencia || 'mensual');
      if (!FRECUENCIAS_SUSCRIPCION.includes(frecuencia)) throw new Error(`Frecuencia no soportada: ${frecuencia}.`);
      payload.frecuencia = frecuencia;
    }
    if (b.dia_emision !== undefined || !parcial) {
      const dia = Math.trunc(Number(b.dia_emision ?? actual?.dia_emision ?? 1));
      if (!(dia >= 1 && dia <= 28)) throw new Error('El día de emisión debe estar entre 1 y 28.');
      payload.dia_emision = dia;
    }
    if (b.modo_cobro !== undefined || !parcial) {
      const modo = String(b.modo_cobro || actual?.modo_cobro || 'manual');
      if (!MODOS_COBRO_SUSCRIPCION.includes(modo)) throw new Error(`Modo de cobro no soportado: ${modo}.`);
      payload.modo_cobro = modo;
    }
    if (b.politica_precio !== undefined || !parcial) {
      const politica = String(b.politica_precio || actual?.politica_precio || 'catalogo');
      if (!POLITICAS_PRECIO_SUSCRIPCION.includes(politica)) throw new Error(`Política de precio no soportada: ${politica}.`);
      payload.politica_precio = politica;
    }
    if (b.auto_confirmar_venta !== undefined || !parcial) {
      payload.auto_confirmar_venta = (b.auto_confirmar_venta !== undefined ? b.auto_confirmar_venta : actual?.auto_confirmar_venta)
        ? 1 : 0;
    }
    if (b.notas !== undefined || !parcial) {
      payload.notas = String(b.notas ?? actual?.notas ?? '').trim();
    }
    const frecuenciaFinal = payload.frecuencia || actual?.frecuencia || 'mensual';
    const diaFinal = payload.dia_emision ?? actual?.dia_emision ?? 1;
    if (b.proximo_cobro_fecha !== undefined && String(b.proximo_cobro_fecha || '').trim() !== '') {
      if (!esFechaIso(b.proximo_cobro_fecha)) throw new Error('La próxima fecha de cobro debe tener formato AAAA-MM-DD.');
      payload.proximo_cobro_fecha = String(b.proximo_cobro_fecha);
    } else if (!parcial) {
      payload.proximo_cobro_fecha = proximoCobroPorDefecto(frecuenciaFinal, diaFinal);
    }
    return payload;
  }

  _itemsDe(suscripcionId) {
    return this.itemRepo.query().where('suscripcion_id', Number(suscripcionId)).orderBy('id', 'ASC').all()
      .map((item) => {
        const producto = this.productoRepo.findById(Number(item.producto_id));
        return { ...item, producto_nombre: producto?.nombre || '' };
      });
  }

  listSuscripciones({ estado = null, contacto_id = null } = {}) {
    const qb = this.suscripcionRepo.query().orderBy('id', 'DESC');
    if (estado) qb.where('estado', String(estado));
    if (contacto_id) qb.where('contacto_id', Number(contacto_id));
    const rows = qb.all();
    const ciclos = this.cicloRepo.query().all();
    const conteoPorSusc = new Map();
    for (const ciclo of ciclos) {
      const k = Number(ciclo.suscripcion_id);
      conteoPorSusc.set(k, (conteoPorSusc.get(k) || 0) + 1);
    }
    const contactoIds = [...new Set(rows.map((susc) => Number(susc.contacto_id)).filter(Boolean))];
    const contactoPorId = new Map(
      (contactoIds.length ? this.contactoRepo.query().whereIn('id', contactoIds).all() : [])
        .map((c) => [Number(c.id), c.nombre || '']),
    );
    return rows.map((susc) => ({
      ...susc,
      contacto_nombre: contactoPorId.get(Number(susc.contacto_id)) || '',
      ciclos_count: conteoPorSusc.get(Number(susc.id)) || 0,
    }));
  }

  getSuscripcion(id) {
    const suscripcion = this.suscripcionRepo.findById(Number(id));
    if (!suscripcion) return null;
    const contacto = this.contactoRepo.findById(Number(suscripcion.contacto_id));
    return {
      ...suscripcion,
      contacto_nombre: contacto?.nombre || '',
      items: this._itemsDe(suscripcion.id),
      ciclos: (() => {
        const ciclos = this.cicloRepo.query().where('suscripcion_id', Number(suscripcion.id)).orderBy('id', 'DESC').all();
        const ventaIds = [...new Set(ciclos.map((c) => Number(c.venta_id)).filter(Boolean))];
        const ventaPorId = new Map(
          (ventaIds.length ? this.ventaRepo.query().whereIn('id', ventaIds).all() : [])
            .map((v) => [Number(v.id), v]),
        );
        return ciclos.map((ciclo) => {
          const venta = ciclo.venta_id ? ventaPorId.get(Number(ciclo.venta_id)) : null;
          return { ...ciclo, venta_numero: venta?.numero || '', venta_total: Number(venta?.total || 0) };
        });
      })(),
    };
  }

  createSuscripcion(b = {}, user = null) {
    const payload = this._validarPayload(b);
    const items = this._validarItems(b.items);
    const ahora = new Date().toISOString();
    return this.suscripcionRepo.transaction(() => {
      const id = this.suscripcionRepo.create({ ...payload, estado: 'activa', creado_en: ahora, actualizado_en: ahora }, user);
      for (const item of items) this.itemRepo.create({ ...item, suscripcion_id: id });
      return this.getSuscripcion(id);
    });
  }

  updateSuscripcion(id, b = {}, user = null) {
    const actual = this.suscripcionRepo.findById(Number(id));
    if (!actual) return null;
    // El estado solo cambia por cambiarEstado; editar datos nunca lo toca.
    const { estado: _ignorado, items, ...resto } = b || {};
    const payload = this._validarPayload(resto, { parcial: true, actual });
    const nuevosItems = items !== undefined ? this._validarItems(items) : null;
    return this.suscripcionRepo.transaction(() => {
      this.suscripcionRepo.update(actual.id, { ...payload, actualizado_en: new Date().toISOString() }, user);
      if (nuevosItems) {
        this.itemRepo.query().where('suscripcion_id', Number(actual.id)).delete();
        for (const item of nuevosItems) this.itemRepo.create({ ...item, suscripcion_id: actual.id });
      }
      return this.getSuscripcion(actual.id);
    });
  }

  cambiarEstado(id, estado, user = null) {
    const actual = this.suscripcionRepo.findById(Number(id));
    if (!actual) return null;
    const destino = String(estado || '').trim().toLowerCase();
    if (!ESTADOS_SUSCRIPCION.includes(destino)) throw new Error(`Estado de suscripción no soportado: ${estado}.`);
    const permitidos = TRANSICIONES_ESTADO[actual.estado] || [];
    if (destino !== actual.estado && !permitidos.includes(destino)) {
      throw new Error(`No se puede pasar la suscripción de "${actual.estado}" a "${destino}".`);
    }
    this.suscripcionRepo.update(actual.id, { estado: destino, actualizado_en: new Date().toISOString() }, user);
    return this.getSuscripcion(actual.id);
  }

  _cicloExistente(suscripcionId, periodo) {
    return this.cicloRepo.query()
      .where('suscripcion_id', Number(suscripcionId))
      .where('periodo', String(periodo))
      .get() || null;
  }

  _lineasParaVenta(suscripcion, items) {
    return items.map((item) => {
      const producto = this.productoRepo.findById(Number(item.producto_id));
      const linea = {
        producto_id: Number(item.producto_id),
        descripcion: producto?.nombre || '',
        cantidad: Number(item.cantidad || 1),
        descuento_pct: Number(item.descuento_pct || 0),
      };
      // politica_precio=fijo: precio pactado del ítem. catalogo: sin precio
      // (createVenta resuelve el precio vigente del producto/lista).
      if (suscripcion.politica_precio === 'fijo') linea.precio_unitario = Number(item.precio_unitario || 0);
      return linea;
    });
  }

  async _crearPreferenciaMp(ventaId, user) {
    // Import perezoso: mpService participa del ciclo con domainEvents.
    const fn = this.crearPreferenciaMpFn
      || (await import('../../mercadopago/services/mpService.js')).crearPreferenciaPagoMp;
    return fn(ventaId, {}, user);
  }

  /**
   * Genera (o regenera) el link de Mercado Pago de un ciclo ya generado.
   * Si MP falla, el error queda en error_detalle del ciclo (la venta y el
   * ciclo no se tocan) y la excepción se propaga para avisar al operador.
   */
  async generarLinkMpCiclo(suscripcionId, cicloId, user = null) {
    const ciclo = this.cicloRepo.findById(Number(cicloId));
    if (!ciclo || Number(ciclo.suscripcion_id) !== Number(suscripcionId)) {
      const err = new Error('Ciclo de suscripción no encontrado.');
      err.status = 404;
      throw err;
    }
    if (ciclo.estado === 'pagada') throw new Error('El ciclo ya está pagado: no necesita link de pago.');
    if (!ciclo.venta_id) throw new Error('El ciclo todavía no tiene una venta asociada para generar el link.');
    try {
      const pref = await this._crearPreferenciaMp(ciclo.venta_id, user);
      this.cicloRepo.update(ciclo.id, {
        mp_preference_id: String(pref?.preference_id || ''),
        mp_init_point: String(pref?.init_point || pref?.sandbox_init_point || ''),
        error_detalle: '',
      }, user);
      return this.cicloRepo.findById(ciclo.id);
    } catch (err) {
      this.cicloRepo.update(ciclo.id, {
        error_detalle: `Mercado Pago: ${String(err?.message || err).slice(0, 460)}`,
      }, user);
      throw err;
    }
  }

  /**
   * Genera el ciclo de un periodo de forma idempotente: si el ciclo ya
   * existe (generada/pagada) se devuelve sin tocar nada; si quedó fallida,
   * se reintenta sobre la misma fila. fechaRef define el periodo (default:
   * la próxima fecha de cobro programada).
   */
  async generarCicloSuscripcion(suscripcionId, { fechaRef = null } = {}, user = null) {
    const suscripcion = this.suscripcionRepo.findById(Number(suscripcionId));
    if (!suscripcion) {
      const err = new Error('Suscripción no encontrada.');
      err.status = 404;
      throw err;
    }
    if (suscripcion.estado === 'cancelada') {
      throw new Error('La suscripción está cancelada: no genera ciclos.');
    }
    const anchor = esFechaIso(fechaRef) ? String(fechaRef)
      : (esFechaIso(suscripcion.proximo_cobro_fecha) ? suscripcion.proximo_cobro_fecha : hoyIso());
    const periodo = periodoDeSuscripcion(suscripcion.frecuencia, anchor);

    const existente = this._cicloExistente(suscripcion.id, periodo);
    if (existente && existente.estado !== 'fallida') {
      return { ...existente, idempotente: true };
    }

    const items = this._itemsDe(suscripcion.id);
    if (!items.length) throw new Error('La suscripción no tiene ítems para generar el ciclo.');

    let ventaId = null;
    try {
      const crearVentaFn = this.crearVentaFn || (await import('./ventaService.js')).createVenta;
      ventaId = crearVentaFn({
        contacto_id: suscripcion.contacto_id,
        fecha: anchor,
        estado: Number(suscripcion.auto_confirmar_venta) === 1 ? ESTADOS_VENTA.CONFIRMADA : ESTADOS_VENTA.BORRADOR,
        lineas: this._lineasParaVenta(suscripcion, items),
        observaciones: `Suscripción #${suscripcion.id} · ${suscripcion.descripcion} · Período ${periodo}`,
      }, user);
    } catch (err) {
      const detalle = String(err?.message || err).slice(0, 500);
      if (existente) {
        this.cicloRepo.update(existente.id, { estado: 'fallida', error_detalle: detalle }, user);
        return { ...this.cicloRepo.findById(existente.id), idempotente: false };
      }
      const cicloId = this.cicloRepo.create({
        suscripcion_id: suscripcion.id,
        periodo,
        venta_id: null,
        estado: 'fallida',
        error_detalle: detalle,
        creado_en: new Date().toISOString(),
      }, user);
      return { ...this.cicloRepo.findById(cicloId), idempotente: false };
    }

    const venta = this.ventaRepo.findById(Number(ventaId));
    const total = Number(venta?.total || 0);
    let ciclo;
    if (existente) {
      this.cicloRepo.update(existente.id, { estado: 'generada', venta_id: ventaId, error_detalle: '' }, user);
      ciclo = this.cicloRepo.findById(existente.id);
    } else {
      const cicloId = this.cicloRepo.create({
        suscripcion_id: suscripcion.id,
        periodo,
        venta_id: ventaId,
        estado: 'generada',
        error_detalle: '',
        creado_en: new Date().toISOString(),
      }, user);
      ciclo = this.cicloRepo.findById(cicloId);
    }

    // Modo link_mp: la preferencia se crea DESPUES de persistir venta y
    // ciclo. Si MP no esta configurado o falla, el ciclo queda 'generada'
    // con el error en error_detalle (reintento manual con generarLinkMpCiclo)
    // y la venta nunca se revierte ni se duplica.
    let linkPago = '';
    if (suscripcion.modo_cobro === 'link_mp') {
      try {
        const pref = await this._crearPreferenciaMp(ventaId, user);
        linkPago = String(pref?.init_point || pref?.sandbox_init_point || '');
        this.cicloRepo.update(ciclo.id, {
          mp_preference_id: String(pref?.preference_id || ''),
          mp_init_point: linkPago,
          error_detalle: '',
        }, user);
        ciclo = this.cicloRepo.findById(ciclo.id);
      } catch (err) {
        this.cicloRepo.update(ciclo.id, {
          error_detalle: `Mercado Pago: ${String(err?.message || err).slice(0, 460)}`,
        }, user);
        ciclo = this.cicloRepo.findById(ciclo.id);
      }
    }

    const baseAvance = esFechaIso(suscripcion.proximo_cobro_fecha) ? suscripcion.proximo_cobro_fecha : anchor;
    this.suscripcionRepo.update(suscripcion.id, {
      proximo_cobro_fecha: avanzarFechaSuscripcion(baseAvance, suscripcion.frecuencia, suscripcion.dia_emision),
      actualizado_en: new Date().toISOString(),
    }, user);

    try {
      this.bus.emit('suscripcion.ciclo_generado', {
        suscripcion_id: suscripcion.id,
        ciclo_id: ciclo.id,
        venta_id: ventaId,
        contacto_id: suscripcion.contacto_id,
        periodo,
        total,
        descripcion: suscripcion.descripcion || '',
        link_pago: suscripcion.modo_cobro === 'link_mp' ? (ciclo.mp_init_point || linkPago || '') : '',
      });
    } catch { /* un listener nunca debe tumbar la generación ya persistida */ }

    return { ...ciclo, idempotente: false };
  }

  /**
   * Procesa las suscripciones activas vencidas a fechaRef (default hoy):
   * un ciclo por suscripción por corrida, anclado en su próxima fecha de
   * cobro programada (los atrasos se recuperan en corridas siguientes).
   */
  async procesarSuscripcionesPendientes({ fechaRef = null } = {}, user = null) {
    const corte = esFechaIso(fechaRef) ? String(fechaRef) : hoyIso();
    const vencidas = this.suscripcionRepo.query()
      .where('estado', 'activa')
      .where('proximo_cobro_fecha', '<=', corte)
      .where('proximo_cobro_fecha', '!=', '')
      .orderBy('id', 'ASC')
      .all();
    const resultados = [];
    let procesadas = 0;
    let fallidas = 0;
    for (const suscripcion of vencidas) {
      try {
        const ciclo = await this.generarCicloSuscripcion(suscripcion.id, { fechaRef: suscripcion.proximo_cobro_fecha }, user);
        if (ciclo.estado === 'fallida') fallidas += 1;
        else if (!ciclo.idempotente) procesadas += 1;
        resultados.push({ suscripcion_id: suscripcion.id, ciclo_id: ciclo.id, periodo: ciclo.periodo, estado: ciclo.estado, idempotente: Boolean(ciclo.idempotente) });
      } catch (err) {
        fallidas += 1;
        resultados.push({ suscripcion_id: suscripcion.id, estado: 'fallida', error: String(err?.message || err).slice(0, 300) });
      }
    }
    return { procesadas, fallidas, resultados };
  }

  /** Hook liviano para cobro.creado: si la venta quedó saldada, su ciclo pasa a pagada. */
  marcarCicloPagadoSiSaldada(ventaId) {
    const ciclo = this.cicloRepo.query()
      .where('venta_id', Number(ventaId))
      .where('estado', 'generada')
      .get();
    if (!ciclo) return null;
    const venta = this.ventaRepo.findById(Number(ventaId));
    if (!venta) return null;
    const imputado = Number(this.imputadoFn('ventas', Number(ventaId)) || 0);
    if (imputado < Number(venta.total || 0) - 0.005) return null;
    this.cicloRepo.update(ciclo.id, { estado: 'pagada' });
    return this.cicloRepo.findById(ciclo.id);
  }
}

export const defaultSuscripcionService = new SuscripcionService();
