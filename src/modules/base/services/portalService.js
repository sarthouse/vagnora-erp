import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';
import { getEmpresaConfig, getAdjuntoMaxBytes } from './configService.js';
import { sanitizeRichHtml } from '../../../core/sanitize.js';
import { ESTADOS_COBRO, ESTADOS_LIQUIDACION, ESTADOS_MAIL, ESTADOS_PAGO, ESTADOS_TAREA, ESTADOS_PEDIDO, ESTADOS_VENTA } from '../../../core/stateMachine.js';
import { TIPOS_OPERACION_STOCK, CARACTERES_DOCUMENTO } from '../../../core/stateMachine.js';
import { renderDocument } from '../../../core/print/declarative.js';
import { TIPOS_AUSENCIA } from '../../../../public/lib/ssotConstants.js';
import { domainBus } from '../../../core/eventBus.js';
import { registerDomainSubscribers } from '../../domainEvents.js';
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
    this.adjuntoRepo = deps.adjuntoRepo || new BaseRepository({ model: MODELS.adjuntos });
    this.usuarioRepo = deps.usuarioRepo || new BaseRepository({ model: MODELS.usuarios });
    this.pedidoRepo = deps.pedidoRepo || new BaseRepository({ model: MODELS.requerimientos });
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ model: MODELS.ventas });
    this.pedidoLineaRepo = deps.pedidoLineaRepo || new BaseRepository({ model: MODELS.requerimiento_lineas });
    this.casoRepo = deps.casoRepo || new BaseRepository({ model: MODELS.casos });
    this.anticipoRepo = deps.anticipoRepo || new BaseRepository({ model: MODELS.rrhh_anticipos });
    this.plantillaRepo = deps.plantillaRepo || new BaseRepository({ model: MODELS.producto_plantillas });
    this.productoRepo = deps.productoRepo || new BaseRepository({ model: MODELS.productos });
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
          pdf_url: `/api/portal/public/__TOKEN__/pdf/venta/${encodeURIComponent(v.numero || v.id)}`,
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
            pdf_url: `/api/portal/public/__TOKEN__/pdf/compra/${encodeURIComponent(c.numero || c.id)}`,
          })),
          ...ocs.map(o => ({
            tipo: 'orden_compra', id: o.id,
            numero: o.numero || `#${o.id}`, fecha: o.fecha || '', estado: o.estado || '',
            total: Number(o.total_estimado || 0), moneda: 'ARS',
            pdf_url: `/api/portal/public/__TOKEN__/pdf/orden_compra/${encodeURIComponent(o.numero || o.id)}`,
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
    if (tipo === 'adjunto') {
      const adj = this.adjuntoRepo.findById(numId);
      if (!adj) throw badRequest('Archivo no encontrado.', 404);
      return {
        tipo, id: numId, detalle: adj, doc: adj,
        titulo: adj.nombre_original || `Archivo #${numId}`,
        numero: '', fecha: '', estado: '', total: null, moneda: 'ARS',
        contacto_id: null, contacto_nombre: '',
        lineas: [],
        documentos: [{ tipo: 'adjunto', id: numId, numero: adj.nombre_original || '', fecha: '', estado: '', download_url: `/api/portal/public/__TOKEN__/descargar` }],
      };
    }
    throw badRequest(`Tipo de documento no habilitado para el portal: ${tipo}`);
  }

  /**
   * Link compartido con vencimiento para un adjunto (§38): token de portal
   * (portal_enlaces) con expiración y revocación; la descarga pública
   * valida el token y cuenta los accesos como el resto del portal.
   */
  crearEnlaceAdjunto(adjuntoId, { dias_validez = 30 } = {}, user = null) {
    const adj = this.adjuntoRepo.findById(Number(adjuntoId));
    if (!adj) throw badRequest('Archivo no encontrado.', 404);
    const dias = Math.min(Math.max(Number(dias_validez) || 30, 1), 90);
    const expiraAt = new Date(Date.now() + dias * 86400000).toISOString();
    const token = crypto.randomBytes(24).toString('hex');
    const id = this.portalRepo.create({
      token,
      entidad_tipo: 'adjunto',
      entidad_id: adj.id,
      contacto_id: null,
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
    return { id, token, url: `/portal/${token}`, expira_at: expiraAt, entidad_tipo: 'adjunto', entidad_id: adj.id };
  }

  async resolverDescargaAdjunto(token) {
    const tk = this._validarToken(token);
    if (tk.entidad_tipo !== 'adjunto') throw badRequest('Este enlace no es de descarga de archivo.', 404);
    const { getAdjunto } = await import('./metaService.js');
    const adj = getAdjunto(Number(tk.entidad_id));
    if (!adj) throw badRequest('Archivo no encontrado.', 404);
    return { enlace: tk, adjunto: adj };
  }

  /**
   * Versión síncrona para avisos automáticos (asignación de taller a etapa):
   * reutiliza el token vigente de ese taller para la etapa o crea uno nuevo.
   */
  crearEnlaceTallerEtapaSincrono(etapaId, contactoId, user = null) {
    const etapaIdNum = Number(etapaId);
    if (!etapaIdNum) return null;
    const contactoIdNum = Number(contactoId) || null;
    const ahoraIso = new Date().toISOString();
    const vigente = this.portalRepo.query()
      .where('entidad_tipo', 'taller_etapa')
      .where('entidad_id', etapaIdNum)
      .all()
      .find((tk) => !tk.revocado_at && (!tk.expira_at || tk.expira_at > ahoraIso) && Number(tk.contacto_id || 0) === Number(contactoIdNum || 0));
    if (vigente) {
      return { id: vigente.id, token: vigente.token, url: `/portal/${vigente.token}`, expira_at: vigente.expira_at };
    }
    const token = crypto.randomBytes(24).toString('hex');
    const expiraAt = new Date(Date.now() + 30 * 86400000).toISOString();
    const id = this.portalRepo.create({
      token,
      entidad_tipo: 'taller_etapa',
      entidad_id: etapaIdNum,
      contacto_id: contactoIdNum,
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
    return { id, token, url: `/portal/${token}`, expira_at: expiraAt };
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

  async _dbQuerySuffix() {
    try {
      const { getCurrentDbName } = await import('../../../db.js');
      const name = getCurrentDbName();
      return name ? `?db=${encodeURIComponent(name)}` : '';
    } catch { return ''; }
  }

  async getPublico(token, { dbName = null } = {}) {
    const tk = this._validarToken(token);
    const resuelto = await this._resolverDoc(tk.entidad_tipo, tk.entidad_id);
    const dbSuffix = dbName ? `?db=${encodeURIComponent(dbName)}` : await this._dbQuerySuffix();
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
        pdf_url: d.pdf_url ? d.pdf_url.replace('__TOKEN__', tk.token) + dbSuffix : '',
        download_url: d.download_url ? d.download_url.replace('__TOKEN__', tk.token) + dbSuffix : '',
      })),
      taller_etapas: resuelto.taller_trabajos?.etapas || null,
      taller_etapa: resuelto.taller_etapa || null,
      pdf_url: (tk.entidad_tipo === 'adjunto' || tk.entidad_tipo === 'taller_etapa' || PORTALES_POR_CONTACTO.has(tk.entidad_tipo)) ? '' : `/api/portal/public/${tk.token}/pdf${dbSuffix}`,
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
    registerDomainSubscribers();
    domainBus.emit('presupuesto.decision', {
      decision,
      presupuesto_id: Number(tk.entidad_id),
      numero: resuelto.numero || '',
      total: Number(resuelto.total || 0),
      nombre,
      user: null,
    });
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

  /** Resuelve un documento por id interno o por número visible, siempre del contacto dado. */
  async _resolverDocPorRef(tipo, ref, contactoId) {
    const tryId = async () => {
      try {
        const r = await this._resolverDoc(tipo, ref);
        if (r && Number(r.contacto_id || 0) === Number(contactoId)) return r;
      } catch { /* puede ser un número visible */ }
      return null;
    };
    const porId = await tryId();
    if (porId) return porId;
    const texto = String(ref || '').trim();
    if (!texto) return null;
    let encontrados = [];
    if (tipo === 'venta') {
      const { listVentas } = await import('../../ventas/services/ventaService.js');
      const rows = listVentas({ contacto_id: contactoId, incluir_archivadas: true });
      encontrados = (Array.isArray(rows) ? rows : (rows?.items || [])).filter(v => String(v.numero || '') === texto);
    } else if (tipo === 'compra') {
      const { listCompras } = await import('../../compras/services/compraService.js');
      const rows = listCompras({ contacto_id: contactoId, incluir_archivadas: true });
      encontrados = (Array.isArray(rows) ? rows : (rows?.items || [])).filter(c => String(c.numero || '') === texto);
    } else if (tipo === 'orden_compra') {
      const { listOrdenesCompra } = await import('../../compras/services/ordenCompraService.js');
      encontrados = (listOrdenesCompra({ proveedor_id: contactoId }) || []).filter(o => String(o.numero || '') === texto);
    }
    if (encontrados.length !== 1) return null;
    return this._resolverDoc(tipo, encontrados[0].id);
  }

  /** PDF de un documento dentro de un portal por contacto (mismo contacto del enlace). */
  async generarPdfDocumentoPorToken(token, tipo, ref) {
    const tk = this._validarToken(token, { registrarAcceso: false });
    if (!PORTALES_POR_CONTACTO.has(tk.entidad_tipo)) throw badRequest('Este enlace no lista documentos.');
    const resuelto = await this._resolverDocPorRef(tipo, ref, tk.contacto_id);
    if (!resuelto) throw badRequest('Documento no encontrado para este enlace.', 404);
    return this.generarPdfDocumento(tipo, resuelto.id, tk.empresa_id);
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

  _assertPortalPermiso(user) {
    const perms = user?.permisos || [];
    if (user?.es_admin || perms.includes('*') || perms.includes('portal.acceder')) return;
    throw badRequest('Tu grupo no tiene acceso al portal.', 403);
  }

  /**
   * Contacto vinculado al usuario, con auto-vinculación: si el usuario no
   * tiene contacto, se reutiliza el existente por email (o CUIT) o se crea
   * la ficha persona con los datos de la sesión. Nadie debería necesitar
   * pedirle a un administrador que lo vincule a mano.
   */
  _asegurarContactoDeUsuario(user) {
    this._assertPortalPermiso(user);
    const cid = Number(user?.contacto_id || 0);
    if (cid) return cid;
    const emailNorm = String(user?.email || '').trim().toLowerCase();
    const cuitDigits = String(user?.cuit || '').replace(/\D/g, '');
    let contactoId = null;
    if (emailNorm || cuitDigits) {
      const match = this.contactoRepo.query().select('id', 'email', 'cuit').all()
        .find(c => (emailNorm && String(c.email || '').trim().toLowerCase() === emailNorm)
          || (cuitDigits && String(c.cuit || '').replace(/\D/g, '') === cuitDigits));
      if (match) contactoId = Number(match.id);
    }
    if (!contactoId) {
      const nombreAuto = String(user?.nombre || user?.username || '').trim();
      if (!nombreAuto) {
        throw badRequest('Tu usuario no está vinculado a un contacto. Pedile al administrador que lo vincule.', 403);
      }
      contactoId = this.contactoRepo.create({
        nombre: nombreAuto,
        email: String(user?.email || '').trim(),
        cuit: String(user?.cuit || '').trim(),
        tipo_documento: cuitDigits ? 'CUIL' : 'DNI',
        direccion: '',
      });
    }
    if (user?.id) this.usuarioRepo.update(Number(user.id), { contacto_id: contactoId }, user);
    user.contacto_id = contactoId;
    return contactoId;
  }

  _contactoIdDeUsuario(user) {
    return this._asegurarContactoDeUsuario(user);
  }

  async resumenContactoAutenticado(user) {
    const contactoId = this._asegurarContactoDeUsuario(user);
    const contacto = this.contactoRepo.findById(contactoId);
    if (!contacto) return { vinculado: false };
    const resumen = {
      vinculado: true,
      fichajes_habilitados: Number(getEmpresaConfig()?.fichajes_habilitados ?? 1) === 1,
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
    resumen.contacto.es_empleado = Boolean(emp);
    if (emp) {
      const nominaSvc = (await import('../../rrhh/services/nominaService.js')).defaultNominaService;
      const detalle = nominaSvc.getEmpleadoDetalle(emp.id);
      resumen.liquidaciones = (detalle?.recibos || []).map(r => this._reciboLight(r, nominaSvc));
      resumen.licencias = detalle?.licencias || [];
      resumen.anticipos = this.anticipoRepo.query().where('empleado_id', emp.id).orderBy('fecha', 'DESC').orderBy('id', 'DESC').all();
    }
    return resumen;
  }

  getMiContacto(user) {
    const contactoId = this._contactoIdDeUsuario(user);
    const contacto = this.contactoRepo.findById(contactoId);
    if (!contacto) throw badRequest('Contacto no encontrado.', 404);
    return { ...contacto, es_empleado: Boolean(this._empleadoSiExiste(user)) ? 1 : 0 };
  }

  actualizarMiContacto(user, b = {}) {
    const contactoId = this._contactoIdDeUsuario(user);
    const actual = this.contactoRepo.findById(contactoId);
    if (!actual) throw badRequest('Contacto no encontrado.', 404);
    // Lista blanca de campos auto-editables: nunca datos fiscales ni roles.
    const editables = ['nombre', 'razon_social', 'categoria', 'imagen_url', 'direccion', 'direccion_fiscal', 'localidad', 'provincia', 'codigo_postal', 'pais', 'telefono', 'email', 'contacto_nombre', 'observaciones', 'web', 'banco', 'cbu_cvu', 'alias', 'titular_cuenta'];
    const patch = {};
    for (const campo of editables) {
      if (b[campo] !== undefined) patch[campo] = String(b[campo] || '').trim();
    }
    if (patch.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch.email)) {
      throw badRequest('El email cargado no es válido.');
    }
    if (Object.keys(patch).length) this.contactoRepo.update(contactoId, patch, user);
    // Espejo hacia la cuenta: nombre y email de la persona son los mismos en
    // el usuario de acceso (recupero y nombre visible), para que no diverjan.
    const parcheUsuario = {};
    if (patch.nombre !== undefined) parcheUsuario.nombre = patch.nombre;
    if (patch.email !== undefined) parcheUsuario.email = patch.email;
    if (Object.keys(parcheUsuario).length) {
      for (const u of this.usuarioRepo.query().where('contacto_id', Number(contactoId)).all()) {
        this.usuarioRepo.update(Number(u.id), parcheUsuario, user);
      }
    }
    return this.contactoRepo.findById(contactoId);
  }

  _empleadoSiExiste(user) {
    const cid = Number(user?.contacto_id || 0);
    if (!cid) return null;
    const porContacto = this.empleadoRepo.query().where('contacto_id', cid).get();
    if (porContacto && Number(porContacto.activo) !== 0 && !String(porContacto.fecha_baja || '').trim()) return porContacto;
    if (porContacto) return null;
    // Legajos históricos sin contacto: se enlazan por CUIL contra la ficha.
    const contacto = this.contactoRepo.findById(cid);
    const cuitDigits = String(contacto?.cuit || '').replace(/\D/g, '');
    if (!cuitDigits) return null;
    const porCuil = this.empleadoRepo.query().select('id', 'cuil', 'contacto_id').all()
      .find(e => String(e.cuil || '').replace(/\D/g, '') === cuitDigits);
    if (!porCuil) return null;
    if (Number(porCuil.activo) === 0 || String(porCuil.fecha_baja || '').trim()) return null;
    this.empleadoRepo.update(porCuil.id, { contacto_id: cid }, user);
    return this.empleadoRepo.findById(porCuil.id);
  }

  _empleadoDeUsuario(user) {
    this._contactoIdDeUsuario(user);
    const emp = this._empleadoSiExiste(user);
    if (!emp) throw badRequest('Tu contacto no está vinculado a un legajo de empleado.', 403);
    return emp;
  }

  _reciboLight(r, nominaSvc = null) {
    let firmaEstado = 'Pendiente';
    try { if (nominaSvc?.estadoFirmaRecibo) firmaEstado = nominaSvc.estadoFirmaRecibo(r.id); } catch { firmaEstado = 'Pendiente'; }
    return {
      firma_estado: firmaEstado,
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
      .map(c => ({ ...c, tipo: 'cobro', pdf_url: `/api/portal-auth/pdf/cobro/${encodeURIComponent(c.numero || c.id)}` }));
  }

  listMisPagos(user) {
    const cid = this._contactoIdDeUsuario(user);
    return this.pagoRepo.query()
      .select('id, numero, fecha, contacto_id, compra_id, concepto, metodo, monto, moneda, estado')
      .where('contacto_id', cid)
      .orderBy('fecha', 'DESC').orderBy('id', 'DESC')
      .all()
      .map(c => ({ ...c, tipo: 'pago', pdf_url: `/api/portal-auth/pdf/pago/${encodeURIComponent(c.numero || c.id)}` }));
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
      codigo_seguimiento: o.codigo_seguimiento || '',
      metodo_envio_nombre: o.metodo_envio_nombre || '',
      envio: o.envio || '',
      pdf_url: `/api/portal-auth/pdf/operacion_stock/${encodeURIComponent(o.numero || o.id)}`,
    }));
  }

  _estadoClientePedido(estado) {
    const mapa = {
      [ESTADOS_PEDIDO.SOLICITADO]: 'En revisión',
      [ESTADOS_PEDIDO.BORRADOR]: 'En preparación',
      [ESTADOS_PEDIDO.CONFIRMADO]: 'Confirmado',
      [ESTADOS_PEDIDO.EN_PRODUCCION]: 'En taller',
      [ESTADOS_PEDIDO.ENTREGA_PARCIAL]: 'Entrega parcial',
      [ESTADOS_PEDIDO.ENTREGADO]: 'Entregado',
      [ESTADOS_PEDIDO.CANCELADO]: 'Cancelado',
    };
    return mapa[estado] || 'En revisión';
  }

  _pedidoLight(pedido) {
    if (!pedido) return null;
    const lineas = this.pedidoLineaRepo.query().where('requerimiento_id', pedido.id).all();
    const plantilla = pedido.plantilla_id ? this.plantillaRepo.findById(Number(pedido.plantilla_id)) : null;
    return {
      id: pedido.id,
      numero: pedido.requerimiento,
      fecha: pedido.fecha || '',
      fecha_est: pedido.fecha_est || '',
      estado: pedido.estado || '',
      estado_cliente: this._estadoClientePedido(pedido.estado),
      plantilla_id: pedido.plantilla_id || null,
      plantilla_nombre: plantilla?.nombre || '',
      observaciones: pedido.observaciones || '',
      items_count: lineas.length,
      cantidad_total: lineas.reduce((a, l) => a + Number(l.cantidad || 0), 0),
      lineas: (() => {
        const prodIds = [...new Set(lineas.map((l) => Number(l.producto_id)).filter(Boolean))];
        const prodPorId = new Map(
          (prodIds.length ? this.productoRepo.query().whereIn('id', prodIds).all() : [])
            .map((prod) => [Number(prod.id), prod]),
        );
        return lineas.map((l) => {
          const prod = l.producto_id ? prodPorId.get(Number(l.producto_id)) : null;
          return { producto_id: l.producto_id, nombre: prod?.nombre || '', sku: prod?.sku || '', cantidad: Number(l.cantidad || 0) };
        });
      })(),
    };
  }

  listMisPedidos(user) {
    const cid = this._contactoIdDeUsuario(user);
    return this.pedidoRepo.query()
      .where('contacto_id', cid)
      .orderBy('id', 'DESC')
      .all()
      .map((p) => this._pedidoLight(p));
  }

  async crearMiPedido(user, b = {}) {
    const cid = this._contactoIdDeUsuario(user);
    const plantillaId = Number(b.plantilla_id || 0);
    if (!plantillaId) throw badRequest('Elegí un modelo para tu pedido.');
    const plantilla = this.plantillaRepo.findById(plantillaId);
    if (!plantilla || Number(plantilla.se_fabrica) !== 1) {
      throw badRequest('El modelo elegido no está habilitado para fabricar pedidos.');
    }
    const lineasCrudas = Array.isArray(b.lineas) ? b.lineas : [];
    const lineas = [];
    for (const l of lineasCrudas) {
      const productoId = Number(l?.producto_id || 0);
      const cantidad = Number(l?.cantidad || 0);
      if (!productoId) continue;
      if (!(cantidad > 0)) throw badRequest('Las cantidades del pedido deben ser mayores a cero.');
      const prod = this.productoRepo.findById(productoId);
      if (!prod || Number(prod.plantilla_id) !== plantillaId) {
        throw badRequest(`El producto #${productoId} no pertenece al modelo elegido.`);
      }
      lineas.push({ producto_id: productoId, cantidad });
    }
    if (!lineas.length) throw badRequest('Cargá al menos una cantidad mayor a cero.');

    const { defaultRequerimientoService: defaultPedidoService } = await import('../../mrp/services/requerimientoService.js');
    const creado = defaultPedidoService.createRequerimiento({
      fecha_est: b.fecha_est || undefined,
      estado: ESTADOS_PEDIDO.SOLICITADO,
      contacto_id: cid,
      plantilla_id: plantillaId,
      observaciones: String(b.observaciones || '').trim().slice(0, 500),
      lineas,
    });
    return this._pedidoLight(this.pedidoRepo.findById(creado.id));
  }

  async listMisRemitos(user) {
    const ops = await this.listMisOperacionesStock(user);
    const etiquetas = {
      entrega: 'Entrega',
      recepcion: 'Recepción',
      recepcion_compra: 'Recepción de compra',
      traslado: 'Traslado',
      remito_taller: 'Remito a taller',
    };
    return (ops || [])
      .filter((o) => o.tipo !== TIPOS_OPERACION_STOCK.AJUSTE)
      .map((o) => ({ ...o, etiqueta: etiquetas[o.tipo] || o.tipo || 'Operación' }));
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
    return (detalle?.recibos || []).map(r => this._reciboLight(r, nominaSvc));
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
    const tiposPermitidos = new Set(Object.values(TIPOS_AUSENCIA).filter(t => ![TIPOS_AUSENCIA.AUSENCIA_INJUSTIFICADA, TIPOS_AUSENCIA.ACCIDENTE_TRABAJO, TIPOS_AUSENCIA.ENFERMEDAD_PROFESIONAL].includes(t)));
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

  async listMisAnticipos(user) {
    const emp = this._empleadoDeUsuario(user);
    return this.anticipoRepo.query()
      .where('empleado_id', emp.id)
      .orderBy('fecha', 'DESC')
      .orderBy('id', 'DESC')
      .all();
  }

  _casoLight(c, { listNotasFn = null } = {}) {
    let comentarios = [];
    try {
      if (listNotasFn) {
        comentarios = (listNotasFn('caso', c.id) || []).map(n => ({
          id: n.id, contenido: n.contenido, autor_nombre: n.autor_nombre || '', creado_en: n.creado_en || n.created_at || '',
        }));
      }
    } catch { comentarios = []; }
    return {
      id: c.id, numero: c.numero, tipo: c.tipo, titulo: c.titulo, descripcion: c.descripcion,
      estado: c.estado, prioridad: c.prioridad, resolucion: c.resolucion || '',
      fecha_compromiso: c.fecha_compromiso || '', creado_en: c.creado_en || '',
      comentarios,
    };
  }

  async listMisCasos(user) {
    const cid = this._contactoIdDeUsuario(user);
    const { defaultCasoService } = await import('../../casos/services/casoService.js');
    const { listNotas } = await import('./metaService.js');
    const casos = defaultCasoService.listCasos({ contacto_id: cid });
    return (casos || []).map(c => this._casoLight(c, { listNotasFn: listNotas }));
  }

  async crearMiCaso(user, b = {}) {
    const cid = this._contactoIdDeUsuario(user);
    const { defaultCasoService } = await import('../../casos/services/casoService.js');
    if (b.venta_id) {
      const { defaultVentaService } = await import('../../ventas/services/ventaService.js');
      const venta = defaultVentaService.getVentaById(Number(b.venta_id))?.venta;
      if (!venta || Number(venta.contacto_id) !== Number(cid)) throw badRequest('La venta indicada no pertenece a tu cuenta.');
    }
    const caso = defaultCasoService.createCaso({
      tipo: String(b.tipo || 'soporte'),
      prioridad: String(b.prioridad || 'media'),
      titulo: String(b.titulo || '').trim(),
      descripcion: String(b.descripcion || '').trim(),
      contacto_id: cid,
      venta_id: b.venta_id ? Number(b.venta_id) : null,
    }, user);
    return this._casoLight(caso);
  }

  async comentarMiCaso(user, casoId, b = {}) {
    const cid = this._contactoIdDeUsuario(user);
    const caso = this.casoRepo.findById(Number(casoId));
    if (!caso || Number(caso.contacto_id) !== Number(cid)) throw badRequest('Caso no encontrado.', 404);
    const contenido = String(b.contenido || b.comentario || '').trim();
    if (!contenido) throw badRequest('El comentario no puede estar vacío.');
    const { addNota, listNotas } = await import('./metaService.js');
    addNota({ tipo: 'caso', id: caso.id, contenido, user });
    return this._casoLight(caso, { listNotasFn: listNotas });
  }

  async listMisPresupuestos(user) {
    const cid = this._contactoIdDeUsuario(user);
    const rows = this.ventaRepo.query().where('contacto_id', cid).where('estado', ESTADOS_VENTA.PRESUPUESTO).orderBy('id', 'DESC').all();
    return rows.map((v) => ({
      id: v.id, numero: v.numero || `#${v.id}`, fecha: v.fecha || '', estado: v.estado || '',
      total: v.total || 0, observaciones: v.observaciones || '',
    }));
  }

  /**
   * §5 Fase 2: el cliente pide un presupuesto desde el portal. Siempre
   * acotado al contacto de la sesión; nace como venta en estado Presupuesto
   * (borrador) con los precios que resuelve createVenta (lista del cliente).
   */
  async solicitarPresupuestoDesdePortal(user, b = {}) {
    const cid = this._contactoIdDeUsuario(user);
    const items = Array.isArray(b.items) ? b.items.filter((it) => it && Number(it.producto_id) > 0 && Number(it.cantidad || 0) > 0) : [];
    if (!items.length && !String(b.notas || b.observaciones || '').trim()) throw badRequest('Indicá al menos un ítem o describí lo que necesitás cotizar.');
    const { createVenta } = await import('../../ventas/services/ventaService.js');
    const id = createVenta({
      contacto_id: cid,
      caracter: CARACTERES_DOCUMENTO.INTERNO,
      tipo_comprobante: 'FX',
      estado: ESTADOS_VENTA.PRESUPUESTO,
      fecha: String(b.fecha || new Date().toISOString().slice(0, 10)).slice(0, 10),
      observaciones: String(b.notas || b.observaciones || '').trim(),
      lineas: items.map((it) => ({
        producto_id: Number(it.producto_id),
        cantidad: Number(it.cantidad || 1),
      })),
    }, user);
    return { id, estado: ESTADOS_VENTA.PRESUPUESTO };
  }

  async ficharSelf(user, b = {}) {
    const emp = this._empleadoDeUsuario(user);
    const { ficharEmpleado } = await import('../../rrhh/services/nominaService.js');
    return ficharEmpleado(emp.id, { tipo: b.tipo || 'entrada', origen: 'portal', notas: b.notas || '' }, user);
  }

  async listMisFichajes(user, { desde = null, hasta = null } = {}) {
    const emp = this._empleadoDeUsuario(user);
    const { listFichajesEmpleado } = await import('../../rrhh/services/nominaService.js');
    return listFichajesEmpleado(emp.id, { desde, hasta });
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
      // La referencia puede ser el número visible o el id interno.
      if (!/^\d+$/.test(String(entidadId))) {
        const repoBusqueda = tipo === 'cobro' ? this.cobroRepo : this.pagoRepo;
        const porNumero = repoBusqueda.query().where('contacto_id', cid).where('numero', String(entidadId)).get();
        if (!porNumero) throw badRequest('Documento no encontrado.', 404);
        entidadId = porNumero.id;
      }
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
      let recibo = (/^\d+$/.test(String(entidadId)) && String(entidadId).length > 4)
        ? this.reciboRepo.query().where('empleado_id', emp.id).where('id', Number(entidadId)).get()
        : null;
      if (!recibo) {
        // Referencia limpia: período de la liquidación (2026-12).
        recibo = this.reciboRepo.query('r')
          .select('r.*')
          .innerJoin('liquidaciones_sueldos', 'l', 'l.id', 'r.liquidacion_id')
          .where('r.empleado_id', emp.id)
          .where('l.periodo', String(entidadId))
          .orderBy('r.id', 'DESC')
          .get();
      }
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

    const resuelto = await this._resolverDocPorRef(tipo, entidadId, cid);
    if (!resuelto) throw badRequest('Documento no encontrado.', 404);
    return this.generarPdfDocumento(tipo, resuelto.id, user?.empresa_id || null);
  }

  async _cuentaCorrienteDeContacto(contactoId) {
    const { listVentas } = await import('../../ventas/services/ventaService.js');
    const { listCompras } = await import('../../compras/services/compraService.js');
    const tesSvc = await import('../../tesoreria/services/tesoreriaService.js');
    const { buildCuentaCorrienteMovimientos } = await import('../../tesoreria/print/cuentaCorrienteDeclarativo.js');
    const ventas = listVentas({ contacto_id: contactoId }) || [];
    const compras = listCompras({ contacto_id: contactoId }) || [];
    const cobros = tesSvc.listCobros({ contacto_id: contactoId }) || [];
    const pagos = tesSvc.listPagos({ contacto_id: contactoId }) || [];
    return buildCuentaCorrienteMovimientos({
      ventas: Array.isArray(ventas) ? ventas : (ventas?.items || []),
      compras: Array.isArray(compras) ? compras : (compras?.items || []),
      cobros: Array.isArray(cobros) ? cobros : (cobros?.items || []),
      pagos: Array.isArray(pagos) ? pagos : (pagos?.items || []),
    });
  }

  async miCuentaCorriente(user) {
    const contactoId = this._contactoIdDeUsuario(user);
    const { movsCliente, movsProveedor } = await this._cuentaCorrienteDeContacto(contactoId);
    return {
      movsCliente,
      movsProveedor,
      saldoCliente: movsCliente.length ? movsCliente[movsCliente.length - 1].saldo : 0,
      saldoProveedor: movsProveedor.length ? movsProveedor[movsProveedor.length - 1].saldo : 0,
    };
  }

  async generarPdfCuentaCorriente(user) {
    const contactoId = this._contactoIdDeUsuario(user);
    const contacto = this.contactoRepo.findById(contactoId);
    if (!contacto) throw badRequest('Contacto no encontrado.', 404);
    const { specCuentaCorriente } = await import('../../tesoreria/print/cuentaCorrienteDeclarativo.js');
    const { renderDocument } = await import('../../../core/print/declarative.js');
    const { movsCliente, movsProveedor } = await this._cuentaCorrienteDeContacto(contactoId);
    const empCfg = getEmpresaConfig(user?.empresa_id || null) || {};
    const spec = specCuentaCorriente({
      contacto,
      movsCliente,
      movsProveedor,
      saldoCliente: movsCliente.length ? movsCliente[movsCliente.length - 1].saldo : 0,
      saldoProveedor: movsProveedor.length ? movsProveedor[movsProveedor.length - 1].saldo : 0,
    }, empCfg);
    return {
      buffer: renderDocument(spec, empCfg),
      filename: `CuentaCorriente_${String(contacto.nombre || contactoId).replace(/[^a-zA-Z0-9_.-]+/g, '_')}.pdf`,
    };
  }

  async listMisArchivos(user) {
    const cid = this._contactoIdDeUsuario(user);
    const adjuntoLight = (a, origen) => ({
      id: a.id,
      nombre: a.nombre_original || a.nombre || 'archivo',
      mime_type: a.mime_type || '',
      tamano: Number(a.tamano || 0),
      entidad_tipo: a.entidad_tipo,
      entidad_id: a.entidad_id,
      origen,
      created_at: a.created_at || '',
    });
    const directos = this.adjuntoRepo.query()
      .select('id, entidad_tipo, entidad_id, nombre_original, mime_type, tamano, created_at')
      .where('entidad_tipo', 'contacto')
      .where('entidad_id', cid)
      .all()
      .map(a => adjuntoLight(a, 'Mi ficha'));

    const carpetas = this.carpetaRepo.query().select('id, nombre').where('contacto_id', cid).all();
    const deCarpetas = carpetas.length
      ? this.adjuntoRepo.query()
          .select('id, entidad_tipo, entidad_id, nombre_original, mime_type, tamano, created_at')
          .where('entidad_tipo', 'carpeta')
          .whereIn('entidad_id', carpetas.map(c => c.id))
          .all()
          .map(a => adjuntoLight(a, `Carpeta: ${carpetas.find(c => Number(c.id) === Number(a.entidad_id))?.nombre || ''}`))
      : [];

    const proyectos = this.proyectoRepo.query().select('id, codigo, nombre').where('contacto_id', cid).all();
    const deProyectos = proyectos.length
      ? this.adjuntoRepo.query()
          .select('id, entidad_tipo, entidad_id, nombre_original, mime_type, tamano, created_at')
          .where('entidad_tipo', 'proyecto')
          .whereIn('entidad_id', proyectos.map(p => p.id))
          .all()
          .map(a => adjuntoLight(a, `Proyecto: ${proyectos.find(p => Number(p.id) === Number(a.entidad_id))?.nombre || ''}`))
      : [];

    return [...directos, ...deCarpetas, ...deProyectos].sort((a, b) => Number(b.id) - Number(a.id));
  }

  async descargarArchivoAutenticado(user, adjuntoId) {
    const archivos = await this.listMisArchivos(user);
    if (!archivos.some(a => Number(a.id) === Number(adjuntoId))) {
      throw badRequest('El archivo no pertenece a tu contacto.', 403);
    }
    const { getAdjunto } = await import('./metaService.js');
    const adj = getAdjunto(Number(adjuntoId));
    if (!adj?.fullPath) throw badRequest('Archivo no encontrado.', 404);
    return adj;
  }

  _tareaPropia(user, tareaId) {
    const cid = this._contactoIdDeUsuario(user);
    const tarea = this.tareaRepo.findById(Number(tareaId));
    if (!tarea) throw badRequest('Tarea no encontrada.', 404);
    const esMia = Number(tarea.contacto_id || 0) === cid || Number(tarea.responsable_id || 0) === Number(user?.id || 0);
    if (!esMia) throw badRequest('La tarea no pertenece a tu contacto.', 403);
    return tarea;
  }

  getMiTarea(user, tareaId) {
    const tarea = this._tareaPropia(user, tareaId);
    const proyecto = tarea.proyecto_id ? this.proyectoRepo.findById(Number(tarea.proyecto_id)) : null;
    return { ...tarea, proyecto_nombre: proyecto?.nombre || '' };
  }

  _payloadTareaPortal(user, b = {}, actual = null) {
    const cid = this._contactoIdDeUsuario(user);
    const estadosValidos = new Set(Object.values(ESTADOS_TAREA));
    const prioridadesValidas = new Set(['Baja', 'Media', 'Alta', 'Urgente']);
    const payload = {};
    if (!actual || b.titulo !== undefined) {
      const titulo = String(b.titulo ?? actual?.titulo ?? '').trim();
      if (!titulo) throw badRequest('El título de la tarea es obligatorio.');
      payload.titulo = titulo;
    }
    if (b.descripcion !== undefined || !actual) payload.descripcion = sanitizeRichHtml(String(b.descripcion || ''));
    if (b.estado !== undefined) {
      if (!estadosValidos.has(b.estado)) throw badRequest(`Estado de tarea no válido: ${b.estado}.`);
      payload.estado = b.estado;
    } else if (!actual) payload.estado = ESTADOS_TAREA.PENDIENTE;
    if (b.prioridad !== undefined) {
      if (!prioridadesValidas.has(b.prioridad)) throw badRequest(`Prioridad no válida: ${b.prioridad}.`);
      payload.prioridad = b.prioridad;
    } else if (!actual) payload.prioridad = 'Media';
    if (b.fecha_inicio !== undefined || !actual) payload.fecha_inicio = String(b.fecha_inicio || '').trim();
    if (b.fecha_vencimiento !== undefined || !actual) payload.fecha_vencimiento = String(b.fecha_vencimiento || '').trim();
    if (b.proyecto_id !== undefined || !actual) {
      const pid = b.proyecto_id ? Number(b.proyecto_id) : null;
      if (pid) {
        const proy = this.proyectoRepo.findById(pid);
        if (!proy) throw badRequest('Proyecto no encontrado.', 404);
        if (Number(proy.contacto_id || 0) !== cid && Number(proy.responsable_id || 0) !== Number(user?.id || 0)) {
          throw badRequest('El proyecto no pertenece a tu contacto.', 403);
        }
      }
      payload.proyecto_id = pid;
    }
    return payload;
  }

  crearMiTarea(user, b = {}) {
    const cid = this._contactoIdDeUsuario(user);
    const payload = this._payloadTareaPortal(user, b, null);
    const id = this.tareaRepo.create({
      ...payload,
      contacto_id: cid,
      responsable_id: Number(user?.id || 0) || null,
      referencia_tipo: '',
      referencia_id: null,
      orden: 0,
      completada_en: payload.estado === ESTADOS_TAREA.COMPLETADA ? new Date().toISOString() : null,
    }, user);
    return this.getMiTarea(user, id);
  }

  actualizarMiTarea(user, tareaId, b = {}) {
    const actual = this._tareaPropia(user, tareaId);
    const patch = this._payloadTareaPortal(user, b, actual);
    if (patch.estado === ESTADOS_TAREA.COMPLETADA && actual.estado !== ESTADOS_TAREA.COMPLETADA) {
      patch.completada_en = new Date().toISOString();
    }
    if (patch.estado && patch.estado !== ESTADOS_TAREA.COMPLETADA && actual.estado === ESTADOS_TAREA.COMPLETADA) {
      patch.completada_en = null;
    }
    this.tareaRepo.update(Number(tareaId), patch, user);
    return this.getMiTarea(user, tareaId);
  }

  async subirMiArchivo(user, b = {}) {
    const cid = this._contactoIdDeUsuario(user);
    const nombre = String(b.nombre || '').trim();
    const dataBase64 = String(b.data_base64 || '');
    if (!nombre) throw badRequest('Indicá el nombre del archivo.');
    if (!dataBase64) throw badRequest('Falta el contenido del archivo.');
    const b64 = dataBase64.replace(/^data:[^;]+;base64,/, '');
    const maxBytesAdjunto = getAdjuntoMaxBytes(user?.empresa_id || null);
    if (Math.floor((b64.length * 3) / 4) > maxBytesAdjunto) {
      throw badRequest(`Cada archivo puede pesar hasta ${Math.round(maxBytesAdjunto / (1024 * 1024))} MB.`);
    }
    const { saveAdjunto, getAdjunto } = await import('./metaService.js');
    const id = saveAdjunto({
      tipo: 'contacto',
      id: cid,
      nombre,
      mime_type: String(b.mime_type || 'application/octet-stream'),
      data_base64: dataBase64,
      user,
    });
    const adj = getAdjunto(Number(id));
    return {
      id: adj?.id || id,
      nombre: adj?.nombre_original || nombre,
      mime_type: adj?.mime_type || b.mime_type || '',
      tamano: Number(adj?.tamano || 0),
      origen: 'Mi ficha',
      created_at: adj?.created_at || '',
    };
  }

  async renombrarMiArchivo(user, adjuntoId, b = {}) {
    const archivos = await this.listMisArchivos(user);
    if (!archivos.some(a => Number(a.id) === Number(adjuntoId))) {
      throw badRequest('El archivo no pertenece a tu contacto.', 403);
    }
    const { renameAdjunto } = await import('./metaService.js');
    const renombrado = renameAdjunto(Number(adjuntoId), String(b.nombre || '').trim());
    if (!renombrado) throw badRequest('Archivo no encontrado.', 404);
    return { ok: true, nombre: renombrado.nombre_original };
  }

  async eliminarMiArchivo(user, adjuntoId) {
    const archivos = await this.listMisArchivos(user);
    if (!archivos.some(a => Number(a.id) === Number(adjuntoId))) {
      throw badRequest('El archivo no pertenece a tu contacto.', 403);
    }
    const { deleteAdjunto } = await import('./metaService.js');
    deleteAdjunto(Number(adjuntoId));
    return true;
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
export const crearEnlaceTallerEtapaSincrono = (...args) => defaultPortalService.crearEnlaceTallerEtapaSincrono(...args);
export const getPortalPublico = (...args) => defaultPortalService.getPublico(...args);
export const decidirPortal = (...args) => defaultPortalService.decidir(...args);
export const avisarTallerPortal = (...args) => defaultPortalService.avisarTaller(...args);
export const generarPdfPortal = (...args) => defaultPortalService.generarPdfPorToken(...args);
export const listarEnlacesPortal = (...args) => defaultPortalService.listarEnlaces(...args);
export const revocarEnlacePortal = (...args) => defaultPortalService.revocarEnlace(...args);
