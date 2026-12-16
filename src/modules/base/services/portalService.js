import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';
import { getEmpresaConfig } from './configService.js';
import { ESTADOS_COBRO, ESTADOS_LIQUIDACION, ESTADOS_MAIL, ESTADOS_PAGO } from '../../../core/stateMachine.js';
import { renderDocument } from '../../../core/print/declarative.js';
function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const ENTIDADES_PORTAL = Object.freeze({
  venta: { label: 'Comprobante de venta', perm: 'ventas.editar' },
  compra: { label: 'Comprobante de compra', perm: 'compras.editar' },
  orden_compra: { label: 'Orden de compra', perm: 'compras.editar' },
  presupuesto: { label: 'Presupuesto', perm: 'produccion.editar' },
  operacion_stock: { label: 'Remito / operación de stock', perm: 'inventario.editar' },
  taller_etapa: { label: 'Etapa de taller', perm: 'produccion.editar' },
  cliente_ventas: { label: 'Todas las ventas del cliente', perm: 'ventas.editar' },
  proveedor_compras: { label: 'Todas las compras del proveedor', perm: 'compras.editar' },
  taller_trabajos: { label: 'Todos los trabajos del taller', perm: 'produccion.editar' },
});

// Portales por contacto: el enlace lista todos los documentos de la persona
// (ventas del cliente, compras y órdenes del proveedor, etapas del taller).
export const PORTALES_POR_CONTACTO = Object.freeze(new Set(['cliente_ventas', 'proveedor_compras', 'taller_trabajos']));

export class PortalService {
  constructor(deps = {}) {
    this.portalRepo = deps.portalRepo || new BaseRepository({ model: MODELS.portal_enlaces });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ model: MODELS.contactos });
    this.presupuestoRepo = deps.presupuestoRepo || new BaseRepository({ model: MODELS.presupuestos });
    this.proyectoRepo = deps.proyectoRepo || new BaseRepository({ model: MODELS.proyectos });
    this.tareaRepo = deps.tareaRepo || new BaseRepository({ model: MODELS.tareas });
    this.empleadoRepo = deps.empleadoRepo || new BaseRepository({ model: MODELS.empleados });
    this.cobroRepo = deps.cobroRepo || new BaseRepository({ model: MODELS.cobros });
    this.pagoRepo = deps.pagoRepo || new BaseRepository({ model: MODELS.pagos });
    this.carpetaRepo = deps.carpetaRepo || new BaseRepository({ model: MODELS.carpetas });
    this.reciboRepo = deps.reciboRepo || new BaseRepository({ model: MODELS.liquidacion_recibos });
  }

  defEntidad(tipo) {
    return ENTIDADES_PORTAL[String(tipo || '').trim()] || null;
  }

  async _resolverDoc(tipo, id) {
    const numId = Number(id);
    if (!numId) throw badRequest('Indicá el documento del enlace.');
    if (tipo === 'venta') {
      const { getVentaById } = await import('../../ventas/services/ventaService.js');
      const data = getVentaById(numId);
      if (!data?.venta) throw badRequest('Comprobante de venta no encontrado.', 404);
      const doc = data.venta;
      return {
        tipo, id: numId, detalle: data, doc,
        titulo: `${doc.tipo_comprobante || 'Venta'} ${doc.numero || `#${numId}`}`,
        numero: doc.numero || '', fecha: doc.fecha || '', estado: doc.estado || '', total: Number(doc.total || 0), moneda: doc.moneda || 'ARS',
        contacto_id: doc.contacto_id || null, contacto_nombre: doc.contacto_nombre || doc.cliente_nombre || '',
        lineas: (data.lineas || []).map(l => ({
          descripcion: l.descripcion || l.producto_nombre || '',
          cantidad: Number(l.cantidad || 0), udm: l.udm || '',
          precio_unitario: Number(l.precio_unitario || 0), subtotal: Number(l.subtotal || 0),
        })),
      };
    }
    if (tipo === 'compra') {
      const { getCompraById } = await import('../../compras/services/compraService.js');
      const data = getCompraById(numId);
      if (!data?.compra) throw badRequest('Comprobante de compra no encontrado.', 404);
      const doc = data.compra;
      return {
        tipo, id: numId, detalle: data, doc,
        titulo: `${doc.tipo_comprobante || 'Compra'} ${doc.numero || `#${numId}`}`,
        numero: doc.numero || '', fecha: doc.fecha || '', estado: doc.estado || '', total: Number(doc.total || 0), moneda: doc.moneda || 'ARS',
        contacto_id: doc.contacto_id || null, contacto_nombre: doc.contacto_nombre || doc.proveedor_nombre || '',
        lineas: (data.lineas || []).map(l => ({
          descripcion: l.descripcion || l.item_nombre || '',
          cantidad: Number(l.cantidad || 0), udm: l.udm || '',
          precio_unitario: Number(l.precio_unitario || 0), subtotal: Number(l.subtotal || 0),
        })),
      };
    }
    if (tipo === 'orden_compra') {
      const { getOrdenCompraById } = await import('../../compras/services/ordenCompraService.js');
      const data = getOrdenCompraById(numId);
      if (!data?.orden) throw badRequest('Orden de compra no encontrada.', 404);
      const doc = data.orden;
      return {
        tipo, id: numId, detalle: data, doc,
        titulo: `Orden de compra ${doc.numero || `#${numId}`}`,
        numero: doc.numero || '', fecha: doc.fecha || '', estado: doc.estado || '', total: Number(doc.total || 0), moneda: doc.moneda || 'ARS',
        contacto_id: doc.contacto_id || doc.proveedor_id || null, contacto_nombre: doc.contacto_nombre || doc.proveedor_nombre || '',
        lineas: (data.lineas || []).map(l => ({
          descripcion: l.descripcion || '',
          cantidad: Number(l.cantidad || 0), udm: l.udm || '',
          precio_unitario: Number(l.precio_unitario || 0), subtotal: Number(l.subtotal || 0),
        })),
      };
    }
    if (tipo === 'presupuesto') {
      const { getPresupuestoById } = await import('../../mrp/services/presupuestoService.js');
      const data = getPresupuestoById(numId);
      if (!data?.id) throw badRequest('Presupuesto no encontrado.', 404);
      const items = (data.items || []).map(it => ({
        descripcion: it.nombre || '',
        cantidad: Number(it.cantidad || 0), udm: it.udm || '',
        precio_unitario: Number(it.precio_unitario || 0), subtotal: Number((Number(it.cantidad || 0) * Number(it.precio_unitario || 0)).toFixed(2)),
      }));
      return {
        tipo, id: numId, detalle: data, doc: data,
        titulo: data.titulo || `Presupuesto #${numId}`,
        numero: '', fecha: data.fecha || '', estado: data.estado || '', total: Number(data.total_monto || 0), moneda: 'ARS',
        contacto_id: data.contacto_id || null, contacto_nombre: data.contacto_nombre || '',
        lineas: items,
      };
    }
    if (tipo === 'operacion_stock') {
      const { getOperacionStockById } = await import('../../inventario/services/operacionStockService.js');
      const data = getOperacionStockById(numId);
      if (!data?.operacion) throw badRequest('Operación de stock no encontrada.', 404);
      const doc = data.operacion;
      return {
        tipo, id: numId, detalle: data, doc,
        titulo: `Remito / operación ${doc.numero || doc.codigo || `#${numId}`}`,
        numero: doc.numero || doc.codigo || '', fecha: doc.fecha || '', estado: doc.estado || '', total: null, moneda: doc.moneda || 'ARS',
        contacto_id: doc.contacto_id || null, contacto_nombre: doc.contacto_nombre || '',
        lineas: (data.lineas || []).map(l => ({
          descripcion: l.descripcion || l.producto_nombre || '',
          cantidad: Number(l.cantidad || 0), udm: l.udm || '',
          precio_unitario: Number(l.precio_unitario || 0), subtotal: Number(l.subtotal || 0),
        })),
      };
    }
    if (PORTALES_POR_CONTACTO.has(tipo)) {
      const contacto = this.contactoRepo.findById(numId);
      if (!contacto) throw badRequest('Contacto no encontrado.', 404);
      const base = {
        tipo, id: numId, detalle: contacto, doc: contacto,
        numero: '', fecha: '', estado: '', moneda: 'ARS',
        contacto_id: numId, contacto_nombre: contacto.nombre || contacto.razon_social || '',
        lineas: [], documentos: [],
      };
      if (tipo === 'cliente_ventas') {
        const { listVentas } = await import('../../ventas/services/ventaService.js');
        const rows = listVentas({ contacto_id: numId, incluir_archivadas: true });
        const arr = Array.isArray(rows) ? rows : (rows?.items || []);
        const documentos = arr.map(v => ({
          tipo: 'venta', id: v.id,
          numero: v.numero || `#${v.id}`, fecha: v.fecha || '', estado: v.estado || '',
          total: Number(v.total || 0), moneda: v.moneda || 'ARS',
          pdf_url: `/api/portal/public/__TOKEN__/pdf/venta/${v.id}`,
        }));
        return {
          ...base,
          titulo: `Comprobantes de ${base.contacto_nombre}`.trim(),
          total: Number(documentos.reduce((s, d) => s + d.total, 0).toFixed(2)),
          documentos,
        };
      }
      if (tipo === 'proveedor_compras') {
        const { listCompras } = await import('../../compras/services/compraService.js');
        const { listOrdenesCompra } = await import('../../compras/services/ordenCompraService.js');
        const comprasRows = listCompras({ contacto_id: numId, incluir_archivadas: true });
        const comprasArr = Array.isArray(comprasRows) ? comprasRows : (comprasRows?.items || []);
        const ocs = listOrdenesCompra({ proveedor_id: numId }) || [];
        const documentos = [
          ...comprasArr.map(c => ({
            tipo: 'compra', id: c.id,
            numero: c.numero || `#${c.id}`, fecha: c.fecha || '', estado: c.estado || '',
            total: Number(c.total || 0), moneda: c.moneda || 'ARS',
            pdf_url: `/api/portal/public/__TOKEN__/pdf/compra/${c.id}`,
          })),
          ...ocs.map(o => ({
            tipo: 'orden_compra', id: o.id,
            numero: o.numero || `#${o.id}`, fecha: o.fecha || '', estado: o.estado || '',
            total: Number(o.total_estimado || 0), moneda: 'ARS',
            pdf_url: `/api/portal/public/__TOKEN__/pdf/orden_compra/${o.id}`,
          })),
        ].sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
        return {
          ...base,
          titulo: `Comprobantes de ${base.contacto_nombre}`.trim(),
          total: Number(documentos.filter(d => d.tipo === 'compra').reduce((s, d) => s + d.total, 0).toFixed(2)),
          documentos,
        };
      }
      // taller_trabajos
      const { defaultProduccionService } = await import('../../mrp/services/produccionService.js');
      const etapas = defaultProduccionService.listEtapasPorTaller(numId);
      return {
        ...base,
        titulo: `Trabajos de ${base.contacto_nombre}`.trim(),
        total: null,
        taller_trabajos: { etapas },
      };
    }
    if (tipo === 'taller_etapa') {
      const { ordenEtapaRepo, defaultProduccionService } = await import('../../mrp/services/produccionService.js');
      const etapa = ordenEtapaRepo.findById(numId);
      if (!etapa) throw badRequest('Etapa no encontrada.', 404);
      const dto = defaultProduccionService.listEtapasPorTaller(etapa.taller_id).find(e => Number(e.id) === numId)
        || { ...etapa, orden_codigo: '', insumos_a_retirar: [] };
      return {
        tipo, id: numId, detalle: dto, doc: dto,
        titulo: `${dto.orden_codigo || 'Orden de producción'} · Etapa ${dto.nombre || ''}`.trim(),
        numero: dto.orden_codigo || '', fecha: dto.fecha_fin_est || '', estado: dto.estado || etapa.estado || '', total: null, moneda: 'ARS',
        contacto_id: etapa.taller_id || null, contacto_nombre: dto.taller_nombre || '',
        lineas: (dto.insumos_a_retirar || []).map(i => ({
          descripcion: i.producto_nombre || '',
          cantidad: Number(i.cantidad || 0), udm: i.udm || '',
          precio_unitario: 0, subtotal: 0,
        })),
        taller_etapa: {
          etapa_id: numId,
          orden_id: dto.orden_id || etapa.orden_id || null,
          orden_codigo: dto.orden_codigo || '',
          nombre: dto.nombre || etapa.nombre || '',
          estado: dto.estado || etapa.estado || '',
          cantidad_objetivo: Number(dto.cantidad_objetivo || 0),
          cantidad_presentada: Number(dto.cantidad_presentada || dto.cantidad_producida || 0),
          fecha_fin_est: dto.fecha_fin_est || '',
        },
      };
    }
    throw badRequest(`Tipo de documento no habilitado para el portal: ${tipo}`);
  }

  async crearEnlace(b = {}, user = null) {
    const tipo = String(b.entidad_tipo || '').trim();
    if (!this.defEntidad(tipo)) throw badRequest('Tipo de documento no habilitado para el portal.');
    const resuelto = await this._resolverDoc(tipo, b.entidad_id);
    const contactoId = b.contacto_id ? Number(b.contacto_id) : (resuelto.contacto_id ? Number(resuelto.contacto_id) : null);
    if (contactoId && resuelto.contacto_id && contactoId !== Number(resuelto.contacto_id)) {
      throw badRequest('El contacto indicado no coincide con el del documento.');
    }
    const dias = Math.min(Math.max(Number(b.dias_validez) || 30, 1), 90);
    const expiraAt = new Date(Date.now() + dias * 86400000).toISOString();
    const token = crypto.randomBytes(24).toString('hex');
    const id = this.portalRepo.create({
      token,
      entidad_tipo: tipo,
      entidad_id: resuelto.id,
      contacto_id: contactoId,
      empresa_id: Number(getActiveEmpresaId() || 1) || 1,
      expira_at: expiraAt,
      revocado_at: '',
      ultimo_acceso_at: '',
      accesos_count: 0,
      decision: '',
      decision_nombre: '',
      decision_dni: '',
      decision_email: '',
      decision_hash: '',
      decision_at: '',
      decision_ip: '',
    }, user);
    return { id, token, url: `/portal/${token}`, expira_at: expiraAt, entidad_tipo: tipo, entidad_id: resuelto.id };
  }

  _validarToken(token, { registrarAcceso = true } = {}) {
    const tk = this.portalRepo.query().where('token', String(token || '').trim()).get();
    if (!tk) throw badRequest('Enlace inválido.', 404);
    if (tk.revocado_at) throw badRequest('Este enlace fue revocado.', 410);
    if (tk.expira_at && tk.expira_at < new Date().toISOString()) throw badRequest('Este enlace expiró.', 410);
    if (registrarAcceso) {
      this.portalRepo.update(tk.id, {
        ultimo_acceso_at: new Date().toISOString(),
        accesos_count: Number(tk.accesos_count || 0) + 1,
      });
      tk.accesos_count = Number(tk.accesos_count || 0) + 1;
      tk.ultimo_acceso_at = new Date().toISOString();
    }
    return tk;
  }

  async getPublico(token) {
    const tk = this._validarToken(token);
    const resuelto = await this._resolverDoc(tk.entidad_tipo, tk.entidad_id);
    const emp = getEmpresaConfig(tk.empresa_id || null) || {};
    return {
      entidad_tipo: tk.entidad_tipo,
      entidad_id: tk.entidad_id,
      titulo: resuelto.titulo,
      numero: resuelto.numero,
      fecha: resuelto.fecha,
      estado: resuelto.estado,
      total: resuelto.total,
      moneda: resuelto.moneda,
      contacto_nombre: resuelto.contacto_nombre,
      lineas: resuelto.lineas,
      expira_at: tk.expira_at,
      decision: tk.decision || '',
      decision_at: tk.decision_at || '',
      es_presupuesto: tk.entidad_tipo === 'presupuesto',
      es_taller: tk.entidad_tipo === 'taller_etapa',
      es_portal_contacto: PORTALES_POR_CONTACTO.has(tk.entidad_tipo),
      documentos: (resuelto.documentos || []).map(d => ({
        ...d,
        pdf_url: d.pdf_url ? d.pdf_url.replace('__TOKEN__', tk.token) : '',
      })),
      taller_etapas: resuelto.taller_trabajos?.etapas || null,
      taller_etapa: resuelto.taller_etapa || null,
      pdf_url: (tk.entidad_tipo === 'taller_etapa' || PORTALES_POR_CONTACTO.has(tk.entidad_tipo)) ? '' : `/api/portal/public/${tk.token}/pdf`,
      empresa: {
        nombre_fantasia: emp.nombre_fantasia || emp.razon_social || '',
        razon_social: emp.razon_social || '',
        cuit: emp.cuit || '',
      },
    };
  }

  async decidir(token, b = {}, { ip = '', user_agent = '' } = {}) {
    const tk = this._validarToken(token);
    if (tk.entidad_tipo !== 'presupuesto') throw badRequest('Este enlace no admite decisión.');
    if (tk.decision) throw badRequest('Este presupuesto ya registró una decisión.', 409);
    const decision = String(b.decision || '').trim().toLowerCase();
    if (!['aprobado', 'rechazado'].includes(decision)) throw badRequest('Indicá si el presupuesto se aprueba o se rechaza.');
    const nombre = String(b.nombre || b.decision_nombre || '').trim();
    const dni = String(b.dni || b.decision_dni || '').trim().replace(/\D/g, '');
    if (!nombre || !dni) throw badRequest('Nombre completo y DNI o CUIT son obligatorios para registrar la decisión.');
    const resuelto = await this._resolverDoc('presupuesto', tk.entidad_id);
    const hash = crypto.createHash('sha256').update(JSON.stringify({
      numero: resuelto.numero, fecha: resuelto.fecha, total: resuelto.total, lineas: resuelto.lineas,
    })).digest('hex');
    const at = new Date().toISOString();
    this.portalRepo.update(tk.id, {
      decision,
      decision_nombre: nombre,
      decision_dni: dni,
      decision_email: String(b.email || b.decision_email || '').trim().slice(0, 240),
      decision_hash: hash,
      decision_at: at,
      decision_ip: String(ip || '').slice(0, 64),
    });
    void user_agent;
    this.presupuestoRepo.update(tk.entidad_id, { estado: decision === 'aprobado' ? 'Aprobado' : 'Rechazado' });
    return { ok: true, decision, decision_at: at, decision_hash: hash };
  }

  /**
   * Aviso de terminación desde el enlace externo del taller: mismo efecto
   * que el aviso del portal con usuario, y el aviso queda registrado en el
   * enlace (decisión, identidad declarada, hash, fecha e IP).
   */
  async avisarTaller(token, b = {}, { ip = '' } = {}) {
    const tk = this._validarToken(token);
    const esListaTaller = tk.entidad_tipo === 'taller_trabajos';
    if (tk.entidad_tipo !== 'taller_etapa' && !esListaTaller) throw badRequest('Este enlace no admite aviso de terminación.');
    if (!esListaTaller && tk.decision === 'terminada') throw badRequest('Esta etapa ya avisó su terminación.', 409);
    const cantidadPresentada = Math.max(0, Number(b.cantidad_presentada ?? b.cantidad_producida) || 0);
    const cantidadMerma = Math.max(0, Number(b.cantidad_merma) || 0);
    const cantidadRechazada = Math.max(0, Number(b.cantidad_rechazada) || 0);
    const notas = String(b.notas || '').trim().slice(0, 1000);
    const etapaId = esListaTaller ? Number(b.etapa_id || 0) : tk.entidad_id;
    if (!etapaId) throw badRequest('Indicá la etapa a avisar.');
    const { defaultProduccionService } = await import('../../mrp/services/produccionService.js');
    const res = defaultProduccionService.avisarEtapaTaller({
      contactoId: tk.contacto_id,
      etapaId,
      b: { cantidad_presentada: cantidadPresentada, cantidad_merma: cantidadMerma, cantidad_rechazada: cantidadRechazada, notas },
      user: null,
    });
    if (res === false) throw badRequest('Etapa no encontrada.', 404);
    const hash = crypto.createHash('sha256').update(JSON.stringify({
      etapa_id: etapaId,
      cantidad_presentada: cantidadPresentada,
      cantidad_merma: cantidadMerma,
      cantidad_rechazada: cantidadRechazada,
      notas,
    })).digest('hex');
    const at = new Date().toISOString();
    if (!esListaTaller) {
      this.portalRepo.update(tk.id, {
        decision: 'terminada',
        decision_nombre: String(b.nombre || '').trim().slice(0, 240),
        decision_email: String(b.email || '').trim().slice(0, 240),
        decision_hash: hash,
        decision_at: at,
        decision_ip: String(ip || '').slice(0, 64),
      });
    }
    return { ok: true, decision: 'terminada', decision_at: at, decision_hash: hash };
  }

  /** PDF de un documento dentro de un portal por contacto (mismo contacto del enlace). */
  async generarPdfDocumentoPorToken(token, tipo, entidadId) {
    const tk = this._validarToken(token, { registrarAcceso: false });
    if (!PORTALES_POR_CONTACTO.has(tk.entidad_tipo)) throw badRequest('Este enlace no lista documentos.');
    const resuelto = await this._resolverDoc(tipo, entidadId);
    if (!tk.contacto_id || Number(resuelto.contacto_id || 0) !== Number(tk.contacto_id)) {
      throw badRequest('El documento no pertenece al contacto del enlace.', 403);
    }
    return this.generarPdfDocumento(tipo, entidadId, tk.empresa_id);
  }

  async generarPdfPorToken(token) {
    const tk = this._validarToken(token);
    return this.generarPdfDocumento(tk.entidad_tipo, tk.entidad_id, tk.empresa_id);
  }

  async generarPdfDocumento(tipo, entidadId, empresaId = null) {
    const empCfg = getEmpresaConfig(empresaId || null) || {};
    const resuelto = await this._resolverDoc(tipo, entidadId);
    const tk = { entidad_tipo: tipo, entidad_id: entidadId };
    const data = resuelto.detalle;
    let spec = null;
    let filename = `Portal_${tk.entidad_tipo}_${tk.entidad_id}.pdf`;
    if (tk.entidad_tipo === 'taller_etapa') throw badRequest('Este enlace no genera un PDF.');
    if (tk.entidad_tipo === 'venta') {
      const { specVenta, detalleDesdeSnapshotVenta } = await import('../../ventas/print/ventaDeclarativo.js');
      const snap = detalleDesdeSnapshotVenta(data.venta?.snapshot_json, data.venta?.estado);
      spec = specVenta(snap || { ...data, estadoActual: data.venta.estado }, empCfg, {});
      filename = `Venta_${String(data.venta.numero || tk.entidad_id).replace(/[^a-zA-Z0-9_.-]+/g, '_')}.pdf`;
    } else if (tk.entidad_tipo === 'compra') {
      const { specCompra, detalleDesdeSnapshotCompra } = await import('../../compras/print/compraDeclarativo.js');
      const snap = detalleDesdeSnapshotCompra(data.compra?.snapshot_json, data.compra?.estado);
      spec = specCompra(snap || { ...data, estadoActual: data.compra.estado }, empCfg);
      filename = `Compra_${String(data.compra.numero || tk.entidad_id).replace(/[^a-zA-Z0-9_.-]+/g, '_')}.pdf`;
    } else if (tk.entidad_tipo === 'orden_compra') {
      const { specOrdenCompra, detalleDesdeSnapshotOc } = await import('../../compras/print/compraDeclarativo.js');
      const snap = detalleDesdeSnapshotOc(data.orden?.snapshot_json, data.orden?.estado);
      spec = specOrdenCompra(snap || { ...data, estadoActual: data.orden.estado }, empCfg);
      filename = `OrdenCompra_${String(data.orden.numero || tk.entidad_id).replace(/[^a-zA-Z0-9_.-]+/g, '_')}.pdf`;
    } else if (tk.entidad_tipo === 'presupuesto') {
      const { specPresupuesto } = await import('../../mrp/print/produccionDeclarativo.js');
      spec = specPresupuesto(data, empCfg);
      filename = `Presupuesto_${tk.entidad_id}.pdf`;
    } else if (tk.entidad_tipo === 'operacion_stock') {
      const { specRemito, detalleDesdeSnapshotRemito } = await import('../../inventario/print/remitoDeclarativo.js');
      const { defaultFirmaElectronicaService } = await import('../../proyectos/services/firmaService.js');
      const snap = detalleDesdeSnapshotRemito(data.operacion?.snapshot_json, data.operacion?.estado);
      let firmas = [];
      try { firmas = defaultFirmaElectronicaService.listarFirmas('operacion_stock', tk.entidad_id); } catch { firmas = []; }
      spec = specRemito({ ...(snap || { ...data, estadoActual: data.operacion.estado }), firmas }, empCfg);
      filename = `Remito_${String(data.operacion.numero || tk.entidad_id).replace(/[^a-zA-Z0-9_.-]+/g, '_')}.pdf`;
    }
    return { buffer: renderDocument(spec, empCfg), filename };
  }

  // ── Portal autenticado del contacto (login con usuario vinculado) ──────────

  _contactoIdDeUsuario(user) {
    const cid = Number(user?.contacto_id || 0);
    if (!cid) throw badRequest('Tu usuario no está vinculado a un contacto. Pedile al administrador que lo vincule.', 403);
    return cid;
  }

  async resumenContactoAutenticado(user) {
    const contactoId = Number(user?.contacto_id || 0);
    if (!contactoId) return { vinculado: false };
    const contacto = this.contactoRepo.findById(contactoId);
    if (!contacto) return { vinculado: false };
    const resumen = {
      vinculado: true,
      contacto: {
        ...contacto,
        es_cliente: Number(contacto.es_cliente) === 1,
        es_proveedor: Number(contacto.es_proveedor) === 1,
        es_taller: Number(contacto.es_taller) === 1,
      },
      ventas: null,
      compras: null,
      trabajos: null,
    };
    if (resumen.contacto.es_cliente) {
      const r = await this._resolverDoc('cliente_ventas', contactoId);
      resumen.ventas = r.documentos || [];
    }
    if (resumen.contacto.es_proveedor) {
      const r = await this._resolverDoc('proveedor_compras', contactoId);
      resumen.compras = r.documentos || [];
    }
    if (resumen.contacto.es_taller) {
      const r = await this._resolverDoc('taller_trabajos', contactoId);
      resumen.trabajos = r.taller_trabajos?.etapas || [];
    }
    resumen.cobros = this.listMisCobros(user);
    resumen.pagos = this.listMisPagos(user);
    resumen.operaciones_stock = await this.listMisOperacionesStock(user);
    const emp = this._empleadoSiExiste(user);
    resumen.es_empleado = Boolean(emp);
    if (emp) {
      const nominaSvc = (await import('../../rrhh/services/nominaService.js')).defaultNominaService;
      const detalle = nominaSvc.getEmpleadoDetalle(emp.id);
      resumen.liquidaciones = (detalle?.recibos || []).map(r => this._reciboLight(r));
      resumen.licencias = detalle?.licencias || [];
    }
    return resumen;
  }

  getMiContacto(user) {
    const contactoId = this._contactoIdDeUsuario(user);
    const contacto = this.contactoRepo.findById(contactoId);
    if (!contacto) throw badRequest('Contacto no encontrado.', 404);
    return contacto;
  }

  actualizarMiContacto(user, b = {}) {
    const contactoId = this._contactoIdDeUsuario(user);
    const actual = this.contactoRepo.findById(contactoId);
    if (!actual) throw badRequest('Contacto no encontrado.', 404);
    // Lista blanca de campos auto-editables: nunca datos fiscales ni roles.
    const editables = ['direccion', 'direccion_fiscal', 'localidad', 'provincia', 'codigo_postal', 'telefono', 'email', 'contacto_nombre', 'observaciones', 'web'];
    const patch = {};
    for (const campo of editables) {
      if (b[campo] !== undefined) patch[campo] = String(b[campo] || '').trim();
    }
    if (patch.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch.email)) {
      throw badRequest('El email cargado no es válido.');
    }
    if (Object.keys(patch).length) this.contactoRepo.update(contactoId, patch, user);
    return this.contactoRepo.findById(contactoId);
  }

  _empleadoSiExiste(user) {
    const cid = Number(user?.contacto_id || 0);
    if (!cid) return null;
    return this.empleadoRepo.query().where('contacto_id', cid).get() || null;
  }

  _empleadoDeUsuario(user) {
    this._contactoIdDeUsuario(user);
    const emp = this._empleadoSiExiste(user);
    if (!emp) throw badRequest('Tu contacto no está vinculado a un legajo de empleado.', 403);
    return emp;
  }

  _reciboLight(r) {
    return {
      id: r.id,
      liquidacion_id: r.liquidacion_id,
      periodo: r.periodo || '',
      tipo_liquidacion: r.tipo_liquidacion || '',
      fecha_pago: r.fecha_pago || '',
      neto_a_pagar: Number(r.neto_a_pagar || 0),
      total_remunerativo: Number(r.total_remunerativo || 0),
      total_no_remunerativo: Number(r.total_no_remunerativo || 0),
      total_descuentos: Number(r.total_descuentos || 0),
      forma_pago: r.forma_pago || '',
    };
  }

  listMisCobros(user) {
    const cid = this._contactoIdDeUsuario(user);
    return this.cobroRepo.query()
      .select('id, numero, fecha, contacto_id, venta_id, concepto, metodo, monto, moneda, estado')
      .where('contacto_id', cid)
      .orderBy('fecha', 'DESC').orderBy('id', 'DESC')
      .all()
      .map(c => ({ ...c, tipo: 'cobro', pdf_url: `/api/portal-auth/pdf/cobro/${c.id}` }));
  }

  listMisPagos(user) {
    const cid = this._contactoIdDeUsuario(user);
    return this.pagoRepo.query()
      .select('id, numero, fecha, contacto_id, compra_id, concepto, metodo, monto, moneda, estado')
      .where('contacto_id', cid)
      .orderBy('fecha', 'DESC').orderBy('id', 'DESC')
      .all()
      .map(c => ({ ...c, tipo: 'pago', pdf_url: `/api/portal-auth/pdf/pago/${c.id}` }));
  }

  async listMisOperacionesStock(user) {
    const cid = this._contactoIdDeUsuario(user);
    const { listOperacionesStock } = await import('../../inventario/services/operacionStockService.js');
    const rows = listOperacionesStock({ contacto_id: cid });
    const arr = Array.isArray(rows) ? rows : (rows?.items || []);
    return arr.slice(0, 100).map(o => ({
      id: o.id,
      numero: o.numero || `#${o.id}`,
      tipo: o.tipo || '',
      fecha: o.fecha || '',
      estado: o.estado || '',
      origen_nombre: o.origen_nombre || '',
      destino_nombre: o.destino_nombre || '',
      pdf_url: `/api/portal-auth/pdf/operacion_stock/${o.id}`,
    }));
  }

  async getMiLegajo(user) {
    const emp = this._empleadoDeUsuario(user);
    const nominaSvc = (await import('../../rrhh/services/nominaService.js')).defaultNominaService;
    const detalle = nominaSvc.getEmpleadoDetalle(emp.id);
    const nombresCct = nominaSvc._resolverNombresCct?.({
      convenio_id: emp.convenio_cct_id,
      categoria_id: emp.categoria_cct_id,
    }) || {};
    return {
      empleado: detalle?.empleado || emp,
      cct: {
        convenio: nombresCct.convenio_cct || nombresCct.convenio_nombre || '',
        categoria: nombresCct.categoria_cct || nombresCct.categoria_nombre || '',
      },
      contratos: detalle?.contratos || [],
      asignaciones_licencia: detalle?.asignaciones_licencia || [],
      licencias: detalle?.licencias || [],
      recibos: (detalle?.recibos || []).map(r => this._reciboLight(r)),
      entradas_trabajo: detalle?.entradas_trabajo || [],
    };
  }

  async listMisLiquidaciones(user) {
    const emp = this._empleadoDeUsuario(user);
    const nominaSvc = (await import('../../rrhh/services/nominaService.js')).defaultNominaService;
    const detalle = nominaSvc.getEmpleadoDetalle(emp.id);
    return (detalle?.recibos || []).map(r => this._reciboLight(r));
  }

  async listMisLicencias(user) {
    const emp = this._empleadoDeUsuario(user);
    const { listLicencias } = await import('../../rrhh/services/nominaService.js');
    return listLicencias({ empleado_id: emp.id });
  }

  async solicitarLicencia(user, b = {}) {
    const emp = this._empleadoDeUsuario(user);
    const { ESTADOS_AUSENCIA } = await import('../../../core/stateMachine.js');
    const { createLicencia } = await import('../../rrhh/services/nominaService.js');
    const tiposPermitidos = new Set(['Vacaciones', 'Ausencia Justificada', 'Licencia Médica', 'Licencia Maternidad', 'Permiso Especial', 'Otro']);
    const tipo = String(b.tipo || 'Vacaciones').trim();
    if (!tiposPermitidos.has(tipo)) throw badRequest(`Tipo de solicitud no válido: ${tipo}.`);
    const id = createLicencia({
      empleado_id: emp.id,
      tipo,
      fecha_desde: b.fecha_desde,
      fecha_hasta: b.fecha_hasta || b.fecha_desde,
      dias: b.dias,
      con_goce: b.con_goce,
      observaciones: String(b.motivo || b.observaciones || '').trim(),
      estado: ESTADOS_AUSENCIA.PENDIENTE,
    }, user);
    return { id, estado: ESTADOS_AUSENCIA.PENDIENTE };
  }

  listMisExpedientes(user) {
    const cid = this._contactoIdDeUsuario(user);
    const carpetas = this.carpetaRepo.query()
      .select('id, nombre, tipo, codigo, estado, proyecto_id')
      .where('contacto_id', cid)
      .orderBy('id', 'DESC')
      .all();
    return { carpetas, proyectos: this.listMisProyectos(user) };
  }

  /** PDF de un documento propio desde el portal autenticado (cobro, pago, recibo u operación). */
  async generarPdfAutenticado(user, tipo, entidadId) {
    const cid = this._contactoIdDeUsuario(user);
    const empCfg = getEmpresaConfig(user?.empresa_id || null) || {};
    const { renderDocument } = await import('../../../core/print/declarative.js');

    if (tipo === 'cobro' || tipo === 'pago') {
      const tesSvc = await import('../../tesoreria/services/tesoreriaService.js');
      const { specCobro, specPago, detalleDesdeSnapshot } = await import('../../tesoreria/print/cobroPagoDeclarativo.js');
      if (tipo === 'cobro') {
        let fresco = tesSvc.getCobroById(Number(entidadId));
        if (!fresco?.cobro) throw badRequest('Cobro no encontrado.', 404);
        if (Number(fresco.cobro.contacto_id || 0) !== cid) throw badRequest('El documento no pertenece a tu contacto.', 403);
        if (fresco.cobro.estado === ESTADOS_COBRO.CONFIRMADO && !fresco.cobro.snapshot_json) {
          tesSvc.congelarSnapshotCobro(Number(entidadId));
          fresco = tesSvc.getCobroById(Number(entidadId));
        }
        const snap = detalleDesdeSnapshot(fresco.cobro.snapshot_json, fresco.cobro.estado);
        const spec = specCobro(snap ? { ...snap, estadoActual: fresco.cobro.estado } : { ...fresco, estadoActual: fresco.cobro.estado }, empCfg);
        return { buffer: renderDocument(spec, empCfg), filename: `Cobro_${fresco.cobro.numero || entidadId}.pdf` };
      }
      let fresco = tesSvc.getPagoById(Number(entidadId));
      if (!fresco?.pago) throw badRequest('Pago no encontrado.', 404);
      if (Number(fresco.pago.contacto_id || 0) !== cid) throw badRequest('El documento no pertenece a tu contacto.', 403);
      if (fresco.pago.estado === ESTADOS_PAGO.CONFIRMADO && !fresco.pago.snapshot_json) {
        tesSvc.congelarSnapshotPago(Number(entidadId));
        fresco = tesSvc.getPagoById(Number(entidadId));
      }
      const snap = detalleDesdeSnapshot(fresco.pago.snapshot_json, fresco.pago.estado);
      const spec = specPago(snap ? { ...snap, estadoActual: fresco.pago.estado } : { ...fresco, estadoActual: fresco.pago.estado }, empCfg);
      return { buffer: renderDocument(spec, empCfg), filename: `Pago_${fresco.pago.numero || entidadId}.pdf` };
    }

    if (tipo === 'recibo') {
      const emp = this._empleadoDeUsuario(user);
      const recibo = this.reciboRepo.findById(Number(entidadId));
      if (!recibo) throw badRequest('Recibo no encontrado.', 404);
      if (Number(recibo.empleado_id) !== Number(emp.id)) throw badRequest('El recibo no pertenece a tu legajo.', 403);
      const nominaSvc = await import('../../rrhh/services/nominaService.js');
      const { specRecibos, detalleDesdeSnapshotLiquidacion } = await import('../../rrhh/print/rrhhDeclarativo.js');
      const { defaultFirmaElectronicaService } = await import('../../proyectos/services/firmaService.js');
      const { getConfig } = await import('./configService.js');
      let det = nominaSvc.getLiquidacionById(Number(recibo.liquidacion_id));
      if (!det?.liquidacion) throw badRequest('Liquidación no encontrada.', 404);
      if (det.liquidacion.estado === ESTADOS_LIQUIDACION.CONFIRMADA && !det.liquidacion.snapshot_json) {
        nominaSvc.congelarSnapshotLiquidacion(Number(recibo.liquidacion_id));
        det = nominaSvc.getLiquidacionById(Number(recibo.liquidacion_id));
      }
      const snap = detalleDesdeSnapshotLiquidacion(det.liquidacion.snapshot_json, det.liquidacion.estado);
      const detalleFinal = snap || { ...det, estadoActual: det.liquidacion.estado };
      const empCfg2 = getConfig()?.empresa || empCfg;
      const p = detalleFinal.params && Object.keys(detalleFinal.params).length ? detalleFinal.params : nominaSvc.getParametrosPrevisionales();
      const firmas = defaultFirmaElectronicaService.listarFirmas('liquidacion_recibo', Number(recibo.liquidacion_id));
      const spec = specRecibos({ ...detalleFinal, firmas }, empCfg2, { reciboId: Number(recibo.id), params: p });
      return { buffer: renderDocument(spec, empCfg2), filename: `Recibo_${det.liquidacion.periodo || recibo.id}.pdf` };
    }

    const resuelto = await this._resolverDoc(tipo, entidadId);
    if (Number(resuelto.contacto_id || 0) !== cid) {
      throw badRequest('El documento no pertenece a tu contacto.', 403);
    }
    return this.generarPdfDocumento(tipo, entidadId, user?.empresa_id || null);
  }

  listMisProyectos(user) {
    const contactoId = this._contactoIdDeUsuario(user);
    return this.proyectoRepo.query('p')
      .select('p.id, p.codigo, p.nombre, p.tipo, p.estado, p.fecha_inicio, p.fecha_fin_estimada, p.fecha_fin_real')
      .where('p.contacto_id', contactoId)
      .orderBy('p.id', 'DESC')
      .all();
  }

  listMisTareas(user) {
    const contactoId = this._contactoIdDeUsuario(user);
    const uid = Number(user?.id || 0);
    const porContacto = this.tareaRepo.query('t')
      .select('t.id, t.titulo, t.estado, t.prioridad, t.fecha_vencimiento, t.proyecto_id, COALESCE(pr.nombre, \'\') as proyecto_nombre')
      .leftJoin('proyectos', 'pr', 'pr.id', 't.proyecto_id')
      .where('t.contacto_id', contactoId)
      .all();
    const vistos = new Set(porContacto.map(t => Number(t.id)));
    const propias = uid > 0
      ? this.tareaRepo.query('t')
          .select('t.id, t.titulo, t.estado, t.prioridad, t.fecha_vencimiento, t.proyecto_id, COALESCE(pr.nombre, \'\') as proyecto_nombre')
          .leftJoin('proyectos', 'pr', 'pr.id', 't.proyecto_id')
          .where('t.responsable_id', uid)
          .all()
          .filter(t => !vistos.has(Number(t.id)))
      : [];
    return [...porContacto, ...propias].sort((a, b) => String(a.fecha_vencimiento || '9999').localeCompare(String(b.fecha_vencimiento || '9999')));
  }

  listarEnlaces({ entidad_tipo = null, entidad_id = null } = {}) {
    const empresaId = Number(getActiveEmpresaId() || 1) || 1;
    const qb = this.portalRepo.query().where('empresa_id', empresaId).orderBy('id', 'DESC');
    if (entidad_tipo) qb.where('entidad_tipo', String(entidad_tipo));
    if (entidad_id) qb.where('entidad_id', Number(entidad_id));
    return qb.all();
  }

  revocarEnlace(id) {
    const row = this.portalRepo.findById(Number(id));
    if (!row) throw badRequest('Enlace no encontrado.', 404);
    this.portalRepo.update(row.id, { revocado_at: new Date().toISOString() });
    return true;
  }
}

export const defaultPortalService = new PortalService();
export const crearEnlacePortal = (...args) => defaultPortalService.crearEnlace(...args);
export const getPortalPublico = (...args) => defaultPortalService.getPublico(...args);
export const decidirPortal = (...args) => defaultPortalService.decidir(...args);
export const avisarTallerPortal = (...args) => defaultPortalService.avisarTaller(...args);
export const generarPdfPortal = (...args) => defaultPortalService.generarPdfPorToken(...args);
export const listarEnlacesPortal = (...args) => defaultPortalService.listarEnlaces(...args);
export const revocarEnlacePortal = (...args) => defaultPortalService.revocarEnlace(...args);
