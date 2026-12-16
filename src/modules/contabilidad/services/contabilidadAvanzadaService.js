import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import {
  ESTADOS_COBRO,
  ESTADOS_PAGO,
  ESTADOS_ASIENTO,
  ESTADOS_CIERRE_EJERCICIO,
  DOMINIOS_COMERCIALES,
  REFERENCIAS_TIPO,
  TIPOS_PLAN_CUENTA,
} from '../../../core/stateMachine.js';
import { getLibroIva, getLibroAuxiliar } from '../../afip/services/libroIvaService.js';
import { defaultAsientoService } from './asientoService.js';

const cotizRepo = new BaseRepository({ model: MODELS.cotizaciones_moneda });
const extractoRepo = new BaseRepository({ model: MODELS.extracto_movimientos });
const cierreRepo = new BaseRepository({ model: MODELS.cierres_ejercicio });
const cierreMensualRepo = new BaseRepository({ model: MODELS.cierres_mensuales });
const cobroRepo = new BaseRepository({ model: MODELS.cobros });
const pagoRepo = new BaseRepository({ model: MODELS.pagos });
const asientoLineaRepo = new BaseRepository({ model: MODELS.asiento_lineas });
const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });

// ═══════════════════════════════════════════════════════════════════════════════
// 1. POSICIÓN MENSUAL DE IVA (F.2002)
// ═══════════════════════════════════════════════════════════════════════════════

export function getPosicionMensualIva({ desde = '', hasta = '', saldo_tecnico_anterior = 0, saldo_libre_anterior = 0 } = {}) {
  const vtas = getLibroIva({ tipo: DOMINIOS_COMERCIALES.VENTAS, desde, hasta, incluir_no_fiscales: false });
  const cmps = getLibroIva({ tipo: DOMINIOS_COMERCIALES.COMPRAS, desde, hasta, incluir_no_fiscales: false });
  const auxPerc = getLibroAuxiliar({ categoria: 'percepciones', desde, hasta });

  const vt = vtas.totales || {};
  const ct = cmps.totales || {};

  const debitoFiscal = Number(((vt.iva_21 || 0) + (vt.iva_10_5 || 0) + (vt.iva_27 || 0) + (vt.iva_otros || 0)).toFixed(2));
  const creditoFiscal = Number(((ct.iva_21 || 0) + (ct.iva_10_5 || 0) + (ct.iva_27 || 0) + (ct.iva_otros || 0)).toFixed(2));
  const percIvaSufridas = Number((auxPerc.rows || [])
    .filter(r => r.origen === REFERENCIAS_TIPO.COMPRA && String(r.impuesto_nombre || '').toLowerCase().includes('iva'))
    .reduce((s, r) => s + Number(r.monto_neto ?? r.monto ?? 0), 0)
    .toFixed(2));

  const saldoTecAnt = Math.max(0, Number(saldo_tecnico_anterior || 0));
  const saldoLibAnt = Math.max(0, Number(saldo_libre_anterior || 0));

  const netoTecnico = Number((debitoFiscal - creditoFiscal - saldoTecAnt).toFixed(2));
  const saldoTecnicoAPagar = netoTecnico > 0 ? netoTecnico : 0;
  const saldoTecnicoAFavor = netoTecnico < 0 ? Math.abs(netoTecnico) : 0;

  const pagosACuenta = Number((percIvaSufridas + saldoLibAnt).toFixed(2));
  const netoFinal = Number((saldoTecnicoAPagar - pagosACuenta).toFixed(2));
  const saldoAPagar = netoFinal > 0 ? netoFinal : 0;
  const saldoLibreAFavor = netoFinal < 0 ? Math.abs(netoFinal) : 0;

  return {
    desde,
    hasta,
    ventas_neto: Number(((vt.neto_21 || 0) + (vt.neto_10_5 || 0) + (vt.neto_27 || 0) + (vt.neto_otros || 0)).toFixed(2)),
    compras_neto: Number(((ct.neto_21 || 0) + (ct.neto_10_5 || 0) + (ct.neto_27 || 0) + (ct.neto_otros || 0)).toFixed(2)),
    debito_fiscal: debitoFiscal,
    credito_fiscal: creditoFiscal,
    saldo_tecnico_anterior: saldoTecAnt,
    saldo_tecnico_a_pagar: saldoTecnicoAPagar,
    saldo_tecnico_a_favor: saldoTecnicoAFavor,
    percepciones_iva_sufridas: percIvaSufridas,
    saldo_libre_anterior: saldoLibAnt,
    pagos_a_cuenta: pagosACuenta,
    saldo_a_pagar: saldoAPagar,
    saldo_libre_a_favor: saldoLibreAFavor,
  };
}

export function contabilizarPosicionIva({ fecha, desde, hasta, saldo_tecnico_anterior = 0, saldo_libre_anterior = 0 } = {}) {
  const pos = getPosicionMensualIva({ desde, hasta, saldo_tecnico_anterior, saldo_libre_anterior });
  const fch = fecha || hasta || new Date().toISOString().slice(0, 10);
  const lineas = [];

  const ctaDeb = defaultAsientoService.resolvePlanCuenta('2.1.02');
  const ctaCred = defaultAsientoService.resolvePlanCuenta('1.1.06');
  const ctaPagar = defaultAsientoService.resolvePlanCuenta('2.1.05');
  const ctaFavor = defaultAsientoService.resolvePlanCuenta('1.1.08');

  if (pos.debito_fiscal > 0) {
    lineas.push({
      plan_cuenta_id: ctaDeb?.id || null,
      cuenta_contable: ctaDeb ? `${ctaDeb.codigo} ${ctaDeb.nombre}` : '2.1.02 IVA Débito Fiscal',
      debe: pos.debito_fiscal,
      haber: 0,
    });
  }
  if (pos.credito_fiscal > 0) {
    lineas.push({
      plan_cuenta_id: ctaCred?.id || null,
      cuenta_contable: ctaCred ? `${ctaCred.codigo} ${ctaCred.nombre}` : '1.1.06 IVA Crédito Fiscal',
      debe: 0,
      haber: pos.credito_fiscal,
    });
  }

  const diff = Number((pos.debito_fiscal - pos.credito_fiscal).toFixed(2));
  if (diff > 0) {
    lineas.push({
      plan_cuenta_id: ctaPagar?.id || null,
      cuenta_contable: ctaPagar ? `${ctaPagar.codigo} ${ctaPagar.nombre}` : '2.1.05 IVA a Pagar',
      debe: 0,
      haber: diff,
    });
  } else if (diff < 0) {
    lineas.push({
      plan_cuenta_id: ctaFavor?.id || null,
      cuenta_contable: ctaFavor ? `${ctaFavor.codigo} ${ctaFavor.nombre}` : '1.1.08 IVA Saldo a Favor',
      debe: Math.abs(diff),
      haber: 0,
    });
  }

  if (lineas.length < 2) throw new Error('No hay movimientos de IVA suficientes para generar asiento de liquidación');

  const asientoId = defaultAsientoService.createAsiento({
    fecha: fch,
    tipo_origen: 'liquidacion_iva',
    origen_id: null,
    concepto: `Posición Mensual IVA (${desde || ''} a ${hasta || fch})`,
    lineas,
  });

  return { asiento_id: asientoId, posicion: pos };
}

// ═══════════════════════════════════════════════════════════════════════════════
// 2. CONCILIACIÓN BANCARIA
// ═══════════════════════════════════════════════════════════════════════════════

export function listExtractoMovimientos({ cuenta_id, estado, desde, hasta } = {}) {
  const qb = extractoRepo.query('e')
    .select('e.*', 'c.nombre AS cuenta_nombre')
    .innerJoin('cuentas', 'c', 'c.id', 'e.cuenta_id')
    .orderBy('e.fecha', 'DESC')
    .orderBy('e.id', 'DESC');
  if (cuenta_id) qb.where('e.cuenta_id', Number(cuenta_id));
  if (estado) qb.where('e.estado', estado);
  if (desde) qb.where('e.fecha', '>=', desde);
  if (hasta) qb.where('e.fecha', '<=', hasta);
  return qb.all();
}

function claveExtracto(fila) {
  return [
    String(fila.fecha || ''),
    String(fila.descripcion || ''),
    String(fila.referencia || ''),
    Number(fila.monto || 0).toFixed(2),
    Number(fila.saldo_parcial || 0).toFixed(2),
  ].join('|');
}

/**
 * Persiste movimientos de extracto ya normalizados con deduplicación por
 * clave natural `(fecha, descripcion, referencia, monto, saldo_parcial)`:
 * reimportar el mismo extracto no duplica líneas. Si se informa
 * `saldo_inicial` + `periodo`, valida la continuidad con el último
 * movimiento de extracto de períodos anteriores de la misma cuenta.
 */
export function importarExtractoMovimientos({ cuenta_id, movimientos = [], periodo = '', saldo_inicial = null } = {}) {
  const ctaId = Number(cuenta_id);
  if (!ctaId) throw new Error('Seleccioná una cuenta bancaria');
  if (!cuentaRepo.findById(ctaId)) throw new Error('Cuenta bancaria no encontrada');

  if (saldo_inicial !== null && saldo_inicial !== undefined && periodo) {
    const previo = extractoRepo.query('e')
      .where('e.cuenta_id', ctaId)
      .where('e.periodo', '<', String(periodo))
      .orderBy('e.fecha', 'DESC')
      .orderBy('e.id', 'DESC')
      .get();
    if (previo && Math.abs(Number(previo.saldo_parcial || 0) - Number(saldo_inicial)) > 0.05) {
      throw new Error(`Continuidad de saldo interrumpida antes de ${periodo}: el extracto anterior cerró en ${previo.saldo_parcial} y este abre en ${saldo_inicial}.`);
    }
  }

  const existentes = new Set(
    extractoRepo.findWhere({ cuenta_id: ctaId }).map(claveExtracto),
  );
  let imported = 0;
  let duplicados = 0;
  extractoRepo.transaction(() => {
    for (const mov of movimientos) {
      const fila = {
        cuenta_id: ctaId,
        fecha: String(mov.fecha || ''),
        descripcion: String(mov.descripcion || 'Movimiento bancario'),
        referencia: String(mov.referencia || ''),
        monto: Number(Number(mov.monto || 0).toFixed(2)),
        saldo_parcial: Number(Number(mov.saldo_parcial || 0).toFixed(2)),
        periodo: String(mov.periodo || periodo || ''),
        estado: 'pendiente',
      };
      extractoRepo.validate(fila);
      const clave = claveExtracto(fila);
      if (existentes.has(clave)) {
        duplicados++;
        continue;
      }
      extractoRepo.create(fila);
      existentes.add(clave);
      imported++;
    }
  });
  return { imported, duplicados, total: movimientos.length };
}

export function importarExtractoCsv({ cuenta_id, contenido } = {}) {
  const ctaId = Number(cuenta_id);
  if (!ctaId) throw new Error('Seleccioná una cuenta bancaria');
  const lines = String(contenido || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const movimientos = [];

  for (const line of lines) {
    const cols = line.split(/[;\t,]/).map(c => c.trim());
    if (cols.length < 3) continue;
    const rawFecha = cols[0];
    let fecha = '';
    const dmy = rawFecha.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (dmy) fecha = `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
    else if (/^\d{4}-\d{2}-\d{2}$/.test(rawFecha)) fecha = rawFecha;
    else continue;

    const descripcion = cols[1] || 'Movimiento bancario';
    let referencia = '';
    let monto = 0;
    if (cols.length >= 4 && !Number.isNaN(Number(cols[2].replace(',', '.'))) && !Number.isNaN(Number(cols[3].replace(',', '.')))) {
      // formato: fecha;descripcion;debito;credito
      const deb = Number(cols[2].replace(',', '.')) || 0;
      const cred = Number(cols[3].replace(',', '.')) || 0;
      monto = Number((cred - deb).toFixed(2));
    } else {
      referencia = cols.length >= 4 ? cols[2] : '';
      const rawMonto = cols[cols.length - 1].replace(/\./g, '').replace(',', '.');
      monto = Number(rawMonto);
      if (!Number.isFinite(monto)) {
        monto = Number(cols[cols.length - 1].replace(',', '.'));
      }
    }
    if (!Number.isFinite(monto) || monto === 0) continue;

    movimientos.push({
      fecha,
      descripcion,
      referencia,
      monto: Number(monto.toFixed(2)),
      saldo_parcial: 0,
      periodo: fecha.slice(0, 7),
    });
  }
  return importarExtractoMovimientos({ cuenta_id: ctaId, movimientos });
}

export function listMovimientosSistemaCuenta(cuenta_id) {
  const ctaId = Number(cuenta_id);
  const conciliados = new Set(
    extractoRepo.query()
      .whereIn('estado', ['conciliado', 'conciliado_parcial'])
      .all()
      .map(e => `${e.entidad_tipo}:${e.entidad_id}`)
  );

  const cobros = cobroRepo.query('c')
    .select("'cobro' AS entidad_tipo", 'c.id AS entidad_id', 'c.fecha', 'c.numero', 'c.concepto', 'c.monto AS monto')
    .where('c.cuenta_id', ctaId)
    .where('c.estado', ESTADOS_COBRO.CONFIRMADO)
    .all()
    .filter(r => !conciliados.has(`cobro:${r.entidad_id}`));

  const pagos = pagoRepo.query('p')
    .select("'pago' AS entidad_tipo", 'p.id AS entidad_id', 'p.fecha', 'p.numero', 'p.concepto', '-p.monto AS monto')
    .where('p.cuenta_id', ctaId)
    .where('p.estado', ESTADOS_PAGO.CONFIRMADO)
    .all()
    .filter(r => !conciliados.has(`pago:${r.entidad_id}`));

  const asientosCta = asientoLineaRepo.query('al')
    .select("'asiento_linea' AS entidad_tipo", 'al.id AS entidad_id', 'a.fecha', 'a.numero', 'a.concepto', '(al.debe - al.haber) AS monto')
    .innerJoin('asientos', 'a', 'a.id', 'al.asiento_id')
    .where('al.cuenta_id', ctaId)
    .whereIn('a.tipo_origen', ['transferencia', 'ajuste_saldo', 'cheque_deposito', 'cheque_debito'])
    .all()
    .filter(r => !conciliados.has(`asiento_linea:${r.entidad_id}`));

  return [...cobros, ...pagos, ...asientosCta].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
}

function diffDays(f1, f2) {
  const d1 = new Date(f1);
  const d2 = new Date(f2);
  return Math.abs((d1 - d2) / 86400000);
}

function tokensConciliacion(txt) {
  const stop = new Set(['de', 'la', 'el', 'en', 'y', 'a', 'los', 'las', 'un', 'una', 'por', 'para', 'con', 'sin']);
  return new Set(String(txt || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(t => t.length > 2 && !stop.has(t)));
}

export function puntuarCoincidenciaConciliacion(ext, sis) {
  const montoExt = Number(ext?.monto || 0);
  const montoSis = Number(sis?.monto || 0);
  const diffMonto = Number(Math.abs(montoExt - montoSis).toFixed(2));
  const dias = Math.floor(diffDays(sis?.fecha, ext?.fecha));
  let montoPuntos = 0;
  if (diffMonto <= 0.01) montoPuntos = 50;
  else if (diffMonto <= Math.max(1, Math.abs(montoExt) * 0.01)) montoPuntos = 25;
  const fechaPuntos = dias === 0 ? 25 : dias === 1 ? 20 : dias === 2 ? 15 : dias <= 3 ? 10 : dias <= 7 ? 5 : 0;
  const tokensExt = tokensConciliacion(`${ext?.descripcion || ''} ${ext?.referencia || ''}`);
  const tokensSis = tokensConciliacion(`${sis?.concepto || ''} ${sis?.numero || ''} ${sis?.entidad_tipo || ''}`);
  let textoPuntos = 0;
  if (tokensExt.size && tokensSis.size) {
    const inter = [...tokensExt].filter(t => tokensSis.has(t)).length;
    const union = new Set([...tokensExt, ...tokensSis]).size;
    textoPuntos = union ? Math.round((inter / union) * 25) : 0;
  }
  const score = montoPuntos + fechaPuntos + textoPuntos;
  return {
    score,
    monto_puntos: montoPuntos,
    fecha_puntos: fechaPuntos,
    texto_puntos: textoPuntos,
    dias_diferencia: dias,
    diferencia_monto: diffMonto,
  };
}

export function sugerirConciliacionesExtracto(extractoId) {
  const ext = extractoRepo.findById(Number(extractoId));
  if (!ext) return null;
  const sisMovs = listMovimientosSistemaCuenta(ext.cuenta_id);
  return sisMovs
    .map(m => ({ movimiento: m, ...puntuarCoincidenciaConciliacion(ext, m) }))
    .filter(s => s.score > 0 && s.dias_diferencia <= 7)
    .sort((a, b) => (b.score - a.score) || String(a.movimiento.fecha).localeCompare(String(b.movimiento.fecha)))
    .slice(0, 5);
}

export function autoConciliarExtracto(cuenta_id) {
  const ctaId = Number(cuenta_id);
  const pendientes = extractoRepo.findWhere({ cuenta_id: ctaId, estado: 'pendiente' });
  const sisMovs = listMovimientosSistemaCuenta(ctaId);
  const usedKeys = new Set();
  const hoy = new Date().toISOString().slice(0, 10);
  let matched = 0;

  for (const ext of pendientes) {
    let best = null;
    let bestScore = -1;
    for (const m of sisMovs) {
      const key = `${m.entidad_tipo}:${m.entidad_id}`;
      if (usedKeys.has(key)) continue;
      const puntaje = puntuarCoincidenciaConciliacion(ext, m);
      if (puntaje.dias_diferencia > 7) continue;
      if (puntaje.score > bestScore) { best = m; bestScore = puntaje.score; }
    }
    if (best && bestScore >= 60) {
      usedKeys.add(`${best.entidad_tipo}:${best.entidad_id}`);
      extractoRepo.update(ext.id, {
        estado: 'conciliado',
        monto_conciliado: Number(ext.monto || 0),
        entidad_tipo: best.entidad_tipo,
        entidad_id: best.entidad_id,
        fecha_conciliacion: hoy,
      });
      matched++;
    }
  }
  return { matched };
}

export function conciliarExtractoItem(extractoId, { entidad_tipo, entidad_id, monto_parcial } = {}) {
  const hoy = new Date().toISOString().slice(0, 10);
  const ext = extractoRepo.findById(Number(extractoId));
  if (!ext) throw new Error('Movimiento de extracto no encontrado');
  const montoExt = Number(ext.monto || 0);
  const parcial = monto_parcial !== undefined && monto_parcial !== null && String(monto_parcial).trim() !== ''
    ? Number(Number(monto_parcial).toFixed(2))
    : null;
  if (parcial !== null && (parcial <= 0 || parcial > montoExt + 0.01)) {
    throw new Error(`El monto parcial a conciliar debe ser mayor a 0 y no superar el monto del extracto (${montoExt}).`);
  }
  const esParcial = parcial !== null && parcial < montoExt - 0.01;
  return extractoRepo.update(Number(extractoId), {
    estado: esParcial ? 'conciliado_parcial' : 'conciliado',
    monto_conciliado: esParcial ? parcial : montoExt,
    entidad_tipo: entidad_tipo || 'manual',
    entidad_id: entidad_id ? Number(entidad_id) : null,
    fecha_conciliacion: hoy,
  });
}

export function ignorarExtractoItem(extractoId) {
  return extractoRepo.update(Number(extractoId), { estado: 'ignorado' });
}

export function desconciliarExtractoItem(extractoId) {
  return extractoRepo.update(Number(extractoId), {
    estado: 'pendiente',
    monto_conciliado: 0,
    entidad_tipo: '',
    entidad_id: null,
    fecha_conciliacion: '',
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// 3. MULTIMONEDA Y COTIZACIONES
// ═══════════════════════════════════════════════════════════════════════════════

export function listCotizaciones({ moneda } = {}) {
  const qb = cotizRepo.query().orderBy('fecha', 'DESC').orderBy('id', 'DESC').limit(100);
  if (moneda) qb.where('moneda', moneda.toUpperCase());
  return qb.all();
}

export function upsertCotizacion({ moneda = 'USD', fecha, cotizacion, fuente = 'manual' }) {
  const mon = String(moneda || 'USD').toUpperCase().trim();
  const fch = fecha || new Date().toISOString().slice(0, 10);
  const val = Number(cotizacion);
  if (!Number.isFinite(val) || val <= 0) throw new Error('La cotización debe ser mayor a 0');
  const existing = cotizRepo.query().select('id').where('moneda', mon).where('fecha', fch).get();
  if (existing) {
    cotizRepo.update(existing.id, { cotizacion: val, fuente });
    return existing.id;
  }
  return cotizRepo.create({ moneda: mon, fecha: fch, cotizacion: val, fuente });
}

export function getCotizacionVigente(moneda = 'ARS', fecha = '') {
  const mon = String(moneda || 'ARS').toUpperCase().trim();
  if (mon === 'ARS' || mon === 'PES') return 1;
  const fch = fecha || new Date().toISOString().slice(0, 10);
  const row = cotizRepo.query()
    .select('cotizacion')
    .where('moneda', mon)
    .where('fecha', '<=', fch)
    .orderBy('fecha', 'DESC')
    .orderBy('id', 'DESC')
    .limit(1)
    .get();
  return row ? Number(row.cotizacion) : 1;
}

export function resolveTipoCambio(moneda = 'ARS', fecha = '', explicitTipoCambio = null) {
  const mon = String(moneda || 'ARS').toUpperCase().trim();
  if (mon === 'ARS' || mon === 'PES' || !mon) return 1;
  const explicit = Number(explicitTipoCambio);
  if (Number.isFinite(explicit) && explicit > 0 && !(explicit === 1 && explicitTipoCambio === undefined)) {
    return explicit;
  }
  const fch = fecha || new Date().toISOString().slice(0, 10);
  const row = cotizRepo.query()
    .select('cotizacion')
    .where('moneda', mon)
    .where('fecha', '<=', fch)
    .orderBy('fecha', 'DESC')
    .orderBy('id', 'DESC')
    .limit(1)
    .get();
  if (row && Number(row.cotizacion) > 0) return Number(row.cotizacion);
  const err = new Error(`No hay cotización vigente para ${mon} al ${fch}. Cargá la cotización o ingresá el tipo de cambio.`);
  err.status = 400;
  throw err;
}

// ═══════════════════════════════════════════════════════════════════════════════
// 4. CIERRE DE EJERCICIO Y REFUNDICIÓN DE RESULTADOS
// ═══════════════════════════════════════════════════════════════════════════════

export function listCierresMensuales() {
  return cierreMensualRepo.query().orderBy('periodo', 'DESC').all();
}

export function cerrarMes({ periodo, descripcion = '' } = {}) {
  const per = String(periodo || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(per)) throw new Error('Indicá el período a cerrar con formato AAAA-MM');
  const existente = cierreMensualRepo.query().where('periodo', per).get();
  if (existente) {
    cierreMensualRepo.update(existente.id, { estado: ESTADOS_CIERRE_EJERCICIO.CERRADO, descripcion: String(descripcion || '').trim() || existente.descripcion });
    return existente.id;
  }
  return cierreMensualRepo.create({ periodo: per, descripcion: String(descripcion || '').trim(), estado: ESTADOS_CIERRE_EJERCICIO.CERRADO });
}

export function reabrirMes(id) {
  return cierreMensualRepo.update(Number(id), { estado: ESTADOS_CIERRE_EJERCICIO.REABIERTO });
}

export function getResumenCentrosCosto({ desde = '', hasta = '' } = {}) {
  const qb = asientoLineaRepo.query('al')
    .select("COALESCE(NULLIF(TRIM(al.centro_costo), ''), 'Sin asignar') AS centro_costo, COALESCE(SUM(al.debe), 0) AS total_debe, COALESCE(SUM(al.haber), 0) AS total_haber")
    .innerJoin('asientos', 'a', 'a.id', 'al.asiento_id')
    .where('a.estado', ESTADOS_ASIENTO.CONFIRMADO)
    .groupBy('centro_costo')
    .orderBy('total_debe', 'DESC');
  if (desde) qb.where('a.fecha', '>=', String(desde).slice(0, 10));
  if (hasta) qb.where('a.fecha', '<=', String(hasta).slice(0, 10));
  return qb.all().map(r => ({
    centro_costo: r.centro_costo,
    total_debe: Number(Number(r.total_debe || 0).toFixed(2)),
    total_haber: Number(Number(r.total_haber || 0).toFixed(2)),
    neto: Number((Number(r.total_debe || 0) - Number(r.total_haber || 0)).toFixed(2)),
  }));
}

export function assertFechaAbierta(fecha) {
  if (!fecha) return;
  const periodoMes = String(fecha).slice(0, 7);
  const cerradoMes = cierreMensualRepo.query()
    .where('periodo', periodoMes)
    .where('estado', ESTADOS_CIERRE_EJERCICIO.CERRADO)
    .limit(1)
    .get();
  if (cerradoMes) {
    throw new Error(`El período ${periodoMes} está cerrado (cierre mensual). Reabrilo para registrar movimientos.`);
  }
  const closed = cierreRepo.query()
    .select('id', 'descripcion', 'fecha_desde', 'fecha_hasta')
    .where('estado', ESTADOS_CIERRE_EJERCICIO.CERRADO)
    .where('fecha_desde', '<=', fecha)
    .where('fecha_hasta', '>=', fecha)
    .limit(1)
    .get();
  if (closed) {
    throw new Error(`El período ${closed.fecha_desde} a ${closed.fecha_hasta} está cerrado (${closed.descripcion || 'Cierre de ejercicio'}). Reabrilo para registrar movimientos.`);
  }
}

export function listCierresEjercicio() {
  return cierreRepo.query('ce')
    .select('ce.*', 'a.numero AS asiento_numero')
    .leftJoin('asientos', 'a', 'a.id', 'ce.asiento_id')
    .orderBy('ce.fecha_hasta', 'DESC')
    .orderBy('ce.id', 'DESC')
    .all();
}

export function previewCierreEjercicio({ fecha_desde, fecha_hasta }) {
  if (!fecha_desde || !fecha_hasta) throw new Error('Indicá fecha_desde y fecha_hasta');
  const cuentasRes = asientoLineaRepo.query('al')
    .select(
      'pc.id',
      'pc.codigo',
      'pc.nombre',
      'pc.tipo',
      'COALESCE(SUM(al.debe), 0) AS total_debe',
      'COALESCE(SUM(al.haber), 0) AS total_haber'
    )
    .innerJoin('asientos', 'a', 'a.id', 'al.asiento_id')
    .innerJoin('plan_cuentas', 'pc', 'pc.id', 'al.plan_cuenta_id')
    .where('a.estado', ESTADOS_ASIENTO.CONFIRMADO)
    .where('a.tipo_origen', '!=', 'cierre_ejercicio')
    .where('a.fecha', '>=', fecha_desde)
    .where('a.fecha', '<=', fecha_hasta)
    .whereIn('pc.tipo', [TIPOS_PLAN_CUENTA.INGRESO, TIPOS_PLAN_CUENTA.EGRESO])
    .groupBy('pc.id', 'pc.codigo', 'pc.nombre', 'pc.tipo')
    .orderBy('pc.codigo', 'ASC')
    .all();

  let totalIngresos = 0;
  let totalEgresos = 0;
  const detalle = [];
  for (const c of cuentasRes) {
    const saldoAcreedor = Number((c.total_haber - c.total_debe).toFixed(2));
    if (Math.abs(saldoAcreedor) < 0.01) continue;
    if (c.tipo === TIPOS_PLAN_CUENTA.INGRESO) totalIngresos += saldoAcreedor;
    else totalEgresos += -saldoAcreedor;
    detalle.push({ ...c, saldo: saldoAcreedor });
  }
  const resultadoNeto = Number((totalIngresos - totalEgresos).toFixed(2));
  return {
    fecha_desde,
    fecha_hasta,
    total_ingresos: Number(totalIngresos.toFixed(2)),
    total_egresos: Number(totalEgresos.toFixed(2)),
    resultado_neto: resultadoNeto,
    detalle,
  };
}

export function ejecutarCierreEjercicio({ fecha_desde, fecha_hasta, descripcion = '' }) {
  const prev = previewCierreEjercicio({ fecha_desde, fecha_hasta });
  const ctaResultado = defaultAsientoService.resolvePlanCuenta('3.2.01');
  const lineas = [];

  for (const d of prev.detalle) {
    if (d.saldo > 0) {
      // Saldo acreedor (ingreso) -> se debita para dejar en 0
      lineas.push({
        plan_cuenta_id: d.id,
        cuenta_contable: `${d.codigo} ${d.nombre}`,
        debe: d.saldo,
        haber: 0,
      });
    } else if (d.saldo < 0) {
      // Saldo deudor (egreso) -> se acredita para dejar en 0
      lineas.push({
        plan_cuenta_id: d.id,
        cuenta_contable: `${d.codigo} ${d.nombre}`,
        debe: 0,
        haber: Math.abs(d.saldo),
      });
    }
  }

  if (prev.resultado_neto > 0) {
    lineas.push({
      plan_cuenta_id: ctaResultado?.id || null,
      cuenta_contable: ctaResultado ? `${ctaResultado.codigo} ${ctaResultado.nombre}` : '3.2.01 Resultado del Ejercicio',
      debe: 0,
      haber: prev.resultado_neto,
    });
  } else if (prev.resultado_neto < 0) {
    lineas.push({
      plan_cuenta_id: ctaResultado?.id || null,
      cuenta_contable: ctaResultado ? `${ctaResultado.codigo} ${ctaResultado.nombre}` : '3.2.01 Resultado del Ejercicio',
      debe: Math.abs(prev.resultado_neto),
      haber: 0,
    });
  }

  let asientoId = null;
  if (lineas.length >= 2) {
    asientoId = defaultAsientoService.createAsiento({
      fecha: fecha_hasta,
      tipo_origen: 'cierre_ejercicio',
      origen_id: null,
      concepto: descripcion || `Refundición Cuentas de Resultado (${fecha_desde} a ${fecha_hasta})`,
      lineas,
    });
  }

  const cierreId = cierreRepo.create({
    fecha_desde,
    fecha_hasta,
    descripcion: descripcion || `Ejercicio ${fecha_desde.slice(0, 4)}`,
    asiento_id: asientoId,
    resultado_neto: prev.resultado_neto,
    estado: ESTADOS_CIERRE_EJERCICIO.CERRADO,
  });

  return { id: cierreId, asiento_id: asientoId, ...prev };
}

export function reabrirCierreEjercicio(id) {
  return defaultContabilidadAvanzadaService.reabrirCierreEjercicio(id);
}

export class ContabilidadAvanzadaService {
  constructor(deps = {}) {
    this.cotizRepo = deps.cotizRepo || cotizRepo;
    this.extractoRepo = deps.extractoRepo || extractoRepo;
    this.cierreRepo = deps.cierreRepo || cierreRepo;
    this.cobroRepo = deps.cobroRepo || cobroRepo;
    this.pagoRepo = deps.pagoRepo || pagoRepo;
    this.asientoLineaRepo = deps.asientoLineaRepo || asientoLineaRepo;
    this.asientoRepo = deps.asientoRepo || new BaseRepository({ model: MODELS.asientos });
  }

  reabrirCierreEjercicio(id) {
    const cierre = this.cierreRepo.findById(Number(id));
    if (!cierre) throw new Error('Cierre no encontrado');
    if (cierre.asiento_id) {
      this.asientoRepo.delete(cierre.asiento_id);
    }
    this.cierreRepo.update(cierre.id, { estado: ESTADOS_CIERRE_EJERCICIO.REABIERTO, asiento_id: null });
    return true;
  }

  listCotizaciones() {
    return this.cotizRepo.findAll({ orderBy: 'fecha DESC, id DESC' });
  }
}

export const defaultContabilidadAvanzadaService = new ContabilidadAvanzadaService();
