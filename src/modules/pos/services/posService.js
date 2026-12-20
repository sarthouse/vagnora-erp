import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import {
  ESTADOS_CAJA_SESION,
  CAJA_SESION_SM,
  ESTADOS_VENTA,
  ESTADOS_COBRO,
  CARACTERES_DOCUMENTO,
  CLASES_DOCUMENTO,
  CONDICIONES_IVA, TIPOS_PRODUCTO
} from '../../../core/stateMachine.js';
import { defaultVentaService } from '../../ventas/services/ventaService.js';
import { defaultCobrosService } from '../../tesoreria/services/cobrosService.js';
import { validateCuentaMetodoLineas } from '../../tesoreria/services/cuentasService.js';
import { defaultProductoService } from '../../inventario/services/productoService.js';
import { resolverPrecioLista } from '../../comercial/services/condicionesComercialesService.js';
import { facturarTicket, listTicketsPendientesFactura } from '../../ventas/services/ticketFacturacionService.js';
import { calcularStockDisponibleProducto } from '../../inventario/services/productoService.js';
import { getEmpresaConfig, convertUnitFromDb } from '../../base/services/configService.js';
import { ROLES_IMPRESORA, LENGUAJES_IMPRESION, DRIVERS_IMPRESORA } from '../../../../public/lib/ssotConstants.js';
import { calcularTotalesPos, parsearRecargosPos } from '../../../../public/lib/posTotales.js';
import { puedeVenderSinStock } from '../../inventario/services/sinStockPolicy.js';
import { domainBus } from '../../../core/eventBus.js';
import { registerDomainSubscribers } from '../../domainEvents.js';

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
    stockQuantRepo = new BaseRepository({ model: MODELS.stock_quants }),
    serialRepo = new BaseRepository({ model: MODELS.stock_seriales }),
    ventaRepo = new BaseRepository({ model: MODELS.ventas }),
    cobroRepo = new BaseRepository({ model: MODELS.cobros }),
    cobroLineaRepo = new BaseRepository({ model: MODELS.cobro_lineas }),
    impresoraRepo = new BaseRepository({ model: MODELS.impresoras_config }),
    grupoRepo = new BaseRepository({ model: MODELS.grupos }),
    plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas }),
    ventaSvc = defaultVentaService,
    cobrosSvc = defaultCobrosService,
    productoSvc = defaultProductoService,
    resolverPrecioListaFn = resolverPrecioLista,
    facturarTicketFn = facturarTicket,
    pendientesFacturaFn = listTicketsPendientesFactura,
    empresaConfigFn = getEmpresaConfig,
    spoolSvc = null,
  } = {}) {
    this.cajaSesionRepo = cajaSesionRepo;
    this.cajaMovRepo = cajaMovRepo;
    this.contactoRepo = contactoRepo;
    this.cuentaRepo = cuentaRepo;
    this.metodoPagoRepo = metodoPagoRepo;
    this.listaPrecioRepo = listaPrecioRepo;
    this.ubicacionRepo = ubicacionRepo;
    this.puntoVentaRepo = puntoVentaRepo;
    this.stockQuantRepo = stockQuantRepo;
    this.serialRepo = serialRepo;
    this.ventaRepo = ventaRepo;
    this.cobroRepo = cobroRepo;
    this.cobroLineaRepo = cobroLineaRepo;
    this.impresoraRepo = impresoraRepo;
    this.grupoRepo = grupoRepo;
    this.plantillaRepo = plantillaRepo;
    this.empresaConfigFn = empresaConfigFn;
    this.spoolSvc = spoolSvc;
    this.ventaSvc = ventaSvc;
    this.cobrosSvc = cobrosSvc;
    this.productoSvc = productoSvc;
    this.resolverPrecioListaFn = resolverPrecioListaFn;
    this.facturarTicketFn = facturarTicketFn;
    this.pendientesFacturaFn = pendientesFacturaFn;
  }

  resolveConsumidorFinal() {
    const all = this.contactoRepo.query().where('es_cliente', 1).orderBy('id', 'ASC').all();
    const cf = all.find(c => /consumidor\s+final/i.test(c.nombre || ''))
      || all.find(c => /consumidor[_\s]final/i.test(c.condicion_iva || ''));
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

  async _spool() {
    if (this.spoolSvc) return this.spoolSvc;
    const mod = await import('../../etiquetas/services/printSpoolService.js');
    this.spoolSvc = mod.defaultPrintSpoolService;
    return this.spoolSvc;
  }

  _topeDescuentoPos(user = null) {
    if (!user) return null;
    const permisos = Array.isArray(user.permisos) ? user.permisos : [];
    if (user.es_admin || permisos.includes('*')) return null;
    try {
      if (user.grupo_id) {
        const grupo = this.grupoRepo.findById(Number(user.grupo_id));
        const delGrupo = grupo?.descuento_max_pos_pct;
        if (delGrupo !== null && delGrupo !== undefined && Number(delGrupo) >= 0) {
          return Math.min(100, Number(delGrupo));
        }
      }
    } catch { /* sin grupo legible se cae al default de empresa */ }
    try {
      const emp = this.empresaConfigFn?.() || {};
      const def = Number(emp.pos_descuento_max_pct);
      return Number.isFinite(def) && def >= 0 ? Math.min(100, def) : null;
    } catch { return null; }
  }

  _validarTopeDescuentoPos(lineas, user = null) {
    const tope = this._topeDescuentoPos(user);
    if (tope === null) return;
    let bruto = 0;
    let conDto = 0;
    let maxItem = 0;
    for (const l of lineas || []) {
      const dto = Math.max(0, Math.min(100, Number(l.descuento_pct || 0)));
      maxItem = Math.max(maxItem, dto);
      const subtotal = Number(l.cantidad || 0) * Number(l.precio_unitario || 0);
      bruto += subtotal;
      conDto += subtotal * (1 - dto / 100);
    }
    const efectivo = bruto > 0 ? ((bruto - conDto) / bruto) * 100 : 0;
    if (maxItem > tope + 0.001 || efectivo > tope + 0.001) {
      const err = new Error(`El descuento (máximo ${Number(Math.max(maxItem, efectivo).toFixed(2))}%) supera el máximo permitido para tu rol (${tope}%).`);
      err.status = 403;
      throw err;
    }
  }

  _bloquearSinStock() {
    try {
      const emp = this.empresaConfigFn?.() || {};
      const valor = emp.pos_bloquear_sin_stock;
      return !(valor === 0 || valor === false || valor === '0');
    } catch { return true; }
  }

  _sesionDeVenta(ventaId) {
    const mov = this.cajaMovRepo.query()
      .where('venta_id', Number(ventaId))
      .where('tipo', 'venta')
      .orderBy('id', 'ASC')
      .get();
    if (!mov) return { mov: null, sesion: null };
    return { mov, sesion: this.cajaSesionRepo.findById(Number(mov.caja_sesion_id)) || null };
  }

  _recalcularEsperado(sesion) {
    return round2(
      round2(sesion.saldo_inicial)
      + round2(sesion.total_cobrado_efectivo)
      + round2(sesion.total_ingresos_manuales)
      - round2(sesion.total_egresos_manuales),
    );
  }

  listImpresorasTicket() {
    return this.impresoraRepo.query()
      .where('rol', ROLES_IMPRESORA.TICKET)
      .where('activa', 1)
      .orderBy('es_default', 'DESC')
      .orderBy('id', 'ASC')
      .all();
  }

  /**
   * Sesión propia estricta por defecto: nunca hereda la caja de otro usuario.
   * Con { incluirDeOtros: true } (supervisor/admin) devuelve además cualquier
   * sesión abierta; el contexto lo completa con listSesionesAbiertas().
   */
  getSesionAbierta(usuarioId = null, { incluirDeOtros = false } = {}) {
    if (usuarioId) {
      const byUser = this.cajaSesionRepo.query()
        .where('estado', ESTADOS_CAJA_SESION.ABIERTA)
        .where('usuario_id', Number(usuarioId))
        .orderBy('id', 'DESC')
        .get();
      if (byUser) return byUser;
    }
    if (!incluirDeOtros) return null;
    return this.cajaSesionRepo.query()
      .where('estado', ESTADOS_CAJA_SESION.ABIERTA)
      .orderBy('id', 'DESC')
      .get();
  }

  listSesionesAbiertas() {
    const cuentasById = new Map(this.cuentaRepo.query().all().map(c => [Number(c.id), c]));
    return this.cajaSesionRepo.query()
      .where('estado', ESTADOS_CAJA_SESION.ABIERTA)
      .orderBy('id', 'DESC')
      .all()
      .map(s => ({
        ...s,
        cuenta_nombre: cuentasById.get(Number(s.cuenta_id))?.nombre || '',
      }));
  }

  /** Tickets POS pendientes de facturar (empresa actual, alcance del repo). */
  listPendientesFactura() {
    const rows = typeof this.pendientesFacturaFn === 'function' ? (this.pendientesFacturaFn() || []) : [];
    return rows
      .filter(v => Number(v.pendiente_factura) === 1 && !v.facturado_por_id && v.estado !== ESTADOS_VENTA.ANULADA)
      .filter(v => v.caja_sesion_id || String(v.canal || v.origen || '').toUpperCase() === 'POS')
      .map(v => ({
        id: v.id, numero: v.numero, fecha: v.fecha, total: v.total,
        caja_sesion_id: v.caja_sesion_id || null, contacto_id: v.contacto_id || null,
      }))
      .sort((a, b) => Number(a.id) - Number(b.id));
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
      sesiones_abiertas: this.listSesionesAbiertas(),
      cuentas,
      metodos_pago: metodosPago,
      listas_precios: listasPrecios,
      ubicaciones,
      puntos_venta: puntosVenta,
      consumidor_final: consumidorFinal,
      impresoras_ticket: this.listImpresorasTicket(),
      pos_config: {
        bloquear_sin_stock: this._bloquearSinStock(),
        medio_pago_defecto: (() => {
          try {
            const def = String(this.empresaConfigFn?.()?.pos_medio_pago_defecto || '').trim();
            return def && metodosPago.some(m => m.nombre === def) ? def : 'Efectivo';
          } catch { return 'Efectivo'; }
        })(),
        descuento_max_pos_pct: this._topeDescuentoPos(user),
        recargos_pago: (() => { try { return parsearRecargosPos(this.empresaConfigFn?.()?.pos_recargos_json); } catch { return {}; } })(),
        redondeo_vuelto: (() => { try { return Math.max(0, Number(this.empresaConfigFn?.()?.pos_redondeo_vuelto) || 0); } catch { return 0; } })(),
        tope_consumidor_final: (() => {
          try { return Math.max(0, Number(this.empresaConfigFn?.()?.pos_tope_consumidor_final) || 0); }
          catch { return 0; }
        })(),
      },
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
      const arqueoCrudo = Array.isArray(b.arqueo) ? b.arqueo : (Array.isArray(b.denominaciones) ? b.denominaciones : null);
      let arqueo = null;
      let contadoDesdeArqueo = null;
      if (arqueoCrudo) {
        arqueo = arqueoCrudo
          .map(d => ({
            denominacion: round2(d.denominacion ?? d.valor ?? d.monto_unitario),
            cantidad: Math.max(0, Math.floor(Number(d.cantidad || 0))),
          }))
          .filter(d => d.denominacion > 0 && d.cantidad > 0)
          .map(d => ({ ...d, subtotal: round2(d.denominacion * d.cantidad) }));
        contadoDesdeArqueo = round2(arqueo.reduce((s, d) => s + d.subtotal, 0));
      }
      const contado = contadoDesdeArqueo !== null
        ? contadoDesdeArqueo
        : (b.saldo_contado_efectivo !== undefined && b.saldo_contado_efectivo !== null
          ? round2(b.saldo_contado_efectivo)
          : esperado);
      const diferencia = round2(contado - esperado);

      this.cajaSesionRepo.update(sesion.id, {
        estado: ESTADOS_CAJA_SESION.CERRADA,
        fecha_cierre: nowIso(),
        saldo_esperado_efectivo: esperado,
        saldo_contado_efectivo: contado,
        diferencia_arqueo: diferencia,
        arqueo_json: arqueo ? JSON.stringify(arqueo) : (sesion.arqueo_json || ''),
        observaciones: b.observaciones !== undefined ? String(b.observaciones || '').trim() : (sesion.observaciones || ''),
      }, user);

      registerDomainSubscribers();
      domainBus.emit('caja.cerrada', {
        sesion: { ...sesion, saldo_esperado_efectivo: esperado, saldo_contado_efectivo: contado, diferencia_arqueo: diferencia },
        user,
      });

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

      const requiereLote = Number(p.requiere_lote || 0) === 1;
      const requiereSerial = Number(p.requiere_serial || 0) === 1;
      let lotes = [];
      if (ubiId && (requiereLote || requiereSerial)) {
        lotes = this.stockQuantRepo.query('sq')
          .select('sq.lote_id', 'sq.lote', 'sq.cantidad', 'l.fecha_vencimiento')
          .leftJoin('lotes', 'l', 'l.id', 'sq.lote_id')
          .where('sq.producto_id', Number(p.id))
          .where('sq.ubicacion_id', ubiId)
          .where('sq.cantidad', '>', 0)
          .orderBy('l.fecha_alta', 'ASC')
          .orderBy('l.id', 'ASC')
          .all()
          .map(q => ({
            lote_id: q.lote_id || null,
            lote: q.lote || '',
            cantidad: Number(q.cantidad || 0),
            fecha_vencimiento: q.fecha_vencimiento || '',
          }));
      }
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
        requiere_lote: requiereLote ? 1 : 0,
        requiere_serial: requiereSerial ? 1 : 0,
        imagen_url: p.imagen_url || '',
        imagen_data: p.imagen_data || '',
        lotes,
        exact_match: exactMatches.length > 0,
      };
    });
  }

  buscarSerialPos(codigo) {
    const cod = String(codigo || '').trim();
    if (!cod) return null;
    const buscar = (valor) => this.serialRepo.query('ss')
      .select('ss.codigo', 'ss.producto_id', 'ss.lote_id', 'ss.estado', 'ss.ubicacion_id', 'l.codigo as lote', 'l.fecha_vencimiento', 'p.nombre as producto_nombre', 'p.sku', 'p.codigo_barras', 'p.precio')
      .innerJoin('productos', 'p', 'p.id', 'ss.producto_id')
      .leftJoin('lotes', 'l', 'l.id', 'ss.lote_id')
      .where('ss.codigo', valor)
      .get() || null;
    return buscar(cod) || buscar(cod.toUpperCase());
  }

  _buscarVentaPorClientTxId(clientTxId) {
    const txId = String(clientTxId || '').trim();
    if (!txId) return null;
    return this.ventaRepo.query()
      .where('client_tx_id', txId)
      .where('external_source', 'pos')
      .get() || null;
  }

  _resultadoIdempotentePos(venta) {
    const det = this.ventaSvc.getVentaById(venta.id);
    const cobro = this.cobroRepo.query().where('venta_id', venta.id).orderBy('id', 'DESC').get();
    return {
      venta_id: venta.id,
      cobro_id: cobro?.id || null,
      venta: det?.venta || det || venta,
      total_pagado: round2(venta.total || 0),
      saldo_pendiente: 0,
      recargo_monto: round2(venta.recargo_monto || 0),
      redondeo_diferencia: round2(venta.redondeo_diferencia || 0),
      idempotente: true,
      sesion: null,
    };
  }

  async procesarVentaPos(b = {}, user = null) {
    const clientTxId = String(b.client_tx_id || '').trim();
    if (clientTxId) {
      const previa = this._buscarVentaPorClientTxId(clientTxId);
      if (previa) return this._resultadoIdempotentePos(previa);
    }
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
      const _permisosSesion = Array.isArray(user?.permisos) ? user.permisos : [];
      const _esSupervisorCaja = Boolean(user?.es_admin) || _permisosSesion.includes('*');
      if (user?.id && sesion.usuario_id && Number(sesion.usuario_id) !== Number(user.id) && !_esSupervisorCaja) {
        throw new Error('La sesión de caja pertenece a otro usuario: abrí tu propia sesión para cobrar.');
      }

      if (clientTxId) {
        const previaTx = this._buscarVentaPorClientTxId(clientTxId);
        if (previaTx) return this._resultadoIdempotentePos(previaTx);
      }

      const contactoId = b.contacto_id ? Number(b.contacto_id) : this.resolveConsumidorFinal().id;
      const ubicacionId = b.ubicacion_id
        ? Number(b.ubicacion_id)
        : (sesion.ubicacion_id ? Number(sesion.ubicacion_id) : null);

      const prodById = new Map(this.productoSvc.listProductos().map(p => [Number(p.id), p]));
      const prodUdmById = new Map([...prodById.entries()].map(([id, p]) => [id, p.udm || 'unidades']));
      const lineas = rawLineas.map(l => ({
        producto_id: Number(l.producto_id),
        descripcion: l.descripcion || '',
        lote_id: l.lote_id ? Number(l.lote_id) : null,
        lote: String(l.lote || '').trim(),
        fecha_vencimiento: String(l.fecha_vencimiento || '').trim(),
        seriales: Array.isArray(l.seriales)
          ? l.seriales.map(s => String(s).trim()).filter(Boolean)
          : (typeof l.seriales === 'string' && l.seriales.trim() ? l.seriales.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean) : []),
        cantidad: Number(l.cantidad || 1),
        udm: l.udm || prodUdmById.get(Number(l.producto_id)) || 'unidades',
        precio_unitario: round2(l.precio_unitario),
        descuento_pct: Number(l.descuento_pct || 0),
        alicuota_iva: l.alicuota_iva !== undefined ? Number(l.alicuota_iva) : 21,
      }));

      const empCfgStock = (() => { try { return this.empresaConfigFn?.() || {}; } catch { return {}; } })();
      const plantillaFlagPorId = new Map();
      try { for (const pt of this.plantillaRepo.query().select('id', 'permitir_venta_sin_stock').all()) plantillaFlagPorId.set(Number(pt.id), pt.permitir_venta_sin_stock); } catch { /* sin mapa: hereda */ }
      if (ubicacionId && b.permitir_sin_stock !== true) {
        const pedidoPorProducto = new Map();
        for (const l of lineas) {
          if (!l.producto_id) continue;
          const prod = prodById.get(Number(l.producto_id));
          if (prod && prod.tipo === TIPOS_PRODUCTO.SERVICIO) continue;
          const udmBase = prod?.udm || l.udm || 'unidades';
          const cantBase = Number(convertUnitFromDb(l.cantidad, l.udm || udmBase, udmBase).toFixed(4));
          pedidoPorProducto.set(Number(l.producto_id), (pedidoPorProducto.get(Number(l.producto_id)) || 0) + cantBase);
        }
        for (const [prodId, cantPedida] of pedidoPorProducto.entries()) {
          const prod = prodById.get(prodId);
          if (puedeVenderSinStock({ producto: { permitir_venta_sin_stock: plantillaFlagPorId.get(Number(prod?.plantilla_id)) ?? null }, canal: 'pos', empresaConfig: empCfgStock })) continue;
          const disponible = Number(calcularStockDisponibleProducto(prodId, ubicacionId) || 0);
          if (cantPedida > disponible + 0.0001) {
            throw new Error(`Sin stock suficiente de "${prod?.nombre || `#${prodId}`}": disponible ${disponible}, pedido ${Number(cantPedida.toFixed(2))}.`);
          }
        }
      }

      const caracterSolicitado = b.caracter === CARACTERES_DOCUMENTO.INTERNO ? CARACTERES_DOCUMENTO.INTERNO : CARACTERES_DOCUMENTO.FISCAL;
      // Venta fiscal en POS: se opera siempre con ticket interno X y la factura se emite después (pendiente_factura).
      const requiereFactura = caracterSolicitado === CARACTERES_DOCUMENTO.FISCAL;
      const caracter = CARACTERES_DOCUMENTO.INTERNO;
      const tipoComprobante = requiereFactura ? 'FX' : (b.tipo_comprobante || 'FX');

      this._validarTopeDescuentoPos(lineas, user);

      // Recargo/bonificación por medio de pago: los montos que manda el cliente
      // ya incluyen el recargo de cada medio; se anexa una línea tipo recargo
      // (o descuento si bonifica) para que venta, cobro, caja y asiento cuadren.
      const empCfgRecargo = (() => { try { return this.empresaConfigFn?.() || {}; } catch { return {}; } })();
      const recargosMapa = parsearRecargosPos(empCfgRecargo.pos_recargos_json);
      const redondeoPaso = Math.max(0, Number(empCfgRecargo.pos_redondeo_vuelto) || 0);
      const subtotalEstimado = round2(lineas.reduce((s2, l) => s2 + Number(l.cantidad || 0) * Number(l.precio_unitario || 0) * (1 - Number(l.descuento_pct || 0) / 100), 0));
      const pagosParaRecargo = (Array.isArray(b.pagos) && b.pagos.length ? b.pagos : [{ metodo: b.metodo || 'Efectivo', monto: subtotalEstimado }])
        .map(pg => ({ metodo: String(pg.metodo || 'Efectivo'), monto: Number(pg.monto) > 0 ? Number(pg.monto) : subtotalEstimado }));
      const totalesRecargo = calcularTotalesPos({ subtotal: subtotalEstimado, pagos: pagosParaRecargo, recargos: recargosMapa });
      const recargoMonto = totalesRecargo.recargo_total;
      if (Math.abs(recargoMonto) > 0.005) {
        lineas.push({
          producto_id: null,
          tipo_linea: recargoMonto > 0 ? 'recargo' : 'descuento',
          descripcion: recargoMonto > 0 ? 'Recargo por medio de pago' : 'Bonificación por medio de pago',
          cantidad: 1,
          udm: 'unidades',
          precio_unitario: round2(Math.abs(recargoMonto)),
          descuento_pct: 0,
          alicuota_iva: 0,
          lote_id: null, lote: '', fecha_vencimiento: '', seriales: [],
        });
      }

      // El medio de pago debe ser valido para el tipo de la cuenta destino.
      // Se valida antes de crear la venta para no dejar el documento sin cobro.
      {
        const pagosAValidar = (Array.isArray(b.pagos) && b.pagos.length
          ? b.pagos
          : (b.permitir_fiado === true ? [] : [{ cuenta_id: b.cuenta_id || sesion.cuenta_id, metodo: b.metodo || 'Efectivo' }]))
          .map(pg => ({
            cuenta_id: pg.cuenta_id ? Number(pg.cuenta_id) : Number(sesion.cuenta_id),
            metodo: String(pg.metodo || 'Efectivo').trim() || 'Efectivo',
            monto: Number(pg.monto || 0),
          }));
        validateCuentaMetodoLineas(this.cuentaRepo, pagosAValidar);
      }

      const contactoVendedor = contactoId ? this.contactoRepo.findById(Number(contactoId)) : null;
      const ventaId = this.ventaSvc.createVenta({
        vendedor_usuario_id: b.vendedor_usuario_id || contactoVendedor?.vendedor_usuario_id || sesion.usuario_id || null,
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
      const totalesFinales = calcularTotalesPos({
        subtotal: round2(totalVenta - recargoMonto),
        pagos: pagosParaRecargo,
        recargos: recargosMapa,
        redondeoVuelto: redondeoPaso,
        montoRecibido: b.monto_recibido !== undefined && b.monto_recibido !== null && b.monto_recibido !== '' ? Number(b.monto_recibido) : null,
      });
      this.ventaRepo.update(ventaId, {
        client_tx_id: clientTxId,
        recargo_monto: recargoMonto,
        redondeo_diferencia: totalesFinales.redondeo_diferencia,
      }, user);

      const permitirFiado = b.permitir_fiado === true;
      const rawPagos = Array.isArray(b.pagos) && b.pagos.length > 0
        ? b.pagos
        : (permitirFiado ? [] : [{
          cuenta_id: b.cuenta_id ? Number(b.cuenta_id) : Number(sesion.cuenta_id),
          metodo: b.metodo || 'Efectivo',
          monto: totalVenta,
        }]);

      const pagosLineas = rawPagos.map(p => ({
        cuenta_id: p.cuenta_id ? Number(p.cuenta_id) : Number(sesion.cuenta_id),
        metodo: String(p.metodo || 'Efectivo').trim() || 'Efectivo',
        monto: round2(p.monto),
        referencia: String(p.referencia || '').trim(),
      })).filter(p => p.monto > 0);

      const totalPagado = round2(pagosLineas.reduce((s, p) => s + p.monto, 0));
      const saldoPendiente = round2(totalVenta - totalPagado);
      if (totalPagado > totalVenta + 0.05) {
        throw new Error(`El total cobrado (${totalPagado}) supera el total de la venta (${totalVenta}).`);
      }
      if (saldoPendiente > 0.05) {
        if (!permitirFiado) {
          throw new Error(`El total cobrado (${totalPagado}) debe coincidir con el total de la venta (${totalVenta}). Para vender a cuenta corriente, activá el fiado.`);
        }
        const cf = this.resolveConsumidorFinal();
        if (!b.contacto_id || Number(contactoId) === Number(cf?.id)) {
          throw new Error('Para vender a cuenta corriente elegí un cliente identificado.');
        }
        if (typeof this.ventaSvc.assertLimiteCredito === 'function') {
          this.ventaSvc.assertLimiteCredito({ contactoId, total: saldoPendiente, claseDocumento: CLASES_DOCUMENTO.FACTURA });
        }
      }

      const cobroId = totalPagado > 0.005 ? this.cobrosSvc.createCobro({
        contacto_id: contactoId,
        venta_id: ventaId,
        fecha,
        concepto: `Cobro POS ${venta.numero || `#${ventaId}`}`,
        estado: ESTADOS_COBRO.CONFIRMADO,
        lineas: pagosLineas,
      }, user) : null;

      const cobroEfectivo = round2(
        pagosLineas
          .filter(p => p.metodo.toLowerCase() === 'efectivo')
          .reduce((s, p) => s + p.monto, 0),
      );
      const cobroOtros = round2(totalPagado - cobroEfectivo);

      this.cajaMovRepo.create({
        caja_sesion_id: sesion.id,
        tipo: 'venta',
        monto: totalPagado,
        metodo: pagosLineas.length > 1 ? 'Mixto' : (pagosLineas[0]?.metodo || 'Cuenta corriente'),
        venta_id: ventaId,
        cobro_id: cobroId,
        concepto: saldoPendiente > 0.05
          ? `Venta POS ${venta.numero || `#${ventaId}`} · a cuenta ${saldoPendiente}`
          : `Venta POS ${venta.numero || `#${ventaId}`}`,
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
        total_pagado: totalPagado,
        saldo_pendiente: saldoPendiente,
        recargo_monto: recargoMonto,
        redondeo_diferencia: totalesFinales.redondeo_diferencia,
        vuelto_redondeado: totalesFinales.vuelto_redondeado,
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

  listVentasSesion(sesionId) {
    const sesion = this.cajaSesionRepo.findById(Number(sesionId));
    if (!sesion) {
      const err = new Error('Sesión de caja no encontrada');
      err.status = 404;
      throw err;
    }
    const movs = this.cajaMovRepo.query()
      .where('caja_sesion_id', sesion.id)
      .where('tipo', 'venta')
      .orderBy('id', 'DESC')
      .all()
      .filter(m => Number(m.monto || 0) >= 0 && m.venta_id);
    const contactoById = new Map(this.contactoRepo.query().all().map(c => [Number(c.id), c]));
    return movs.map(m => {
      const venta = this.ventaRepo.findById(Number(m.venta_id));
      return {
        movimiento_id: m.id,
        venta_id: m.venta_id,
        cobro_id: m.cobro_id || null,
        numero: venta?.numero || `#${m.venta_id}`,
        fecha: venta?.fecha || String(m.fecha || '').slice(0, 10),
        contacto_id: venta?.contacto_id || null,
        contacto_nombre: contactoById.get(Number(venta?.contacto_id))?.nombre || '',
        estado: venta?.estado || '',
        clase_documento: venta?.clase_documento || '',
        total: Number(venta?.total || 0),
        cobrado: Number(m.monto || 0),
        saldo_pendiente: round2(Number(venta?.total || 0) - Number(m.monto || 0)),
        metodo: m.metodo || '',
        concepto: m.concepto || '',
      };
    });
  }

  _totalesCobro(cobroId) {
    const lineas = this.cobroLineaRepo.query().where('cobro_id', Number(cobroId)).all();
    const efectivo = round2(lineas.filter(l => String(l.metodo || '').toLowerCase() === 'efectivo').reduce((s, l) => s + Number(l.monto || 0), 0));
    const total = round2(lineas.reduce((s, l) => s + Number(l.monto || 0), 0));
    return { efectivo, otros: round2(total - efectivo), total };
  }

  anularVentaPos(ventaId, b = {}, user = null) {
    const venta = this.ventaRepo.findById(Number(ventaId));
    if (!venta) throw new Error('Venta no encontrada.');
    if (venta.estado === ESTADOS_VENTA.ANULADA) throw new Error('La venta ya está anulada.');
    if (venta.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO) {
      throw new Error('Una nota de crédito no se anula desde el POS. Anulala desde Ventas.');
    }
    const { mov, sesion } = this._sesionDeVenta(ventaId);
    if (!mov || !sesion) throw new Error('Esta venta no pertenece a una sesión de caja POS.');
    if (sesion.estado !== ESTADOS_CAJA_SESION.ABIERTA) {
      throw new Error('La caja de esta venta ya está cerrada. La anulación se hace desde Ventas.');
    }

    return this.cajaSesionRepo.transaction(() => {
      const cobros = this.cobroRepo.query()
        .where('venta_id', Number(ventaId))
        .where('estado', ESTADOS_COBRO.CONFIRMADO)
        .all();
      let efectivo = 0;
      let otros = 0;
      let cobradoTotal = 0;
      for (const cobro of cobros) {
        const tot = this._totalesCobro(cobro.id);
        efectivo = round2(efectivo + tot.efectivo);
        otros = round2(otros + tot.otros);
        cobradoTotal = round2(cobradoTotal + tot.total);
        if (typeof this.cobrosSvc.anularCobro === 'function') this.cobrosSvc.anularCobro(cobro.id, user);
      }

      this.ventaSvc.updateVenta(Number(ventaId), { estado: ESTADOS_VENTA.ANULADA }, user);

      const sesionActual = this.cajaSesionRepo.findById(sesion.id);
      const nextEfectivo = round2(round2(sesionActual.total_cobrado_efectivo) - efectivo);
      const nextOtros = round2(round2(sesionActual.total_cobrado_otros) - otros);
      const nextVentas = round2(round2(sesionActual.total_ventas) - round2(venta.total));
      this.cajaSesionRepo.update(sesion.id, {
        total_cobrado_efectivo: nextEfectivo,
        total_cobrado_otros: nextOtros,
        total_ventas: nextVentas,
        saldo_esperado_efectivo: this._recalcularEsperado({ ...sesionActual, total_cobrado_efectivo: nextEfectivo }),
      }, user);

      this.cajaMovRepo.create({
        caja_sesion_id: sesion.id,
        tipo: 'venta',
        monto: -cobradoTotal,
        metodo: mov.metodo || 'Efectivo',
        venta_id: Number(ventaId),
        cobro_id: cobros[0]?.id || null,
        concepto: `Anulación venta POS ${venta.numero || `#${ventaId}`}${b.motivo ? ` · ${String(b.motivo).trim()}` : ''}`,
        usuario_id: user?.id ? Number(user.id) : null,
        fecha: nowIso(),
      }, user);

      return {
        venta_id: Number(ventaId),
        estado: ESTADOS_VENTA.ANULADA,
        sesion: this.getResumenSesion(sesion.id).sesion,
      };
    });
  }

  notaCreditoPos(ventaId, b = {}, user = null) {
    const venta = this.ventaRepo.findById(Number(ventaId));
    if (!venta) throw new Error('Venta no encontrada.');
    const { sesion } = this._sesionDeVenta(ventaId);
    if (!sesion) throw new Error('Esta venta no pertenece a una sesión de caja POS.');
    if (sesion.estado !== ESTADOS_CAJA_SESION.ABIERTA) {
      throw new Error('La caja de esta venta ya está cerrada. La nota de crédito se emite desde Ventas.');
    }

    return this.cajaSesionRepo.transaction(() => {
      const ncId = this.ventaSvc.generarNotaCreditoDesdeVenta(Number(ventaId), {
        lineas: Array.isArray(b.lineas) && b.lineas.length ? b.lineas : undefined,
        estado: ESTADOS_VENTA.CONFIRMADA,
        observaciones: String(b.observaciones || `Devolución POS sobre ${venta.numero || `#${ventaId}`}`).trim(),
      }, user);
      const nc = this.ventaSvc.getVentaById(ncId)?.venta || null;
      const totalNc = round2(nc?.total || 0);
      const devolucion = b.monto_devolucion !== undefined && b.monto_devolucion !== null
        ? Math.min(totalNc, Math.max(0, round2(b.monto_devolucion)))
        : totalNc;
      const metodoDev = String(b.metodo || 'Efectivo').trim() || 'Efectivo';

      const sesionActual = this.cajaSesionRepo.findById(sesion.id);
      const esEfectivo = metodoDev.toLowerCase() === 'efectivo';
      const nextEfectivo = round2(round2(sesionActual.total_cobrado_efectivo) - (esEfectivo ? devolucion : 0));
      const nextOtros = round2(round2(sesionActual.total_cobrado_otros) - (esEfectivo ? 0 : devolucion));
      const nextVentas = round2(round2(sesionActual.total_ventas) - totalNc);
      this.cajaSesionRepo.update(sesion.id, {
        total_cobrado_efectivo: nextEfectivo,
        total_cobrado_otros: nextOtros,
        total_ventas: nextVentas,
        saldo_esperado_efectivo: this._recalcularEsperado({ ...sesionActual, total_cobrado_efectivo: nextEfectivo }),
      }, user);

      if (devolucion > 0.005) {
        this.cajaMovRepo.create({
          caja_sesion_id: sesion.id,
          tipo: 'retiro',
          monto: devolucion,
          metodo: metodoDev,
          venta_id: ncId,
          cobro_id: null,
          concepto: `Devolución NC ${nc?.numero || `#${ncId}`} sobre venta ${venta.numero || `#${ventaId}`}`,
          usuario_id: user?.id ? Number(user.id) : null,
          fecha: nowIso(),
        }, user);
      }

      return {
        nc_id: ncId,
        nc,
        total_nc: totalNc,
        monto_devolucion: devolucion,
        sesion: this.getResumenSesion(sesion.id).sesion,
      };
    });
  }

  async imprimirTicketPos(ventaId, b = {}, user = null) {
    const venta = this.ventaRepo.findById(Number(ventaId));
    if (!venta) throw new Error('Venta no encontrada.');
    const spool = await this._spool();
    const imp = spool.resolveImpresora({ impresora_id: b.impresora_id ? Number(b.impresora_id) : null, rol: ROLES_IMPRESORA.TICKET });
    if (!imp) return { modo: 'sin_impresora', venta_id: Number(ventaId) };
    if (String(imp.lenguaje || '').toUpperCase() !== LENGUAJES_IMPRESION.ESC_POS || imp.driver === DRIVERS_IMPRESORA.BROWSER) {
      return { modo: 'pdf', venta_id: Number(ventaId), impresora_id: imp.id };
    }
    const proc = await spool.imprimirTicketVenta(Number(ventaId), {
      impresora_id: imp.id,
      abrir_cajon: b.abrir_cajon === true,
    }, user);
    if (proc?.error) throw new Error(`No se pudo imprimir el ticket: ${proc.error}`);
    return { modo: 'termica', venta_id: Number(ventaId), impresora_id: imp.id, job_estado: proc?.job?.estado || '' };
  }

  async abrirCajonPos(b = {}, user = null) {
    const spool = await this._spool();
    const res = await spool.abrirCajon({ impresora_id: b.impresora_id ? Number(b.impresora_id) : null }, user);
    if (res?.modo === 'termica' && res.error) throw new Error(`No se pudo abrir el cajón: ${res.error}`);
    return res;
  }
}

export const defaultPosService = new PosService();

export const getContextoPos = (...args) => defaultPosService.getContextoPos(...args);
export const getSesionAbierta = (...args) => defaultPosService.getSesionAbierta(...args);
export const listSesionesAbiertasPos = (...args) => defaultPosService.listSesionesAbiertas(...args);
export const listPendientesFacturaPos = (...args) => defaultPosService.listPendientesFactura(...args);
export const listSesionesPos = (...args) => defaultPosService.listSesiones(...args);
export const getResumenSesionPos = (...args) => defaultPosService.getResumenSesion(...args);
export const abrirSesionPos = (...args) => defaultPosService.abrirSesion(...args);
export const registrarMovimientoCajaPos = (...args) => defaultPosService.registrarMovimientoCaja(...args);
export const cerrarSesionPos = (...args) => defaultPosService.cerrarSesion(...args);
export const buscarProductosPos = (...args) => defaultPosService.buscarProductosPos(...args);
export const procesarVentaPos = (...args) => defaultPosService.procesarVentaPos(...args);
export const buscarSerialPos = (...args) => defaultPosService.buscarSerialPos(...args);
export const listVentasSesionPos = (...args) => defaultPosService.listVentasSesion(...args);
export const anularVentaPos = (...args) => defaultPosService.anularVentaPos(...args);
export const notaCreditoPos = (...args) => defaultPosService.notaCreditoPos(...args);
export const imprimirTicketPos = (...args) => defaultPosService.imprimirTicketPos(...args);
export const abrirCajonPos = (...args) => defaultPosService.abrirCajonPos(...args);
