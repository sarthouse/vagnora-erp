import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_VENTA, ESTADOS_COBRO } from '../../../core/stateMachine.js';
import { featureEnabled } from '../../base/services/featureFlagsService.js';
import { createCobro } from '../../tesoreria/services/cobrosService.js';
import * as afipSvc from '../../afip/services/afipService.js';

export const FCE_TIPOS_FACTURA = ['FCE-A', 'FCE-B', 'FCE-C'];
export const FCE_ESTADOS = ['Pendiente', 'Aceptada', 'Rechazada', 'Cedida'];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const cut10 = (fecha) => String(fecha || '').slice(0, 10);

export function esFceVenta(venta) {
  return FCE_TIPOS_FACTURA.includes(String(venta?.tipo_comprobante || '').trim().toUpperCase());
}

export function sumarDiasIso(fecha, dias) {
  const base = new Date(`${cut10(fecha)}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return '';
  base.setUTCDate(base.getUTCDate() + Number(dias || 0));
  return base.toISOString().slice(0, 10);
}

/** Vencimiento de la aceptación tácita: el de pago de la factura o 30 días desde la emisión. */
export function vencimientoAceptacionTacita(venta) {
  return cut10(venta?.fecha_vencimiento) || sumarDiasIso(venta?.fecha, 30) || '';
}

/**
 * Estado visible: una FCE «Pendiente» cuyo plazo ya venció se entiende
 * aceptada tácitamente, salvo que ya esté registrada como aceptada,
 * rechazada o cedida.
 */
export function estadoFceEfectivo(venta, hoy = cut10(new Date().toISOString())) {
  const crudo = String(venta?.fce_estado || '').trim();
  if (crudo && crudo !== 'Pendiente') return crudo;
  const vence = cut10(venta?.fce_vence_aceptacion_tacita) || vencimientoAceptacionTacita(venta);
  if (vence && hoy && vence < hoy) return 'AceptadaTacita';
  return crudo || 'Pendiente';
}

/** Vista plana del seguimiento para la ficha de la venta y el calendario. */
export function vistaFce(venta) {
  if (!venta) return null;
  return {
    venta_id: venta.id,
    tipo_comprobante: venta.tipo_comprobante,
    numero: venta.numero || '',
    fce_estado: estadoFceEfectivo(venta),
    fce_estado_registrado: String(venta.fce_estado || ''),
    fce_estado_fecha: cut10(venta.fce_estado_fecha),
    fce_vence_aceptacion_tacita: cut10(venta.fce_vence_aceptacion_tacita) || vencimientoAceptacionTacita(venta),
    fce_cesion_entidad: venta.fce_cesion_entidad || '',
    fce_cesion_fecha: cut10(venta.fce_cesion_fecha),
    fce_cesion_descuento: round2(venta.fce_cesion_descuento),
    fce_cesion_cobro_id: venta.fce_cesion_cobro_id ? Number(venta.fce_cesion_cobro_id) : null,
    total: round2(venta.total),
  };
}

export class FceService {
  constructor(deps = {}) {
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ model: MODELS.ventas });
    this.cuentaRepo = deps.cuentaRepo || new BaseRepository({ model: MODELS.cuentas });
    this.createCobroFn = deps.createCobroFn || createCobro;
    this.featureEnabledFn = deps.featureEnabledFn || featureEnabled;
    this.consultarArcaFn = deps.consultarArcaFn || ((venta) => afipSvc.consultarEstadoFceArca(venta));
  }

  seguimientoHabilitado() {
    try { return this.featureEnabledFn('afip', 'fce_seguimiento'); } catch { return false; }
  }

  _exigirHabilitado() {
    if (!this.seguimientoHabilitado()) {
      const err = new Error('El seguimiento de Facturas de Crédito está desactivado en Aplicaciones y Módulos.');
      err.status = 403;
      throw err;
    }
  }

  _exigirFce(venta) {
    if (!venta) return null;
    if (!esFceVenta(venta)) throw new Error('El seguimiento posterior aplica solo a Facturas de Crédito Electrónicas (FCE-A, FCE-B o FCE-C).');
    return venta;
  }

  /**
   * Al emitir una FCE con CAE se siembra el seguimiento: queda pendiente de
   * aceptación y con su vencimiento de aceptación tácita cargado para el
   * calendario. Nunca pisa un estado ya registrado.
   */
  asegurarSeguimientoFce(venta, user = null) {
    if (!venta || !esFceVenta(venta) || !String(venta.cae || '').trim()) return venta;
    if (!this.seguimientoHabilitado()) return venta;
    if (String(venta.fce_estado || '').trim() && cut10(venta.fce_vence_aceptacion_tacita)) return venta;
    const patch = {};
    if (!String(venta.fce_estado || '').trim()) patch.fce_estado = 'Pendiente';
    if (!cut10(venta.fce_vence_aceptacion_tacita)) patch.fce_vence_aceptacion_tacita = vencimientoAceptacionTacita(venta);
    if (Object.keys(patch).length) this.ventaRepo.update(venta.id, patch, user);
    return { ...venta, ...patch };
  }

  /** Carga manual del estado de aceptación (expresa o rechazo del receptor). */
  actualizarEstadoFce(ventaId, b = {}, user = null) {
    this._exigirHabilitado();
    const venta = this._exigirFce(this.ventaRepo.findById(Number(ventaId)));
    if (!venta) return null;
    const estado = String(b.estado || '').trim();
    if (!['Pendiente', 'Aceptada', 'Rechazada'].includes(estado)) {
      throw new Error('El estado de aceptación debe ser Pendiente, Aceptada o Rechazada.');
    }
    if (String(venta.fce_estado || '') === 'Cedida') {
      throw new Error('Esta FCE ya fue cedida: su estado ya no se modifica desde acá.');
    }
    if (![ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(venta.estado)) {
      throw new Error('Solo se puede registrar la aceptación en una FCE confirmada.');
    }
    const fecha = cut10(b.fecha) || cut10(new Date().toISOString());
    const patch = { fce_estado: estado, fce_estado_fecha: fecha };
    if (estado === 'Pendiente' && !cut10(b.vence_aceptacion_tacita || venta.fce_vence_aceptacion_tacita)) {
      patch.fce_vence_aceptacion_tacita = vencimientoAceptacionTacita(venta);
    } else if (cut10(b.vence_aceptacion_tacita)) {
      patch.fce_vence_aceptacion_tacita = cut10(b.vence_aceptacion_tacita);
    }
    this.ventaRepo.update(venta.id, patch, user);
    return vistaFce({ ...venta, ...patch });
  }

  /** Sincroniza el estado de aceptación desde WSFECred (ARCA). */
  async sincronizarEstadoFceArca(ventaId, user = null) {
    this._exigirHabilitado();
    const venta = this._exigirFce(this.ventaRepo.findById(Number(ventaId)));
    if (!venta) return null;
    if (String(venta.fce_estado || '') === 'Cedida') {
      throw new Error('Esta FCE ya fue cedida: su estado ya no se sincroniza desde acá.');
    }
    const rem = await this.consultarArcaFn(venta);
    if (!rem?.encontrado) {
      throw new Error('ARCA no devolvió esta factura entre los comprobantes FCE emitidos consultados. Verificá certificado/servicio WSFECred y que el comprobante tenga CAE.');
    }
    const raw = String(rem.estado_raw || rem.tipo_aceptacion || '');
    const estado = /acept/i.test(raw) ? 'Aceptada' : /rechaz/i.test(raw) ? 'Rechazada' : 'Pendiente';
    const fecha = cut10(String(rem.fecha_hora_aceptacion || '').slice(0, 10)) || undefined;
    const vista = this.actualizarEstadoFce(venta.id, { estado, fecha }, user);
    return { ...vista, estado_arca: raw, sincronizado: true };
  }

  /**
   * Cesión/endoso a un banco o factor: la factura deja de ser cobrable por la
   * empresa (queda imputada por su total con el cobro de la cesión) y el
   * descuento aplicado se reconoce como cargo financiero en el asiento del
   * cobro, contra la cuenta de gastos bancarios.
   */
  registrarCesionFce(ventaId, b = {}, user = null) {
    this._exigirHabilitado();
    const venta = this._exigirFce(this.ventaRepo.findById(Number(ventaId)));
    if (!venta) return null;
    if (String(venta.fce_estado || '') === 'Cedida' || Number(venta.fce_cesion_cobro_id || 0) > 0) {
      throw new Error('Esta FCE ya fue cedida.');
    }
    if (String(venta.fce_estado || '') === 'Rechazada') {
      throw new Error('Una FCE rechazada no se puede ceder.');
    }
    if (![ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(venta.estado)) {
      throw new Error('Solo se puede ceder una FCE confirmada.');
    }
    const entidad = String(b.entidad || '').trim();
    if (!entidad) throw new Error('Indicá el banco o factor al que se cede la factura.');
    const cuentaId = b.cuenta_tesoreria_id ? Number(b.cuenta_tesoreria_id) : null;
    if (!cuentaId) throw new Error('Indicá la cuenta de tesorería donde se acredita el importe cedido.');
    const cuenta = this.cuentaRepo.findById(cuentaId);
    if (!cuenta) throw new Error('La cuenta de tesorería indicada no existe.');
    const total = round2(venta.total);
    const descuento = round2(b.descuento);
    if (descuento < 0 || descuento >= total) throw new Error('El descuento de la cesión debe ser menor que el total de la factura.');
    const neto = round2(total - descuento);
    const fecha = cut10(b.fecha) || cut10(new Date().toISOString());
    const cobroId = this.createCobroFn({
      fecha,
      contacto_id: venta.contacto_id ? Number(venta.contacto_id) : null,
      venta_id: venta.id,
      concepto: `Cesión FCE ${venta.numero || venta.id} a ${entidad}`,
      observaciones: `Cesión de Factura de Crédito a ${entidad}. Descuento aplicado: ${descuento.toFixed(2)}.`,
      estado: ESTADOS_COBRO.CONFIRMADO,
      lineas: [{ cuenta_id: cuentaId, metodo: String(b.metodo || 'Transferencia').trim() || 'Transferencia', monto: neto }],
      cargos_extra: descuento > 0
        ? [{ monto: descuento, codigo: '5.2.04', nombre: 'Gastos Bancarios y Comisiones' }]
        : [],
      imputaciones: [{ factura_id: venta.id, monto_imputado: total }],
    }, user);
    const patch = {
      fce_estado: 'Cedida',
      fce_estado_fecha: fecha,
      fce_cesion_entidad: entidad,
      fce_cesion_fecha: fecha,
      fce_cesion_descuento: descuento,
      fce_cesion_cobro_id: cobroId,
    };
    this.ventaRepo.update(venta.id, patch, user);
    return { ...vistaFce({ ...venta, ...patch }), cobro_id: cobroId, neto_cedido: neto };
  }
}

export const defaultFceService = new FceService();

export const asegurarSeguimientoFce = (...args) => defaultFceService.asegurarSeguimientoFce(...args);
export const actualizarEstadoFce = (...args) => defaultFceService.actualizarEstadoFce(...args);
export const registrarCesionFce = (...args) => defaultFceService.registrarCesionFce(...args);
export const sincronizarEstadoFceArca = (...args) => defaultFceService.sincronizarEstadoFceArca(...args);
export const seguimientoHabilitado = (...args) => defaultFceService.seguimientoHabilitado(...args);
