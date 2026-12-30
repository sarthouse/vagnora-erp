import { db } from '../../../db.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  createStateMachine,
  ESTADOS_VENTA,
  ESTADOS_COBRO,
  CLASES_DOCUMENTO,
  MOTIVOS_AJUSTE,
  REFERENCIAS_TIPO,
  CARACTERES_DOCUMENTO,
  DOMINIOS_COMERCIALES,
} from '../../../core/stateMachine.js';
import { domainBus } from '../../../core/eventBus.js';
import { MODELS } from '../../../db/models.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';
import { getEmpresaConfig, resolveNumeroDocumento, resolveVentaCaiPayload } from '../../base/services/configService.js';
import { featureEnabled } from '../../base/services/featureFlagsService.js';
import { snapshotVentaDesdeDetalle } from '../print/ventaDeclarativo.js';
import { operacionStockRepo } from '../../inventario/services/operacionStockService.js';
import { defaultAsientoService } from '../../contabilidad/services/asientoService.js';
import { getFacturaImputado, getFacturasImputadasMap, quitarImputacionesAutomaticas } from '../../tesoreria/services/imputacionService.js';
import { round2 } from '../../../core/formatUtils.js';
import { validateComprobanteFiscal, resolveNotaTipoFromOrigen, extractLetraComprobante, normalizeMoneda, tipoComprobanteDefaultAfip } from '../../afip/services/fiscalRules.js';
import { resolveTipoCambio } from '../../contabilidad/services/contabilidadAvanzadaService.js';
import { incrementarUsoCupon } from './comercialReglasService.js';
import { calcularFechaVencimiento, getContactoCondiciones, resolverPrecioLista, resolverPresentacionParaProducto, normalizarCantidadCompra } from '../../comercial/services/condicionesComercialesService.js';
import { sanitizeDocumentoLineas, computeDocumentoTotales, validateLineasImpuestos, assertNumeroDocumentoLibre } from '../../comercial/services/documentoComercialHelper.js';
import { registerDomainSubscribers } from '../../domainEvents.js';
import {
  aplicarImputacionNotaCreditoVenta,
  syncUltimoPrecioProductos,
} from './ventaEfectosHelper.js';

export const VENTA_SM = createStateMachine({
  [ESTADOS_VENTA.PRESUPUESTO]: [ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA, ESTADOS_VENTA.ANULADA],
  [ESTADOS_VENTA.BORRADOR]: [ESTADOS_VENTA.PRESUPUESTO, ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA, ESTADOS_VENTA.ANULADA],
  [ESTADOS_VENTA.CONFIRMADA]: [ESTADOS_VENTA.ENTREGADA, ESTADOS_VENTA.ANULADA],
  [ESTADOS_VENTA.ENTREGADA]: [ESTADOS_VENTA.ANULADA],
  [ESTADOS_VENTA.ANULADA]: [],
}, { label: 'Venta' });

export const ventaRepo = new BaseRepository({
  model: MODELS.ventas,
  defaultOrder: 'fecha DESC, id DESC',
});
const ventaLineaRepo = new BaseRepository({ model: MODELS.venta_lineas });
const ventaImpuestoRepo = new BaseRepository({ model: MODELS.venta_impuestos });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const loteRepo = new BaseRepository({ model: MODELS.lotes });
const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const empresaRepo = new BaseRepository({ model: MODELS.empresa_config });
const diarioRepo = new BaseRepository({ model: MODELS.diarios });
const puntoVentaRepo = new BaseRepository({ model: MODELS.puntos_venta });
const cobroRepo = new BaseRepository({ model: MODELS.cobros });
const usuarioRepoVen = new BaseRepository({ model: MODELS.usuarios });

function resolverVendedorVenta(b = {}, contactoId = null, condContacto = null) {
  const explicito = b.vendedor_usuario_id;
  const ctoBase = contactoId ? contactoRepo.findById(Number(contactoId)) : null;
  const elegido = explicito !== undefined && explicito !== null && explicito !== ''
    ? Number(explicito)
    : (ctoBase?.vendedor_usuario_id ? Number(ctoBase.vendedor_usuario_id) : (condContacto?.vendedor_usuario_id ? Number(condContacto.vendedor_usuario_id) : null));
  if (!elegido) return null;
  const usr = usuarioRepoVen.findById(elegido);
  if (!usr) throw new Error('El vendedor indicado no existe.');
  const empAct = (() => { try { return getActiveEmpresaId(); } catch { return null; } })();
  if (empAct && usr.empresa_id && Number(usr.empresa_id) !== Number(empAct)) {
    throw new Error('El vendedor indicado pertenece a otra empresa.');
  }
  void contactoId;
  return elegido;
}

function resolverComisionistaVenta(b = {}, contactoId = null, condContacto = null) {
  const explicito = b.comisionista_contacto_id;
  const ctoBase = contactoId ? contactoRepo.findById(Number(contactoId)) : null;
  const elegido = explicito !== undefined && explicito !== null && explicito !== ''
    ? Number(explicito)
    : (ctoBase?.comisionista_contacto_id ? Number(ctoBase.comisionista_contacto_id) : (condContacto?.comisionista_contacto_id ? Number(condContacto.comisionista_contacto_id) : null));
  if (!elegido) return null;
  const cto = contactoRepo.findById(elegido);
  if (!cto) throw new Error('El comisionista indicado no existe.');
  const empAct = (() => { try { return getActiveEmpresaId(); } catch { return null; } })();
  if (empAct && cto.empresa_id && Number(cto.empresa_id) !== Number(empAct)) {
    throw new Error('El comisionista indicado pertenece a otra empresa.');
  }
  void contactoId;
  return elegido;
}

/**
 * Presentaciones en ventas: opción apagada por empresa por defecto. Apagada,
 * se descarta cualquier snapshot entrante y vender se comporta como siempre;
 * encendida, la cantidad se normaliza a paquetes enteros y queda snapshot.
 */
function aplicarPresentacionesVenta(lineas) {
  if (!Array.isArray(lineas)) return lineas;
  const usa = featureEnabled('ventas', 'presentaciones');
  const vacio = { presentacion_id: null, presentacion_denominacion: '', cantidad_paquete: 1, cantidad_paquetes: 0, precio_paquete: 0 };
  return lineas.map(l => {
    if (!l?.presentacion_id && !l?.presentacion_denominacion) return l;
    if (!usa) return { ...l, ...vacio };
    if (!l.producto_id) return { ...l, ...vacio };
    const res = resolverPresentacionParaProducto(l.producto_id, l.presentacion_id, Number(l.cantidad) || 0);
    if (!res) return { ...l, ...vacio };
    const paq = Number(res.presentacion.cantidad_paquete) || 1;
    const cantNorm = normalizarCantidadCompra(Number(l.cantidad) || 0, { cantidad_paquete: paq });
    return { ...l, ...res.snapshot, cantidad: cantNorm, cantidad_paquetes: Number((cantNorm / paq).toFixed(4)) };
  });
}

function sanitizeVentaLineas(lineas, caracter = 'fiscal', tipoComp = 'FA-B', catalogoImpuestos = null) {
  return sanitizeDocumentoLineas(lineas, {
    caracter,
    tipoComprobante: tipoComp,
    defaultUdm: 'pares',
    allowTiposLinea: true,
    catalogoImpuestos,
  });
}

export class VentaService {
  /**
   * @param {object} [deps]
   */
  constructor({
    ventaRepo: vRepo = ventaRepo,
    ventaLineaRepo: vlRepo = ventaLineaRepo,
    ventaImpuestoRepo: viRepo = ventaImpuestoRepo,
    productoRepo: pRepo = productoRepo,
    plantillaRepo: plRepo = plantillaRepo,
    contactoRepo: cRepo = contactoRepo,
    empresaRepo: eRepo = empresaRepo,
    diarioRepo: dRepo = diarioRepo,
    puntoVentaRepo: pvRepo = puntoVentaRepo,
    cobroRepo: coRepo = cobroRepo,
    operacionStockRepo: osRepo = operacionStockRepo,
    asientoService = defaultAsientoService,
    bus = domainBus,
    registerSubscribers = registerDomainSubscribers,
  } = {}) {
    this.ventaRepo = vRepo;
    this.ventaLineaRepo = vlRepo;
    this.ventaImpuestoRepo = viRepo;
    this.productoRepo = pRepo;
    this.plantillaRepo = plRepo;
    this.contactoRepo = cRepo;
    this.empresaRepo = eRepo;
    this.diarioRepo = dRepo;
    this.puntoVentaRepo = pvRepo;
    this.cobroRepo = coRepo;
    this.operacionStockRepo = osRepo;
    this.asientoService = asientoService;
    this.domainBus = bus;
    this.registerSubscribers = registerSubscribers;
  }

  listVentas({ contacto_id, cliente_id, estado, clase, desde, hasta, pagination = null, incluir_archivadas = false, vendedor_usuario_id = null } = {}) {
    const applyFilters = (qb) => {
      const filterId = contacto_id || cliente_id;
      if (filterId) qb.where('v.contacto_id', Number(filterId));
      if (estado) qb.where('v.estado', estado);
      if (clase) qb.where('v.clase_documento', clase);
      if (desde) qb.where('v.fecha', '>=', String(desde).slice(0, 10));
      if (hasta) qb.where('v.fecha', '<=', String(hasta).slice(0, 10));
      if (vendedor_usuario_id) qb.where('v.vendedor_usuario_id', Number(vendedor_usuario_id));
      return qb;
    };
    const baseQuery = () => applyFilters(this.ventaRepo.query('v')
      .select('v.*', 'v.contacto_id as cliente_id', 'c.nombre as cliente_nombre', 'c.nombre as contacto_nombre', "COALESCE(u.nombre, u.username, '') as vendedor_nombre", "COALESCE(comi.nombre, '') as comisionista_nombre")
      .innerJoin('contactos', 'c', 'c.id', 'v.contacto_id')
      .leftJoin('usuarios', 'u', 'u.id', 'v.vendedor_usuario_id')
      .leftJoin('contactos', 'comi', 'comi.id', 'v.comisionista_contacto_id')
      .orderBy('v.fecha', 'DESC')
      .orderBy('v.id', 'DESC'));

    // Batch: una sola consulta de imputados para todo el conjunto (evita
    // una SUM por fila en listados y KPIs).
    const conCobrado = (rows = []) => {
      const imputados = getFacturasImputadasMap('ventas', rows.map((v) => v.id));
      return rows.map(({ snapshot_json, ...v }) => ({ ...v, cobrado: imputados.get(Number(v.id)) || 0 }));
    };

    if (pagination) {
      const qb = baseQuery();
      if (!incluir_archivadas) qb.where('v.archivado', 0);
      else qb.incluirArchivadas();
      qb.searchWhere(['v.numero', 'v.tipo_comprobante', 'c.nombre'], pagination.search);
      const pageRes = qb.paginate({
        ...pagination,
        allowedSortCols: { fecha: 'v.fecha', numero: 'v.numero', total: 'v.total', estado: 'v.estado', cliente_nombre: 'c.nombre', id: 'v.id' },
      });
      // KPIs del listado sobre el mismo conjunto filtrado que la tabla
      // (estado/clase/búsqueda/archivadas), con las fórmulas de la vista.
      const todasQ = applyFilters(this.ventaRepo.query('v').select('v.*'))
        .innerJoin('contactos', 'c', 'c.id', 'v.contacto_id');
      if (!incluir_archivadas) todasQ.where('v.archivado', 0);
      else todasQ.incluirArchivadas();
      todasQ.searchWhere(['v.numero', 'v.tipo_comprobante', 'c.nombre'], pagination.search);
      const todas = conCobrado(todasQ.all());
      const cobradoPorId = new Map(todas.map((v) => [Number(v.id), v.cobrado]));
      const esBorrador = (v) => [ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.PRESUPUESTO].includes(v.estado);
      const conf = todas.filter(v => !esBorrador(v) && v.estado !== ESTADOS_VENTA.ANULADA);
      const kpis = {
        confirmadas_total: round2(conf.reduce((s, v) => s + (v.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? -Number(v.total || 0) : Number(v.total || 0)), 0)),
        presupuestos: todas.filter(esBorrador).length,
        cobrado: round2(todas.reduce((s, v) => s + Number(v.cobrado || 0), 0)),
        por_cobrar: round2(todas.reduce((s, v) => s + Math.max(0, Number(v.total || 0) - Number(v.cobrado || 0)), 0)),
      };
      return {
        ...pageRes,
        items: pageRes.items.map((v) => ({ ...v, cobrado: cobradoPorId.get(Number(v.id)) ?? 0 })),
        kpis,
      };
    }
    const todasQ = baseQuery();
    if (incluir_archivadas) todasQ.incluirArchivadas();
    return conCobrado(todasQ.all());
  }

  getVentaById(id) {
  const venta = ventaRepo.query('v')
    .select(
      'v.*',
      'v.contacto_id as cliente_id',
      'c.nombre as cliente_nombre',
      'c.nombre as contacto_nombre',
      'c.razon_social as cliente_razon_social',
      'c.tipo_documento as cliente_tipo_documento',
      'c.cuit as cliente_cuit',
      'c.condicion_iva as cliente_condicion_iva',
      "COALESCE(NULLIF(c.direccion_fiscal, ''), c.direccion, '') as cliente_direccion",
      'c.localidad as cliente_localidad',
      'c.provincia as cliente_provincia',
      'c.codigo_postal as cliente_codigo_postal',
      'c.telefono as cliente_telefono',
      'c.email as cliente_email',
      "COALESCE(u.nombre, u.username, '') as vendedor_nombre",
      "COALESCE(comi.nombre, '') as comisionista_nombre",
    )
    .innerJoin('contactos', 'c', 'c.id', 'v.contacto_id')
    .leftJoin('usuarios', 'u', 'u.id', 'v.vendedor_usuario_id')
    .leftJoin('contactos', 'comi', 'comi.id', 'v.comisionista_contacto_id')
    .where('v.id', Number(id))
    .get();
  if (!venta) return null;

  const lineas = ventaLineaRepo.query('vl')
    .select('vl.*', 'COALESCE(p.nombre, vl.descripcion) as producto_nombre', "COALESCE(p.sku, '') as sku")
    .leftJoin('productos', 'p', 'p.id', 'vl.producto_id')
    .where('vl.venta_id', Number(id))
    .orderBy('vl.orden', 'ASC').orderBy('vl.id', 'ASC')
    .all();

  const cobros = cobroRepo.query('cb')
    .select('cb.*', 'ct.nombre as cuenta_nombre')
    .leftJoin('cuentas', 'ct', 'ct.id', 'cb.cuenta_id')
    .where('cb.venta_id', Number(id))
    .orderBy('cb.fecha', 'DESC')
    .orderBy('cb.id', 'DESC')
    .all();

  const impuestos = ventaImpuestoRepo.findWhere({ venta_id: Number(id) }, { orderBy: 'id ASC' });
  const seriales = new BaseRepository({ model: MODELS.venta_linea_seriales }).query('vls')
    .select('vls.*', 'ss.garantia_hasta as garantia_hasta')
    .leftJoin('stock_seriales', 'ss', 'ss.id', 'vls.serial_id')
    .where('vls.venta_id', Number(id))
    .orderBy('vls.id', 'ASC')
    .all();
  const cobrado = getFacturaImputado('ventas', id);
  return {
    venta: {
      ...venta,
      cobrado: Number(cobrado.toFixed(2)),
      saldo_pendiente: Number(Math.max(0, (Number(venta.total) || 0) - cobrado).toFixed(2)),
    },
    lineas,
    impuestos,
    cobros,
    seriales,
  };
}

  assertLimiteCredito({ contactoId, total, claseDocumento = CLASES_DOCUMENTO.FACTURA, excludeVentaId = null, skip = false } = {}) {
    if (skip || !contactoId) return;
    const contacto = this.contactoRepo.findById(Number(contactoId));
    const limite = Number(contacto?.limite_credito || 0);
    if (!contacto || !(limite > 0)) return;
    const signoDe = (clase) => (clase === CLASES_DOCUMENTO.NOTA_CREDITO ? -1 : 1);
    const ventasVigentes = this.ventaRepo.query('v')
      .where('v.contacto_id', Number(contactoId))
      .whereIn('v.estado', [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA])
      .all()
      .filter(v => Number(v.id) !== Number(excludeVentaId || 0) && Number(v.solo_documental || 0) !== 1);
    const debe = round2(ventasVigentes.reduce((s, v) => s + signoDe(v.clase_documento) * Number(v.total || 0), 0));
    const cobrado = round2(this.cobroRepo.query('c')
      .where('c.contacto_id', Number(contactoId))
      .where('c.estado', ESTADOS_COBRO.CONFIRMADO)
      .all()
      .reduce((s, c) => s + Number(c.monto || 0), 0));
    const saldoActual = round2(debe - cobrado);
    const prospectivo = round2(saldoActual + signoDe(claseDocumento) * Number(total || 0));
    if (prospectivo > limite + 0.005) {
      throw new Error(`Límite de crédito excedido para ${contacto.nombre || 'el cliente'}: saldo actual $${saldoActual.toLocaleString('es-AR')} + venta $${Number(total || 0).toLocaleString('es-AR')} supera el límite de $${limite.toLocaleString('es-AR')} (disponible $${Math.max(0, round2(limite - saldoActual)).toLocaleString('es-AR')}).`);
    }
  }

  createVenta(b, user = null) {
  const contactoId = Number(b.contacto_id || b.cliente_id || 0);
  if (!contactoId) throw new Error('Debe seleccionar un cliente');

  const estado = b.estado || ESTADOS_VENTA.CONFIRMADA;
  const caracter = b.caracter === CARACTERES_DOCUMENTO.INTERNO ? CARACTERES_DOCUMENTO.INTERNO : CARACTERES_DOCUMENTO.FISCAL;
  const claseDocumento = Object.values(CLASES_DOCUMENTO).includes(b.clase_documento)
    ? b.clase_documento
    : CLASES_DOCUMENTO.FACTURA;
  const defaultTipo = tipoComprobanteDefaultAfip({ claseDocumento, letra: 'B' });
  const defaultInterno = claseDocumento === CLASES_DOCUMENTO.NOTA_CREDITO ? 'NCX' : claseDocumento === CLASES_DOCUMENTO.NOTA_DEBITO ? 'NDX' : 'FX';
  let tipoComprobante = caracter === CARACTERES_DOCUMENTO.INTERNO
    ? ((b.tipo_comprobante && b.tipo_comprobante !== 'INT' ? b.tipo_comprobante : defaultInterno).trim())
    : ((b.tipo_comprobante || defaultTipo).trim() || defaultTipo);
  const motivoAjuste = (b.motivo_ajuste || (claseDocumento === CLASES_DOCUMENTO.NOTA_CREDITO ? MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA : claseDocumento === CLASES_DOCUMENTO.NOTA_DEBITO ? MOTIVOS_AJUSTE.DIFERENCIA_PRECIO : '')).trim();
  const revierteStock = claseDocumento === CLASES_DOCUMENTO.NOTA_CREDITO
    ? (b.revierte_stock !== undefined
      ? (Number(b.revierte_stock) === 1 || b.revierte_stock === true)
      : motivoAjuste === MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA)
    : false;
  let cbteAsoc = (b.cbte_asoc || '').trim();

  if (claseDocumento === CLASES_DOCUMENTO.NOTA_CREDITO || claseDocumento === CLASES_DOCUMENTO.NOTA_DEBITO) {
    const origId = b.comprobante_origen_id ? Number(b.comprobante_origen_id) : 0;
    if (caracter === 'fiscal' && estado !== ESTADOS_VENTA.BORRADOR && estado !== ESTADOS_VENTA.PRESUPUESTO && !origId) {
      throw new Error('Las Notas de Crédito y Débito fiscales requieren vincular una factura confirmada asociada.');
    }
    if (origId) {
      const orig = this.ventaRepo.findById(origId);
      if (!orig) throw new Error('Comprobante origen asociado no encontrado.');
      if (![ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(orig.estado)) {
        throw new Error('El comprobante asociado debe estar Confirmado o Entregado.');
      }
      if (Number(orig.contacto_id) !== contactoId) {
        throw new Error('El comprobante asociado pertenece a otro cliente.');
      }
      const expectedTipo = resolveNotaTipoFromOrigen(orig.tipo_comprobante, claseDocumento);
      if (!b.tipo_comprobante) {
        tipoComprobante = expectedTipo;
      } else {
        const expLetra = extractLetraComprobante(expectedTipo);
        const gotLetra = extractLetraComprobante(tipoComprobante);
        if (expLetra && gotLetra && expLetra !== gotLetra) {
          throw new Error(`La nota debe heredar la letra ${expLetra} de la factura asociada (${orig.tipo_comprobante}).`);
        }
      }
      if (!cbteAsoc) cbteAsoc = orig.numero || `Cbte #${orig.id}`;
      if (claseDocumento === CLASES_DOCUMENTO.NOTA_CREDITO && revierteStock && Array.isArray(b.lineas)) {
        const origLineas = ventaLineaRepo.findWhere({ venta_id: orig.id });
        const hasProd = b.lineas.some(l => Number(l.cantidad || 0) > 0 && Number(l.producto_id || 0) > 0);
        if (!hasProd && estado !== ESTADOS_VENTA.BORRADOR && estado !== ESTADOS_VENTA.PRESUPUESTO) {
          throw new Error('Para revertir stock debés incluir al menos un producto válido.');
        }
        for (const reqL of b.lineas) {
          const cant = Number(reqL.cantidad || 0);
          if (!(cant > 0) || !reqL.producto_id) continue;
          const totalOrig = origLineas
            .filter(ol => Number(ol.producto_id) === Number(reqL.producto_id))
            .reduce((s, ol) => s + Number(ol.cantidad || 0), 0);
          if (totalOrig > 0 && cant > totalOrig + 0.0001) {
            throw new Error(`La cantidad a devolver (${cant}) supera la facturada (${totalOrig}).`);
          }
        }
      }
    }
  }

  const empIva = getEmpresaConfig()?.condicion_iva || '';
  const cliRow = contactoRepo.findById(contactoId);
  if (!cliRow) throw new Error('Cliente no encontrado');
  if (b.validar_fiscal !== false) {
    validateComprobanteFiscal({
      caracter,
      tipoComprobante,
      emisorCondIva: empIva,
      receptorCondIva: cliRow.condicion_iva || 'Consumidor Final',
      estado,
    });
  }
  const impMapVenta = validateLineasImpuestos(b.lineas, { dominio: DOMINIOS_COMERCIALES.VENTAS });

  const diarioId = b.diario_id
    ? Number(b.diario_id)
    : (defaultAsientoService.resolveDiario({ tipo: 'ventas', caracter })?.id || null);

  const diarioRow = diarioId ? diarioRepo.findById(diarioId) : null;
  if (diarioRow && estado !== ESTADOS_VENTA.PRESUPUESTO && estado !== ESTADOS_VENTA.BORRADOR) {
    const diarioEsFiscal = Number(diarioRow.es_fiscal) === 1 || diarioRow.caracter === CARACTERES_DOCUMENTO.FISCAL;
    if (!diarioEsFiscal && caracter === 'fiscal') {
      throw new Error(`El diario "${diarioRow.nombre}" no es fiscal: solo permite comprobantes internos X (FX, NCX, NDX).`);
    }
    if (diarioEsFiscal && caracter === 'interno') {
      throw new Error(`El diario "${diarioRow.nombre}" es fiscal: solo permite comprobantes fiscales (A, B, C).`);
    }
  }
  const puntoVentaFinal = (b.punto_venta !== undefined && b.punto_venta !== null && String(b.punto_venta).trim() !== '')
    ? String(b.punto_venta).trim()
    : (diarioRow?.punto_venta_id
      ? String(puntoVentaRepo.findById(diarioRow.punto_venta_id)?.numero || '')
      : '');

  const condContacto = getContactoCondiciones(contactoId);
  const vendedorResuelto = resolverVendedorVenta(b, contactoId, condContacto);
  const comisionistaResuelto = resolverComisionistaVenta(b, contactoId, condContacto);
  const terminoPagoId = b.termino_pago_id ? Number(b.termino_pago_id) : (condContacto?.termino_pago_id || null);
  const metodoPagoId = b.metodo_pago_id ? Number(b.metodo_pago_id) : (condContacto?.metodo_pago_id || null);
  const listaPrecioId = b.lista_precio_id ? Number(b.lista_precio_id) : (condContacto?.lista_precio_id || null);

  const rawLineas = Array.isArray(b.lineas)
    ? b.lineas.map(l => {
        if ((!l.tipo_linea || l.tipo_linea === 'producto') && l.producto_id && (l.precio_unitario === undefined || l.precio_unitario === null || l.precio_unitario === '')) {
          const res = resolverPrecioLista({
            lista_precio_id: listaPrecioId,
            contacto_id: contactoId,
            producto_id: l.producto_id,
            cantidad: Number(l.cantidad) || 1,
          });
          return { ...l, precio_unitario: res.precio_unitario };
        }
        return l;
      })
    : [];
  const lineas = sanitizeVentaLineas(aplicarPresentacionesVenta(rawLineas), caracter, tipoComprobante, impMapVenta);
  const { neto, ivaMonto, alicuotaIva, impuestos, otrosImpuestosMonto, total } = computeDocumentoTotales(
    lineas,
    b.impuestos,
    { fallbackNeto: Number(b.neto) || Number(b.total) || 0, fallbackAlicuotaIva: b.alicuota_iva ?? 0, catalogoImpuestos: impMapVenta },
  );

  const fecha = b.fecha || new Date().toISOString().slice(0, 10);
  const fechaVencimiento = (b.fecha_vencimiento || '').trim() || (terminoPagoId ? calcularFechaVencimiento(fecha, terminoPagoId) : '');
  const seqBase = claseDocumento === 'nota_credito' ? 'nc_venta' : claseDocumento === 'nota_debito' ? 'nd_venta' : 'venta';
  let seqCode = seqBase;
  if (caracter === 'interno') {
    seqCode = `${seqBase}_x`;
  } else {
    const letra = String(tipoComprobante || '').split('-').pop()?.toUpperCase();
    if (letra === 'B' || letra === 'C') seqCode = `${seqBase}_${letra.toLowerCase()}`;
  }
  const codeCanonico = caracter === 'interno'
    ? (claseDocumento === 'nota_credito' ? 'NCX' : claseDocumento === 'nota_debito' ? 'NDX' : 'FX')
    : tipoComprobante;
  const numero = resolveNumeroDocumento(seqCode, b.numero, puntoVentaFinal, { code: codeCanonico });
  assertNumeroDocumentoLibre(ventaRepo, { tipo_comprobante: tipoComprobante, punto_venta: puntoVentaFinal, numero });

  const skipLimiteCredito = b.validar_limite_credito === false
    || ['woocommerce', 'mercadolibre', 'pos'].includes(String(b.external_source || '').trim().toLowerCase());
  if ([ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(estado) && !skipLimiteCredito) {
    this.assertLimiteCredito({ contactoId, total, claseDocumento });
  }

  return ventaRepo.transaction(() => {
    const id = ventaRepo.create({
      numero,
      clase_documento: claseDocumento,
      comprobante_origen_id: b.comprobante_origen_id ? Number(b.comprobante_origen_id) : null,
      motivo_ajuste: motivoAjuste,
      revierte_stock: revierteStock ? 1 : 0,
      cbte_asoc: cbteAsoc,
      diario_id: diarioId,
      caracter,
      tipo_comprobante: tipoComprobante,
      punto_venta: puntoVentaFinal,
      cae: (b.cae || '').trim(),
      cae_vto: (b.cae_vto || '').trim(),
      fecha,
      fecha_vencimiento: fechaVencimiento,
      fecha_entrega_est: (b.fecha_entrega_est || '').trim(),
      contacto_id: contactoId,
      vendedor_usuario_id: vendedorResuelto,
      comisionista_contacto_id: comisionistaResuelto,
      proyecto_id: b.proyecto_id ? Number(b.proyecto_id) : null,
      termino_pago_id: terminoPagoId,
      metodo_pago_id: metodoPagoId,
      lista_precio_id: listaPrecioId,
      jurisdiccion_codigo: (b.jurisdiccion_codigo || '').trim(),
      ubicacion_id: b.ubicacion_id ? Number(b.ubicacion_id) : null,
      estado,
      neto,
      alicuota_iva: alicuotaIva,
      iva_monto: ivaMonto,
      otros_impuestos_monto: otrosImpuestosMonto,
      total,
      moneda: normalizeMoneda(b.moneda),
      tipo_cambio: resolveTipoCambio(normalizeMoneda(b.moneda), fecha, b.tipo_cambio),
      cupon_codigo: (b.cupon_codigo || '').trim().toUpperCase(),
      external_source: (b.external_source || '').trim(),
      external_id: (b.external_id || '').trim(),
      woo_id: b.woo_id ? Number(b.woo_id) : null,
      meli_order_id: b.meli_order_id ? Number(b.meli_order_id) : null,
      pendiente_factura: (Number(b.pendiente_factura) === 1 || b.pendiente_factura === true) ? 1 : 0,
      ticket_origen_id: b.ticket_origen_id ? Number(b.ticket_origen_id) : null,
      solo_documental: (Number(b.solo_documental) === 1 || b.solo_documental === true) ? 1 : 0,
      afip_concepto: [1, 2, 3].includes(Number(b.afip_concepto)) ? Number(b.afip_concepto) : 1,
      afip_fch_serv_desde: String(b.afip_fch_serv_desde || '').trim(),
      afip_fch_serv_hasta: String(b.afip_fch_serv_hasta || '').trim(),
      afip_fch_pago: String(b.afip_fch_pago || '').trim(),
      exp_permiso_embarque: String(b.exp_permiso_embarque || '').trim(),
      exp_destino_mercaderia: String(b.exp_destino_mercaderia || '').trim(),
      exp_pais_destino: String(b.exp_pais_destino || '').trim(),
      exp_incoterm: String(b.exp_incoterm || '').trim().toUpperCase(),
      exp_tipo: [1, 2].includes(Number(b.exp_tipo)) ? Number(b.exp_tipo) : 1,
      afip_can_mis_mon_ext: ['S', 'N'].includes(b.afip_can_mis_mon_ext) ? b.afip_can_mis_mon_ext : 'N',
      observaciones: (b.observaciones || '').trim(),
    }, user);

    for (let idxLinea = 0; idxLinea < lineas.length; idxLinea++) {
      const l = lineas[idxLinea];
      ventaLineaRepo.create({
        venta_id: id,
        orden: Number(l.orden) > 0 ? Number(l.orden) : (idxLinea + 1) * 10,
        producto_id: l.producto_id,
        plantilla_id: l.plantilla_id,
        lote_id: l.lote_id || null,
        lote: l.lote || '',
        fecha_vencimiento: l.fecha_vencimiento || '',
        tipo_linea: l.tipo_linea || 'producto',
        descripcion: l.descripcion,
        cantidad: l.cantidad,
        udm: l.udm,
        precio_unitario: l.precio_unitario,
        descuento_pct: l.descuento_pct || 0,
        alicuota_iva: l.alicuota_iva,
        impuestos_json: l.impuestos_json || '[]',
        iva_monto: l.iva_monto,
        subtotal: l.subtotal,
        presentacion_id: l.presentacion_id || null,
        presentacion_denominacion: l.presentacion_denominacion || '',
        cantidad_paquete: l.cantidad_paquete || 1,
        cantidad_paquetes: l.cantidad_paquetes || 0,
        precio_paquete: l.precio_paquete || 0,
      });
    }
    for (const imp of impuestos) {
      ventaImpuestoRepo.create({
        venta_id: id,
        impuesto_id: imp.impuesto_id,
        nombre: imp.nombre,
        tipo: imp.tipo,
        base: imp.base,
        alicuota: imp.alicuota,
        monto: imp.monto,
      });
    }

    const soloDocumentalNuevo = Number(b.solo_documental) === 1 || b.solo_documental === true;
    if (!soloDocumentalNuevo && (estado === ESTADOS_VENTA.CONFIRMADA || estado === ESTADOS_VENTA.ENTREGADA)) {
      if (b.cupon_codigo) incrementarUsoCupon(b.cupon_codigo);
      syncUltimoPrecioProductos(lineas);
      if (claseDocumento === 'nota_credito' && b.comprobante_origen_id) {
        aplicarImputacionNotaCreditoVenta({ id, fecha, total, comprobanteOrigenId: b.comprobante_origen_id });
      }
      this.congelarSnapshotVenta(id);
      const eventName = estado === ESTADOS_VENTA.ENTREGADA ? 'venta.entregada' : 'venta.confirmada';
      registerDomainSubscribers();
      domainBus.emit(eventName, {
        venta: {
          id,
          numero,
          fecha,
          clase_documento: claseDocumento,
          motivo_ajuste: motivoAjuste,
          revierte_stock: revierteStock ? 1 : 0,
          caracter,
          tipo_comprobante: tipoComprobante,
          contacto_id: contactoId,
          ubicacion_id: b.ubicacion_id ? Number(b.ubicacion_id) : null,
          neto,
          iva_monto: ivaMonto,
          total,
          moneda: normalizeMoneda(b.moneda),
          tipo_cambio: resolveTipoCambio(normalizeMoneda(b.moneda), fecha, b.tipo_cambio),
          asiento_id: null,
        },
        lineas,
        impuestos,
        diarioId,
        crearOperacion: true,
        user,
      });
    }
    return id;
  });
}

  congelarSnapshotVenta(id) {
    try {
      const detalle = this.getVentaById(id);
      if (!detalle?.venta) return;
      const payload = resolveVentaCaiPayload({ venta: detalle.venta, lineas: detalle.lineas || [], impuestos: detalle.impuestos || [] });
      const skuPorProductoId = {};
      for (const pid of new Set((payload.lineas || []).map(l => l.producto_id).filter(Boolean))) {
        const prod = productoRepo.findById(pid);
        if (prod) skuPorProductoId[pid] = prod.sku || '';
      }
      const lotePorId = {};
      for (const lid of new Set((payload.lineas || []).map(l => l.lote_id).filter(Boolean))) {
        const lote = loteRepo.findById(lid);
        if (lote) lotePorId[lid] = lote.codigo || '';
      }
      const snap = snapshotVentaDesdeDetalle(payload, { skuPorProductoId, lotePorId });
      ventaRepo.update(id, { snapshot_json: JSON.stringify(snap) });
    } catch { /* el PDF cae al detalle vivo si el snapshot no se pudo congelar */ }
  }

  updateVenta(id, b, user = null) {
  const ex = getVentaById(id);
  if (!ex) return false;
  const prev = ex.venta;
  if (b.version !== undefined && Number(b.version) !== Number(prev.version || 1)) {
    const err = new Error('La venta fue modificada por otro usuario: recargá la pantalla y volvé a intentar.');
    err.status = 409;
    err.codigo = 'conflicto_version';
    throw err;
  }
  const prevLineas = ex.lineas;
  const estado = b.estado !== undefined ? b.estado : prev.estado;
  if (prev.estado !== estado) {
    VENTA_SM.assertTransition(prev.estado, estado);
  }
  if (prev.estado !== ESTADOS_VENTA.ANULADA && estado === ESTADOS_VENTA.ANULADA) {
    if ((prev.cae || '').trim()) {
      throw new Error('No se puede anular directamente una venta con CAE emitido; emití una Nota de Crédito.');
    }

  }
  const claseDocumento = ['factura', 'nota_credito', 'nota_debito'].includes(b.clase_documento)
    ? b.clase_documento
    : (prev.clase_documento || CLASES_DOCUMENTO.FACTURA);
  const caracter = b.caracter !== undefined
    ? (b.caracter === CARACTERES_DOCUMENTO.INTERNO ? CARACTERES_DOCUMENTO.INTERNO : CARACTERES_DOCUMENTO.FISCAL)
    : (prev.caracter || CARACTERES_DOCUMENTO.FISCAL);
  const defaultIntComp = claseDocumento === 'nota_credito' ? 'NCX' : claseDocumento === 'nota_debito' ? 'NDX' : 'FX';
  const tipoComprobante = caracter === 'interno'
    ? (b.tipo_comprobante || prev.tipo_comprobante || defaultIntComp)
    : (b.tipo_comprobante !== undefined ? b.tipo_comprobante : (prev.tipo_comprobante || 'FA-B'));
  const impMapVentaUpd = b.lineas !== undefined ? validateLineasImpuestos(b.lineas, { dominio: DOMINIOS_COMERCIALES.VENTAS }) : null;
  const lineas = b.lineas !== undefined ? sanitizeVentaLineas(aplicarPresentacionesVenta(b.lineas), caracter, tipoComprobante, impMapVentaUpd) : prevLineas;
  const { neto, ivaMonto, alicuotaIva, impuestos, otrosImpuestosMonto, total } = computeDocumentoTotales(
    lineas,
    b.impuestos !== undefined ? b.impuestos : ex.impuestos,
    {
      fallbackNeto: b.neto !== undefined ? Number(b.neto) : prev.neto,
      fallbackAlicuotaIva: b.alicuota_iva !== undefined ? b.alicuota_iva : prev.alicuota_iva,
      catalogoImpuestos: impMapVentaUpd,
    },
  );

  const contactoIdFinal = Number(b.contacto_id || b.cliente_id || prev.contacto_id);
  const cambiaCredito = [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(estado)
    && (![ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(prev.estado)
      || contactoIdFinal !== Number(prev.contacto_id)
      || Number(total) !== Number(prev.total));
  const skipLimiteCreditoUpd = b.validar_limite_credito === false
    || ['woocommerce', 'mercadolibre', 'pos'].includes(String(prev.external_source || '').trim().toLowerCase());
  if (cambiaCredito && !skipLimiteCreditoUpd) {
    this.assertLimiteCredito({ contactoId: contactoIdFinal, total, claseDocumento, excludeVentaId: id });
  }

  if (b.numero !== undefined) {
    assertNumeroDocumentoLibre(ventaRepo, {
      tipo_comprobante: tipoComprobante,
      punto_venta: b.punto_venta !== undefined ? String(b.punto_venta).trim() : (prev.punto_venta || ''),
      numero: b.numero.trim(),
      excludeId: id,
    });
  }

  return ventaRepo.transaction(() => {
    registerDomainSubscribers();
    if (prev.estado !== ESTADOS_VENTA.ANULADA && estado === ESTADOS_VENTA.ANULADA) {
      quitarImputacionesAutomaticas('ventas', Number(id));
      if (getFacturaImputado('ventas', Number(id)) > 0) {
        throw new Error('No se puede anular directamente una venta con cobros o notas de crédito imputadas; emití una Nota de Crédito.');
      }
      domainBus.emit('venta.anulada', { id, asientoId: prev.asiento_id, user });
    }
    ventaRepo.update(id, {
      numero: b.numero !== undefined ? b.numero.trim() : prev.numero,
      caracter,
      tipo_comprobante: tipoComprobante,
      punto_venta: b.punto_venta !== undefined ? String(b.punto_venta).trim() : (prev.punto_venta || ''),
      cae: b.cae !== undefined ? b.cae.trim() : (prev.cae || ''),
      cae_vto: b.cae_vto !== undefined ? b.cae_vto.trim() : (prev.cae_vto || ''),
      afip_entorno: b.afip_entorno !== undefined ? String(b.afip_entorno || '').trim() : (prev.afip_entorno || ''),
      pendiente_factura: b.pendiente_factura !== undefined ? ((Number(b.pendiente_factura) === 1 || b.pendiente_factura === true) ? 1 : 0) : Number(prev.pendiente_factura || 0),
      facturado_por_id: b.facturado_por_id !== undefined ? (b.facturado_por_id ? Number(b.facturado_por_id) : null) : (prev.facturado_por_id || null),
      fecha: b.fecha || prev.fecha,
      fecha_vencimiento: b.fecha_vencimiento !== undefined ? b.fecha_vencimiento.trim() : (prev.fecha_vencimiento || ''),
      fecha_entrega_est: b.fecha_entrega_est !== undefined ? b.fecha_entrega_est.trim() : prev.fecha_entrega_est,
      contacto_id: (b.contacto_id || b.cliente_id) ? Number(b.contacto_id || b.cliente_id) : prev.contacto_id,
      proyecto_id: b.proyecto_id !== undefined ? (b.proyecto_id ? Number(b.proyecto_id) : null) : (prev.proyecto_id || null),
      termino_pago_id: b.termino_pago_id !== undefined ? (b.termino_pago_id ? Number(b.termino_pago_id) : null) : (prev.termino_pago_id || null),
      metodo_pago_id: b.metodo_pago_id !== undefined ? (b.metodo_pago_id ? Number(b.metodo_pago_id) : null) : (prev.metodo_pago_id || null),
      lista_precio_id: b.lista_precio_id !== undefined ? (b.lista_precio_id ? Number(b.lista_precio_id) : null) : (prev.lista_precio_id || null),
      estado,
      motivo_ajuste: b.motivo_ajuste !== undefined ? String(b.motivo_ajuste).trim() : (prev.motivo_ajuste || ''),
      revierte_stock: b.revierte_stock !== undefined ? ((Number(b.revierte_stock) === 1 || b.revierte_stock === true) ? 1 : 0) : Number(prev.revierte_stock || 0),
      cbte_asoc: b.cbte_asoc !== undefined ? String(b.cbte_asoc).trim() : (prev.cbte_asoc || ''),
      comprobante_origen_id: b.comprobante_origen_id !== undefined ? (b.comprobante_origen_id ? Number(b.comprobante_origen_id) : null) : (prev.comprobante_origen_id || null),
      neto,
      alicuota_iva: alicuotaIva,
      iva_monto: ivaMonto,
      otros_impuestos_monto: otrosImpuestosMonto,
      total,
      afip_concepto: b.afip_concepto !== undefined && [1, 2, 3].includes(Number(b.afip_concepto)) ? Number(b.afip_concepto) : prev.afip_concepto,
      afip_fch_serv_desde: b.afip_fch_serv_desde !== undefined ? String(b.afip_fch_serv_desde || '').trim() : prev.afip_fch_serv_desde,
      afip_fch_serv_hasta: b.afip_fch_serv_hasta !== undefined ? String(b.afip_fch_serv_hasta || '').trim() : prev.afip_fch_serv_hasta,
      afip_fch_pago: b.afip_fch_pago !== undefined ? String(b.afip_fch_pago || '').trim() : prev.afip_fch_pago,
      exp_permiso_embarque: b.exp_permiso_embarque !== undefined ? String(b.exp_permiso_embarque || '').trim() : prev.exp_permiso_embarque,
      exp_destino_mercaderia: b.exp_destino_mercaderia !== undefined ? String(b.exp_destino_mercaderia || '').trim() : prev.exp_destino_mercaderia,
      exp_pais_destino: b.exp_pais_destino !== undefined ? String(b.exp_pais_destino || '').trim() : prev.exp_pais_destino,
      exp_incoterm: b.exp_incoterm !== undefined ? String(b.exp_incoterm || '').trim().toUpperCase() : prev.exp_incoterm,
      exp_tipo: b.exp_tipo !== undefined && [1, 2].includes(Number(b.exp_tipo)) ? Number(b.exp_tipo) : prev.exp_tipo,
      afip_can_mis_mon_ext: b.afip_can_mis_mon_ext !== undefined && ['S', 'N'].includes(b.afip_can_mis_mon_ext) ? b.afip_can_mis_mon_ext : prev.afip_can_mis_mon_ext,
      observaciones: b.observaciones !== undefined ? b.observaciones.trim() : prev.observaciones,
      ...(b.vendedor_usuario_id !== undefined ? { vendedor_usuario_id: resolverVendedorVenta({ vendedor_usuario_id: b.vendedor_usuario_id }, contactoIdFinal, null) } : {}),
      ...(b.comisionista_contacto_id !== undefined ? { comisionista_contacto_id: resolverComisionistaVenta({ comisionista_contacto_id: b.comisionista_contacto_id }, contactoIdFinal, null) } : {}),
    }, user, { versionEsperada: b.version });

    if (b.lineas !== undefined) {
      ventaLineaRepo.query().where('venta_id', Number(id)).delete();
      for (let idxLinea = 0; idxLinea < lineas.length; idxLinea++) {
        const l = lineas[idxLinea];
        ventaLineaRepo.create({
          venta_id: Number(id),
          orden: Number(l.orden) > 0 ? Number(l.orden) : (idxLinea + 1) * 10,
          producto_id: l.producto_id,
          plantilla_id: l.plantilla_id,
          lote_id: l.lote_id || null,
          lote: l.lote || '',
          fecha_vencimiento: l.fecha_vencimiento || '',
          tipo_linea: l.tipo_linea || 'producto',
          descripcion: l.descripcion,
          cantidad: l.cantidad,
          udm: l.udm,
          precio_unitario: l.precio_unitario,
          descuento_pct: l.descuento_pct || 0,
          alicuota_iva: l.alicuota_iva,
          impuestos_json: l.impuestos_json || '[]',
          iva_monto: l.iva_monto,
          subtotal: l.subtotal,
          presentacion_id: l.presentacion_id || null,
          presentacion_denominacion: l.presentacion_denominacion || '',
          cantidad_paquete: l.cantidad_paquete || 1,
          cantidad_paquetes: l.cantidad_paquetes || 0,
          precio_paquete: l.precio_paquete || 0,
        });
      }
    }
    if (b.impuestos !== undefined) {
      ventaImpuestoRepo.query().where('venta_id', Number(id)).delete();
      for (const imp of impuestos) {
        ventaImpuestoRepo.create({
          venta_id: Number(id),
          impuesto_id: imp.impuesto_id,
          nombre: imp.nombre,
          tipo: imp.tipo,
          base: imp.base,
          alicuota: imp.alicuota,
          monto: imp.monto,
        });
      }
    }
    if (!Number(prev.solo_documental) && (estado === ESTADOS_VENTA.CONFIRMADA || estado === ESTADOS_VENTA.ENTREGADA)) {
      if (b.cupon_codigo) incrementarUsoCupon(b.cupon_codigo);
      syncUltimoPrecioProductos(lineas);
      const nextNum = b.numero !== undefined ? b.numero.trim() : prev.numero;
      const nextFecha = b.fecha || prev.fecha;
      const nextOrigenId = b.comprobante_origen_id !== undefined ? b.comprobante_origen_id : prev.comprobante_origen_id;
      const nextMotivo = b.motivo_ajuste !== undefined ? String(b.motivo_ajuste).trim() : (prev.motivo_ajuste || '');
      const nextRevierte = b.revierte_stock !== undefined ? ((Number(b.revierte_stock) === 1 || b.revierte_stock === true) ? 1 : 0) : Number(prev.revierte_stock || 0);
      if (claseDocumento === CLASES_DOCUMENTO.NOTA_CREDITO && nextOrigenId) {
        aplicarImputacionNotaCreditoVenta({ id, fecha: nextFecha, total, comprobanteOrigenId: nextOrigenId });
      }
      const existingOps = operacionStockRepo.query()
        .where('referencia_tipo', REFERENCIAS_TIPO.VENTA)
        .where('referencia_id', Number(id))
        .all();
      const nextContactoId = (b.contacto_id || b.cliente_id) ? Number(b.contacto_id || b.cliente_id) : prev.contacto_id;
      const nextDiarioId = b.diario_id ? Number(b.diario_id) : (prev.diario_id || defaultAsientoService.resolveDiario({ tipo: 'ventas', caracter })?.id || null);

      const ventaPayload = {
        id: Number(id),
        numero: nextNum,
        fecha: nextFecha,
        clase_documento: claseDocumento,
        motivo_ajuste: nextMotivo,
        revierte_stock: nextRevierte,
        caracter,
        tipo_comprobante: tipoComprobante,
        contacto_id: nextContactoId,
        neto,
        iva_monto: ivaMonto,
        total,
        asiento_id: prev.asiento_id,
      };

      if (estado === ESTADOS_VENTA.CONFIRMADA || estado === ESTADOS_VENTA.ENTREGADA) {
        this.congelarSnapshotVenta(id);
      }
      if (estado === ESTADOS_VENTA.CONFIRMADA && existingOps.length === 0) {
        domainBus.emit('venta.confirmada', { venta: ventaPayload, lineas, impuestos, diarioId: nextDiarioId, user });
      } else if (estado === ESTADOS_VENTA.ENTREGADA) {
        domainBus.emit('venta.entregada', {
          venta: ventaPayload,
          lineas,
          impuestos,
          diarioId: nextDiarioId,
          crearOperacion: existingOps.length === 0,
          confirmarPendientes: existingOps.length > 0,
          user,
        });
      }
    }
    return true;
  });
}

  reordenarLineasVenta(id, ids = [], user = null) {
    const venta = ventaRepo.findById(Number(id));
    if (!venta) throw new Error('Venta no encontrada.');
    if (![ESTADOS_VENTA.PRESUPUESTO, ESTADOS_VENTA.BORRADOR].includes(venta.estado)) {
      throw new Error('Solo se pueden reordenar las líneas de un presupuesto o borrador.');
    }
    const listaIds = (Array.isArray(ids) ? ids : []).map(Number).filter(Boolean);
    const actuales = ventaLineaRepo.query().where('venta_id', Number(id)).all().map(l => Number(l.id));
    if (listaIds.length !== actuales.length || !listaIds.every(x => actuales.includes(x))) {
      throw new Error('Los ids de líneas no coinciden con las líneas actuales de la venta.');
    }
    return ventaRepo.transaction(() => {
      listaIds.forEach((lineaId, idx) => ventaLineaRepo.update(lineaId, { orden: (idx + 1) * 10 }, user || null));
      return true;
    });
  }

  deleteVenta(id, user = null) {
    const ex = this.getVentaById(id);
    if (!ex) return;
    if (![ESTADOS_VENTA.PRESUPUESTO, ESTADOS_VENTA.BORRADOR].includes(ex.venta.estado)) {
      throw new Error('No se puede eliminar una venta confirmada, entregada o anulada; emití una Nota de Crédito para revertirla.');
    }
    this.ventaRepo.transaction(() => {
      this.registerSubscribers();
      this.domainBus.emit('venta.anulada', { id, asientoId: null, user });
      this.ventaRepo.delete(id);
    });
  }

  archivarVenta(id, archivado = true, user = null) {
    return this.ventaRepo.setArchivado(id, archivado, user);
  }

  static mapTipoComprobanteNc(tipo) {
    const t = String(tipo || '').toUpperCase();
    if (t.endsWith('-A') || t === 'FA-A') return 'NC-A';
    if (t.endsWith('-B') || t === 'FA-B') return 'NC-B';
    if (t.endsWith('-C') || t === 'FA-C') return 'NC-C';
    return 'NC-X';
  }

  generarNotaCreditoDesdeVenta(ventaId, b = {}, user = null) {
    const ex = this.getVentaById(ventaId);
  if (!ex) throw new Error('Venta original no encontrada');
  const orig = ex.venta;
  if (![ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(orig.estado)) {
    throw new Error('Solo se puede emitir Nota de Crédito desde una venta Confirmada o Entregada.');
  }
  if (orig.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO) {
    throw new Error('No se puede emitir una Nota de Crédito sobre otra Nota de Crédito.');
  }

  const origLines = ex.lineas || [];
  let ncLineas = [];
  if (Array.isArray(b.lineas) && b.lineas.length > 0) {
    for (const reqL of b.lineas) {
      const cant = Number(reqL.cantidad || 0);
      if (!(cant > 0)) continue;
      const match = origLines.find(ol =>
        (reqL.id && Number(ol.id) === Number(reqL.id))
        || (reqL.producto_id && Number(ol.producto_id) === Number(reqL.producto_id))
      );
      if (match && cant > Number(match.cantidad) + 0.0001) {
        throw new Error(`La cantidad a devolver (${cant}) supera la facturada (${match.cantidad}) para ${match.descripcion || 'el ítem'}.`);
      }
      ncLineas.push({
        producto_id: reqL.producto_id ?? match?.producto_id ?? null,
        tipo_linea: reqL.tipo_linea || match?.tipo_linea || 'producto',
        descripcion: reqL.descripcion ?? match?.descripcion ?? '',
        lote_id: reqL.lote_id ? Number(reqL.lote_id) : (match?.lote_id ? Number(match.lote_id) : null),
        lote: String(reqL.lote ?? match?.lote ?? '').trim(),
        fecha_vencimiento: String(reqL.fecha_vencimiento ?? match?.fecha_vencimiento ?? '').trim(),
        cantidad: cant,
        udm: reqL.udm || match?.udm || 'unidades',
        precio_unitario: reqL.precio_unitario !== undefined ? Number(reqL.precio_unitario) : Number(match?.precio_unitario || 0),
        alicuota_iva: reqL.alicuota_iva !== undefined ? Number(reqL.alicuota_iva) : Number(match?.alicuota_iva ?? 21),
        descuento_pct: reqL.descuento_pct !== undefined ? Number(reqL.descuento_pct) : Number(match?.descuento_pct || 0),
      });
    }
  } else {
    ncLineas = origLines.map(ol => ({
      producto_id: ol.producto_id,
      tipo_linea: ol.tipo_linea || 'producto',
      descripcion: ol.descripcion,
      lote_id: ol.lote_id ? Number(ol.lote_id) : null,
      lote: String(ol.lote || '').trim(),
      fecha_vencimiento: String(ol.fecha_vencimiento || '').trim(),
      cantidad: Number(ol.cantidad || 0),
      udm: ol.udm || 'unidades',
      precio_unitario: Number(ol.precio_unitario || 0),
      alicuota_iva: Number(ol.alicuota_iva ?? 21),
      descuento_pct: Number(ol.descuento_pct || 0),
    })).filter(l => l.cantidad > 0);
  }

  if (ncLineas.length === 0) {
    throw new Error('Debe incluir al menos un ítem con cantidad mayor a 0 para emitir la Nota de Crédito.');
  }

  return this.createVenta({
    contacto_id: orig.contacto_id,
    diario_id: b.diario_id ?? orig.diario_id,
    caracter: b.caracter || orig.caracter || 'fiscal',
    tipo_comprobante: b.tipo_comprobante || VentaService.mapTipoComprobanteNc(orig.tipo_comprobante),
    clase_documento: CLASES_DOCUMENTO.NOTA_CREDITO,
    comprobante_origen_id: orig.id,
    motivo_ajuste: b.motivo_ajuste,
    revierte_stock: b.revierte_stock,
    punto_venta: b.punto_venta ?? orig.punto_venta,
    fecha: b.fecha || new Date().toISOString().slice(0, 10),
    moneda: orig.moneda || 'ARS',
    tipo_cambio: Number(orig.tipo_cambio || 1),
    jurisdiccion_codigo: orig.jurisdiccion_codigo || '',
    ubicacion_id: orig.ubicacion_id || null,
    estado: b.estado || ESTADOS_VENTA.CONFIRMADA,
    observaciones: b.observaciones || `NC por devolución sobre ${orig.numero || `Venta #${orig.id}`}`,
    lineas: ncLineas,
    impuestos: Array.isArray(b.impuestos) ? b.impuestos : (ex.impuestos || []).map(i => ({
      impuesto_id: i.impuesto_id,
      nombre: i.nombre,
      alicuota: i.alicuota,
      base_imponible: i.base_imponible,
      monto: i.monto,
    })),
  }, user);
  }

  /**
   * Guard fiscal de la capa HTTP al crear: el confirmable-en-diario-fiscal
   * sin CAE se bloquea solo en la UI; los callers internos (canales, POS)
   * crean confirmadas por su propio circuito y no pasan por acá.
   */
  validarFiscalPreCreacion(body = {}, assertAfipConfig = null) {
    this.assertFiscalVentaConfirmable({
      diario_id: body.diario_id,
      caracter: body.caracter || 'fiscal',
      estado: body.estado || 'Confirmada',
      cae: body.cae,
    }, { assertAfipConfig });
  }

  /** Guard fiscal de la capa HTTP al editar (fusiona lo guardado con el body). */
  validarFiscalPreEdicion(id, body = {}, assertAfipConfig = null) {
    const prev = this.getVentaById(Number(id))?.venta || null;
    if (!prev) return;
    this.assertFiscalVentaConfirmable({
      diario_id: body.diario_id !== undefined ? body.diario_id : prev.diario_id,
      caracter: body.caracter !== undefined ? body.caracter : prev.caracter,
      estado: body.estado !== undefined ? body.estado : prev.estado,
      cae: body.cae !== undefined ? body.cae : prev.cae,
      prev,
    }, { assertAfipConfig });
  }

  /**
   * Orquestación del CAE de una venta (antes en la ruta): emite en AFIP,
   * confirma la venta si venía de borrador/presupuesto y sube el comprobante
   * a MeLi cuando corresponde. Los servicios de AFIP/MeLi se importan
   * perezosamente (ciclo con domainEvents).
   */
  async emitirCaeVenta(id, user = null) {
    const ventaId = Number(id);
    const prev = this.getVentaById(ventaId)?.venta;
    const { emitirFacturaAfip } = await import('../../afip/services/afipService.js');
    const result = await emitirFacturaAfip(ventaId);
    if (prev && [ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.PRESUPUESTO].includes(prev.estado)) {
      this.updateVenta(ventaId, { estado: ESTADOS_VENTA.CONFIRMADA }, user);
    }
    try {
      const { asegurarSeguimientoFce } = await import('./fceService.js');
      asegurarSeguimientoFce(this.getVentaById(ventaId)?.venta || prev, user);
    } catch { /* el seguimiento FCE nunca traba una emisión ya autorizada */ }
    let facturaMeli = { omitido: true };
    try {
      const { subirComprobanteFiscalMeliSiAuto } = await import('../../mercadolibre/services/meliService.js');
      facturaMeli = await subirComprobanteFiscalMeliSiAuto(ventaId, user);
    } catch { /* la subida automática nunca traba la emisión ya autorizada */ }
    return { ...result, factura_meli: facturaMeli };
  }

  assertFiscalVentaConfirmable({ diario_id, caracter, estado, cae, prev = null } = {}, { assertAfipConfig } = {}) {
    const targetEstado = estado || prev?.estado || ESTADOS_VENTA.CONFIRMADA;
    const isConfirming = [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(targetEstado);
    if (!isConfirming) return;
    if (prev && ![ESTADOS_VENTA.BORRADOR, ESTADOS_VENTA.PRESUPUESTO].includes(prev.estado)) return;

    const effCaracter = caracter || prev?.caracter || CARACTERES_DOCUMENTO.FISCAL;
    const diarioId = diario_id
      ? Number(diario_id)
      : (prev?.diario_id || this.asientoService.resolveDiario({ tipo: 'ventas', caracter: effCaracter })?.id || null);
    const diarioRow = diarioId ? this.diarioRepo.findById(diarioId) : null;
    const diarioEsFiscal = diarioRow
      ? (Number(diarioRow.es_fiscal) === 1 || diarioRow.caracter === CARACTERES_DOCUMENTO.FISCAL)
      : (effCaracter === CARACTERES_DOCUMENTO.FISCAL);

    if (!diarioEsFiscal) return;
    if (typeof assertAfipConfig === 'function') assertAfipConfig();

    const effectiveCae = String(cae ?? prev?.cae ?? '').trim();
    if (!effectiveCae) {
      throw new Error('En diarios de ventas fiscales, la venta debe validarse por AFIP (obtener CAE) para poder confirmarse; mientras tanto permanece en Borrador.');
    }
  }
}

export const defaultVentaService = new VentaService();

export const listVentas = (...args) => defaultVentaService.listVentas(...args);
export const getVentaById = (...args) => defaultVentaService.getVentaById(...args);
export const createVenta = (...args) => defaultVentaService.createVenta(...args);
export const updateVenta = (...args) => defaultVentaService.updateVenta(...args);
export const deleteVenta = (...args) => defaultVentaService.deleteVenta(...args);
export const reordenarLineasVenta = (...args) => defaultVentaService.reordenarLineasVenta(...args);
export const archivarVenta = (...args) => defaultVentaService.archivarVenta(...args);
export const generarNotaCreditoDesdeVenta = (...args) => defaultVentaService.generarNotaCreditoDesdeVenta(...args);
export const assertFiscalVentaConfirmable = (...args) => defaultVentaService.assertFiscalVentaConfirmable(...args);
export const validarFiscalPreCreacion = (...args) => defaultVentaService.validarFiscalPreCreacion(...args);
export const validarFiscalPreEdicion = (...args) => defaultVentaService.validarFiscalPreEdicion(...args);
export const emitirCaeVenta = (...args) => defaultVentaService.emitirCaeVenta(...args);

export const congelarSnapshotVenta = (...args) => defaultVentaService.congelarSnapshotVenta(...args);
