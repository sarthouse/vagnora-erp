import { BaseRepository } from '../../../core/BaseRepository.js';
import { createStateMachine, ESTADOS_COBRO, TIPOS_COMPROBANTE_TESORERIA, DOMINIOS_COMERCIALES } from '../../../core/stateMachine.js';
import { domainBus } from '../../../core/eventBus.js';
import { registerDomainSubscribers } from '../../domainEvents.js';
import { MODELS } from '../../../db/models.js';

const COBRO_SM = createStateMachine({
  [ESTADOS_COBRO.BORRADOR]: [ESTADOS_COBRO.CONFIRMADO],
  [ESTADOS_COBRO.CONFIRMADO]: [ESTADOS_COBRO.ANULADO],
  [ESTADOS_COBRO.ANULADO]: [],
}, { label: 'Cobro' });
import { resolveNumeroDocumento } from '../../base/services/configService.js';
import { defaultChequeService } from './chequeService.js';
import { defaultAsientoService } from '../../contabilidad/services/asientoService.js';
import { crearImputacion, getFacturaImputado } from './imputacionService.js';
import { normalizeMoneda } from '../../afip/services/fiscalRules.js';
import { resolveTipoCambio } from '../../contabilidad/services/contabilidadAvanzadaService.js';
import {
  asientoRepo,
  cuentaRepo,
  cobroRepo,
  cobroLineaRepo,
  registrarAsiento,
  resolverDiarioParaCuenta,
  resolverPlanContableParaCuenta,
  recalcCuentaSaldo,
  sanitizeTesoreriaLineas,
  validateCuentaMetodoLineas,
} from './cuentasService.js';
import { snapshotDesdeDetalle } from '../print/cobroPagoDeclarativo.js';

const metodoPagoRepo = new BaseRepository({ table: 'metodos_pago' });
const cobroRetencionRepo = new BaseRepository({ model: MODELS.cobro_retenciones });
const impuestoConfigRepo = new BaseRepository({ table: 'impuestos_config' });
const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });
const chequeRepo = new BaseRepository({ model: MODELS.cheques });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const imputacionRepo = new BaseRepository({ table: 'imputaciones' });

export class CobrosService {
  /**
   * @param {object} [deps]
   */
  constructor({
    cobroRepo: coRepo = cobroRepo,
    cobroLineaRepo: colRepo = cobroLineaRepo,
    cobroRetencionRepo: crRepo = cobroRetencionRepo,
    impuestoConfigRepo: icRepo = impuestoConfigRepo,
    planCuentaRepo: pcRepo = planCuentaRepo,
    cuentaRepo: cRepo = cuentaRepo,
    asientoRepo: aRepo = asientoRepo,
    metodoPagoRepo: mpRepo = metodoPagoRepo,
    ventaRepo: vRepo = ventaRepo,
    imputacionRepo: iRepo = imputacionRepo,
    asientoService = defaultAsientoService,
    chequeService = null,
  } = {}) {
    this.cobroRepo = coRepo;
    this.cobroLineaRepo = colRepo;
    this.cobroRetencionRepo = crRepo;
    this.impuestoConfigRepo = icRepo;
    this.planCuentaRepo = pcRepo;
    this.cuentaRepo = cRepo;
    this.asientoRepo = aRepo;
    this.metodoPagoRepo = mpRepo;
    this.ventaRepo = vRepo;
    this.imputacionRepo = iRepo;
    this.asientoService = asientoService;
    this.chequeService = chequeService;
  }

  listCobros({ cuenta_id, contacto_id, cliente_id } = {}) {
    const qb = this.cobroRepo.query('co')
    .select("co.*, co.contacto_id as cliente_id, COALESCE(c.nombre, '') as cuenta_nombre, COALESCE(ct.nombre, '') as cliente_nombre, COALESCE(ct.nombre, '') as contacto_nombre")
    .leftJoin('cuentas', 'c', 'c.id', 'co.cuenta_id')
    .leftJoin('contactos', 'ct', 'ct.id', 'co.contacto_id');
  const filterContacto = contacto_id || cliente_id;
  if (cuenta_id) qb.where('co.cuenta_id', Number(cuenta_id));
  if (filterContacto) qb.where('co.contacto_id', Number(filterContacto));
  const rows = qb.orderBy('co.fecha', 'DESC').orderBy('co.id', 'DESC').all();
  const asientos = asientoRepo.query().select('id, numero, origen_id').where('tipo_origen', 'cobro').all();
  const asientoByOrigen = new Map(asientos.map(a => [Number(a.origen_id), a]));
  return rows.map(r => { const asA = asientoByOrigen.get(Number(r.id)) || null; return { ...r, asiento_id: asA?.id || null, asiento_numero: asA?.numero || '' }; });
}

  getCobroById(id) {
  const cobro = cobroRepo.query('co')
    .select(
      'co.*',
      "COALESCE(c.nombre, '') as cuenta_nombre",
      "co.contacto_id as cliente_id",
      "COALESCE(ct.nombre, '') as cliente_nombre",
      "COALESCE(ct.nombre, '') as contacto_nombre",
      "COALESCE(NULLIF(ct.razon_social, ''), ct.nombre, '') as contacto_razon_social",
      "COALESCE(ct.tipo_documento, 'CUIT') as contacto_tipo_documento",
      "COALESCE(ct.cuit, '') as contacto_cuit",
      "COALESCE(ct.condicion_iva, '') as contacto_condicion_iva",
      "COALESCE(NULLIF(ct.direccion_fiscal, ''), ct.direccion, '') as contacto_direccion",
      "COALESCE(ct.localidad, '') as contacto_localidad",
      "COALESCE(ct.provincia, '') as contacto_provincia",
      "COALESCE(v.numero, '') as venta_numero"
    )
    .leftJoin('cuentas', 'c', 'c.id', 'co.cuenta_id')
    .leftJoin('contactos', 'ct', 'ct.id', 'co.contacto_id')
    .leftJoin('ventas', 'v', 'v.id', 'co.venta_id')
    .where('co.id', Number(id))
    .get();
  if (!cobro) return null;
  const lineas = cobroLineaRepo.query('cl')
    .select("cl.*, COALESCE(c.nombre, '') as cuenta_nombre")
    .leftJoin('cuentas', 'c', 'c.id', 'cl.cuenta_id')
    .where('cl.cobro_id', Number(id))
    .orderBy('cl.id', 'ASC')
    .all();
  const retenciones = cobroRetencionRepo.query('cr')
    .select("cr.*, COALESCE(ic.codigo, '') as impuesto_codigo")
    .leftJoin('impuestos_config', 'ic', 'ic.id', 'cr.impuesto_id')
    .where('cr.cobro_id', Number(id))
    .orderBy('cr.id', 'ASC')
    .all();
  return { cobro, lineas, retenciones };
}

  _aplicarAsientoEImputacionesCobro(cobroId, {
  fecha, contactoId, concepto, monto, ventaId = null, imputaciones = null,
  asientoLineas = [], cuentasAfectadas = new Set(), hasChequeOrCuenta = false, totalBruto = null, planCuentaId = null,
}) {
  const montoTotal = Number(totalBruto ?? monto);
  if (hasChequeOrCuenta && asientoLineas.length > 0) {
    let planCta = planCuentaId
      ? (planCuentaRepo.query().select('id, codigo, nombre').where('id', Number(planCuentaId)).get() || null)
      : null;
    if (!planCta) {
      planCta = contactoId
        ? defaultAsientoService.resolvePlanCuenta('1.1.03')
        : defaultAsientoService.resolveDefaultCuenta('cta_ingresos_id', '4.1.01');
    }
    const contrapartida = planCta
      ? `${planCta.codigo} ${planCta.nombre}`
      : (contactoId ? 'Clientes por Cobrar' : 'Otros Ingresos');
    asientoLineas.push({
      plan_cuenta_id: planCta?.id || null,
      cuenta_id: null,
      contacto_id: contactoId,
      cuenta_contable: contrapartida,
      debe: 0,
      haber: montoTotal,
    });
    const primeraCuentaId = [...cuentasAfectadas][0];
    const diarioId = primeraCuentaId
      ? resolverDiarioParaCuenta(cuentaRepo.findById(Number(primeraCuentaId)))?.id || null
      : null;
    registrarAsiento({
      fecha,
      tipo_origen: 'cobro',
      origen_id: cobroId,
      diario_id: diarioId,
      concepto: concepto || contrapartida,
      lineas: asientoLineas,
    });
    for (const cid of cuentasAfectadas) recalcCuentaSaldo(cid);
  }

  if (Array.isArray(imputaciones) && imputaciones.length > 0) {
    for (const imp of imputaciones) {
      crearImputacion({
        fecha,
        dominio: DOMINIOS_COMERCIALES.VENTAS,
        comprobante_tipo: TIPOS_COMPROBANTE_TESORERIA.COBRO,
        comprobante_id: cobroId,
        factura_id: imp.factura_id,
        monto_imputado: imp.monto_imputado,
      });
    }
  } else if (ventaId) {
    const vta = ventaRepo.query().select('id, total').where('id', Number(ventaId)).get();
    if (vta) {
      const pend = Math.max(0, Number(vta.total || 0) - getFacturaImputado('ventas', vta.id, { exclude_comprobante_id: cobroId }));
      const aImputar = Number(Math.min(montoTotal, pend).toFixed(2));
      if (aImputar > 0) {
        crearImputacion({
          fecha,
          dominio: DOMINIOS_COMERCIALES.VENTAS,
          comprobante_tipo: TIPOS_COMPROBANTE_TESORERIA.COBRO,
          comprobante_id: cobroId,
          factura_id: vta.id,
          monto_imputado: aImputar,
        });
      }
    }
  }
}

  createCobro(b, user = null) {
  const lineas = sanitizeTesoreriaLineas(b);
  const monto = Number(lineas.reduce((s, l) => s + l.monto, 0).toFixed(2));
  if (monto <= 0 || lineas.length === 0) throw new Error('El monto del cobro debe ser mayor a 0');

  // Retenciones sufridas (espejo de PagosService): el cliente/agente retuvo
  // parte del bruto; en el asiento van al Debe contra la cuenta de
  // percepciones/retenciones sufridas (1.1.05 por defecto).
  const rawRets = Array.isArray(b.retenciones) ? b.retenciones : [];
  const retenciones = rawRets
    .map(r => {
      const imp = r.impuesto_id ? impuestoConfigRepo.findById(Number(r.impuesto_id)) : null;
      const base = Number(Number(r.base_imponible || 0).toFixed(2));
      const alic = Number(Number(r.alicuota ?? imp?.alicuota_defecto ?? 0).toFixed(4));
      const m = r.monto !== undefined && Number(r.monto) > 0
        ? Number(Number(r.monto).toFixed(2))
        : Number(((base * alic) / 100).toFixed(2));
      return {
        impuesto_id: imp?.id || (r.impuesto_id ? Number(r.impuesto_id) : null),
        nombre: (r.nombre || imp?.nombre || 'Retención').trim(),
        codigo_regimen: (r.codigo_regimen || imp?.codigo_regimen || '').trim(),
        jurisdiccion_codigo: (r.jurisdiccion_codigo || imp?.jurisdiccion_codigo || '').trim(),
        numero_certificado: (r.numero_certificado || '').trim(),
        base_imponible: base,
        alicuota: alic,
        monto: m,
        plan_cuenta_id: r.plan_cuenta_id ? Number(r.plan_cuenta_id) : (imp?.cuenta_contable_id || null),
      };
    })
    .filter(r => r.monto > 0);
  const totalRetenciones = Number(retenciones.reduce((s, r) => s + r.monto, 0).toFixed(2));

  // Cargos extra al debe del asiento (p. ej. comisiones retenidas por una
  // pasarela que se reconocen contra una cuenta transitoria). Solo tienen
  // sentido en cobros confirmados: en borrador no hay asiento que los lleve.
  const cargosExtra = (Array.isArray(b.cargos_extra) ? b.cargos_extra : [])
    .map(c => {
      const m = Number(Number(c.monto || 0).toFixed(2));
      const plan = c.plan_cuenta_id
        ? planCuentaRepo.findById(Number(c.plan_cuenta_id))
        : (c.codigo || c.plan_cuenta_codigo
          ? planCuentaRepo.query().select('id, codigo, nombre').where('codigo', String(c.codigo || c.plan_cuenta_codigo)).limit(1).get()
          : null);
      return {
        monto: m,
        plan_cuenta_id: plan?.id || (c.plan_cuenta_id ? Number(c.plan_cuenta_id) : null),
        cuenta_contable: plan ? `${plan.codigo} ${plan.nombre}` : (c.cuenta_contable || c.nombre || 'Cargo extra'),
      };
    })
    .filter(c => c.monto > 0);
  const totalCargosExtra = Number(cargosExtra.reduce((s, c) => s + c.monto, 0).toFixed(2));
  if (cargosExtra.length > 0 && (b.estado || ESTADOS_COBRO.CONFIRMADO) !== ESTADOS_COBRO.CONFIRMADO) {
    throw new Error('Los cargos extra (comisiones retenidas) requieren un cobro confirmado.');
  }
  const totalBruto = Number((monto + totalRetenciones + totalCargosExtra).toFixed(2));

  const cuentaId = lineas[0].cuenta_id || (b.cuenta_id ? Number(b.cuenta_id) : null);
  const metodoCab = lineas.length > 1 ? 'Mixto' : lineas[0].metodo;
  let contactoId = (b.contacto_id || b.cliente_id || b.proveedor_id) ? Number(b.contacto_id || b.cliente_id || b.proveedor_id) : null;
  if (!contactoId && b.venta_id) {
    const vtaCli = ventaRepo.query().select('contacto_id').where('id', Number(b.venta_id)).get();
    if (vtaCli?.contacto_id) contactoId = Number(vtaCli.contacto_id);
  }
  const fecha = b.fecha || new Date().toISOString().slice(0, 10);
  const concepto = (b.concepto || '').trim();
  const numero = resolveNumeroDocumento('cobro', b.numero, b.punto_venta);

  validateCuentaMetodoLineas(cuentaRepo, lineas);

  return cobroRepo.transaction(() => {
    const metodoPagoId = b.metodo_pago_id
      ? Number(b.metodo_pago_id)
      : (metodoPagoRepo.query().select('id, nombre').all().find(m => String(m.nombre || '').toLowerCase() === metodoCab.toLowerCase())?.id || null);
    const cobroId = cobroRepo.create({
      numero,
      fecha,
      cuenta_id: cuentaId,
      contacto_id: contactoId,
      venta_id: b.venta_id ? Number(b.venta_id) : null,
      plan_cuenta_id: b.plan_cuenta_id ? Number(b.plan_cuenta_id) : null,
      concepto,
      metodo_pago_id: metodoPagoId,
      metodo: metodoCab,
      monto,
      total_retenciones: totalRetenciones,
      total_bruto: totalBruto,
      moneda: normalizeMoneda(b.moneda),
      tipo_cambio: resolveTipoCambio(normalizeMoneda(b.moneda), fecha, b.tipo_cambio),
      estado: b.estado || ESTADOS_COBRO.CONFIRMADO,
      observaciones: (b.observaciones || '').trim(),
    }, user);

    const hasChequeOrCuenta = lineas.some(l => l.cuenta_id || (l.metodo === 'Cheque' && l.cheque?.numero));
    const asientoLineas = [];
    const cuentasAfectadas = new Set();

    for (const l of lineas) {
      let lineChequeId = l.cheque_id || null;
      let lineRef = l.referencia;
      let lineCuentaId = l.cuenta_id;

      if (l.metodo === 'Cheque' && l.cheque?.numero) {
        const chId = defaultChequeService.registrarChequeTercero({
          ...l.cheque,
          monto: l.monto,
          contacto_origen_id: contactoId,
          cobro_id: cobroId,
          fecha_emision: l.cheque.fecha_emision || fecha,
          generar_asiento: false,
        }, user);
        lineChequeId = chId;
        lineCuentaId = null;
        if (!lineRef) lineRef = `Ch. ${l.cheque.numero}`;
        asientoLineas.push(defaultChequeService._buildCuentaLine('1.1.07', 'Valores a Depositar (Cheques de Terceros)', l.monto, 'debe'));
      } else if (l.cuenta_id) {
        const cta = cuentaRepo.findById(l.cuenta_id);
        cuentasAfectadas.add(l.cuenta_id);
        const planCtaCobro = cta ? resolverPlanContableParaCuenta(cta) : null;
        asientoLineas.push({
          plan_cuenta_id: planCtaCobro?.id || null,
          cuenta_id: l.cuenta_id,
          cuenta_contable: planCtaCobro ? `${planCtaCobro.codigo} ${planCtaCobro.nombre}` : (cta?.nombre || l.metodo || 'Cuenta Tesorería'),
          debe: l.monto,
          haber: 0,
        });
      }

      cobroLineaRepo.create({
        cobro_id: cobroId,
        cuenta_id: lineCuentaId,
        metodo: l.metodo,
        referencia: lineRef,
        monto: l.monto,
        cheque_id: lineChequeId,
      });
    }

    if (retenciones.length > 0) {
      const ctaRetDefault = defaultAsientoService.resolveDefaultCuenta('cta_perc_sufridas_id', '1.1.05');
      for (const ret of retenciones) {
        cobroRetencionRepo.create({
          cobro_id: cobroId,
          impuesto_id: ret.impuesto_id,
          nombre: ret.nombre,
          codigo_regimen: ret.codigo_regimen,
          jurisdiccion_codigo: ret.jurisdiccion_codigo,
          numero_certificado: ret.numero_certificado,
          base_imponible: ret.base_imponible,
          alicuota: ret.alicuota,
          monto: ret.monto,
          plan_cuenta_id: ret.plan_cuenta_id || ctaRetDefault?.id || null,
        });
        const ctaRet = ret.plan_cuenta_id
          ? planCuentaRepo.query().select('id, codigo, nombre').where('id', ret.plan_cuenta_id).get()
          : ctaRetDefault;
        asientoLineas.push({
          plan_cuenta_id: ctaRet?.id || null,
          cuenta_id: null,
          cuenta_contable: ctaRet ? `${ctaRet.codigo} ${ctaRet.nombre}` : `1.1.05 ${ret.nombre}`,
          debe: ret.monto,
          haber: 0,
        });
      }
    }

    for (const cargo of cargosExtra) {
      asientoLineas.push({
        plan_cuenta_id: cargo.plan_cuenta_id || null,
        cuenta_id: null,
        contacto_id: contactoId,
        cuenta_contable: cargo.cuenta_contable,
        debe: cargo.monto,
        haber: 0,
      });
    }

    if ((b.estado || ESTADOS_COBRO.CONFIRMADO) === ESTADOS_COBRO.CONFIRMADO) {
      this._aplicarAsientoEImputacionesCobro(cobroId, {
        fecha,
        contactoId,
        concepto,
        monto,
        totalBruto,
        ventaId: b.venta_id ? Number(b.venta_id) : null,
        imputaciones: b.imputaciones,
        asientoLineas,
        cuentasAfectadas,
        hasChequeOrCuenta,
        planCuentaId: b.plan_cuenta_id ? Number(b.plan_cuenta_id) : null,
      });
      this.congelarSnapshotCobro(cobroId);
      registerDomainSubscribers();
      domainBus.emit('cobro.creado', {
        cobroId,
        ventaIds: [...new Set((Array.isArray(b.imputaciones) && b.imputaciones.length
          ? b.imputaciones.map(i => Number(i.factura_id))
          : (b.venta_id ? [Number(b.venta_id)] : [])).filter(Boolean))],
        user,
      });
    }
    return cobroId;
  });
}

  congelarSnapshotCobro(id) {
    try {
      const detalle = this.getCobroById(id);
      if (!detalle?.cobro) return;
      const ids = [...new Set((detalle.lineas || []).map(l => l.cheque_id).filter(Boolean))];
      const chequesById = {};
      for (const cid of ids) {
        const ch = chequeRepo.findById(cid);
        if (ch) chequesById[cid] = ch;
      }
      const snap = snapshotDesdeDetalle({ doc: detalle.cobro, lineas: detalle.lineas, retenciones: detalle.retenciones, chequesById });
      this.cobroRepo.update(id, { snapshot_json: JSON.stringify(snap) });
    } catch { /* el PDF cae al detalle vivo si el snapshot no se pudo congelar */ }
  }

  confirmarCobro(id, b = {}, user = null) {
    const ex = this.cobroRepo.findById(id);
  if (!ex) return false;
  COBRO_SM.assertTransition(ex.estado, ESTADOS_COBRO.CONFIRMADO);
  const lineas = cobroLineaRepo.findWhere({ cobro_id: Number(id) });
  const asientoLineas = [];
  const cuentasAfectadas = new Set();
  let hasChequeOrCuenta = false;

  for (const l of lineas) {
    if (l.cheque_id) {
      hasChequeOrCuenta = true;
      asientoLineas.push(defaultChequeService._buildCuentaLine('1.1.07', 'Valores a Depositar (Cheques de Terceros)', l.monto, 'debe'));
    } else if (l.cuenta_id) {
      hasChequeOrCuenta = true;
      const cta = cuentaRepo.findById(l.cuenta_id);
      cuentasAfectadas.add(l.cuenta_id);
      const planCtaCobro = cta ? resolverPlanContableParaCuenta(cta) : null;
      asientoLineas.push({
        plan_cuenta_id: planCtaCobro?.id || null,
        cuenta_id: l.cuenta_id,
        cuenta_contable: planCtaCobro ? `${planCtaCobro.codigo} ${planCtaCobro.nombre}` : (cta?.nombre || l.metodo || 'Cuenta Tesorería'),
        debe: l.monto,
        haber: 0,
      });
    }
  }

  const retencionesPrevias = this.cobroRetencionRepo.findWhere({ cobro_id: Number(id) });
  const ctaRetDefault = planCuentaRepo.query().select('id, codigo, nombre').where('codigo', '1.1.05').limit(1).get();
  for (const ret of retencionesPrevias) {
    const ctaRet = ret.plan_cuenta_id
      ? planCuentaRepo.query().select('id, codigo, nombre').where('id', ret.plan_cuenta_id).get()
      : ctaRetDefault;
    asientoLineas.push({
      plan_cuenta_id: ctaRet?.id || null,
      cuenta_id: null,
      cuenta_contable: ctaRet ? `${ctaRet.codigo} ${ctaRet.nombre}` : `1.1.05 ${ret.nombre}`,
      debe: Number(ret.monto || 0),
      haber: 0,
    });
  }
  const totalBrutoConfirm = Number(ex.total_bruto || 0) > 0
    ? Number(ex.total_bruto)
    : Number((Number(ex.monto || 0) + retencionesPrevias.reduce((s, r) => s + Number(r.monto || 0), 0)).toFixed(2));

  return cobroRepo.transaction(() => {
    cobroRepo.update(id, { estado: ESTADOS_COBRO.CONFIRMADO }, user);
    this._aplicarAsientoEImputacionesCobro(Number(id), {
      fecha: b.fecha || ex.fecha,
      contactoId: ex.contacto_id,
      concepto: ex.concepto,
      monto: Number(ex.monto || 0),
      totalBruto: totalBrutoConfirm,
      ventaId: b.venta_id || ex.venta_id,
      imputaciones: b.imputaciones,
      asientoLineas,
      cuentasAfectadas,
      hasChequeOrCuenta,
      planCuentaId: ex.plan_cuenta_id || null,
    });
    this.congelarSnapshotCobro(id);
    registerDomainSubscribers();
    domainBus.emit('cobro.creado', {
      cobroId: Number(id),
      ventaIds: [...new Set((Array.isArray(b.imputaciones) && b.imputaciones.length
        ? b.imputaciones.map(i => Number(i.factura_id))
        : (b.venta_id || ex.venta_id ? [Number(b.venta_id || ex.venta_id)] : [])).filter(Boolean))],
      user,
    });
    return true;
  });
}

  deleteCobro(id) {
    const ex = this.cobroRepo.findById(id);
    if (!ex) return false;
    if (ex.estado !== ESTADOS_COBRO.BORRADOR) {
      throw new Error('No se puede eliminar un cobro confirmado o anulado; usá Anular para revertir con contra-asiento.');
    }
    const lineas = this.cobroLineaRepo.findWhere({ cobro_id: Number(id) });
    const cuentasAfectadas = new Set(lineas.map(l => l.cuenta_id).filter(Boolean));
    if (ex.cuenta_id) cuentasAfectadas.add(ex.cuenta_id);
    this.cobroRepo.transaction(() => {
      this.imputacionRepo.query().where('dominio', DOMINIOS_COMERCIALES.VENTAS).where('comprobante_tipo', TIPOS_COMPROBANTE_TESORERIA.COBRO).where('comprobante_id', Number(id)).delete();
      this.cobroRepo.delete(id);
      for (const cid of cuentasAfectadas) recalcCuentaSaldo(cid);
    });
    return true;
  }

  anularCobro(id, user = null) {
    const ex = this.cobroRepo.findById(id);
    if (!ex) return false;
    COBRO_SM.assertTransition(ex.estado || ESTADOS_COBRO.CONFIRMADO, ESTADOS_COBRO.ANULADO);
    const lineas = this.cobroLineaRepo.findWhere({ cobro_id: Number(id) });
    const cuentasAfectadas = new Set(lineas.map(l => l.cuenta_id).filter(Boolean));
    if (ex.cuenta_id) cuentasAfectadas.add(ex.cuenta_id);
    return this.cobroRepo.transaction(() => {
      const asientos = this.asientoRepo.query()
        .where('tipo_origen', 'cobro')
        .where('origen_id', Number(id))
        .where('estado', ESTADOS_COBRO.CONFIRMADO)
        .all();
      for (const a of asientos) {
        try { this.asientoService.revertirAsiento(a.id, { motivo: 'Anulación de cobro' }); }
        catch { /* ignore */ }
      }
      this.imputacionRepo.query().where('dominio', DOMINIOS_COMERCIALES.VENTAS).where('comprobante_tipo', TIPOS_COMPROBANTE_TESORERIA.COBRO).where('comprobante_id', Number(id)).delete();
      this.cobroRepo.update(id, { estado: ESTADOS_COBRO.ANULADO }, user);
      for (const cid of cuentasAfectadas) recalcCuentaSaldo(cid);
      registerDomainSubscribers();
      domainBus.emit('cobro.anulado', { cobroId: Number(id), user });
      return true;
    });
  }

  archivarCobro(id, archivado = true, user = null) {
    return this.cobroRepo.setArchivado(id, archivado, user);
  }
}

export const defaultCobrosService = new CobrosService();

export const listCobros = (...args) => defaultCobrosService.listCobros(...args);
export const getCobroById = (...args) => defaultCobrosService.getCobroById(...args);
export const createCobro = (...args) => defaultCobrosService.createCobro(...args);
export const confirmarCobro = (...args) => defaultCobrosService.confirmarCobro(...args);
export const deleteCobro = (...args) => defaultCobrosService.deleteCobro(...args);
export const anularCobro = (...args) => defaultCobrosService.anularCobro(...args);
export const archivarCobro = (...args) => defaultCobrosService.archivarCobro(...args);

export const congelarSnapshotCobro = (...args) => defaultCobrosService.congelarSnapshotCobro(...args);
