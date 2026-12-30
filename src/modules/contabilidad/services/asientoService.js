import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  ESTADOS_ASIENTO,
  NATURALEZAS_CUENTA,
  TIPOS_PLAN_CUENTA,
  TIPOS_DIARIO,
  CARACTERES_DOCUMENTO,
  TIPOS_IMPUESTO,
  CLASES_DOCUMENTO,
  ESTADOS_CIERRE_EJERCICIO,
  FRECUENCIAS_FLUJO,
} from '../../../core/stateMachine.js';
import { createHash } from 'node:crypto';
import { MODELS } from '../../../db/models.js';
import { getEmpresaConfig, getNextNumeroDocumento } from '../../base/services/configService.js';

export const asientoRepo = new BaseRepository({ model: MODELS.asientos, defaultOrder: 'fecha DESC, id DESC' });
export const asientoLineaRepo = new BaseRepository({ model: MODELS.asiento_lineas, defaultOrder: 'id ASC' });
export const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas, defaultOrder: 'codigo ASC' });
export const impuestoConfigRepo = new BaseRepository({ model: MODELS.impuestos_config });
export const diarioRepo = new BaseRepository({ model: MODELS.diarios, defaultOrder: 'codigo ASC' });
export const cuentaTesoreriaRepo = new BaseRepository({ model: MODELS.cuentas });
const cierreRepo = new BaseRepository({ model: MODELS.cierres_ejercicio });
const cierreMensualRepo = new BaseRepository({ model: MODELS.cierres_mensuales });

function round2(n) {
  return Number((Number(n) || 0).toFixed(2));
}

/**
 * Hash-chain de asientos cerrados (§25, segunda etapa): cada asiento
 * confirmado encadena el hash del anterior en el orden de confirmación.
 * El contenido canonizado incluye cabecera y líneas en su aspecto
 * económico (cuenta de texto, importes, centro de costo, contactos);
 * `plan_cuenta_id` queda fuera a propósito: el remapeo de cuenta sin
 * tocar importes (subcuenta transitoria MP) no altera el contenido.
 */
export function calcularHashAsiento(header = {}, lineas = [], hashAnterior = '') {
  const canon = {
    v: 1,
    fecha: String(header.fecha || ''),
    numero: String(header.numero || ''),
    diario_id: header.diario_id ? Number(header.diario_id) : null,
    tipo_origen: String(header.tipo_origen || ''),
    origen_id: header.origen_id ? Number(header.origen_id) : null,
    concepto: String(header.concepto || ''),
    lineas: (lineas || []).map((l) => ({
      cuenta_contable: String(l.cuenta_contable || ''),
      centro_costo: String(l.centro_costo || ''),
      contacto_id: l.contacto_id ? Number(l.contacto_id) : null,
      cuenta_id: l.cuenta_id ? Number(l.cuenta_id) : null,
      debe: Number(l.debe || 0).toFixed(2),
      haber: Number(l.haber || 0).toFixed(2),
      moneda_origen: String(l.moneda_origen || 'ARS'),
      monto_origen: l.monto_origen === null || l.monto_origen === undefined ? null : Number(l.monto_origen).toFixed(2),
      tipo_cambio: Number(l.tipo_cambio || 1),
    })),
  };
  return createHash('sha256').update(`${hashAnterior || ''}|${JSON.stringify(canon)}`).digest('hex');
}

/** Verifica una cadena ya cargada: [{...asiento, lineas}] ordenada por hash_secuencia. */
export function verificarCadenaFilas(filas = []) {
  const ordenadas = [...filas].sort((a, b) => Number(a.hash_secuencia) - Number(b.hash_secuencia));
  let anterior = '';
  let esperado = 1;
  for (const f of ordenadas) {
    const seq = Number(f.hash_secuencia);
    if (seq !== esperado) {
      return { ok: false, total: ordenadas.length, roto_en: seq, detalle: `Secuencia rota: se esperaba ${esperado} y apareció ${seq}` };
    }
    if (String(f.hash_anterior || '') !== anterior) {
      return { ok: false, total: ordenadas.length, roto_en: seq, detalle: `El asiento #${f.id} no encadena con el anterior` };
    }
    const recalculado = calcularHashAsiento(f, f.lineas || [], anterior);
    if (recalculado !== String(f.hash_asiento || '')) {
      return { ok: false, total: ordenadas.length, roto_en: seq, detalle: `El contenido del asiento #${f.id} no coincide con su hash` };
    }
    anterior = String(f.hash_asiento);
    esperado += 1;
  }
  return { ok: true, total: ordenadas.length, ultimo_hash: anterior, detalle: `${ordenadas.length} asiento(s) encadenado(s) y verificados` };
}

function safeParseJson(texto, fallback) {
  try {
    const parsed = JSON.parse(texto || '');
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

export class AsientoService {
  constructor({
    asientos = asientoRepo,
    lineas = asientoLineaRepo,
    planCuentas = planCuentaRepo,
    diarios = diarioRepo,
    cuentas = cuentaTesoreriaRepo,
    impuestos = impuestoConfigRepo,
    recurrentes = new BaseRepository({ model: MODELS.asientos_recurrentes }),
    pagos = new BaseRepository({ model: MODELS.pagos }),
    proyecciones = new BaseRepository({ model: MODELS.flujo_proyecciones }),
    productos = new BaseRepository({ model: MODELS.productos }),
    lotes = new BaseRepository({ model: MODELS.lotes }),
    nextNumeroFn = (codigo) => getNextNumeroDocumento(codigo, null, { advance: true }).numero,
  } = {}) {
    this.asientos = asientos;
    this.lineas = lineas;
    this.planCuentas = planCuentas;
    this.diarios = diarios;
    this.cuentas = cuentas;
    this.impuestos = impuestos;
    this.recurrentes = recurrentes;
    this.pagos = pagos;
    this.proyecciones = proyecciones;
    this.productos = productos;
    this.lotes = lotes;
    this._cadenaCache = null;
    this.nextNumeroFn = nextNumeroFn;
  }

  /**
   * Agrupa percepciones (o retenciones) por la cuenta contable propia de cada
   * impuesto (impuestos_config.cuenta_contable_id, ej. por jurisdicción en
   * convenio multilateral); sin cuenta propia cae a la cuenta por defecto.
   */
  _agruparImpuestosPorCuenta(impuestos = [], { esRetencion = false, fallbackPlan = null } = {}) {
    const agrupado = new Map();
    for (const imp of impuestos || []) {
      const esRet = imp.tipo === TIPOS_IMPUESTO.RETENCION;
      if (esRet !== esRetencion) continue;
      const monto = round2(imp.monto || 0);
      if (monto <= 0) continue;
      let plan = fallbackPlan;
      const impCfg = imp.impuesto_id ? this.impuestos.findById(Number(imp.impuesto_id)) : null;
      const ctaId = imp.cuenta_contable_id || impCfg?.cuenta_contable_id || null;
      if (ctaId) plan = this.resolvePlanCuenta(Number(ctaId)) || fallbackPlan;
      const key = plan?.id || 'default';
      const prev = agrupado.get(key) || { plan, monto: 0 };
      prev.monto = round2(prev.monto + monto);
      agrupado.set(key, prev);
    }
    return [...agrupado.values()].filter(g => g.monto > 0);
  }

  _idsImpuestosDeLinea(linea = {}) {
    let arr = [];
    const raw = linea.impuestos_ids ?? linea.impuestos_json;
    if (Array.isArray(raw)) arr = raw;
    else if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) arr = parsed;
      } catch { /* ignore */ }
    }
    return [...new Set(arr.map(Number).filter(n => Number.isInteger(n) && n > 0))];
  }

  _grupoIvaPorImpuesto(lineas = []) {
    const grupos = new Map();
    for (const l of lineas || []) {
      const monto = round2(l.iva_monto || 0);
      if (!monto) continue;
      let impCfg = null;
      for (const id of this._idsImpuestosDeLinea(l)) {
        const cfg = this.impuestos.findById(id);
        if (cfg && cfg.tipo === TIPOS_IMPUESTO.IVA) { impCfg = cfg; break; }
      }
      if (!impCfg && Number(l.alicuota_iva || 0) > 0) {
        const ali = Number(l.alicuota_iva);
        impCfg = (this.impuestos.findAll({ where: "tipo = 'iva' AND activo != 0" }) || [])
          .find(c => Math.abs(Number(c.alicuota_defecto || 0) - ali) < 0.0001) || null;
      }
      const key = impCfg ? `imp:${impCfg.id}` : `ali:${Number(l.alicuota_iva || 0)}`;
      const prev = grupos.get(key) || { impCfg, monto: 0 };
      prev.monto = round2(prev.monto + monto);
      grupos.set(key, prev);
    }
    return [...grupos.values()].filter(g => g.monto > 0);
  }

  _montoOtrosIncluidosLinea(linea = {}) {
    let total = 0;
    for (const id of this._idsImpuestosDeLinea(linea)) {
      const cfg = this.impuestos.findById(id);
      if (!cfg || cfg.tipo === TIPOS_IMPUESTO.IVA || cfg.tipo === TIPOS_IMPUESTO.RETENCION) continue;
      if (Number(cfg.incluido_en_precio) !== 1) continue;
      const ali = Math.max(0, Number(cfg.alicuota_defecto || 0));
      if (!ali) continue;
      total = round2(total + round2(Number(linea.subtotal || 0) * ali / (100 + ali)));
    }
    return total;
  }

  _netoLineaParaAsiento(linea = {}) {
    return round2(Number(linea.subtotal || 0) - this._montoOtrosIncluidosLinea(linea));
  }

  resolvePlanCuenta(codigoOrId) {
    if (!codigoOrId) return null;
    if (typeof codigoOrId === 'number' || /^\d+$/.test(String(codigoOrId))) {
      return this.planCuentas.findById(Number(codigoOrId));
    }
    return this.planCuentas.query().where('codigo', String(codigoOrId).trim()).get() || null;
  }

  resolveDefaultCuenta(field, fallbackCodigo) {
    let customId = null;
    try {
      customId = getEmpresaConfig()?.[field] || null;
    } catch { customId = null; }
    return (customId ? this.resolvePlanCuenta(customId) : null) || this.resolvePlanCuenta(fallbackCodigo);
  }

  resolveDiario(arg = {}) {
    const { codigo, tipo, caracter } = (typeof arg === 'string' ? { tipo: arg } : arg);
    if (codigo) return this.diarios.query().where('codigo', codigo).get() || null;
    const q = this.diarios.query().where('activo', 1);
    if (tipo) q.where('tipo', tipo);
    if (caracter) q.where('caracter', caracter);
    return q.limit(1).get() || null;
  }

  _assertPeriodoAbierto(fecha, tipoOrigen) {
    if (!fecha || tipoOrigen === 'cierre_ejercicio') return;
    let closed = null;
    try {
      closed = cierreRepo.query()
        .select('id', 'descripcion', 'fecha_desde', 'fecha_hasta')
        .where('estado', ESTADOS_CIERRE_EJERCICIO.CERRADO)
        .where('fecha_desde', '<=', fecha)
        .where('fecha_hasta', '>=', fecha)
        .get();
    } catch { /* En tests unitarios en memoria sin SQLite activo */ }
    if (closed) {
      throw new Error(`El período ${closed.fecha_desde} a ${closed.fecha_hasta} está cerrado (${closed.descripcion || 'Cierre de ejercicio'}).`);
    }
    const periodoMes = String(fecha).slice(0, 7);
    let cerradoMes = null;
    try {
      cerradoMes = cierreMensualRepo.query()
        .where('periodo', periodoMes)
        .where('estado', ESTADOS_CIERRE_EJERCICIO.CERRADO)
        .get();
    } catch { /* En tests unitarios en memoria sin SQLite activo */ }
    if (cerradoMes) {
      throw new Error(`El período ${periodoMes} está cerrado (cierre mensual). Reabrilo para registrar movimientos en ese mes.`);
    }
  }

  /** Flip Borrador → Confirmado con hash-chain (§25), compartido por la creación y por `confirmarAsiento`. */
  _confirmarAsientoInterno(asientoId, { fecha, numero, diario_id, tipo_origen, origen_id, concepto }, normalized) {
    let prev = null;
    try {
      if (typeof this.asientos.query === 'function') {
        prev = this.asientos.query()
          .select('hash_secuencia', 'hash_asiento')
          .where('hash_secuencia', '>', 0)
          .orderBy('hash_secuencia', 'DESC')
          .limit(1)
          .get();
      }
    } catch { prev = null; }
    if (!prev && typeof this.asientos.findAll === 'function') {
      try {
        prev = this.asientos.findAll()
          .filter((r) => Number(r.hash_secuencia || 0) > 0)
          .sort((a, b) => Number(b.hash_secuencia) - Number(a.hash_secuencia))[0] || null;
      } catch { prev = null; }
    }
    const seq = Number(prev?.hash_secuencia || 0) + 1;
    const hash = calcularHashAsiento(
      { fecha, numero, diario_id: diario_id ? Number(diario_id) : null, tipo_origen, origen_id: origen_id ? Number(origen_id) : null, concepto: (concepto || '').trim() },
      normalized,
      prev?.hash_asiento || '',
    );
    this.asientos.update(asientoId, {
      estado: ESTADOS_ASIENTO.CONFIRMADO,
      numero: numero || '',
      hash_secuencia: seq,
      hash_asiento: hash,
      hash_anterior: prev?.hash_asiento || '',
    });
    this._cadenaCache = null;
  }

  createAsiento({
    diario_id = null,
    numero = '',
    fecha,
    tipo_origen = 'manual',
    origen_id = null,
    concepto = '',
    estado = ESTADOS_ASIENTO.CONFIRMADO,
    lineas = [],
  }) {
    this._assertPeriodoAbierto(fecha, tipo_origen);
    if (!Array.isArray(lineas) || lineas.length < 2) {
      throw new Error('Un asiento contable requiere al menos 2 líneas (Debe y Haber)');
    }

    const normalized = [];
    let totalDebe = 0;
    let totalHaber = 0;

    for (const l of lineas) {
      const debe = round2(l.debe);
      const haber = round2(l.haber);
      if (debe < 0 || haber < 0) throw new Error('Los importes de Debe y Haber no pueden ser negativos');
      if (debe > 0 && haber > 0) throw new Error('Una línea contable no puede tener Debe y Haber simultáneamente');
      if (debe === 0 && haber === 0) continue;

      const plan = l.plan_cuenta_id
        ? this.planCuentas.findById(Number(l.plan_cuenta_id))
        : (l.plan_cuenta_codigo ? this.resolvePlanCuenta(l.plan_cuenta_codigo) : null);

      if (plan) {
        if (Number(plan.activo) === 0) {
          throw new Error(`La cuenta contable ${plan.codigo} ${plan.nombre} está inactiva y no puede recibir asientos`);
        }
        if (Number(plan.imputable) === 0) {
          throw new Error(`La cuenta contable ${plan.codigo} ${plan.nombre} es totalizadora y no recibe asientos directos`);
        }
        let tieneHijas = null;
        try {
          tieneHijas = this.planCuentas.query().select('id').where('padre_id', plan.id).limit(1).get();
        } catch { tieneHijas = null; }
        if (tieneHijas) {
          throw new Error(`La cuenta contable ${plan.codigo} ${plan.nombre} tiene subcuentas y no recibe asientos directos`);
        }
      }

      const cuentaNombre = (l.cuenta_contable || (plan ? `${plan.codigo} ${plan.nombre}` : '')).trim();
      if (!cuentaNombre) throw new Error('Cada línea del asiento debe indicar cuenta_contable o plan_cuenta');

      totalDebe = round2(totalDebe + debe);
      totalHaber = round2(totalHaber + haber);
      normalized.push({
        plan_cuenta_id: plan ? plan.id : (l.plan_cuenta_id ? Number(l.plan_cuenta_id) : null),
        cuenta_id: l.cuenta_id ? Number(l.cuenta_id) : null,
        contacto_id: l.contacto_id ? Number(l.contacto_id) : null,
        cuenta_contable: cuentaNombre,
        centro_costo: String(l.centro_costo || '').trim(),
        debe,
        haber,
        moneda_origen: l.moneda_origen ? String(l.moneda_origen).toUpperCase() : 'ARS',
        monto_origen: l.monto_origen !== undefined && l.monto_origen !== null ? round2(l.monto_origen) : null,
        tipo_cambio: Number(l.tipo_cambio || 1) > 0 ? Number(l.tipo_cambio) : 1,
      });
    }

    if (normalized.length < 2) {
      throw new Error('El asiento debe tener al menos 2 líneas con importe mayor a 0');
    }
    if (Math.abs(totalDebe - totalHaber) >= 0.01) {
      throw new Error(`Asiento desbalanceado: Debe (${totalDebe}) != Haber (${totalHaber})`);
    }

    const f = fecha || new Date().toISOString().slice(0, 10);
    const num = (numero || '').trim() || (estado === ESTADOS_ASIENTO.CONFIRMADO ? this.nextNumeroFn('asiento') : '');

    return this.asientos.transaction(() => {
      // Nace Borrador y confirma al final: el trigger de integridad (§25)
      // valida Debe=Haber en la base justo en el flip a Confirmado.
      const asientoId = this.asientos.create({
        diario_id: diario_id ? Number(diario_id) : null,
        numero: num,
        fecha: f,
        estado: ESTADOS_ASIENTO.BORRADOR,
        tipo_origen,
        origen_id: origen_id ? Number(origen_id) : null,
        concepto: (concepto || '').trim(),
      });

      for (const l of normalized) {
        this.lineas.create({ asiento_id: asientoId, ...l });
      }
      if (estado === ESTADOS_ASIENTO.CONFIRMADO) {
        this._confirmarAsientoInterno(asientoId, {
          fecha: f, numero: num, diario_id, tipo_origen, origen_id, concepto,
        }, normalized);
      }
      return asientoId;
    });
  }

  /**
   * Confirma un asiento en Borrador (§32): mismo flip con hash-chain que la
   * creación directa, revalidando período abierto y cuadre. Si es un
   * recurrente con pago automático (§32), crea el pago vinculado sin romper
   * la confirmación si falla (queda `pago_error` legible).
   */
  async confirmarAsiento(id, user = null) {
    const det = this.getAsientoById(Number(id));
    if (!det?.asiento) return null;
    const asiento = det.asiento;
    if (asiento.estado !== ESTADOS_ASIENTO.BORRADOR) {
      throw new Error('Solo se puede confirmar un asiento en Borrador.');
    }
    this._assertPeriodoAbierto(asiento.fecha, asiento.tipo_origen);

    const normalized = (det.lineas || [])
      .map((l) => ({
        plan_cuenta_id: l.plan_cuenta_id ? Number(l.plan_cuenta_id) : null,
        cuenta_id: l.cuenta_id ? Number(l.cuenta_id) : null,
        contacto_id: l.contacto_id ? Number(l.contacto_id) : null,
        cuenta_contable: l.cuenta_contable || '',
        centro_costo: String(l.centro_costo || '').trim(),
        debe: round2(l.debe),
        haber: round2(l.haber),
        moneda_origen: l.moneda_origen ? String(l.moneda_origen).toUpperCase() : 'ARS',
        monto_origen: l.monto_origen !== undefined && l.monto_origen !== null ? round2(l.monto_origen) : null,
        tipo_cambio: Number(l.tipo_cambio || 1) > 0 ? Number(l.tipo_cambio) : 1,
      }))
      .filter((l) => l.debe > 0 || l.haber > 0);
    const totalDebe = round2(normalized.reduce((a, l) => a + l.debe, 0));
    const totalHaber = round2(normalized.reduce((a, l) => a + l.haber, 0));
    if (normalized.length < 2) throw new Error('El asiento debe tener al menos 2 líneas con importe mayor a 0');
    if (Math.abs(totalDebe - totalHaber) >= 0.01) {
      throw new Error(`Asiento desbalanceado: Debe (${totalDebe}) != Haber (${totalHaber})`);
    }

    const numeroFinal = String(asiento.numero || '').trim() || this.nextNumeroFn('asiento');
    this.asientos.transaction(() => {
      this._confirmarAsientoInterno(asiento.id, {
        fecha: asiento.fecha,
        numero: numeroFinal,
        diario_id: asiento.diario_id,
        tipo_origen: asiento.tipo_origen,
        origen_id: asiento.origen_id,
        concepto: asiento.concepto || '',
      }, normalized);
    });

    let pagoId = null;
    let pagoError = null;
    try {
      const pago = await this._pagoAutomaticoRecurrente({ ...asiento, numero: numeroFinal }, normalized, user);
      pagoId = pago?.pago_id || null;
    } catch (err) {
      pagoError = String(err?.message || err);
    }
    return { id: asiento.id, numero: numeroFinal, estado: ESTADOS_ASIENTO.CONFIRMADO, pago_id: pagoId, pago_error: pagoError };
  }

  async _pagoAutomaticoRecurrente(asiento, lineasNormalizadas, user = null) {
    if (String(asiento.tipo_origen || '') !== 'recurrente') return null;
    const tpl = asiento.origen_id ? this.recurrentes.findById(Number(asiento.origen_id)) : null;
    if (!tpl || Number(tpl.paga_automaticamente) !== 1) return null;
    if (!Number(tpl.cuenta_tesoreria_id)) {
      throw new Error('La plantilla tiene pago automático pero no tiene cuenta de tesorería de origen.');
    }
    const marcador = `Pago automático recurrente asiento:${asiento.id}`;
    const previo = this.pagos.query().where('observaciones', 'LIKE', `%${marcador}%`).get();
    if (previo) return { pago_id: previo.id, existente: true };

    const creditosPasivo = (lineasNormalizadas || []).filter((l) => {
      if (!(Number(l.haber || 0) > 0) || !l.plan_cuenta_id) return false;
      const plan = this.planCuentas.findById(Number(l.plan_cuenta_id));
      return plan && plan.tipo === TIPOS_PLAN_CUENTA.PASIVO;
    });
    const cuentasPasivo = [...new Set(creditosPasivo.map((l) => Number(l.plan_cuenta_id)))];
    if (cuentasPasivo.length !== 1) {
      throw new Error('El pago automático necesita una única cuenta por pagar acreditada en el asiento.');
    }
    const monto = round2((lineasNormalizadas || []).reduce((a, l) => a + Number(l.debe || 0), 0));
    if (!(monto > 0)) throw new Error('El asiento recurrente no tiene importe para pagar.');
    const contactoId = creditosPasivo.find((l) => l.contacto_id)?.contacto_id || null;

    const mod = await import('../../tesoreria/services/pagosService.js');
    const pagoId = mod.defaultPagosService.createPago({
      fecha: asiento.fecha,
      contacto_id: contactoId,
      plan_cuenta_id: cuentasPasivo[0],
      categoria_gasto: 'Recurrentes',
      concepto: asiento.concepto || tpl.nombre || tpl.concepto || '',
      observaciones: `${marcador} (plantilla #${tpl.id})`,
      lineas: [{
        cuenta_id: Number(tpl.cuenta_tesoreria_id),
        metodo: String(tpl.metodo_pago || 'Transferencia').trim() || 'Transferencia',
        monto,
      }],
    }, user);
    return { pago_id: pagoId };
  }

  revertirAsiento(id, { fecha, motivo } = {}) {
    const orig = this.getAsientoById(id);
    if (!orig) throw new Error('Asiento no encontrado');
    if (orig.asiento.estado !== ESTADOS_ASIENTO.CONFIRMADO) {
      throw new Error('Solo se pueden revertir asientos en estado Confirmado');
    }

    const revLineas = orig.lineas.map(l => ({
      plan_cuenta_id: l.plan_cuenta_id,
      cuenta_id: l.cuenta_id,
      contacto_id: l.contacto_id,
      cuenta_contable: l.cuenta_contable,
      debe: l.haber,
      haber: l.debe,
    }));

    return this.asientos.transaction(() => {
      const contraId = this.createAsiento({
        diario_id: orig.asiento.diario_id,
        fecha: fecha || new Date().toISOString().slice(0, 10),
        tipo_origen: 'reversion',
        origen_id: orig.asiento.id,
        concepto: motivo || `Reversión de ${orig.asiento.numero || `Asiento #${orig.asiento.id}`}`,
        estado: ESTADOS_ASIENTO.CONFIRMADO,
        lineas: revLineas,
      });

      this.asientos.update(orig.asiento.id, {
        estado: ESTADOS_ASIENTO.REVERTIDO,
        asiento_reversion_id: contraId,
      });

      return contraId;
    });
  }

  /**
   * Verifica el hash-chain de asientos cerrados (§25). Los asientos previos
   * a la cadena (sin hash_secuencia) se cuentan como legado, no como rotura.
   * Con caché corto (30 s) para poder correr en el estado operativo.
   */
  verificarCadenaHash({ usarCache = true } = {}) {
    if (usarCache && this._cadenaCache && Date.now() - this._cadenaCache.at < 30000) {
      return this._cadenaCache.resultado;
    }
    const filas = this.asientos.query()
      .where('hash_secuencia', '>', 0)
      .orderBy('hash_secuencia', 'ASC')
      .all();
    const legacy = this.asientos.query()
      .whereIn('estado', [ESTADOS_ASIENTO.CONFIRMADO, ESTADOS_ASIENTO.REVERTIDO])
      .where('hash_secuencia', 'IS', null)
      .count();
    const conLineas = filas.map((a) => ({
      ...a,
      lineas: this.lineas.findWhere({ asiento_id: Number(a.id) }, { orderBy: 'id ASC' }),
    }));
    const resultado = { ...verificarCadenaFilas(conLineas), legacy };
    this._cadenaCache = { at: Date.now(), resultado };
    return resultado;
  }

  /**
   * Costo unitario de valuación de una línea de operación de stock: el
   * mismo criterio que el CMV de entregas (lote con costo manda; si no, el
   * costo del producto; con método promedio, el costo promedio). El costo
   * informado en la línea (recepción de compra) manda sobre el lote, que
   * puede haberse ponderado después.
   */
  costoUnitarioValuacionLinea(linea = {}) {
    const pid = Number(linea.producto_id || 0);
    const prod = pid > 0 ? this.productos.findById(pid) : null;
    const metodoPromedio = getEmpresaConfig()?.metodo_valuacion_inventario === 'promedio';
    if (metodoPromedio && prod) {
      return Number(prod.costo_promedio || 0) > 0 ? Number(prod.costo_promedio) : Number(prod.costo || 0);
    }
    if (Number(linea.costo_unitario || 0) > 0) return Number(linea.costo_unitario);
    if (linea.lote_id) {
      const loteCosto = Number(this.lotes.findById(Number(linea.lote_id))?.costo_unitario || 0);
      if (loteCosto > 0) return loteCosto;
    }
    return Number(prod?.costo || 0);
  }

  /**
   * Asiento de valuación de stock (§29): la recepción debita Bienes de
   * Cambio contra la cuenta de Compras (que es donde la factura la cargó
   * como gasto), la devolución a proveedor la revierte y el ajuste de
   * ingreso/egreso sigue el mismo puente. La entrega de venta NO pasa por
   * acá: la cubre el asiento de CMV. Idempotente por operación.
   */
  generarAsientoValuacionStock({ operacion, montoEntradas = 0, montoSalidas = 0 } = {}) {
    const opId = Number(operacion?.id || 0);
    if (!opId) return null;
    const entradas = round2(montoEntradas);
    const salidas = round2(montoSalidas);
    if (entradas <= 0 && salidas <= 0) return null;

    const existente = this.asientos.query()
      .select('id')
      .where('tipo_origen', 'valuacion_stock')
      .where('origen_id', opId)
      .where('estado', ESTADOS_ASIENTO.CONFIRMADO)
      .get();
    if (existente) return existente.id;

    const ctaBienes = this.resolveDefaultCuenta('cta_mercaderias_id', '1.1.06');
    const ctaCompras = this.resolveDefaultCuenta('cta_compras_id', '5.1.01');
    if (!ctaBienes || !ctaCompras) return null;

    const lineas = [];
    if (entradas > 0) {
      lineas.push(
        { plan_cuenta_id: ctaBienes.id, cuenta_contable: `${ctaBienes.codigo} ${ctaBienes.nombre}`, debe: entradas, haber: 0 },
        { plan_cuenta_id: ctaCompras.id, cuenta_contable: `${ctaCompras.codigo} ${ctaCompras.nombre}`, debe: 0, haber: entradas },
      );
    }
    if (salidas > 0) {
      lineas.push(
        { plan_cuenta_id: ctaCompras.id, cuenta_contable: `${ctaCompras.codigo} ${ctaCompras.nombre}`, debe: salidas, haber: 0 },
        { plan_cuenta_id: ctaBienes.id, cuenta_contable: `${ctaBienes.codigo} ${ctaBienes.nombre}`, debe: 0, haber: salidas },
      );
    }

    return this.createAsiento({
      fecha: operacion.fecha || new Date().toISOString().slice(0, 10),
      tipo_origen: 'valuacion_stock',
      origen_id: opId,
      concepto: `Valuación de stock ${operacion.numero || `#${opId}`} (${operacion.tipo || ''})`.trim(),
      estado: ESTADOS_ASIENTO.CONFIRMADO,
      lineas,
    });
  }

  listAsientos({ diario_id, estado, desde, hasta, pagination = null } = {}) {
    const q = this.asientos.query('a')
      .select('a.*', "COALESCE(d.nombre, '') as diario_nombre", "COALESCE(d.codigo, '') as diario_codigo")
      .leftJoin('diarios', 'd', 'd.id', 'a.diario_id');
    if (diario_id) q.where('a.diario_id', Number(diario_id));
    if (estado) q.where('a.estado', estado);
    if (desde) q.where('a.fecha', '>=', desde);
    if (hasta) q.where('a.fecha', '<=', hasta);
    q.orderBy('a.fecha', 'DESC').orderBy('a.id', 'DESC');

    const attachLineas = (rows) => rows.map(a => ({
      ...a,
      lineas: this.lineas.findWhere({ asiento_id: Number(a.id) }, { orderBy: 'id ASC' }),
    }));

    if (pagination) {
      q.searchWhere(['a.numero', 'a.concepto', 'd.nombre', 'd.codigo'], pagination.search);
      const pageRes = q.paginate({
        ...pagination,
        allowedSortCols: { fecha: 'a.fecha', numero: 'a.numero', estado: 'a.estado', concepto: 'a.concepto', id: 'a.id' },
      });
      return { ...pageRes, items: attachLineas(pageRes.items) };
    }
    return attachLineas(q.all());
  }

  getAsientoById(id) {
    const asiento = this.asientos.findById(id);
    if (!asiento) return null;
    const diario = asiento.diario_id ? this.diarios.findById(asiento.diario_id) : null;
    const lineas = this.lineas.findWhere({ asiento_id: Number(id) }, { orderBy: 'id ASC' }).map(l => {
      const plan = l.plan_cuenta_id ? this.planCuentas.findById(l.plan_cuenta_id) : null;
      const ctaTes = l.cuenta_id ? this.cuentas.findById(l.cuenta_id) : null;
      return {
        ...l,
        plan_cuenta_codigo: plan?.codigo || '',
        plan_cuenta_nombre: plan?.nombre || '',
        cuenta_tesoreria_nombre: ctaTes?.nombre || '',
      };
    });
    return {
      asiento: { ...asiento, diario_codigo: diario?.codigo || '', diario_nombre: diario?.nombre || '' },
      lineas,
    };
  }

  /**
   * Aserciones de balance declarativas (§29): verifican en runtime que el
   * libro cuadra (por asiento y por período) y que los saldos configurados
   * en `empresa_config.invariantes_saldo_json` cumplen su condición.
   * Formato de aserción: { cuenta_codigo, tipo: 'min'|'max'|'igual', valor }.
   * El saldo se expresa en su naturaleza (deudor: debe−haber; acreedor:
   * haber−debe).
   */
  verificarInvariantesContables({ desde = null, hasta = null } = {}) {
    const chequeos = [];
    const estadosValidos = [ESTADOS_ASIENTO.CONFIRMADO, ESTADOS_ASIENTO.REVERTIDO];

    const porAsiento = this.lineas.query('l')
      .select('l.asiento_id', 'SUM(l.debe) AS debe', 'SUM(l.haber) AS haber')
      .innerJoin('asientos', 'a', 'a.id', 'l.asiento_id')
      .whereIn('a.estado', estadosValidos)
      .groupBy('l.asiento_id')
      .all();
    const descuadrados = porAsiento.filter((r) => Math.abs(Number(r.debe) - Number(r.haber)) > 0.005);
    chequeos.push({
      codigo: 'asientos_balanceados',
      ok: descuadrados.length === 0,
      detalle: descuadrados.length ? `${descuadrados.length} asiento(s) descuadrado(s)` : 'Todos los asientos cuadran Debe = Haber',
    });

    const qbPeriodo = this.lineas.query('l')
      .select('COALESCE(SUM(l.debe), 0) AS debe', 'COALESCE(SUM(l.haber), 0) AS haber')
      .innerJoin('asientos', 'a', 'a.id', 'l.asiento_id')
      .whereIn('a.estado', estadosValidos);
    if (desde) qbPeriodo.where('a.fecha', '>=', String(desde).slice(0, 10));
    if (hasta) qbPeriodo.where('a.fecha', '<=', String(hasta).slice(0, 10));
    const tot = qbPeriodo.get() || { debe: 0, haber: 0 };
    chequeos.push({
      codigo: 'periodo_balanceado',
      ok: Math.abs(Number(tot.debe) - Number(tot.haber)) <= 0.005,
      detalle: `Debe ${round2(tot.debe)} = Haber ${round2(tot.haber)}`,
    });

    let cfgAserciones = [];
    try {
      const raw = getEmpresaConfig()?.invariantes_saldo_json;
      cfgAserciones = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(cfgAserciones)) cfgAserciones = [];
    } catch { cfgAserciones = []; }

    // Stock: subdiario de movimientos valorizados contra el mayor de Bienes
    // de Cambio (§29). El signo se deriva de las ubicaciones (entra a un
    // depósito propio suma, sale resta, traslado interno netea) y el costo
    // espeja el criterio del CMV (lote > 0 manda; si no, costo del producto;
    // con método promedio, el costo promedio). Las recepciones históricas
    // sin asiento de valuación dejan la brecha visible en el detalle.
    try {
      const movRepo = new BaseRepository({ model: MODELS.movimientos_stock });
      const metodoPromedio = getEmpresaConfig()?.metodo_valuacion_inventario === 'promedio';
      const costoExpr = metodoPromedio
        ? 'COALESCE(NULLIF(p.costo_promedio, 0), p.costo, 0)'
        : 'CASE WHEN l.costo_unitario > 0 THEN l.costo_unitario ELSE COALESCE(p.costo, 0) END';
      const signoExpr = "(CASE WHEN ud.tipo IN ('interna', 'dedicada') THEN 1 ELSE 0 END"
        + " - CASE WHEN uo.tipo IN ('interna', 'dedicada') THEN 1 ELSE 0 END)";
      const sub = movRepo.query('m')
        .select(
          `COALESCE(SUM(${signoExpr} * ABS(m.cantidad) * ${costoExpr}), 0) AS valorizado`,
          'COUNT(*) AS total',
          `COALESCE(SUM(CASE WHEN ${signoExpr} <> 0 AND ${costoExpr} = 0 THEN 1 ELSE 0 END), 0) AS sin_costo`,
        )
        .leftJoin('lotes', 'l', 'l.id', 'm.lote_id')
        .leftJoin('productos', 'p', 'p.id', 'm.producto_id')
        .leftJoin('ubicaciones', 'uo', 'uo.id', 'm.ubicacion_origen_id')
        .leftJoin('ubicaciones', 'ud', 'ud.id', 'm.ubicacion_destino_id')
        .get() || {};
      const planBienes = this.resolveDefaultCuenta('cta_mercaderias_id', '1.1.06');
      let saldoBienes = null;
      if (planBienes) {
        const filaSaldo = this.lineas.query('l')
          .select('COALESCE(SUM(l.debe - l.haber), 0) AS saldo')
          .innerJoin('asientos', 'a3', 'a3.id', 'l.asiento_id')
          .where('l.plan_cuenta_id', planBienes.id)
          .whereIn('a3.estado', estadosValidos)
          .get();
        saldoBienes = round2(filaSaldo?.saldo || 0);
      }
      const valorizado = round2(sub.valorizado || 0);
      chequeos.push({
        codigo: 'stock_vs_mayor',
        ok: saldoBienes !== null && Math.abs(valorizado - saldoBienes) <= 0.01,
        detalle: `Subdiario valorizado ${valorizado} vs mayor Bienes de Cambio ${saldoBienes === null ? '(sin cuenta 1.1.06)' : saldoBienes} (${sub.sin_costo || 0} mov. sin costo)`,
      });
    } catch (err) {
      chequeos.push({ codigo: 'stock_vs_mayor', ok: false, detalle: String(err?.message || err) });
    }

    // Arrastre de cierre: ningún asiento posterior al cierre de ejercicio
    // puede caer dentro del rango cerrado (salvo el propio asiento de cierre
    // y las reversiones, que postean en fecha abierta).
    try {
      const ultimoCierre = cierreRepo.query()
        .where('estado', ESTADOS_CIERRE_EJERCICIO.CERRADO)
        .orderBy('fecha_hasta', 'DESC')
        .get();
      if (!ultimoCierre) {
        chequeos.push({ codigo: 'arrastre_cierre', ok: true, detalle: 'Sin cierre de ejercicio registrado' });
      } else {
        const posteriores = this.asientos.query()
          .where('fecha', '>=', ultimoCierre.fecha_desde)
          .where('fecha', '<=', ultimoCierre.fecha_hasta)
          .whereNotIn('tipo_origen', ['cierre_ejercicio', 'reversion'])
          .where('created_at', '>', ultimoCierre.created_at)
          .count();
        chequeos.push({
          codigo: 'arrastre_cierre',
          ok: posteriores === 0,
          detalle: posteriores === 0
            ? `Cierre ${ultimoCierre.fecha_desde}/${ultimoCierre.fecha_hasta} sin posteos posteriores en el rango`
            : `${posteriores} asiento(s) posteado(s) en el rango tras el cierre`,
        });
      }
    } catch (err) {
      chequeos.push({ codigo: 'arrastre_cierre', ok: false, detalle: String(err?.message || err) });
    }

    // Arrastre formal (§25): con dos cierres de ejercicio, las cuentas de
    // resultado llegan al inicio del último ejercicio en cero (la
    // refundición anterior las cerró) y Resultado del Ejercicio acumula
    // exactamente el resultado del cierre anterior: el saldo inicial del
    // ejercicio ES el cierre anterior, verificado y no solo implícito.
    try {
      const cierres = cierreRepo.query()
        .where('estado', ESTADOS_CIERRE_EJERCICIO.CERRADO)
        .orderBy('fecha_hasta', 'DESC')
        .orderBy('id', 'DESC')
        .limit(2)
        .all();
      if (cierres.length < 2) {
        chequeos.push({ codigo: 'arrastre_saldo_inicial', ok: true, detalle: 'Menos de dos cierres de ejercicio: nada que arrastrar todavía' });
      } else {
        const [actual, anterior] = cierres;
        const filasRes = this.lineas.query('al')
          .select('al.plan_cuenta_id', 'COALESCE(SUM(al.debe - al.haber), 0) AS saldo')
          .innerJoin('asientos', 'ax', 'ax.id', 'al.asiento_id')
          .innerJoin('plan_cuentas', 'pcx', 'pcx.id', 'al.plan_cuenta_id')
          .whereIn('ax.estado', estadosValidos)
          .whereIn('pcx.tipo', [TIPOS_PLAN_CUENTA.INGRESO, TIPOS_PLAN_CUENTA.EGRESO])
          .where('ax.fecha', '<', String(actual.fecha_desde).slice(0, 10))
          .groupBy('al.plan_cuenta_id')
          .all();
        const conSaldo = filasRes.filter((r) => Math.abs(Number(r.saldo || 0)) > 0.01);
        let okArrastre = conSaldo.length === 0;
        let detalleArrastre = okArrastre
          ? `Resultados en cero al ${actual.fecha_desde} (refundición del cierre ${anterior.fecha_desde}/${anterior.fecha_hasta})`
          : `${conSaldo.length} cuenta(s) de resultado con saldo previo al ejercicio ${actual.fecha_desde}`;
        const planResultado = this.planCuentas.query().where('codigo', '3.2.01').get();
        if (planResultado) {
          const filaRes = this.lineas.query('lr')
            .select('COALESCE(SUM(lr.haber - lr.debe), 0) AS saldo')
            .innerJoin('asientos', 'ar', 'ar.id', 'lr.asiento_id')
            .where('lr.plan_cuenta_id', planResultado.id)
            .whereIn('ar.estado', estadosValidos)
            .where('ar.fecha', '<', String(actual.fecha_desde).slice(0, 10))
            .get();
          const saldoResultado = round2(filaRes?.saldo || 0);
          const esperado = round2(anterior.resultado_neto || 0);
          if (Math.abs(saldoResultado - esperado) > 0.01) okArrastre = false;
          detalleArrastre += `; Resultado del Ejercicio previo ${saldoResultado} vs cierre anterior ${esperado}`;
        }
        chequeos.push({ codigo: 'arrastre_saldo_inicial', ok: okArrastre, detalle: detalleArrastre });
      }
    } catch (err) {
      chequeos.push({ codigo: 'arrastre_saldo_inicial', ok: false, detalle: String(err?.message || err) });
    }

    // Hash-chain de asientos cerrados (§25): alterar cualquier contenido
    // histórico rompe la cadena y se detecta acá.
    try {
      const cadena = this.verificarCadenaHash();
      chequeos.push({
        codigo: 'cadena_hash',
        ok: cadena.ok,
        detalle: cadena.ok
          ? `${cadena.detalle}${cadena.legacy ? ` (${cadena.legacy} asiento(s) legado(s) sin hash)` : ''}`
          : `Cadena rota en secuencia ${cadena.roto_en}: ${cadena.detalle}`,
      });
    } catch (err) {
      chequeos.push({ codigo: 'cadena_hash', ok: false, detalle: String(err?.message || err) });
    }

    const aserciones = cfgAserciones.map((a) => {
      const codigo = String(a?.cuenta_codigo || '').trim();
      const plan = codigo ? this.planCuentas.query().where('codigo', codigo).get() : null;
      if (!plan) return { cuenta_codigo: codigo, tipo: a?.tipo, ok: false, detalle: 'Cuenta inexistente' };
      const qbSaldo = this.lineas.query('l')
        .select('COALESCE(SUM(l.debe - l.haber), 0) AS saldo')
        .innerJoin('asientos', 'a2', 'a2.id', 'l.asiento_id')
        .where('l.plan_cuenta_id', plan.id)
        .whereIn('a2.estado', estadosValidos);
      if (desde) qbSaldo.where('a2.fecha', '>=', String(desde).slice(0, 10));
      if (hasta) qbSaldo.where('a2.fecha', '<=', String(hasta).slice(0, 10));
      const firmado = Number(qbSaldo.get()?.saldo || 0);
      const saldo = plan.naturaleza === NATURALEZAS_CUENTA.ACREEDORA ? round2(-firmado) : round2(firmado);
      const valor = Number(a?.valor || 0);
      const tipo = String(a?.tipo || 'min');
      const ok = tipo === 'max' ? saldo <= valor + 0.005 : tipo === 'igual' ? Math.abs(saldo - valor) <= 0.005 : saldo >= valor - 0.005;
      return { cuenta_codigo: codigo, tipo, valor, saldo, ok, detalle: ok ? 'cumple' : `saldo ${saldo} fuera de ${tipo} ${valor}` };
    });

    return {
      ok: chequeos.every((c) => c.ok) && aserciones.every((a) => a.ok),
      desde: desde || null,
      hasta: hasta || null,
      chequeos,
      aserciones,
    };
  }

  /** Libro diario en texto plano legible y exportable (§29): un asiento por bloque, contra el mayor. */
  generarDiarioLegible({ desde = null, hasta = null } = {}) {
    const qb = this.asientos.query()
      .whereIn('estado', [ESTADOS_ASIENTO.CONFIRMADO, ESTADOS_ASIENTO.REVERTIDO])
      .orderBy('fecha', 'ASC')
      .orderBy('id', 'ASC');
    if (desde) qb.where('fecha', '>=', String(desde).slice(0, 10));
    if (hasta) qb.where('fecha', '<=', String(hasta).slice(0, 10));
    const filas = qb.all();
    const lineasTxt = [
      '; Libro diario — Vagnora ERP',
      `; Período: ${desde || 'inicio'} a ${hasta || 'hoy'} | Asientos: ${filas.length} | Generado: ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`,
      '',
    ];
    try {
      const cadena = this.verificarCadenaHash({ usarCache: false });
      lineasTxt.push(`; Cadena hash (§25): ${cadena.ok ? 'verificada' : `ROTA en secuencia ${cadena.roto_en}`} — ${cadena.total} asiento(s) encadenado(s)${cadena.legacy ? `, ${cadena.legacy} legado(s) sin hash` : ''}`);
      lineasTxt.push('');
    } catch { /* el diario sale igual; la cadena se verifica por la API de invariantes */ }
    let totalDebe = 0;
    let totalHaber = 0;
    for (const a of filas) {
      const titulo = String(a.concepto || a.tipo_origen || '').trim();
      lineasTxt.push(`${a.fecha} * ${titulo}  ; asiento #${a.id}${a.numero ? ` ${a.numero}` : ''} [${a.estado}]`);
      const lineasAsiento = this.lineas.findWhere({ asiento_id: Number(a.id) }, { orderBy: 'id ASC' });
      for (const l of lineasAsiento) {
        totalDebe = round2(totalDebe + Number(l.debe || 0));
        totalHaber = round2(totalHaber + Number(l.haber || 0));
        const cuenta = String(l.cuenta_contable || '').padEnd(44);
        const debeTxt = Number(l.debe) ? Number(l.debe).toFixed(2).padStart(12) : ' '.repeat(12);
        const haberTxt = Number(l.haber) ? Number(l.haber).toFixed(2).padStart(12) : ' '.repeat(12);
        lineasTxt.push(`    ${cuenta} ${debeTxt} ${haberTxt}`.trimEnd());
      }
      lineasTxt.push('');
    }
    lineasTxt.push(`; Total Debe: ${totalDebe.toFixed(2)}  Haber: ${totalHaber.toFixed(2)}  (${Math.abs(totalDebe - totalHaber) <= 0.005 ? 'cuadra' : 'DESCUADRADO'})`);
    return lineasTxt.join('\n') + '\n';
  }

  _normalizarLineasRecurrente(lineas) {
    if (!Array.isArray(lineas) || lineas.length < 2) throw new Error('La plantilla recurrente necesita al menos 2 líneas.');
    let td = 0;
    let th = 0;
    const norm = lineas.map((l) => {
      const debe = round2(l?.debe);
      const haber = round2(l?.haber);
      if (debe < 0 || haber < 0) throw new Error('Los importes recurrentes no pueden ser negativos');
      if (debe > 0 && haber > 0) throw new Error('Una línea recurrente no puede tener Debe y Haber simultáneamente');
      td = round2(td + debe);
      th = round2(th + haber);
      return {
        plan_cuenta_id: l?.plan_cuenta_id ? Number(l.plan_cuenta_id) : null,
        plan_cuenta_codigo: l?.plan_cuenta_codigo ? String(l.plan_cuenta_codigo) : undefined,
        cuenta_contable: String(l?.cuenta_contable || '').trim(),
        centro_costo: String(l?.centro_costo || '').trim(),
        debe,
        haber,
      };
    });
    if (Math.abs(td - th) >= 0.01) throw new Error(`La plantilla recurrente está desbalanceada: Debe (${td}) != Haber (${th})`);
    return norm;
  }

  /**
   * Espejo en Tesorería (§29→flujo): cada plantilla recurrente genera su
   * proyección de flujo de caja vinculada (`plantilla_recurrente_id`), así
   * el gasto fijo se devenga en Contabilidad (borrador mensual) y se
   * anticipa en caja (proyección) sin cargarlo dos veces. Nunca lanza:
   * si el espejo falla, la plantilla igual queda guardada.
   */
  _sincronizarProyeccionRecurrente(filaPlantilla, lineas = null) {
    try {
      if (!filaPlantilla?.id || !this.proyecciones) return null;
      const lineasNorm = Array.isArray(lineas) && lineas.length
        ? lineas
        : safeParseJson(filaPlantilla.lineas_json, []);
      const totalDebe = round2(lineasNorm.reduce((s, l) => s + Number(l.debe || 0), 0));
      const totalHaber = round2(lineasNorm.reduce((s, l) => s + Number(l.haber || 0), 0));
      const monto = Math.max(totalDebe, totalHaber);
      if (monto <= 0) return null;
      const primeraConMonto = lineasNorm.find((l) => Number(l.debe || 0) > 0 || Number(l.haber || 0) > 0);
      const esEgreso = !primeraConMonto || Number(primeraConMonto.debe || 0) > 0;
      const lineaCaja = lineasNorm.find((l) => l.cuenta_id && Number(l.haber || 0) > 0)
        || lineasNorm.find((l) => l.cuenta_id && Number(l.debe || 0) > 0)
        || null;
      const lineaDebe = lineasNorm.find((l) => Number(l.debe || 0) > 0) || lineasNorm[0] || null;
      const hoy = new Date();
      const ultimoDiaMes = (anho, mes) => new Date(anho, mes + 1, 0).getDate();
      const diaPlantilla = Math.min(Math.max(1, Math.trunc(Number(filaPlantilla.dia_mes) || 1)), ultimoDiaMes(hoy.getFullYear(), hoy.getMonth()));
      const esteMes = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(diaPlantilla).padStart(2, '0')}`;
      const prox = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 1);
      const fechaInicio = esteMes >= hoy.toISOString().slice(0, 10)
        ? esteMes
        : `${prox.getFullYear()}-${String(prox.getMonth() + 1).padStart(2, '0')}-${String(Math.min(diaPlantilla, ultimoDiaMes(prox.getFullYear(), prox.getMonth()))).padStart(2, '0')}`;
      const payload = {
        concepto: filaPlantilla.nombre,
        tipo: esEgreso ? 'egreso' : 'ingreso',
        categoria: lineaDebe?.centro_costo || 'Servicios',
        plan_cuenta_id: lineaDebe?.plan_cuenta_id ? Number(lineaDebe.plan_cuenta_id) : null,
        cuenta_id: lineaCaja?.cuenta_id ? Number(lineaCaja.cuenta_id) : null,
        monto,
        frecuencia: FRECUENCIAS_FLUJO.MENSUAL,
        fecha_inicio: fechaInicio,
        fecha_fin: '',
        activo: Number(filaPlantilla.activo) !== 0 ? 1 : 0,
        observaciones: `Espejo de plantilla recurrente #${filaPlantilla.id} (devenga en Contabilidad; esto solo anticipa caja)`,
        plantilla_recurrente_id: Number(filaPlantilla.id),
      };
      const existente = this.proyecciones.query().where('plantilla_recurrente_id', Number(filaPlantilla.id)).get();
      if (existente) {
        this.proyecciones.update(existente.id, payload);
        return existente.id;
      }
      return this.proyecciones.create(payload);
    } catch {
      return null;
    }
  }

  _payloadPagoRecurrente(body = {}, actual = {}) {
    const paga = body.paga_automaticamente !== undefined
      ? (Number(body.paga_automaticamente) ? 1 : 0)
      : Number(actual.paga_automaticamente || 0);
    const cuentaTesoreriaId = body.cuenta_tesoreria_id !== undefined && body.cuenta_tesoreria_id !== null && body.cuenta_tesoreria_id !== ''
      ? Number(body.cuenta_tesoreria_id)
      : (actual.cuenta_tesoreria_id ? Number(actual.cuenta_tesoreria_id) : null);
    const metodoPago = String(body.metodo_pago ?? actual.metodo_pago ?? 'Transferencia').trim() || 'Transferencia';
    if (paga) {
      if (!cuentaTesoreriaId) throw new Error('Con pago automático indicá la cuenta de tesorería de origen.');
      const cta = this.cuentas.findById(cuentaTesoreriaId);
      if (!cta) throw new Error('La cuenta de tesorería indicada no existe.');
      if (Number(cta.activa) === 0) throw new Error('La cuenta de tesorería indicada está inactiva.');
    }
    return { paga_automaticamente: paga, cuenta_tesoreria_id: cuentaTesoreriaId, metodo_pago: metodoPago };
  }

  crearRecurrente(body = {}, user = null) {
    const nombre = String(body.nombre || '').trim();
    if (!nombre) throw new Error('La plantilla recurrente necesita un nombre.');
    const diaMes = Math.min(31, Math.max(1, Math.trunc(Number(body.dia_mes) || 1)));
    const lineas = this._normalizarLineasRecurrente(body.lineas);
    const id = this.recurrentes.create({
      nombre,
      dia_mes: diaMes,
      concepto: String(body.concepto || nombre).trim(),
      lineas_json: JSON.stringify(lineas),
      activo: body.activo !== undefined ? (Number(body.activo) ? 1 : 0) : 1,
      ultimo_periodo: '',
      ...this._payloadPagoRecurrente(body || {}),
    }, user);
    const creada = this.recurrentes.findById(id);
    this._sincronizarProyeccionRecurrente(creada, lineas);
    return creada;
  }

  listarRecurrentes() {
    return this.recurrentes.query().orderBy('id', 'ASC').all()
      .map((r) => ({ ...r, lineas: safeParseJson(r.lineas_json, []) }));
  }

  actualizarRecurrente(id, body = {}, user = null) {
    const actual = this.recurrentes.findById(Number(id));
    if (!actual) return null;
    const patch = {};
    if (body.nombre !== undefined) patch.nombre = String(body.nombre || '').trim();
    if (body.dia_mes !== undefined) patch.dia_mes = Math.min(31, Math.max(1, Math.trunc(Number(body.dia_mes) || 1)));
    if (body.concepto !== undefined) patch.concepto = String(body.concepto || '').trim();
    if (body.lineas !== undefined) patch.lineas_json = JSON.stringify(this._normalizarLineasRecurrente(body.lineas));
    if (body.activo !== undefined) patch.activo = Number(body.activo) ? 1 : 0;
    Object.assign(patch, this._payloadPagoRecurrente(body || {}, actual));
    this.recurrentes.update(actual.id, patch, user);
    const actualizada = this.recurrentes.findById(actual.id);
    this._sincronizarProyeccionRecurrente(actualizada);
    return actualizada;
  }

  eliminarRecurrente(id, user = null) {
    const actual = this.recurrentes.findById(Number(id));
    if (!actual) return false;
    if (Number(actual.activo) !== 0) this.recurrentes.update(actual.id, { activo: 0 }, user);
    this._sincronizarProyeccionRecurrente(this.recurrentes.findById(actual.id));
    return true;
  }

  /**
   * Genera los asientos recurrentes vencidos del mes en Borrador (revisables
   * antes de confirmar). Idempotente por período vía `ultimo_periodo`.
   */
  generarAsientosRecurrentes({ hoy = new Date() } = {}) {
    const fechaHoy = hoy instanceof Date ? hoy : new Date(hoy);
    const periodo = `${fechaHoy.getFullYear()}-${String(fechaHoy.getMonth() + 1).padStart(2, '0')}`;
    const diaHoy = fechaHoy.getDate();
    const templates = this.recurrentes.query().where('activo', 1).all();
    const generados = [];
    const errores = [];
    let omitidos = 0;
    for (const tpl of templates) {
      if (tpl.ultimo_periodo === periodo) { omitidos += 1; continue; }
      const ultimoDia = new Date(fechaHoy.getFullYear(), fechaHoy.getMonth() + 1, 0).getDate();
      const dia = Math.min(Math.max(1, Math.trunc(Number(tpl.dia_mes) || 1)), ultimoDia);
      if (diaHoy < dia) { omitidos += 1; continue; }
      try {
        const lineasTpl = safeParseJson(tpl.lineas_json, []);
        const id = this.createAsiento({
          fecha: `${periodo}-${String(dia).padStart(2, '0')}`,
          tipo_origen: 'recurrente',
          origen_id: tpl.id,
          concepto: tpl.concepto || tpl.nombre,
          estado: ESTADOS_ASIENTO.BORRADOR,
          lineas: lineasTpl,
        });
        this.recurrentes.update(tpl.id, { ultimo_periodo: periodo });
        generados.push(id);
      } catch (err) {
        errores.push({ id: tpl.id, nombre: tpl.nombre, error: String(err?.message || err) });
      }
    }
    return { generados, omitidos, errores, periodo };
  }

  /**
   * Mayor por dimensión (§29): contacto, centro de costo, cuenta de
   * tesorería o cuenta del plan, sin consultas especiales por módulo.
   */
  getMayorPorDimension({ dimension = 'centro_costo', desde = null, hasta = null } = {}) {
    const dimensiones = {
      centro_costo: "COALESCE(NULLIF(TRIM(l.centro_costo), ''), 'Sin asignar')",
      contacto_id: 'l.contacto_id',
      cuenta_tesoreria: 'l.cuenta_id',
      plan_cuenta: 'l.plan_cuenta_id',
    };
    const expr = dimensiones[String(dimension || '')];
    if (!expr) throw new Error(`Dimensión no soportada: ${dimension}. Usá centro_costo, contacto_id, cuenta_tesoreria o plan_cuenta.`);
    const q = this.lineas.query('l')
      .select(`${expr} AS dimension`, 'COALESCE(SUM(l.debe), 0) AS total_debe', 'COALESCE(SUM(l.haber), 0) AS total_haber')
      .innerJoin('asientos', 'a', 'a.id', 'l.asiento_id')
      .whereIn('a.estado', [ESTADOS_ASIENTO.CONFIRMADO, ESTADOS_ASIENTO.REVERTIDO]);
    if (desde) q.where('a.fecha', '>=', String(desde).slice(0, 10));
    if (hasta) q.where('a.fecha', '<=', String(hasta).slice(0, 10));
    return q.groupBy('dimension')
      .orderBy('total_debe', 'DESC')
      .all()
      .map((r) => ({
        dimension: r.dimension === null || r.dimension === undefined ? '' : String(r.dimension),
        total_debe: round2(r.total_debe),
        total_haber: round2(r.total_haber),
        saldo: round2(Number(r.total_debe || 0) - Number(r.total_haber || 0)),
      }));
  }

  getBalanceSumasYSaldos({ desde, hasta } = {}) {
    const q = this.lineas.query('al')
      .select(
        'al.plan_cuenta_id',
        'al.cuenta_contable',
        "MAX(COALESCE(pc.codigo, '')) as codigo",
        "COALESCE(MAX(pc.nombre), al.cuenta_contable) as nombre",
        "MAX(COALESCE(pc.tipo, '')) as tipo",
        'SUM(al.debe) as total_debe',
        'SUM(al.haber) as total_haber'
      )
      .innerJoin('asientos', 'a', 'a.id', 'al.asiento_id')
      .leftJoin('plan_cuentas', 'pc', 'pc.id', 'al.plan_cuenta_id')
      .where('a.estado', ESTADOS_ASIENTO.CONFIRMADO);

    if (desde) q.where('a.fecha', '>=', desde);
    if (hasta) q.where('a.fecha', '<=', hasta);

    const filas = q.groupBy('al.plan_cuenta_id', 'al.cuenta_contable')
      .orderBy('codigo', 'ASC')
      .all()
      .map(r => {
        const debe = round2(r.total_debe);
        const haber = round2(r.total_haber);
        return {
          ...r,
          total_debe: debe,
          total_haber: haber,
          saldo: round2(debe - haber),
        };
      });

    // Cuentas memo (§29): informativas, fuera del balance y del estado de
    // resultados (siguen visibles en el libro mayor de su cuenta).
    try {
      const memoIds = new Set(
        this.planCuentas.query().select('id', 'es_memo').all()
          .filter((c) => Number(c.es_memo) === 1)
          .map((c) => Number(c.id)),
      );
      if (memoIds.size) {
        for (let i = filas.length - 1; i >= 0; i -= 1) {
          if (filas[i].plan_cuenta_id && memoIds.has(Number(filas[i].plan_cuenta_id))) filas.splice(i, 1);
        }
      }
    } catch { /* plan sin columna es_memo en bases mínimas: no se filtra */ }

    // Consolidado por arbol: cada cuenta suma sus lineas directas mas las de
    // todas sus descendientes (totalizadoras incluidas). Los campos directos
    // (total_debe/total_haber/saldo) no cambian.
    try {
      const todas = this.planCuentas.query().select('id', 'padre_id').all();
      const porId = new Map();
      for (const f of filas) {
        if (!f.plan_cuenta_id) continue;
        const acc = porId.get(Number(f.plan_cuenta_id)) || { total_debe: 0, total_haber: 0 };
        acc.total_debe = round2(acc.total_debe + f.total_debe);
        acc.total_haber = round2(acc.total_haber + f.total_haber);
        porId.set(Number(f.plan_cuenta_id), acc);
      }
      const hijosDe = new Map();
      for (const c of todas) {
        if (c.padre_id) {
          if (!hijosDe.has(Number(c.padre_id))) hijosDe.set(Number(c.padre_id), []);
          hijosDe.get(Number(c.padre_id)).push(Number(c.id));
        }
      }
      const sumarSubarbol = (id, vistos = new Set()) => {
        if (vistos.has(id)) return { debe: 0, haber: 0 };
        vistos.add(id);
        const filaP = porId.get(id);
        let debe = filaP ? filaP.total_debe : 0;
        let haber = filaP ? filaP.total_haber : 0;
        for (const hid of (hijosDe.get(id) || [])) {
          const sub = sumarSubarbol(hid, vistos);
          debe = round2(debe + sub.debe);
          haber = round2(haber + sub.haber);
        }
        return { debe, haber };
      };
      for (const f of filas) {
        if (!f.plan_cuenta_id) { f.total_debe_arbol = f.total_debe; f.total_haber_arbol = f.total_haber; f.saldo_arbol = f.saldo; continue; }
        const sub = sumarSubarbol(Number(f.plan_cuenta_id));
        f.total_debe_arbol = sub.debe;
        f.total_haber_arbol = sub.haber;
        f.saldo_arbol = round2(sub.debe - sub.haber);
      }
      // Filas solo-grupo sin movimientos directos: se agregan con su consolidado
      const idsConFila = new Set(filas.map(f => Number(f.plan_cuenta_id)));
      for (const c of todas) {
        if (!hijosDe.has(Number(c.id)) || idsConFila.has(Number(c.id))) continue;
        const sub = sumarSubarbol(Number(c.id));
        if (sub.debe === 0 && sub.haber === 0) continue;
        const plan = this.planCuentas.findById(Number(c.id));
        if (!plan) continue;
        filas.push({
          plan_cuenta_id: plan.id,
          cuenta_contable: `${plan.codigo} ${plan.nombre}`,
          codigo: plan.codigo || '',
          nombre: plan.nombre || '',
          tipo: plan.tipo || '',
          total_debe: 0,
          total_haber: 0,
          saldo: 0,
          total_debe_arbol: sub.debe,
          total_haber_arbol: sub.haber,
          saldo_arbol: round2(sub.debe - sub.haber),
        });
      }
      filas.sort((a, b) => String(a.codigo).localeCompare(String(b.codigo)));
    } catch { /* arbol no disponible en bases minimas: quedan los directos */ }

    return filas;
  }

  getLibroMayor({ plan_cuenta_id, desde, hasta } = {}) {
    if (!plan_cuenta_id) return { cuenta: null, movimientos: [], total_debe: 0, total_haber: 0, saldo_final: 0 };
    const cuenta = this.planCuentas.findById(Number(plan_cuenta_id));
    if (!cuenta) return { cuenta: null, movimientos: [], total_debe: 0, total_haber: 0, saldo_final: 0 };

    const q = this.lineas.query('al')
      .select(
        'al.id',
        'al.asiento_id',
        'al.debe',
        'al.haber',
        'al.cuenta_contable',
        'a.fecha',
        'a.numero as asiento_numero',
        'a.tipo_origen',
        'a.concepto',
        "COALESCE(d.codigo, '') as diario_codigo"
      )
      .innerJoin('asientos', 'a', 'a.id', 'al.asiento_id')
      .leftJoin('diarios', 'd', 'd.id', 'a.diario_id')
      .where('a.estado', ESTADOS_ASIENTO.CONFIRMADO)
      .where('al.plan_cuenta_id', Number(plan_cuenta_id));

    if (desde) q.where('a.fecha', '>=', desde);
    if (hasta) q.where('a.fecha', '<=', hasta);

    const rows = q.orderBy('a.fecha', 'ASC').orderBy('al.asiento_id', 'ASC').orderBy('al.id', 'ASC').all();
    let saldo = 0;
    let totalDebe = 0;
    let totalHaber = 0;
    const isAcreedora = cuenta.naturaleza === NATURALEZAS_CUENTA.ACREEDORA;
    const movimientos = rows.map(r => {
      const debe = round2(r.debe);
      const haber = round2(r.haber);
      totalDebe = round2(totalDebe + debe);
      totalHaber = round2(totalHaber + haber);
      saldo = round2(saldo + (isAcreedora ? (haber - debe) : (debe - haber)));
      return { ...r, debe, haber, saldo_acumulado: saldo };
    });

    return {
      cuenta,
      movimientos,
      total_debe: totalDebe,
      total_haber: totalHaber,
      saldo_final: saldo,
    };
  }

  getEstadoResultados({ desde, hasta } = {}) {
    const balance = this.getBalanceSumasYSaldos({ desde, hasta });
    const ingresos = balance
      .filter(r => r.tipo === TIPOS_PLAN_CUENTA.INGRESO)
      .map(r => ({ ...r, importe: round2(r.total_haber - r.total_debe) }));
    const egresos = balance
      .filter(r => r.tipo === TIPOS_PLAN_CUENTA.EGRESO)
      .map(r => ({ ...r, importe: round2(r.total_debe - r.total_haber) }));
    const total_ingresos = round2(ingresos.reduce((s, r) => s + r.importe, 0));
    const total_egresos = round2(egresos.reduce((s, r) => s + r.importe, 0));
    return {
      ingresos,
      egresos,
      total_ingresos,
      total_egresos,
      resultado_neto: round2(total_ingresos - total_egresos),
    };
  }

  _planEstaInactivo(planCuentaId) {
    if (!planCuentaId) return false;
    const plan = this.planCuentas.findById(Number(planCuentaId));
    return Boolean(plan) && Number(plan.activo) === 0;
  }

  generarAsientoCompra(compra, impuestos = [], lineasCompra = []) {
    const isNC = compra.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO;
    const diario = compra.diario_id
      ? this.diarios.findById(Number(compra.diario_id))
      : this.resolveDiario({ tipo: TIPOS_DIARIO.COMPRAS, caracter: compra.caracter || CARACTERES_DOCUMENTO.FISCAL });

    const ctaGastoDefault = diario?.cuenta_contable_id
      ? this.resolvePlanCuenta(diario.cuenta_contable_id)
      : this.resolveDefaultCuenta('cta_compras_id', '5.1.01');
    const ctaIva = this.resolveDefaultCuenta('cta_iva_credito_id', '1.1.04');
    const ctaPerc = this.resolveDefaultCuenta('cta_perc_sufridas_id', '1.1.05');
    const ctaProv = this.resolveDefaultCuenta('cta_proveedores_id', '2.1.01');

    const tc = Number(compra.tipo_cambio || 1) > 0 ? Number(compra.tipo_cambio || 1) : 1;
    const moneda = String(compra.moneda || 'ARS').toUpperCase();
    const neto = round2(compra.neto);
    const iva = round2(compra.iva_monto);
    const total = round2(compra.total);

    const addSide = (plan, fallbackName, monto, normalSide, contactoId = null) => {
      if (monto <= 0) return null;
      const montoArs = round2(monto * tc);
      const side = isNC ? (normalSide === 'debe' ? 'haber' : 'debe') : normalSide;
      return {
        plan_cuenta_id: plan?.id || null,
        plan_cuenta_codigo: plan?.codigo || null,
        contacto_id: contactoId,
        cuenta_contable: plan ? `${plan.codigo} ${plan.nombre}` : fallbackName,
        debe: side === 'debe' ? montoArs : 0,
        haber: side === 'haber' ? montoArs : 0,
        moneda_origen: moneda,
        monto_origen: monto,
        tipo_cambio: tc,
      };
    };

    const gastoLines = [];
    if (Array.isArray(lineasCompra) && lineasCompra.length > 0) {
      const grouped = new Map();
      for (const l of lineasCompra) {
        const sub = this._netoLineaParaAsiento(l);
        if (sub <= 0) continue;
        const key = l.plan_cuenta_id ? Number(l.plan_cuenta_id) : 'default';
        grouped.set(key, round2((grouped.get(key) || 0) + sub));
      }
      if (grouped.size > 0) {
        for (const [key, monto] of grouped.entries()) {
          const plan = key === 'default' ? ctaGastoDefault : (this.resolvePlanCuenta(key) || ctaGastoDefault);
          const line = addSide(plan, '5.1.01 Compras y Costo de Mercadería', monto, 'debe');
          if (line) gastoLines.push(line);
        }
      }
    }
    if (gastoLines.length === 0) {
      const line = addSide(ctaGastoDefault, '5.1.01 Compras y Costo de Mercadería', neto, 'debe');
      if (line) gastoLines.push(line);
    }

    const ctaRetDep = this.resolveDefaultCuenta('cta_ret_depositar_id', '2.1.03');
    const percLines = this._agruparImpuestosPorCuenta(impuestos, { esRetencion: false, fallbackPlan: ctaPerc })
      .map(g => addSide(g.plan, '1.1.05 Percepciones y Retenciones Sufridas', g.monto, 'debe'))
      .filter(Boolean);
    const retLines = this._agruparImpuestosPorCuenta(impuestos, { esRetencion: true, fallbackPlan: ctaRetDep })
      .map(g => addSide(g.plan, '2.1.03 Retenciones a Depositar', g.monto, 'haber'))
      .filter(Boolean);

    const ivaGruposCompra = this._grupoIvaPorImpuesto(lineasCompra);
    const sumaIvaGruposCompra = round2(ivaGruposCompra.reduce((s, g) => s + g.monto, 0));
    if (ivaGruposCompra.length && sumaIvaGruposCompra !== iva) {
      ivaGruposCompra[0].monto = round2(ivaGruposCompra[0].monto + round2(iva - sumaIvaGruposCompra));
    }
    const ivaLinesCompra = (ivaGruposCompra.length ? ivaGruposCompra : [{ impCfg: null, monto: iva }])
      .map(g => {
        const plan = g.impCfg?.cuenta_contable_id
          ? (this.resolvePlanCuenta(Number(g.impCfg.cuenta_contable_id)) || ctaIva)
          : ctaIva;
        return addSide(plan, '1.1.04 IVA Crédito Fiscal', g.monto, 'debe');
      })
      .filter(Boolean);

    // IVA/percepciones no computables (ej. monotributista cuya plantilla no
    // tiene esas cuentas): si la cuenta destino está inactiva, el monto va
    // entero al gasto en vez de romper el alta de la compra.
    const absorberEnGasto = (lineasImpuesto) => lineasImpuesto.filter((l) => {
      if (!this._planEstaInactivo(l.plan_cuenta_id)) return true;
      const anchor = gastoLines[0];
      if (anchor) {
        anchor.debe = round2(anchor.debe + l.debe);
        anchor.haber = round2(anchor.haber + l.haber);
      }
      return false;
    });
    const ivaLinesCompraOk = absorberEnGasto(ivaLinesCompra);
    const percLinesCompraOk = absorberEnGasto(percLines);

    const lineas = [
      ...gastoLines,
      ...ivaLinesCompraOk,
      ...percLinesCompraOk,
      ...retLines,
      addSide(ctaProv, '2.1.01 Proveedores', total, 'haber', compra.contacto_id),
    ].filter(Boolean);

    if (lineas.length < 2) return null;

    return this.createAsiento({
      diario_id: diario?.id || null,
      fecha: compra.fecha,
      tipo_origen: isNC ? 'nc_compra' : compra.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO ? 'nd_compra' : 'compra',
      origen_id: compra.id,
      concepto: `${compra.tipo_comprobante || 'FC'} ${compra.numero || `#${compra.id}`}`,
      estado: ESTADOS_ASIENTO.CONFIRMADO,
      lineas,
    });
  }

  generarAsientoVenta(venta, impuestos = [], lineasVenta = []) {
    const isNC = venta.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO;
    const diario = venta.diario_id
      ? this.diarios.findById(Number(venta.diario_id))
      : this.resolveDiario({ tipo: TIPOS_DIARIO.VENTAS, caracter: venta.caracter || CARACTERES_DOCUMENTO.FISCAL });

    const ctaCli = this.resolveDefaultCuenta('cta_clientes_id', '1.1.03');
    const ctaVentas = diario?.cuenta_contable_id
      ? this.resolvePlanCuenta(diario.cuenta_contable_id)
      : this.resolveDefaultCuenta('cta_ventas_id', '4.1.01');
    const ctaIva = this.resolveDefaultCuenta('cta_iva_debito_id', '2.1.02');
    const ctaPerc = this.resolveDefaultCuenta('cta_ret_depositar_id', '2.1.03');

    const tc = Number(venta.tipo_cambio || 1) > 0 ? Number(venta.tipo_cambio || 1) : 1;
    const moneda = String(venta.moneda || 'ARS').toUpperCase();
    const neto = round2(venta.neto);
    const iva = round2(venta.iva_monto);
    const total = round2(venta.total);

    const addSide = (plan, fallbackName, monto, normalSide, contactoId = null) => {
      if (monto <= 0) return null;
      const montoArs = round2(monto * tc);
      const side = isNC ? (normalSide === 'debe' ? 'haber' : 'debe') : normalSide;
      return {
        plan_cuenta_id: plan?.id || null,
        plan_cuenta_codigo: plan?.codigo || null,
        contacto_id: contactoId,
        cuenta_contable: plan ? `${plan.codigo} ${plan.nombre}` : fallbackName,
        debe: side === 'debe' ? montoArs : 0,
        haber: side === 'haber' ? montoArs : 0,
        moneda_origen: moneda,
        monto_origen: monto,
        tipo_cambio: tc,
      };
    };

    const ventaNetoLines = [];
    if (Array.isArray(lineasVenta) && lineasVenta.some(l => l.plan_cuenta_id)) {
      const byCuenta = new Map();
      for (const l of lineasVenta) {
        const sub = this._netoLineaParaAsiento(l);
        if (sub === 0) continue;
        const key = l.plan_cuenta_id ? Number(l.plan_cuenta_id) : (ctaVentas?.id || 0);
        byCuenta.set(key, round2((byCuenta.get(key) || 0) + sub));
      }
      for (const [ctaId, sub] of byCuenta.entries()) {
        if (sub <= 0) continue;
        const plan = ctaId ? this.resolvePlanCuenta(ctaId) : ctaVentas;
        ventaNetoLines.push(addSide(plan, '4.1.01 Ventas de Productos', sub, 'haber'));
      }
    } else {
      ventaNetoLines.push(addSide(ctaVentas, '4.1.01 Ventas de Productos', neto, 'haber'));
    }

    const ctaPercSufridas = this.resolveDefaultCuenta('cta_perc_sufridas_id', '1.1.05');
    const retLines = this._agruparImpuestosPorCuenta(impuestos, { esRetencion: true, fallbackPlan: ctaPercSufridas })
      .map(g => addSide(g.plan, '1.1.05 Retenciones Sufridas', g.monto, 'debe'))
      .filter(Boolean);
    const percLines = this._agruparImpuestosPorCuenta(impuestos, { esRetencion: false, fallbackPlan: ctaPerc })
      .map(g => addSide(g.plan, '2.1.03 Percepciones a Depositar', g.monto, 'haber'))
      .filter(Boolean);

    const ivaGruposVenta = this._grupoIvaPorImpuesto(lineasVenta);
    const sumaIvaGruposVenta = round2(ivaGruposVenta.reduce((s, g) => s + g.monto, 0));
    if (ivaGruposVenta.length && sumaIvaGruposVenta !== iva) {
      ivaGruposVenta[0].monto = round2(ivaGruposVenta[0].monto + round2(iva - sumaIvaGruposVenta));
    }
    const ivaLinesVenta = (ivaGruposVenta.length ? ivaGruposVenta : [{ impCfg: null, monto: iva }])
      .map(g => {
        const plan = g.impCfg?.cuenta_contable_id
          ? (this.resolvePlanCuenta(Number(g.impCfg.cuenta_contable_id)) || ctaIva)
          : ctaIva;
        return addSide(plan, '2.1.02 IVA Débito Fiscal', g.monto, 'haber');
      })
      .filter(Boolean);

    // Simétrico a compras: IVA débito no computable (cuenta inactiva, ej.
    // plantilla monotributo) va entero al ingreso; la retención sufrida no
    // computable reduce la CxC en vez de romper la emisión.
    const lineaCxC = addSide(ctaCli, '1.1.03 Deudores por Ventas (Clientes)', total, 'debe', venta.contacto_id);
    const ivaLinesVentaOk = ivaLinesVenta.filter((l) => {
      if (!this._planEstaInactivo(l.plan_cuenta_id)) return true;
      const anchor = ventaNetoLines[0];
      if (anchor) {
        anchor.debe = round2(anchor.debe + l.debe);
        anchor.haber = round2(anchor.haber + l.haber);
      }
      return false;
    });
    const retLinesVentaOk = retLines.filter((l) => {
      if (!this._planEstaInactivo(l.plan_cuenta_id)) return true;
      if (lineaCxC) {
        lineaCxC.debe = round2(Math.max(0, lineaCxC.debe - l.debe));
        lineaCxC.haber = round2(Math.max(0, lineaCxC.haber - l.haber));
      }
      return false;
    });

    const lineas = [
      lineaCxC,
      ...retLinesVentaOk,
      ...ventaNetoLines,
      ...ivaLinesVentaOk,
      ...percLines,
    ].filter(Boolean);

    if (lineas.length < 2) return null;

    return this.createAsiento({
      diario_id: diario?.id || null,
      fecha: venta.fecha,
      tipo_origen: isNC ? 'nc_venta' : venta.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO ? 'nd_venta' : 'venta',
      origen_id: venta.id,
      concepto: `${venta.tipo_comprobante || 'FA'} ${venta.numero || `#${venta.id}`}`,
      estado: ESTADOS_ASIENTO.CONFIRMADO,
      lineas,
    });
  }

  generarAsientoCmvEntrega({ operacionId, ventaId = null, numero = '', fecha = null, costoTotal = 0 } = {}) {
    const monto = Number((Number(costoTotal) || 0).toFixed(2));
    if (!(monto > 0)) return null;

    const ctaCmv = this.resolveDefaultCuenta('cta_cmv_id', '5.1.01');
    const ctaMerc = this.resolveDefaultCuenta('cta_mercaderias_id', '1.1.06');
    if (!ctaCmv || !ctaMerc) return null;

    const diario = this.resolveDiario({ tipo: 'general' });
    return this.createAsiento({
      diario_id: diario?.id || null,
      fecha: fecha || new Date().toISOString().slice(0, 10),
      tipo_origen: 'operacion_stock_cmv',
      origen_id: Number(operacionId),
      concepto: `CMV Entrega ${numero || `#${operacionId}`}${ventaId ? ` (Venta #${ventaId})` : ''}`,
      estado: ESTADOS_ASIENTO.CONFIRMADO,
      lineas: [
        {
          plan_cuenta_id: ctaCmv.id,
          debe: monto,
          haber: 0,
          descripcion: 'Costo de Mercadería Vendida (CMV)',
        },
        {
          plan_cuenta_id: ctaMerc.id,
          debe: 0,
          haber: monto,
          descripcion: 'Baja de Inventario / Mercaderías',
        },
      ],
    });
  }
}

export const defaultAsientoService = new AsientoService();

export const createAsiento = (payload) => defaultAsientoService.createAsiento(payload);
export const revertirAsiento = (id, opts) => defaultAsientoService.revertirAsiento(id, opts);
export const confirmarAsiento = (id, user) => defaultAsientoService.confirmarAsiento(id, user);
export const listAsientos = (filters) => defaultAsientoService.listAsientos(filters);
export const getAsientoById = (id) => defaultAsientoService.getAsientoById(id);
export const getBalanceSumasYSaldos = (filters) => defaultAsientoService.getBalanceSumasYSaldos(filters);
export const getLibroMayor = (filters) => defaultAsientoService.getLibroMayor(filters);
export const getEstadoResultados = (filters) => defaultAsientoService.getEstadoResultados(filters);
export const verificarInvariantesContables = (opts) => defaultAsientoService.verificarInvariantesContables(opts);
export const verificarCadenaHash = (opts) => defaultAsientoService.verificarCadenaHash(opts);
export const getMayorPorDimension = (opts) => defaultAsientoService.getMayorPorDimension(opts);
export const generarDiarioLegible = (opts) => defaultAsientoService.generarDiarioLegible(opts);
export const listarRecurrentes = () => defaultAsientoService.listarRecurrentes();
export const crearRecurrente = (body, user) => defaultAsientoService.crearRecurrente(body, user);
export const actualizarRecurrente = (id, body, user) => defaultAsientoService.actualizarRecurrente(id, body, user);
export const eliminarRecurrente = (id, user) => defaultAsientoService.eliminarRecurrente(id, user);
export const generarAsientosRecurrentes = (opts) => defaultAsientoService.generarAsientosRecurrentes(opts);
