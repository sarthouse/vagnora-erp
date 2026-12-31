import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { MODELS } from '../../../db/models.js';
import { MP_SYNC_SM, RUBROS_MP, SENTIDOS_MP, ESTADOS_MP_SYNC, ESTADOS_VENTA, ESTADOS_COMPRA, ESTADOS_COBRO, ESTADOS_PAGO, ESTADOS_ASIENTO, ESTADOS_CONCILIACION, CARACTERES_DOCUMENTO, CLASES_DOCUMENTO, ESTADOS_PAGO_MP, TIPOS_PLAN_CUENTA, NATURALEZAS_CUENTA, TIPOS_IMPUESTO, TIPOS_CUENTA_TESORERIA } from '../../../core/stateMachine.js';
import { importarExtractoMovimientos } from '../../contabilidad/services/contabilidadAvanzadaService.js';
import { createCobro, createPago, resolverPlanContableParaCuenta, resolverDiarioParaCuenta } from '../../tesoreria/services/tesoreriaService.js';
import { createCuenta as createCuentaTesoreria } from '../../tesoreria/services/cuentasService.js';
import { getFacturaImputado } from '../../tesoreria/services/imputacionService.js';
import { createCompra, getCompraById } from '../../compras/services/compraService.js';
import { createContacto } from '../../contactos/services/contactoService.js';
import {
  pedidoIncluyeMpPago,
  pedidoIncluyeMpPreferencia,
} from '../../woocommerce/services/mpMeta.js';
import { defaultAsientoService } from '../../contabilidad/services/asientoService.js';
import { JURISDICCIONES_AR } from '../../../../public/lib/jurisdicciones.js';
import { readXlsxRowsFromBuffer } from './mpXlsxReader.js';
import { createLogger } from '../../../core/logger.js';
import { domainBus } from '../../../core/eventBus.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';
import { agregarSeriePorPeriodo, normalizarAgrupacion, rangoUltimosDias } from '../../../core/analyticsSeries.js';
import { round2 } from '../../../core/formatUtils.js';

const log = createLogger('mercadopago');

export const mpConfigRepo = new BaseRepository({ model: MODELS.mp_config });
export const mpMovRepo = new BaseRepository({ model: MODELS.mp_movimientos });
export const mpPagoRepo = new BaseRepository({ model: MODELS.mp_pagos });
export const mpLogRepo = new BaseRepository({ model: MODELS.mp_sync_logs });
export const mpVentaRepo = new BaseRepository({ model: MODELS.ventas });
export const mpVentaLineaRepo = new BaseRepository({ model: MODELS.venta_lineas });
export const mpMeliOrdenRepo = new BaseRepository({ model: MODELS.meli_ordenes });
export const mpWooPedidoRepo = new BaseRepository({ model: MODELS.woo_pedidos });
export const mpCobroRepo = new BaseRepository({ model: MODELS.cobros });
export const mpCobroLineaRepo = new BaseRepository({ model: MODELS.cobro_lineas });
export const mpPlanCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });
export const mpImpuestoConfigRepo = new BaseRepository({ table: 'impuestos_config' });
export const mpResumenRepo = new BaseRepository({ model: MODELS.mp_resumenes_mensuales });
export const mpExtractoRepo = new BaseRepository({ model: MODELS.extracto_movimientos });
export const mpAsientoLineaRepo = new BaseRepository({ model: MODELS.asiento_lineas });
export const mpCobroRetencionRepo = new BaseRepository({ model: MODELS.cobro_retenciones });
export const mpCompraRepo = new BaseRepository({ model: MODELS.compras });
export const mpCuentaRepo = new BaseRepository({ model: MODELS.cuentas });
export const mpContactoRepo = new BaseRepository({ model: MODELS.contactos });
export const mpMeliConfigRepo = new BaseRepository({ model: MODELS.meli_config });
export const mpAsientoRepo = new BaseRepository({ model: MODELS.asientos });

const MP_API_BASE = 'https://api.mercadopago.com';
const MASK_PREFIX = '****';
const MAX_PAGINAS = 200;
const SETTLEMENT_INTENTOS = 30;
const SETTLEMENT_INTERVALO_MS = 5000;
export const MP_FETCH_TIMEOUT_MS = 30000;

function cifrarAccessTokenMp(valor) {
  const v = String(valor || '').trim();
  if (!v || v.startsWith('enc:v1:')) return v;
  return encryptSecret(v);
}

function nowIso() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function fmtZ(date) {
  return new Date(date).toISOString().slice(0, 19) + 'Z';
}

export function maskSecret(val) {
  const s = String(val || '');
  if (!s) return '';
  if (s.length <= 6) return `${MASK_PREFIX}${s.slice(-2)}`;
  return `${MASK_PREFIX}${s.slice(-4)}`;
}

function isMaskedValue(val) {
  return String(val || '').startsWith(MASK_PREFIX);
}

/** Normaliza números en formato Mercado Pago (`1250.50`) o argentino (`1.250,50`). */
export function parseNumeroAr(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : 0;
  let s = String(valor ?? '').trim().replace(/\$/g, '').replace(/\s+/g, '');
  if (!s) return 0;
  const tieneComa = s.includes(',');
  const tienePunto = s.includes('.');
  if (tieneComa && tienePunto) s = s.replace(/\./g, '').replace(',', '.');
  else if (tieneComa) s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function normalizarFecha(valor) {
  const s = String(valor || '').trim();
  if (!s) return '';
  return s.slice(0, 19).replace('T', ' ');
}

/** Anti CSV Formula Injection para textos libres (detalle, productos). */
function sanitizarTextoCsv(texto) {
  const t = String(texto ?? '');
  const recortado = t.trim();
  if (/^[=+\-@]/.test(recortado) && !/^[-+][\d.,\s]*$/.test(recortado)) return `'${t}`;
  return t;
}

function parseFilasCsv(texto) {
  const limpio = String(texto || '').replace(/^\uFEFF/, '');
  if (!limpio.trim()) return [];
  const primeraLinea = limpio.split(/\r?\n/)[0] || '';
  const delim = (primeraLinea.match(/;/g) || []).length > (primeraLinea.match(/,/g) || []).length ? ';' : ',';
  const filas = [];
  let fila = [];
  let celda = '';
  let enComillas = false;
  for (let i = 0; i < limpio.length; i++) {
    const ch = limpio[i];
    if (enComillas) {
      if (ch === '"') {
        if (limpio[i + 1] === '"') { celda += '"'; i++; }
        else enComillas = false;
      } else celda += ch;
    } else if (ch === '"' && celda === '') {
      enComillas = true;
    } else if (ch === delim) {
      fila.push(celda); celda = '';
    } else if (ch === '\n') {
      fila.push(celda); celda = '';
      filas.push(fila); fila = [];
    } else if (ch !== '\r') {
      celda += ch;
    }
  }
  if (celda !== '' || fila.length) { fila.push(celda); filas.push(fila); }
  return filas;
}

function csvAObjetos(texto) {
  const filas = parseFilasCsv(texto);
  if (!filas.length) return [];
  const headers = (filas[0] || []).map(h => String(h || '').trim());
  return filas.slice(1)
    .filter(fila => fila.some(c => String(c || '').trim() !== ''))
    .map(fila => Object.fromEntries(headers.map((h, idx) => [h, fila[idx] ?? ''])));
}

/**
 * Clasifica un movimiento del extracto en un rubro operativo, con la misma
 * lógica que el prototipo Python de `utils/proyectos/mp-reportes`.
 * @param {{ detalle?: string, unidad?: string, medio?: string, sentido?: string }} datos
 * @returns {string} Rubro de RUBROS_MP
 */
export function clasificarConceptoMp({ detalle = '', unidad = '', medio = '', sentido = '' } = {}) {
  const texto = `${detalle} ${unidad} ${medio}`.toLowerCase();
  if (texto.includes('facebk') || texto.includes('tiktok') || texto.includes('google')) return RUBROS_MP.PUBLICIDAD;
  if (texto.includes('arca') || texto.includes('afip')) return RUBROS_MP.IMPUESTOS;
  if (texto.includes('dux')) return RUBROS_MP.SOFTWARE;
  if (texto.includes('mercado libre')) return RUBROS_MP.VENTAS_MELI;
  if (texto.includes('bank_transfer') || texto.includes('bank transfer')) return RUBROS_MP.TRANSFERENCIA_BANCARIA;
  if (String(detalle || '').trim() === 'Rendimientos') return RUBROS_MP.RENDIMIENTOS;
  if (sentido === SENTIDOS_MP.INGRESO) return RUBROS_MP.COBROS_RECIBIDOS;
  if (sentido === SENTIDOS_MP.EGRESO) return RUBROS_MP.PAGOS_ENVIADOS;
  return RUBROS_MP.OTROS;
}

export function descripcionDesdePago(p = {}) {
  const items = Array.isArray(p?.additional_info?.items) ? p.additional_info.items : [];
  const desc = items
    .map(i => (i?.title ? `${i.title} (x${i.quantity || 1})` : ''))
    .filter(Boolean)
    .join(' | ');
  return desc || String(p?.description || '');
}

/**
 * Procesa el CSV crudo de `settlement_report` y lo normaliza a filas de
 * `mp_movimientos`, enriqueciendo el detalle con el mapa de pagos.
 * @param {string} csvText
 * @param {Record<string, { descripcion?: string, ref?: string }>} mapaDesc
 * @returns {Array<object>}
 */
export function procesarMovimientosCsv(csvText, mapaDesc = {}) {
  const registros = csvAObjetos(csvText);
  const movimientos = registros.map((row) => {
    const r = {};
    for (const [k, v] of Object.entries(row)) {
      if (k) r[String(k).trim().toUpperCase()] = typeof v === 'string' ? v.trim() : v;
    }
    const sourceId = String(r.SOURCE_ID || '-');
    const medio = String(r.PAYMENT_METHOD_TYPE || 'rendimientos_o_ajuste');
    const unidadNegocio = String(r.BUSINESS_UNIT || '');
    const subUnidad = String(r.SUB_UNIT || '');
    const unidad = unidadNegocio || subUnidad || 'Mercado Pago';
    const montoNeto = parseNumeroAr(r.REAL_AMOUNT);

    const sentido = montoNeto >= 0 ? SENTIDOS_MP.INGRESO : SENTIDOS_MP.EGRESO;
    const infoExtra = mapaDesc[sourceId] || {};
    let detalle = String(infoExtra.descripcion || '');
    if (!detalle) {
      if (!r.PAYMENT_METHOD_TYPE && montoNeto > 0) detalle = 'Rendimientos';
      else if (medio === 'bank_transfer') detalle = 'Transferencia Bancaria (CVU/CBU)';
      else detalle = `Movimiento ${medio}`;
    }

    return {
      source_id: sourceId,
      transaction_type: String(r.TRANSACTION_TYPE || 'SETTLEMENT'),
      payment_method_type: medio,
      fecha: normalizarFecha(r.TRANSACTION_DATE || r.SETTLEMENT_DATE || ''),
      fecha_liquidacion: normalizarFecha(r.SETTLEMENT_DATE || ''),
      fecha_liberacion: normalizarFecha(r.MONEY_RELEASE_DATE || ''),
      unidad_negocio: unidadNegocio,
      sub_unidad: subUnidad,
      detalle: sanitizarTextoCsv(detalle),
      referencia_externa: sanitizarTextoCsv(String(infoExtra.ref || sourceId)),
      categoria: clasificarConceptoMp({ detalle, unidad, medio, sentido }),
      sentido,
      monto_bruto: parseNumeroAr(r.TRANSACTION_AMOUNT),
      comision: parseNumeroAr(r.FEE_AMOUNT),
      impuestos: parseNumeroAr(r.TAXES_AMOUNT),
      monto_neto: montoNeto,
      es_historico: 0,
      sync_estado: ESTADOS_MP_SYNC.SINCRONIZADO,
      raw_json: JSON.stringify(r),
    };
  });
  movimientos.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  return movimientos;
}

/** Alias retrocompatible con el nombre del prototipo Python. */
export const parseSettlementCsv = procesarMovimientosCsv;

export function calcularResumenMp(movimientos = []) {
  let ingresos = 0;
  let egresos = 0;
  let comisiones = 0;
  let impuestos = 0;
  const porCategoria = new Map();
  for (const m of movimientos) {
    const neto = Number(m.monto_neto || 0);
    if (neto > 0) ingresos += neto; else egresos += Math.abs(neto);
    comisiones += Math.abs(Number(m.comision || 0));
    impuestos += Math.abs(Number(m.impuestos || 0));
    const cat = String(m.categoria || RUBROS_MP.OTROS);
    if (!porCategoria.has(cat)) porCategoria.set(cat, { cantidad: 0, ingresos: 0, egresos: 0 });
    const bucket = porCategoria.get(cat);
    bucket.cantidad += 1;
    if (neto >= 0) bucket.ingresos += neto; else bucket.egresos += Math.abs(neto);
  }
  const ordenadas = [...porCategoria.entries()]
    .sort((a, b) => (b[1].ingresos + b[1].egresos) - (a[1].ingresos + a[1].egresos));
  return {
    cantidad: movimientos.length,
    ingresos_netos: ingresos,
    egresos_netos: egresos,
    flujo_neto: ingresos - egresos,
    total_comisiones: comisiones,
    total_impuestos: impuestos,
    por_categoria: Object.fromEntries(ordenadas.map(([cat, datos]) => [cat, datos])),
  };
}

/**
 * Monto reembolsado al pagador según la API: `transaction_amount_refunded`
 * cuando viene informado; en un pago totalmente devuelto sin ese campo se
 * toma el bruto. Acepta tanto el pago crudo como la fila espejo ya guardada.
 */
export function montoReembolsadoDesdePagoMp(p = {}) {
  const candidatos = [p.transaction_amount_refunded, p.amount_refunded, p.monto_reembolsado];
  for (const candidato of candidatos) {
    if (candidato === undefined || candidato === null || String(candidato).trim() === '') continue;
    const n = Number(candidato);
    if (Number.isFinite(n)) return round2(Math.max(0, n));
  }
  const estado = String(p.estado || p.status || '').toLowerCase();
  const detalle = String(p.estado_detalle || p.status_detail || '').toLowerCase();
  if (estado === ESTADOS_PAGO_MP.DEVUELTO && !detalle.includes('covered')) {
    return round2(Math.max(0, Number(p.bruto ?? p.total_paid_amount ?? p.transaction_amount ?? 0) || 0));
  }
  return 0;
}

/** Bruto que queda en manos del vendedor: bruto original menos lo reembolsado. */
export function brutoRetenidoPagoMp(p = {}) {
  const bruto = Number(p.bruto ?? p.total_paid_amount ?? p.transaction_amount ?? 0) || 0;
  return Number(Math.max(0, bruto - montoReembolsadoDesdePagoMp(p)).toFixed(2));
}

/** Estados en los que el dinero puede revertirse: no son cobrables. */
export function esEstadoMpEnRevision(estado) {
  return [ESTADOS_PAGO_MP.EN_MEDIACION, ESTADOS_PAGO_MP.DEVUELTO, ESTADOS_PAGO_MP.CONTRA_CARGO]
    .includes(String(estado || '').toLowerCase());
}

export function calcularResumenPagos(pagos = []) {
  const resumen = {
    cantidad: pagos.length,
    bruto: 0,
    comision_mp: 0,
    costo_cuotas: 0,
    impuestos: 0,
    costo_envio: 0,
    neto_recibido: 0,
    monto_reembolsado: 0,
    en_mediacion_count: 0,
    reembolsados_count: 0,
    contracargos_count: 0,
    por_estado: {},
  };
  for (const p of pagos) {
    resumen.bruto += Number(p.bruto || 0);
    resumen.comision_mp += Number(p.comision_mp || 0);
    resumen.costo_cuotas += Number(p.costo_cuotas || 0);
    resumen.impuestos += Number(p.impuestos || 0);
    resumen.costo_envio += Number(p.costo_envio || 0);
    resumen.neto_recibido += Number(p.neto_recibido || 0);
    resumen.monto_reembolsado += montoReembolsadoDesdePagoMp(p);
    const estado = String(p.estado || 'sin_estado');
    resumen.por_estado[estado] = (resumen.por_estado[estado] || 0) + 1;
    if (estado === ESTADOS_PAGO_MP.EN_MEDIACION) resumen.en_mediacion_count += 1;
    if (estado === ESTADOS_PAGO_MP.DEVUELTO) resumen.reembolsados_count += 1;
    if (estado === ESTADOS_PAGO_MP.CONTRA_CARGO) resumen.contracargos_count += 1;
  }
  resumen.monto_reembolsado = Number(resumen.monto_reembolsado.toFixed(2));
  return resumen;
}

/**
 * Normaliza un pago de `/v1/payments/search` a una fila de `mp_pagos`.
 * Desglosa `fee_details` en comisión de Mercado Pago, costo de financiación
 * (cuotas) e impuestos, igual que las columnas del CSV de órdenes de
 * `utils/proyectos/mp-reportes`.
 * @param {object} p Pago crudo de Mercado Pago
 * @param {{ es_historico?: number }} [opts]
 * @returns {object}
 */
function normalizarSlug(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function jurisdiccionDesdeSlug(slug) {
  const texto = ` ${normalizarSlug(slug)} `;
  for (const jur of JURISDICCIONES_AR) {
    const candidatos = [jur.nombre, ...(jur.aliases || [])].map(normalizarSlug).filter(Boolean);
    if (candidatos.some(c => texto.includes(` ${c} `) || texto.endsWith(` ${c}`))) return jur;
  }
  return null;
}

/**
 * Clasifica los cargos de un pago (formato actual `charges_details`, con
 * `fee_details` legacy como respaldo) separando percepciones sufridas
 * (`tax_withholding_*` y la percepción de IIBB sobre servicios digitales,
 * listas para retenciones del cobro por jurisdicción) del IVA de servicios
 * digitales (costo, no pago a cuenta).
 * @param {object} p Pago crudo de Mercado Pago
 * @returns {{ comision_mp: number, costo_cuotas: number, costo_envio: number, impuestos: number, digital_monto: number, percepciones_monto: number, retenciones: Array<object> }}
 */
export function clasificarCargosMp(p = {}) {
  let comisionMp = 0;
  let costoCuotas = 0;
  let costoEnvio = 0;
  let digitalMonto = 0;
  const retenciones = [];
  const bruto = Number(p.total_paid_amount ?? p.transaction_amount ?? 0);
  const charges = Array.isArray(p.charges_details) && p.charges_details.length ? p.charges_details : null;
  if (charges) {
    for (const charge of charges) {
      const montoOriginal = Number(charge?.amounts?.original ?? charge?.amount ?? 0);
      const reembolsado = Number(charge?.amounts?.refunded ?? 0);
      const monto = round2(montoOriginal - reembolsado);
      const nombre = String(charge?.name || '').toLowerCase();
      const tipo = String(charge?.type || '').toLowerCase();
      if (tipo === 'coupon') continue;
      const sufijoCargo = nombre.split('-').slice(1).join('-');
      if (tipo === 'shipping' || nombre.startsWith('shp_')) {
        costoEnvio += monto;
      } else if (nombre.startsWith('digital_services') && (!sufijoCargo || sufijoCargo === 'null')) {
        digitalMonto += monto;
      } else if (tipo === 'tax' || nombre.includes('tax_withholding')) {
        const sufijo = sufijoCargo || nombre;
        const jur = jurisdiccionDesdeSlug(sufijo);
        let nombreRet;
        let codigoRegimen;
        if (nombre.includes('sirtac') && nombre.includes('sobretasa')) {
          nombreRet = `Percepción IIBB SIRTAC sobretasa${jur ? ` ${jur.nombre}` : ''}`;
          codigoRegimen = 'SIRTAC-SOBRETASA';
        } else if (nombre.includes('sirtac')) {
          nombreRet = `Percepción IIBB SIRTAC${jur ? ` ${jur.nombre}` : ''}`;
          codigoRegimen = 'SIRTAC';
        } else if (nombre.includes('iibb')) {
          nombreRet = `Percepción IIBB${jur ? ` ${jur.nombre}` : ''}`;
          codigoRegimen = 'IIBB';
        } else if (nombre.startsWith('digital_services')) {
          nombreRet = `Percepción IIBB servicios digitales${jur ? ` ${jur.nombre}` : ''}`;
          codigoRegimen = 'IIBB';
        } else if (nombre.includes('debitos')) {
          nombreRet = 'Percepción Impuesto a los Débitos y Créditos';
          codigoRegimen = 'DEBITOS-CREDITOS';
        } else if (jur && nombre.startsWith('tax_withholding')) {
          nombreRet = `Percepción IIBB${jur ? ` ${jur.nombre}` : ''}`;
          codigoRegimen = 'IIBB';
        } else {
          nombreRet = `Retención ${sufijo.replace(/_/g, ' ')}`;
          codigoRegimen = sufijo.toUpperCase();
        }
        retenciones.push({
          nombre: nombreRet,
          codigo_regimen: codigoRegimen,
          jurisdiccion_codigo: jur?.codigo || '',
          base_imponible: round2(charge?.base_amount ?? bruto),
          alicuota: Number(Number(charge?.rate || 0).toFixed(4)),
          monto,
          charge_name: nombre,
        });
      } else if (nombre.includes('financing')) {
        costoCuotas += monto;
      } else {
        comisionMp += monto;
      }
    }
  } else {
    for (const fee of Array.isArray(p.fee_details) ? p.fee_details : []) {
      const monto = Math.abs(Number(fee?.amount ?? fee?.amounts?.original ?? 0));
      const tipo = String(fee?.type || '').toLowerCase();
      if (tipo.includes('financing')) costoCuotas += monto;
      else if (tipo.includes('tax') || tipo.includes('withhold')) digitalMonto += monto;
      else comisionMp += monto;
    }
  }
  const percepcionesMonto = round2(retenciones.reduce((s, r) => s + r.monto, 0));
  return {
    comision_mp: round2(comisionMp),
    costo_cuotas: round2(costoCuotas),
    costo_envio: round2(costoEnvio),
    digital_monto: round2(digitalMonto),
    percepciones_monto: percepcionesMonto,
    impuestos: round2(percepcionesMonto + digitalMonto),
    retenciones,
  };
}

/**
 * Determina si una operación de Mercado Pago es un ingreso (venta cobrada a
 * la cuenta) o un egreso (gasto pagado desde la cuenta, ej. Facebook Ads).
 * La API no trae un campo de sentido: se deriva de collector/payer contra el
 * usuario de la cuenta conectada, con respaldo por descripción y cargos de
 * venta (`meli_percentage_fee`, `mercadopago_fee`, `shp_*`).
 * @param {object} p Pago crudo de Mercado Pago
 * @param {string|number|null} [cuentaUsuarioId] ID del usuario MP de la cuenta
 * @returns {string} SENTIDOS_MP.INGRESO | SENTIDOS_MP.EGRESO
 */
export function determinarSentidoMp(p = {}, cuentaUsuarioId = null) {
  const collectorId = p.collector?.id != null ? String(p.collector.id) : '';
  const payerId = p.payer?.id != null ? String(p.payer.id) : '';
  const usuario = cuentaUsuarioId ? String(cuentaUsuarioId) : '';
  if (usuario) {
    if (collectorId && collectorId === usuario) return SENTIDOS_MP.INGRESO;
    if (collectorId && collectorId !== usuario) return SENTIDOS_MP.EGRESO;
    // Sin cobrador identificable: una transferencia bancaria entrante a la
    // CVU figura con pagador = la propia cuenta (top-up desde el banco) y es
    // un INGRESO de dinero a Mercado Pago, no un gasto.
    const metodo = String(p.payment_method_id || p.medio_pago || '').toLowerCase();
    const tipoPago = String(p.payment_type || p.tipo_medio || '').toLowerCase();
    if (metodo === 'cvu' || tipoPago === 'bank_transfer') return SENTIDOS_MP.INGRESO;
    if (payerId && payerId === usuario) return SENTIDOS_MP.EGRESO;
  }
  const desc = String(p.description || p.descripcion || '').toLowerCase();
  if (/facebk|facebook|meta ads|google ads|tiktok/.test(desc)) return SENTIDOS_MP.EGRESO;
  const chargeNames = (Array.isArray(p.charges_details) ? p.charges_details : [])
    .map(c => String(c?.name || '').toLowerCase());
  if (chargeNames.some(n => n.includes('meli_percentage_fee') || n.includes('mercadopago_fee') || n.startsWith('shp_'))) {
    return SENTIDOS_MP.INGRESO;
  }
  return SENTIDOS_MP.INGRESO;
}

export function normalizarPagoMp(p = {}, { es_historico = 0, cuentaUsuarioId = null } = {}) {
  const cargos = clasificarCargosMp(p);
  const comisionMp = cargos.comision_mp;
  const costoCuotas = cargos.costo_cuotas;
  const impuestos = cargos.impuestos;
  const costoEnvio = cargos.costo_envio;
  const bruto = Number(p.total_paid_amount ?? p.transaction_amount ?? 0);
  const neto = Number(p.transaction_details?.net_received_amount ?? (bruto - comisionMp - costoCuotas - impuestos - costoEnvio));
  return {
    payment_id: String(p.id ?? ''),
    order_id: String(p.order?.id ?? p.order_id ?? ''),
    external_reference: sanitizarTextoCsv(String(p.external_reference || '')),
    estado: String(p.status || ''),
    estado_detalle: String(p.status_detail || ''),
    medio_pago: String(p.payment_method_id || ''),
    tipo_medio: String(p.payment_type_id || ''),
    cuotas: Math.max(1, Number(p.installments || 1)),
    descripcion: sanitizarTextoCsv(descripcionDesdePago(p)),
    fecha_creacion: normalizarFecha(p.date_created || ''),
    fecha_liberacion: normalizarFecha(p.money_release_date || p.transaction_details?.money_release_date || p.date_approved || ''),
    bruto,
    monto_reembolsado: montoReembolsadoDesdePagoMp(p),
    comision_mp: comisionMp,
    costo_cuotas: costoCuotas,
    impuestos,
    costo_envio: costoEnvio,
    neto_recibido: neto,
    sentido: determinarSentidoMp(p, cuentaUsuarioId),
    venta_id: null,
    es_historico: es_historico ? 1 : 0,
    sync_estado: ESTADOS_MP_SYNC.SINCRONIZADO,
    raw_json: JSON.stringify(p),
  };
}

/** Parsea el CSV de órdenes/pagos (`ordenes_mp_*.csv` de utils/proyectos/mp-reportes). */
export function parsePagosCsv(csvText) {
  return csvAObjetos(csvText).map((row) => {
    const r = {};
    for (const [k, v] of Object.entries(row)) r[String(k).trim().toLowerCase()] = typeof v === 'string' ? v.trim() : v;
    const bruto = parseNumeroAr(r.bruto);
    const comisionMp = parseNumeroAr(r.comision_mp);
    const costoCuotas = parseNumeroAr(r.costo_cuotas);
    const impuestos = parseNumeroAr(r.impuestos);
    const costoEnvio = parseNumeroAr(r.costo_envio ?? r.envio ?? 0);
    const neto = r.neto_recibido !== undefined && String(r.neto_recibido).trim() !== ''
      ? parseNumeroAr(r.neto_recibido)
      : bruto - comisionMp - costoCuotas - impuestos - costoEnvio;
    const estadoDetalle = String(r.estado_detalle || r.status_detail || '');
    const montoReembolsado = montoReembolsadoDesdePagoMp({
      estado: String(r.estado || ''),
      estado_detalle: estadoDetalle,
      bruto,
      monto_reembolsado: r.monto_reembolsado,
      transaction_amount_refunded: r.transaction_amount_refunded ?? r.amount_refunded,
    });
    return {
      payment_id: String(r.payment_id || ''),
      order_id: String(r.order_id || ''),
      external_reference: sanitizarTextoCsv(String(r.external_reference || '')),
      estado: String(r.estado || ''),
      estado_detalle: estadoDetalle,
      medio_pago: String(r.medio_pago || ''),
      tipo_medio: '',
      cuotas: Math.max(1, Number(r.cuotas || 1)),
      descripcion: sanitizarTextoCsv(String(r.productos || r.descripcion || '')),
      fecha_creacion: normalizarFecha(r.fecha_creacion || ''),
      fecha_liberacion: normalizarFecha(r.fecha_liberacion || ''),
      bruto,
      monto_reembolsado: montoReembolsado,
      comision_mp: comisionMp,
      costo_cuotas: costoCuotas,
      impuestos,
      costo_envio: costoEnvio,
      neto_recibido: neto,
      sentido: String(r.sentido || '').toLowerCase() === SENTIDOS_MP.EGRESO ? SENTIDOS_MP.EGRESO : SENTIDOS_MP.INGRESO,
      venta_id: null,
      es_historico: 0,
      sync_estado: ESTADOS_MP_SYNC.SINCRONIZADO,
      raw_json: JSON.stringify(r),
    };
  });
}

/**
 * Parsea el extracto mensual de cuenta de Mercado Pago (`YYYYMM.csv`
 * descargado desde la web) validando el encabezado de resumen (créditos,
 * débitos y saldo final) y la cadena de saldo parcial fila por fila, igual
 * que el prototipo de `utils/proyectos/resumen-cuenta`. NO es el CSV del API
 * `settlement_report` (ese lo procesa `procesarMovimientosCsv`).
 * @param {string} csvText
 * @param {{ nombreArchivo?: string }} [opts]
 * @returns {{ summary: object, movimientos: Array<object> }}
 */
export function parseExtractoMensualMpCsv(csvText, { nombreArchivo = '' } = {}) {
  const filas = parseFilasCsv(csvText).filter(f => f.some(c => String(c || '').trim() !== ''));
  if (filas.length < 4) {
    throw new Error('Formato de extracto mensual de Mercado Pago no reconocido: se esperaban el encabezado de resumen y el detalle.');
  }
  const hdr = filas[1] || [];
  const initialBalance = parseNumeroAr(hdr[0]);
  const credits = parseNumeroAr(hdr[1]);
  const debits = parseNumeroAr(hdr[2]);
  const finalBalance = parseNumeroAr(hdr[3]);

  const movimientos = [];
  let calcCredits = 0;
  let calcDebits = 0;
  let saldo = initialBalance;
  filas.slice(3).forEach((cols, idx) => {
    const filaN = idx + 4;
    const fechaRaw = String(cols[0] || '').trim();
    const m = fechaRaw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
    if (!m) throw new Error(`Fecha inválida en fila ${filaN} del extracto mensual: "${fechaRaw}".`);
    const fecha = `${m[3]}-${m[2]}-${m[1]}`;
    const descripcion = sanitizarTextoCsv(String(cols[1] || '').trim());
    const referencia = String(cols[2] || '').trim();
    const monto = round2(parseNumeroAr(cols[3]));
    const saldoParcial = round2(parseNumeroAr(cols[4]));
    if (monto > 0) calcCredits += monto;
    else if (monto < 0) calcDebits += monto;
    saldo = round2(saldo + monto);
    if (Math.abs(saldo - saldoParcial) > 0.05) {
      throw new Error(`Saldo parcial no coincide en fila ${filaN} (${fecha}): esperado ${saldo}, informado ${saldoParcial}.`);
    }
    movimientos.push({ fecha, descripcion, referencia, monto, saldo_parcial: saldoParcial, periodo: '' });
  });

  if (Math.abs(calcCredits - credits) > 0.05) {
    throw new Error(`Total de créditos del encabezado no coincide: informado ${credits}, calculado ${round2(calcCredits)}.`);
  }
  if (Math.abs(calcDebits - debits) > 0.05) {
    throw new Error(`Total de débitos del encabezado no coincide: informado ${debits}, calculado ${round2(calcDebits)}.`);
  }
  if (Math.abs(initialBalance + credits + debits - finalBalance) > 0.05) {
    throw new Error(`Saldo final del encabezado no coincide: informado ${finalBalance}, calculado ${round2(initialBalance + credits + debits)}.`);
  }

  const matchArchivo = String(nombreArchivo || '').match(/(\d{4})(\d{2})\.csv$/i);
  const periodo = matchArchivo ? `${matchArchivo[1]}-${matchArchivo[2]}` : (movimientos[0]?.fecha || '').slice(0, 7);
  for (const mov of movimientos) mov.periodo = periodo;

  return {
    summary: {
      periodo,
      initialBalance: round2(initialBalance),
      credits: round2(credits),
      debits: round2(debits),
      netFlow: round2(credits + debits),
      finalBalance: round2(finalBalance),
      txCount: movimientos.length,
    },
    movimientos,
  };
}

const PAYMENT_TYPE_MAP_MP = {
  credit_card: 'Tarjeta de crédito',
  'Tarjeta de crédito': 'Tarjeta de crédito',
  debit_card: 'Tarjeta de débito',
  'Tarjeta de débito': 'Tarjeta de débito',
  available_money: 'Dinero disponible',
  'Dinero disponible': 'Dinero disponible',
  account_money: 'Dinero disponible',
  bank_transfer: 'Transferencia bancaria',
  'Transferencia bancaria': 'Transferencia bancaria',
  digital_currency: 'Cuenta bancaria digital',
  'Cuenta bancaria digital': 'Cuenta bancaria digital',
  prepaid_card: 'Tarjeta prepaga',
  'Tarjeta prepaga': 'Tarjeta prepaga',
};

const OP_TYPE_MAP_MP = {
  SETTLEMENT: 'Pago aprobado',
  'Pago aprobado': 'Pago aprobado',
  REFUND: 'Devolución de dinero',
  'Devolución de dinero': 'Devolución de dinero',
  Reclamo: 'Reclamo',
  'Pago de envío': 'Pago de envío',
};

function normalizePaymentTypeMp(rawType, rawMethod) {
  const t = String(rawType || '').trim();
  const m = String(rawMethod || '').trim();
  if (PAYMENT_TYPE_MAP_MP[t]) return PAYMENT_TYPE_MAP_MP[t];
  if (m === 'Dinero disponible') return 'Dinero disponible';
  if (m === 'Cuenta bancaria digital' || m === 'Transferencia bancaria') return m;
  if (m.startsWith('Tarjeta de débito')) return 'Tarjeta de débito';
  if (['Visa', 'Mastercard', 'Naranja', 'American Express', 'Cabal'].includes(m)) return 'Tarjeta de crédito';
  return t || m || 'Sin especificar';
}

/**
 * Procesa las filas del reporte detallado de transacciones (headers en
 * español del XLSX `settlement_v2` o en inglés del CSV de la API),
 * deduplicando por operación y conservando el registro más rico.
 * @param {Array<Array<string>>} filas Filas crudas (primera = encabezados)
 * @returns {Array<object>} Detalle normalizado por operación
 */
export function procesarFilasDetalleTransacciones(filas = []) {
  const toNum = (val) => {
    const s = String(val ?? '').trim();
    if (!s) return 0;
    const n = Number.parseFloat(s.replace(',', '.'));
    return Number.isNaN(n) ? 0 : round2(n);
  };
  if (!Array.isArray(filas) || filas.length < 2) return [];
  const headers = (filas[0] || []).map(h => String(h || '').trim());
  const colCount = headers.length;
  const dedup = new Map();

  for (let i = 1; i < filas.length; i++) {
    const r = filas[i];
    const rec = {};
    for (let c = 0; c < colCount; c++) rec[headers[c]] = String(r[c] ?? '').trim();

    const sourceId = rec['ID DE OPERACIÓN EN MERCADO PAGO'] || rec.SOURCE_ID || '';
    if (!sourceId) continue;
    const rawOp = rec['TIPO DE OPERACIÓN'] || rec.TRANSACTION_TYPE || '';
    const originDate = rec['FECHA DE ORIGEN'] || rec.TRANSACTION_DATE || '';
    const netAmount = toNum(rec['MONTO NETO DE LA OPERACIÓN'] ?? rec.REAL_AMOUNT);
    const key = `${sourceId}|${rawOp}|${originDate}|${netAmount.toFixed(2)}`;
    const existing = dedup.get(key);
    if (existing && existing._colCount >= r.length) continue;

    const rawType = rec['TIPO DE MEDIO DE PAGO'] || rec.PAYMENT_METHOD_TYPE || '';
    const paymentBrand = rec['MEDIO DE PAGO'] || '';
    const approvalDate = rec['FECHA DE APROBACIÓN'] || rec.SETTLEMENT_DATE || originDate;
    const releaseDate = rec['FECHA DE LIQUIDACIÓN DEL DINERO'] || rec.MONEY_RELEASE_DATE || approvalDate;

    dedup.set(key, {
      _colCount: r.length,
      sourceId: String(sourceId),
      opType: OP_TYPE_MAP_MP[rawOp] || rawOp || 'Otro',
      opTypeRaw: String(rawOp || ''),
      paymentType: normalizePaymentTypeMp(rawType, paymentBrand),
      paymentBrand: paymentBrand || normalizePaymentTypeMp(rawType, paymentBrand),
      grossAmount: toNum(rec['VALOR DE LA COMPRA'] ?? rec.TRANSACTION_AMOUNT),
      feeAmount: toNum(rec['COMISIONES + IVA'] ?? rec.FEE_AMOUNT),
      taxesAmount: toNum(rec['IMPUESTOS COBRADOS POR RETENCIONES DE IIBB'] ?? rec.TAXES_AMOUNT),
      netAmount,
      originDateIso: String(originDate).trim().slice(0, 10),
      approvalDateIso: String(approvalDate).trim().slice(0, 10),
      releaseDateIso: String(releaseDate).trim().slice(0, 10),
      channel: rec['CANAL DE VENTA'] || rec.BUSINESS_UNIT || '',
      platform: rec['PLATAFORMA DE COBRO'] || rec.SUB_UNIT || '',
      issuer: rec['NOMBRE DEL EMISOR'] || '',
      payer: rec['PAGADOR'] || '',
    });
  }

  return [...dedup.values()].map(({ _colCount, ...clean }) => clean);
}

export class MercadoPagoService {
  /**
   * @param {object} [deps]
   * @param {BaseRepository} [deps.mpConfigRepo]
   * @param {BaseRepository} [deps.mpMovRepo]
   * @param {BaseRepository} [deps.mpPagoRepo]
   * @param {BaseRepository} [deps.mpLogRepo]
   * @param {Function} [deps.fetchImpl] Cliente HTTP inyectable (tests sin red)
   * @param {Function} [deps.sleepImpl] Espera inyectable entre reintentos
   */
  constructor(deps = {}) {
    this.mpConfigRepo = deps.mpConfigRepo || mpConfigRepo;
    this.mpMovRepo = deps.mpMovRepo || mpMovRepo;
    this.mpPagoRepo = deps.mpPagoRepo || mpPagoRepo;
    this.mpLogRepo = deps.mpLogRepo || mpLogRepo;
    this.mpVentaRepo = deps.mpVentaRepo || mpVentaRepo;
    this.mpVentaLineaRepo = deps.mpVentaLineaRepo || mpVentaLineaRepo;
    this.mpMeliOrdenRepo = deps.mpMeliOrdenRepo || mpMeliOrdenRepo;
    this.mpWooPedidoRepo = deps.mpWooPedidoRepo || mpWooPedidoRepo;
    this.mpCobroRepo = deps.mpCobroRepo || mpCobroRepo;
    this.mpAsientoRepo = deps.mpAsientoRepo || mpAsientoRepo;
    this.mpCobroLineaRepo = deps.mpCobroLineaRepo || mpCobroLineaRepo;
    this.mpPlanCuentaRepo = deps.mpPlanCuentaRepo || mpPlanCuentaRepo;
    this.mpImpuestoConfigRepo = deps.mpImpuestoConfigRepo || mpImpuestoConfigRepo;
    this.mpResumenRepo = deps.mpResumenRepo || mpResumenRepo;
    this.mpExtractoRepo = deps.mpExtractoRepo || mpExtractoRepo;
    this.mpAsientoLineaRepo = deps.mpAsientoLineaRepo || mpAsientoLineaRepo;
    this.mpCobroRetencionRepo = deps.mpCobroRetencionRepo || mpCobroRetencionRepo;
    this.mpCompraRepo = deps.mpCompraRepo || mpCompraRepo;
    this.mpCuentaRepo = deps.mpCuentaRepo || mpCuentaRepo;
    this.mpContactoRepo = deps.mpContactoRepo || mpContactoRepo;
    this.fetchImpl = deps.fetchImpl || ((url, opts = {}) => fetch(url, {
      ...opts,
      signal: opts?.signal || AbortSignal.timeout(MP_FETCH_TIMEOUT_MS),
    }));
    this.sleepImpl = deps.sleepImpl || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  }

  _configRow(cuentaId = null) {
    if (cuentaId) {
      const row = this.mpConfigRepo.findById(Number(cuentaId));
      if (!row) throw new Error('Cuenta de Mercado Pago no encontrada.');
      return row;
    }
    return this.mpConfigRepo.query().orderBy('es_default', 'DESC').orderBy('id', 'ASC').get();
  }

  _resolverCuentaId(body = {}) {
    const pedida = Number(body.cuenta_id || body.tienda_id || body.id || 0) || 0;
    if (pedida) {
      this._configRow(pedida);
      return pedida;
    }
    const def = this.mpConfigRepo.query().orderBy('es_default', 'DESC').orderBy('id', 'ASC').get();
    return def?.id || 0;
  }

  _meliAutoCobroActivo() {
    try {
      return mpMeliConfigRepo.query().all()
        .some(c => Number(c.activo ?? 1) !== 0 && Number(c.auto_crear_cobros || 0) === 1);
    } catch {
      return false;
    }
  }

  _maskConfigRow(row) {
    return {
      ...row,
      access_token: row.access_token ? maskSecret(decryptSecret(row.access_token || '')) : '',
      has_access_token: Boolean(row.access_token),
      firma_secreta: row.firma_secreta_enc ? maskSecret(decryptSecret(row.firma_secreta_enc || '')) : '',
      has_firma_secreta: Boolean(row.firma_secreta_enc),
      advertencia_doble_cobro: Boolean(Number(row.auto_crear_cobros || 0) === 1 && Number(row.activo ?? 1) !== 0 && this._meliAutoCobroActivo()),
    };
  }

  listMpCuentas() {
    return this.mpConfigRepo.query()
      .orderBy('es_default', 'DESC')
      .orderBy('id', 'ASC')
      .all()
      .map(row => this._maskConfigRow(row));
  }

  deleteMpCuenta(id, user = null) {
    const existing = this.mpConfigRepo.findById(Number(id));
    if (!existing) throw new Error('Cuenta de Mercado Pago no encontrada.');
    const eraDefault = Number(existing.es_default);
    this.mpConfigRepo.delete(existing.id, user);
    if (eraDefault) {
      const next = this.mpConfigRepo.query().orderBy('id', 'ASC').get();
      if (next) this.mpConfigRepo.update(next.id, { es_default: 1 }, user);
    }
    return { deleted: true, id: existing.id };
  }

  getMpConfig({ unmask = false, cuenta_id = null } = {}) {
    const row = this._configRow(cuenta_id);
    if (!row) {
      return {
        id: null,
        nombre_cuenta: 'Cuenta Principal',
        es_default: 1,
        access_token: '',
        has_access_token: false,
        cuenta_tesoreria_id: null,
        metodo_pago_id: null,
        auto_crear_cobros: 0,
        advertencia_doble_cobro: false,
        fecha_corte_historico: '',
        ultimo_sync_at: '',
        ultimo_sync_pagos_at: '',
        activo: 0,
      };
    }
    if (unmask) return { ...row, access_token: decryptSecret(row.access_token || '') };
    return this._maskConfigRow(row);
  }

  saveMpConfig(body = {}, user = null) {
    const targetId = Number(body.cuenta_id || body.tienda_id || body.id || 0) || null;
    const crearCuenta = Boolean(body.crear_cuenta || body.crear_tienda);
    let cur;
    if (crearCuenta) cur = {};
    else if (targetId) cur = this._configRow(targetId);
    else cur = this._configRow() || {};
    const nombrePorDefecto = crearCuenta
      ? `Cuenta ${this.mpConfigRepo.query().count() + 1}`
      : 'Cuenta Principal';
    let cuentaTesoreriaNueva = body.cuenta_tesoreria_id !== undefined
      ? (body.cuenta_tesoreria_id ? Number(body.cuenta_tesoreria_id) : null)
      : (cur.cuenta_tesoreria_id ?? null);
    if (!cuentaTesoreriaNueva && body.cuenta_tesoreria_id === undefined) {
      const nombreBilletera = body.nombre_cuenta !== undefined
        ? (String(body.nombre_cuenta || '').trim() || nombrePorDefecto)
        : (cur.nombre_cuenta || nombrePorDefecto);
      const billeteraExistente = this.mpCuentaRepo.query()
        .where('tipo', TIPOS_CUENTA_TESORERIA.BILLETERA).where('nombre', nombreBilletera).get();
      cuentaTesoreriaNueva = billeteraExistente?.id
        || createCuentaTesoreria({ nombre: nombreBilletera, tipo: TIPOS_CUENTA_TESORERIA.BILLETERA });
    }
    if (cuentaTesoreriaNueva) {
      const ctaTes = this.mpCuentaRepo.findById(cuentaTesoreriaNueva);
      if (!ctaTes) throw new Error('La cuenta de tesorería indicada no existe en esta empresa.');
      if (Number(ctaTes.activo) === 0) throw new Error('La cuenta de tesorería indicada está inactiva.');
      if (ctaTes.tipo !== TIPOS_CUENTA_TESORERIA.BILLETERA) throw new Error('La cuenta de tesorería vinculada a Mercado Pago debe ser de tipo billetera.');
    }
    const patch = {
      nombre_cuenta: body.nombre_cuenta !== undefined
        ? (String(body.nombre_cuenta || '').trim() || nombrePorDefecto)
        : (cur.nombre_cuenta || nombrePorDefecto),
      es_default: body.es_default !== undefined ? (body.es_default ? 1 : 0) : (cur.id ? (cur.es_default ?? 1) : 1),
      cuenta_tesoreria_id: cuentaTesoreriaNueva,
      metodo_pago_id: body.metodo_pago_id !== undefined
        ? (body.metodo_pago_id ? Number(body.metodo_pago_id) : null)
        : (cur.metodo_pago_id ?? null),
      auto_crear_cobros: body.auto_crear_cobros !== undefined
        ? (body.auto_crear_cobros ? 1 : 0)
        : (cur.auto_crear_cobros ?? 0),
      url_notificacion: body.url_notificacion !== undefined
        ? String(body.url_notificacion || '').trim()
        : (cur.url_notificacion || ''),
      fecha_corte_historico: body.fecha_corte_historico !== undefined
        ? String(body.fecha_corte_historico || '').trim().slice(0, 10)
        : (cur.fecha_corte_historico || ''),
      activo: body.activo !== undefined ? (body.activo ? 1 : 0) : (cur.activo ?? 0),
    };
    if (body.access_token !== undefined && !isMaskedValue(body.access_token)) {
      patch.access_token = cifrarAccessTokenMp(body.access_token);
    } else if (cur.id && cur.access_token) {
      patch.access_token = cifrarAccessTokenMp(cur.access_token);
    }
    if (body.firma_secreta !== undefined && !isMaskedValue(body.firma_secreta)) {
      patch.firma_secreta_enc = encryptSecret(String(body.firma_secreta || ''));
    } else if (cur.id && cur.firma_secreta_enc) {
      patch.firma_secreta_enc = cur.firma_secreta_enc;
    }
    let savedId = cur.id || null;
    if (cur.id) {
      this.mpConfigRepo.validate(patch, { partial: true });
      this.mpConfigRepo.update(cur.id, patch, user);
    } else {
      this.mpConfigRepo.validate(patch);
      savedId = this.mpConfigRepo.create(patch, user);
    }
    if (Number(patch.es_default) === 1 && savedId) {
      for (const otra of this.mpConfigRepo.query().all()) {
        if (otra.id !== savedId && Number(otra.es_default)) {
          this.mpConfigRepo.update(otra.id, { es_default: 0 }, user);
        }
      }
    }
    return this.getMpConfig({ cuenta_id: savedId });
  }

  logMpSync({ direccion = 'inbound', entidad = '', referencia = '', estado = 'ok', mensaje = '', payload = null, cuenta_id = 0 } = {}) {
    try {
      this.mpLogRepo.create({
        cuenta_id: Number(cuenta_id || 0),
        direccion,
        entidad: String(entidad || ''),
        referencia: String(referencia || ''),
        estado,
        mensaje: String(mensaje || '').slice(0, 500),
        payload_json: payload ? JSON.stringify(payload) : '{}',
      });
    } catch (err) {
      log.warn('No se pudo guardar mp_sync_logs', { error: err.message });
    }
  }

  cuentasConFirma() {
    return this.mpConfigRepo.query().where('activo', 1).all()
      .map((row) => ({
        id: row.id,
        empresa_id: row.empresa_id || 1,
        secreto: row.firma_secreta_enc ? decryptSecret(String(row.firma_secreta_enc)) : '',
      }))
      .filter((c) => c.secreto);
  }

  async procesarNotificacionPago(paymentId, cuentaId) {
    const token = this._resolverToken(null, cuentaId || null);
    const cfg = this._configRow(cuentaId || null);
    const pagoCrudo = await this._fetchJson(`/v1/payments/${encodeURIComponent(String(paymentId))}`, { token });
    if (!pagoCrudo?.id) {
      const err = new Error('El pago notificado no existe en Mercado Pago.');
      err.status = 404;
      throw err;
    }
    const fila = {
      ...normalizarPagoMp(pagoCrudo, { es_historico: this._esHistorico(normalizarFecha(pagoCrudo?.date_created || ''), cuentaId || null), cuentaUsuarioId: cfg?.usuario_mp_id || null }),
      cuenta_id: cuentaId || cfg?.id || 0,
    };
    const previo = fila.payment_id && !cuentaId
      ? this.mpPagoRepo.query().where('payment_id', fila.payment_id).get()
      : this.mpPagoRepo.query().where('cuenta_id', cuentaId || 0).where('payment_id', fila.payment_id).get();
    const resultado = this._persistirPagos([fila], { user: null });
    const pagoRow = this.mpPagoRepo.query().where('payment_id', fila.payment_id).get();
    if (previo?.cobro_id && esEstadoMpEnRevision(fila.estado) && String(previo.estado || '') !== String(fila.estado || '')) {
      this.logMpSync({
        cuenta_id: cuentaId || cfg?.id || 0,
        entidad: 'cobros',
        referencia: fila.payment_id,
        estado: 'warning',
        mensaje: `El pago MP ${fila.payment_id} pasó a ${fila.estado} y ya tiene un cobro creado: revisá el cobro.`,
      });
      try {
        domainBus.emit('mp.pago_en_revision', {
          empresa_id: getActiveEmpresaId() || 1,
          payment_id: fila.payment_id,
          estado: fila.estado,
          cobro_id: previo.cobro_id || null,
          venta_id: previo.venta_id || null,
          monto_reembolsado: montoReembolsadoDesdePagoMp(fila),
        });
      } catch { /* el aviso nunca rompe la recepción */ }
    }
    if (cfg?.auto_crear_cobros && pagoRow && !pagoRow.cobro_id && fila.estado === ESTADOS_PAGO_MP.APROBADO) {
      try {
        const exactas = this._sugerenciasInternal(pagoRow)
          .filter((s) => s.motivo === 'referencia_exacta' || s.motivo === 'orden_meli' || s.motivo === 'orden_woo' || s.motivo === 'pago_mp_woo');
        if (exactas.length === 1) this.crearCobroDesdePago(pagoRow.id, { venta_id: exactas[0].venta_id }, null);
      } catch (err) {
        this.logMpSync({
          cuenta_id: cuentaId || cfg?.id || 0,
          entidad: 'cobros',
          referencia: fila.payment_id,
          estado: 'warning',
          mensaje: `No se pudo crear el cobro automático: ${err.message}`,
        });
      }
    }
    this._tocarConfig({ ultimo_sync_pagos_at: nowIso() }, null, cuentaId || null);
    return { payment_id: fila.payment_id, estado: fila.estado, ...resultado };
  }

  _resolverToken(tokenBulto, cuentaId = null) {
    const token = String(tokenBulto || '').trim();
    if (token && !isMaskedValue(token)) return token;
    const cfg = this._configRow(cuentaId);
    if (!cfg?.access_token) {
      throw new Error('Configurá el token de acceso de Mercado Pago antes de sincronizar.');
    }
    return decryptSecret(String(cfg.access_token || ''));
  }

  _esHistorico(fecha, cuentaId = null) {
    const cfg = this._configRow(cuentaId);
    const corte = String(cfg?.fecha_corte_historico || '').trim().slice(0, 10);
    if (!corte || !fecha) return 0;
    return String(fecha).slice(0, 10) < corte ? 1 : 0;
  }

  async _fetchJson(path, { token, method = 'GET', body = null, query = null } = {}) {
    const url = new URL(`${MP_API_BASE}${path}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
      }
    }
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    };
    if (body) headers['Content-Type'] = 'application/json';
    const res = await this.fetchImpl(url.toString(), {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detalle = data?.message || data?.error || '';
      throw new Error(detalle ? `Mercado Pago respondió un error (HTTP ${res.status}): ${detalle}` : `Mercado Pago respondió ${res.status} en ${path}`);
    }
    return data;
  }

  async testMpConnection(body = {}) {
    const token = this._resolverToken(body?.access_token, body?.cuenta_id || body?.tienda_id || null);
    const data = await this._fetchJson('/users/me', { token });
    return {
      ok: true,
      usuario_id: data?.id ?? null,
      nickname: data?.nickname || '',
      site_id: data?.site_id || '',
    };
  }

  _resolverRango(body = {}) {
    const ahora = new Date();
    const fin = body.fecha_fin ? new Date(body.fecha_fin) : new Date(ahora.getTime() - 5 * 60 * 1000);
    if (Number.isNaN(fin.getTime())) throw new Error('Fecha de fin inválida para descargar el extracto.');
    let inicio;
    if (body.fecha_inicio) {
      inicio = new Date(body.fecha_inicio);
      if (Number.isNaN(inicio.getTime())) throw new Error('Fecha de inicio inválida para descargar el extracto.');
    } else {
      const dias = Math.max(1, Number(body.dias || 30));
      inicio = new Date(fin.getTime() - dias * 86400000);
      inicio.setUTCHours(0, 0, 0, 0);
    }
    if (inicio >= fin) throw new Error('El rango de fechas del extracto es inválido.');
    return { inicio, fin };
  }

  async _descargarSettlementCsv(token, inicio, fin) {
    // Mercado Pago rechaza rangos de extracto mayores a 30 días: se parte
    // en ventanas y se unen los CSV (encabezado solo en la primera parte).
    const MAX_DIAS_SETTLEMENT = 30;
    const partes = [];
    let cursor = new Date(inicio);
    if (fin.getTime() - cursor.getTime() <= (MAX_DIAS_SETTLEMENT + 1) * 86400000) {
      return this._descargarSettlementCsvRango(token, cursor, fin);
    }
    while (cursor < fin) {
      let hasta = new Date(Math.min(fin.getTime(), cursor.getTime() + MAX_DIAS_SETTLEMENT * 86400000));
      if (fin.getTime() - hasta.getTime() < 86400000) hasta = new Date(fin);
      partes.push(await this._descargarSettlementCsvRango(token, cursor, hasta));
      cursor = hasta;
    }
    if (partes.length <= 1) return partes[0] || { csvText: '', fileName: '' };
    const lineas = [];
    partes.forEach((parte, idx) => {
      const lineasParte = String(parte.csvText || '').replace(/^\uFEFF/, '').split(/\r?\n/);
      const desde = idx === 0 ? 0 : 1;
      for (let i = desde; i < lineasParte.length; i++) {
        if (lineasParte[i] !== '' || i < lineasParte.length - 1) lineas.push(lineasParte[i]);
      }
    });
    return { csvText: lineas.join('\n'), fileName: partes[partes.length - 1].fileName };
  }

  async _descargarSettlementCsvRango(token, inicio, fin) {
    const marcaSolicitud = Date.now();
    const resSolicitud = await this.fetchImpl(`${MP_API_BASE}/v1/account/settlement_report`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        begin_date: inicio.toISOString(),
        end_date: fin.toISOString(),
      }),
    });
    if (![200, 201, 202].includes(resSolicitud.status)) {
      const texto = await resSolicitud.text().catch(() => '');
      throw new Error(`Error al solicitar el extracto (${resSolicitud.status}): ${texto.slice(0, 300)}`);
    }

    let nombreArchivo = null;
    for (let intento = 1; intento <= SETTLEMENT_INTENTOS && !nombreArchivo; intento++) {
      const archivos = await this._fetchJson('/v1/account/settlement_report/list', { token });
      const lista = Array.isArray(archivos) ? archivos : [];
      const ordenados = [...lista].sort((a, b) => String(b?.date_created || '').localeCompare(String(a?.date_created || '')));
      for (const arch of ordenados) {
        const fname = String(arch?.file_name || '');
        const fTs = Date.parse(String(arch?.date_created || ''));
        if (fname.endsWith('.csv') && !Number.isNaN(fTs) && fTs >= marcaSolicitud - 10000) {
          nombreArchivo = fname;
          break;
        }
      }
      if (!nombreArchivo && intento < SETTLEMENT_INTENTOS) {
        await this.sleepImpl(SETTLEMENT_INTERVALO_MS);
      }
    }
    if (!nombreArchivo) throw new Error('Mercado Pago demoró demasiado en generar el extracto. Probá de nuevo en unos minutos.');

    const resCsv = await this.fetchImpl(`${MP_API_BASE}/v1/account/settlement_report/${encodeURIComponent(nombreArchivo)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resCsv.ok) throw new Error(`No se pudo descargar el extracto generado (HTTP ${resCsv.status}).`);
    const csvText = await resCsv.text();
    return { csvText, fileName: nombreArchivo };
  }

  async _buscarPagos(token, inicio, fin) {
    const resultados = [];
    const limit = 50;
    const desdeBusqueda = new Date(inicio.getTime() - 5 * 86400000);
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
      const data = await this._fetchJson('/v1/payments/search', {
        token,
        query: {
          sort: 'date_created',
          criteria: 'desc',
          range: 'date_created',
          begin_date: fmtZ(desdeBusqueda),
          end_date: fmtZ(fin),
          limit,
          offset: pagina * limit,
        },
      });
      const lote = Array.isArray(data?.results) ? data.results : [];
      resultados.push(...lote);
      const total = Number(data?.paging?.total || 0);
      if (!lote.length || (total && resultados.length >= total)) break;
    }
    return resultados;
  }

  async obtenerMapaDescripciones(token, inicio, fin) {
    const mapa = {};
    const pagos = await this._buscarPagos(token, inicio, fin);
    for (const p of pagos) {
      const pid = String(p?.id ?? '');
      if (!pid) continue;
      mapa[pid] = {
        descripcion: descripcionDesdePago(p),
        ref: String(p?.external_reference || ''),
      };
    }
    return mapa;
  }

  _persistir(repo, filas, claveNatural, { dryRun = false, user = null } = {}) {
    if (dryRun) {
      const errores = [];
      filas.forEach((fila, idx) => {
        try { repo.validate(fila, { partial: true }); }
        catch (err) { errores.push({ fila: idx + 1, motivo: err.message }); }
      });
      return {
        dryRun: true,
        total: filas.length,
        creados: 0,
        actualizados: 0,
        errores,
      };
    }
    return repo.transaction(() => {
      let creados = 0;
      let actualizados = 0;
      filas.forEach((fila, idx) => {
        try { repo.validate(fila); }
        catch (err) {
          const e = new Error(`Fila ${idx + 1}: ${err.message}`);
          e.status = 400;
          throw e;
        }
        const clave = claveNatural(fila);
        // Filas previas a multi-cuenta quedaron con cuenta_id=0: se adoptan
        // en la cuenta destino en vez de duplicar contra la unicidad vieja.
        const existente = repo.first(clave)
          || (clave.cuenta_id ? repo.first({ ...clave, cuenta_id: 0 }) : null);
        if (existente?.sync_estado && existente.sync_estado !== fila.sync_estado) {
          MP_SYNC_SM.assertTransition(existente.sync_estado, fila.sync_estado, { allowSame: true });
        }
        if (existente && clave.cuenta_id && Number(existente.cuenta_id || 0) !== Number(clave.cuenta_id)) {
          repo.update(existente.id, fila, user);
        } else {
          repo.upsert(clave, fila, user);
        }
        if (existente) actualizados++; else creados++;
      });
      return { dryRun: false, total: filas.length, creados, actualizados, errores: [] };
    });
  }

  _persistirMovimientos(filas, opts = {}) {
    return this._persistir(this.mpMovRepo, filas, fila => ({
      cuenta_id: Number(fila.cuenta_id || 0),
      source_id: fila.source_id,
      transaction_type: fila.transaction_type,
      fecha: fila.fecha,
      monto_neto: fila.monto_neto,
    }), opts);
  }

  _persistirPagos(filas, opts = {}) {
    return this._persistir(this.mpPagoRepo, filas, fila => ({
      cuenta_id: Number(fila.cuenta_id || 0),
      payment_id: fila.payment_id,
    }), opts);
  }

  _tocarConfig(patch, user = null, cuentaId = null) {
    const cfg = this._configRow(cuentaId);
    if (cfg?.id) this.mpConfigRepo.update(cfg.id, patch, user);
  }

  async sincronizarTodo(body = {}, user = null) {
    const resumen = {};
    try { resumen.extracto = await this.importarExtracto(body, user); }
    catch (err) { resumen.extracto = { error: err.message }; }
    try { resumen.pagos = await this.importarPagos(body, user); }
    catch (err) { resumen.pagos = { error: err.message }; }
    const errores = Object.entries(resumen).filter(([, v]) => v && v.error).map(([k]) => k);
    this.logMpSync({
      direccion: 'inbound',
      entidad: 'sync-todo',
      estado: errores.length ? 'error' : 'ok',
      mensaje: errores.length
        ? `Sincronización completa con errores en: ${errores.join(', ')}`
        : 'Sincronización completa (extracto y pagos)',
      cuenta_id: Number(body?.cuenta_id || 0),
    });
    return resumen;
  }

  async importarExtracto(body = {}, user = null) {
    const { inicio, fin } = this._resolverRango(body);
    const cuentaId = this._resolverCuentaId(body);
    const token = this._resolverToken(body.access_token, cuentaId || null);
    const [descarga, mapa] = await Promise.all([
      this._descargarSettlementCsv(token, inicio, fin),
      this.obtenerMapaDescripciones(token, inicio, fin),
    ]);
    const filas = procesarMovimientosCsv(descarga.csvText, mapa)
      .map(fila => ({ ...fila, cuenta_id: cuentaId, es_historico: this._esHistorico(fila.fecha, cuentaId || null) }));
    const resultado = this._persistirMovimientos(filas, { dryRun: Boolean(body.dryRun), user });
    if (!resultado.dryRun) {
      this._tocarConfig({ ultimo_sync_at: nowIso() }, user, cuentaId || null);
      this.logMpSync({
        cuenta_id: cuentaId,
        entidad: 'extracto',
        referencia: descarga.fileName,
        mensaje: `Extracto importado: ${resultado.total} movimientos (${resultado.creados} nuevos, ${resultado.actualizados} actualizados)`,
        payload: { rango: { desde: fmtZ(inicio), hasta: fmtZ(fin) } },
      });
    }
    return {
      ...resultado,
      resumen: calcularResumenMp(filas),
      archivo: descarga.fileName,
      rango: { desde: fmtZ(inicio), hasta: fmtZ(fin) },
    };
  }

  importarExtractoCsv(body = {}, user = null) {
    const csvText = String(body.csvText || '');
    if (!csvText.trim()) throw new Error('Falta el contenido CSV del extracto de Mercado Pago.');
    const mapa = {};
    for (const [k, v] of Object.entries(body.mapa_descripciones || body.mapaDescripciones || {})) {
      mapa[String(k)] = { descripcion: String(v?.descripcion || ''), ref: String(v?.ref || '') };
    }
    const cuentaId = this._resolverCuentaId(body);
    const filas = procesarMovimientosCsv(csvText, mapa)
      .map(fila => ({ ...fila, cuenta_id: cuentaId, es_historico: this._esHistorico(fila.fecha, cuentaId || null) }));
    const resultado = this._persistirMovimientos(filas, { dryRun: Boolean(body.dryRun), user });
    if (!resultado.dryRun) {
      this.logMpSync({
        cuenta_id: cuentaId,
        entidad: 'extracto',
        referencia: 'csv_manual',
        mensaje: `Extracto CSV importado: ${resultado.total} movimientos (${resultado.creados} nuevos, ${resultado.actualizados} actualizados)`,
      });
    }
    return { ...resultado, resumen: calcularResumenMp(filas) };
  }

  async importarPagos(body = {}, user = null) {
    const { inicio, fin } = this._resolverRango(body);
    const cuentaId = this._resolverCuentaId(body);
    const token = this._resolverToken(body.access_token, cuentaId || null);
    let cuentaUsuarioId = null;
    try {
      const me = await this._fetchJson('/users/me', { token });
      cuentaUsuarioId = me?.id ? String(me.id) : null;
      if (cuentaUsuarioId) this._tocarConfig({ usuario_mp_id: cuentaUsuarioId }, user, cuentaId || null);
    } catch { cuentaUsuarioId = null; }
    const pagosCrudos = await this._buscarPagos(token, inicio, fin);
    const filas = pagosCrudos
      .map(p => ({
        ...normalizarPagoMp(p, { es_historico: this._esHistorico(normalizarFecha(p?.date_created || ''), cuentaId || null), cuentaUsuarioId }),
        cuenta_id: cuentaId,
      }))
      .filter(fila => fila.payment_id);
    const previosConCobro = new Map();
    if (!body.dryRun) {
      for (const fila of filas) {
        const previo = this.mpPagoRepo.query()
          .select('id', 'estado', 'cobro_id', 'venta_id')
          .where('cuenta_id', cuentaId)
          .where('payment_id', fila.payment_id)
          .get();
        if (previo?.cobro_id) previosConCobro.set(fila.payment_id, previo);
      }
    }
    const resultado = this._persistirPagos(filas, { dryRun: Boolean(body.dryRun), user });
    if (!resultado.dryRun) {
      this._tocarConfig({ ultimo_sync_pagos_at: nowIso() }, user, cuentaId || null);
      this.logMpSync({
        cuenta_id: cuentaId,
        entidad: 'pagos',
        referencia: 'api',
        mensaje: `Pagos importados: ${resultado.total} (${resultado.creados} nuevos, ${resultado.actualizados} actualizados)`,
        payload: { rango: { desde: fmtZ(inicio), hasta: fmtZ(fin) } },
      });
      for (const fila of filas) {
        const previo = previosConCobro.get(fila.payment_id);
        if (!previo || !esEstadoMpEnRevision(fila.estado) || String(previo.estado || '') === String(fila.estado || '')) continue;
        this.logMpSync({
          cuenta_id: cuentaId,
          entidad: 'cobros',
          referencia: fila.payment_id,
          estado: 'warning',
          mensaje: `El pago MP ${fila.payment_id} pasó a ${fila.estado} y ya tiene un cobro creado: revisá el cobro.`,
        });
        try {
          domainBus.emit('mp.pago_en_revision', {
            empresa_id: getActiveEmpresaId() || 1,
            payment_id: fila.payment_id,
            estado: fila.estado,
            cobro_id: previo.cobro_id || null,
            venta_id: previo.venta_id || null,
            monto_reembolsado: montoReembolsadoDesdePagoMp(fila),
          });
        } catch { /* el aviso nunca rompe la sincronización */ }
      }
    }
    if (!resultado.dryRun) {
      const cfgAuto = this._configRow(cuentaId || null);
      if (cfgAuto?.auto_crear_cobros) {
        for (const fila of filas.filter(f => f.estado === ESTADOS_PAGO_MP.APROBADO)) {
          try {
            const pagoRow = this.mpPagoRepo.query()
              .where('cuenta_id', cuentaId)
              .where('payment_id', fila.payment_id)
              .get();
            if (!pagoRow || pagoRow.cobro_id) continue;
            const exactas = this._sugerenciasInternal(pagoRow)
              .filter(s => s.motivo === 'referencia_exacta' || s.motivo === 'orden_meli' || s.motivo === 'orden_woo' || s.motivo === 'pago_mp_woo');
            if (exactas.length !== 1) continue;
            this.crearCobroDesdePago(pagoRow.id, { venta_id: exactas[0].venta_id }, user);
          } catch (err) {
            this.logMpSync({
              cuenta_id: cuentaId,
              entidad: 'cobros',
              referencia: fila.payment_id,
              estado: 'warning',
              mensaje: `No se pudo crear el cobro automático: ${err.message}`,
            });
          }
        }
      }
    }
    return {
      ...resultado,
      resumen: calcularResumenPagos(filas),
      rango: { desde: fmtZ(inicio), hasta: fmtZ(fin) },
    };
  }

  importarPagosCsv(body = {}, user = null) {
    const csvText = String(body.csvText || '');
    if (!csvText.trim()) throw new Error('Falta el contenido CSV de pagos de Mercado Pago.');
    const cuentaId = this._resolverCuentaId(body);
    const filas = parsePagosCsv(csvText)
      .filter(fila => fila.payment_id)
      .map(fila => ({ ...fila, cuenta_id: cuentaId, es_historico: this._esHistorico(fila.fecha_creacion, cuentaId || null) }));
    const resultado = this._persistirPagos(filas, { dryRun: Boolean(body.dryRun), user });
    if (!resultado.dryRun) {
      this.logMpSync({
        cuenta_id: cuentaId,
        entidad: 'pagos',
        referencia: 'csv_manual',
        mensaje: `Pagos CSV importados: ${resultado.total} (${resultado.creados} nuevos, ${resultado.actualizados} actualizados)`,
      });
    }
    return { ...resultado, resumen: calcularResumenPagos(filas) };
  }

  /**
   * Importa el extracto mensual de la cuenta Mercado Pago (`YYYYMM.csv`)
   * como movimientos del extracto de la cuenta de tesorería vinculada en
   * `mp_config`, para conciliarlos en Contabilidad. Valida totales del
   * encabezado, cadena de saldos parciales y continuidad con el mes
   * anterior ya importado; deduplica por clave natural.
   */
  importarExtractoMensualCsv(body = {}, user = null) {
    const csvText = String(body.csvText || '');
    if (!csvText.trim()) throw new Error('Falta el contenido CSV del extracto mensual de Mercado Pago.');
    const cuentaId = this._resolverCuentaId(body);
    const cfg = this._configRow(cuentaId || null);
    const cuentaTesoreriaId = Number(body.cuenta_tesoreria_id || cfg?.cuenta_tesoreria_id || 0);
    if (!cuentaTesoreriaId) {
      throw new Error('Vinculá una cuenta de tesorería en la configuración de Mercado Pago antes de importar el extracto mensual.');
    }
    const parsed = parseExtractoMensualMpCsv(csvText, {
      nombreArchivo: body.nombre_archivo || body.nombreArchivo || body.file_name || '',
    });
    if (body.dryRun) {
      return {
        dryRun: true,
        total: parsed.movimientos.length,
        imported: 0,
        duplicados: 0,
        resumen: parsed.summary,
        cuenta_tesoreria_id: cuentaTesoreriaId,
      };
    }
    const resultado = importarExtractoMovimientos({
      cuenta_id: cuentaTesoreriaId,
      movimientos: parsed.movimientos,
      periodo: parsed.summary.periodo,
      saldo_inicial: parsed.summary.initialBalance,
    });
    this.mpResumenRepo.upsert(
      { cuenta_id: cuentaId, periodo: parsed.summary.periodo },
      {
        cuenta_id: cuentaId,
        cuenta_tesoreria_id: cuentaTesoreriaId,
        periodo: parsed.summary.periodo,
        saldo_inicial: parsed.summary.initialBalance,
        creditos: parsed.summary.credits,
        debitos: parsed.summary.debits,
        flujo_neto: parsed.summary.netFlow,
        saldo_final: parsed.summary.finalBalance,
        cantidad_movimientos: parsed.summary.txCount,
      },
      user,
    );
    this.logMpSync({
      cuenta_id: cuentaId,
      entidad: 'extracto_mensual',
      referencia: parsed.summary.periodo,
      mensaje: `Extracto mensual importado: ${resultado.imported} movimientos nuevos (${resultado.duplicados} duplicados), saldo final ${parsed.summary.finalBalance}`,
      payload: { resumen: parsed.summary },
    });
    return { ...resultado, resumen: parsed.summary, cuenta_tesoreria_id: cuentaTesoreriaId };
  }

  _ventaDesdePedidoWoo(pedido) {
    if (!pedido) return null;
    if (pedido.venta_id) {
      const venta = this.mpVentaRepo.findById(pedido.venta_id);
      if (venta) return venta;
    }
    if (pedido.woo_id) {
      const venta = this.mpVentaRepo.query('v').where('v.woo_id', Number(pedido.woo_id)).get();
      if (venta) return venta;
    }
    if (pedido.woo_id) {
      const venta = this.mpVentaRepo.query('v')
        .where('v.external_source', 'woocommerce')
        .where('v.external_id', String(pedido.woo_id))
        .get();
      if (venta) return venta;
    }
    return null;
  }

  _pedidosWooPorMpPaymentId(paymentId) {
    const pid = String(paymentId || '').trim();
    if (!pid) return [];
    const byId = new Map();
    const addRows = (rows = []) => {
      for (const row of rows || []) {
        if (row?.id && !byId.has(Number(row.id))) byId.set(Number(row.id), row);
      }
    };

    addRows(this.mpWooPedidoRepo.query('wp').where('wp.mp_payment_id', pid).all());
    addRows(this.mpWooPedidoRepo.query('wp').where('wp.mp_payment_ids_json', 'LIKE', `%"${pid}"%`).all());

    // Fallback para pedidos importados antes de indexar las columnas: el
    // plugin guarda el ID en `_Mercado_Pago_Payment_IDs` y en las keys
    // `Mercado Pago - <id> - ...`.
    for (const term of ['_Mercado_Pago_Payment_IDs', 'Mercado Pago -']) {
      const rows = this.mpWooPedidoRepo.query('wp').where('wp.meta_data_json', 'LIKE', `%${term}%`).all();
      addRows(rows.filter(row => pedidoIncluyeMpPago(row, pid)));
    }
    return [...byId.values()];
  }

  _preferenciaMpDesdePago(pago) {
    try {
      const raw = JSON.parse(pago?.raw_json || '{}');
      return String(raw?.preference_id || raw?.preferenceId || raw?.additional_info?.preference_id || '').trim();
    } catch {
      return '';
    }
  }

  _pedidosWooPorMpPreferencia(preferenceId) {
    const prefId = String(preferenceId || '').trim();
    if (!prefId) return [];
    const byId = new Map();
    const addRows = (rows = []) => {
      for (const row of rows || []) {
        if (row?.id && !byId.has(Number(row.id))) byId.set(Number(row.id), row);
      }
    };

    addRows(this.mpWooPedidoRepo.query('wp').where('wp.mp_preference_ids_json', 'LIKE', `%"${prefId}"%`).all());
    const rows = this.mpWooPedidoRepo.query('wp').where('wp.meta_data_json', 'LIKE', '%_Mercado_Pago_Preference_IDs%').all();
    addRows(rows.filter(row => pedidoIncluyeMpPreferencia(row, prefId)));
    return [...byId.values()];
  }

  _sugerenciasInternal(pago) {
    const out = [];
    const seen = new Set();
    const add = (venta, motivo, extra = {}) => {
      if (!venta?.id || seen.has(Number(venta.id))) return;
      seen.add(Number(venta.id));
      let pendiente = null;
      try { pendiente = round2(Number(venta.total || 0) - getFacturaImputado('ventas', venta.id)); }
      catch { pendiente = null; }
      out.push({
        venta_id: venta.id,
        numero: venta.numero || '',
        fecha: venta.fecha || '',
        total: Number(venta.total || 0),
        estado: venta.estado || '',
        contacto_id: venta.contacto_id || null,
        pendiente,
        motivo,
        ...extra,
      });
    };

    // meli_order_id es bigint: una external_reference no numérica (nº de venta
    // "FX 0001-…") no puede compararse ahí; se busca aparte por v.numero abajo.
    const refs = [pago.order_id, pago.external_reference].filter((r) => r && /^\d+$/.test(String(r).trim()));
    for (const ref of refs) {
      const ordenes = this.mpMeliOrdenRepo.query('mo').where('mo.meli_order_id', String(ref)).all();
      for (const orden of ordenes) {
        if (!orden.venta_id) continue;
        const venta = this.mpVentaRepo.findById(orden.venta_id);
        add(venta, 'orden_meli', { meli_order_id: orden.meli_order_id, meli_cobro_id: orden.cobro_id || null });
      }
    }

    if (pago.external_reference) {
      const venta = this.mpVentaRepo.query('v').where('v.numero', String(pago.external_reference)).get();
      add(venta, 'referencia_exacta');
    }

    // El plugin de WooCommerce guarda el pago de Mercado Pago en las meta
    // keys de la orden: es la coincidencia más fuerte (payment_id exacto).
    for (const pedido of this._pedidosWooPorMpPaymentId(pago.payment_id)) {
      const venta = this._ventaDesdePedidoWoo(pedido);
      add(venta, 'pago_mp_woo', {
        woo_order_id: pedido.woo_id,
        woo_cobro_id: pedido.cobro_id || null,
        mp_payment_id: String(pago.payment_id),
      });
    }

    const preferenceId = this._preferenciaMpDesdePago(pago);
    if (preferenceId) {
      for (const pedido of this._pedidosWooPorMpPreferencia(preferenceId)) {
        const venta = this._ventaDesdePedidoWoo(pedido);
        add(venta, 'pago_mp_woo', {
          woo_order_id: pedido.woo_id,
          woo_cobro_id: pedido.cobro_id || null,
          mp_preference_id: preferenceId,
        });
      }
    }

    for (const ref of refs) {
      if (!/^\d+$/.test(String(ref).trim())) continue;
      const pedidosWoo = this.mpWooPedidoRepo.query('wp').where('wp.woo_id', Number(ref)).all();
      for (const pedido of pedidosWoo) {
        const venta = this._ventaDesdePedidoWoo(pedido);
        add(venta, 'orden_woo', { woo_order_id: pedido.woo_id, woo_cobro_id: pedido.cobro_id || null });
      }
    }

    const bruto = Number(pago.bruto || 0);
    const fechaBase = String(pago.fecha_creacion || '').slice(0, 10);
    if (bruto > 0 && /^\d{4}-\d{2}-\d{2}$/.test(fechaBase)) {
      const desde = new Date(`${fechaBase}T00:00:00Z`);
      desde.setUTCDate(desde.getUTCDate() - 5);
      const hasta = new Date(`${fechaBase}T00:00:00Z`);
      hasta.setUTCDate(hasta.getUTCDate() + 5);
      const candidatas = this.mpVentaRepo.query('v')
        .select('v.*')
        .whereBetween('v.total', [round2(bruto - 0.01), round2(bruto + 0.01)])
        .where('v.fecha', '>=', desde.toISOString().slice(0, 10))
        .where('v.fecha', '<=', hasta.toISOString().slice(0, 10))
        .whereIn('v.estado', [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA])
        .limit(5)
        .all();
      for (const venta of candidatas) add(venta, 'monto_fecha');
    }
    return out;
  }

  sugerirVentaParaPago(mpPagoId) {
    const pago = this.mpPagoRepo.findById(Number(mpPagoId));
    if (!pago) throw new Error('Pago de Mercado Pago no encontrado.');
    return {
      pago: {
        id: pago.id,
        payment_id: pago.payment_id,
        external_reference: pago.external_reference || '',
        order_id: pago.order_id || '',
        estado: pago.estado || '',
        estado_detalle: pago.estado_detalle || '',
        monto_reembolsado: Number(pago.monto_reembolsado || 0),
        bruto: Number(pago.bruto || 0),
        neto_recibido: Number(pago.neto_recibido || 0),
        venta_id: pago.venta_id || null,
        cobro_id: pago.cobro_id || null,
      },
      sugerencias: this._sugerenciasInternal(pago),
    };
  }

  vincularPagoAVenta(mpPagoId, ventaId, user = null) {
    const pago = this.mpPagoRepo.findById(Number(mpPagoId));
    if (!pago) throw new Error('Pago de Mercado Pago no encontrado.');
    if (pago.sentido === SENTIDOS_MP.EGRESO) throw new Error('Es un egreso/gasto de la cuenta, no un cobro: no se vincula a una venta.');
    const venta = this.mpVentaRepo.findById(Number(ventaId));
    if (!venta) throw new Error('Venta no encontrada.');
    if (pago.cobro_id) {
      const cobro = this.mpCobroRepo.findById(pago.cobro_id);
      if (cobro && Number(cobro.venta_id || 0) !== Number(ventaId)) {
        throw new Error('El pago ya tiene un cobro vinculado a otra venta.');
      }
    }
    this.mpPagoRepo.update(pago.id, { venta_id: Number(ventaId) }, user);
    return this.mpPagoRepo.findById(pago.id);
  }

  _asegurarCuentaContable(codigo, nombre, tipo) {
    let cta = this.mpPlanCuentaRepo.query().where('codigo', codigo).get();
    if (!cta) {
      const id = this.mpPlanCuentaRepo.create({
        codigo,
        nombre,
        tipo,
        naturaleza: NATURALEZAS_CUENTA.DEUDORA,
        imputable: 1,
      });
      cta = this.mpPlanCuentaRepo.findById(id);
    }
    return cta;
  }

  _asegurarCuentaTransitoriaComisiones() {
    return this._asegurarCuentaContable('1.1.09', 'Comisiones MP a Rendir', TIPOS_PLAN_CUENTA.ACTIVO);
  }

  _asegurarSubcuentaTransitoriaMp(cfg) {
    const padre = this._asegurarCuentaTransitoriaComisiones();
    if (!padre) return null;
    const nombre = String(cfg?.nombre_cuenta || '').trim() || (cfg?.id ? `Cuenta MP #${cfg.id}` : 'Cuenta MP');
    const existente = this.mpPlanCuentaRepo.query().where('padre_id', padre.id).where('nombre', nombre).get();
    if (existente && Number(existente.activo) !== 0) {
      // Cuenta puente transitoria: memo (§29), fuera del balance general.
      if (Number(existente.es_memo) !== 1) this.mpPlanCuentaRepo.update(existente.id, { es_memo: 1 });
      if (Number(padre.imputable) !== 0) this.mpPlanCuentaRepo.update(padre.id, { imputable: 0 });
      return existente;
    }
    const hijos = this.mpPlanCuentaRepo.query().where('padre_id', padre.id).all();
    let maxN = 0;
    for (const h of hijos) {
      const m = /\.(\d+)$/.exec(String(h.codigo || ''));
      if (m) maxN = Math.max(maxN, Number(m[1]));
    }
    const id = this.mpPlanCuentaRepo.create({
      codigo: `${padre.codigo}.${String(maxN + 1).padStart(2, '0')}`,
      nombre,
      tipo: padre.tipo,
      naturaleza: padre.naturaleza,
      imputable: 1,
      es_memo: 1,
      padre_id: padre.id,
    });
    const subcuenta = this.mpPlanCuentaRepo.findById(id);
    const saldoPadre = this._saldoPlanCuenta(padre.codigo);
    const totalCuentasMp = this.mpConfigRepo.query().where('activo', 1).count();
    if (subcuenta && saldoPadre > 0.05 && totalCuentasMp === 1) {
      // La padre queda totalizadora: su saldo historico pasa a la subcuenta
      // moviendo las lineas directas, sin asiento nuevo contra la padre.
      defaultAsientoService.lineas.query().where('plan_cuenta_id', padre.id).update({ plan_cuenta_id: subcuenta.id });
    }
    if (Number(padre.imputable) !== 0) this.mpPlanCuentaRepo.update(padre.id, { imputable: 0 });
    return subcuenta;
  }

  _saldoTransitoriaTotal() {
    const padre = this.mpPlanCuentaRepo.query().select('id, codigo').where('codigo', '1.1.09').limit(1).get();
    if (!padre) return 0;
    const hijos = this.mpPlanCuentaRepo.query().select('codigo').where('padre_id', padre.id).all();
    const suma = [padre.codigo, ...hijos.map(h => h.codigo)].reduce((acc, cod) => acc + this._saldoPlanCuenta(cod), 0);
    return Number(suma.toFixed(2));
  }

  /**
   * Anota un cobro ya existente (p. ej. el directo de WooCommerce) con la
   * referencia del pago de Mercado Pago, sin tocar montos ni crear otro
   * cobro. Idempotente: no duplica textos si ya están presentes.
   */
  /**
   * Asiento de ajuste de cargos cuando el pago de MP se vincula a un cobro
   * ya existente por el bruto (automático de Woo/MeLi): debita transitoria
   * 1.1.09 (comisiones+cuotas+envío), servicios digitales 5.2.11 y
   * retenciones sufridas, con contrapartida en la cuenta del cobro. No
   * altera el total imputado a la venta. Idempotente: flag en mp_pagos +
   * concepto de asiento por payment_id; los cobros creados desde el propio
   * pago MP ya traen los cargos en su asiento y se saltean.
   */
  _asentarCargosPagoYaCobrado(pago, cobro, user = null) {
    const cobroRow = cobro?.id ? cobro : (cobro ? this.mpCobroRepo.findById(Number(cobro)) : null);
    if (!pago?.id || !cobroRow) return { asentado: false };
    const paymentId = String(pago.payment_id || '').trim();
    const conceptoAsiento = `Cargos Mercado Pago ${paymentId}`;
    try {
      if (Number(pago.cargos_asentados) === 1) return { ya: true };
      if (String(cobroRow.concepto || '').startsWith('Cobro Mercado Pago')) {
        this.mpPagoRepo.update(pago.id, { cargos_asentados: 1, cargos_error: '' }, user);
        return { ya: true };
      }
      const asientoPrevio = this.mpAsientoRepo.query().where('concepto', conceptoAsiento).get();
      if (asientoPrevio) {
        this.mpPagoRepo.update(pago.id, { cargos_asentados: 1, cargos_error: '' }, user);
        return { ya: true };
      }

      let raw = {};
      try { raw = JSON.parse(pago.raw_json || '{}'); } catch { raw = {}; }
      const cargos = clasificarCargosMp(raw);
      const transitoriaMonto = round2(Number(pago.comision_mp || 0) + Number(pago.costo_cuotas || 0) + Number(pago.costo_envio || 0));
      const digitalMonto = round2(cargos.digital_monto);
      const retenciones = (cargos.retenciones || []).map((r) => {
        let imp = null;
        if (r.jurisdiccion_codigo) {
          const candidatas = this.mpImpuestoConfigRepo.query()
            .where('jurisdiccion_codigo', r.jurisdiccion_codigo)
            .where('tipo', TIPOS_IMPUESTO.PERCEPCION)
            .where('activo', 1)
            .orderBy('id', 'ASC')
            .all();
          const esSufrida = (c) => ['compras', 'ambos'].includes(String(c.aplica_a || 'ambos'));
          imp = candidatas.find((c) => r.codigo_regimen && c.codigo_regimen === r.codigo_regimen && esSufrida(c))
            || candidatas.find((c) => r.codigo_regimen && c.codigo_regimen === r.codigo_regimen)
            || candidatas.find(esSufrida)
            || candidatas[0]
            || null;
        }
        return { ...r, impuesto_id: imp?.id || null, plan_cuenta_id: imp?.cuenta_contable_id || null };
      });
      const retencionesMonto = round2(retenciones.reduce((a, r) => a + Number(r.monto || 0), 0));
      const totalCargos = round2(transitoriaMonto + digitalMonto + retencionesMonto);
      if (!(totalCargos > 0)) {
        this.mpPagoRepo.update(pago.id, { cargos_asentados: 1, cargos_error: '' }, user);
        return { asentado: false, sin_cargos: true };
      }

      const montoReembolsado = Math.max(montoReembolsadoDesdePagoMp(pago), montoReembolsadoDesdePagoMp(raw));
      const brutoRetenido = round2(Math.max(0, Number(pago.bruto || 0) - montoReembolsado));
      const sumaComponentes = round2(Number(pago.neto_recibido || 0) + retencionesMonto + digitalMonto + transitoriaMonto);
      if (Math.abs(sumaComponentes - brutoRetenido) > 0.05) {
        throw new Error(`Los cargos del pago no cierran contra el bruto retenido (bruto retenido ${brutoRetenido}, componentes ${sumaComponentes}): puede haber cargos diferidos que todavía no se debitaron.`);
      }

      const cfg = this._configRow(pago.cuenta_id || null);
      const lineas = [];
      if (transitoriaMonto > 0) {
        const ctaTransitoria = this._asegurarSubcuentaTransitoriaMp(cfg);
        lineas.push({
          plan_cuenta_id: ctaTransitoria?.id || null,
          cuenta_contable: ctaTransitoria ? `${ctaTransitoria.codigo} ${ctaTransitoria.nombre}` : '1.1.09 Comisiones MP a Rendir',
          debe: transitoriaMonto, haber: 0,
        });
      }
      if (digitalMonto > 0) {
        const ctaDigital = this._asegurarCuentaContable('5.2.11', 'Servicios digitales', TIPOS_PLAN_CUENTA.EGRESO);
        lineas.push({
          plan_cuenta_id: ctaDigital?.id || null,
          cuenta_contable: ctaDigital ? `${ctaDigital.codigo} ${ctaDigital.nombre}` : '5.2.11 Servicios digitales',
          debe: digitalMonto, haber: 0,
        });
      }
      for (const ret of retenciones) {
        const monto = round2(ret.monto);
        if (!(monto > 0)) continue;
        const planRet = ret.plan_cuenta_id ? this.mpPlanCuentaRepo.findById(Number(ret.plan_cuenta_id)) : null;
        lineas.push({
          plan_cuenta_id: planRet?.id || null,
          cuenta_contable: planRet ? `${planRet.codigo} ${planRet.nombre}` : ret.nombre,
          debe: monto, haber: 0,
        });
      }

      const cuentaCobro = cobroRow.cuenta_id ? this.mpCuentaRepo.findById(Number(cobroRow.cuenta_id)) : null;
      const planCobro = cuentaCobro?.cuenta_contable_id ? this.mpPlanCuentaRepo.findById(Number(cuentaCobro.cuenta_contable_id)) : null;
      lineas.push({
        plan_cuenta_id: planCobro?.id || null,
        cuenta_contable: planCobro ? `${planCobro.codigo} ${planCobro.nombre}` : (cuentaCobro?.nombre || 'Banco'),
        debe: 0, haber: totalCargos,
      });

      const fechaAsiento = String(pago.fecha_liberacion || pago.fecha_creacion || '').slice(0, 10) || undefined;
      const asientoId = defaultAsientoService.createAsiento({
        fecha: fechaAsiento,
        tipo_origen: 'mp_cargos',
        concepto: conceptoAsiento,
        lineas,
      });
      this.mpPagoRepo.update(pago.id, { cargos_asentados: 1, cargos_error: '' }, user);
      this.logMpSync({
        cuenta_id: pago.cuenta_id || 0,
        direccion: 'inbound',
        entidad: 'cobros',
        referencia: paymentId,
        estado: 'ok',
        mensaje: `Asiento de cargos MP ${paymentId} sobre cobro previo #${cobroRow.id}: ${totalCargos} (transitoria/retenciones/servicios digitales).`,
        payload: { asiento_id: asientoId, total_cargos: totalCargos },
      });
      return { asentado: true, asiento_id: asientoId };
    } catch (err) {
      const mensaje = String(err?.message || err).slice(0, 500);
      try { this.mpPagoRepo.update(pago.id, { cargos_error: mensaje }, user); } catch { /* noop */ }
      this.logMpSync({
        cuenta_id: pago.cuenta_id || 0,
        direccion: 'inbound',
        entidad: 'cobros',
        referencia: paymentId,
        estado: 'warning',
        mensaje: `No se pudo asentar los cargos del pago MP ${paymentId} sobre el cobro previo: ${mensaje}`,
      });
      return { asentado: false, error: mensaje };
    }
  }

  _anotarCobroPagoMp(cobroId, pago, user = null) {
    const cobro = cobroId ? this.mpCobroRepo.findById(Number(cobroId)) : null;
    if (!cobro || !pago) return;

    const paymentId = String(pago.payment_id || '').trim();
    const obsActual = String(cobro.observaciones || '');
    const extras = [];
    if (paymentId && !obsActual.includes(paymentId)) extras.push(`Pago MP ${paymentId}`);
    if (pago.external_reference && !obsActual.includes(String(pago.external_reference))) {
      extras.push(`Ref externa ${pago.external_reference}`);
    }
    if (pago.order_id && !obsActual.includes(String(pago.order_id))) {
      extras.push(`Orden MP ${pago.order_id}`);
    }
    if (extras.length) {
      this.mpCobroRepo.update(cobro.id, {
        observaciones: [obsActual, ...extras].filter(Boolean).join(' · '),
      }, user);
    }

    if (paymentId && this.mpCobroLineaRepo) {
      const lineas = this.mpCobroLineaRepo.findWhere({ cobro_id: Number(cobro.id) }) || [];
      const yaReferenciada = lineas.some(l => String(l.referencia || '').includes(paymentId));
      if (!yaReferenciada && lineas.length) {
        const target = lineas.find(l => !String(l.referencia || '').trim()) || lineas[0];
        const refActual = String(target.referencia || '').trim();
        this.mpCobroLineaRepo.update(target.id, {
          referencia: refActual ? `${refActual} · MP ${paymentId}` : paymentId,
        }, user);
      }
    }
  }

  _vincularWooOrdenCobro(pago, cobroId, ventaId, user = null) {
    const pedidosById = new Map();
    const addPedidos = (rows = []) => {
      for (const row of rows || []) {
        if (row?.id && !pedidosById.has(Number(row.id))) pedidosById.set(Number(row.id), row);
      }
    };

    addPedidos(this._pedidosWooPorMpPaymentId(pago.payment_id));
    addPedidos(this._pedidosWooPorMpPreferencia(this._preferenciaMpDesdePago(pago)));

    const refs = [pago.order_id, pago.external_reference].filter(Boolean);
    for (const ref of refs) {
      if (!/^\d+$/.test(String(ref).trim())) continue;
      addPedidos(this.mpWooPedidoRepo.query().where('woo_id', Number(ref)).all());
    }

    for (const pedido of pedidosById.values()) {
      if (pedido.venta_id && ventaId && Number(pedido.venta_id) !== Number(ventaId)) continue;
      if (pedido.cobro_id && Number(pedido.cobro_id) !== Number(cobroId)) continue;
      this.mpWooPedidoRepo.update(pedido.id, {
        cobro_id: Number(cobroId),
        ...(ventaId && !pedido.venta_id ? { venta_id: Number(ventaId) } : {}),
      }, user);
    }
  }

  _vincularMeliOrdenCobro(pago, cobroId, ventaId, user = null) {
    const refs = [pago.order_id, pago.external_reference].filter((r) => r && /^\d+$/.test(String(r).trim()));
    for (const ref of refs) {
      const ordenes = this.mpMeliOrdenRepo.query().where('meli_order_id', String(ref)).all();
      for (const orden of ordenes) {
        if (orden.venta_id && ventaId && Number(orden.venta_id) !== Number(ventaId)) continue;
        if (orden.cobro_id && Number(orden.cobro_id) !== Number(cobroId)) continue;
        this.mpMeliOrdenRepo.update(orden.id, {
          cobro_id: Number(cobroId),
          ...(ventaId && !orden.venta_id ? { venta_id: Number(ventaId) } : {}),
        }, user);
      }
    }
  }

  _planGastoSegunDescripcion(descripcion = '') {
    const d = String(descripcion || '').toLowerCase();
    if (/facebk|facebook|meta|google|tiktok|publicidad|ads/.test(d)) return '5.2.10';
    if (/dux|twilio|sendgrid|microsoft|software|suscrip/.test(d)) return '5.2.03';
    if (/telecentro|edesur|metrogas|luz|gas|internet|telefon/.test(d)) return '5.2.01';
    if (/arca|afip|impuesto/.test(d)) return '5.2.05';
    return '5.2.07';
  }

  /**
   * Registra el gasto de un egreso de Mercado Pago (ej. publicidad) como un
   * Pago nativo desde la billetera MP: Debe gasto (según rubro) / Haber caja
   * MP. El pago queda visible para conciliar contra el extracto mensual.
   */
  crearGastoDesdeOperacionMp(mpPagoId, { proveedor_id = null, proveedor_nombre = '', proveedor_cuit = '', plan_cuenta_codigo = '', concepto = '' } = {}, user = null) {
    let pago = this.mpPagoRepo.findById(Number(mpPagoId));
    if (!pago) throw new Error('Operación de Mercado Pago no encontrada.');
    if (pago.sentido !== SENTIDOS_MP.EGRESO) {
      throw new Error('Solo los egresos/gastos pueden registrarse como gasto desde una operación.');
    }
    if (![ESTADOS_PAGO_MP.APROBADO, ESTADOS_PAGO_MP.AUTORIZADO].includes(String(pago.estado || ''))) {
      throw new Error(`Solo se puede registrar el gasto desde una operación aprobada o autorizada (estado actual: ${pago.estado || 'sin estado'}).`);
    }
    if (pago.pago_gasto_id) throw new Error(`La operación ya tiene un pago de gasto registrado (#${pago.pago_gasto_id}).`);
    // Autorizado pero aún sin capturar: el neto todavía es 0 y el monto del
    // gasto es el bruto, que es lo que se debita al capturarse el pago.
    const monto = round2(Math.abs(Number(pago.neto_recibido || 0)) || Math.abs(Number(pago.bruto || 0)));
    if (!(monto > 0)) throw new Error('La operación no tiene monto para registrar como gasto.');

    const cfg = this._configRow(pago.cuenta_id || null);
    if (!cfg?.cuenta_tesoreria_id) {
      throw new Error('Vinculá una cuenta de tesorería en la configuración de Mercado Pago antes de crear gastos.');
    }

    const desc = String(pago.descripcion || '');
    const nombreSugerido = /facebk|facebook|meta/i.test(desc) ? 'Meta'
      : /google/i.test(desc) ? 'Google'
        : /tiktok/i.test(desc) ? 'TikTok'
          : '';
    const proveedor = this._resolverProveedorServicio(
      { contacto_id: proveedor_id, proveedor_nombre: proveedor_nombre || nombreSugerido, proveedor_cuit },
      nombreSugerido,
    );

    const codigoPlan = String(plan_cuenta_codigo || this._planGastoSegunDescripcion(desc));
    const plan = codigoPlan === '5.2.10'
      ? this._asegurarCuentaContable('5.2.10', 'Publicidad y Marketing', TIPOS_PLAN_CUENTA.EGRESO)
      : this.mpPlanCuentaRepo.query().select('id, codigo, nombre').where('codigo', codigoPlan).limit(1).get();

    const pagoGastoId = createPago({
      fecha: String(pago.fecha_creacion || '').slice(0, 10) || undefined,
      cuenta_id: Number(cfg.cuenta_tesoreria_id),
      metodo_pago_id: cfg.metodo_pago_id ? Number(cfg.metodo_pago_id) : undefined,
      metodo: 'MercadoPago',
      contacto_id: proveedor.id,
      proveedor_id: proveedor.id,
      categoria_gasto: plan?.nombre || 'Otros Gastos Operativos',
      plan_cuenta_id: plan?.id || null,
      concepto: concepto || `Gasto MP ${pago.payment_id}`,
      observaciones: `Operación MP ${pago.payment_id}${desc ? ` · ${desc}` : ''}`,
      lineas: [{
        cuenta_id: Number(cfg.cuenta_tesoreria_id),
        metodo: 'MercadoPago',
        monto,
        referencia: String(pago.payment_id),
      }],
      estado: ESTADOS_PAGO.CONFIRMADO,
    }, user);

    this.mpPagoRepo.update(pago.id, { pago_gasto_id: pagoGastoId }, user);
    this.logMpSync({
      cuenta_id: pago.cuenta_id || 0,
      entidad: 'gastos',
      referencia: String(pago.payment_id),
      mensaje: `Gasto creado desde operación MP: pago #${pagoGastoId} por ${monto}`,
    });
    pago = this.mpPagoRepo.findById(pago.id);
    return { pago_gasto_id: pagoGastoId, pago };
  }

  /**
   * Crea (o vincula si ya existe) el cobro nativo de Tesorería para un pago
   * aprobado de Mercado Pago: neto a la cuenta MP vinculada, percepciones
   * como retenciones sufridas, comisiones/cuotas/envío a la transitoria
   * 1.1.09 (se cancelan contra la factura mensual de MP) y servicios
   * digitales como gasto 5.2.05. Idempotente por `mp_pagos.cobro_id`.
   */
  crearCobroDesdePago(mpPagoId, { venta_id = null, forzar = false } = {}, user = null) {
    let pago = this.mpPagoRepo.findById(Number(mpPagoId));
    if (!pago) throw new Error('Pago de Mercado Pago no encontrado.');
    if (pago.cobro_id) {
      const cobroPrevio = this.mpCobroRepo.findById(pago.cobro_id);
      if (cobroPrevio?.estado === ESTADOS_COBRO.ANULADO) {
        throw new Error('El pago tiene un cobro anulado: anulá el vínculo o generá un nuevo cobro desde Tesorería.');
      }
      if (esEstadoMpEnRevision(pago.estado)) {
        throw new Error('El pago ya tiene un cobro, pero entró en mediación, reembolso o contracargo: revisá el cobro antes de seguir.');
      }
      this._anotarCobroPagoMp(pago.cobro_id, pago, user);
      this._asentarCargosPagoYaCobrado(pago, cobroPrevio, user);
      this._vincularWooOrdenCobro(pago, pago.cobro_id, pago.venta_id || null, user);
      this._vincularMeliOrdenCobro(pago, pago.cobro_id, pago.venta_id || null, user);
      return { cobro_id: pago.cobro_id, creado: false, pago: this.mpPagoRepo.findById(pago.id) };
    }
    if (pago.sentido === SENTIDOS_MP.EGRESO) {
      throw new Error('Es un egreso/gasto de la cuenta (ej. publicidad), no un cobro: no se puede crear un cobro desde esta operación.');
    }
    const estadoPago = String(pago.estado || '');
    if (estadoPago !== ESTADOS_PAGO_MP.APROBADO) {
      const motivo = estadoPago === ESTADOS_PAGO_MP.EN_MEDIACION
        ? 'está en mediación'
        : estadoPago === ESTADOS_PAGO_MP.DEVUELTO
          ? 'fue reembolsado'
          : estadoPago === ESTADOS_PAGO_MP.CONTRA_CARGO
            ? 'tiene un contracargo'
            : 'no está aprobado';
      throw new Error(`Solo se puede cobrar un pago aprobado: este pago ${motivo} (estado actual: ${estadoPago || 'sin estado'}).`);
    }
    const neto = Number(pago.neto_recibido || 0);
    if (!(neto > 0)) throw new Error('El pago no tiene neto recibido para cobrar.');

    let ventaId = Number(venta_id || pago.venta_id || 0) || null;
    if (!ventaId) {
      const exactas = this._sugerenciasInternal(pago)
        .filter(s => s.motivo === 'referencia_exacta' || s.motivo === 'orden_meli' || s.motivo === 'orden_woo' || s.motivo === 'pago_mp_woo');
      if (exactas.length === 1) ventaId = exactas[0].venta_id;
    }
    if (!ventaId) throw new Error('Vinculá una venta antes de crear el cobro: no hay coincidencia exacta automática.');
    const venta = this.mpVentaRepo.findById(ventaId);
    if (!venta) throw new Error('Venta no encontrada.');
    if (venta.estado === ESTADOS_VENTA.ANULADA) throw new Error('La venta está anulada.');

    // Si la venta ya está cobrada por el total (p. ej. cobro automático de
    // WooCommerce/Mercado Libre), se vincula el pago a ese cobro sin duplicar.
    // Se suman todos los cobros confirmados de la venta: con parciales que ya
    // cubren el total tampoco se crea otro cobro.
    const cobrosVenta = this.mpCobroRepo.query('c')
      .where('c.venta_id', ventaId)
      .where('c.estado', ESTADOS_COBRO.CONFIRMADO)
      .orderBy('c.id', 'DESC')
      .all();
    const cobroPrevio = cobrosVenta[0] || null;
    const totalCobradoVenta = round2(cobrosVenta.reduce(
      (s, c) => s + Number(c.total_bruto || c.monto || 0),
      0,
    ));
    if (cobroPrevio && totalCobradoVenta >= Number(venta.total || 0) - 0.05 && !forzar) {
      this.mpPagoRepo.update(pago.id, { venta_id: ventaId, cobro_id: cobroPrevio.id }, user);
      this._anotarCobroPagoMp(cobroPrevio.id, pago, user);
      this._asentarCargosPagoYaCobrado(this.mpPagoRepo.findById(pago.id) || pago, cobroPrevio, user);
      this._vincularWooOrdenCobro(pago, cobroPrevio.id, ventaId, user);
      this._vincularMeliOrdenCobro(pago, cobroPrevio.id, ventaId, user);
      return { cobro_id: cobroPrevio.id, creado: false, pago: this.mpPagoRepo.findById(pago.id) };
    }

    const cfg = this._configRow(pago.cuenta_id || null);
    if (!cfg?.cuenta_tesoreria_id) {
      throw new Error('Vinculá una cuenta de tesorería en la configuración de Mercado Pago antes de crear cobros.');
    }

    let raw = {};
    try { raw = JSON.parse(pago.raw_json || '{}'); } catch { raw = {}; }
    const cargos = clasificarCargosMp(raw);
    const retenciones = cargos.retenciones.map(r => {
      let impuestoId = null;
      if (r.jurisdiccion_codigo) {
        // Primero por jurisdicción + régimen (SIRTAC, sobretasa, percepción
        // común, etc.); si no hay config con ese régimen, por jurisdicción.
        // Las percepciones de MP son sufridas (activo), así que se prefiere la
        // config de compras/ambos sobre una de ventas con la misma jurisdicción.
        const candidatas = this.mpImpuestoConfigRepo.query()
          .where('jurisdiccion_codigo', r.jurisdiccion_codigo)
          .where('tipo', TIPOS_IMPUESTO.PERCEPCION)
          .where('activo', 1)
          .orderBy('id', 'ASC')
          .all();
        const esSufrida = (c) => ['compras', 'ambos'].includes(String(c.aplica_a || 'ambos'));
        const imp = candidatas.find(c => r.codigo_regimen && c.codigo_regimen === r.codigo_regimen && esSufrida(c))
          || candidatas.find(c => r.codigo_regimen && c.codigo_regimen === r.codigo_regimen)
          || candidatas.find(c => esSufrida(c))
          || candidatas[0]
          || null;
        impuestoId = imp?.id || null;
      }
      const { charge_name, ...ret } = r;
      return { ...ret, impuesto_id: impuestoId };
    });
    const totalRetenciones = round2(retenciones.reduce((s, r) => s + Number(r.monto || 0), 0));
    const transitoriaMonto = round2(Number(pago.comision_mp || 0) + Number(pago.costo_cuotas || 0) + Number(pago.costo_envio || 0));
    const digitalMonto = round2(cargos.digital_monto);
    const sumaComponentes = round2(neto + totalRetenciones + digitalMonto + transitoriaMonto);
    const montoReembolsado = Math.max(montoReembolsadoDesdePagoMp(pago), montoReembolsadoDesdePagoMp(raw));
    const brutoRetenido = round2(Math.max(0, Number(pago.bruto || 0) - montoReembolsado));
    if (!forzar && Math.abs(sumaComponentes - brutoRetenido) > 0.05) {
      throw new Error(`Los cargos del pago no cierran contra el bruto retenido (bruto retenido ${brutoRetenido}, componentes ${sumaComponentes}): puede haber cargos diferidos que todavía no se debitaron. Revisá el pago o forzá la creación.`);
    }

    const ctaTransitoria = transitoriaMonto > 0 ? this._asegurarSubcuentaTransitoriaMp(cfg) : null;
    const cargosExtra = [];
    if (transitoriaMonto > 0) {
      cargosExtra.push({
        monto: transitoriaMonto,
        plan_cuenta_id: ctaTransitoria?.id || null,
        cuenta_contable: ctaTransitoria ? `${ctaTransitoria.codigo} ${ctaTransitoria.nombre}` : '1.1.09 Comisiones MP a Rendir',
      });
    }
    if (digitalMonto > 0) {
      const ctaImp = this._asegurarCuentaContable('5.2.11', 'Servicios digitales', TIPOS_PLAN_CUENTA.EGRESO);
      cargosExtra.push({
        monto: digitalMonto,
        plan_cuenta_id: ctaImp?.id || null,
        cuenta_contable: ctaImp ? `${ctaImp.codigo} ${ctaImp.nombre}` : '5.2.11 Servicios digitales',
      });
    }

    const fechaCobro = String(pago.fecha_liberacion || pago.fecha_creacion || '').slice(0, 10);
    const cobroId = createCobro({
      fecha: fechaCobro || undefined,
      cuenta_id: Number(cfg.cuenta_tesoreria_id),
      metodo_pago_id: cfg.metodo_pago_id ? Number(cfg.metodo_pago_id) : undefined,
      metodo: 'MercadoPago',
      contacto_id: venta.contacto_id ? Number(venta.contacto_id) : null,
      venta_id: ventaId,
      concepto: `Cobro Mercado Pago ${pago.payment_id}`,
      observaciones: `Pago MP ${pago.payment_id}${pago.external_reference ? ` · Ref externa ${pago.external_reference}` : ''}`,
      lineas: [{
        cuenta_id: Number(cfg.cuenta_tesoreria_id),
        metodo: 'MercadoPago',
        monto: neto,
        referencia: String(pago.payment_id),
      }],
      retenciones,
      cargos_extra: cargosExtra,
      imputaciones: [{ factura_id: ventaId, monto_imputado: sumaComponentes }],
      estado: ESTADOS_COBRO.CONFIRMADO,
    }, user);

    this.mpPagoRepo.update(pago.id, { venta_id: ventaId, cobro_id: cobroId }, user);
    this._anotarCobroPagoMp(cobroId, pago, user);
    this._vincularWooOrdenCobro(pago, cobroId, ventaId, user);
    this._vincularMeliOrdenCobro(pago, cobroId, ventaId, user);
    this.logMpSync({
      cuenta_id: pago.cuenta_id || 0,
      entidad: 'cobros',
      referencia: String(pago.payment_id),
      mensaje: `Cobro creado desde pago MP: ${cobroId} (neto ${neto}, retenciones ${totalRetenciones}, transitoria ${transitoriaMonto})`,
    });
    pago = this.mpPagoRepo.findById(pago.id);
    return { cobro_id: cobroId, creado: true, pago };
  }

  _saldoContableCuentaAl(cuentaId, fechaHasta) {
    const cta = this.mpCuentaRepo.findById(Number(cuentaId));
    if (!cta) return null;
    let saldo = Number(cta.saldo_inicial || 0);
    const lineas = this.mpAsientoLineaRepo.query('al')
      .select('al.debe AS debe', 'al.haber AS haber')
      .innerJoin('asientos', 'a', 'a.id', 'al.asiento_id')
      .where('al.cuenta_id', Number(cuentaId))
      .where('a.fecha', '<=', String(fechaHasta))
      .where('a.estado', ESTADOS_ASIENTO.CONFIRMADO)
      .all();
    for (const l of lineas) saldo += Number(l.debe || 0) - Number(l.haber || 0);
    return round2(saldo);
  }

  _saldoPlanCuenta(codigo) {
    const plan = this.mpPlanCuentaRepo.query().select('id').where('codigo', String(codigo)).limit(1).get();
    if (!plan?.id) return 0;
    const lineas = this.mpAsientoLineaRepo.findWhere({ plan_cuenta_id: plan.id });
    return round2(lineas.reduce((s, l) => s + Number(l.debe || 0) - Number(l.haber || 0), 0));
  }

  resumenesMensuales({ cuenta_id = null } = {}) {
    const q = this.mpResumenRepo.query('mr');
    if (cuenta_id) q.where('mr.cuenta_id', Number(cuenta_id));
    const filas = q.orderBy('mr.periodo', 'ASC').all();
    return filas.map(r => {
      let saldoContable = null;
      if (r.cuenta_tesoreria_id && /^\d{4}-\d{2}$/.test(String(r.periodo || ''))) {
        const [y, m] = String(r.periodo).split('-').map(Number);
        const hasta = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
        saldoContable = this._saldoContableCuentaAl(r.cuenta_tesoreria_id, hasta);
      }
      return {
        ...r,
        saldo_contable_cierre: saldoContable,
        diferencia: saldoContable === null ? null : round2(Number(r.saldo_final || 0) - saldoContable),
      };
    });
  }

  conciliarLiquidacionesAgrupadas(body = {}, user = null) {
    const cuentaMpId = this._resolverCuentaId(body);
    const cfg = this._configRow(cuentaMpId || null);
    const ctaId = Number(body.cuenta_tesoreria_id || cfg?.cuenta_tesoreria_id || 0);
    if (!ctaId) {
      throw new Error('Vinculá una cuenta de tesorería en la configuración de Mercado Pago antes de conciliar liquidaciones.');
    }
    const periodo = String(body.periodo || '').slice(0, 7);
    const pendientes = this.mpExtractoRepo.query('e')
      .where('e.cuenta_id', ctaId)
      .where('e.estado', ESTADOS_CONCILIACION.PENDIENTE)
      .all()
      .filter(e => /liquidaci/i.test(String(e.descripcion || '')) && (!periodo || String(e.fecha || '').startsWith(periodo)));

    const pagos = this.mpPagoRepo.query('mp')
      .where('mp.cuenta_id', cuentaMpId)
      .where('mp.estado', ESTADOS_PAGO_MP.APROBADO)
      .where('mp.sentido', SENTIDOS_MP.INGRESO)
      .whereNotNull('mp.cobro_id')
      .all();
    const grupos = new Map();
    for (const p of pagos) {
      const fecha = String(p.fecha_liberacion || p.fecha_creacion || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) continue;
      const g = grupos.get(fecha) || { neto: 0, cantidad: 0 };
      g.neto = round2(g.neto + Number(p.neto_recibido || 0));
      g.cantidad += 1;
      grupos.set(fecha, g);
    }

    const conciliados = [];
    const hoy = new Date().toISOString().slice(0, 10);
    this.mpExtractoRepo.transaction(() => {
      for (const ext of pendientes) {
        const grupo = grupos.get(String(ext.fecha || ''));
        if (grupo && Math.abs(grupo.neto - Number(ext.monto || 0)) <= 0.05) {
          this.mpExtractoRepo.update(ext.id, {
            estado: ESTADOS_CONCILIACION.CONCILIADO,
            entidad_tipo: 'mp_liquidacion',
            entidad_id: null,
            fecha_conciliacion: hoy,
          }, user);
          conciliados.push({ extracto_id: ext.id, fecha: ext.fecha, monto: Number(ext.monto || 0), pagos: grupo.cantidad });
        }
      }
    });
    this.logMpSync({
      cuenta_id: cuentaMpId,
      entidad: 'conciliacion_agrupada',
      referencia: periodo || 'todos',
      mensaje: `Liquidaciones agrupadas conciliadas: ${conciliados.length} de ${pendientes.length} líneas`,
    });
    return { conciliados: conciliados.length, detalle: conciliados, pendientes_liquidacion: pendientes.length - conciliados.length };
  }

  _importarDetalleFilas(filas, body, user) {
    const cuentaId = this._resolverCuentaId(body || {});
    const detalles = procesarFilasDetalleTransacciones(filas);
    if (body?.dryRun) {
      return { dryRun: true, total: detalles.length, creados: 0, actualizados: 0 };
    }
    let creados = 0;
    let actualizados = 0;
    this.mpMovRepo.transaction(() => {
      for (const d of detalles) {
        const enrich = {
          tipo_operacion: d.opType,
          tipo_medio: d.paymentType,
          marca_medio: d.paymentBrand,
          emisor: d.issuer,
          pagador: d.payer,
          canal_venta: d.channel,
          plataforma_cobro: d.platform,
        };
        const fechasDetalle = [d.originDateIso, d.approvalDateIso, d.releaseDateIso].filter(Boolean);
        const candidatos = this.mpMovRepo.query()
          .where('cuenta_id', cuentaId)
          .where('source_id', d.sourceId)
          .all();
        const match = candidatos.find(mv =>
          Math.abs(Number(mv.monto_neto || 0) - d.netAmount) <= 0.05
          && [mv.fecha, mv.fecha_liberacion, mv.fecha_liquidacion]
            .some(f => fechasDetalle.some(fd => String(f || '').startsWith(fd))),
        );
        if (match) {
          this.mpMovRepo.update(match.id, {
            ...enrich,
            es_historico: match.es_historico || this._esHistorico(match.fecha, cuentaId || null),
          }, user);
          actualizados++;
        } else {
          const detalleTxt = sanitizarTextoCsv(`${d.opType}${d.payer ? ` — ${d.payer}` : ''}`);
          const sentido = d.netAmount >= 0 ? SENTIDOS_MP.INGRESO : SENTIDOS_MP.EGRESO;
          this.mpMovRepo.create({
            cuenta_id: cuentaId,
            source_id: d.sourceId,
            transaction_type: d.opTypeRaw || d.opType,
            payment_method_type: d.paymentType,
            fecha: d.originDateIso,
            fecha_liquidacion: d.approvalDateIso,
            fecha_liberacion: d.releaseDateIso,
            unidad_negocio: d.channel,
            sub_unidad: d.platform,
            detalle: detalleTxt,
            referencia_externa: d.sourceId,
            categoria: clasificarConceptoMp({ detalle: detalleTxt, unidad: d.channel, medio: d.paymentType, sentido }),
            sentido,
            monto_bruto: round2(d.grossAmount),
            comision: round2(d.feeAmount),
            impuestos: round2(d.taxesAmount),
            monto_neto: round2(d.netAmount),
            es_historico: this._esHistorico(d.originDateIso, cuentaId || null),
            ...enrich,
            sync_estado: ESTADOS_MP_SYNC.SINCRONIZADO,
            raw_json: JSON.stringify(d),
          }, user);
          creados++;
        }
      }
    });
    this.logMpSync({
      cuenta_id: cuentaId,
      entidad: 'detalle_transacciones',
      referencia: String(body?.nombre_archivo || body?.file_name || 'detalle'),
      mensaje: `Detalle de transacciones importado: ${detalles.length} operaciones (${creados} nuevas, ${actualizados} enriquecidas)`,
    });
    return { dryRun: false, total: detalles.length, creados, actualizados };
  }

  importarDetalleCsv(body = {}, user = null) {
    const csvText = String(body.csvText || '');
    if (!csvText.trim()) throw new Error('Falta el contenido CSV del detalle de transacciones.');
    return this._importarDetalleFilas(parseFilasCsv(csvText), body, user);
  }

  importarDetalleXlsx(body = {}, user = null) {
    const base64 = String(body.archivo_base64 || body.base64 || '');
    if (!base64) throw new Error('Falta el archivo XLSX de transacciones (en base64).');
    const filas = readXlsxRowsFromBuffer(Buffer.from(base64, 'base64'));
    return this._importarDetalleFilas(filas, body, user);
  }

  _resolverProveedorServicio(body = {}, nombreDefecto = '') {
    if (body.contacto_id || body.proveedor_id) {
      const contacto = this.mpContactoRepo.findById(Number(body.contacto_id || body.proveedor_id));
      if (!contacto) throw new Error('Proveedor no encontrado.');
      return contacto;
    }
    const cuitDigits = String(body.proveedor_cuit || body.cuit || '').replace(/\D+/g, '');
    const nombre = String(body.proveedor_nombre || body.nombre || nombreDefecto || '').trim();
    if (cuitDigits) {
      const porCuit = this.mpContactoRepo.query().all()
        .find(c => String(c.cuit || '').replace(/\D+/g, '') === cuitDigits);
      if (porCuit) return porCuit;
    }
    if (nombre) {
      const normalizado = normalizarSlug(nombre);
      const porNombre = this.mpContactoRepo.query().all()
        .find(c => normalizarSlug(c.nombre) === normalizado);
      if (porNombre) return porNombre;
    }
    if (!nombre) throw new Error('Indicá el proveedor (contacto existente o nombre/CUIT para crearlo).');
    const id = createContacto({
      nombre,
      ...(body.proveedor_cuit || body.cuit ? { cuit: body.proveedor_cuit || body.cuit } : {}),
      ...(body.condicion_iva ? { condicion_iva: body.condicion_iva } : {}),
    });
    return this.mpContactoRepo.findById(id);
  }

  /**
   * Carga la factura mensual de un servicio (comisiones MP/Meli, envíos,
   * publicidad, software) como Compra confirmada y la cancela contra la
   * transitoria 1.1.09 y/o la cuenta de tesorería de Mercado Pago, según
   * corresponda. El IVA discriminado entra como crédito fiscal de la compra.
   */
  cargarFacturaMensualServicio(body = {}, user = null) {
    const CONCEPTOS = {
      mp_comisiones: { label: 'Comisiones Mercado Pago', proveedorDefecto: 'Mercado Pago', planCodigo: '5.2.04', transitoriaDefault: true },
      meli_comisiones: { label: 'Comisiones Mercado Libre', proveedorDefecto: 'Mercado Libre', planCodigo: '5.2.04', transitoriaDefault: true },
      meli_envios: { label: 'Envíos Mercado Libre', proveedorDefecto: 'Mercado Libre', planCodigo: '5.2.07', transitoriaDefault: true },
      publicidad: { label: 'Publicidad', proveedorDefecto: '', planCodigo: '5.2.07', transitoriaDefault: false },
      software: { label: 'Software y suscripciones', proveedorDefecto: '', planCodigo: '5.2.03', transitoriaDefault: false },
      servicios: { label: 'Servicios', proveedorDefecto: '', planCodigo: '5.2.01', transitoriaDefault: false },
    };
    const conceptoKey = String(body.concepto || 'mp_comisiones');
    const concepto = CONCEPTOS[conceptoKey] || CONCEPTOS.mp_comisiones;

    const alicuotaIva = Number(body.alicuota_iva ?? 21);
    const itemsRaw = Array.isArray(body.items) ? body.items : null;
    const itemsCompra = (itemsRaw?.length
      ? itemsRaw
      : [{
          descripcion: `${concepto.label}${body.periodo ? ` ${body.periodo}` : ''}`,
          cantidad: 1,
          precio_unitario: round2(body.neto),
          alicuota_iva: alicuotaIva,
        }])
      .map(it => ({
        descripcion: String(it.descripcion || it.nombre || concepto.label).trim() || concepto.label,
        cantidad: Math.max(0, Number(it.cantidad ?? 1)),
        precio_unitario: round2(it.precio_unitario ?? it.precio ?? 0),
        alicuota_iva: Number(it.alicuota_iva ?? it.alicuota ?? alicuotaIva),
      }))
      .filter(it => it.cantidad > 0 && it.precio_unitario > 0);
    const neto = round2(itemsCompra.reduce((s, it) => s + round2(it.cantidad * it.precio_unitario), 0));
    if (!(neto > 0)) {
      throw new Error(itemsRaw?.length
        ? 'Indicá al menos un ítem con precio mayor a 0.'
        : 'Indicá el neto de la factura (sin IVA).');
    }
    const ivaMonto = body.iva_monto !== undefined && body.iva_monto !== null && String(body.iva_monto).trim() !== ''
      ? round2(body.iva_monto)
      : round2(itemsCompra.reduce((s, it) => s + round2(it.cantidad * it.precio_unitario * (it.alicuota_iva || 0) / 100), 0));
    const percepciones = (Array.isArray(body.percepciones) ? body.percepciones : [])
      .map(p => {
        const monto = round2(p.monto || 0);
        const nombre = String(p.nombre || 'Percepción').trim();
        let jurisdiccion = String(p.jurisdiccion_codigo || p.jurisdiccion || '').trim();
        let impuestoId = p.impuesto_id ? Number(p.impuesto_id) : null;
        if (impuestoId && !jurisdiccion) {
          jurisdiccion = String(this.mpImpuestoConfigRepo.findById(impuestoId)?.jurisdiccion_codigo || '').trim();
        }
        if (!impuestoId && jurisdiccion) {
          const candidatas = this.mpImpuestoConfigRepo.query()
            .where('jurisdiccion_codigo', jurisdiccion)
            .where('tipo', TIPOS_IMPUESTO.PERCEPCION)
            .orderBy('id', 'ASC')
            .all();
          const porNombre = candidatas.find(c => String(c.nombre || '').trim().toLowerCase() === nombre.toLowerCase());
          const porRegimen = candidatas.find(c => p.codigo_regimen && String(c.codigo_regimen || '') === String(p.codigo_regimen));
          impuestoId = (porNombre || porRegimen || candidatas[0])?.id || null;
        }
        const alicuota = Number(p.alicuota || 0) || (neto > 0 && monto > 0 ? round2((monto / neto) * 100) : 0);
        return {
          impuesto_id: impuestoId,
          nombre,
          tipo: TIPOS_IMPUESTO.PERCEPCION,
          alicuota,
          monto,
          base: neto,
          jurisdiccion_codigo: jurisdiccion,
        };
      })
      .filter(p => p.monto > 0);
    const totalFactura = round2(neto + ivaMonto + percepciones.reduce((s, p) => s + p.monto, 0));

    const cuentaMpId = this._resolverCuentaId(body);
    const cfg = this._configRow(cuentaMpId || null);
    const cuentaTesoreriaId = Number(body.cuenta_tesoreria_id || cfg?.cuenta_tesoreria_id || 0) || null;
    const transitoriaMonto = body.transitoria_monto !== undefined && body.transitoria_monto !== null && String(body.transitoria_monto).trim() !== ''
      ? round2(body.transitoria_monto)
      : (concepto.transitoriaDefault ? neto : 0);
    if (transitoriaMonto < 0 || transitoriaMonto > neto + 0.05) {
      throw new Error('El monto a cancelar desde la transitoria no puede superar el neto de la factura.');
    }
    const subcuentaTransitoria = transitoriaMonto > 0 ? this._asegurarSubcuentaTransitoriaMp(cfg) : null;
    if (transitoriaMonto > 0) {
      const saldoTransitoria = subcuentaTransitoria ? this._saldoPlanCuenta(subcuentaTransitoria.codigo) : this._saldoPlanCuenta('1.1.09');
      if (saldoTransitoria < transitoriaMonto - 0.05) {
        throw new Error(`Saldo insuficiente en la transitoria de comisiones (saldo ${saldoTransitoria}, a cancelar ${transitoriaMonto}).`);
      }
    }
    const restoCaja = round2(totalFactura - transitoriaMonto);
    if (restoCaja > 0.05 && !cuentaTesoreriaId) {
      throw new Error('Indicá la cuenta de tesorería (cuenta Mercado Pago) para cancelar el resto de la factura.');
    }

    const numero = String(body.numero || '').trim();
    if (!numero) throw new Error('Indicá el número de factura (ej. FA-A 0001-00000001).');
    const tipoComprobante = String(body.tipo_comprobante || 'FA-A').trim();
    const proveedor = this._resolverProveedorServicio(body, concepto.proveedorDefecto);

    const duplicada = this.mpCompraRepo.query()
      .where('contacto_id', proveedor.id)
      .where('numero', numero)
      .where('tipo_comprobante', tipoComprobante)
      .get();
    if (duplicada) throw new Error(`La factura ${numero} ya está cargada como compra #${duplicada.id}.`);

    const planGasto = this.mpPlanCuentaRepo.query()
      .select('id, codigo, nombre')
      .where('codigo', String(body.plan_cuenta_codigo || concepto.planCodigo))
      .limit(1)
      .get();

    const compraId = createCompra({
      contacto_id: proveedor.id,
      fecha: body.fecha || undefined,
      numero,
      tipo_comprobante: tipoComprobante,
      caracter: CARACTERES_DOCUMENTO.FISCAL,
      clase_documento: CLASES_DOCUMENTO.FACTURA,
      estado: ESTADOS_COMPRA.CONFIRMADO,
      cae: String(body.cae || '').trim(),
      cae_vto: String(body.cae_vto || body.cae_vencimiento || '').trim(),
      jurisdiccion_codigo: String(body.jurisdiccion_codigo || percepciones[0]?.jurisdiccion_codigo || '').trim(),
      observaciones: body.observaciones || `Factura mensual ${concepto.label}${body.periodo ? ` ${body.periodo}` : ''}`.trim(),
      lineas: itemsCompra.map(it => ({
        descripcion: it.descripcion,
        cantidad: it.cantidad,
        precio_unitario: it.precio_unitario,
        alicuota_iva: it.alicuota_iva,
        ...(planGasto?.id ? { plan_cuenta_id: planGasto.id } : {}),
      })),
      impuestos: percepciones,
    }, user);

    const compraRow = this.mpCompraRepo.findById(compraId);
    const totalReal = round2(compraRow?.total || totalFactura);
    const restoReal = round2(totalReal - transitoriaMonto);

    let asientoId = null;
    if (transitoriaMonto > 0 || restoReal > 0.05) {
      const ctaTransitoria = subcuentaTransitoria;
      const lineas = [{
        plan_cuenta_codigo: '2.1.01',
        contacto_id: proveedor.id,
        cuenta_contable: '2.1.01 Proveedores',
        debe: totalReal,
        haber: 0,
      }];
      if (transitoriaMonto > 0) {
        lineas.push({
          plan_cuenta_id: ctaTransitoria?.id || null,
          plan_cuenta_codigo: ctaTransitoria?.codigo || '1.1.09',
          cuenta_contable: ctaTransitoria ? `${ctaTransitoria.codigo} ${ctaTransitoria.nombre}` : '1.1.09 Comisiones MP a Rendir',
          debe: 0,
          haber: transitoriaMonto,
        });
      }
      let diarioCancelacionId = null;
      if (restoReal > 0.05) {
        const cta = this.mpCuentaRepo.findById(cuentaTesoreriaId);
        const planCta = cta ? resolverPlanContableParaCuenta(cta) : null;
        diarioCancelacionId = cta ? (resolverDiarioParaCuenta(cta)?.id || null) : null;
        lineas.push({
          plan_cuenta_id: planCta?.id || null,
          cuenta_id: cuentaTesoreriaId,
          cuenta_contable: planCta ? `${planCta.codigo} ${planCta.nombre}` : (cta?.nombre || 'Cuenta Mercado Pago'),
          debe: 0,
          haber: restoReal,
        });
      }
      asientoId = defaultAsientoService.createAsiento({
        diario_id: diarioCancelacionId,
        fecha: body.fecha_cancelacion || body.fecha || undefined,
        tipo_origen: 'manual',
        concepto: `Cancelación factura ${concepto.label} ${numero}`,
        lineas,
      });
    }

    this.logMpSync({
      cuenta_id: cuentaMpId,
      entidad: 'facturas_servicio',
      referencia: numero,
      mensaje: `Factura ${concepto.label} cargada: compra #${compraId} por ${totalReal} (transitoria ${transitoriaMonto}, resto caja ${restoReal})`,
    });
    return {
      compra_id: compraId,
      asiento_id: asientoId,
      total: totalReal,
      transitoria_monto: transitoriaMonto,
      resto_caja: restoReal,
      proveedor_id: proveedor.id,
    };
  }

  cargarConstanciasSirtac(body = {}, user = null) {
    const periodo = String(body.periodo || '').slice(0, 7);
    const constancias = Array.isArray(body.constancias) ? body.constancias : [];
    let actualizadas = 0;
    for (const c of constancias) {
      const numero = String(c.numero_certificado || c.numero || '').trim();
      if (!numero) continue;
      const candidatas = this.mpCobroRetencionRepo.query('cr')
        .where('cr.jurisdiccion_codigo', String(c.jurisdiccion_codigo || ''))
        .where('cr.numero_certificado', '')
        .all();
      for (const r of candidatas) {
        if (c.monto !== undefined && Math.abs(Number(r.monto || 0) - Number(c.monto)) > 0.05) continue;
        const cobro = this.mpCobroRepo.findById(r.cobro_id);
        if (periodo && cobro && !String(cobro.fecha || '').startsWith(periodo)) continue;
        this.mpCobroRetencionRepo.update(r.id, { numero_certificado: numero }, user);
        actualizadas++;
      }
    }
    return { actualizadas };
  }

  /**
   * Resumen tipo PyL del canal Mercado Pago para un período: bruto de pagos
   * aprobados menos comisión, financiación, envío e impuestos (percepciones
   * recuperables separadas de servicios digitales), contra el neto recibido.
   */
  resumenPylMp({ desde = '', hasta = '', cuenta_id = null } = {}) {
    const q = this.mpPagoRepo.query('mp').where('mp.estado', ESTADOS_PAGO_MP.APROBADO).where('mp.sentido', SENTIDOS_MP.INGRESO);
    if (cuenta_id) q.where('mp.cuenta_id', Number(cuenta_id));
    if (desde) q.where('mp.fecha_creacion', '>=', String(desde).slice(0, 10));
    if (hasta) q.where('mp.fecha_creacion', '<=', String(hasta).length <= 10 ? `${String(hasta).slice(0, 10)} 23:59:59` : String(hasta));
    const pagos = q.all().filter(p => !/facebk|facebook|meta ads|google ads|tiktok/i.test(String(p.descripcion || '')));

    const resumen = {
      cantidad: pagos.length,
      bruto: 0,
      comision_mp: 0,
      costo_cuotas: 0,
      costo_envio: 0,
      percepciones: 0,
      servicios_digitales: 0,
      impuestos_total: 0,
      neto_recibido: 0,
      monto_reembolsado: 0,
    };
    for (const pago of pagos) {
      let raw = {};
      try { raw = JSON.parse(pago.raw_json || '{}'); } catch { raw = {}; }
      const cargos = clasificarCargosMp(raw);
      const percepciones = cargos.retenciones.length
        ? cargos.percepciones_monto
        : round2(Number(pago.impuestos || 0) - cargos.digital_monto);
      resumen.bruto += Number(pago.bruto || 0);
      resumen.comision_mp += Number(pago.comision_mp || 0);
      resumen.costo_cuotas += Number(pago.costo_cuotas || 0);
      resumen.costo_envio += Number(pago.costo_envio || 0);
      resumen.percepciones += Math.max(0, percepciones);
      resumen.servicios_digitales += cargos.digital_monto;
      resumen.impuestos_total += Number(pago.impuestos || 0);
      resumen.neto_recibido += Number(pago.neto_recibido || 0);
      resumen.monto_reembolsado += Math.max(montoReembolsadoDesdePagoMp(pago), montoReembolsadoDesdePagoMp(raw));
    }
    for (const k of ['bruto', 'comision_mp', 'costo_cuotas', 'costo_envio', 'percepciones', 'servicios_digitales', 'impuestos_total', 'neto_recibido', 'monto_reembolsado']) {
      resumen[k] = round2(resumen[k]);
    }
    resumen.deducciones_mp = round2(resumen.comision_mp + resumen.costo_cuotas + resumen.costo_envio);
    resumen.retencion_pct = resumen.bruto > 0
      ? round2((resumen.deducciones_mp + resumen.impuestos_total) / resumen.bruto * 100)
      : 0;
    return resumen;
  }

  /**
   * Liberaciones futuras (o vencidas sin cobrar) de pagos aprobados:
   * fecha y monto netos ciertos para el flujo de caja proyectado.
   */
  flujoLiberacionesMp({ dias = 30, cuenta_id = null, desde = '' } = {}) {
    const desdeIso = String(desde || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const hastaDate = new Date(`${desdeIso}T00:00:00Z`);
    hastaDate.setUTCDate(hastaDate.getUTCDate() + Math.max(1, Number(dias || 30)));
    const hastaIso = hastaDate.toISOString().slice(0, 10);

    const q = this.mpPagoRepo.query('mp')
      .select('mp.*', 'v.numero AS venta_numero', 'c.numero AS cobro_numero')
      .leftJoin('ventas', 'v', 'v.id', 'mp.venta_id')
      .leftJoin('cobros', 'c', 'c.id', 'mp.cobro_id')
      .where('mp.estado', ESTADOS_PAGO_MP.APROBADO)
      .where('mp.sentido', SENTIDOS_MP.INGRESO)
      .where('mp.fecha_liberacion', '>=', desdeIso)
      .where('mp.fecha_liberacion', '<=', `${hastaIso} 23:59:59`);
    if (cuenta_id) q.where('mp.cuenta_id', Number(cuenta_id));
    const pagos = q.orderBy('mp.fecha_liberacion', 'ASC').all()
      .filter(p => Number(p.neto_recibido || 0) > 0);

    const porFecha = new Map();
    for (const p of pagos) {
      const fecha = String(p.fecha_liberacion || '').slice(0, 10);
      if (!porFecha.has(fecha)) porFecha.set(fecha, { fecha, cantidad: 0, neto_total: 0, pagos: [] });
      const grupo = porFecha.get(fecha);
      grupo.cantidad += 1;
      grupo.neto_total = round2(grupo.neto_total + Number(p.neto_recibido || 0));
      grupo.pagos.push({
        payment_id: p.payment_id,
        neto: Number(p.neto_recibido || 0),
        venta_id: p.venta_id || null,
        venta_numero: p.venta_numero || '',
        cobro_id: p.cobro_id || null,
        cobro_numero: p.cobro_numero || '',
        external_reference: p.external_reference || '',
      });
    }
    const liberaciones = [...porFecha.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
    return {
      desde: desdeIso,
      hasta: hastaIso,
      total: round2(liberaciones.reduce((s, g) => s + g.neto_total, 0)),
      cantidad_pagos: pagos.length,
      liberaciones,
    };
  }

  /**
   * Analítica del canal Mercado Pago (mismo formato que WooCommerce):
   * KPIs de ingresos aprobados, detalle por medio de pago y por rubro del
   * extracto, serie diaria y alertas operativas. Los egresos (gastos) se
   * reportan aparte y nunca suman a la facturación del canal.
   */
  getMpAnalytics({ desde = '', hasta = '', cuenta_id = null, agrupacion = 'dia', dias = null } = {}) {
    const agr = normalizarAgrupacion(agrupacion);

    const qPagos = this.mpPagoRepo.query('mp').where('mp.estado', ESTADOS_PAGO_MP.APROBADO);
    if (cuenta_id) qPagos.where('mp.cuenta_id', Number(cuenta_id));
    const pagosIngresosTodos = qPagos.all().filter(p =>
      p.sentido !== SENTIDOS_MP.EGRESO
      && !/facebk|facebook|meta ads|google ads|tiktok/i.test(String(p.descripcion || '')),
    );

    const desdeBase = String(desde || '').slice(0, 10);
    const hastaBase = String(hasta || '').slice(0, 10);
    const preset = (!desdeBase && !hastaBase) ? rangoUltimosDias(pagosIngresosTodos.map(p => p.fecha_creacion), dias) : null;
    const desdeAplicado = desdeBase || preset?.desde || '';
    const hastaAplicado = hastaBase || preset?.hasta || '';
    const enRango = (fecha) => {
      const f = String(fecha || '').slice(0, 10);
      if (!f) return true;
      if (desdeAplicado && f < desdeAplicado) return false;
      if (hastaAplicado && f > hastaAplicado) return false;
      return true;
    };

    const pagosIngresos = pagosIngresosTodos.filter(p => enRango(p.fecha_creacion));
    const qRiesgos = this.mpPagoRepo.query('mp').whereIn('mp.estado', [
      ESTADOS_PAGO_MP.EN_MEDIACION,
      ESTADOS_PAGO_MP.DEVUELTO,
      ESTADOS_PAGO_MP.CONTRA_CARGO,
    ]);
    if (cuenta_id) qRiesgos.where('mp.cuenta_id', Number(cuenta_id));
    const pagosEnRevision = qRiesgos.all().filter(p =>
      p.sentido !== SENTIDOS_MP.EGRESO
      && !/facebk|facebook|meta ads|google ads|tiktok/i.test(String(p.descripcion || ''))
      && enRango(p.fecha_creacion),
    );
    const qEgresos = this.mpPagoRepo.query('mp').where('mp.sentido', SENTIDOS_MP.EGRESO);
    if (cuenta_id) qEgresos.where('mp.cuenta_id', Number(cuenta_id));
    const pagosEgresos = qEgresos.all().filter(p => enRango(p.fecha_creacion));

    let bruto = 0;
    let deducciones = 0;
    let neto = 0;
    let reembolsos = 0;
    let percepcionesPagos = 0;
    let sinVincular = 0;
    let sinCobro = 0;
    const porMedio = new Map();
    const serie = new Map();
    for (const p of pagosIngresos) {
      const b = Number(p.bruto || 0);
      const n = Number(p.neto_recibido || 0);
      bruto += b;
      deducciones += round2(b - n);
      neto += n;
      if (!p.venta_id) sinVincular++;
      else if (!p.cobro_id) sinCobro++;

      try {
        const raw = JSON.parse(p.raw_json || '{}');
        reembolsos += Math.max(montoReembolsadoDesdePagoMp(p), montoReembolsadoDesdePagoMp(raw));
        const cargos = clasificarCargosMp(raw);
        const perc = cargos.retenciones.length
          ? cargos.percepciones_monto
          : Math.max(0, round2(Number(p.impuestos || 0) - cargos.digital_monto));
        percepcionesPagos = round2(percepcionesPagos + Math.max(0, perc));
      } catch { /* sin detalle de cargos en este pago */ }

      const medio = String(p.medio_pago || 'Sin medio');
      const m = porMedio.get(medio) || { medio, count: 0, bruto: 0, neto: 0 };
      m.count++;
      m.bruto = round2(m.bruto + b);
      m.neto = round2(m.neto + n);
      porMedio.set(medio, m);

      const fecha = String(p.fecha_creacion || '').slice(0, 10);
      if (fecha) {
        const s = serie.get(fecha) || { fecha, count: 0, bruto: 0, neto: 0 };
        s.count++;
        s.bruto = round2(s.bruto + b);
        s.neto = round2(s.neto + n);
        serie.set(fecha, s);
      }
    }

    const qMovs = this.mpMovRepo.query('mm');
    if (cuenta_id) qMovs.where('mm.cuenta_id', Number(cuenta_id));
    const movimientos = qMovs.all().filter(m => enRango(m.fecha));
    const resumenMovs = calcularResumenMp(movimientos);

    const fechasPagos = pagosIngresosTodos.map(p => String(p.fecha_creacion || '').slice(0, 10)).filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f)).sort();
    const hastaEff = hastaAplicado || fechasPagos[fechasPagos.length - 1] || '';
    const desdeEff = desdeAplicado || (hastaEff ? new Date(new Date(`${hastaEff}T00:00:00Z`).getTime() - (preset?.dias ? preset.dias - 1 : 29) * 86400000).toISOString().slice(0, 10) : '');
    let brutoAnterior = 0;
    if (desdeEff && hastaEff) {
      const diasVentana = Math.max(1, Math.round((new Date(`${hastaEff}T00:00:00Z`) - new Date(`${desdeEff}T00:00:00Z`)) / 86400000) + 1);
      const prevHasta = new Date(new Date(`${desdeEff}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
      const prevDesde = new Date(new Date(`${desdeEff}T00:00:00Z`).getTime() - diasVentana * 86400000).toISOString().slice(0, 10);
      for (const p of pagosIngresosTodos) {
        const f = String(p.fecha_creacion || '').slice(0, 10);
        if (f >= prevDesde && f <= prevHasta) brutoAnterior += Number(p.bruto || 0);
      }
    }
    brutoAnterior = round2(brutoAnterior);

    const comprasQ = this.mpCompraRepo.query('c')
      .select('c.*', 'ct.nombre AS proveedor_nombre', 'ct.cuit AS proveedor_cuit')
      .leftJoin('contactos', 'ct', 'ct.id', 'c.contacto_id')
      .where('c.estado', ESTADOS_COMPRA.CONFIRMADO)
      .orderBy('c.fecha', 'ASC')
      .orderBy('c.id', 'ASC');
    const comprasMensuales = comprasQ.all()
      .filter(c => String(c.observaciones || '').startsWith('Factura mensual'))
      .filter(c => enRango(c.fecha))
      .map(c => {
        const concepto = String(c.observaciones || '')
          .replace(/^Factura mensual\s+/i, '')
          .replace(/\s+\d{4}-\d{2}$/, '')
          .trim();
        return {
          compra_id: c.id,
          fecha: c.fecha || '',
          proveedor: c.proveedor_nombre || '',
          proveedor_cuit: c.proveedor_cuit || '',
          numero: c.numero || '',
          tipo_comprobante: c.tipo_comprobante || '',
          concepto,
          neto: round2(c.neto || 0),
          iva: round2(c.iva_monto || 0),
          percepciones: round2(c.otros_impuestos_monto || 0),
          total: round2(c.total || 0),
        };
      });
    const facturacionMensual = {
      cantidad: comprasMensuales.length,
      neto: round2(comprasMensuales.reduce((s, c) => s + c.neto, 0)),
      iva: round2(comprasMensuales.reduce((s, c) => s + c.iva, 0)),
      percepciones: round2(comprasMensuales.reduce((s, c) => s + c.percepciones, 0)),
      total: round2(comprasMensuales.reduce((s, c) => s + c.total, 0)),
      saldo_transitoria: this._saldoTransitoriaTotal(),
      percepciones_en_pagos: round2(percepcionesPagos),
      facturas: comprasMensuales,
    };
    facturacionMensual.diferencia_percepciones = round2(facturacionMensual.percepciones - facturacionMensual.percepciones_en_pagos);

    return {
      comparativo: {
        total_anterior: brutoAnterior,
        variacion_pct: brutoAnterior > 0 ? Number((((round2(bruto) - brutoAnterior) / brutoAnterior) * 100).toFixed(1)) : null,
      },
      kpis: {
        operaciones_ingreso: pagosIngresos.length,
        operaciones_egreso: pagosEgresos.length,
        bruto_total: round2(bruto),
        reembolsos_total: round2(reembolsos),
        deducciones_total: round2(deducciones),
        neto_total: round2(neto),
        ticket_promedio: pagosIngresos.length ? round2(bruto / pagosIngresos.length) : 0,
        gastos_egresos_total: round2(pagosEgresos.reduce((s, p) => s + Math.abs(Number(p.neto_recibido || 0)), 0)),
      },
      por_medio: [...porMedio.values()].sort((a, b) => b.bruto - a.bruto),
      por_rubro: Object.entries(resumenMovs.por_categoria).map(([categoria, datos]) => ({
        categoria,
        cantidad: datos.cantidad,
        ingresos: round2(datos.ingresos),
        egresos: round2(datos.egresos),
      })),
      agrupacion: agr,
      rango: { desde: desdeAplicado, hasta: hastaAplicado, dias: preset?.dias || null },
      serie: agregarSeriePorPeriodo([...serie.values()], agr),
      serie_diaria: [...serie.values()].sort((a, b) => a.fecha.localeCompare(b.fecha)),
      facturacion_mensual: facturacionMensual,
      alertas: {
        sin_vincular_count: sinVincular,
        sin_cobro_count: sinCobro,
        egresos_count: pagosEgresos.length,
        en_mediacion_count: pagosEnRevision.filter(p => p.estado === ESTADOS_PAGO_MP.EN_MEDIACION).length,
        reembolsados_count: pagosEnRevision.filter(p => p.estado === ESTADOS_PAGO_MP.DEVUELTO).length,
        contracargos_count: pagosEnRevision.filter(p => p.estado === ESTADOS_PAGO_MP.CONTRA_CARGO).length,
        con_cobro_en_revision_count: pagosEnRevision.filter(p => p.cobro_id).length,
      },
    };
  }

  /**
   * Crea una preferencia de Checkout Pro en Mercado Pago para cobrar una
   * venta del ERP: ítems por línea (precio final con IVA), referencia
   * externa = número de venta. Devuelve el link de pago.
   */
  async crearPreferenciaPagoMp(ventaId, { cuenta_id = null } = {}, user = null) {
    const venta = this.mpVentaRepo.findById(Number(ventaId));
    if (!venta) throw new Error('Venta no encontrada.');
    if (![ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(venta.estado)) {
      throw new Error('Solo se puede generar el link para ventas confirmadas o entregadas.');
    }
    let pendiente = Number(venta.total || 0);
    try { pendiente = round2(pendiente - getFacturaImputado('ventas', venta.id)); } catch { /* sin imputaciones */ }
    if (!(pendiente > 0.005)) throw new Error('La venta ya está cobrada: no tiene saldo pendiente.');

    const cfg = this._configRow(cuenta_id || null);
    const token = this._resolverToken(null, cfg?.id || null);

    const lineas = this.mpVentaLineaRepo.query().where('venta_id', venta.id).orderBy('id', 'ASC').all();
    const items = lineas
      .map(l => ({
        title: String(l.descripcion || 'Producto').slice(0, 120),
        quantity: Math.max(1, Math.trunc(Number(l.cantidad || 1))),
        unit_price: round2(Number(l.precio_unitario || 0) * (1 + Number(l.alicuota_iva || 0) / 100)),
        currency_id: String(venta.moneda || 'ARS').toUpperCase(),
      }))
      .filter(it => it.unit_price > 0);
    if (!items.length) throw new Error('La venta no tiene líneas vendibles para cobrar online.');

    const contacto = venta.contacto_id ? this.mpContactoRepo.findById(venta.contacto_id) : null;
    const preferencia = await this._fetchJson('/checkout/preferences', {
      token,
      method: 'POST',
      body: {
        items,
        external_reference: String(venta.numero || venta.id),
        ...(cfg?.url_notificacion ? { notification_url: cfg.url_notificacion } : {}),
        ...(contacto?.email ? { payer: { email: contacto.email } } : {}),
      },
    });

    const preferenceId = String(preferencia?.id || '');
    const initPoint = String(preferencia?.init_point || preferencia?.sandbox_init_point || '');
    this.mpVentaRepo.update(venta.id, { mp_preference_id: preferenceId, mp_link_pago: initPoint }, user);
    this.logMpSync({
      cuenta_id: cfg?.id || 0,
      entidad: 'cobro_online',
      referencia: String(venta.numero || venta.id),
      mensaje: `Preferencia MP creada para la venta ${venta.numero || venta.id}: ${preferenceId}`,
    });
    return {
      preference_id: preferenceId,
      init_point: initPoint,
      sandbox_init_point: String(preferencia?.sandbox_init_point || ''),
      venta_id: venta.id,
    };
  }

  listarMovimientos({ categoria = null, sentido = null, search = '', desde = '', hasta = '', limit = 500, cuenta_id = null } = {}) {
    const q = this.mpMovRepo.query('mm');
    if (cuenta_id) q.where('mm.cuenta_id', Number(cuenta_id));
    if (categoria) q.where('mm.categoria', String(categoria));
    if (sentido) q.where('mm.sentido', String(sentido));
    if (desde) q.where('mm.fecha', '>=', String(desde).slice(0, 19).replace('T', ' '));
    if (hasta) q.where('mm.fecha', '<=', String(hasta).slice(0, 19).replace('T', ' ').replace(/^\d{4}-\d{2}-\d{2}$/, `${String(hasta).slice(0, 10)} 23:59:59`));
    if (search) q.where('mm.detalle', 'LIKE', `%${String(search)}%`);
    const tope = Math.min(1000, Math.max(1, Number(limit || 500)));
    return q.orderBy('mm.fecha', 'DESC').orderBy('mm.id', 'DESC').limit(tope).all()
      .map(({ raw_json, ...rest }) => rest);
  }

  listarPagos({ estado = null, search = '', limit = 500, cuenta_id = null } = {}) {
    const q = this.mpPagoRepo.query('mp')
      .select('mp.*', 'v.numero AS venta_numero', 'c.numero AS cobro_numero', 'gp.numero AS gasto_pago_numero')
      .leftJoin('ventas', 'v', 'v.id', 'mp.venta_id')
      .leftJoin('cobros', 'c', 'c.id', 'mp.cobro_id')
      .leftJoin('pagos', 'gp', 'gp.id', 'mp.pago_gasto_id');
    if (cuenta_id) q.where('mp.cuenta_id', Number(cuenta_id));
    if (estado) q.where('mp.estado', String(estado));
    if (search) q.where('mp.descripcion', 'LIKE', `%${String(search)}%`);
    const tope = Math.min(1000, Math.max(1, Number(limit || 500)));
    return q.orderBy('mp.fecha_creacion', 'DESC').orderBy('mp.id', 'DESC').limit(tope).all();
  }

  resumenMp({ desde = '', hasta = '', cuenta_id = null } = {}) {
    const qMov = this.mpMovRepo.query('mm');
    if (cuenta_id) qMov.where('mm.cuenta_id', Number(cuenta_id));
    if (desde) qMov.where('mm.fecha', '>=', String(desde).slice(0, 10));
    if (hasta) qMov.where('mm.fecha', '<=', String(hasta).length <= 10 ? `${String(hasta).slice(0, 10)} 23:59:59` : String(hasta).slice(0, 19).replace('T', ' '));
    const movimientos = qMov.limit(10000).all();
    const qPag = this.mpPagoRepo.query('mp');
    if (cuenta_id) qPag.where('mp.cuenta_id', Number(cuenta_id));
    if (desde) qPag.where('mp.fecha_creacion', '>=', String(desde).slice(0, 10));
    if (hasta) qPag.where('mp.fecha_creacion', '<=', String(hasta).length <= 10 ? `${String(hasta).slice(0, 10)} 23:59:59` : String(hasta).slice(0, 19).replace('T', ' '));
    const pagos = qPag.limit(10000).all();
    return {
      extracto: calcularResumenMp(movimientos),
      pagos: calcularResumenPagos(pagos),
    };
  }

  listMpSyncLogs(cuentaId = null) {
    const q = this.mpLogRepo.query('ml');
    if (cuentaId) q.where('ml.cuenta_id', Number(cuentaId));
    return q.orderBy('ml.id', 'DESC').limit(200).all();
  }
}

export const defaultMercadoPagoService = new MercadoPagoService();

export function getMpConfig(opts) {
  return defaultMercadoPagoService.getMpConfig(opts);
}

export function saveMpConfig(body, user) {
  return defaultMercadoPagoService.saveMpConfig(body, user);
}

export function listMpCuentas() {
  return defaultMercadoPagoService.listMpCuentas();
}

export function deleteMpCuenta(id, user) {
  return defaultMercadoPagoService.deleteMpCuenta(id, user);
}

export async function testMpConnection(body) {
  return defaultMercadoPagoService.testMpConnection(body);
}

export async function sincronizarTodoMp(body, user) {
  return defaultMercadoPagoService.sincronizarTodo(body, user);
}

export async function importarExtractoMp(body, user) {
  return defaultMercadoPagoService.importarExtracto(body, user);
}

export function importarExtractoMpCsv(body, user) {
  return defaultMercadoPagoService.importarExtractoCsv(body, user);
}

export function validarFirmaWebhookMp(secreto, paymentId, requestId, ts, firmaV1) {
  const sec = String(secreto || '');
  const v1 = String(firmaV1 || '').trim().toLowerCase();
  if (!sec || !paymentId || !ts || !v1) return false;
  const manifiesto = `id:${paymentId};request-id:${requestId || ''};ts:${ts};`;
  const esperado = crypto.createHmac('sha256', sec).update(manifiesto).digest('hex');
  const bufA = Buffer.from(esperado, 'utf8');
  const bufB = Buffer.from(v1, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export async function importarPagosMp(body, user) {
  return defaultMercadoPagoService.importarPagos(body, user);
}

export function importarPagosMpCsv(body, user) {
  return defaultMercadoPagoService.importarPagosCsv(body, user);
}

export function importarExtractoMensualMpCsv(body, user) {
  return defaultMercadoPagoService.importarExtractoMensualCsv(body, user);
}

export function importarDetalleTransaccionesCsv(body, user) {
  return defaultMercadoPagoService.importarDetalleCsv(body, user);
}

export function importarDetalleTransaccionesXlsx(body, user) {
  return defaultMercadoPagoService.importarDetalleXlsx(body, user);
}

export function cargarFacturaMensualServicioMp(body, user) {
  return defaultMercadoPagoService.cargarFacturaMensualServicio(body, user);
}

export function cargarConstanciasSirtacMp(body, user) {
  return defaultMercadoPagoService.cargarConstanciasSirtac(body, user);
}

export function listMpResumenesMensuales(opts) {
  return defaultMercadoPagoService.resumenesMensuales(opts);
}

export function getMpResumenPyl(opts) {
  return defaultMercadoPagoService.resumenPylMp(opts);
}

export function getMpFlujoLiberaciones(opts) {
  return defaultMercadoPagoService.flujoLiberacionesMp(opts);
}

export function getMpAnalytics(opts) {
  return defaultMercadoPagoService.getMpAnalytics(opts);
}

export function conciliarLiquidacionesAgrupadasMp(body, user) {
  return defaultMercadoPagoService.conciliarLiquidacionesAgrupadas(body, user);
}

export function listMpMovimientos(opts) {
  return defaultMercadoPagoService.listarMovimientos(opts);
}

export function listMpPagos(opts) {
  return defaultMercadoPagoService.listarPagos(opts);
}

export function sugerirVentaParaPago(mpPagoId) {
  return defaultMercadoPagoService.sugerirVentaParaPago(mpPagoId);
}

export function vincularPagoAVenta(mpPagoId, ventaId, user) {
  return defaultMercadoPagoService.vincularPagoAVenta(mpPagoId, ventaId, user);
}

export function crearCobroDesdePagoMp(mpPagoId, opts, user) {
  return defaultMercadoPagoService.crearCobroDesdePago(mpPagoId, opts, user);
}

export function crearGastoDesdeOperacionMp(mpPagoId, opts, user) {
  return defaultMercadoPagoService.crearGastoDesdeOperacionMp(mpPagoId, opts, user);
}

export async function crearPreferenciaPagoMp(ventaId, opts, user) {
  return defaultMercadoPagoService.crearPreferenciaPagoMp(ventaId, opts, user);
}

/**
 * Quita el link de pago guardado en una venta. Mercado Pago no expone una
 * API para revocar preferencias de Checkout Pro ya creadas, así que la
 * gestión es local: dejan de ofrecerse/ver en el ERP (si el link ya se
 * compartió, puede seguir vigente en MP hasta que expire).
 */
export function eliminarLinkPagoMp(ventaId, user = null) {
  const venta = mpVentaRepo.findById(Number(ventaId));
  if (!venta) throw new Error('Venta no encontrada.');
  const hadLink = Boolean(String(venta.mp_link_pago || '').trim());
  mpVentaRepo.update(venta.id, { mp_preference_id: '', mp_link_pago: '' }, user);
  if (hadLink) {
    defaultMercadoPagoService.logMpSync({
      cuenta_id: 0,
      entidad: 'cobro_online',
      referencia: String(venta.numero || venta.id),
      mensaje: `Link de pago quitado de la venta ${venta.numero || venta.id}`,
    });
  }
  return { ok: true, venta_id: venta.id, removed: hadLink };
}

export function getMpResumen(opts) {
  return defaultMercadoPagoService.resumenMp(opts);
}

export function listMpSyncLogs(opts = null) {
  const cuentaId = opts && typeof opts === 'object' ? (opts.cuenta_id || null) : opts;
  return defaultMercadoPagoService.listMpSyncLogs(cuentaId);
}

export function logMpSync(opts) {
  return defaultMercadoPagoService.logMpSync(opts);
}
