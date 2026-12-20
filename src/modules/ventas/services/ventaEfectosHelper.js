import { BaseRepository } from '../../../core/BaseRepository.js';
import { domainBus } from '../../../core/eventBus.js';
import {
  ESTADOS_OP_STOCK,
  ESTADOS_OC,
  TIPOS_OPERACION_STOCK,
  REFERENCIAS_TIPO,
  TIPOS_PRODUCTO,
  TIPOS_COMPROBANTE_TESORERIA,
  CLASES_DOCUMENTO,
  DOMINIOS_COMERCIALES,
} from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import {
  anularOperacionStock,
  confirmarOperacionStock,
  createOperacionStock,
  deleteOperacionStock,
  operacionStockRepo,
} from '../../inventario/services/operacionStockService.js';
import { defaultAsientoService } from '../../contabilidad/services/asientoService.js';
import { crearImputacion, getFacturaImputado, quitarImputacionesAutomaticas } from '../../tesoreria/services/imputacionService.js';
import { resolverPrecioCompra } from '../../comercial/services/condicionesComercialesService.js';
import { createOrdenCompra } from '../../compras/services/ordenCompraService.js';
import { listProductos } from '../../inventario/services/productoService.js';
import { puedeVenderSinStock, canalDesdeExternalSource } from '../../inventario/services/sinStockPolicy.js';
import { getEmpresaConfig } from '../../base/services/configService.js';

const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const prodProvRepo = new BaseRepository({ model: MODELS.producto_proveedores });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });

export function getPlantillaForProducto(productoId) {
  return productoRepo.query('p')
    .select('pt.tipo', 'pt.cuenta_venta_id', 'pt.cuenta_compra_id', 'pt.permitir_venta_sin_stock')
    .innerJoin('producto_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .where('p.id', Number(productoId))
    .get();
}

export function createVentaOperacion(venta, lineas, confirmar = false, user = null) {
  const stockLines = (lineas || []).filter(l => {
    if (!l.producto_id || l.cantidad <= 0) return false;
    if (l.tipo_linea && l.tipo_linea !== 'producto') return false;
    const row = getPlantillaForProducto(l.producto_id);
    return !row || row.tipo !== TIPOS_PRODUCTO.SERVICIO;
  });
  if (stockLines.length === 0) return null;

  const isNC = venta.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO;
  const prodTermId = venta.ubicacion_id
    || ubicacionRepo.query().select('id').where('codigo', 'PROD-TERM').get()?.id
    || ubicacionRepo.query().select('id').where('codigo', 'DEP-CENTRAL').get()?.id
    || null;
  const cliUbiId = ubicacionRepo.query().select('id').where('codigo', 'VIRT-CLI').get()?.id || null;

  return createOperacionStock({
    fecha: venta.fecha,
    tipo: isNC ? TIPOS_OPERACION_STOCK.RECEPCION : TIPOS_OPERACION_STOCK.ENTREGA,
    ubicacion_origen_id: isNC ? cliUbiId : prodTermId,
    ubicacion_destino_id: isNC ? prodTermId : cliUbiId,
    contacto_id: venta.contacto_id,
    referencia_tipo: REFERENCIAS_TIPO.VENTA,
    referencia_id: venta.id,
    estado: confirmar ? ESTADOS_OP_STOCK.CONFIRMADO : ESTADOS_OP_STOCK.BORRADOR,
    motivo: `${isNC ? 'Devolución NC' : 'Entrega'} ${venta.numero || `Venta #${venta.id}`}`,
    lineas: stockLines.map(l => ({
      permitir_sin_stock: puedeVenderSinStock({ producto: getPlantillaForProducto(l.producto_id), canal: canalDesdeExternalSource(venta.external_source), empresaConfig: (() => { try { return getEmpresaConfig(); } catch { return null; } })() }),
      producto_id: l.producto_id,
      descripcion: l.descripcion,
      cantidad: l.cantidad,
      udm: l.udm,
      lote_id: l.lote_id || null,
      lote: l.lote || '',
      fecha_vencimiento: l.fecha_vencimiento || '',
      seriales: Array.isArray(l.seriales) ? l.seriales : [],
      venta_linea_id: l.id || null,
    })),
  }, user);
}

export function dispararAbastecimientoVenta(venta, lineas, user = null) {
  if (venta.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO) return [];
  const prodMap = new Map(listProductos().map(p => [p.id, p]));
  const comprasPorProveedor = new Map();

  // Agregar por producto: el mismo producto en dos líneas no debe generar
  // dos faltantes/emisiones contra el mismo disponible.
  const necesidad = new Map();
  for (const l of (lineas || [])) {
    if (!l.producto_id || l.cantidad <= 0) continue;
    const prod = prodMap.get(Number(l.producto_id));
    if (!prod || prod.tipo === TIPOS_PRODUCTO.SERVICIO) continue;
    const agg = necesidad.get(prod.id) || { prod, cantidad: 0 };
    agg.cantidad += Number(l.cantidad) || 0;
    necesidad.set(prod.id, agg);
  }

  for (const { prod, cantidad } of necesidad.values()) {
    const disponible = Math.max(0, Number(prod.stock) || 0);
    const faltante = cantidad - disponible;
    if (faltante > 0 && Number(prod.se_fabrica) === 1) {
      domainBus.emit('venta.abastecimiento_produccion', {
        venta,
        producto: prod,
        faltante: Number(faltante.toFixed(2)),
        user,
      });
      continue;
    }
    if (faltante > 0 && Number(prod.se_compra) === 1 && Number(prod.se_fabrica) === 0) {
      let provId = prod.proveedor_id ? Number(prod.proveedor_id) : 0;
      if (!provId) {
        const pp = prodProvRepo.query()
          .select('contacto_id')
          .where('producto_id', prod.id)
          .where('activo', 1)
          .orderBy('prioridad', 'ASC')
          .orderBy('id', 'ASC')
          .limit(1)
          .get()
          || prodProvRepo.query()
            .select('contacto_id')
            .whereNull('producto_id')
            .where('plantilla_id', prod.plantilla_id || 0)
            .where('activo', 1)
            .orderBy('prioridad', 'ASC')
            .orderBy('id', 'ASC')
            .limit(1)
            .get();
        if (pp?.contacto_id) provId = Number(pp.contacto_id);
      }
      if (!provId) continue;
      const cantBase = Math.max(faltante, Number(prod.minimo_compra) || 0);
      const resuelto = resolverPrecioCompra({
        contacto_id: provId,
        producto_id: prod.id,
        cantidad: cantBase,
        precio_base: Number(prod.costo || prod.precio) || 0,
        auto_presentacion: true,
      });
      const cantComprar = (resuelto.tarifa_id || resuelto.presentacion) ? resuelto.cantidad_normalizada : cantBase;
      if (!comprasPorProveedor.has(provId)) comprasPorProveedor.set(provId, []);
      comprasPorProveedor.get(provId).push({
        producto_id: prod.id,
        descripcion: prod.nombre,
        cantidad: Number(cantComprar.toFixed(4)),
        udm: prod.udm || 'unidades',
        precio_unitario: Number(resuelto.precio_unitario || prod.costo || prod.precio) || 0,
        alicuota_iva: Number(prod.alicuota_iva ?? 21),
        presentacion_id: resuelto.presentacion_id || null,
        presentacion_denominacion: resuelto.presentacion_denominacion || '',
        cantidad_paquete: resuelto.cantidad_paquete || 1,
        cantidad_paquetes: resuelto.cantidad_paquetes || 0,
        precio_paquete: resuelto.precio_paquete || 0,
      });
    }
  }

  const createdIds = [];
  for (const [provId, cmpLineas] of comprasPorProveedor.entries()) {
    const ocId = createOrdenCompra({
      proveedor_id: provId,
      origen_tipo: 'venta',
      origen_id: venta.id,
      fecha: venta.fecha,
      estado: ESTADOS_OC.BORRADOR,
      observaciones: `Abastecimiento Retail por Venta ${venta.numero || `#${venta.id}`}`,
      lineas: cmpLineas,
    }, user);
    createdIds.push(ocId);
  }
  return createdIds;
}

export function generarYGuardarAsientoVenta({
  id, numero, fecha, claseDocumento, diarioId, caracter, tipoComprobante,
  contactoId, neto, ivaMonto, total, moneda = 'ARS', tipoCambio = 1, impuestos, lineas, user = null,
}) {
  if (!(total > 0)) return null;
  const lineasConCuenta = (lineas || []).map(l => {
    if (l.producto_id) {
      const ptCta = getPlantillaForProducto(l.producto_id);
      if (ptCta?.cuenta_venta_id) return { ...l, plan_cuenta_id: ptCta.cuenta_venta_id };
    }
    return l;
  });
  const asientoId = defaultAsientoService.generarAsientoVenta({
    id: Number(id),
    numero,
    fecha,
    clase_documento: claseDocumento,
    diario_id: diarioId,
    caracter,
    tipo_comprobante: tipoComprobante,
    contacto_id: contactoId,
    neto,
    iva_monto: ivaMonto,
    total,
    moneda,
    tipo_cambio: tipoCambio,
  }, impuestos, lineasConCuenta);
  if (asientoId) ventaRepo.update(Number(id), { asiento_id: asientoId }, user);
  return asientoId;
}

export function aplicarImputacionNotaCreditoVenta({ id, fecha, total, comprobanteOrigenId }) {
  if (!comprobanteOrigenId) return;
  const facOrig = ventaRepo.findById(Number(comprobanteOrigenId));
  if (!facOrig) return;
  const pend = Math.max(0, Number(facOrig.total || 0) - getFacturaImputado('ventas', facOrig.id));
  const aImputar = Number(Math.min(total, pend).toFixed(2));
  if (aImputar > 0) {
    crearImputacion({
      fecha,
      dominio: DOMINIOS_COMERCIALES.VENTAS,
      comprobante_tipo: TIPOS_COMPROBANTE_TESORERIA.NOTA_CREDITO,
      comprobante_id: id,
      factura_id: facOrig.id,
      monto_imputado: aImputar,
    });
  }
}

export function anularEfectosVenta({ id, asientoId = null, user = null }) {
  quitarImputacionesAutomaticas(DOMINIOS_COMERCIALES.VENTAS, Number(id));
  const ops = operacionStockRepo.query()
    .where('referencia_tipo', REFERENCIAS_TIPO.VENTA)
    .where('referencia_id', Number(id))
    .all();
  for (const op of ops) {
    if (op.estado === ESTADOS_OP_STOCK.CONFIRMADO) anularOperacionStock(op.id, user);
    else if (op.estado === ESTADOS_OP_STOCK.BORRADOR) deleteOperacionStock(op.id);
  }
  if (asientoId) {
    try { defaultAsientoService.revertirAsiento(asientoId, { motivo: 'Anulación de venta' }); }
    catch { /* si ya fue revertido o no existe, continuar */ }
  }
}

export function confirmarOperacionesPendientesVenta(id, user = null) {
  const existingOps = operacionStockRepo.query()
    .where('referencia_tipo', REFERENCIAS_TIPO.VENTA)
    .where('referencia_id', Number(id))
    .all();
  for (const op of existingOps) {
    if (op.estado === ESTADOS_OP_STOCK.BORRADOR) confirmarOperacionStock(op.id, user);
  }
  return existingOps;
}

export function syncUltimoPrecioProductos(lineas) {
  for (const l of lineas || []) {
    const pid = Number(l.producto_id || 0);
    const precio = Number(l.precio_unitario || 0);
    if (pid > 0 && precio > 0) productoRepo.update(pid, { precio });
  }
}
