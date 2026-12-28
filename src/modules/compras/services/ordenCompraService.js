import { BaseRepository } from '../../../core/BaseRepository.js';
import { createStateMachine, ESTADOS_OC, ESTADOS_COMPRA, DOMINIOS_COMERCIALES, TIPOS_IMPUESTO } from '../../../core/stateMachine.js';
import { snapshotOrdenCompraDesdeDetalle } from '../print/compraDeclarativo.js';
import { MODELS } from '../../../db/models.js';
import { getNextNumeroDocumento } from '../../base/services/configService.js';
import { defaultCompraService } from './compraService.js';
import { validateLineasImpuestos } from '../../comercial/services/documentoComercialHelper.js';
import { resolverPrecioCompra } from '../../comercial/services/condicionesComercialesService.js';
import { domainBus } from '../../../core/eventBus.js';
import { registerDomainSubscribers } from '../../domainEvents.js';
import { hasPermission } from '../../base/services/authService.js';
import { getEmpresaConfig } from '../../base/services/configService.js';

export const ocRepo = new BaseRepository({ model: MODELS.ordenes_compra });
export const ocLineaRepo = new BaseRepository({ model: MODELS.orden_compra_lineas });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });

/**
 * Contacto sistema «Proveedor a definir»: las OCs generadas por faltantes sin
 * proveedor asignado nacen en borrador con este contacto y quedan bloqueadas
 * para enviar/convertir hasta que se les asigna el proveedor real. Lazy por base.
 */
export function asegurarProveedorADefinir() {
  const existente = contactoRepo.query().select('id').where('es_proveedor_a_definir', 1).get();
  if (existente?.id) return Number(existente.id);
  return Number(contactoRepo.create({
    nombre: 'Proveedor a definir',
    es_proveedor: 1,
    es_proveedor_a_definir: 1,
  }));
}

function esProveedorADefinir(proveedorId) {
  if (!proveedorId) return false;
  const c = contactoRepo.findById(Number(proveedorId));
  return Number(c?.es_proveedor_a_definir) === 1;
}
const impuestoRepo = new BaseRepository({ model: MODELS.impuestos_config });

export const OC_SM = createStateMachine({
  [ESTADOS_OC.BORRADOR]: [ESTADOS_OC.PENDIENTE_APROBACION, ESTADOS_OC.ENVIADA, ESTADOS_OC.FACTURADA, ESTADOS_OC.CANCELADA],
  [ESTADOS_OC.PENDIENTE_APROBACION]: [ESTADOS_OC.ENVIADA, ESTADOS_OC.FACTURADA, ESTADOS_OC.CANCELADA],
  [ESTADOS_OC.ENVIADA]: [ESTADOS_OC.RECIBIDA_PARCIAL, ESTADOS_OC.FACTURADA, ESTADOS_OC.CANCELADA],
  [ESTADOS_OC.RECIBIDA_PARCIAL]: [ESTADOS_OC.FACTURADA, ESTADOS_OC.CANCELADA],
  [ESTADOS_OC.FACTURADA]: [],
  [ESTADOS_OC.CANCELADA]: [],
}, { label: 'Orden de Compra' });

function resolveOcNumero(manualNumero) {
  const m = String(manualNumero || '').trim();
  if (m) return m;
  try {
    return getNextNumeroDocumento('orden_compra').numero;
  } catch {
    const count = ocRepo.query().count();
    return `OC-${String(count + 1).padStart(6, '0')}`;
  }
}

function parseImpuestosIds(raw) {
  let arr = [];
  if (Array.isArray(raw)) arr = raw;
  else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch { /* ignore */ }
  }
  return [...new Set(arr.map(Number).filter(n => Number.isInteger(n) && n > 0))];
}

function getImpuestosMap() {
  const rows = impuestoRepo.query().select('id', 'nombre', 'tipo', 'alicuota_defecto').all();
  return new Map(rows.map(r => [Number(r.id), { ...r, alicuota: Number(r.alicuota_defecto ?? 0) }]));
}

function calcLineaTotalPct(l, impMap) {
  const ids = parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json);
  if (ids.length > 0 && impMap) {
    return ids.reduce((s, id) => s + Number(impMap.get(id)?.alicuota || 0), 0);
  }
  return Number(l.alicuota_iva ?? 21);
}

/** Normalización silenciosa contra la tarifa del proveedor (mínimo, múltiplo y paquetes). */
function aplicarReglaCompraOC(lineas, proveedorId) {
  if (!proveedorId || !Array.isArray(lineas)) return lineas;
  return lineas.map(l => {
    if (!l?.producto_id) return l;
    const pr = resolverPrecioCompra({
      contacto_id: proveedorId,
      producto_id: l.producto_id,
      cantidad: Number(l.cantidad) || 0,
      presentacion_id: l.presentacion_id || null,
    });
    if (!pr.tarifa_id && !pr.presentacion) return l;
    const next = {
      ...l,
      cantidad: pr.cantidad_normalizada,
      presentacion_id: pr.presentacion_id,
      presentacion_denominacion: pr.presentacion_denominacion,
      cantidad_paquete: pr.cantidad_paquete,
      cantidad_paquetes: pr.cantidad_paquetes,
      precio_paquete: pr.precio_paquete,
    };
    if (pr.presentacion && (next.precio_unitario === undefined || next.precio_unitario === null || next.precio_unitario === '' || Number(next.precio_unitario) === 0)) {
      next.precio_unitario = pr.precio_unitario;
    }
    return next;
  });
}

function claveLineaOC(l) {
  return [
    l.producto_id || '',
    l.presentacion_id || '',
    String(l.udm || 'unidades').trim(),
    Number(l.precio_unitario || 0),
    Number(l.descuento_pct || 0),
    Number(l.alicuota_iva ?? 21),
    String(l.impuestos_json || (Array.isArray(l.impuestos_ids) ? JSON.stringify(l.impuestos_ids) : '')),
  ].join('|');
}

function consolidarLineasOC(lineas = []) {
  const consolidadas = [];
  const indice = new Map();
  for (const linea of lineas) {
    if (!linea.producto_id) {
      consolidadas.push(linea);
      continue;
    }
    const clave = claveLineaOC(linea);
    const previa = indice.get(clave);
    if (!previa) {
      indice.set(clave, linea);
      consolidadas.push(linea);
      continue;
    }
    previa.cantidad = Number((Number(previa.cantidad || 0) + Number(linea.cantidad || 0)).toFixed(4));
    previa.cantidad_recibida = Number((Number(previa.cantidad_recibida || 0) + Number(linea.cantidad_recibida || 0)).toFixed(4));
    if (Number(previa.cantidad_paquete || 0) > 0) {
      previa.cantidad_paquetes = Number((previa.cantidad / previa.cantidad_paquete).toFixed(4));
    }
  }
  return consolidadas;
}

function calcTotalEstimado(lineas = [], impMap = null) {
  const map = impMap || getImpuestosMap();
  return Number(
    lineas.reduce((s, l) => {
      const qty = Number(l.cantidad || 0);
      const pu = Number(l.precio_unitario || 0);
      const dto = Math.max(0, Math.min(100, Number(l.descuento_pct || 0)));
      const net = qty * pu * (1 - dto / 100);
      const taxPct = calcLineaTotalPct(l, map);
      return s + net * (1 + taxPct / 100);
    }, 0).toFixed(2),
  );
}

export class OrdenCompraService {
  /**
   * @param {object} [deps]
   */
  constructor({
    ocRepo: oRepo = ocRepo,
    ocLineaRepo: olRepo = ocLineaRepo,
    impuestoRepo: iRepo = impuestoRepo,
    compraService = null,
    empresaConfigFn = null,
  } = {}) {
    this.ocRepo = oRepo;
    this.ocLineaRepo = olRepo;
    this.impuestoRepo = iRepo;
    this.compraService = compraService;
    this.empresaConfigFn = empresaConfigFn || getEmpresaConfig;
  }

  _umbralAprobacionOC() {
    try {
      const cfg = this.empresaConfigFn() || {};
      const umbral = Number(cfg.compras_aprobacion_monto || 0);
      return Number.isFinite(umbral) && umbral > 0 ? umbral : 0;
    } catch { return 0; }
  }

  _puedeAprobarOC(user) {
    try { return hasPermission(user, 'compras.aprobar'); } catch { return false; }
  }

  /** Total estimado de la orden y si supera el umbral de aprobación (§33). */
  _requiereAprobacionOC(ex) {
    const umbral = this._umbralAprobacionOC();
    if (!(umbral > 0)) return { requiere: false, total: 0, umbral: 0 };
    const total = Number(calcTotalEstimado(ex?.lineas || [], getImpuestosMap()) || 0);
    return { requiere: total > umbral, total, umbral };
  }

  listOrdenesCompra({ proveedor_id, estado } = {}) {
    const q = this.ocRepo.query('oc')
    .select(
      'oc.*',
      "COALESCE(c.nombre, '') as proveedor_nombre",
      "COALESCE(c.es_proveedor_a_definir, 0) as proveedor_a_definir",
      '(SELECT COUNT(*) FROM orden_compra_lineas l WHERE l.orden_compra_id = oc.id) as cantidad_items',
      "(SELECT numero FROM compras WHERE id = oc.compra_id) as compra_numero",
    )
    .leftJoin('contactos', 'c', 'c.id', 'oc.proveedor_id')
    .orderBy('oc.fecha', 'DESC')
    .orderBy('oc.id', 'DESC');

  if (proveedor_id) q.where('oc.proveedor_id', Number(proveedor_id));
  if (estado) q.where('oc.estado', estado);
  return q.all().map(({ snapshot_json, ...rest }) => rest);
}

  getOrdenCompraById(id) {
  const orden = ocRepo.query('oc')
    .select('oc.*', "COALESCE(c.nombre, '') as proveedor_nombre", "COALESCE(c.cuit, '') as proveedor_cuit", "COALESCE(c.telefono, '') as proveedor_telefono", "COALESCE(c.email, '') as proveedor_email", "COALESCE(c.es_proveedor_a_definir, 0) as proveedor_a_definir")
    .leftJoin('contactos', 'c', 'c.id', 'oc.proveedor_id')
    .where('oc.id', Number(id))
    .get();
  if (!orden) return null;

  const lineas = ocLineaRepo.query('l')
    .select('l.*', "COALESCE(p.nombre, l.descripcion, '') as producto_nombre", "COALESCE(p.sku, '') as sku")
    .leftJoin('productos', 'p', 'p.id', 'l.producto_id')
    .where('l.orden_compra_id', Number(id))
    .orderBy('l.orden', 'ASC').orderBy('l.id', 'ASC')
    .all()
    .map(l => ({
      ...l,
      descuento_pct: Number(l.descuento_pct || 0),
      impuestos_ids: parseImpuestosIds(l.impuestos_json),
    }));

  return { orden, lineas };
}

  congelarSnapshotOrdenCompra(id) {
    try {
      const detalle = this.getOrdenCompraById(id);
      if (!detalle?.orden) return;
      const snap = snapshotOrdenCompraDesdeDetalle(detalle);
      this.ocRepo.update(id, { snapshot_json: JSON.stringify(snap) });
    } catch { /* el PDF cae al detalle vivo si el snapshot no se pudo congelar */ }
  }

  createOrdenCompra(b, user = null) {
  const proveedorId = Number(b.proveedor_id || b.contacto_id || 0);
  if (!proveedorId) throw new Error('Debe especificar un proveedor para la Orden de Compra.');
  const fecha = b.fecha || new Date().toISOString().slice(0, 10);
  const rawLineas = Array.isArray(b.lineas) ? b.lineas : [];
  validateLineasImpuestos(rawLineas, { dominio: DOMINIOS_COMERCIALES.COMPRAS, impuestoRepo: this.impuestoRepo });
  const impMap = getImpuestosMap();
  const lineas = rawLineas
    .map(l => {
      const hasExplicitImp = l.impuestos_ids !== undefined || l.impuestos_json !== undefined;
      const impIds = parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json);
      const ali = impIds.length > 0
        ? impIds
            .map(id => impMap.get(id))
            .filter(imp => imp && (!imp.tipo || imp.tipo === TIPOS_IMPUESTO.IVA))
            .reduce((s, imp) => s + Number(imp.alicuota || 0), 0)
        : (hasExplicitImp ? Number(l.alicuota_iva ?? 0) : Number(l.alicuota_iva ?? 21));
      return {
        producto_id: l.producto_id ? Number(l.producto_id) : null,
        descripcion: String(l.descripcion || '').trim(),
        cantidad: Math.max(0, Number(l.cantidad || 0)),
        cantidad_recibida: Math.max(0, Number(l.cantidad_recibida || 0)),
        precio_unitario: Math.max(0, Number(l.precio_unitario || 0)),
        descuento_pct: Math.max(0, Math.min(100, Number(l.descuento_pct || 0))),
        udm: String(l.udm || 'unidades').trim(),
        alicuota_iva: ali,
        impuestos_json: JSON.stringify(impIds),
        presentacion_id: l.presentacion_id ? Number(l.presentacion_id) : null,
        presentacion_denominacion: String(l.presentacion_denominacion || '').trim(),
        cantidad_paquete: Math.max(0.0001, Number(l.cantidad_paquete) || 1),
        cantidad_paquetes: Math.max(0, Number(l.cantidad_paquetes) || 0),
        precio_paquete: Math.max(0, Number(l.precio_paquete) || 0),
      };
    })
    .filter(l => l.cantidad > 0 || l.producto_id || l.descripcion);
  const lineasNorm = consolidarLineasOC(aplicarReglaCompraOC(lineas, proveedorId));

  const estado = b.estado || ESTADOS_OC.BORRADOR;
  const totalEstimado = calcTotalEstimado(lineasNorm, impMap);

  return ocRepo.transaction(() => {
    const numero = resolveOcNumero(b.numero);
    const payload = {
      numero,
      proveedor_id: proveedorId,
      fecha,
      fecha_entrega_est: b.fecha_entrega_est || '',
      estado,
      origen_tipo: String(b.origen_tipo || '').trim(),
      origen_id: b.origen_id ? Number(b.origen_id) : null,
      observaciones: String(b.observaciones || '').trim(),
      total_estimado: totalEstimado,
    };
    ocRepo.validate(payload);
    const ocId = ocRepo.create(payload, user);

    lineasNorm.forEach((l, idx) => {
      ocLineaRepo.create({
        orden_compra_id: ocId,
        ...l,
        orden: Number(l.orden) > 0 ? Number(l.orden) : (idx + 1) * 10,
      });
    });
    if (estado !== ESTADOS_OC.BORRADOR) this.congelarSnapshotOrdenCompra(ocId);
    return ocId;
  });
}

  updateOrdenCompra(id, b = {}, user = null) {
  const ex = getOrdenCompraById(id);
  if (!ex) return false;
  if ([ESTADOS_OC.FACTURADA, ESTADOS_OC.CANCELADA].includes(ex.orden.estado)) {
    throw new Error('No se puede modificar una Orden de Compra Facturada o Cancelada.');
  }
  const cambiaProveedor = b.proveedor_id !== undefined && Number(b.proveedor_id) !== Number(ex.orden.proveedor_id);
  const eraProveedorADefinir = cambiaProveedor && esProveedorADefinir(ex.orden.proveedor_id);

  return ocRepo.transaction(() => {
    const patch = {};
    if (b.proveedor_id !== undefined) patch.proveedor_id = Number(b.proveedor_id);
    if (b.fecha !== undefined) patch.fecha = b.fecha;
    if (b.fecha_entrega_est !== undefined) patch.fecha_entrega_est = b.fecha_entrega_est || '';
    if (b.observaciones !== undefined) patch.observaciones = String(b.observaciones || '').trim();

    if (Array.isArray(b.lineas)) {
      ocLineaRepo.where('orden_compra_id', Number(id)).delete();
      const nextLineas = consolidarLineasOC(aplicarReglaCompraOC(b.lineas.map(l => ({
        orden_compra_id: Number(id),
        producto_id: l.producto_id ? Number(l.producto_id) : null,
        descripcion: String(l.descripcion || '').trim(),
        cantidad: Math.max(0, Number(l.cantidad || 0)),
        cantidad_recibida: Math.max(0, Number(l.cantidad_recibida || 0)),
        precio_unitario: Math.max(0, Number(l.precio_unitario || 0)),
        udm: String(l.udm || 'unidades').trim(),
        alicuota_iva: Number(l.alicuota_iva ?? 21),
        presentacion_id: l.presentacion_id ? Number(l.presentacion_id) : null,
        presentacion_denominacion: String(l.presentacion_denominacion || '').trim(),
        cantidad_paquete: Math.max(0.0001, Number(l.cantidad_paquete) || 1),
        cantidad_paquetes: Math.max(0, Number(l.cantidad_paquetes) || 0),
        precio_paquete: Math.max(0, Number(l.precio_paquete) || 0),
        orden: Math.max(0, Number(l.orden) || 0),
      })), b.proveedor_id !== undefined ? Number(b.proveedor_id) : ex.orden.proveedor_id));
      for (const l of nextLineas) ocLineaRepo.create(l);
      patch.total_estimado = calcTotalEstimado(nextLineas);
    } else if (eraProveedorADefinir) {
      // Transición placeholder → proveedor real sin edición de líneas: los precios
      // eran provisorios de catálogo, así que se recalculan con la tarifa del nuevo
      // proveedor (cantidad normalizada + precio de tarifa) línea por línea.
      const actuales = ocLineaRepo.query().where('orden_compra_id', Number(id)).orderBy('orden', 'ASC').all();
      const recalc = actuales.map((l) => {
        if (!l.producto_id) return l;
        const pr = resolverPrecioCompra({
          contacto_id: Number(b.proveedor_id),
          producto_id: l.producto_id,
          cantidad: Number(l.cantidad) || 0,
          presentacion_id: l.presentacion_id || null,
        });
        if (!pr.tarifa_id && !pr.presentacion) return l;
        return {
          ...l,
          cantidad: pr.cantidad_normalizada,
          presentacion_id: pr.presentacion_id,
          presentacion_denominacion: pr.presentacion_denominacion,
          cantidad_paquete: pr.cantidad_paquete,
          cantidad_paquetes: pr.cantidad_paquetes,
          precio_paquete: pr.precio_paquete,
          precio_unitario: pr.precio_unitario,
        };
      });
      for (const l of recalc) {
        ocLineaRepo.update(l.id, {
          producto_id: l.producto_id,
          descripcion: l.descripcion || '',
          cantidad: Number(l.cantidad) || 0,
          cantidad_recibida: Number(l.cantidad_recibida) || 0,
          precio_unitario: Number(l.precio_unitario) || 0,
          descuento_pct: Number(l.descuento_pct) || 0,
          udm: l.udm || 'unidades',
          alicuota_iva: Number(l.alicuota_iva ?? 21),
          impuestos_json: l.impuestos_json || '[]',
          presentacion_id: l.presentacion_id || null,
          presentacion_denominacion: l.presentacion_denominacion || '',
          cantidad_paquete: Number(l.cantidad_paquete) || 1,
          cantidad_paquetes: Number(l.cantidad_paquetes) || 0,
          precio_paquete: Number(l.precio_paquete) || 0,
          orden: Number(l.orden) || 0,
        });
      }
      patch.total_estimado = calcTotalEstimado(recalc);
    }

    if (Object.keys(patch).length > 0) {
      ocRepo.validate(patch, { partial: true });
      ocRepo.update(id, patch, user);
    }
    return true;
  });
}

  addOrdenCompraLinea(ocId, l = {}, user = null) {
  const ex = getOrdenCompraById(ocId);
  if (!ex) throw new Error('Orden de Compra no encontrada');
  if ([ESTADOS_OC.FACTURADA, ESTADOS_OC.CANCELADA].includes(ex.orden.estado)) {
    throw new Error('No se pueden agregar ítems a una Orden de Compra Facturada o Cancelada.');
  }
  validateLineasImpuestos([l], { dominio: DOMINIOS_COMERCIALES.COMPRAS, impuestoRepo: this.impuestoRepo });
  const impMap = getImpuestosMap();
  const hasExplicitImp = l.impuestos_ids !== undefined || l.impuestos_json !== undefined;
  const impIds = parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json);
  const ali = impIds.length > 0
    ? impIds
        .map(id => impMap.get(id))
        .filter(imp => imp && (!imp.tipo || imp.tipo === TIPOS_IMPUESTO.IVA))
        .reduce((s, imp) => s + Number(imp.alicuota || 0), 0)
    : (hasExplicitImp ? Number(l.alicuota_iva ?? 0) : Number(l.alicuota_iva ?? 21));
  return ocRepo.transaction(() => {
    const lineaBase = aplicarReglaCompraOC([{
      producto_id: l.producto_id ? Number(l.producto_id) : null,
      descripcion: String(l.descripcion || '').trim(),
      cantidad: Math.max(0, Number(l.cantidad || 1)),
      cantidad_recibida: 0,
      precio_unitario: Math.max(0, Number(l.precio_unitario || 0)),
      descuento_pct: Math.max(0, Math.min(100, Number(l.descuento_pct || 0))),
      udm: String(l.udm || 'unidades').trim(),
      alicuota_iva: ali,
      impuestos_json: JSON.stringify(impIds),
      presentacion_id: l.presentacion_id ? Number(l.presentacion_id) : null,
    }], ex.orden.proveedor_id)[0];
    const claveBase = claveLineaOC(lineaBase);
    const previa = ocLineaRepo.query().where('orden_compra_id', Number(ocId)).all()
      .find(l => claveLineaOC(l) === claveBase);
    if (previa) {
      const merged = aplicarReglaCompraOC([{
        ...previa,
        cantidad: Number(previa.cantidad || 0) + Number(lineaBase.cantidad || 0),
      }], ex.orden.proveedor_id)[0];
      ocLineaRepo.update(previa.id, {
        cantidad: merged.cantidad,
        presentacion_id: merged.presentacion_id,
        presentacion_denominacion: merged.presentacion_denominacion,
        cantidad_paquete: merged.cantidad_paquete,
        cantidad_paquetes: Number((Number(merged.cantidad || 0) / Math.max(0.0001, Number(merged.cantidad_paquete || 1))).toFixed(4)),
        precio_paquete: merged.precio_paquete,
      }, user);
      const allTrasMerge = ocLineaRepo.query().where('orden_compra_id', Number(ocId)).all();
      ocRepo.update(ocId, { total_estimado: calcTotalEstimado(allTrasMerge, impMap) }, user);
      return previa.id;
    }
    const lineaId = ocLineaRepo.create({
      orden_compra_id: Number(ocId),
      ...lineaBase,
    });
    const all = ocLineaRepo.query().where('orden_compra_id', Number(ocId)).all();
    ocRepo.update(ocId, { total_estimado: calcTotalEstimado(all, impMap) }, user);
    return lineaId;
  });
}

  updateOrdenCompraLinea(lineaId, patch = {}, user = null) {
  const linea = ocLineaRepo.findById(lineaId);
  if (!linea) return false;
  const oc = ocRepo.findById(linea.orden_compra_id);
  if (!oc || [ESTADOS_OC.FACTURADA, ESTADOS_OC.CANCELADA].includes(oc.estado)) {
    throw new Error('No se puede editar una línea de Orden de Compra Facturada o Cancelada.');
  }
  const impMap = getImpuestosMap();
  return ocRepo.transaction(() => {
    const upd = {};
    if (patch.producto_id !== undefined) upd.producto_id = patch.producto_id ? Number(patch.producto_id) : null;
    if (patch.descripcion !== undefined) upd.descripcion = String(patch.descripcion || '').trim();
    if (patch.cantidad !== undefined) upd.cantidad = Math.max(0, Number(patch.cantidad || 0));
    if (patch.cantidad_recibida !== undefined) upd.cantidad_recibida = Math.max(0, Number(patch.cantidad_recibida || 0));
    if (patch.precio_unitario !== undefined) upd.precio_unitario = Math.max(0, Number(patch.precio_unitario || 0));
    if (patch.descuento_pct !== undefined) upd.descuento_pct = Math.max(0, Math.min(100, Number(patch.descuento_pct || 0)));
    if (patch.udm !== undefined) upd.udm = String(patch.udm || 'unidades').trim();
    if (patch.impuestos_ids !== undefined || patch.impuestos_json !== undefined) {
      validateLineasImpuestos([patch], { dominio: DOMINIOS_COMERCIALES.COMPRAS, impuestoRepo: this.impuestoRepo });
      const impIds = parseImpuestosIds(patch.impuestos_ids ?? patch.impuestos_json);
      upd.impuestos_json = JSON.stringify(impIds);
      upd.alicuota_iva = impIds.length > 0
        ? impIds
            .map(id => impMap.get(id))
            .filter(imp => imp && (!imp.tipo || imp.tipo === TIPOS_IMPUESTO.IVA))
            .reduce((s, imp) => s + Number(imp.alicuota || 0), 0)
        : 0;
    } else if (patch.alicuota_iva !== undefined) {
      upd.alicuota_iva = Number(patch.alicuota_iva ?? 21);
    }

    if (patch.producto_id !== undefined || patch.cantidad !== undefined || patch.presentacion_id !== undefined) {
      const merged = aplicarReglaCompraOC([{ ...linea, ...upd }], oc.proveedor_id)[0];
      upd.cantidad = merged.cantidad;
      upd.presentacion_id = merged.presentacion_id;
      upd.presentacion_denominacion = merged.presentacion_denominacion;
      upd.cantidad_paquete = merged.cantidad_paquete;
      upd.cantidad_paquetes = merged.cantidad_paquetes;
      upd.precio_paquete = merged.precio_paquete;
      if (patch.presentacion_id !== undefined && patch.precio_unitario === undefined && merged.presentacion_id) {
        upd.precio_unitario = merged.precio_unitario;
      }
    }

    ocLineaRepo.update(lineaId, upd);
    // Si el cambio dejó dos líneas con la misma clave, se consolidan en la primera.
    const porClave = new Map();
    for (const fila of ocLineaRepo.query().where('orden_compra_id', oc.id).orderBy('id', 'ASC').all()) {
      if (!fila.producto_id) continue;
      const clave = claveLineaOC(fila);
      const primera = porClave.get(clave);
      if (!primera) {
        porClave.set(clave, fila);
        continue;
      }
      const cantidadTotal = Number((Number(primera.cantidad || 0) + Number(fila.cantidad || 0)).toFixed(4));
      ocLineaRepo.update(primera.id, {
        cantidad: cantidadTotal,
        cantidad_recibida: Number((Number(primera.cantidad_recibida || 0) + Number(fila.cantidad_recibida || 0)).toFixed(4)),
        cantidad_paquetes: Number((cantidadTotal / Math.max(0.0001, Number(primera.cantidad_paquete || 1))).toFixed(4)),
      });
      ocLineaRepo.delete(fila.id);
      primera.cantidad = cantidadTotal;
    }
    const all = ocLineaRepo.query().where('orden_compra_id', oc.id).all();
    ocRepo.update(oc.id, { total_estimado: calcTotalEstimado(all, impMap) }, user);
    return true;
  });
}

  deleteOrdenCompraLinea(lineaId, user = null) {
  const linea = ocLineaRepo.findById(lineaId);
  if (!linea) return false;
  const oc = ocRepo.findById(linea.orden_compra_id);
  if (!oc || [ESTADOS_OC.FACTURADA, ESTADOS_OC.CANCELADA].includes(oc.estado)) {
    throw new Error('No se puede eliminar una línea de Orden de Compra Facturada o Cancelada.');
  }
  return ocRepo.transaction(() => {
    ocLineaRepo.delete(lineaId);
    const all = ocLineaRepo.query().where('orden_compra_id', oc.id).all();
    ocRepo.update(oc.id, { total_estimado: calcTotalEstimado(all) }, user);
    return true;
  });
}

  enviarOrdenCompra(id, user = null) {
    const ex = this.getOrdenCompraById(id);
    if (!ex) return false;
    if (esProveedorADefinir(ex.orden.proveedor_id)) {
      throw new Error('Asigná el proveedor real antes de enviar la orden (hoy figura «Proveedor a definir»).');
    }
    // Aprobación por monto (§33): sobre el umbral, enviar exige el permiso
    // fino compras.aprobar; sin permiso, la orden queda Pendiente Aprobación.
    const { requiere, umbral } = this._requiereAprobacionOC(ex);
    if (requiere && !this._puedeAprobarOC(user)) {
      if (ex.orden.estado === ESTADOS_OC.BORRADOR) {
        OC_SM.assertTransition(ex.orden.estado, ESTADOS_OC.PENDIENTE_APROBACION);
        this.ocRepo.update(id, { estado: ESTADOS_OC.PENDIENTE_APROBACION }, user);
        registerDomainSubscribers();
        domainBus.emit('orden_compra.aprobacion_solicitada', {
          orden: this.getOrdenCompraById(id)?.orden || ex.orden,
          user,
        });
        return true;
      }
      throw new Error(`Esta orden supera el monto de aprobación ($ ${Number(umbral).toLocaleString('es-AR')}) y requiere el permiso compras.aprobar.`);
    }
    OC_SM.assertTransition(ex.orden.estado, ESTADOS_OC.ENVIADA);
    if (!ex.lineas.length) {
      throw new Error('La Orden de Compra debe tener al menos un ítem para enviarse.');
    }
    this.ocRepo.update(id, { estado: ESTADOS_OC.ENVIADA }, user);
    this.congelarSnapshotOrdenCompra(id);
    registerDomainSubscribers();
    domainBus.emit('orden_compra.enviada', {
      orden: this.getOrdenCompraById(id)?.orden || ex.orden,
      user,
    });
    return true;
  }

  /**
   * Puente pronóstico → OC (§33): genera la orden de compra en borrador
   * desde la cantidad sugerida del pronóstico de ventas para una plantilla.
   * El proveedor sale del parámetro o del habitual (`producto_proveedores`
   * por prioridad); nunca envía sola.
   */
  async generarOrdenDesdePronostico({ plantilla_id, proveedor_id = null, objetivo_dias = undefined, canal = undefined } = {}, user = null) {
    const plantillaId = Number(plantilla_id || 0);
    if (!plantillaId) throw new Error('Indicá la plantilla para generar la orden desde el pronóstico.');
    const { getProyeccionVentas } = await import('../../inventario/services/stockProyeccionHelper.js');
    const pronostico = getProyeccionVentas({
      objetivo_dias: objetivo_dias !== undefined ? Number(objetivo_dias) : undefined,
      canal: canal !== undefined ? canal : 'todos',
    });
    const fila = (pronostico.filas || []).find((f) => Number(f.plantilla_id) === plantillaId);
    if (!fila) throw new Error('No hay pronóstico para este producto en el período analizado.');
    const variantes = (fila.variantes || []).filter((v) => Number(v.sugerido || 0) > 0);
    if (!variantes.length) throw new Error('El pronóstico no sugiere cantidad a comprar para este producto.');

    let provId = Number(proveedor_id || 0);
    if (!provId) {
      const repoPP = new BaseRepository({ model: MODELS.producto_proveedores });
      const candidatas = repoPP.query().where('activo', 1).orderBy('prioridad', 'ASC').orderBy('id', 'ASC').limit(50).all()
        .filter((r) => Number(r.plantilla_id) === plantillaId
          || variantes.some((v) => Number(v.producto_id) === Number(r.producto_id)));
      provId = Number(candidatas[0]?.contacto_id || 0);
    }
    if (!provId) throw new Error('Indicá el proveedor para la orden de compra.');

    const lineas = variantes.map((v) => {
      const pr = resolverPrecioCompra({
        contacto_id: provId,
        producto_id: Number(v.producto_id),
        cantidad: Number(v.sugerido) || 1,
      });
      return {
        producto_id: Number(v.producto_id),
        descripcion: String(v.nombre || '').trim(),
        cantidad: Number(v.sugerido),
        precio_unitario: Number(pr.precio_unitario || 0),
      };
    });

    return this.createOrdenCompra({
      proveedor_id: provId,
      origen_tipo: 'pronostico_ventas',
      origen_id: plantillaId,
      observaciones: `Generada desde el pronóstico de ventas (${fila.nombre}, objetivo ${pronostico.objetivo_dias} días)`,
      lineas,
    }, user);
  }

  cancelarOrdenCompra(id, user = null) {
    const ex = this.getOrdenCompraById(id);
    if (!ex) return false;
    OC_SM.assertTransition(ex.orden.estado, ESTADOS_OC.CANCELADA);
    this.ocRepo.update(id, { estado: ESTADOS_OC.CANCELADA }, user);
    return true;
  }

  reordenarLineasOrdenCompra(id, ids = [], user = null) {
    const ex = this.getOrdenCompraById(Number(id));
    if (!ex) throw new Error('Orden de compra no encontrada.');
    if (ex.orden.estado !== ESTADOS_OC.BORRADOR) {
      throw new Error('Solo se pueden reordenar las líneas de una orden de compra en borrador.');
    }
    const listaIds = (Array.isArray(ids) ? ids : []).map(Number).filter(Boolean);
    const actuales = (ex.lineas || []).map(l => Number(l.id));
    if (listaIds.length !== actuales.length || !listaIds.every(x => actuales.includes(x))) {
      throw new Error('Los ids de líneas no coinciden con las líneas actuales de la orden de compra.');
    }
    return ocRepo.transaction(() => {
      listaIds.forEach((lineaId, idx) => ocLineaRepo.update(lineaId, { orden: (idx + 1) * 10 }, user || null));
      return true;
    });
  }

  deleteOrdenCompra(id) {
    const oc = this.ocRepo.findById(id);
    if (!oc) return false;
    if (![ESTADOS_OC.BORRADOR, ESTADOS_OC.CANCELADA].includes(oc.estado)) {
      throw new Error('Solo se pueden eliminar Órdenes de Compra en estado Borrador o Cancelada.');
    }
    return this.ocRepo.delete(id);
  }

  convertirOrdenCompraACompra(ocId, datosFactura = {}, user = null) {
    const ex = this.getOrdenCompraById(ocId);
    if (!ex) throw new Error('Orden de Compra no encontrada');
    const oc = ex.orden;
    if (esProveedorADefinir(oc.proveedor_id)) {
      throw new Error('Asigná el proveedor real antes de facturar la orden (hoy figura «Proveedor a definir»).');
    }
    const { requiere: requiereAp, umbral: umbralOc } = this._requiereAprobacionOC(ex);
    if (requiereAp && !this._puedeAprobarOC(user)) {
      throw new Error(`Esta orden supera el monto de aprobación ($ ${Number(umbralOc).toLocaleString('es-AR')}) y requiere el permiso compras.aprobar.`);
    }
    OC_SM.assertTransition(oc.estado, ESTADOS_OC.FACTURADA);
    if (!ex.lineas.length) {
      throw new Error('La Orden de Compra no tiene ítems para facturar.');
    }

    return this.ocRepo.transaction(() => {
      const lineasFactura = (Array.isArray(datosFactura.lineas) && datosFactura.lineas.length > 0)
        ? datosFactura.lineas
        : ex.lineas.map(l => {
            const dto = Math.max(0, Math.min(100, Number(l.descuento_pct || 0)));
            const puNeto = Number((Number(l.precio_unitario || 0) * (1 - dto / 100)).toFixed(4));
            return {
              producto_id: l.producto_id,
              descripcion: l.descripcion || l.producto_nombre,
              cantidad: Number(l.cantidad || 0),
              udm: l.udm || 'unidades',
              precio_unitario: puNeto,
              alicuota_iva: Number(l.alicuota_iva ?? 21),
              impuestos_ids: parseImpuestosIds(l.impuestos_json),
              presentacion_id: l.presentacion_id || null,
              presentacion_denominacion: l.presentacion_denominacion || '',
              cantidad_paquete: l.cantidad_paquete || 1,
              cantidad_paquetes: l.cantidad_paquetes || 0,
              precio_paquete: l.precio_paquete || 0,
            };
          });

      const compraSvc = this.compraService || defaultCompraService;
      const compraId = compraSvc.createCompra({
        contacto_id: oc.proveedor_id,
        orden_id: oc.origen_tipo === 'orden' ? oc.origen_id : null,
        orden_compra_id: oc.id,
        fecha: datosFactura.fecha || new Date().toISOString().slice(0, 10),
        numero: datosFactura.numero || '',
        punto_venta: datosFactura.punto_venta || '',
        caracter: datosFactura.caracter || 'fiscal',
        tipo_comprobante: datosFactura.tipo_comprobante || 'FA-A',
        estado: datosFactura.estado || ESTADOS_COMPRA.BORRADOR,
        recibir_inmediato: Boolean(datosFactura.recibir_inmediato),
        observaciones: datosFactura.observaciones || `Facturación de ${oc.numero}`,
        lineas: lineasFactura,
      }, user);

      this.ocRepo.update(oc.id, {
        estado: ESTADOS_OC.FACTURADA,
        compra_id: compraId,
      }, user);

      return {
        ok: true,
        orden_compra_id: oc.id,
        compra_id: compraId,
      };
    });
  }
}

export const defaultOrdenCompraService = new OrdenCompraService();

export const listOrdenesCompra = (...args) => defaultOrdenCompraService.listOrdenesCompra(...args);
export const getOrdenCompraById = (...args) => defaultOrdenCompraService.getOrdenCompraById(...args);
export const createOrdenCompra = (...args) => defaultOrdenCompraService.createOrdenCompra(...args);
export const updateOrdenCompra = (...args) => defaultOrdenCompraService.updateOrdenCompra(...args);
export const addOrdenCompraLinea = (...args) => defaultOrdenCompraService.addOrdenCompraLinea(...args);
export const updateOrdenCompraLinea = (...args) => defaultOrdenCompraService.updateOrdenCompraLinea(...args);
export const deleteOrdenCompraLinea = (...args) => defaultOrdenCompraService.deleteOrdenCompraLinea(...args);
export const enviarOrdenCompra = (...args) => defaultOrdenCompraService.enviarOrdenCompra(...args);
export const generarOrdenDesdePronostico = (...args) => defaultOrdenCompraService.generarOrdenDesdePronostico(...args);
export const cancelarOrdenCompra = (...args) => defaultOrdenCompraService.cancelarOrdenCompra(...args);
export const deleteOrdenCompra = (...args) => defaultOrdenCompraService.deleteOrdenCompra(...args);
export const reordenarLineasOrdenCompra = (...args) => defaultOrdenCompraService.reordenarLineasOrdenCompra(...args);
export const convertirOrdenCompraACompra = (...args) => defaultOrdenCompraService.convertirOrdenCompraACompra(...args);

export const congelarSnapshotOrdenCompra = (...args) => defaultOrdenCompraService.congelarSnapshotOrdenCompra(...args);
