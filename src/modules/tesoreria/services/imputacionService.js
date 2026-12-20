import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  ESTADOS_PAGO,
  ESTADOS_COBRO,
  ESTADOS_VENTA,
  ESTADOS_ASIENTO,
  ESTADOS_PEDIDO,
  TIPOS_COMPROBANTE_TESORERIA,
  CLASES_DOCUMENTO,
  DOMINIOS_COMERCIALES,
} from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import { defaultAsientoService } from '../../contabilidad/services/asientoService.js';

const impRepo = new BaseRepository({ model: MODELS.imputaciones });
const pagoRepo = new BaseRepository({ model: MODELS.pagos });
const cobroRepo = new BaseRepository({ model: MODELS.cobros });
const compraRepo = new BaseRepository({ model: MODELS.compras });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });
const asientoLineaRepo = new BaseRepository({ model: MODELS.asiento_lineas });
const terminoPagoRepo = new BaseRepository({ table: 'terminos_pago' });
const promesaRepo = new BaseRepository({ model: MODELS.cartera_promesas });

function calcAgingBucket(fechaRef, fechaCorte) {
  const dRef = new Date(fechaRef);
  const dCorte = new Date(fechaCorte);
  const dias = Math.floor((dCorte - dRef) / 86400000);
  if (dias <= 0) return 'corriente';
  if (dias <= 30) return 'd1_30';
  if (dias <= 60) return 'd31_60';
  if (dias <= 90) return 'd61_90';
  return 'mas_90';
}

export class ImputacionService {
  /**
   * @param {object} [deps]
   */
  constructor({
    impRepo: iRepo = impRepo,
    pagoRepo: pRepo = pagoRepo,
    cobroRepo: coRepo = cobroRepo,
    compraRepo: compRepo = compraRepo,
    ventaRepo: vRepo = ventaRepo,
    planCuentaRepo: pcRepo = planCuentaRepo,
    asientoLineaRepo: alRepo = asientoLineaRepo,
    asientoService = defaultAsientoService,
  } = {}) {
    this.impRepo = iRepo;
    this.pagoRepo = pRepo;
    this.cobroRepo = coRepo;
    this.compraRepo = compRepo;
    this.ventaRepo = vRepo;
    this.planCuentaRepo = pcRepo;
    this.asientoLineaRepo = alRepo;
    this.asientoService = asientoService;
  }

  getFacturaImputado(dominio, facturaId, { exclude_comprobante_id = null } = {}) {
  const fId = Number(facturaId);
  const impSum = impRepo.query()
    .where('dominio', dominio)
    .where('factura_id', fId)
    .sum('monto_imputado');

  // Compatibilidad con registros anteriores que usaban compra_id / venta_id sin fila en imputaciones
  let legacySum = 0;
  if (dominio === 'compras') {
    const imputedPagoIds = new Set(
      impRepo.query()
        .select('comprobante_id')
        .where('dominio', DOMINIOS_COMERCIALES.COMPRAS)
        .where('comprobante_tipo', TIPOS_COMPROBANTE_TESORERIA.PAGO)
        .all()
        .map(r => Number(r.comprobante_id))
    );
    legacySum = pagoRepo.query()
      .select('id', 'monto', 'total_bruto')
      .where('compra_id', fId)
      .where('estado', ESTADOS_COBRO.CONFIRMADO)
      .all()
      .filter(p => !imputedPagoIds.has(Number(p.id)) && Number(p.id) !== Number(exclude_comprobante_id || 0))
      .reduce((s, p) => s + Number(p.total_bruto || p.monto || 0), 0);
  } else {
    const imputedCobroIds = new Set(
      impRepo.query()
        .select('comprobante_id')
        .where('dominio', DOMINIOS_COMERCIALES.VENTAS)
        .where('comprobante_tipo', TIPOS_COMPROBANTE_TESORERIA.COBRO)
        .all()
        .map(r => Number(r.comprobante_id))
    );
    legacySum = cobroRepo.query()
      .select('id', 'monto', 'total_bruto')
      .where('venta_id', fId)
      .where('estado', ESTADOS_COBRO.CONFIRMADO)
      .all()
      .filter(cb => !imputedCobroIds.has(Number(cb.id)) && Number(cb.id) !== Number(exclude_comprobante_id || 0))
      .reduce((s, cb) => s + Number(cb.total_bruto || cb.monto || 0), 0);
  }
  return Number((Number(impSum || 0) + Number(legacySum || 0)).toFixed(2));
}

  /**
   * Versión batch de getFacturaImputado: una sola pasada de queries para
   * toda una página de comprobantes (imputaciones + legado sin imputación),
   * en vez de una SUM por fila en los listados.
   */
  getFacturasImputadasMap(dominio, facturaIds = []) {
    const ids = [...new Set((facturaIds || []).map(Number).filter(Boolean))];
    const totales = new Map(ids.map((id) => [id, 0]));
    if (!ids.length) return totales;

    const filasImp = impRepo.query()
      .select('factura_id', 'monto_imputado')
      .where('dominio', dominio)
      .whereIn('factura_id', ids)
      .all();
    for (const fila of filasImp) {
      const k = Number(fila.factura_id);
      totales.set(k, (totales.get(k) || 0) + Number(fila.monto_imputado || 0));
    }

    const esCompras = dominio === 'compras';
    const tipoComp = esCompras ? TIPOS_COMPROBANTE_TESORERIA.PAGO : TIPOS_COMPROBANTE_TESORERIA.COBRO;
    const imputedIds = new Set(
      impRepo.query()
        .select('comprobante_id')
        .where('dominio', esCompras ? DOMINIOS_COMERCIALES.COMPRAS : DOMINIOS_COMERCIALES.VENTAS)
        .where('comprobante_tipo', tipoComp)
        .all()
        .map(r => Number(r.comprobante_id))
    );
    const legacyRepo = esCompras ? pagoRepo : cobroRepo;
    const campoFactura = esCompras ? 'compra_id' : 'venta_id';
    const filasLegacy = legacyRepo.query()
      .select('id', campoFactura, 'monto', 'total_bruto')
      .whereIn(campoFactura, ids)
      .where('estado', ESTADOS_COBRO.CONFIRMADO)
      .all();
    for (const fila of filasLegacy) {
      if (imputedIds.has(Number(fila.id))) continue;
      const k = Number(fila[campoFactura]);
      totales.set(k, (totales.get(k) || 0) + Number(fila.total_bruto || fila.monto || 0));
    }

    for (const [k, v] of totales) totales.set(k, Number(Number(v || 0).toFixed(2)));
    return totales;
  }

  getComprobanteDisponible(dominio, tipo, comprobanteId) {
  const cId = Number(comprobanteId);
  let totalDoc = 0;
  let moneda = 'ARS';
  let tipoCambio = 1;
  let contactoId = null;

  if (tipo === 'pago') {
    const p = pagoRepo.query().select('id', 'contacto_id', 'compra_id', 'monto', 'total_bruto', 'moneda', 'tipo_cambio', 'estado').where('id', cId).get();
    if (!p || p.estado !== ESTADOS_PAGO.CONFIRMADO) return { total: 0, imputado: 0, disponible: 0 };
    totalDoc = Number(p.total_bruto || p.monto || 0);
    moneda = p.moneda || 'ARS';
    tipoCambio = Number(p.tipo_cambio || 1);
    contactoId = p.contacto_id;
    const impSum = impRepo.query()
      .where('dominio', DOMINIOS_COMERCIALES.COMPRAS)
      .where('comprobante_tipo', TIPOS_COMPROBANTE_TESORERIA.PAGO)
      .where('comprobante_id', cId)
      .sum('monto_imputado');
    const imputado = impSum;
    return {
      total: Number(totalDoc.toFixed(2)),
      imputado: Number(imputado.toFixed(2)),
      disponible: Number(Math.max(0, totalDoc - imputado).toFixed(2)),
      moneda,
      tipo_cambio: tipoCambio,
      contacto_id: contactoId,
    };
  }

  if (tipo === 'cobro') {
    const cb = cobroRepo.query().select('id', 'contacto_id', 'venta_id', 'monto', 'total_bruto', 'moneda', 'tipo_cambio', 'estado').where('id', cId).get();
    if (!cb || cb.estado !== ESTADOS_COBRO.CONFIRMADO) return { total: 0, imputado: 0, disponible: 0 };
    totalDoc = Number(cb.total_bruto || cb.monto || 0);
    moneda = cb.moneda || 'ARS';
    tipoCambio = Number(cb.tipo_cambio || 1);
    contactoId = cb.contacto_id;
    const impSum = impRepo.query()
      .where('dominio', DOMINIOS_COMERCIALES.VENTAS)
      .where('comprobante_tipo', TIPOS_COMPROBANTE_TESORERIA.COBRO)
      .where('comprobante_id', cId)
      .sum('monto_imputado');
    const imputado = impSum;
    return {
      total: Number(totalDoc.toFixed(2)),
      imputado: Number(imputado.toFixed(2)),
      disponible: Number(Math.max(0, totalDoc - imputado).toFixed(2)),
      moneda,
      tipo_cambio: tipoCambio,
      contacto_id: contactoId,
    };
  }

  // nota_credito
  const docRepo = dominio === 'compras' ? compraRepo : ventaRepo;
  const nc = docRepo.query().select('id', 'contacto_id', 'total', 'moneda', 'tipo_cambio', 'clase_documento', 'estado').where('id', cId).get();
  if (!nc || nc.clase_documento !== CLASES_DOCUMENTO.NOTA_CREDITO || [ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.PRESUPUESTO, ESTADOS_VENTA.ANULADA, ESTADOS_PEDIDO.CANCELADO].includes(nc.estado)) {
    return { total: 0, imputado: 0, disponible: 0 };
  }
  totalDoc = Number(nc.total || 0);
  const impSum = impRepo.query()
    .where('dominio', dominio)
    .where('comprobante_tipo', TIPOS_COMPROBANTE_TESORERIA.NOTA_CREDITO)
    .where('comprobante_id', cId)
    .sum('monto_imputado');
  return {
    total: Number(totalDoc.toFixed(2)),
    imputado: Number(impSum.toFixed(2)),
    disponible: Number(Math.max(0, totalDoc - impSum).toFixed(2)),
    moneda: nc.moneda || 'ARS',
    tipo_cambio: Number(nc.tipo_cambio || 1),
    contacto_id: nc.contacto_id,
  };
}

  crearImputacion({ fecha, dominio, comprobante_tipo, comprobante_id, factura_id, monto_imputado, generar_asiento_dc = true, origen = 'manual' } = {}) {
  if (!['compras', 'ventas'].includes(dominio)) throw new Error('Dominio inválido (compras/ventas)');
  if (!['pago', 'cobro', 'nota_credito'].includes(comprobante_tipo)) throw new Error('Tipo de comprobante inválido');

  const monto = Number(Number(monto_imputado || 0).toFixed(2));
  if (monto <= 0) throw new Error('El monto a imputar debe ser mayor a 0');

  const docRepo = dominio === 'compras' ? compraRepo : ventaRepo;
  const factura = docRepo.findById(Number(factura_id));
  if (!factura) throw new Error('Factura no encontrada');
  if (factura.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO) throw new Error('No se puede imputar sobre una Nota de Crédito');

  const compInfo = getComprobanteDisponible(dominio, comprobante_tipo, comprobante_id);
  if (monto > compInfo.disponible + 0.01) {
    throw new Error(`El monto (${monto}) supera el saldo sin imputar del comprobante (${compInfo.disponible})`);
  }

  const yaImputadoFac = getFacturaImputado(dominio, factura.id, { exclude_comprobante_id: comprobante_id });
  const pendienteFac = Number(Math.max(0, Number(factura.total || 0) - yaImputadoFac).toFixed(2));
  if (monto > pendienteFac + 0.01) {
    throw new Error(`El monto (${monto}) supera el saldo pendiente de la factura (${pendienteFac})`);
  }

  const fch = fecha || new Date().toISOString().slice(0, 10);
  const id = impRepo.create({
    fecha: fch,
    dominio,
    comprobante_tipo,
    comprobante_id: Number(comprobante_id),
    factura_id: factura.id,
    monto_imputado: monto,
    origen: origen === 'automatica' ? 'automatica' : 'manual',
  });

  // Diferencia de cambio automática si es moneda extranjera con distinto tipo de cambio
  if (generar_asiento_dc && (factura.moneda || 'ARS') !== 'ARS') {
    const tcFac = Number(factura.tipo_cambio || 1);
    const tcComp = Number(compInfo.tipo_cambio || 1);
    const diffArs = Number((monto * (tcComp - tcFac)).toFixed(2));
    if (Math.abs(diffArs) >= 0.01) {
      const findCta = (cod) => planCuentaRepo.query().select('id', 'codigo', 'nombre').where('codigo', cod).limit(1).get();
      const ctaDeudores = findCta('1.1.03');
      const ctaProv = findCta('2.1.01');
      const ctaDcPos = findCta('4.2.01');
      const ctaDcNeg = findCta('5.2.08');
      const absDiff = Math.abs(diffArs);

      const lineasDc = [];
      if (dominio === 'ventas') {
        if (diffArs > 0) {
          lineasDc.push({ plan_cuenta_id: ctaDeudores?.id || null, cuenta_contable: '1.1.03 Deudores por Ventas', debe: absDiff, haber: 0 });
          lineasDc.push({ plan_cuenta_id: ctaDcPos?.id || null, cuenta_contable: '4.2.01 Diferencia de Cambio Positiva', debe: 0, haber: absDiff });
        } else {
          lineasDc.push({ plan_cuenta_id: ctaDcNeg?.id || null, cuenta_contable: '5.2.08 Diferencia de Cambio Negativa', debe: absDiff, haber: 0 });
          lineasDc.push({ plan_cuenta_id: ctaDeudores?.id || null, cuenta_contable: '1.1.03 Deudores por Ventas', debe: 0, haber: absDiff });
        }
      } else {
        if (diffArs > 0) {
          lineasDc.push({ plan_cuenta_id: ctaDcNeg?.id || null, cuenta_contable: '5.2.08 Diferencia de Cambio Negativa', debe: absDiff, haber: 0 });
          lineasDc.push({ plan_cuenta_id: ctaProv?.id || null, cuenta_contable: '2.1.01 Proveedores', debe: 0, haber: absDiff });
        } else {
          lineasDc.push({ plan_cuenta_id: ctaProv?.id || null, cuenta_contable: '2.1.01 Proveedores', debe: absDiff, haber: 0 });
          lineasDc.push({ plan_cuenta_id: ctaDcPos?.id || null, cuenta_contable: '4.2.01 Diferencia de Cambio Positiva', debe: 0, haber: absDiff });
        }
      }
      defaultAsientoService.createAsiento({
        fecha: fch,
        tipo_origen: 'diferencia_cambio',
        origen_id: id,
        concepto: `Dif. de cambio ${factura.moneda} (${factura.numero || `#${factura.id}`})`,
        lineas: lineasDc,
      });
    }
  }

  return id;
}

  eliminarImputacion(id) {
    const impId = Number(id);
    const asientoRepo = new BaseRepository({ model: MODELS.asientos });
    asientoRepo.query().where('tipo_origen', 'diferencia_cambio').where('origen_id', impId).delete();
    return this.impRepo.delete(impId);
  }

  autoImputarAnticipos({ dominio, factura_id } = {}) {
    if (!['compras', 'ventas'].includes(dominio)) return [];
    const isVentas = dominio === 'ventas';
    const docRepo = isVentas ? ventaRepo : compraRepo;
    const factura = docRepo.findById(Number(factura_id));
    if (!factura || factura.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO) return [];
    const contactoId = factura.contacto_id ? Number(factura.contacto_id) : null;
    if (!contactoId) return [];
    let restante = Number(Math.max(0, Number(factura.total || 0) - getFacturaImputado(dominio, factura.id)).toFixed(2));
    if (restante <= 0.005) return [];

    const fechaImp = String(factura.fecha || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    const candidatos = [];
    const compRepo = isVentas ? cobroRepo : pagoRepo;
    const tipoComp = isVentas ? TIPOS_COMPROBANTE_TESORERIA.COBRO : TIPOS_COMPROBANTE_TESORERIA.PAGO;
    const anticipos = compRepo.query()
      .select('id', 'fecha')
      .where('contacto_id', contactoId)
      .where('estado', ESTADOS_COBRO.CONFIRMADO)
      .orderBy('fecha', 'ASC')
      .orderBy('id', 'ASC')
      .all();
    for (const a of anticipos) {
      const disp = getComprobanteDisponible(dominio, tipoComp, a.id);
      if (disp.disponible > 0 && (disp.moneda || 'ARS') === (factura.moneda || 'ARS')) {
        candidatos.push({ tipo: tipoComp, id: a.id, fecha: a.fecha, disponible: disp.disponible });
      }
    }
    const ncs = docRepo.query()
      .select('id', 'fecha')
      .where('contacto_id', contactoId)
      .where('clase_documento', CLASES_DOCUMENTO.NOTA_CREDITO)
      .whereNotIn('estado', [ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.PRESUPUESTO, ESTADOS_VENTA.ANULADA, ESTADOS_PEDIDO.CANCELADO])
      .orderBy('fecha', 'ASC')
      .orderBy('id', 'ASC')
      .all();
    for (const nc of ncs) {
      const disp = getComprobanteDisponible(dominio, 'nota_credito', nc.id);
      if (disp.disponible > 0 && (disp.moneda || 'ARS') === (factura.moneda || 'ARS')) {
        candidatos.push({ tipo: 'nota_credito', id: nc.id, fecha: nc.fecha, disponible: disp.disponible });
      }
    }
    candidatos.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || (a.id - b.id));

    const creadas = [];
    for (const cand of candidatos) {
      if (restante <= 0.005) break;
      const monto = Number(Math.min(cand.disponible, restante).toFixed(2));
      if (monto <= 0) continue;
      const impId = this.crearImputacion({
        fecha: fechaImp,
        dominio,
        comprobante_tipo: cand.tipo,
        comprobante_id: cand.id,
        factura_id: factura.id,
        monto_imputado: monto,
        origen: 'automatica',
      });
      creadas.push(impId);
      restante = Number((restante - monto).toFixed(2));
    }
    return creadas;
  }

  quitarImputacionesAutomaticas(dominio, facturaId) {
    const rows = impRepo.query()
      .select('id')
      .where('dominio', dominio)
      .where('factura_id', Number(facturaId))
      .where('origen', 'automatica')
      .all();
    for (const r of rows) impRepo.delete(r.id);
    return rows.length;
  }

  getCartera({ dominio = 'ventas', fecha_corte = null } = {}) {
    const isVentas = dominio !== 'compras';
    const dom = isVentas ? DOMINIOS_COMERCIALES.VENTAS : DOMINIOS_COMERCIALES.COMPRAS;
    const docRepo = isVentas ? ventaRepo : compraRepo;
    const corte = String(fecha_corte || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const terminos = new Map(terminoPagoRepo.findAll().map(t => [Number(t.id), Number(t.dias || 0)]));
    const promesas = promesaRepo.findAll({ orderBy: 'fecha_promesa DESC, id DESC' });
    const promesaPorContacto = new Map();
    for (const p of promesas) {
      const clave = `${p.dominio}:${p.contacto_id}`;
      if (!promesaPorContacto.has(clave)) promesaPorContacto.set(clave, p);
    }

    const facturas = docRepo.query('f')
      .select("f.id, f.contacto_id, f.fecha, f.fecha_vencimiento, f.termino_pago_id, f.numero, f.total, COALESCE(co.nombre, '') AS contacto_nombre")
      .leftJoin('contactos', 'co', 'co.id', 'f.contacto_id')
      .where('f.clase_documento', '!=', CLASES_DOCUMENTO.NOTA_CREDITO)
      .whereNotIn('f.estado', [ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.PRESUPUESTO, ESTADOS_VENTA.ANULADA, ESTADOS_PEDIDO.CANCELADO])
      .orderBy('f.fecha', 'ASC')
      .all();

    const porContacto = new Map();
    for (const f of facturas) {
      const contactoId = f.contacto_id ? Number(f.contacto_id) : null;
      if (!contactoId) continue;
      const imputado = getFacturaImputado(dom, f.id);
      const pendiente = Number(Math.max(0, Number(f.total || 0) - imputado).toFixed(2));
      if (pendiente <= 0.005) continue;
      let vencimiento = f.fecha_vencimiento ? String(f.fecha_vencimiento).slice(0, 10) : null;
      if (!vencimiento && f.termino_pago_id && terminos.has(Number(f.termino_pago_id))) {
        const base = new Date(`${String(f.fecha).slice(0, 10)}T00:00:00Z`);
        base.setUTCDate(base.getUTCDate() + (terminos.get(Number(f.termino_pago_id)) || 0));
        vencimiento = base.toISOString().slice(0, 10);
      }
      if (!vencimiento) vencimiento = String(f.fecha || corte).slice(0, 10);
      const bucket = calcAgingBucket(vencimiento, corte);
      const diasMora = Math.max(0, Math.floor((new Date(`${corte}T00:00:00Z`) - new Date(`${vencimiento}T00:00:00Z`)) / 86400000));
      if (!porContacto.has(contactoId)) {
        porContacto.set(contactoId, {
          contacto_id: contactoId,
          contacto_nombre: f.contacto_nombre || '',
          saldo: 0,
          corriente: 0,
          d1_30: 0,
          d31_60: 0,
          d61_90: 0,
          mas_90: 0,
          vencido: 0,
          dias_mora_max: 0,
          cantidad_facturas: 0,
          promesa: promesaPorContacto.get(`${dom}:${contactoId}`) || null,
        });
      }
      const row = porContacto.get(contactoId);
      row.saldo = Number((row.saldo + pendiente).toFixed(2));
      row[bucket] = Number((row[bucket] + pendiente).toFixed(2));
      if (bucket !== 'corriente') row.vencido = Number((row.vencido + pendiente).toFixed(2));
      row.dias_mora_max = Math.max(row.dias_mora_max, diasMora);
      row.cantidad_facturas += 1;
    }
    return [...porContacto.values()].sort((a, b) => b.saldo - a.saldo);
  }

  registrarPromesaPago({ contacto_id, dominio = 'ventas', fecha_promesa, monto = 0, nota = '' } = {}, user = null) {
    const contactoId = contacto_id ? Number(contacto_id) : null;
    if (!contactoId) throw new Error('Indicá el contacto de la promesa');
    if (!['compras', 'ventas'].includes(dominio)) throw new Error('Dominio inválido (compras/ventas)');
    const fechaP = String(fecha_promesa || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaP)) throw new Error('Indicá la fecha prometida');
    return promesaRepo.create({
      contacto_id: contactoId,
      dominio,
      fecha_promesa: fechaP,
      monto: Number(Number(monto || 0).toFixed(2)),
      nota: String(nota || '').trim(),
      usuario_id: user?.id ? Number(user.id) : null,
    });
  }

  getEstadoCuentaContacto(contactoId, dominio = 'ventas') {
  const cId = Number(contactoId);
  const isVentas = dominio !== 'compras';
  const table = isVentas ? 'ventas' : 'compras';
  const docRepo = isVentas ? ventaRepo : compraRepo;

  const facturas = docRepo.query()
    .select('id', 'fecha', 'numero', 'tipo_comprobante', 'clase_documento', 'moneda', 'tipo_cambio', 'total', 'estado')
    .where('contacto_id', cId)
    .where('clase_documento', '!=', CLASES_DOCUMENTO.NOTA_CREDITO)
    .whereNotIn('estado', [ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.PRESUPUESTO, ESTADOS_VENTA.ANULADA, ESTADOS_PEDIDO.CANCELADO])
    .orderBy('fecha', 'ASC')
    .orderBy('id', 'ASC')
    .all()
    .map(f => {
      const imputado = getFacturaImputado(dominio, f.id);
      const pendiente = Number(Math.max(0, Number(f.total || 0) - imputado).toFixed(2));
      return { ...f, imputado, pendiente };
    });

  const comprobantes = [];
  if (isVentas) {
    const cobros = cobroRepo.query()
      .select('id', 'fecha', 'numero', 'metodo', 'monto', 'moneda', 'tipo_cambio')
      .where('contacto_id', cId)
      .where('estado', ESTADOS_COBRO.CONFIRMADO)
      .orderBy('fecha', 'ASC')
      .orderBy('id', 'ASC')
      .all();
    for (const c of cobros) {
      const disp = getComprobanteDisponible('ventas', 'cobro', c.id);
      comprobantes.push({ ...c, comprobante_tipo: TIPOS_COMPROBANTE_TESORERIA.COBRO, total: disp.total, imputado: disp.imputado, disponible: disp.disponible });
    }
  } else {
    const pagos = pagoRepo.query()
      .select('id', 'fecha', 'numero', 'metodo', 'monto', 'total_retenciones', 'total_bruto', 'moneda', 'tipo_cambio')
      .where('contacto_id', cId)
      .where('estado', ESTADOS_COBRO.CONFIRMADO)
      .orderBy('fecha', 'ASC')
      .orderBy('id', 'ASC')
      .all();
    for (const p of pagos) {
      const disp = getComprobanteDisponible('compras', 'pago', p.id);
      comprobantes.push({ ...p, comprobante_tipo: TIPOS_COMPROBANTE_TESORERIA.PAGO, total: disp.total, imputado: disp.imputado, disponible: disp.disponible });
    }
  }

  const ncs = docRepo.query()
    .select('id', 'fecha', 'numero', 'tipo_comprobante', 'total', 'moneda', 'tipo_cambio')
    .where('contacto_id', cId)
    .where('clase_documento', CLASES_DOCUMENTO.NOTA_CREDITO)
    .whereNotIn('estado', [ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.PRESUPUESTO, ESTADOS_VENTA.ANULADA, ESTADOS_PEDIDO.CANCELADO])
    .orderBy('fecha', 'ASC')
    .orderBy('id', 'ASC')
    .all();
  for (const nc of ncs) {
    const disp = getComprobanteDisponible(dominio, 'nota_credito', nc.id);
    comprobantes.push({ ...nc, comprobante_tipo: TIPOS_COMPROBANTE_TESORERIA.NOTA_CREDITO, total: disp.total, imputado: disp.imputado, disponible: disp.disponible });
  }

  const imputaciones = impRepo.query('i')
    .select('i.*', 'f.numero AS factura_numero', 'f.total AS factura_total')
    .innerJoin(table, 'f', 'f.id', 'i.factura_id')
    .where('i.dominio', dominio)
    .where('f.contacto_id', cId)
    .orderBy('i.fecha', 'DESC')
    .orderBy('i.id', 'DESC')
    .all();

  return { contacto_id: cId, dominio, facturas, comprobantes, imputaciones };
}

  getCuadreCuentasCorrientes({
  fecha_corte,
  cuentaClientes = '1.1.03',
  cuentaProveedores = '2.1.01',
} = {}) {
  const corte = fecha_corte || new Date().toISOString().slice(0, 10);

  const calcDominio = (dominio, codigoCuenta) => {
    const isVentas = dominio === 'ventas';
    const docRepo = isVentas ? ventaRepo : compraRepo;
    const cta = planCuentaRepo.query().where('codigo', codigoCuenta).get();
    let saldoContable = 0;
    if (cta) {
      const row = asientoLineaRepo.query('al')
        .select('COALESCE(SUM(al.debe - al.haber), 0) AS neto')
        .innerJoin('asientos', 'a', 'a.id', 'al.asiento_id')
        .where('al.plan_cuenta_id', cta.id)
        .where('a.estado', ESTADOS_ASIENTO.CONFIRMADO)
        .get();
      saldoContable = Number((isVentas ? (row?.neto || 0) : -(row?.neto || 0)).toFixed(2));
    }

    const facturas = docRepo.query()
      .select('id', 'fecha', 'fecha_vencimiento', 'total')
      .where('clase_documento', '!=', CLASES_DOCUMENTO.NOTA_CREDITO)
      .whereNotIn('estado', [ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.PRESUPUESTO, ESTADOS_VENTA.ANULADA, ESTADOS_PEDIDO.CANCELADO])
      .all();

    const aging = { corriente: 0, d1_30: 0, d31_60: 0, d61_90: 0, mas_90: 0 };
    let totalPendienteFacturas = 0;
    for (const f of facturas) {
      const pend = Math.max(0, Number(f.total || 0) - getFacturaImputado(dominio, f.id));
      if (pend <= 0.01) continue;
      totalPendienteFacturas += pend;
      const bucket = calcAgingBucket(f.fecha_vencimiento || f.fecha, corte);
      aging[bucket] = Number((aging[bucket] + pend).toFixed(2));
    }

    // Restar anticipos / cobros / pagos / NC sin imputar
    let totalSinImputar = 0;
    if (isVentas) {
      const cobros = cobroRepo.query().select('id').where('estado', ESTADOS_COBRO.CONFIRMADO).all();
      for (const c of cobros) totalSinImputar += getComprobanteDisponible('ventas', 'cobro', c.id).disponible;
    } else {
      const pagos = pagoRepo.query().select('id').where('estado', ESTADOS_PAGO.CONFIRMADO).all();
      for (const p of pagos) totalSinImputar += getComprobanteDisponible('compras', 'pago', p.id).disponible;
    }
    const ncs = docRepo.query()
      .select('id')
      .where('clase_documento', CLASES_DOCUMENTO.NOTA_CREDITO)
      .whereNotIn('estado', [ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.PRESUPUESTO, ESTADOS_VENTA.ANULADA, ESTADOS_PEDIDO.CANCELADO])
      .all();
    for (const nc of ncs) totalSinImputar += getComprobanteDisponible(dominio, 'nota_credito', nc.id).disponible;

    const saldoOperativo = Number((totalPendienteFacturas - totalSinImputar).toFixed(2));
    const diferencia = Number((saldoContable - saldoOperativo).toFixed(2));

    return {
      cuenta_codigo: codigoCuenta,
      cuenta_nombre: cta?.nombre || '',
      saldo_contable: saldoContable,
      pendiente_facturas: Number(totalPendienteFacturas.toFixed(2)),
      anticipos_sin_imputar: Number(totalSinImputar.toFixed(2)),
      saldo_operativo: saldoOperativo,
      diferencia,
      cuadrado: Math.abs(diferencia) < 0.05,
      aging,
    };
  };

    return {
      fecha_corte: corte,
      clientes: calcDominio('ventas', cuentaClientes),
      proveedores: calcDominio('compras', cuentaProveedores),
    };
  }
}

export const defaultImputacionService = new ImputacionService();

export const getFacturaImputado = (...args) => defaultImputacionService.getFacturaImputado(...args);
export const getFacturasImputadasMap = (...args) => defaultImputacionService.getFacturasImputadasMap(...args);
export const getComprobanteDisponible = (...args) => defaultImputacionService.getComprobanteDisponible(...args);
export const crearImputacion = (...args) => defaultImputacionService.crearImputacion(...args);
export const eliminarImputacion = (...args) => defaultImputacionService.eliminarImputacion(...args);
export const getEstadoCuentaContacto = (...args) => defaultImputacionService.getEstadoCuentaContacto(...args);
export const autoImputarAnticipos = (...args) => defaultImputacionService.autoImputarAnticipos(...args);
export const quitarImputacionesAutomaticas = (...args) => defaultImputacionService.quitarImputacionesAutomaticas(...args);
export const getCartera = (...args) => defaultImputacionService.getCartera(...args);
export const registrarPromesaPago = (...args) => defaultImputacionService.registrarPromesaPago(...args);
export const getCuadreCuentasCorrientes = (...args) => defaultImputacionService.getCuadreCuentasCorrientes(...args);
