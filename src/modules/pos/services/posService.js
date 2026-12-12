import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import {
  ESTADOS_CAJA_SESION,
  CAJA_SESION_SM,
  ESTADOS_VENTA,
  ESTADOS_COBRO,
  CARACTERES_DOCUMENTO,
  CLASES_DOCUMENTO,
  CONDICIONES_IVA,
} from '../../../core/stateMachine.js';
import { defaultVentaService } from '../../ventas/services/ventaService.js';
import { defaultCobrosService } from '../../tesoreria/services/cobrosService.js';
import { defaultProductoService } from '../../inventario/services/productoService.js';
import { resolverPrecioLista } from '../../comercial/services/condicionesComercialesService.js';
import { facturarTicket } from '../../ventas/services/ticketFacturacionService.js';
import { calcularStockDisponibleProducto } from '../../inventario/services/productoService.js';

function nowIso() {
  return new Date().toISOString();
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export class PosService {
  constructor({
    cajaSesionRepo = new BaseRepository({ model: MODELS.caja_sesiones }),
    cajaMovRepo = new BaseRepository({ model: MODELS.caja_movimientos }),
    contactoRepo = new BaseRepository({ model: MODELS.contactos }),
    cuentaRepo = new BaseRepository({ model: MODELS.cuentas }),
    metodoPagoRepo = new BaseRepository({ model: MODELS.metodos_pago }),
    listaPrecioRepo = new BaseRepository({ model: MODELS.listas_precios }),
    ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones }),
    puntoVentaRepo = new BaseRepository({ model: MODELS.puntos_venta }),
    ventaSvc = defaultVentaService,
    cobrosSvc = defaultCobrosService,
    productoSvc = defaultProductoService,
    resolverPrecioListaFn = resolverPrecioLista,
    facturarTicketFn = facturarTicket,
  } = {}) {
    this.cajaSesionRepo = cajaSesionRepo;
    this.cajaMovRepo = cajaMovRepo;
    this.contactoRepo = contactoRepo;
    this.cuentaRepo = cuentaRepo;
    this.metodoPagoRepo = metodoPagoRepo;
    this.listaPrecioRepo = listaPrecioRepo;
    this.ubicacionRepo = ubicacionRepo;
    this.puntoVentaRepo = puntoVentaRepo;
    this.ventaSvc = ventaSvc;
    this.cobrosSvc = cobrosSvc;
    this.productoSvc = productoSvc;
    this.resolverPrecioListaFn = resolverPrecioListaFn;
    this.facturarTicketFn = facturarTicketFn;
  }

  resolveConsumidorFinal() {
    const all = this.contactoRepo.query().where('es_cliente', 1).orderBy('id', 'ASC').all();
    const cf = all.find(c => /consumidor\s+final/i.test(c.nombre || ''))
      || all.find(c => /consumidor[_\s]final/i.test(c.condicion_iva || ''))
      || all[0];
    if (cf) return cf;

    const id = this.contactoRepo.create({
      nombre: 'Consumidor Final',
      tipo: 'persona',
      condicion_iva: 'Consumidor Final',
      es_cliente: 1,
      es_proveedor: 0,
    });
    return this.contactoRepo.findById(id);
  }

  getSesionAbierta(usuarioId = null) {
    const qb = this.cajaSesionRepo.query().where('estado', ESTADOS_CAJA_SESION.ABIERTA);
    if (usuarioId) {
      const byUser = qb.where('usuario_id', Number(usuarioId)).orderBy('id', 'DESC').get();
      if (byUser) return byUser;
    }
    return this.cajaSesionRepo.query()
      .where('estado', ESTADOS_CAJA_SESION.ABIERTA)
      .orderBy('id', 'DESC')
      .get();
  }

  listSesiones({ limit = 30 } = {}) {
    const cuentasById = new Map(this.cuentaRepo.query().all().map(c => [Number(c.id), c]));
    return this.cajaSesionRepo.query()
      .orderBy('id', 'DESC')
      .limit(Math.max(1, Number(limit) || 30))
      .all()
      .map(s => ({
        ...s,
        cuenta_nombre: cuentasById.get(Number(s.cuenta_id))?.nombre || '',
      }));
  }

  getResumenSesion(sesionId) {
    const sesion = this.cajaSesionRepo.findById(Number(sesionId));
    if (!sesion) {
      const err = new Error('Sesión de caja no encontrada');
      err.status = 404;
      throw err;
    }
    const cuenta = this.cuentaRepo.findById(Number(sesion.cuenta_id));
    const movimientos = this.cajaMovRepo.query()
      .where('caja_sesion_id', sesion.id)
      .orderBy('id', 'DESC')
      .all();

    return {
      sesion: {
        ...sesion,
        cuenta_nombre: cuenta?.nombre || '',
      },
      movimientos,
    };
  }

  getContextoPos(user = null) {
    const sesion = this.getSesionAbierta(user?.id || null);
    const cuentas = this.cuentaRepo.query().where('activa', 1).orderBy('nombre', 'ASC').all();
    const metodosPago = this.metodoPagoRepo.query().where('activo', 1).orderBy('nombre', 'ASC').all();
    const listasPrecios = this.listaPrecioRepo.query().where('activo', 1).orderBy('nombre', 'ASC').all();
    const ubicaciones = this.ubicacionRepo.query().whereIn('tipo', ['interna', 'dedicada']).orderBy('nombre', 'ASC').all();
    const puntosVenta = this.puntoVentaRepo.query().where('activo', 1).orderBy('numero', 'ASC').all();
    const consumidorFinal = this.resolveConsumidorFinal();

    return {
      sesion,
      cuentas,
      metodos_pago: metodosPago,
      listas_precios: listasPrecios,
      ubicaciones,
      puntos_venta: puntosVenta,
      consumidor_final: consumidorFinal,
    };
  }

  abrirSesion(b = {}, user = null) {
    const cuentaId = Number(b.cuenta_id || 0);
    if (!cuentaId) throw new Error('Debe seleccionar una caja o cuenta para abrir la sesión POS.');
    const cuenta = this.cuentaRepo.findById(cuentaId);
    if (!cuenta) throw new Error('La cuenta seleccionada no existe.');

    const abiertaMismaCuenta = this.cajaSesionRepo.query()
      .where('estado', ESTADOS_CAJA_SESION.ABIERTA)
      .where('cuenta_id', cuentaId)
      .get();
    if (abiertaMismaCuenta) {
      throw new Error(`La cuenta "${cuenta.nombre}" ya tiene una sesión POS abierta (#${abiertaMismaCuenta.id}).`);
    }

    const saldoInicial = round2(b.saldo_inicial || 0);
    if (saldoInicial < 0) throw new Error('El saldo inicial no puede ser negativo.');

    const id = this.cajaSesionRepo.create({
      usuario_id: user?.id ? Number(user.id) : null,
      cuenta_id: cuentaId,
      punto_venta: String(b.punto_venta || '').trim(),
      ubicacion_id: b.ubicacion_id ? Number(b.ubicacion_id) : null,
      lista_precio_id: b.lista_precio_id ? Number(b.lista_precio_id) : null,
      estado: ESTADOS_CAJA_SESION.ABIERTA,
      fecha_apertura: nowIso(),
      saldo_inicial: saldoInicial,
      total_ventas: 0,
      total_cobrado_efectivo: 0,
      total_cobrado_otros: 0,
      total_ingresos_manuales: 0,
      total_egresos_manuales: 0,
      saldo_esperado_efectivo: saldoInicial,
      observaciones: String(b.observaciones || '').trim(),
    }, user);

    return this.getResumenSesion(id).sesion;
  }

  registrarMovimientoCaja(sesionId, b = {}, user = null) {
    const tipo = String(b.tipo || '').trim();
    if (!['ingreso', 'retiro'].includes(tipo)) {
      throw new Error('Tipo de movimiento inválido (use ingreso o retiro).');
    }
    const monto = round2(b.monto);
    if (monto <= 0) throw new Error('El monto debe ser mayor a 0.');

    return this.cajaSesionRepo.transaction(() => {
      const sesion = this.cajaSesionRepo.findById(Number(sesionId));
      if (!sesion) throw new Error('Sesión de caja no encontrada.');
      if (sesion.estado !== ESTADOS_CAJA_SESION.ABIERTA) {
        throw new Error('No se pueden registrar movimientos en una sesión cerrada.');
      }

      const ing = round2(sesion.total_ingresos_manuales) + (tipo === 'ingreso' ? monto : 0);
      const egr = round2(sesion.total_egresos_manuales) + (tipo === 'retiro' ? monto : 0);
      const esperado = round2(
        round2(sesion.saldo_inicial) + round2(sesion.total_cobrado_efectivo) + ing - egr,
      );

      this.cajaMovRepo.create({
        caja_sesion_id: sesion.id,
        tipo,
        monto,
        metodo: 'Efectivo',
        concepto: String(b.concepto || (tipo === 'ingreso' ? 'Ingreso manual de caja' : 'Retiro de caja')).trim(),
        usuario_id: user?.id ? Number(user.id) : null,
        fecha: nowIso(),
      }, user);

      this.cajaSesionRepo.update(sesion.id, {
        total_ingresos_manuales: ing,
        total_egresos_manuales: egr,
        saldo_esperado_efectivo: esperado,
      }, user);

      return this.getResumenSesion(sesion.id);
    });
  }

  cerrarSesion(sesionId, b = {}, user = null) {
    return this.cajaSesionRepo.transaction(() => {
      const sesion = this.cajaSesionRepo.findById(Number(sesionId));
      if (!sesion) throw new Error('Sesión de caja no encontrada.');
      CAJA_SESION_SM.assertTransition(sesion.estado, ESTADOS_CAJA_SESION.CERRADA);

      const esperado = round2(
        round2(sesion.saldo_inicial)
        + round2(sesion.total_cobrado_efectivo)
        + round2(sesion.total_ingresos_manuales)
        - round2(sesion.total_egresos_manuales),
      );
      const contado = b.saldo_contado_efectivo !== undefined && b.saldo_contado_efectivo !== null
        ? round2(b.saldo_contado_efectivo)
        : esperado;
      const diferencia = round2(contado - esperado);

      this.cajaSesionRepo.update(sesion.id, {
        estado: ESTADOS_CAJA_SESION.CERRADA,
        fecha_cierre: nowIso(),
        saldo_esperado_efectivo: esperado,
        saldo_contado_efectivo: contado,
        diferencia_arqueo: diferencia,
        observaciones: b.observaciones !== undefined ? String(b.observaciones || '').trim() : (sesion.observaciones || ''),
      }, user);

      return this.getResumenSesion(sesion.id);
    });
  }

  buscarProductosPos({ q = '', lista_precio_id = null, ubicacion_id = null, limit = 30 } = {}) {
    const query = String(q || '').trim().toLowerCase();
    const all = this.productoSvc.listProductos({ se_vende: 1 })
      .filter(p => Number(p.activo ?? 1) === 1);

    const exactMatches = query
      ? all.filter(p =>
        String(p.codigo_barras || '').trim().toLowerCase() === query
        || String(p.sku || '').trim().toLowerCase() === query)
      : [];

    const filtered = exactMatches.length > 0
      ? exactMatches
      : (query
        ? all.filter(p =>
          String(p.nombre || '').toLowerCase().includes(query)
          || String(p.sku || '').toLowerCase().includes(query)
          || String(p.codigo_barras || '').toLowerCase().includes(query)
          || String(p.plantilla_nombre || '').toLowerCase().includes(query))
        : all);

    const listaId = lista_precio_id ? Number(lista_precio_id) : null;
    const ubiId = ubicacion_id ? Number(ubicacion_id) : null;

    return filtered.slice(0, Math.max(1, Number(limit) || 30)).map(p => {
      const precioLista = listaId ? this.resolverPrecioListaFn(listaId, p.id, p.precio) : null;
      const precioUnitario = precioLista?.precio ?? Number(p.precio || 0);
      const stockDisp = ubiId
        ? calcularStockDisponibleProducto(p.id, ubiId)
        : Number(p.stock_disponible ?? p.stock ?? 0);

      return {
        id: p.id,
        plantilla_id: p.plantilla_id,
        nombre: p.nombre,
        sku: p.sku || '',
        codigo_barras: p.codigo_barras || '',
        udm: p.udm || 'unidades',
        alicuota_iva: Number(p.alicuota_iva ?? 21),
        precio_unitario: round2(precioUnitario),
        stock_disponible: Number(stockDisp || 0),
        exact_match: exactMatches.length > 0,
      };
    });
  }

  async procesarVentaPos(b = {}, user = null) {
    const rawLineas = Array.isArray(b.lineas) ? b.lineas : [];
    if (rawLineas.length === 0) throw new Error('Agregá al menos un producto al carrito.');

    const fecha = b.fecha || new Date().toISOString().slice(0, 10);
    const entregarInmediato = b.entregar_inmediato !== false;
    const txResult = this.cajaSesionRepo.transaction(() => {
      const sesion = b.caja_sesion_id
        ? this.cajaSesionRepo.findById(Number(b.caja_sesion_id))
        : this.getSesionAbierta(user?.id || null);

      if (!sesion) throw new Error('Abrí una sesión de caja antes de cobrar en el POS.');
      if (sesion.estado !== ESTADOS_CAJA_SESION.ABIERTA) {
        throw new Error('La sesión de caja seleccionada está cerrada.');
      }

      const contactoId = b.contacto_id ? Number(b.contacto_id) : this.resolveConsumidorFinal().id;
      const ubicacionId = b.ubicacion_id
        ? Number(b.ubicacion_id)
        : (sesion.ubicacion_id ? Number(sesion.ubicacion_id) : null);

      const prodUdmById = new Map(this.productoSvc.listProductos().map(p => [Number(p.id), p.udm || 'unidades']));
      const lineas = rawLineas.map(l => ({
        producto_id: Number(l.producto_id),
        descripcion: l.descripcion || '',
        cantidad: Number(l.cantidad || 1),
        udm: l.udm || prodUdmById.get(Number(l.producto_id)) || 'unidades',
        precio_unitario: round2(l.precio_unitario),
        descuento_pct: Number(l.descuento_pct || 0),
        alicuota_iva: l.alicuota_iva !== undefined ? Number(l.alicuota_iva) : 21,
      }));

      const caracterSolicitado = b.caracter === CARACTERES_DOCUMENTO.INTERNO ? CARACTERES_DOCUMENTO.INTERNO : CARACTERES_DOCUMENTO.FISCAL;
      // Venta fiscal en POS: se opera siempre con ticket interno X y la factura se emite después (pendiente_factura).
      const requiereFactura = caracterSolicitado === CARACTERES_DOCUMENTO.FISCAL;
      const caracter = CARACTERES_DOCUMENTO.INTERNO;
      const tipoComprobante = requiereFactura ? 'FX' : (b.tipo_comprobante || 'FX');

      const ventaId = this.ventaSvc.createVenta({
        external_source: 'pos',
        contacto_id: contactoId,
        fecha,
        caracter,
        clase_documento: CLASES_DOCUMENTO.FACTURA,
        tipo_comprobante: tipoComprobante,
        pendiente_factura: requiereFactura ? 1 : 0,
        punto_venta: b.punto_venta || sesion.punto_venta || undefined,
        ubicacion_id: ubicacionId || undefined,
        lista_precio_id: b.lista_precio_id || sesion.lista_precio_id || undefined,
        estado: entregarInmediato ? ESTADOS_VENTA.ENTREGADA : ESTADOS_VENTA.CONFIRMADA,
        observaciones: String(b.observaciones || `POS Sesión #${sesion.id}`).trim(),
        lineas,
      }, user);

      const det = this.ventaSvc.getVentaById(ventaId);
      const venta = det?.venta || det;
      const totalVenta = round2(venta.total);

      const rawPagos = Array.isArray(b.pagos) && b.pagos.length > 0
        ? b.pagos
        : [{
          cuenta_id: b.cuenta_id ? Number(b.cuenta_id) : Number(sesion.cuenta_id),
          metodo: b.metodo || 'Efectivo',
          monto: totalVenta,
        }];

      const pagosLineas = rawPagos.map(p => ({
        cuenta_id: p.cuenta_id ? Number(p.cuenta_id) : Number(sesion.cuenta_id),
        metodo: String(p.metodo || 'Efectivo').trim() || 'Efectivo',
        monto: round2(p.monto),
        referencia: String(p.referencia || '').trim(),
      })).filter(p => p.monto > 0);

      const totalPagado = round2(pagosLineas.reduce((s, p) => s + p.monto, 0));
      if (Math.abs(totalPagado - totalVenta) > 0.05) {
        throw new Error(`El total cobrado (${totalPagado}) debe coincidir con el total de la venta (${totalVenta}).`);
      }

      const cobroId = this.cobrosSvc.createCobro({
        contacto_id: contactoId,
        venta_id: ventaId,
        fecha,
        concepto: `Cobro POS ${venta.numero || `#${ventaId}`}`,
        estado: ESTADOS_COBRO.CONFIRMADO,
        lineas: pagosLineas,
      }, user);

      const cobroEfectivo = round2(
        pagosLineas
          .filter(p => p.metodo.toLowerCase() === 'efectivo')
          .reduce((s, p) => s + p.monto, 0),
      );
      const cobroOtros = round2(totalPagado - cobroEfectivo);

      this.cajaMovRepo.create({
        caja_sesion_id: sesion.id,
        tipo: 'venta',
        monto: totalVenta,
        metodo: pagosLineas.length > 1 ? 'Mixto' : pagosLineas[0].metodo,
        venta_id: ventaId,
        cobro_id: cobroId,
        concepto: `Venta POS ${venta.numero || `#${ventaId}`}`,
        usuario_id: user?.id ? Number(user.id) : null,
        fecha: nowIso(),
      }, user);

      const nextEfectivo = round2(round2(sesion.total_cobrado_efectivo) + cobroEfectivo);
      const nextOtros = round2(round2(sesion.total_cobrado_otros) + cobroOtros);
      const nextVentas = round2(round2(sesion.total_ventas) + totalVenta);
      const nextEsperado = round2(
        round2(sesion.saldo_inicial)
        + nextEfectivo
        + round2(sesion.total_ingresos_manuales)
        - round2(sesion.total_egresos_manuales),
      );

      this.cajaSesionRepo.update(sesion.id, {
        total_ventas: nextVentas,
        total_cobrado_efectivo: nextEfectivo,
        total_cobrado_otros: nextOtros,
        saldo_esperado_efectivo: nextEsperado,
      }, user);

      return {
        venta_id: ventaId,
        cobro_id: cobroId,
        venta,
        sesion: this.getResumenSesion(sesion.id).sesion,
      };
    });

    let afip = null;
    let afip_error = null;
    let factura = null;
    if (txResult.venta?.pendiente_factura && b.emitir_afip === true) {
      try {
        const r = await this.facturarTicketFn(txResult.venta_id, user);
        afip = r;
        factura = this.ventaSvc.getVentaById(r.venta_fiscal_id)?.venta || null;
      } catch (err) {
        afip_error = `${err.message}. Se vendió con ticket X; la factura queda pendiente de emisión.`;
      }
    }

    return {
      ...txResult,
      afip,
      afip_error,
      factura,
    };
  }
}

export const defaultPosService = new PosService();

export const getContextoPos = (...args) => defaultPosService.getContextoPos(...args);
export const getSesionAbierta = (...args) => defaultPosService.getSesionAbierta(...args);
export const listSesionesPos = (...args) => defaultPosService.listSesiones(...args);
export const getResumenSesionPos = (...args) => defaultPosService.getResumenSesion(...args);
export const abrirSesionPos = (...args) => defaultPosService.abrirSesion(...args);
export const registrarMovimientoCajaPos = (...args) => defaultPosService.registrarMovimientoCaja(...args);
export const cerrarSesionPos = (...args) => defaultPosService.cerrarSesion(...args);
export const buscarProductosPos = (...args) => defaultPosService.buscarProductosPos(...args);
export const procesarVentaPos = (...args) => defaultPosService.procesarVentaPos(...args);
