import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';
import { getEmpresaConfig } from './configService.js';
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
});

export class PortalService {
  constructor(deps = {}) {
    this.portalRepo = deps.portalRepo || new BaseRepository({ model: MODELS.portal_enlaces });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ model: MODELS.contactos });
    this.presupuestoRepo = deps.presupuestoRepo || new BaseRepository({ model: MODELS.presupuestos });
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
      taller_etapa: resuelto.taller_etapa || null,
      pdf_url: tk.entidad_tipo === 'taller_etapa' ? '' : `/api/portal/public/${tk.token}/pdf`,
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
    if (tk.entidad_tipo !== 'taller_etapa') throw badRequest('Este enlace no admite aviso de terminación.');
    if (tk.decision === 'terminada') throw badRequest('Esta etapa ya avisó su terminación.', 409);
    const cantidadPresentada = Math.max(0, Number(b.cantidad_presentada ?? b.cantidad_producida) || 0);
    const cantidadMerma = Math.max(0, Number(b.cantidad_merma) || 0);
    const cantidadRechazada = Math.max(0, Number(b.cantidad_rechazada) || 0);
    const notas = String(b.notas || '').trim().slice(0, 1000);
    const { defaultProduccionService } = await import('../../mrp/services/produccionService.js');
    const res = defaultProduccionService.avisarEtapaTaller({
      contactoId: tk.contacto_id,
      etapaId: tk.entidad_id,
      b: { cantidad_presentada: cantidadPresentada, cantidad_merma: cantidadMerma, cantidad_rechazada: cantidadRechazada, notas },
      user: null,
    });
    if (res === false) throw badRequest('Etapa no encontrada.', 404);
    const hash = crypto.createHash('sha256').update(JSON.stringify({
      etapa_id: tk.entidad_id,
      cantidad_presentada: cantidadPresentada,
      cantidad_merma: cantidadMerma,
      cantidad_rechazada: cantidadRechazada,
      notas,
    })).digest('hex');
    const at = new Date().toISOString();
    this.portalRepo.update(tk.id, {
      decision: 'terminada',
      decision_nombre: String(b.nombre || '').trim().slice(0, 240),
      decision_email: String(b.email || '').trim().slice(0, 240),
      decision_hash: hash,
      decision_at: at,
      decision_ip: String(ip || '').slice(0, 64),
    });
    return { ok: true, decision: 'terminada', decision_at: at, decision_hash: hash };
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
