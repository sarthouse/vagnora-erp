import { BaseRepository } from '../../../core/BaseRepository.js';
import { ESTADOS_OP_STOCK, TIPOS_OPERACION_STOCK, REFERENCIAS_TIPO, TIPOS_PRODUCTO, CLASES_DOCUMENTO } from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import { anularOperacionStock, createOperacionStock, deleteOperacionStock, operacionStockRepo } from '../../inventario/services/operacionStockService.js';
import { defaultAsientoService } from '../../contabilidad/services/asientoService.js';
import { registrarHistorialCostoPrecio } from '../../inventario/services/productoService.js';
import { convertUnitFromDb } from '../../base/services/configService.js';

const compraRepo = new BaseRepository({ model: MODELS.compras });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });

export function getPlantillaForProducto(productoId) {
  return productoRepo.query('p')
    .select('pt.tipo', 'pt.cuenta_compra_id')
    .innerJoin('producto_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .where('p.id', Number(productoId))
    .get();
}

function getUdmProducto(productoId) {
  return productoRepo.query('p')
    .select('pt.udm')
    .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .where('p.id', Number(productoId))
    .get()?.udm || null;
}

/**
 * Costo por unidad base de una línea de compra: con snapshot de
 * presentación, el precio se deriva del paquete (precio_paquete /
 * cantidad_paquete); sin snapshot, es el precio unitario de la línea.
 * En ambos casos se divide por el factor de la UDM de la línea contra
 * la UDM base del producto.
 */
export function costoBaseDeLineaCompra(l) {
  const udmProd = getUdmProducto(l.producto_id) || l.udm || 'unidades';
  const factor = convertUnitFromDb(1, l.udm || udmProd, udmProd);
  let precioPorUnidadLinea = Number(l.precio_unitario || 0);
  const paq = Number(l.cantidad_paquete || 0);
  if (l.presentacion_id && paq > 0 && Number(l.precio_paquete || 0) > 0) {
    precioPorUnidadLinea = Number(l.precio_paquete) / paq;
  }
  return factor > 0 ? Number((precioPorUnidadLinea / factor).toFixed(4)) : precioPorUnidadLinea;
}

export function factorCostoCompra(compra, lineas = []) {
  const extra = Math.max(0, Number(compra?.flete_costo || 0)) + Math.max(0, Number(compra?.arancel_costo || 0));
  if (!(extra > 0)) return 1;
  const netoPropio = Number(compra?.neto || 0);
  const netoLineas = (lineas || []).reduce((s, l) => s + Number(l.cantidad || 0) * Number(l.precio_unitario || 0), 0);
  const base = netoPropio > 0 ? netoPropio : netoLineas;
  return base > 0 ? 1 + extra / base : 1;
}

export function createCompraOperacion(compra, lineas, recibirInmediato = false, user = null) {
  const factorCosto = factorCostoCompra(compra, lineas);
  const stockLines = (lineas || []).filter(l => {
    if (!l.producto_id || l.cantidad <= 0) return false;
    const row = getPlantillaForProducto(l.producto_id);
    return row?.tipo !== TIPOS_PRODUCTO.SERVICIO;
  });
  if (stockLines.length === 0) return null;

  const isNC = compra.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO;
  const depId = compra.ubicacion_id || ubicacionRepo.query().select('id').where('codigo', 'DEP-CENTRAL').get()?.id || null;
  const provUbiId = ubicacionRepo.query().select('id').where('codigo', 'VIRT-PROV').get()?.id || null;

  return createOperacionStock({
    fecha: compra.fecha,
    tipo: isNC ? TIPOS_OPERACION_STOCK.ENTREGA : TIPOS_OPERACION_STOCK.RECEPCION,
    ubicacion_origen_id: isNC ? depId : provUbiId,
    ubicacion_destino_id: isNC ? provUbiId : depId,
    contacto_id: compra.contacto_id,
    referencia_tipo: REFERENCIAS_TIPO.COMPRA,
    referencia_id: compra.id,
    referencia_externa: String(compra.numero_remito_proveedor || '').trim(),
    estado: recibirInmediato ? ESTADOS_OP_STOCK.CONFIRMADO : ESTADOS_OP_STOCK.BORRADOR,
    motivo: `${isNC ? 'Devolución NC' : 'Recepción'} ${compra.numero || `Compra #${compra.id}`}`,
    lineas: stockLines.map(l => {
      // Con presentación, la cantidad que ingresa a stock sale del snapshot:
      // paquetes comprados por unidades base de cada paquete.
      const paq = Number(l.cantidad_paquete || 0);
      const paquetes = Number(l.cantidad_paquetes || 0);
      const cantidadBase = (l.presentacion_id && paq > 0 && paquetes > 0)
        ? Number((paquetes * paq).toFixed(4))
        : l.cantidad;
      return {
        producto_id: l.producto_id,
        descripcion: l.descripcion,
        cantidad: cantidadBase,
        udm: l.udm,
        lote_id: l.lote_id || null,
        lote: l.lote || '',
        fecha_vencimiento: l.fecha_vencimiento || '',
        presentacion_id: l.presentacion_id || null,
        presentacion_denominacion: l.presentacion_denominacion || '',
        cantidad_paquete: l.cantidad_paquete || 1,
        cantidad_paquetes: l.cantidad_paquetes || 0,
        precio_paquete: l.precio_paquete || 0,
        // Costo por unidad base (UDM del producto) para valuación de lote/CMV.
        costo_unitario: Number((costoBaseDeLineaCompra(l) * factorCosto).toFixed(4)),
      };
    }),
  }, user);
}

export function generarYGuardarAsientoCompra(compraData, impuestos, lineas, user = null) {
  if (!(Number(compraData.total) > 0)) return null;
  const asientoId = defaultAsientoService.generarAsientoCompra(compraData, impuestos, lineas);
  if (asientoId) compraRepo.update(Number(compraData.id), { asiento_id: asientoId }, user);
  return asientoId;
}

export function anularEfectosCompra({ id, asientoId = null, user = null }) {
  const ops = operacionStockRepo.query()
    .where('referencia_tipo', REFERENCIAS_TIPO.COMPRA)
    .where('referencia_id', Number(id))
    .all();
  for (const op of ops) {
    if (op.estado === ESTADOS_OP_STOCK.CONFIRMADO) anularOperacionStock(op.id, user);
    else if (op.estado === ESTADOS_OP_STOCK.BORRADOR) deleteOperacionStock(op.id);
  }
  if (asientoId) {
    try { defaultAsientoService.revertirAsiento(asientoId, { motivo: 'Anulación de compra' }); }
    catch { /* si ya fue revertido o no existe, continuar */ }
  }
}

export function syncUltimoCostoProductos(lineas, { compraId = null, numero = '', user = null } = {}) {
  const compraFlete = compraId ? compraRepo.findById(Number(compraId)) : null;
  const factorCosto = compraFlete ? factorCostoCompra(compraFlete, lineas) : 1;
  for (const l of lineas || []) {
    const pid = Number(l.producto_id || 0);
    // Último costo por unidad base: nunca el precio por paquete.
    const costo = pid > 0 ? Number((costoBaseDeLineaCompra(l) * factorCosto).toFixed(4)) : Number(l.precio_unitario || 0);
    if (pid > 0 && costo > 0) {
      const prev = productoRepo.findById(pid);
      if (prev) {
        productoRepo.update(pid, { costo });
        registrarHistorialCostoPrecio({
          producto_id: prev.id,
          plantilla_id: prev.plantilla_id,
          costo_anterior: prev.costo ?? 0,
          costo_nuevo: costo,
          precio_anterior: prev.precio ?? 0,
          precio_nuevo: prev.precio ?? 0,
          origen: REFERENCIAS_TIPO.COMPRA,
          referencia_tipo: REFERENCIAS_TIPO.COMPRA,
          referencia_id: compraId,
          observacion: numero ? `Compra ${numero}` : 'Confirmación de compra',
          user,
        });
      }
    }
  }
}
