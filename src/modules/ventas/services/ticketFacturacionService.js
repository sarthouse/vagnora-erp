import { defaultVentaService } from './ventaService.js';
import * as afipService from '../../afip/services/afipService.js';
import { resolveLetraFiscal, mensajeVentanaFechaArca } from '../../afip/services/fiscalRules.js';
import { getEmpresaConfig } from '../../base/services/configService.js';
import { ESTADOS_VENTA, CARACTERES_DOCUMENTO, CLASES_DOCUMENTO } from '../../../core/stateMachine.js';
import { domainBus } from '../../../core/eventBus.js';
import { registerDomainSubscribers } from '../../domainEvents.js';

/**
 * Facturación diferida de ventas internas (tickets X de POS y ventas internas
 * confirmadas). La factura fiscal queda vinculada a la venta origen y es solo
 * documental: no vuelve a mover stock, asiento ni cobro (esos efectos ya los
 * generó la venta interna). Para tickets el precio se mantiene y se le asigna
 * la alícuota general; para ventas internas el precio (con IVA incluido en el
 * origen) se desglosa para conservar exactamente el total ya cobrado.
 */
export class TicketFacturacionService {
  constructor({
    ventaSvc = defaultVentaService,
    afipSvc = afipService,
    resolveLetra = resolveLetraFiscal,
    empresaConfig = getEmpresaConfig,
  } = {}) {
    this.ventaSvc = ventaSvc;
    this.afipSvc = afipSvc;
    this.resolveLetra = resolveLetra;
    this.empresaConfig = empresaConfig;
  }

  listPendientes() {
    return this.ventaSvc.ventaRepo.query()
      .where('pendiente_factura', 1)
      .all()
      .filter(v => !v.facturado_por_id && v.estado !== ESTADOS_VENTA.ANULADA);
  }

  marcarPendiente(ticketId, pendiente = true) {
    this.ventaSvc.ventaRepo.update(Number(ticketId), { pendiente_factura: pendiente ? 1 : 0 });
  }

  async facturarTicket(ticketId, user = null, opts = {}) {
    return this._facturarInterna(ticketId, user, { esTicket: true, desglosarIva: false, ...opts });
  }

  async facturarVentaInterna(ventaId, user = null, opts = {}) {
    return this._facturarInterna(ventaId, user, { esTicket: false, desglosarIva: true, ...opts });
  }

  async _facturarInterna(origenId, user = null, { esTicket = false, desglosarIva = false, modoFecha = null, modo_fecha = null, fecha = null } = {}) {
    const det = this.ventaSvc.getVentaById(Number(origenId));
    if (!det) throw new Error(esTicket ? 'Ticket no encontrado' : 'Venta no encontrada');
    const tk = det.venta;
    if (tk.caracter !== CARACTERES_DOCUMENTO.INTERNO) throw new Error('Solo se pueden facturar ventas internas (carácter interno).');
    if (![ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(tk.estado)) {
      throw new Error('La venta interna debe estar Confirmada o Entregada para facturarse.');
    }
    if (tk.facturado_por_id) throw new Error('Esta venta interna ya fue facturada.');
    if (!esTicket && tk.clase_documento && tk.clase_documento !== CLASES_DOCUMENTO.FACTURA) {
      throw new Error('Solo se pueden facturar ventas internas de factura (no notas de crédito/débito).');
    }

    // Fecha de emisión de la fiscal: hoy (default histórico), la original de
    // la venta interna o una elegida. Es la fecha que va como CbteFch a ARCA.
    const hoy = new Date().toISOString().slice(0, 10);
    const modo = String(modoFecha || modo_fecha || 'hoy');
    let fechaFiscal = hoy;
    if (modo === 'original') {
      fechaFiscal = String(tk.fecha || '').slice(0, 10) || hoy;
    } else if (modo === 'elegida') {
      const elegida = String(fecha || '').slice(0, 10);
      const [ay, am, ad] = elegida.split('-').map(Number);
      const real = ay && am >= 1 && am <= 12 && ad >= 1 && ad <= 31
        && new Date(Date.UTC(ay, am - 1, ad)).toISOString().slice(0, 10) === elegida;
      if (!real) throw new Error('La fecha elegida para facturar no es válida.');
      if (elegida > hoy) throw new Error('La fecha elegida para facturar no puede ser futura.');
      fechaFiscal = elegida;
    } else if (modo !== 'hoy') {
      throw new Error(`Modo de fecha de facturación no válido: ${modo}.`);
    }
    // La ventana ARCA bloquea antes de crear la fiscal (no al pedir el CAE):
    // concepto 1 hasta 5 días corridos, servicios hasta 10.
    const ventanaMsg = mensajeVentanaFechaArca({ fecha: fechaFiscal, concepto: tk.afip_concepto || 1 });
    if (ventanaMsg) throw new Error(ventanaMsg);

    this.afipSvc.assertAfipEntornoConfigurado();

    const emp = this.empresaConfig() || {};
    const cli = this.ventaSvc.contactoRepo.findById(tk.contacto_id) || {};
    const letra = this.resolveLetra(emp.condicion_iva, cli.condicion_iva || 'Consumidor Final') || 'B';
    const alic = Number(emp.alicuota_iva_ventas_defecto ?? emp.alicuota_iva_defecto ?? 21);

    const fiscalId = this.ventaSvc.createVenta({
      contacto_id: tk.contacto_id,
      caracter: CARACTERES_DOCUMENTO.FISCAL,
      clase_documento: CLASES_DOCUMENTO.FACTURA,
      tipo_comprobante: `FA-${letra}`,
      punto_venta: tk.punto_venta || undefined,
      fecha: fechaFiscal,
      estado: ESTADOS_VENTA.BORRADOR,
      ubicacion_id: tk.ubicacion_id || undefined,
      moneda: tk.moneda,
      tipo_cambio: tk.tipo_cambio,
      solo_documental: 1,
      ticket_origen_id: tk.id,
      observaciones: esTicket
        ? `Factura del ticket ${tk.numero || `#${tk.id}`}`
        : `Factura de la venta interna ${tk.numero || `#${tk.id}`}`,
      lineas: det.lineas.map((l) => {
        const alicLinea = Number(l.alicuota_iva || 0);
        const alicUso = alicLinea > 0 ? alicLinea : alic;
        const precioUnitario = desglosarIva && !(alicLinea > 0)
          ? Number((Number(l.precio_unitario || 0) / (1 + alicUso / 100)).toFixed(4))
          : l.precio_unitario;
        return {
          producto_id: l.producto_id,
          tipo_linea: l.tipo_linea || 'producto',
          descripcion: l.descripcion,
          cantidad: l.cantidad,
          udm: l.udm,
          precio_unitario: precioUnitario,
          descuento_pct: l.descuento_pct || 0,
          alicuota_iva: alicUso,
        };
      }),
    }, user);

    let cae;
    try {
      cae = await this.afipSvc.emitirFacturaAfip(fiscalId);
    } catch (err) {
      this.ventaSvc.deleteVenta(fiscalId);
      if (esTicket) this.marcarPendiente(tk.id, true);
      throw err;
    }

    this.ventaSvc.ventaRepo.update(fiscalId, { estado: ESTADOS_VENTA.CONFIRMADA });
    this.ventaSvc.ventaRepo.update(tk.id, { facturado_por_id: fiscalId, pendiente_factura: 0 });
    registerDomainSubscribers();
    domainBus.emit('venta.facturada', {
      venta: this.ventaSvc.ventaRepo.findById?.(fiscalId) || { id: fiscalId },
      venta_fiscal_id: fiscalId,
      venta_origen_id: tk.id,
      cae: cae?.cae || null,
      user,
    });
    let facturaMeli = { omitido: true };
    try {
      const { subirComprobanteFiscalMeliSiAuto } = await import('../../mercadolibre/services/meliService.js');
      facturaMeli = await subirComprobanteFiscalMeliSiAuto(fiscalId, user);
    } catch { /* la subida automática nunca traba la emisión ya autorizada */ }
    return { ...cae, venta_fiscal_id: fiscalId, ticket_id: tk.id, venta_origen_id: tk.id, factura_meli: facturaMeli };
  }
}

export const defaultTicketFacturacionService = new TicketFacturacionService();
export const listTicketsPendientesFactura = (...a) => defaultTicketFacturacionService.listPendientes(...a);
export const facturarTicket = (ticketId, user = null, opts = {}) => defaultTicketFacturacionService.facturarTicket(ticketId, user, opts);
export const facturarVentaInterna = (ventaId, user = null, opts = {}) => defaultTicketFacturacionService.facturarVentaInterna(ventaId, user, opts);
