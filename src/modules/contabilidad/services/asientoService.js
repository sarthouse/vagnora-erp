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
} from '../../../core/stateMachine.js';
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

export class AsientoService {
  constructor({
    asientos = asientoRepo,
    lineas = asientoLineaRepo,
    planCuentas = planCuentaRepo,
    diarios = diarioRepo,
    cuentas = cuentaTesoreriaRepo,
    impuestos = impuestoConfigRepo,
    nextNumeroFn = (codigo) => getNextNumeroDocumento(codigo, null, { advance: true }).numero,
  } = {}) {
    this.asientos = asientos;
    this.lineas = lineas;
    this.planCuentas = planCuentas;
    this.diarios = diarios;
    this.cuentas = cuentas;
    this.impuestos = impuestos;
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
    if (fecha && tipo_origen !== 'cierre_ejercicio') {
      let closed = null;
      try {
        closed = cierreRepo.query()
          .select('id', 'descripcion', 'fecha_desde', 'fecha_hasta')
          .where('estado', ESTADOS_CIERRE_EJERCICIO.CERRADO)
          .where('fecha_desde', '<=', fecha)
          .where('fecha_hasta', '>=', fecha)
          .get();
      } catch (_) { /* En tests unitarios en memoria sin SQLite activo */ }
      if (closed) {
        throw new Error(`El período ${closed.fecha_desde} a ${closed.fecha_hasta} está cerrado (${closed.descripcion || 'Cierre de ejercicio'}).`);
      }
    }
    if (fecha && tipo_origen !== 'cierre_ejercicio') {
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
      const asientoId = this.asientos.create({
        diario_id: diario_id ? Number(diario_id) : null,
        numero: num,
        fecha: f,
        estado,
        tipo_origen,
        origen_id: origen_id ? Number(origen_id) : null,
        concepto: (concepto || '').trim(),
      });

      for (const l of normalized) {
        this.lineas.create({ asiento_id: asientoId, ...l });
      }
      return asientoId;
    });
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

  getBalanceSumasYSaldos({ desde, hasta } = {}) {
    const q = this.lineas.query('al')
      .select(
        'al.plan_cuenta_id',
        'al.cuenta_contable',
        "COALESCE(pc.codigo, '') as codigo",
        "COALESCE(pc.nombre, al.cuenta_contable) as nombre",
        "COALESCE(pc.tipo, '') as tipo",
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

    const lineas = [
      ...gastoLines,
      ...ivaLinesCompra,
      ...percLines,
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

    const lineas = [
      addSide(ctaCli, '1.1.03 Deudores por Ventas (Clientes)', total, 'debe', venta.contacto_id),
      ...retLines,
      ...ventaNetoLines,
      ...ivaLinesVenta,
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
export const listAsientos = (filters) => defaultAsientoService.listAsientos(filters);
export const getAsientoById = (id) => defaultAsientoService.getAsientoById(id);
export const getBalanceSumasYSaldos = (filters) => defaultAsientoService.getBalanceSumasYSaldos(filters);
export const getLibroMayor = (filters) => defaultAsientoService.getLibroMayor(filters);
export const getEstadoResultados = (filters) => defaultAsientoService.getEstadoResultados(filters);
