import { domainBus } from '../core/eventBus.js';
import { CLASES_DOCUMENTO, MOTIVOS_AJUSTE, TIPOS_OPERACION_STOCK, REFERENCIAS_TIPO, BASES_CALCULO_COMISION, ESTADOS_VENTA, ESTADOS_OP_STOCK, CARACTERES_DOCUMENTO } from '../core/stateMachine.js';
import { BaseRepository } from '../core/BaseRepository.js';
import { MODELS } from '../db/models.js';
import { defaultAsientoService } from './contabilidad/services/asientoService.js';
import { operacionStockRepo } from './inventario/services/operacionStockService.js';
import {
  createVentaOperacion,
  dispararAbastecimientoVenta,
  generarYGuardarAsientoVenta,
  anularEfectosVenta,
  confirmarOperacionesPendientesVenta,
} from './ventas/services/ventaEfectosHelper.js';
import {
  createCompraOperacion,
  generarYGuardarAsientoCompra,
  anularEfectosCompra,
  syncUltimoCostoProductos,
} from './compras/services/compraEfectosHelper.js';
import { defaultModuleRegistry } from '../core/moduleRegistry.js';
import { registerCoreManifests } from './manifests.js';
import { registerRrhhListeners } from './rrhh/listeners.js';
import { isModuleEnabledForCurrentDb } from './moduleConfigService.js';
import { getCurrentDbName, runWithDatabase } from '../db.js';
import { getActiveEmpresaId, runWithEmpresa } from '../core/empresaContext.js';
import { getEmpresaConfig } from './base/services/configService.js';
import { syncStockProductosPostCommit } from './woocommerce/services/wooService.js';
import { syncStockMeliPostCommit } from './mercadolibre/services/meliService.js';
import { defaultCrmPipelineService } from './crm/services/crmPipelineService.js';
import { defaultComisionService } from './ventas/services/comisionService.js';
import { defaultSuscripcionService } from './ventas/services/suscripcionService.js';
import { createVenta } from './ventas/services/ventaService.js';
import { createOrden } from './mrp/services/produccionService.js';
import { defaultStockRutasService } from './inventario/services/stockRutasService.js';
import { defaultProyectoIntegracionService } from './proyectos/services/integracionService.js';
import { defaultImputacionService } from './tesoreria/services/imputacionService.js';
import { defaultTareaService } from './proyectos/services/tareaService.js';
import { defaultConversacionesService } from './mensajes/services/conversacionesService.js';
import { WEBHOOK_EVENTS } from './base/services/apiDocsService.js';
import { dispatchWebhookEvent } from './base/services/webhookService.js';
import { programarPublicacionCanales } from './base/services/canalPublishService.js';
import { defaultSlackNotificacionesService, SLACK_EVENTS } from './base/services/slackNotificacionesService.js';
import { defaultProveedoresTransaccionalesService } from './base/services/proveedoresTransaccionalesService.js';

const ubicacionEvtRepo = new BaseRepository({ model: MODELS.ubicaciones });
const contactoEvtRepo = new BaseRepository({ model: MODELS.contactos });
const productoEvtRepo = new BaseRepository({ model: MODELS.productos });
const loteEvtRepo = new BaseRepository({ model: MODELS.lotes });
const ventaEvtRepo = new BaseRepository({ model: MODELS.ventas });

let registered = false;

/**
 * Registra de forma idempotente los suscriptores de eventos de dominio cross-domain.
 * Todos los listeners se ejecutan síncronamente dentro de la transacción activa del emisor.
 */
export function registerDomainSubscribers() {
  if (registered) return;
  registered = true;
  domainBus.setModuleChecker((moduleId) => {
    try { return isModuleEnabledForCurrentDb(moduleId); } catch { return true; }
  });

  // ── Ventas ──────────────────────────────────────────────────────────────────
  domainBus.on('venta.confirmada', ({ venta, lineas, impuestos, diarioId, user }) => {
    if (venta.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO) return;
    const isNC = venta.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO;
    const revierteStock = venta.revierte_stock !== undefined
      ? (Number(venta.revierte_stock) === 1 || venta.revierte_stock === true)
      : (!venta.motivo_ajuste || venta.motivo_ajuste === MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA);
    if (isNC && !revierteStock) return;
    createVentaOperacion({
      id: venta.id,
      numero: venta.numero,
      fecha: venta.fecha,
      contacto_id: venta.contacto_id,
      clase_documento: venta.clase_documento,
      ubicacion_id: venta.ubicacion_id,
    }, lineas, isNC, user);
    dispararAbastecimientoVenta({
      id: venta.id,
      numero: venta.numero,
      fecha: venta.fecha,
      clase_documento: venta.clase_documento,
    }, lineas, user);
  }, { id: 'venta.confirmada:stock_y_abastecimiento', priority: 20 });

  // Abastecimiento de fabricación: crea la orden de producción por el faltante.
  domainBus.on('venta.abastecimiento_produccion', ({ venta, producto, faltante, user }) => {
    if (!producto?.plantilla_id || !(Number(faltante) > 0)) return;
    try {
      createOrden({
        plantilla_id: producto.plantilla_id,
        fecha_inicio: venta?.fecha || undefined,
        notas: `Abastecimiento automático por venta ${venta?.numero || `#${venta?.id || ''}`}`,
        lineas: [{ producto_id: producto.id, cantidad: Number(faltante) }],
      }, user);
    } catch { /* el abastecimiento nunca debe tumbar la venta */ }
  }, { id: 'venta.abastecimiento_produccion:crear_op', priority: 20, moduleId: 'mrp' });

  domainBus.on('venta.confirmada', ({ venta, user }) => {
    if (!venta?.id) return;
    const planes = defaultComisionService.listPlanes({ soloActivos: true })
      .filter((p) => p.base_calculo === BASES_CALCULO_COMISION.VENTA_CONFIRMADA);
    for (const plan of planes) {
      defaultComisionService.calcularComisionParaVenta(venta.id, { plan_id: plan.id }, user);
    }
  }, { id: 'venta.confirmada:comision', priority: 40 });

  domainBus.on('venta.confirmada', ({ venta, lineas, impuestos, diarioId, user }) => {
    if (!venta.asiento_id && Number(venta.total) > 0) {
      generarYGuardarAsientoVenta({
        id: venta.id,
        numero: venta.numero,
        fecha: venta.fecha,
        claseDocumento: venta.clase_documento,
        diarioId,
        caracter: venta.caracter,
        tipoComprobante: venta.tipo_comprobante,
        contactoId: venta.contacto_id,
        neto: venta.neto,
        ivaMonto: venta.iva_monto,
        total: venta.total,
        moneda: venta.moneda,
        tipoCambio: venta.tipo_cambio,
        impuestos,
        lineas,
        user,
      });
    }
  }, { id: 'venta.confirmada:asiento', priority: 10 });

  domainBus.on('venta.entregada', ({ venta, lineas, crearOperacion = false, confirmarPendientes = false, user }) => {
    if (crearOperacion) {
      createVentaOperacion({
        id: venta.id,
        numero: venta.numero,
        fecha: venta.fecha,
        contacto_id: venta.contacto_id,
        clase_documento: venta.clase_documento,
        ubicacion_id: venta.ubicacion_id,
      }, lineas, true, user);
    } else if (confirmarPendientes) {
      confirmarOperacionesPendientesVenta(venta.id, user);
    }
  }, { id: 'venta.entregada:stock', priority: 20 });

  // ── SMS transaccional (§11): bindings opt-in por evento (sms_eventos_json).
  // Solo encolan; el envío real lo hace la cola sms_salientes del worker.
  const telefonoDeContacto = (contactoId) => {
    if (!contactoId) return '';
    try { return contactoEvtRepo.findById(Number(contactoId))?.telefono || ''; } catch { return ''; }
  };
  const encolarSmsSeguro = (datos) => {
    try { defaultProveedoresTransaccionalesService.encolarSms(datos); } catch { /* el SMS nunca rompe el flujo */ }
  };
  domainBus.on('venta.confirmada', ({ venta }) => {
    if (!venta?.id) return;
    const tel = telefonoDeContacto(venta.contacto_id);
    if (!tel) return;
    encolarSmsSeguro({
      telefono: tel,
      evento: 'venta_confirmada',
      referencia: `venta:${venta.id}`,
      cuerpo: `Vagnora: tu pedido ${venta.numero || `#${venta.id}`} fue confirmado por $ ${Number(venta.total || 0).toLocaleString('es-AR')}. ¡Gracias!`,
    });
  }, { id: 'venta.confirmada:sms', priority: 70 });

  domainBus.on('venta.entregada', ({ venta }) => {
    if (!venta?.id) return;
    const tel = telefonoDeContacto(venta.contacto_id);
    if (!tel) return;
    const seg = venta.codigo_seguimiento || venta.seguimiento || '';
    encolarSmsSeguro({
      telefono: tel,
      evento: 'venta_entregada',
      referencia: `venta:${venta.id}:entrega`,
      cuerpo: `Vagnora: tu pedido ${venta.numero || `#${venta.id}`} salió en camino${seg ? ` (código ${seg})` : ''}. ¡Gracias!`,
    });
  }, { id: 'venta.entregada:sms', priority: 70 });

  domainBus.on('mp.pago_en_revision', ({ venta_id, payment_id }) => {
    if (!venta_id) return;
    let venta = null;
    try { venta = ventaEvtRepo.findById(Number(venta_id)); } catch { venta = null; }
    const tel = telefonoDeContacto(venta?.contacto_id);
    if (!tel) return;
    encolarSmsSeguro({
      telefono: tel,
      evento: 'mp_pago_en_revision',
      referencia: `mp:${payment_id || 's ref'}`,
      cuerpo: `Vagnora: estamos revisando tu pago del pedido ${venta?.numero || `#${venta_id}`}; te avisamos apenas se acredite.`,
    });
  }, { id: 'mp.pago_en_revision:sms', priority: 20 });

  domainBus.on('venta.entregada', ({ venta, lineas, impuestos, diarioId, user }) => {
    if (!venta.asiento_id && Number(venta.total) > 0) {
      generarYGuardarAsientoVenta({
        id: venta.id,
        numero: venta.numero,
        fecha: venta.fecha,
        claseDocumento: venta.clase_documento,
        diarioId,
        caracter: venta.caracter,
        tipoComprobante: venta.tipo_comprobante,
        contactoId: venta.contacto_id,
        neto: venta.neto,
        ivaMonto: venta.iva_monto,
        total: venta.total,
        moneda: venta.moneda,
        tipoCambio: venta.tipo_cambio,
        impuestos,
        lineas,
        user,
      });
    }
  }, { id: 'venta.entregada:asiento', priority: 10 });

  domainBus.on('venta.anulada', ({ id, asientoId, user }) => {
    anularEfectosVenta({ id, asientoId, user });
  }, { id: 'venta.anulada:reversion', priority: 10 });

  domainBus.on('venta.anulada', ({ id, user }) => {
    try { defaultComisionService.anularComisionesDeVenta(id, user); } catch { /* noop */ }
  }, { id: 'venta.anulada:comision', priority: 30 });

  domainBus.on('cobro.creado', ({ cobroId, ventaIds = [], user }) => {
    if (!cobroId || !ventaIds.length) return;
    const planes = defaultComisionService.listPlanes({ soloActivos: true })
      .filter((p) => p.base_calculo === BASES_CALCULO_COMISION.VENTA_COBRADA);
    for (const plan of planes) {
      for (const ventaId of ventaIds) {
        try { defaultComisionService.calcularComisionParaVenta(ventaId, { plan_id: plan.id, cobro_id: cobroId }, user); } catch { /* noop */ }
      }
    }
  }, { id: 'cobro.creado:comision', priority: 40 });

  domainBus.on('cobro.creado', ({ ventaIds = [] } = {}) => {
    for (const ventaId of ventaIds) {
      try { defaultSuscripcionService.marcarCicloPagadoSiSaldada(ventaId); } catch { /* noop */ }
    }
  }, { id: 'cobro.creado:suscripciones', priority: 45 });

  domainBus.on('cobro.anulado', ({ cobroId, user }) => {
    try { defaultComisionService.anularComisionesDeCobro(cobroId, user); } catch { /* noop */ }
  }, { id: 'cobro.anulado:comision', priority: 40 });

  // ── Compras ─────────────────────────────────────────────────────────────────
  domainBus.on('compra.confirmada', ({ compra, lineas, syncCosto = true, user }) => {
    if (compra.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO || compra.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO) return;
    if (syncCosto) {
      syncUltimoCostoProductos(lineas, { compraId: Number(compra.id), numero: compra.numero, user });
    }
  }, { id: 'compra.confirmada:historial_costo', priority: 30 });

  domainBus.on('compra.confirmada', ({ compra, lineas, recibirInmediato = false, user }) => {
    if (compra.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO) return;
    const isNC = compra.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO;
    const revierteStock = compra.revierte_stock !== undefined
      ? (Number(compra.revierte_stock) === 1 || compra.revierte_stock === true)
      : (!compra.motivo_ajuste || compra.motivo_ajuste === MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA);
    if (isNC && !revierteStock) return;
    createCompraOperacion({
      id: Number(compra.id),
      numero: compra.numero,
      fecha: compra.fecha,
      contacto_id: compra.contacto_id,
      clase_documento: compra.clase_documento || 'factura',
    }, lineas, Boolean(recibirInmediato), user);
  }, { id: 'compra.confirmada:stock', priority: 20 });

  domainBus.on('compra.confirmada', ({ compra, impuestos, lineas, user }) => {
    generarYGuardarAsientoCompra(compra, impuestos, lineas, user);
  }, { id: 'compra.confirmada:asiento', priority: 10 });

  domainBus.on('venta.confirmada', ({ venta }) => {
    if (!venta?.id || venta.clase_documento !== CLASES_DOCUMENTO.FACTURA) return;
    defaultImputacionService.autoImputarAnticipos({ dominio: 'ventas', factura_id: venta.id });
  }, { id: 'venta.confirmada:autoimputacion', priority: 60 });

  domainBus.on('compra.confirmada', ({ compra }) => {
    if (!compra?.id || compra.clase_documento !== CLASES_DOCUMENTO.FACTURA) return;
    defaultImputacionService.autoImputarAnticipos({ dominio: 'compras', factura_id: compra.id });
  }, { id: 'compra.confirmada:autoimputacion', priority: 60 });

  domainBus.on('compra.anulada', ({ id, asientoId, user }) => {
    anularEfectosCompra({ id, asientoId, user });
  }, { id: 'compra.anulada:reversion', priority: 10 });

  // ── CMV de Entregas de Venta ────────────────────────────────────────────────
  domainBus.on('entrega_venta.confirmada', ({ operacion, lineas, user }) => {
    if (!operacion?.id || operacion.tipo !== TIPOS_OPERACION_STOCK.ENTREGA || operacion.referencia_tipo !== REFERENCIAS_TIPO.VENTA) return;
    let costoTotal = 0;
    const metodoPromedio = getEmpresaConfig()?.metodo_valuacion_inventario === 'promedio';
    for (const l of (lineas || [])) {
      const pid = Number(l.producto_id || 0);
      const qty = Number(l.cantidad || 0);
      if (pid > 0 && qty > 0) {
        // Valuación por lote: si la línea consumió un lote con costo
        // cargado, el CMV va a ese costo; si no, al costo del producto.
        // Con método promedio, el CMV va al costo promedio del producto.
        const prod = productoEvtRepo.findById(pid);
        if (metodoPromedio) {
          costoTotal += qty * (Number(prod?.costo_promedio || 0) > 0 ? Number(prod.costo_promedio) : Number(prod?.costo || 0));
        } else {
          const loteCosto = l.lote_id ? Number(loteEvtRepo.findById(Number(l.lote_id))?.costo_unitario || 0) : 0;
          costoTotal += qty * (loteCosto > 0 ? loteCosto : Number(prod?.costo || 0));
        }
      }
    }
    costoTotal = Number(costoTotal.toFixed(2));
    if (!(costoTotal > 0)) return;

    const cmvAsientoId = defaultAsientoService.generarAsientoCmvEntrega({
      operacionId: operacion.id,
      ventaId: operacion.referencia_id ? Number(operacion.referencia_id) : null,
      numero: operacion.numero || '',
      fecha: operacion.fecha,
      costoTotal,
    });
    if (cmvAsientoId) {
      operacionStockRepo.update(Number(operacion.id), { cmv_asiento_id: cmvAsientoId }, user);
      if (operacion.referencia_id) {
        const vta = ventaEvtRepo.findById(Number(operacion.referencia_id));
        if (vta && !vta.cmv_asiento_id) {
          ventaEvtRepo.update(vta.id, { cmv_asiento_id: cmvAsientoId }, user);
        }
      }
    }
  }, { id: 'entrega_venta.confirmada:cmv', priority: 10 });

  domainBus.on('entrega_venta.anulada', ({ operacion }) => {
    if (!operacion?.cmv_asiento_id) return;
    try {
      defaultAsientoService.revertirAsiento(operacion.cmv_asiento_id, { motivo: 'Anulación de entrega / venta' });
    } catch { /* si ya fue revertido, continuar */ }
  }, { id: 'entrega_venta.anulada:reversion_cmv', priority: 10 });

  // ── Valuación de stock (§29): recepción/devolución/ajuste contra Bienes ────
  // La entrega de venta la cubre el CMV de arriba; acá se postea el ingreso
  // (recepción de compra, ajuste positivo) y el egreso a proveedor/ajuste
  // negativo contra la cuenta de Compras, para que el mayor de Bienes de
  // Cambio reconcilie con el subdiario de movimientos. Al anular la
  // operación se revierte el asiento de valuación. Nunca tumba la
  // confirmación: si falla, el chequeo stock_vs_mayor lo expone.
  domainBus.on('operacion_stock.confirmada', ({ operacion, lineas }) => {
    try {
      const opId = Number(operacion?.id || 0);
      if (!opId) return;
      const opActual = operacionStockRepo.findById(opId);
      if (!opActual) return;
      const esDevolucionCompra = opActual.tipo === TIPOS_OPERACION_STOCK.ENTREGA
        && opActual.referencia_tipo === REFERENCIAS_TIPO.COMPRA;
      const esRecepcion = opActual.tipo === TIPOS_OPERACION_STOCK.RECEPCION;
      const esAjuste = opActual.tipo === TIPOS_OPERACION_STOCK.AJUSTE;
      if (!esRecepcion && !esDevolucionCompra && !esAjuste) return;

      const existente = defaultAsientoService.asientos.query()
        .select('id')
        .where('tipo_origen', 'valuacion_stock')
        .where('origen_id', opId)
        .where('estado', 'Confirmado')
        .get();

      if (opActual.estado === ESTADOS_OP_STOCK.ANULADO) {
        if (existente) {
          try { defaultAsientoService.revertirAsiento(existente.id, { motivo: 'Anulación de operación de stock' }); } catch { /* ya revertido */ }
        }
        return;
      }
      if (opActual.estado !== ESTADOS_OP_STOCK.CONFIRMADO || existente) return;

      const virtAjusteId = esAjuste
        ? (ubicacionEvtRepo.query().select('id').where('codigo', 'VIRT-AJUSTE').get()?.id ?? null)
        : null;
      let montoEntradas = 0;
      let montoSalidas = 0;
      for (const l of (lineas || [])) {
        const qty = Math.abs(Number(l.cantidad || 0));
        if (!(qty > 0)) continue;
        const monto = qty * defaultAsientoService.costoUnitarioValuacionLinea(l);
        if (esRecepcion) montoEntradas += monto;
        else if (esDevolucionCompra) montoSalidas += monto;
        else {
          const dir = String(l.direccion || '').trim().toLowerCase();
          const esEgreso = ['-', 'salida', 'egreso', '-1'].includes(dir)
            || (!dir && virtAjusteId !== null && Number(opActual.ubicacion_origen_id) !== Number(virtAjusteId));
          if (esEgreso) montoSalidas += monto;
          else montoEntradas += monto;
        }
      }
      defaultAsientoService.generarAsientoValuacionStock({
        operacion: opActual,
        montoEntradas: Number(montoEntradas.toFixed(2)),
        montoSalidas: Number(montoSalidas.toFixed(2)),
      });
    } catch { /* secundario: lo expone el chequeo stock_vs_mayor (§29) */ }
  }, { id: 'operacion_stock.confirmada:valuacion_stock', priority: 15 });

  // ── Nómina (App RRHH desacoplada vía ModuleRegistry) ────────────────────────
  registerCoreManifests(defaultModuleRegistry);
  if (defaultModuleRegistry.isEnabled('rrhh')) {
    registerRrhhListeners(domainBus);
  }

  // ── CRM: Aviso automático de reposición a lista de espera ───────────────────
  domainBus.on('operacion_stock.confirmada', ({ operacion, lineas, user }) => {
    if (![TIPOS_OPERACION_STOCK.RECEPCION, TIPOS_OPERACION_STOCK.PRODUCCION, TIPOS_OPERACION_STOCK.AJUSTE].includes(operacion?.tipo)) {
      return;
    }
    const productIds = [...new Set((lineas || []).filter(l => Number(l.cantidad || 0) > 0).map(l => Number(l.producto_id)).filter(Boolean))];
    if (productIds.length > 0) {
      defaultCrmPipelineService.notificarReposicionStock(productIds, user);
    }
  }, { id: 'operacion_stock.confirmada:crm_waitlist', priority: 30 });

  // ── WooCommerce: Sync de stock post-commit (no bloqueante) ──────────────────
  domainBus.on('operacion_stock.confirmada', ({ lineas }) => {
    const productIds = [...new Set((lineas || []).map(l => Number(l.producto_id)).filter(Boolean))];
    if (productIds.length === 0) return;
    const dbName = getCurrentDbName();
    const empresaId = getActiveEmpresaId() || 1;
    setImmediate(() => {
      runWithDatabase(dbName, () => runWithEmpresa(empresaId, () => syncStockProductosPostCommit(productIds))).catch(() => {});
      runWithDatabase(dbName, () => runWithEmpresa(empresaId, () => syncStockMeliPostCommit(productIds))).catch(() => {});
    });
  }, { id: 'operacion_stock.confirmada:woo_stock_sync', priority: 90, moduleId: 'woocommerce' });

  // ── Rutas de stock (§12 MVP): push al confirmar recepción/movimiento ──────
  domainBus.on('operacion_stock.confirmada', ({ operacion, lineas, user }) => {
    try { defaultStockRutasService.evaluarReglasPush(operacion, lineas, user); } catch { /* una regla nunca tumba la confirmación */ }
  }, { id: 'operacion_stock.confirmada:stock_rutas_push', priority: 60 });

  // ── Publicación unificada de catálogo (§29): cambio de precio → canales ───
  domainBus.on('producto.actualizado', ({ producto_id }) => {
    const dbName = getCurrentDbName();
    const empresaId = getActiveEmpresaId() || 1;
    setImmediate(() => {
      Promise.resolve()
        .then(() => runWithDatabase(dbName, () => runWithEmpresa(empresaId, () => {
          programarPublicacionCanales([producto_id]);
        })))
        .catch(() => { /* secundario: la publicación manual sigue disponible */ });
    });
  }, { id: 'producto.actualizado:publicar_canales', priority: 50 });

  // ── Proyectos: Integración Cross-App (CRM, Ventas, MRP) ───────────────────
  domainBus.on('crm.oportunidad_ganada', ({ oportunidad, user }) => {
    defaultProyectoIntegracionService.crearProyectoDesdeOportunidad(oportunidad, user);
  }, { id: 'crm.oportunidad_ganada:crear_proyecto', priority: 20 });

  domainBus.on('proyecto.facturar_horas', ({ proyecto, horas_total, tarifa_hora, user, result }) => {
    const ventaId = createVenta({
      contacto_id: proyecto.contacto_id,
      proyecto_id: proyecto.id || null,
      estado: ESTADOS_VENTA.BORRADOR,
      caracter: CARACTERES_DOCUMENTO.INTERNO,
      fecha: new Date().toISOString().slice(0, 10),
      observaciones: `Horas facturables · Proyecto ${proyecto.codigo}`,
      lineas: [{
        descripcion: `Servicios profesionales (${proyecto.nombre} · ${horas_total} h)`,
        cantidad: horas_total,
        precio_unitario: tarifa_hora,
        alicuota_iva: 21,
      }],
    }, user);
    if (result) result.venta_id = ventaId;
  }, { id: 'proyecto.facturar_horas:crear_venta', priority: 20 });

  domainBus.on('orden.etapa_terminada', ({ orden, etapa, user = null }) => {
    if (!orden?.id || !etapa?.id || !etapa.taller_id) return;
    defaultTareaService.createTarea({
      titulo: `Recepcionar etapa "${etapa.nombre}" · ${orden.codigo || orden.id}`,
      prioridad: 'Alta',
      referencia_tipo: REFERENCIAS_TIPO.ORDEN_PRODUCCION,
      referencia_id: Number(orden.id),
    }, user);
  }, { id: 'orden.etapa_terminada:crear_tarea_recepcion', priority: 30, moduleId: 'mrp' });

  domainBus.on('orden.etapa_completada', ({ orden, siguiente_etapa, user = null }) => {
    if (!orden?.id || !siguiente_etapa?.id) return;
    defaultTareaService.createTarea({
      titulo: `Iniciar etapa "${siguiente_etapa.nombre}" · ${orden.codigo || orden.id}`,
      prioridad: 'Media',
      referencia_tipo: REFERENCIAS_TIPO.ORDEN_PRODUCCION,
      referencia_id: Number(orden.id),
    }, user);
  }, { id: 'orden.etapa_completada:crear_tarea_siguiente', priority: 30, moduleId: 'mrp' });

  domainBus.on('orden.atrasada', ({ orden, proyecto_id = null, user = null }) => {
    if (!orden?.id) return;
    defaultTareaService.createTarea({
      titulo: `Seguimiento orden atrasada #${orden.codigo || orden.id}`,
      prioridad: 'Alta',
      proyecto_id,
      referencia_tipo: REFERENCIAS_TIPO.ORDEN_PRODUCCION,
      referencia_id: Number(orden.id),
    }, user);
  }, { id: 'orden.atrasada:crear_tarea', priority: 20, moduleId: 'mrp' });

  domainBus.on('contrato.facturar', ({ contrato, monto, descripcion, user, result }) => {
    const ventaId = createVenta({
      contacto_id: contrato.contacto_id,
      proyecto_id: contrato.proyecto_id || null,
      estado: ESTADOS_VENTA.BORRADOR,
      caracter: CARACTERES_DOCUMENTO.INTERNO,
      fecha: new Date().toISOString().slice(0, 10),
      observaciones: descripcion,
      lineas: [{
        descripcion,
        cantidad: 1,
        precio_unitario: Number(monto),
        alicuota_iva: 21,
      }],
    }, user);
    if (result) result.venta_id = ventaId;
  }, { id: 'contrato.facturar:crear_venta', priority: 20 });

  // ── Slack (§16 Fase 1): los listeners solo encolan; el worker despacha ──
  for (const evId of SLACK_EVENTS) {
    domainBus.on(evId, (payload) => {
      try {
        const safeData = payload && typeof payload === 'object'
          ? { ...payload, user: payload.user ? { id: payload.user.id, nombre: payload.user.nombre } : undefined }
          : {};
        defaultSlackNotificacionesService.encolarPorEvento(getActiveEmpresaId() || 1, evId, safeData);
      } catch {
        // Nunca romper la transacción emisora por el encolado de Slack.
      }
    }, { id: `slack:${evId}`, priority: 950 });
  }


  // ── Comunicaciones oficiales (§23): vencida crea tarea, acusada avisa al autor ──
  domainBus.on('eop.comunicacion_vencida', ({ comunicacionId, asunto, contacto_id }) => {
    if (!comunicacionId) return;
    defaultTareaService.createTarea({
      titulo: `Comunicación sin acuse: ${asunto || comunicacionId}`,
      descripcion: `La comunicación oficial #${comunicacionId} venció su plazo de acuse sin respuesta del destinatario (contacto #${contacto_id || '?'}).`,
      prioridad: 'Alta',
      referencia_tipo: 'comunicacion_oficial',
      referencia_id: Number(comunicacionId),
    }, null);
  }, { id: 'eop.comunicacion_vencida:crear_tarea', priority: 30, moduleId: 'eop' });

  domainBus.on('eop.comunicacion_acusada', ({ comunicacionId, asunto, autor_id, acuse_usuario_id }) => {
    if (!autor_id || !acuse_usuario_id || Number(autor_id) === Number(acuse_usuario_id)) return;
    defaultConversacionesService.enviarMensaje({ id: Number(acuse_usuario_id) }, {
      destinatario_usuario_id: Number(autor_id),
      asunto: `Acuse recibido: ${asunto || comunicacionId}`,
      cuerpo: 'El destinatario acusó recibo de la comunicación oficial.',
      entidad_tipo: 'comunicacion_oficial',
      entidad_id: Number(comunicacionId),
    });
  }, { id: 'eop.comunicacion_acusada:mensaje_interno', priority: 30, moduleId: 'eop' });

  // ── Conversaciones: el bot avisa cada cuota de suscripción generada ──
  domainBus.on('suscripcion.ciclo_generado', (payload) => {
    try {
      const empId = getActiveEmpresaId() || 1;
      defaultConversacionesService.notificarCicloSuscripcion(payload || {}, empId);
    } catch { /* el bot nunca tumba el ciclo ya generado */ }
  }, { id: 'suscripciones:bot_conversaciones', priority: 40 });

  // ── Integraciones: el bot avisa a todos en el canal Avisos ──
  domainBus.on('integracion.configurada', (payload) => {
    try {
      const empId = getActiveEmpresaId() || 1;
      const que = payload?.integracion || 'una integración';
      const quien = payload?.user?.nombre || '';
      defaultConversacionesService.avisarATodos(`Se configuró ${que}${quien ? ` (${quien})` : ''}.`, empId);
    } catch { /* el aviso nunca tumba el guardado */ }
  }, { id: 'integraciones:bot_avisos', priority: 35 });

  // ── Tareas: asignacion y cierre avisan al responsable y a los seguidores ──
  for (const tipoEventoTarea of ['tarea.asignada', 'tarea.completada']) {
    domainBus.on(tipoEventoTarea, (payload) => {
      try {
        const empId = getActiveEmpresaId() || 1;
        const quien = payload?.actorNombre || '';
        const que = tipoEventoTarea === 'tarea.completada' ? 'completó' : 'asignó';
        defaultConversacionesService.notificarTarea({
          empresaId: empId,
          tareaId: payload?.tareaId,
          tituloTarea: payload?.titulo || '',
          destinatarios: payload?.destinatarios || [],
          actorId: payload?.actorId,
          actorNombre: quien,
          texto: `${quien || 'Alguien'} ${que} la tarea «${payload?.titulo || 'sin título'}»`,
        });
      } catch { /* el aviso nunca tumba la operacion */ }
    }, { id: `tareas:${tipoEventoTarea}`, priority: 45 });
  }

  // ── Tópicos del sistema: el bot avisa a quienes se suscribieron (DM o canal) ──
  for (const ev of WEBHOOK_EVENTS) {
    if (ev.id === 'webhook.test') continue;
    domainBus.on(ev.id, (payload) => {
      try {
        const empId = getActiveEmpresaId() || 1;
        defaultConversacionesService.notificarTopico(ev.id, payload || {}, empId);
      } catch { /* la suscripcion nunca tumba la operacion emisora */ }
    }, { id: `topicos:${ev.id}`, priority: 60 });
  }

  // ── Webhooks salientes (outbox transaccional + envío asíncrono post-commit) ──
  for (const ev of WEBHOOK_EVENTS) {
    if (ev.id === 'webhook.test') continue;
    domainBus.on(ev.id, (payload) => {
      const empId = getActiveEmpresaId() || 1;
      const safeData = payload && typeof payload === 'object'
        ? { ...payload, user: payload.user ? { id: payload.user.id, nombre: payload.user.nombre } : undefined }
        : payload;
      dispatchWebhookEvent(ev.id, safeData, { empresaId: empId, sync: false }).catch(() => {});
    }, { id: `webhook:${ev.id}`, priority: 999 });
  }
}
