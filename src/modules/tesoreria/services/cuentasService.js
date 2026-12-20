import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_COBRO, ESTADOS_PAGO, ESTADOS_ASIENTO, TIPOS_CUENTA_TESORERIA } from '../../../core/stateMachine.js';
import { defaultAsientoService } from '../../contabilidad/services/asientoService.js';

export const asientoRepo = new BaseRepository({ model: MODELS.asientos });
export const asientoLineaRepo = new BaseRepository({ model: MODELS.asiento_lineas });
export const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });
export const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });
export const cobroRepo = new BaseRepository({ model: MODELS.cobros });
export const cobroLineaRepo = new BaseRepository({ model: MODELS.cobro_lineas });
export const pagoRepo = new BaseRepository({ model: MODELS.pagos });
export const pagoLineaRepo = new BaseRepository({ model: MODELS.pago_lineas });

function resolveCuentaPlanContable(cuenta) {
  if (cuenta?.cuenta_contable_id) {
    const explicit = defaultAsientoService.resolvePlanCuenta(Number(cuenta.cuenta_contable_id));
    if (explicit) return explicit;
  }
  const isBanco = cuenta?.tipo === TIPOS_CUENTA_TESORERIA.BANCO || cuenta?.tipo === TIPOS_CUENTA_TESORERIA.BILLETERA;
  const cod = isBanco ? '1.1.02' : '1.1.01';
  return defaultAsientoService.resolvePlanCuenta(cod);
}

export function resolverDiarioParaCuenta(cuenta) {
  return resolveDiarioCuenta(cuenta);
}

export function resolverPlanContableParaCuenta(cuenta) {
  return resolveCuentaPlanContable(cuenta);
}

const CODIGO_PADRE_POR_TIPO_CUENTA = {
  efectivo: '1.1.01',
  caja: '1.1.01',
  banco: '1.1.02',
  billetera: '1.1.02',
  cheque: '1.1.02',
  digital: '1.1.02',
  otro: '1.1.02',
};

/**
 * Subcuenta imputable propia de una cuenta de tesorería, creada al alta cuando
 * no se elige una existente. Su código es el código visible de la cuenta.
 */
function asegurarSubcuentaParaCuenta(nombre, tipo) {
  const padre = defaultAsientoService.resolvePlanCuenta(CODIGO_PADRE_POR_TIPO_CUENTA[tipo] || '1.1.02');
  if (!padre) return null;
  const existente = planCuentaRepo.query().where('padre_id', padre.id).where('nombre', nombre).get();
  if (existente && Number(existente.activo) !== 0) {
    if (Number(padre.imputable) !== 0) planCuentaRepo.update(padre.id, { imputable: 0 });
    return existente;
  }
  const hijos = planCuentaRepo.query().where('padre_id', padre.id).all();
  let maxN = 0;
  for (const h of hijos) {
    const m = /\.(\d+)$/.exec(String(h.codigo || ''));
    if (m) maxN = Math.max(maxN, Number(m[1]));
  }
  const codigo = `${padre.codigo}.${String(maxN + 1).padStart(2, '0')}`;
  const id = planCuentaRepo.create({
    codigo,
    nombre,
    tipo: padre.tipo,
    naturaleza: padre.naturaleza,
    imputable: 1,
    padre_id: padre.id,
    activo: 1,
  });
  if (Number(padre.imputable) !== 0) planCuentaRepo.update(padre.id, { imputable: 0 });
  return planCuentaRepo.findById(id);
}

function resolveDiarioCuenta(cuenta) {
  const isBanco = cuenta?.tipo === TIPOS_CUENTA_TESORERIA.BANCO || cuenta?.tipo === TIPOS_CUENTA_TESORERIA.BILLETERA;
  return defaultAsientoService.resolveDiario({ tipo: isBanco ? 'banco' : 'caja' })
    || defaultAsientoService.resolveDiario({ tipo: 'general' });
}

const METODOS_POR_TIPO_CUENTA = {
  efectivo: ['Efectivo', 'Transferencia', 'Otro'],
  caja: ['Efectivo', 'Transferencia', 'Otro'],
  banco: ['Transferencia', 'Cheque', 'Tarjeta de Débito', 'Tarjeta de Crédito'],
  billetera: ['MercadoPago', 'Transferencia', 'Otro'],
  cheque: ['Cheque'],
  digital: ['Transferencia', 'Otro'],
};

const TIPOS_CUENTA_VALIDOS = new Set(Object.values(TIPOS_CUENTA_TESORERIA));

export function validarTipoCuenta(v) {
  const t = String(v ?? '').trim().toLowerCase();
  if (!t) return TIPOS_CUENTA_TESORERIA.EFECTIVO;
  if (!TIPOS_CUENTA_VALIDOS.has(t)) {
    throw new Error(`Tipo de cuenta inválido: «${v}». Valores válidos: efectivo, caja, banco, billetera, cheque, digital u otro.`);
  }
  return t;
}

function esTipoBancario(tipo) {
  return tipo === TIPOS_CUENTA_TESORERIA.BANCO || tipo === TIPOS_CUENTA_TESORERIA.BILLETERA;
}

export class CuentasService {
  /**
   * @param {object} [deps]
   */
  constructor({
    asientoRepo: aRepo = asientoRepo,
    asientoLineaRepo: alRepo = asientoLineaRepo,
    cuentaRepo: cRepo = cuentaRepo,
    cobroRepo: coRepo = cobroRepo,
    cobroLineaRepo: colRepo = cobroLineaRepo,
    pagoRepo: pRepo = pagoRepo,
    pagoLineaRepo: plRepo = pagoLineaRepo,
    asientoService = defaultAsientoService,
  } = {}) {
    this.asientoRepo = aRepo;
    this.asientoLineaRepo = alRepo;
    this.cuentaRepo = cRepo;
    this.cobroRepo = coRepo;
    this.cobroLineaRepo = colRepo;
    this.pagoRepo = pRepo;
    this.pagoLineaRepo = plRepo;
    this.asientoService = asientoService;
  }

  registrarAsiento({ fecha, tipo_origen, origen_id = null, concepto = '', diario_id = null, lineas = [] }) {
  // Delega en AsientoService: misma numeración por secuencia ('asiento'),
  // validación de partida doble y control de períodos cerrados que Ventas y
  // Compras. Antes creaba el asiento directo sin número.
  return this.asientoService.createAsiento({
    diario_id,
    fecha,
    tipo_origen,
    origen_id,
    concepto,
    lineas,
  });
}

  listAsientos({ limit = 60 } = {}) {
  const asientos = asientoRepo.query()
    .orderBy('fecha', 'DESC')
    .orderBy('id', 'DESC')
    .limit(limit)
    .all();
  if (!asientos.length) return [];
  const allLines = asientoLineaRepo.query()
    .whereIn('asiento_id', asientos.map(a => a.id))
    .orderBy('id', 'ASC')
    .all();
  const linesMap = new Map();
  for (const l of allLines) {
    if (!linesMap.has(l.asiento_id)) linesMap.set(l.asiento_id, []);
    linesMap.get(l.asiento_id).push(l);
  }
  return asientos.map(a => ({ ...a, lineas: linesMap.get(a.id) || [] }));
}

  recalcCuentaSaldo(cuentaId) {
  if (!cuentaId) return 0;
  const cuenta = cuentaRepo.findById(Number(cuentaId));
  if (!cuenta) return 0;
  const ingresosLineas = cobroLineaRepo.query('cl')
    .innerJoin('cobros', 'co', 'co.id', 'cl.cobro_id')
    .where('cl.cuenta_id', cuenta.id)
    .where('co.estado', ESTADOS_COBRO.CONFIRMADO)
    .whereNull('cl.cheque_id')
    .sum('cl.monto');
  const cobrosCta = cobroRepo.query()
    .select('id, monto')
    .where('cuenta_id', cuenta.id)
    .where('estado', ESTADOS_COBRO.CONFIRMADO)
    .all();
  const cobroIdsWithLines = cobrosCta.length
    ? new Set(cobroLineaRepo.query().select('cobro_id').whereIn('cobro_id', cobrosCta.map(c => c.id)).all().map(r => r.cobro_id))
    : new Set();
  const ingresosLegacy = cobrosCta
    .filter(c => !cobroIdsWithLines.has(c.id))
    .reduce((s, c) => s + Number(c.monto || 0), 0);

  const egresosLineas = pagoLineaRepo.query('pl')
    .innerJoin('pagos', 'p', 'p.id', 'pl.pago_id')
    .where('pl.cuenta_id', cuenta.id)
    .where('p.estado', ESTADOS_PAGO.CONFIRMADO)
    .whereNull('pl.cheque_id')
    .sum('pl.monto');
  const pagosCta = pagoRepo.query()
    .select('id, monto')
    .where('cuenta_id', cuenta.id)
    .where('estado', ESTADOS_PAGO.CONFIRMADO)
    .all();
  const pagoIdsWithLines = pagosCta.length
    ? new Set(pagoLineaRepo.query().select('pago_id').whereIn('pago_id', pagosCta.map(p => p.id)).all().map(r => r.pago_id))
    : new Set();
  const egresosLegacy = pagosCta
    .filter(p => !pagoIdsWithLines.has(p.id))
    .reduce((s, p) => s + Number(p.monto || 0), 0);

  const transf = asientoLineaRepo.query('al')
    .select('al.debe, al.haber')
    .innerJoin('asientos', 'a', 'a.id', 'al.asiento_id')
    .where('al.cuenta_id', cuenta.id)
    .where('a.estado', ESTADOS_ASIENTO.CONFIRMADO)
    .whereIn('a.tipo_origen', ['transferencia', 'ajuste_saldo', 'cheque_deposito', 'cheque_acreditacion', 'cheque_debito', 'cheque_rechazo'])
    .all()
    .reduce((s, al) => s + Number(al.debe || 0) - Number(al.haber || 0), 0);

  const ingresos = Number(ingresosLineas || 0) + Number(ingresosLegacy || 0);
  const egresos = Number(egresosLineas || 0) + Number(egresosLegacy || 0);
  const saldo = Number(((Number(cuenta.saldo_inicial) || 0) + ingresos - egresos + Number(transf || 0)).toFixed(2));
  cuentaRepo.update(cuenta.id, { saldo_actual: saldo });
  return saldo;
}

  listCuentas() {
    // Backfill perezoso: las cuentas históricas sin subcuenta propia (semilla
    // o alta previa a la regla) reciben la suya acá, igual que al crear una
    // cuenta nueva. Sin esto, el listado muestra la cuenta contable vacía.
    for (const c of this.cuentaRepo.findAll()) {
      if (!c.cuenta_contable_id) {
        const sub = asegurarSubcuentaParaCuenta(c.nombre, c.tipo);
        if (sub?.id) this.cuentaRepo.update(c.id, { cuenta_contable_id: sub.id });
      }
    }
    const cuentas = this.cuentaRepo.query('c')
      .select("c.*, COALESCE(pc.codigo, '') as plan_cuenta_codigo, COALESCE(pc.nombre, '') as plan_cuenta_nombre")
      .leftJoin('plan_cuentas', 'pc', 'pc.id', 'c.cuenta_contable_id')
      .orderBy('c.id', 'ASC')
      .all();
    return cuentas.map(c => {
      const efectivo = c.cuenta_contable_id ? null : resolveCuentaPlanContable(c);
      return {
        ...c,
        saldo_actual: this.recalcCuentaSaldo(c.id),
        plan_cuenta_codigo_efectivo: efectivo?.codigo || c.plan_cuenta_codigo || '',
        plan_cuenta_nombre_efectivo: efectivo?.nombre || c.plan_cuenta_nombre || '',
      };
    });
  }

  listMayorCuentaTesoreria(cuentaId, { desde = null, hasta = null } = {}) {
    const cuenta = this.cuentaRepo.findById(Number(cuentaId));
    if (!cuenta) return null;
    const round2 = (n) => Number((Number(n) || 0).toFixed(2));
    const baseQuery = () => this.asientoLineaRepo.query('al')
      .select("a.fecha AS fecha, a.numero AS asiento_numero, a.concepto AS asiento_concepto, a.tipo_origen, a.id AS asiento_id, al.debe, al.haber, al.cuenta_contable")
      .innerJoin('asientos', 'a', 'a.id', 'al.asiento_id')
      .where('al.cuenta_id', Number(cuentaId))
      .where('a.estado', ESTADOS_ASIENTO.CONFIRMADO);
    let saldoInicial = 0;
    if (desde) {
      const previas = baseQuery().where('a.fecha', '<', String(desde).slice(0, 10)).all();
      saldoInicial = round2(previas.reduce((s, l) => s + Number(l.debe || 0) - Number(l.haber || 0), 0));
    }
    const qb = baseQuery().orderBy('a.fecha', 'ASC').orderBy('a.id', 'ASC').orderBy('al.id', 'ASC');
    if (desde) qb.where('a.fecha', '>=', String(desde).slice(0, 10));
    if (hasta) qb.where('a.fecha', '<=', String(hasta).slice(0, 10));
    let saldo = saldoInicial;
    let totalDebe = 0;
    let totalHaber = 0;
    const filas = qb.all().map(l => {
      const debe = round2(l.debe);
      const haber = round2(l.haber);
      totalDebe = round2(totalDebe + debe);
      totalHaber = round2(totalHaber + haber);
      saldo = round2(saldo + debe - haber);
      return { ...l, debe, haber, saldo };
    });
    return {
      cuenta: { id: cuenta.id, nombre: cuenta.nombre, tipo: cuenta.tipo, moneda: cuenta.moneda || 'ARS' },
      saldo_inicial: saldoInicial,
      filas,
      total_debe: totalDebe,
      total_haber: totalHaber,
      saldo_final: saldo,
    };
  }

  createCuenta(b) {
  const nombre = (b.nombre || '').trim();
  if (!nombre) throw new Error('El nombre de la cuenta es obligatorio');
  const tipo = validarTipoCuenta(b.tipo);
  const moneda = b.moneda || 'ARS';
  const saldoInicial = Number((Number(b.saldo_inicial) || 0).toFixed(2));
  const fecha = b.fecha || new Date().toISOString().slice(0, 10);
  return cuentaRepo.transaction(() => {
    const planCuenta = b.cuenta_contable_id
      ? defaultAsientoService.resolvePlanCuenta(Number(b.cuenta_contable_id))
      : (asegurarSubcuentaParaCuenta(nombre, tipo) || resolveCuentaPlanContable({ tipo }));
    const cuentaContableId = planCuenta?.id || (b.cuenta_contable_id ? Number(b.cuenta_contable_id) : null);
    const id = cuentaRepo.create({
      nombre,
      tipo,
      moneda,
      cuenta_contable_id: cuentaContableId,
      saldo_inicial: saldoInicial,
      saldo_actual: saldoInicial,
      activa: 1,
    });

    if (Math.abs(saldoInicial) >= 0.01) {
      const planContra = b.plan_cuenta_contrapartida_id
        ? defaultAsientoService.resolvePlanCuenta(Number(b.plan_cuenta_contrapartida_id))
        : defaultAsientoService.resolvePlanCuenta('3.1.01');
      const diario = defaultAsientoService.resolveDiario({ tipo: 'general' }) || resolveDiarioCuenta({ tipo });
      const absMonto = Math.abs(saldoInicial);
      const lineCuenta = {
        plan_cuenta_id: planCuenta?.id || null,
        cuenta_id: id,
        cuenta_contable: planCuenta ? `${planCuenta.codigo} ${planCuenta.nombre}` : nombre,
        debe: saldoInicial > 0 ? absMonto : 0,
        haber: saldoInicial < 0 ? absMonto : 0,
      };
      const lineContra = {
        plan_cuenta_id: planContra?.id || null,
        cuenta_id: null,
        cuenta_contable: planContra ? `${planContra.codigo} ${planContra.nombre}` : '3.1.01 Capital Social / Apertura',
        debe: saldoInicial < 0 ? absMonto : 0,
        haber: saldoInicial > 0 ? absMonto : 0,
      };
      defaultAsientoService.createAsiento({
        diario_id: diario?.id || null,
        fecha,
        tipo_origen: 'apertura_cuenta',
        origen_id: id,
        concepto: `Saldo inicial cuenta ${nombre}`,
        lineas: saldoInicial > 0 ? [lineCuenta, lineContra] : [lineContra, lineCuenta],
      });
    }
    return id;
  });
}

  ajustarSaldoCuenta(id, b = {}) {
  const cuenta = cuentaRepo.findById(Number(id));
  if (!cuenta) throw new Error('Cuenta no encontrada');

  const saldoActual = recalcCuentaSaldo(cuenta.id);
  const diferencia = b.nuevo_saldo !== undefined && b.nuevo_saldo !== ''
    ? Number((Number(b.nuevo_saldo) - saldoActual).toFixed(2))
    : Number((Number(b.monto_ajuste) || 0).toFixed(2));

  if (Math.abs(diferencia) < 0.01) {
    throw new Error('El saldo indicado coincide con el saldo actual (diferencia 0)');
  }

  const fecha = b.fecha || new Date().toISOString().slice(0, 10);
  const motivo = (b.motivo || `Ajuste / Arqueo de saldo: ${cuenta.nombre}`).trim();
  const isBanco = cuenta.tipo === TIPOS_CUENTA_TESORERIA.BANCO || cuenta.tipo === TIPOS_CUENTA_TESORERIA.BILLETERA;
  const planCuenta = resolveCuentaPlanContable(cuenta);
  const defaultContraCode = diferencia < 0 ? (isBanco ? '5.2.04' : '5.2.07') : '4.1.01';
  const planContra = b.plan_cuenta_contrapartida_id
    ? defaultAsientoService.resolvePlanCuenta(Number(b.plan_cuenta_contrapartida_id))
    : defaultAsientoService.resolvePlanCuenta(defaultContraCode);
  const diario = resolveDiarioCuenta(cuenta);
  const absDif = Math.abs(diferencia);

  const lineCuenta = {
    plan_cuenta_id: planCuenta?.id || null,
    cuenta_id: cuenta.id,
    cuenta_contable: planCuenta ? `${planCuenta.codigo} ${planCuenta.nombre} (${cuenta.nombre})` : cuenta.nombre,
    debe: diferencia > 0 ? absDif : 0,
    haber: diferencia < 0 ? absDif : 0,
  };
  const lineContra = {
    plan_cuenta_id: planContra?.id || null,
    cuenta_id: null,
    cuenta_contable: planContra ? `${planContra.codigo} ${planContra.nombre}` : 'Ajuste de Saldo',
    debe: diferencia < 0 ? absDif : 0,
    haber: diferencia > 0 ? absDif : 0,
  };

  return cuentaRepo.transaction(() => {
    const asientoId = defaultAsientoService.createAsiento({
      diario_id: diario?.id || null,
      fecha,
      tipo_origen: 'ajuste_saldo',
      origen_id: cuenta.id,
      concepto: motivo,
      lineas: diferencia > 0 ? [lineCuenta, lineContra] : [lineContra, lineCuenta],
    });
    const saldoNuevo = recalcCuentaSaldo(cuenta.id);
    return { asiento_id: asientoId, saldo_anterior: saldoActual, saldo_nuevo: saldoNuevo, diferencia };
  });
}

  updateCuenta(id, b) {
  const ex = cuentaRepo.findById(id);
  if (!ex) return false;
  const tipo = b.tipo !== undefined ? validarTipoCuenta(b.tipo) : ex.tipo;
  let cuentaContableId;
  if (b.cuenta_contable_id !== undefined) {
    // Null o vacío significa automática: se deriva del tipo vigente.
    cuentaContableId = b.cuenta_contable_id ? Number(b.cuenta_contable_id) : (resolveCuentaPlanContable({ tipo })?.id || null);
  } else if (tipo !== ex.tipo) {
    cuentaContableId = resolveCuentaPlanContable({ tipo })?.id || null;
  } else {
    cuentaContableId = ex.cuenta_contable_id;
  }
  cuentaRepo.update(id, {
    nombre: b.nombre !== undefined ? b.nombre.trim() : ex.nombre,
    tipo,
    moneda: b.moneda !== undefined ? b.moneda : ex.moneda,
    cuenta_contable_id: cuentaContableId,
    saldo_inicial: b.saldo_inicial !== undefined ? Number(b.saldo_inicial) : ex.saldo_inicial,
    activa: b.activa !== undefined ? (b.activa ? 1 : 0) : ex.activa,
  });
  recalcCuentaSaldo(id);
  return true;
}

  deleteCuenta(id) {
    return this.cuentaRepo.delete(id);
  }

  createTransferencia(b) {
  const origenId = Number(b.cuenta_origen_id);
  const destinoId = Number(b.cuenta_destino_id);
  const monto = Number(b.monto) || 0;
  if (!origenId || !destinoId || origenId === destinoId) {
    throw new Error('Seleccioná dos cuentas distintas para transferir');
  }
  if (monto <= 0) throw new Error('El monto debe ser mayor a 0');
  const ori = cuentaRepo.findById(origenId);
  const des = cuentaRepo.findById(destinoId);
  if (!ori || !des) throw new Error('Cuenta no encontrada');

  const fecha = b.fecha || new Date().toISOString().slice(0, 10);
  const concepto = (b.concepto || `Transferencia ${ori.nombre} → ${des.nombre}`).trim();
  const planOri = resolveCuentaPlanContable(ori);
  const planDes = resolveCuentaPlanContable(des);
  const diario = (esTipoBancario(ori.tipo) || esTipoBancario(des.tipo))
    ? resolveDiarioCuenta({ tipo: TIPOS_CUENTA_TESORERIA.BANCO })
    : resolveDiarioCuenta({ tipo: TIPOS_CUENTA_TESORERIA.EFECTIVO });

  return cuentaRepo.transaction(() => {
    const asientoId = defaultAsientoService.createAsiento({
      diario_id: diario?.id || null,
      fecha,
      tipo_origen: 'transferencia',
      origen_id: null,
      concepto,
      lineas: [
        {
          plan_cuenta_id: planDes?.id || null,
          cuenta_id: destinoId,
          cuenta_contable: planDes ? `${planDes.codigo} ${planDes.nombre} (${des.nombre})` : des.nombre,
          debe: monto,
          haber: 0,
        },
        {
          plan_cuenta_id: planOri?.id || null,
          cuenta_id: origenId,
          cuenta_contable: planOri ? `${planOri.codigo} ${planOri.nombre} (${ori.nombre})` : ori.nombre,
          debe: 0,
          haber: monto,
        },
      ],
    });
    recalcCuentaSaldo(origenId);
    this.recalcCuentaSaldo(destinoId);
    return asientoId;
  });
}

  sanitizeTesoreriaLineas(b) {
  if (Array.isArray(b.lineas) && b.lineas.length > 0) {
    return b.lineas
      .map(l => ({
        cuenta_id: l.cuenta_id ? Number(l.cuenta_id) : null,
        metodo: (l.metodo || b.metodo || 'Transferencia').trim(),
        referencia: (l.referencia || '').trim(),
        monto: Number(Number(l.monto || 0).toFixed(2)),
        cheque_id: l.cheque_id ? Number(l.cheque_id) : null,
        cheque: l.cheque && typeof l.cheque === 'object' ? l.cheque : null,
      }))
      .filter(l => l.monto > 0);
  }
  const monto = Number(Number(b.monto || 0).toFixed(2));
  if (monto <= 0) return [];
  return [{
    cuenta_id: b.cuenta_id ? Number(b.cuenta_id) : null,
    metodo: (b.metodo || 'Transferencia').trim(),
    referencia: (b.referencia || '').trim(),
    monto,
    cheque_id: b.cheque_id ? Number(b.cheque_id) : null,
    cheque: b.cheque && typeof b.cheque === 'object' ? b.cheque : null,
  }];
}

  validateCuentaMetodoLineas(repoCuenta, lineas) {
    for (const l of lineas) {
      const metodo = String(l.metodo || '').trim();
      if (l.cuenta_id) {
        const cta = repoCuenta.findById(l.cuenta_id);
        const permitidos = cta ? METODOS_POR_TIPO_CUENTA[cta.tipo] : null;
        if (cta && permitidos && !permitidos.some(m => m.toLowerCase() === metodo.toLowerCase())) {
          throw new Error(
            `La cuenta "${cta.nombre}" (${cta.tipo}) solo admite: ${permitidos.join(', ')}.`,
          );
        }
      }
      // Un cheque sin datos no es un medio de pago válido: en un cobro crea el
      // valor en cartera y en un pago emite el cheque propio. Sin número, el
      // movimiento caería directo contra el banco como si fuera transferencia.
      if (metodo.toLowerCase() === 'cheque' && !l.cheque_id && !String(l.cheque?.numero || '').trim()) {
        throw new Error('Para usar el método Cheque, cargá los datos del cheque: número y vencimiento. En un cobro entra a la cartera de cheques de terceros y en un pago sale como cheque propio emitido.');
      }
      if (metodo.toLowerCase() === 'endoso cheque' && !l.cheque_id) {
        throw new Error('Para endosar un cheque, elegí el cheque de tercero en cartera.');
      }
    }
  }
}

export const defaultCuentasService = new CuentasService();

export const registrarAsiento = (...args) => defaultCuentasService.registrarAsiento(...args);
export const listAsientos = (...args) => defaultCuentasService.listAsientos(...args);
export const recalcCuentaSaldo = (...args) => defaultCuentasService.recalcCuentaSaldo(...args);
export const listCuentas = (...args) => defaultCuentasService.listCuentas(...args);
export const listMayorCuentaTesoreria = (...args) => defaultCuentasService.listMayorCuentaTesoreria(...args);
export const createCuenta = (...args) => defaultCuentasService.createCuenta(...args);
export const ajustarSaldoCuenta = (...args) => defaultCuentasService.ajustarSaldoCuenta(...args);
export const updateCuenta = (...args) => defaultCuentasService.updateCuenta(...args);
export const deleteCuenta = (...args) => defaultCuentasService.deleteCuenta(...args);
export const createTransferencia = (...args) => defaultCuentasService.createTransferencia(...args);
export const sanitizeTesoreriaLineas = (...args) => defaultCuentasService.sanitizeTesoreriaLineas(...args);
export const validateCuentaMetodoLineas = (...args) => defaultCuentasService.validateCuentaMetodoLineas(...args);
