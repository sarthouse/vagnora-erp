import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  createStateMachine,
  ESTADOS_COMPRA,
  ESTADOS_PAGO,
  CLASES_DOCUMENTO,
  MOTIVOS_AJUSTE,
  CARACTERES_DOCUMENTO,
  TIPOS_COMPROBANTE_TESORERIA,
  DOMINIOS_COMERCIALES,
} from '../../../core/stateMachine.js';
import { domainBus } from '../../../core/eventBus.js';
import { MODELS } from '../../../db/models.js';
import { getNextNumeroDocumento, resolveNumeroDocumento } from '../../base/services/configService.js';
import { crearImputacion, getFacturaImputado, getFacturasImputadasMap, quitarImputacionesAutomaticas } from '../../tesoreria/services/imputacionService.js';
import { round2 } from '../../../core/formatUtils.js';
import { calcularFechaVencimiento, getContactoCondiciones, resolverPrecioCompra } from '../../comercial/services/condicionesComercialesService.js';
import { sanitizeDocumentoLineas, computeDocumentoTotales, validateLineasImpuestos, assertNumeroDocumentoLibre, getImpuestosCatalogMap } from '../../comercial/services/documentoComercialHelper.js';
import { registerDomainSubscribers } from '../../domainEvents.js';
import { getPlantillaForProducto } from './compraEfectosHelper.js';
import { snapshotCompraDesdeDetalle } from '../print/compraDeclarativo.js';
import { resolveNotaTipoFromOrigen, extractLetraComprobante, normalizeMoneda, tipoComprobanteDefaultAfip } from '../../afip/services/fiscalRules.js';
import { resolveTipoCambio } from '../../contabilidad/services/contabilidadAvanzadaService.js';

export const COMPRA_SM = createStateMachine({
  [ESTADOS_COMPRA.BORRADOR]: [ESTADOS_COMPRA.CONFIRMADO, ESTADOS_COMPRA.ANULADA],
  [ESTADOS_COMPRA.CONFIRMADO]: [ESTADOS_COMPRA.ANULADA],
  [ESTADOS_COMPRA.ANULADA]: [],
}, { label: 'Compra' });

export const compraRepo = new BaseRepository({
  model: MODELS.compras,
  defaultOrder: 'fecha DESC, id DESC',
});
const compraLineaRepo = new BaseRepository({ model: MODELS.compra_lineas });
const compraImpuestoRepo = new BaseRepository({ model: MODELS.compra_impuestos });
const pagoRepo = new BaseRepository({ model: MODELS.pagos });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const contactoCompraRepo = new BaseRepository({ model: MODELS.contactos });

function assertProveedorCompraValido(contactoId) {
  const contacto = contactoCompraRepo.findById(Number(contactoId));
  if (Number(contacto?.es_proveedor_a_definir) === 1) {
    throw new Error('«Proveedor a definir» es un contacto del sistema para órdenes en borrador: una compra no puede nacer con ese proveedor.');
  }
}

function sanitizeCompraLineas(lineas, caracter = 'fiscal', tipoComp = 'FA-A', catalogoImpuestos = null) {
  return sanitizeDocumentoLineas(lineas, {
    caracter,
    tipoComprobante: tipoComp,
    defaultUdm: 'unidades',
    allowTiposLinea: false,
    catalogoImpuestos,
  });
}

/**
 * Normalización silenciosa contra la tarifa del proveedor: cantidad al
 * mínimo y múltiplo (y a paquetes enteros si hay presentación), con
 * snapshot de la presentación en la línea. Las notas de crédito no se
 * normalizan: conservan la cantidad cargada.
 */
function normalizarLineasCompra(lineas, contactoId, { exenta = false } = {}) {
  if (exenta || !contactoId || !Array.isArray(lineas)) return lineas;
  return lineas.map(l => {
    if (!l?.producto_id) return l;
    const pr = resolverPrecioCompra({
      contacto_id: contactoId,
      producto_id: l.producto_id,
      cantidad: Number(l.cantidad) || 0,
      presentacion_id: l.presentacion_id || null,
    });
    if (!pr.tarifa_id && !pr.presentacion) return l;
    const next = { ...l, cantidad: pr.cantidad_normalizada };
    next.presentacion_id = pr.presentacion_id;
    next.presentacion_denominacion = pr.presentacion_denominacion;
    next.cantidad_paquete = pr.cantidad_paquete;
    next.cantidad_paquetes = pr.cantidad_paquetes;
    next.precio_paquete = pr.precio_paquete;
    if ((next.precio_unitario === undefined || next.precio_unitario === null || next.precio_unitario === '') && pr.origen !== 'costo_catalogo') {
      next.precio_unitario = pr.precio_unitario;
    }
    return next;
  });
}

export class CompraService {
  /**
   * @param {object} [deps]
   */
  constructor({
    compraRepo: cRepo = compraRepo,
    compraLineaRepo: clRepo = compraLineaRepo,
    compraImpuestoRepo: ciRepo = compraImpuestoRepo,
    pagoRepo: pRepo = pagoRepo,
    bus = domainBus,
    registerSubscribers = registerDomainSubscribers,
  } = {}) {
    this.compraRepo = cRepo;
    this.compraLineaRepo = clRepo;
    this.compraImpuestoRepo = ciRepo;
    this.pagoRepo = pRepo;
    this.domainBus = bus;
    this.registerSubscribers = registerSubscribers;
  }

  listCompras({ contacto_id, proveedor_id, estado, clase, desde, hasta, pagination = null, incluir_archivadas = false } = {}) {
    const applyFilters = (qb) => {
      const filterId = contacto_id || proveedor_id;
      if (filterId) qb.where('c.contacto_id', Number(filterId));
      if (estado) qb.where('c.estado', estado);
      if (clase) qb.where('c.clase_documento', clase);
      if (desde) qb.where('c.fecha', '>=', String(desde).slice(0, 10));
      if (hasta) qb.where('c.fecha', '<=', String(hasta).slice(0, 10));
      return qb;
    };
    const baseQuery = () => applyFilters(this.compraRepo.query('c')
      .select('c.*', 'c.contacto_id as proveedor_id', 'co.nombre as proveedor_nombre', 'co.nombre as contacto_nombre')
      .innerJoin('contactos', 'co', 'co.id', 'c.contacto_id')
      .orderBy('c.fecha', 'DESC')
      .orderBy('c.id', 'DESC'));

    // Batch: una sola consulta de imputados para todo el conjunto.
    const conPagado = (rows = []) => {
      const imputados = getFacturasImputadasMap('compras', rows.map((c) => c.id));
      return rows.map(({ snapshot_json, ...c }) => {
        const pagado = imputados.get(Number(c.id)) || 0;
        return {
          ...c,
          pagado,
          saldo_pendiente: round2(Math.max(0, (Number(c.total) || 0) - pagado)),
        };
      });
    };

    if (pagination) {
      const qb = baseQuery();
      if (!incluir_archivadas) qb.where('c.archivado', 0);
      else qb.incluirArchivadas();
      qb.searchWhere(['c.numero', 'c.tipo_comprobante', 'co.nombre'], pagination.search);
      const pageRes = qb.paginate({
        ...pagination,
        allowedSortCols: { fecha: 'c.fecha', numero: 'c.numero', total: 'c.total', estado: 'c.estado', proveedor_nombre: 'co.nombre', id: 'c.id' },
      });
      const todasQ = applyFilters(this.compraRepo.query('c').select('c.*'))
        .innerJoin('contactos', 'co', 'co.id', 'c.contacto_id');
      if (!incluir_archivadas) todasQ.where('c.archivado', 0);
      else todasQ.incluirArchivadas();
      todasQ.searchWhere(['c.numero', 'c.tipo_comprobante', 'co.nombre'], pagination.search);
      const todas = conPagado(todasQ.all());
      const filaPorId = new Map(todas.map((c) => [Number(c.id), c]));
      const conf = todas.filter(c => c.estado !== ESTADOS_COMPRA.BORRADOR && c.estado !== ESTADOS_COMPRA.ANULADA);
      const kpis = {
        confirmadas_total: round2(conf.reduce((s, c) => s + (c.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? -Number(c.total || 0) : Number(c.total || 0)), 0)),
        en_borrador: todas.filter(c => c.estado === ESTADOS_COMPRA.BORRADOR).length,
        pagado: round2(todas.reduce((s, c) => s + Number(c.pagado || 0), 0)),
        saldo_pendiente: round2(todas.reduce((s, c) => s + Number(c.saldo_pendiente || 0), 0)),
      };
      return {
        ...pageRes,
        items: pageRes.items.map((c) => filaPorId.get(Number(c.id)) || { ...c, pagado: 0, saldo_pendiente: Number(c.total || 0) }),
        kpis,
      };
    }
    const todasQ = baseQuery();
    if (incluir_archivadas) todasQ.incluirArchivadas();
    return conPagado(todasQ.all());
  }

  getCompraById(id) {
  const compra = compraRepo.query('c')
    .select(
      'c.*',
      'c.contacto_id as proveedor_id',
      'co.nombre as proveedor_nombre',
      'co.nombre as contacto_nombre',
      'co.cuit as proveedor_cuit',
      "COALESCE(NULLIF(co.direccion_fiscal, ''), co.direccion, '') as proveedor_direccion",
      'co.localidad as proveedor_localidad',
      'co.provincia as proveedor_provincia',
      'co.codigo_postal as proveedor_codigo_postal',
      'co.telefono as proveedor_telefono',
      'co.email as proveedor_email',
    )
    .innerJoin('contactos', 'co', 'co.id', 'c.contacto_id')
    .where('c.id', Number(id))
    .get();
  if (!compra) return null;

  const lineas = compraLineaRepo.query('cl')
    .select('cl.*', 'COALESCE(p.nombre, cl.descripcion) as item_nombre', "COALESCE(p.sku, '') as sku")
    .leftJoin('productos', 'p', 'p.id', 'cl.producto_id')
    .where('cl.compra_id', Number(id))
    .orderBy('cl.orden', 'ASC').orderBy('cl.id', 'ASC')
    .all();

  const pagos = pagoRepo.query('p')
    .select('p.*', "COALESCE(cu.nombre, '') as cuenta_nombre")
    .leftJoin('cuentas', 'cu', 'cu.id', 'p.cuenta_id')
    .where('p.compra_id', Number(id))
    .orderBy('p.fecha', 'DESC')
    .orderBy('p.id', 'DESC')
    .all();

  const impuestos = compraImpuestoRepo.findWhere({ compra_id: Number(id) }, { orderBy: 'id ASC' });
  const pagadoFromPagos = pagos.filter(p => p.estado === ESTADOS_PAGO.CONFIRMADO).reduce((s, p) => s + Number(p.monto || 0), 0);
  const pagado = Math.max(pagadoFromPagos, getFacturaImputado('compras', id));
  return {
    compra: {
      ...compra,
      pagado: Number(pagado.toFixed(2)),
      saldo_pendiente: Number(Math.max(0, (Number(compra.total) || 0) - pagado).toFixed(2)),
    },
    lineas,
    impuestos,
    pagos,
  };
}

  createCompra(b, user = null) {
  const contactoId = Number(b.contacto_id || b.proveedor_id || 0);
  if (!contactoId) throw new Error('Debe seleccionar un proveedor');
  assertProveedorCompraValido(contactoId);

  const estado = b.estado || 'Confirmado';
  const caracter = b.caracter === CARACTERES_DOCUMENTO.INTERNO ? CARACTERES_DOCUMENTO.INTERNO : CARACTERES_DOCUMENTO.FISCAL;
  const claseDocumento = Object.values(CLASES_DOCUMENTO).includes(b.clase_documento)
    ? b.clase_documento
    : CLASES_DOCUMENTO.FACTURA;
  const defaultTipo = tipoComprobanteDefaultAfip({ claseDocumento, letra: 'A' });
  let tipoComprobante = caracter === CARACTERES_DOCUMENTO.INTERNO ? 'INT' : ((b.tipo_comprobante || defaultTipo).trim() || defaultTipo);
  const motivoAjuste = (b.motivo_ajuste || (claseDocumento === CLASES_DOCUMENTO.NOTA_CREDITO ? MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA : claseDocumento === CLASES_DOCUMENTO.NOTA_DEBITO ? MOTIVOS_AJUSTE.DIFERENCIA_PRECIO : '')).trim();
  const revierteStock = claseDocumento === CLASES_DOCUMENTO.NOTA_CREDITO
    ? (b.revierte_stock !== undefined
      ? (Number(b.revierte_stock) === 1 || b.revierte_stock === true)
      : motivoAjuste === MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA)
    : false;
  let cbteAsoc = (b.cbte_asoc || '').trim();

  if (claseDocumento === CLASES_DOCUMENTO.NOTA_CREDITO || claseDocumento === CLASES_DOCUMENTO.NOTA_DEBITO) {
    const origId = b.comprobante_origen_id ? Number(b.comprobante_origen_id) : 0;
    if (caracter === 'fiscal' && estado !== ESTADOS_COMPRA.BORRADOR && !origId) {
      throw new Error('Las Notas de Crédito y Débito fiscales requieren vincular una factura de compra confirmada.');
    }
    if (origId) {
      const orig = this.compraRepo.findById(origId);
      if (!orig) throw new Error('Comprobante de compra origen no encontrado.');
      if (orig.estado !== ESTADOS_COMPRA.CONFIRMADO) {
        throw new Error('La factura de compra asociada debe estar Confirmada.');
      }
      if (Number(orig.contacto_id) !== contactoId) {
        throw new Error('La factura de compra asociada pertenece a otro proveedor.');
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
      if (!cbteAsoc) cbteAsoc = orig.numero || `Compra #${orig.id}`;
      if (claseDocumento === CLASES_DOCUMENTO.NOTA_CREDITO && revierteStock && Array.isArray(b.lineas)) {
        const origLineas = compraLineaRepo.findWhere({ compra_id: orig.id });
        const hasProd = b.lineas.some(l => Number(l.cantidad || 0) > 0 && Number(l.producto_id || 0) > 0);
        if (!hasProd && estado !== ESTADOS_COMPRA.BORRADOR) {
          throw new Error('Para revertir stock debés incluir al menos un producto válido.');
        }
        for (const reqL of b.lineas) {
          const cant = Number(reqL.cantidad || 0);
          if (!(cant > 0) || !reqL.producto_id) continue;
          const totalOrig = origLineas
            .filter(ol => Number(ol.producto_id) === Number(reqL.producto_id))
            .reduce((s, ol) => s + Number(ol.cantidad || 0), 0);
          if (totalOrig > 0 && cant > totalOrig + 0.0001) {
            throw new Error(`La cantidad a devolver (${cant}) supera la comprada (${totalOrig}).`);
          }
        }
      }
    }
  }
  const rawLineas = Array.isArray(b.lineas)
    ? b.lineas.map(l => {
        const next = { ...l };
        if (next.producto_id) {
          if (next.precio_unitario === undefined || next.precio_unitario === null || next.precio_unitario === '') {
            const pr = resolverPrecioCompra({
              contacto_id: contactoId,
              producto_id: next.producto_id,
              cantidad: Number(next.cantidad) || 1,
              presentacion_id: next.presentacion_id || null,
            });
            next.precio_unitario = pr.precio_unitario;
          }
          if (!next.plan_cuenta_id) {
            const ptCta = getPlantillaForProducto(next.producto_id);
            if (ptCta?.cuenta_compra_id) next.plan_cuenta_id = ptCta.cuenta_compra_id;
          }
        }
        return next;
      })
    : [];
  const lineasNormalizadas = normalizarLineasCompra(rawLineas, contactoId, {
    exenta: claseDocumento === CLASES_DOCUMENTO.NOTA_CREDITO,
  });
  const impMapCompra = validateLineasImpuestos(lineasNormalizadas, { dominio: DOMINIOS_COMERCIALES.COMPRAS });
  const lineas = sanitizeCompraLineas(lineasNormalizadas, caracter, tipoComprobante, impMapCompra);
  const { neto, ivaMonto, alicuotaIva, impuestos, otrosImpuestosMonto, total } = computeDocumentoTotales(
    lineas,
    b.impuestos,
    { fallbackNeto: Number(b.neto) || Number(b.total) || 0, fallbackAlicuotaIva: b.alicuota_iva ?? 0, catalogoImpuestos: impMapCompra },
  );

  const fecha = b.fecha || new Date().toISOString().slice(0, 10);
  const condContacto = getContactoCondiciones(contactoId);
  const terminoPagoId = b.termino_pago_id ? Number(b.termino_pago_id) : (condContacto?.termino_pago_compra_id || condContacto?.termino_pago_id || null);
  const metodoPagoId = b.metodo_pago_id ? Number(b.metodo_pago_id) : (condContacto?.metodo_pago_id || null);
  const fechaVencimiento = (b.fecha_vencimiento || '').trim() || (terminoPagoId ? calcularFechaVencimiento(fecha, terminoPagoId) : '');
  // Secuencias §13 Fase 2: la compra interna usa su serie interna explícita;
  // la fiscal conserva el número del proveedor, que empuja esa misma serie
  // interna por PV sin tocar el contador de ventas del tipo AFIP.
  const seqCode = claseDocumento === 'nota_credito' ? 'nc_compra' : claseDocumento === 'nota_debito' ? 'nd_compra' : 'compra';
  const rawNum = (b.numero || '').trim();
  const numero = caracter === 'interno'
    ? resolveNumeroDocumento(seqCode, rawNum, b.punto_venta)
    : rawNum;
  if (caracter === 'fiscal' && estado === ESTADOS_COMPRA.CONFIRMADO && !numero) {
    throw new Error('Ingresá el número de comprobante del proveedor');
  }
  assertNumeroDocumentoLibre(compraRepo, { tipo_comprobante: tipoComprobante, punto_venta: b.punto_venta || '', numero });

  return compraRepo.transaction(() => {
    const id = compraRepo.create({
      numero,
      clase_documento: claseDocumento,
      comprobante_origen_id: b.comprobante_origen_id ? Number(b.comprobante_origen_id) : null,
      motivo_ajuste: motivoAjuste,
      revierte_stock: revierteStock ? 1 : 0,
      cbte_asoc: cbteAsoc,
      diario_id: b.diario_id ? Number(b.diario_id) : null,
      caracter,
      tipo_comprobante: tipoComprobante,
      punto_venta: String(b.punto_venta || '').trim(),
      cae: (b.cae || '').trim(),
      cae_vto: (b.cae_vto || '').trim(),
      fecha,
      fecha_vencimiento: fechaVencimiento,
      contacto_id: contactoId,
      proyecto_id: b.proyecto_id ? Number(b.proyecto_id) : null,
      flete_costo: Math.max(0, Number(b.flete_costo || 0)),
      arancel_costo: Math.max(0, Number(b.arancel_costo || 0)),
      termino_pago_id: terminoPagoId,
      metodo_pago_id: metodoPagoId,
      jurisdiccion_codigo: (b.jurisdiccion_codigo || '').trim(),
      orden_id: b.orden_id ? Number(b.orden_id) : null,
      orden_compra_id: b.orden_compra_id ? Number(b.orden_compra_id) : null,
      ubicacion_id: b.ubicacion_id ? Number(b.ubicacion_id) : null,
      estado,
      neto,
      alicuota_iva: alicuotaIva,
      iva_monto: ivaMonto,
      otros_impuestos_monto: otrosImpuestosMonto,
      total,
      moneda: normalizeMoneda(b.moneda),
      tipo_cambio: resolveTipoCambio(normalizeMoneda(b.moneda), fecha, b.tipo_cambio),
      observaciones: (b.observaciones || '').trim(),
      numero_remito_proveedor: (b.numero_remito_proveedor || '').trim(),
    }, user);

    for (let idxLinea = 0; idxLinea < lineas.length; idxLinea++) {
      const l = lineas[idxLinea];
      compraLineaRepo.create({
        compra_id: id,
        orden: Number(l.orden) > 0 ? Number(l.orden) : (idxLinea + 1) * 10,
        producto_id: l.producto_id,
        lote_id: l.lote_id || null,
        lote: l.lote || '',
        fecha_vencimiento: l.fecha_vencimiento || '',
        plan_cuenta_id: l.plan_cuenta_id,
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
      compraImpuestoRepo.create({
        compra_id: id,
        impuesto_id: imp.impuesto_id,
        nombre: imp.nombre,
        tipo: imp.tipo,
        base: imp.base,
        alicuota: imp.alicuota,
        monto: imp.monto,
      });
    }

    if (estado === ESTADOS_COMPRA.CONFIRMADO) {
      if (claseDocumento === 'nota_credito' && b.comprobante_origen_id) {
        const facOrig = compraRepo.findById(Number(b.comprobante_origen_id));
        if (facOrig) {
          const pend = Math.max(0, Number(facOrig.total || 0) - getFacturaImputado('compras', facOrig.id));
          const aImputar = Number(Math.min(total, pend).toFixed(2));
          if (aImputar > 0) {
            crearImputacion({
              fecha,
              dominio: DOMINIOS_COMERCIALES.COMPRAS,
              comprobante_tipo: TIPOS_COMPROBANTE_TESORERIA.NOTA_CREDITO,
              comprobante_id: id,
              factura_id: facOrig.id,
              monto_imputado: aImputar,
            });
          }
        }
      }
      this.congelarSnapshotCompra(id);
      this.registerSubscribers();
      domainBus.emit('compra.confirmada', {
        compra: {
          id,
          numero,
          fecha,
          clase_documento: claseDocumento,
          motivo_ajuste: motivoAjuste,
          revierte_stock: revierteStock ? 1 : 0,
          diario_id: b.diario_id ? Number(b.diario_id) : null,
          caracter,
          tipo_comprobante: tipoComprobante,
          contacto_id: contactoId,
          neto,
          iva_monto: ivaMonto,
          total,
          moneda: normalizeMoneda(b.moneda),
          tipo_cambio: resolveTipoCambio(normalizeMoneda(b.moneda), fecha, b.tipo_cambio),
        },
        impuestos,
        lineas,
        recibirInmediato: Boolean(b.recibir_inmediato),
        syncCosto: true,
        user,
      });
    }
    return id;
  });
}

  updateCompra(id, b, user = null) {
  const ex = this.getCompraById(id);
  if (!ex) return false;
  if (ex.compra.estado !== ESTADOS_COMPRA.BORRADOR) {
    throw new Error('Solo se pueden editar compras en estado Borrador');
  }
  if (b.version !== undefined && Number(b.version) !== Number(ex.compra.version || 1)) {
    const err = new Error('La compra fue modificada por otro usuario: recargá la pantalla y volvé a intentar.');
    err.status = 409;
    err.codigo = 'conflicto_version';
    throw err;
  }

  const contactoId = Number(b.contacto_id || b.proveedor_id || ex.compra.contacto_id || 0);
  if (!contactoId) throw new Error('Debe seleccionar un proveedor');
  assertProveedorCompraValido(contactoId);

  const caracter = b.caracter !== undefined
    ? (b.caracter === CARACTERES_DOCUMENTO.INTERNO ? CARACTERES_DOCUMENTO.INTERNO : CARACTERES_DOCUMENTO.FISCAL)
    : (ex.compra.caracter || 'fiscal');
  const claseDocumento = ['factura', 'nota_credito', 'nota_debito'].includes(b.clase_documento)
    ? b.clase_documento
    : (ex.compra.clase_documento || CLASES_DOCUMENTO.FACTURA);
  const defaultTipo = tipoComprobanteDefaultAfip({ claseDocumento, letra: 'A' });
  const tipoComprobante = caracter === 'interno'
    ? 'INT'
    : ((b.tipo_comprobante ?? ex.compra.tipo_comprobante ?? defaultTipo).trim() || defaultTipo);

  const lineasOrigen = b.lineas !== undefined ? b.lineas : ex.lineas;
  const lineasPreNormalizadas = normalizarLineasCompra(lineasOrigen, contactoId, {
    exenta: claseDocumento === CLASES_DOCUMENTO.NOTA_CREDITO,
  });
  const impMapCompraUpd = validateLineasImpuestos(lineasPreNormalizadas, { dominio: DOMINIOS_COMERCIALES.COMPRAS });
  const lineas = sanitizeCompraLineas(lineasPreNormalizadas, caracter, tipoComprobante, impMapCompraUpd);
  const { neto, ivaMonto, alicuotaIva, impuestos, otrosImpuestosMonto, total } = computeDocumentoTotales(
    lineas,
    b.impuestos !== undefined ? b.impuestos : ex.impuestos,
    {
      fallbackNeto: Number(b.neto ?? ex.compra.neto ?? b.total ?? ex.compra.total ?? 0),
      fallbackAlicuotaIva: b.alicuota_iva ?? ex.compra.alicuota_iva ?? 0,
      catalogoImpuestos: impMapCompraUpd,
    },
  );
  const fecha = b.fecha || ex.compra.fecha || new Date().toISOString().slice(0, 10);
  const numero = b.numero !== undefined ? String(b.numero).trim() : (ex.compra.numero || '');
  if (b.numero !== undefined) {
    assertNumeroDocumentoLibre(compraRepo, {
      tipo_comprobante: b.tipo_comprobante !== undefined ? b.tipo_comprobante : ex.compra.tipo_comprobante,
      punto_venta: b.punto_venta !== undefined ? String(b.punto_venta).trim() : (ex.compra.punto_venta || ''),
      numero,
      excludeId: id,
    });
  }

  return compraRepo.transaction(() => {
    compraRepo.update(id, {
      numero,
      clase_documento: claseDocumento,
      comprobante_origen_id: b.comprobante_origen_id !== undefined ? (b.comprobante_origen_id ? Number(b.comprobante_origen_id) : null) : ex.compra.comprobante_origen_id,
      diario_id: b.diario_id !== undefined ? (b.diario_id ? Number(b.diario_id) : null) : ex.compra.diario_id,
      caracter,
      tipo_comprobante: tipoComprobante,
      punto_venta: b.punto_venta !== undefined ? String(b.punto_venta || '').trim() : (ex.compra.punto_venta || ''),
      cae: b.cae !== undefined ? String(b.cae || '').trim() : (ex.compra.cae || ''),
      cae_vto: b.cae_vto !== undefined ? String(b.cae_vto || '').trim() : (ex.compra.cae_vto || ''),
      fecha,
      fecha_vencimiento: b.fecha_vencimiento !== undefined ? String(b.fecha_vencimiento || '').trim() : (ex.compra.fecha_vencimiento || ''),
      contacto_id: contactoId,
      proyecto_id: b.proyecto_id !== undefined ? (b.proyecto_id ? Number(b.proyecto_id) : null) : (ex.compra.proyecto_id || null),
      flete_costo: b.flete_costo !== undefined ? Math.max(0, Number(b.flete_costo || 0)) : Number(ex.compra.flete_costo || 0),
      arancel_costo: b.arancel_costo !== undefined ? Math.max(0, Number(b.arancel_costo || 0)) : Number(ex.compra.arancel_costo || 0),
      neto,
      alicuota_iva: alicuotaIva,
      iva_monto: ivaMonto,
      otros_impuestos_monto: otrosImpuestosMonto,
      total,
      observaciones: b.observaciones !== undefined ? String(b.observaciones || '').trim() : (ex.compra.observaciones || ''),
      numero_remito_proveedor: b.numero_remito_proveedor !== undefined ? String(b.numero_remito_proveedor || '').trim() : (ex.compra.numero_remito_proveedor || ''),
    }, user, { versionEsperada: b.version });

    compraLineaRepo.query().where('compra_id', id).delete();
    compraImpuestoRepo.query().where('compra_id', id).delete();

    for (let idxLinea = 0; idxLinea < lineas.length; idxLinea++) {
      const l = lineas[idxLinea];
      compraLineaRepo.create({
        compra_id: id,
        orden: Number(l.orden) > 0 ? Number(l.orden) : (idxLinea + 1) * 10,
        producto_id: l.producto_id,
        lote_id: l.lote_id || null,
        lote: l.lote || '',
        fecha_vencimiento: l.fecha_vencimiento || '',
        plan_cuenta_id: l.plan_cuenta_id,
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
      compraImpuestoRepo.create({
        compra_id: id,
        impuesto_id: imp.impuesto_id,
        nombre: imp.nombre,
        tipo: imp.tipo,
        base: imp.base,
        alicuota: imp.alicuota,
        monto: imp.monto,
      });
    }

    return true;
  });
}

  congelarSnapshotCompra(id) {
    try {
      const detalle = this.getCompraById(id);
      if (!detalle?.compra) return;
      const skuPorProductoId = {};
      for (const pid of new Set((detalle.lineas || []).map(l => l.producto_id).filter(Boolean))) {
        const prod = productoRepo.findById(pid);
        if (prod) skuPorProductoId[pid] = prod.sku || '';
      }
      const snap = snapshotCompraDesdeDetalle(detalle, skuPorProductoId);
      compraRepo.update(id, { snapshot_json: JSON.stringify(snap) });
    } catch { /* el PDF cae al detalle vivo si el snapshot no se pudo congelar */ }
  }

  confirmarCompra(id, b = {}, user = null) {
  const ex = this.getCompraById(id);
  if (!ex) return false;
  COMPRA_SM.assertTransition(ex.compra.estado, 'Confirmado');

  const numero = (b.numero !== undefined ? String(b.numero) : (ex.compra.numero || '')).trim();
  const caracter = ex.compra.caracter || 'fiscal';
  const seqCode = ex.compra.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? 'nc_compra' : ex.compra.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO ? 'nd_compra' : 'compra';
  const finalNum = (caracter === 'interno' && (!numero || numero.endsWith('-')))
    ? getNextNumeroDocumento(seqCode, ex.compra.punto_venta, { advance: true }).numero
    : numero;
  if (caracter === 'fiscal' && !finalNum) {
    throw new Error('Ingresá el número de comprobante del proveedor para confirmar');
  }
  assertNumeroDocumentoLibre(compraRepo, {
    tipo_comprobante: ex.compra.tipo_comprobante,
    punto_venta: b.punto_venta !== undefined ? String(b.punto_venta).trim() : (ex.compra.punto_venta || ''),
    numero: finalNum,
    excludeId: id,
  });

  // Normalización silenciosa al confirmar (mínimo, múltiplo y paquetes):
  // solo reescribe si la cantidad o el snapshot difieren de lo guardado.
  const lineasNormConfirm = normalizarLineasCompra(ex.lineas, ex.compra.contacto_id, {
    exenta: ex.compra.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO,
  });
  const difiereConfirm = (lineasNormConfirm || []).some((l, i) =>
    Math.abs(Number(l.cantidad || 0) - Number(ex.lineas[i]?.cantidad || 0)) > 0.000001
    || Number(l.presentacion_id || 0) !== Number(ex.lineas[i]?.presentacion_id || 0));
  let lineasEmit = ex.lineas;
  let impuestosEmit = ex.impuestos;
  let totalesConfirm = null;
  if (difiereConfirm) {
    const impMapEmit = getImpuestosCatalogMap();
    lineasEmit = sanitizeCompraLineas(lineasNormConfirm, caracter, ex.compra.tipo_comprobante, impMapEmit);
    totalesConfirm = computeDocumentoTotales(lineasEmit, ex.impuestos, {
      fallbackNeto: Number(ex.compra.neto) || 0,
      fallbackAlicuotaIva: ex.compra.alicuota_iva ?? 0,
      catalogoImpuestos: impMapEmit,
    });
    impuestosEmit = totalesConfirm.impuestos;
  }

  return compraRepo.transaction(() => {
    const fechaFinal = b.fecha || ex.compra.fecha;
    compraRepo.update(id, {
      numero: finalNum,
      fecha: fechaFinal,
      punto_venta: b.punto_venta !== undefined ? String(b.punto_venta).trim() : ex.compra.punto_venta,
      cae: b.cae !== undefined ? String(b.cae).trim() : ex.compra.cae,
      cae_vto: b.cae_vto !== undefined ? String(b.cae_vto).trim() : ex.compra.cae_vto,
      motivo_ajuste: b.motivo_ajuste !== undefined ? String(b.motivo_ajuste).trim() : (ex.compra.motivo_ajuste || ''),
      revierte_stock: b.revierte_stock !== undefined ? ((Number(b.revierte_stock) === 1 || b.revierte_stock === true) ? 1 : 0) : Number(ex.compra.revierte_stock || 0),
      estado: ESTADOS_COMPRA.CONFIRMADO,
      ...(totalesConfirm ? {
        neto: totalesConfirm.neto,
        alicuota_iva: totalesConfirm.alicuotaIva,
        iva_monto: totalesConfirm.ivaMonto,
        otros_impuestos_monto: totalesConfirm.otrosImpuestosMonto,
        total: totalesConfirm.total,
      } : {}),
    }, user);

    if (totalesConfirm) {
      compraLineaRepo.query().where('compra_id', id).delete();
      compraImpuestoRepo.query().where('compra_id', id).delete();
      for (const l of lineasEmit) {
        compraLineaRepo.create({
          compra_id: id,
          producto_id: l.producto_id,
          lote_id: l.lote_id || null,
          lote: l.lote || '',
          fecha_vencimiento: l.fecha_vencimiento || '',
          plan_cuenta_id: l.plan_cuenta_id,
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
      for (const imp of impuestosEmit) {
        compraImpuestoRepo.create({
          compra_id: id,
          impuesto_id: imp.impuesto_id,
          nombre: imp.nombre,
          tipo: imp.tipo,
          base: imp.base,
          alicuota: imp.alicuota,
          monto: imp.monto,
        });
      }
    }

    this.registerSubscribers();
    if (ex.compra.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO && ex.compra.comprobante_origen_id) {
      const facOrig = compraRepo.findById(Number(ex.compra.comprobante_origen_id));
      if (facOrig) {
        const pend = Math.max(0, Number(facOrig.total || 0) - getFacturaImputado('compras', facOrig.id));
        const aImputar = Number(Math.min(Number(ex.compra.total || 0), pend).toFixed(2));
        if (aImputar > 0) {
          crearImputacion({
            fecha: fechaFinal,
            dominio: DOMINIOS_COMERCIALES.COMPRAS,
            comprobante_tipo: TIPOS_COMPROBANTE_TESORERIA.NOTA_CREDITO,
            comprobante_id: Number(id),
            factura_id: facOrig.id,
            monto_imputado: aImputar,
          });
        }
      }
    }

    this.congelarSnapshotCompra(id);
    domainBus.emit('compra.confirmada', {
      compra: {
        ...ex.compra,
        id: Number(id),
        numero: finalNum,
        fecha: fechaFinal,
        motivo_ajuste: b.motivo_ajuste !== undefined ? String(b.motivo_ajuste).trim() : (ex.compra.motivo_ajuste || ''),
        revierte_stock: b.revierte_stock !== undefined ? ((Number(b.revierte_stock) === 1 || b.revierte_stock === true) ? 1 : 0) : Number(ex.compra.revierte_stock || 0),
        ...(totalesConfirm ? {
          neto: totalesConfirm.neto,
          iva_monto: totalesConfirm.ivaMonto,
          total: totalesConfirm.total,
        } : {}),
      },
      impuestos: impuestosEmit,
      lineas: lineasEmit,
      recibirInmediato: Boolean(b.recibir_inmediato),
      syncCosto: true,
      user,
    });
    return true;
  });
}

  reordenarLineasCompra(id, ids = [], user = null) {
    const compra = compraRepo.findById(Number(id));
    if (!compra) throw new Error('Compra no encontrada.');
    if (compra.estado !== ESTADOS_COMPRA.BORRADOR) {
      throw new Error('Solo se pueden reordenar las líneas de una compra en borrador.');
    }
    const listaIds = (Array.isArray(ids) ? ids : []).map(Number).filter(Boolean);
    const actuales = compraLineaRepo.query().where('compra_id', Number(id)).all().map(l => Number(l.id));
    if (listaIds.length !== actuales.length || !listaIds.every(x => actuales.includes(x))) {
      throw new Error('Los ids de líneas no coinciden con las líneas actuales de la compra.');
    }
    return compraRepo.transaction(() => {
      listaIds.forEach((lineaId, idx) => compraLineaRepo.update(lineaId, { orden: (idx + 1) * 10 }, user || null));
      return true;
    });
  }

  deleteCompra(id, user = null) {
    const ex = this.getCompraById(id);
    if (!ex) return;
    if (ex.compra.estado !== ESTADOS_COMPRA.BORRADOR) {
      throw new Error('Solo se pueden eliminar compras en estado Borrador; usá Anular o Nota de Crédito.');
    }
    this.compraRepo.transaction(() => {
      this.registerSubscribers();
      this.domainBus.emit('compra.anulada', { id, asientoId: null, user });
      this.compraRepo.delete(id);
    });
  }

  anularCompra(id, user = null) {
    const ex = this.getCompraById(id);
    if (!ex) return false;
    COMPRA_SM.assertTransition(ex.compra.estado, ESTADOS_COMPRA.ANULADA);
    return this.compraRepo.transaction(() => {
      quitarImputacionesAutomaticas('compras', Number(id));
      if (getFacturaImputado('compras', Number(id)) > 0) {
        throw new Error('No se puede anular directamente una compra con pagos o notas de crédito imputadas; emití una Nota de Crédito del proveedor.');
      }
      this.registerSubscribers();
      this.domainBus.emit('compra.anulada', { id, asientoId: ex.compra.asiento_id, user });
      this.compraRepo.update(id, { estado: ESTADOS_COMPRA.ANULADA }, user);
      return true;
    });
  }

  archivarCompra(id, archivado = true, user = null) {
    return this.compraRepo.setArchivado(id, archivado, user);
  }

  static mapTipoComprobanteNcCompra(tipo) {
    const t = String(tipo || '').toUpperCase();
    if (t.endsWith('-A') || t === 'FA-A') return 'NC-A';
    if (t.endsWith('-B') || t === 'FA-B') return 'NC-B';
    if (t.endsWith('-C') || t === 'FA-C') return 'NC-C';
    return 'NC-X';
  }

  generarNotaCreditoDesdeCompra(compraId, b = {}, user = null) {
    const ex = this.getCompraById(compraId);
  if (!ex) throw new Error('Compra original no encontrada');
  const orig = ex.compra;
  if (orig.estado !== ESTADOS_COMPRA.CONFIRMADO) {
    throw new Error('Solo se puede emitir Nota de Crédito desde una compra Confirmada.');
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
        throw new Error(`La cantidad a devolver (${cant}) supera la comprada (${match.cantidad}) para ${match.descripcion || 'el ítem'}.`);
      }
      ncLineas.push({
        producto_id: reqL.producto_id ?? match?.producto_id ?? null,
        descripcion: reqL.descripcion ?? match?.descripcion ?? '',
        cantidad: cant,
        udm: reqL.udm || match?.udm || 'unidades',
        precio_unitario: reqL.precio_unitario !== undefined ? Number(reqL.precio_unitario) : Number(match?.precio_unitario || 0),
        alicuota_iva: reqL.alicuota_iva !== undefined ? Number(reqL.alicuota_iva) : Number(match?.alicuota_iva ?? 21),
      });
    }
  } else {
    ncLineas = origLines.map(ol => ({
      producto_id: ol.producto_id,
      descripcion: ol.descripcion,
      cantidad: Number(ol.cantidad || 0),
      udm: ol.udm || 'unidades',
      precio_unitario: Number(ol.precio_unitario || 0),
      alicuota_iva: Number(ol.alicuota_iva ?? 21),
    })).filter(l => l.cantidad > 0);
  }

  if (ncLineas.length === 0) {
    throw new Error('Debe incluir al menos un ítem con cantidad mayor a 0 para emitir la Nota de Crédito.');
  }

  return this.createCompra({
    contacto_id: orig.contacto_id,
    diario_id: b.diario_id ?? orig.diario_id,
    caracter: b.caracter || orig.caracter || 'fiscal',
    tipo_comprobante: b.tipo_comprobante || CompraService.mapTipoComprobanteNcCompra(orig.tipo_comprobante),
    clase_documento: CLASES_DOCUMENTO.NOTA_CREDITO,
    comprobante_origen_id: orig.id,
    numero: b.numero || '',
    punto_venta: b.punto_venta ?? orig.punto_venta,
    fecha: b.fecha || new Date().toISOString().slice(0, 10),
    moneda: orig.moneda || 'ARS',
    tipo_cambio: Number(orig.tipo_cambio || 1),
    jurisdiccion_codigo: orig.jurisdiccion_codigo || '',
    ubicacion_id: orig.ubicacion_id || null,
    estado: b.estado || 'Confirmado',
    recibir_inmediato: b.recibir_inmediato !== false,
    observaciones: b.observaciones || `NC por devolución sobre ${orig.numero || `Compra #${orig.id}`}`,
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
}

export const defaultCompraService = new CompraService();

export const listCompras = (...args) => defaultCompraService.listCompras(...args);
export const getCompraById = (...args) => defaultCompraService.getCompraById(...args);
export const createCompra = (...args) => defaultCompraService.createCompra(...args);
export const updateCompra = (...args) => defaultCompraService.updateCompra(...args);
export const confirmarCompra = (...args) => defaultCompraService.confirmarCompra(...args);
export const deleteCompra = (...args) => defaultCompraService.deleteCompra(...args);
export const reordenarLineasCompra = (...args) => defaultCompraService.reordenarLineasCompra(...args);
export const anularCompra = (...args) => defaultCompraService.anularCompra(...args);
export const archivarCompra = (...args) => defaultCompraService.archivarCompra(...args);
export const generarNotaCreditoDesdeCompra = (...args) => defaultCompraService.generarNotaCreditoDesdeCompra(...args);

export const congelarSnapshotCompra = (...args) => defaultCompraService.congelarSnapshotCompra(...args);
