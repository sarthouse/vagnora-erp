import { BaseRepository } from '../../../core/BaseRepository.js';
import { TIPOS_IMPUESTO } from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';

const impCfgRepo = new BaseRepository({ model: MODELS.impuestos_config });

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

export function getImpuestosCatalogMap(repo = impCfgRepo) {
  const rows = typeof repo?.query === 'function'
    ? repo.query().select('id', 'nombre', 'tipo', 'aplica_a', 'alicuota_defecto', 'incluido_en_precio', 'activo').all()
    : (typeof repo?.findAll === 'function' ? repo.findAll() : []);
  return new Map(rows.map(r => [Number(r.id), r]));
}

export function validateLineasImpuestos(lineas = [], { dominio = 'compras', impuestoRepo = impCfgRepo } = {}) {
  if (!Array.isArray(lineas) || !lineas.length) return null;
  const requestedIds = new Set();
  for (const l of lineas) {
    for (const id of parseImpuestosIds(l?.impuestos_ids ?? l?.impuestos_json)) {
      requestedIds.add(id);
    }
  }
  if (!requestedIds.size) return null;
  const impMap = getImpuestosCatalogMap(impuestoRepo);
  for (const id of requestedIds) {
    const imp = impMap.get(id);
    if (!imp) throw new Error(`Impuesto #${id} no encontrado en configuración`);
    if (Number(imp.activo ?? 1) === 0) throw new Error(`El impuesto "${imp.nombre}" está inactivo`);
    const aplicaA = String(imp.aplica_a || 'ambos').toLowerCase();
    if (dominio === 'compras' && aplicaA === 'ventas') {
      throw new Error(`El impuesto "${imp.nombre}" solo aplica a ventas`);
    }
    if (dominio === 'ventas' && aplicaA === 'compras') {
      throw new Error(`El impuesto "${imp.nombre}" solo aplica a compras`);
    }
  }
  return impMap;
}

/**
 * Helpers DRY compartidos entre Compras y Ventas para sanitización de líneas,
 * impuestos adicionales y cálculo de totales de documentos comerciales.
 */
export function sanitizeDocumentoLineas(lineas, {
  caracter = 'fiscal',
  tipoComprobante = 'FA-B',
  defaultUdm = 'unidades',
  allowTiposLinea = false,
  catalogoImpuestos = null,
} = {}) {
  if (!Array.isArray(lineas)) return [];
  const noIva = caracter === 'interno' || /-C$/i.test(String(tipoComprobante || ''));
  // Núcleo puro (§20): con catálogo inyectado no se toca la base; sin él se
  // lee una sola vez (lazy: solo si alguna línea referencia impuestos).
  let impMap = catalogoImpuestos;
  const mapaImpuestos = () => (impMap ??= getImpuestosCatalogMap());
  const sanitizadas = lineas.map(l => {
    const tipo_linea = allowTiposLinea && ['producto', 'envio', 'descuento', 'recargo'].includes(l.tipo_linea)
      ? l.tipo_linea
      : 'producto';
    const cantidad = Number(l.cantidad) || 0;
    const precio_unitario = Number(l.precio_unitario) || 0;
    const descuento_pct = Math.max(0, Math.min(100, Number(l.descuento_pct || 0)));
    const subtotal = l.subtotal !== undefined && l.subtotal !== ''
      ? Number(l.subtotal)
      : Number((cantidad * precio_unitario * (1 - descuento_pct / 100)).toFixed(2));
    const impIds = noIva ? [] : parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json);
    let alicuota_iva = noIva ? 0 : Math.max(0, Number(l.alicuota_iva ?? 21));
    let ivaIncluidoEnPrecio = false;
    if (!noIva && impIds.length > 0) {
      const ivaImpuestos = impIds
        .map(id => mapaImpuestos().get(id))
        .filter(imp => imp && imp.tipo === TIPOS_IMPUESTO.IVA);
      alicuota_iva = ivaImpuestos.reduce((s, imp) => s + Number(imp.alicuota_defecto || 0), 0);
      ivaIncluidoEnPrecio = ivaImpuestos.some(imp => Number(imp.incluido_en_precio) === 1);
    }
    let subtotalNeto = Number(subtotal.toFixed(2));
    let iva_monto = Number((subtotalNeto * alicuota_iva / 100).toFixed(2));
    if (ivaIncluidoEnPrecio && alicuota_iva > 0) {
      subtotalNeto = Number((subtotalNeto / (1 + alicuota_iva / 100)).toFixed(2));
      iva_monto = Number((Number(subtotal.toFixed(2)) - subtotalNeto).toFixed(2));
    }
    return {
      producto_id: l.producto_id ? Number(l.producto_id) : null,
      plantilla_id: l.plantilla_id ? Number(l.plantilla_id) : null,
      plan_cuenta_id: l.plan_cuenta_id ? Number(l.plan_cuenta_id) : null,
      lote_id: l.lote_id ? Number(l.lote_id) : null,
      lote: String(l.lote || '').trim(),
      fecha_vencimiento: String(l.fecha_vencimiento || '').trim(),
      tipo_linea,
      descripcion: (l.descripcion || '').trim(),
      cantidad,
      udm: (l.udm || defaultUdm).trim(),
      precio_unitario,
      descuento_pct,
      alicuota_iva,
      impuestos_ids: impIds,
      impuestos_json: JSON.stringify(impIds),
      seriales: Array.isArray(l.seriales)
        ? l.seriales.map(s => String(s).trim()).filter(Boolean)
        : (typeof l.seriales === 'string' && l.seriales.trim() ? l.seriales.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean) : []),
      orden: l.orden !== undefined ? Math.floor(Number(l.orden)) || 0 : 0,
      presentacion_id: l.presentacion_id ? Number(l.presentacion_id) : null,
      presentacion_denominacion: String(l.presentacion_denominacion || '').trim(),
      cantidad_paquete: Math.max(0.0001, Number(l.cantidad_paquete) || 1),
      cantidad_paquetes: Math.max(0, Number(l.cantidad_paquetes) || 0),
      precio_paquete: Math.max(0, Number(l.precio_paquete) || 0),
      iva_monto,
      subtotal: subtotalNeto,
    };
  }).filter(l => l.producto_id || l.descripcion || l.cantidad > 0 || l.subtotal !== 0);
  // Líneas duplicadas del mismo producto y lote se consolidan en la primera:
  // se suman las cantidades y los subtotales, sin perder el lote.
  const consolidadas = [];
  const indicePorClave = new Map();
  for (const linea of sanitizadas) {
    if (!linea.producto_id) {
      consolidadas.push(linea);
      continue;
    }
    const clave = [
      linea.producto_id,
      linea.tipo_linea,
      linea.lote_id || '',
      String(linea.lote || '').trim().toLowerCase(),
      linea.fecha_vencimiento || '',
      linea.plan_cuenta_id || '',
      linea.presentacion_id || '',
      linea.udm || '',
      linea.precio_unitario,
      linea.descuento_pct,
      linea.alicuota_iva,
      linea.impuestos_json || '',
    ].join('|');
    const previa = indicePorClave.get(clave);
    if (!previa) {
      indicePorClave.set(clave, linea);
      consolidadas.push(linea);
      continue;
    }
    previa.cantidad = Number((Number(previa.cantidad || 0) + Number(linea.cantidad || 0)).toFixed(4));
    if (Array.isArray(linea.seriales) && linea.seriales.length) {
      const unidos = new Set((previa.seriales || []).map(s => String(s).trim().toUpperCase()));
      for (const cod of linea.seriales) {
        const claveCod = String(cod).trim().toUpperCase();
        if (claveCod) unidos.add(claveCod);
      }
      previa.seriales = [...unidos];
    }
    previa.subtotal = Number((Number(previa.subtotal || 0) + Number(linea.subtotal || 0)).toFixed(2));
    previa.iva_monto = Number((Number(previa.iva_monto || 0) + Number(linea.iva_monto || 0)).toFixed(2));
    if (Number(previa.cantidad_paquete || 0) > 0) {
      previa.cantidad_paquetes = Number((previa.cantidad / previa.cantidad_paquete).toFixed(4));
    }
  }
  return consolidadas;
}

/**
 * Unicidad de numeración comercial: mismo (tipo, punto de venta, número) no
 * puede repetirse dentro de la empresa (los repos ya acotan por empresa).
 * Hay además un índice único parcial en DB como respaldo.
 */
export function assertNumeroDocumentoLibre(repo, { tipo_comprobante = '', punto_venta = '', numero = '', excludeId = null } = {}) {
  const num = String(numero || '').trim();
  if (!num) return;
  const q = repo.query()
    .where('tipo_comprobante', String(tipo_comprobante || ''))
    .where('punto_venta', String(punto_venta || ''))
    .where('numero', num);
  if (excludeId) q.where('id', '!=', Number(excludeId));
  const ex = q.get();
  if (ex) {
    throw new Error(`Ya existe un comprobante ${String(tipo_comprobante || '').toUpperCase()} ${num} cargado (ID #${ex.id}). Revisá la numeración.`);
  }
}

export function sanitizeDocumentoImpuestos(impuestos, neto, catalogoImpuestos = null) {
  if (!Array.isArray(impuestos)) return [];
  let impMap = catalogoImpuestos;
  const cfgDe = (id) => {
    impMap ??= getImpuestosCatalogMap();
    return impMap.get(Number(id));
  };
  return impuestos.map(imp => {
    const cfg = imp.impuesto_id ? cfgDe(imp.impuesto_id) : null;
    const nombre = (imp.nombre || '').trim() || (cfg?.nombre || '').trim();
    const tipo = [TIPOS_IMPUESTO.PERCEPCION, TIPOS_IMPUESTO.RETENCION, TIPOS_IMPUESTO.OTRO].includes(imp.tipo)
      ? imp.tipo
      : ([TIPOS_IMPUESTO.PERCEPCION, TIPOS_IMPUESTO.RETENCION, TIPOS_IMPUESTO.OTRO].includes(cfg?.tipo) ? cfg.tipo : TIPOS_IMPUESTO.PERCEPCION);
    const base = imp.base !== undefined && imp.base !== '' ? Number(imp.base) : neto;
    const alicuota = Math.max(0, Number(imp.alicuota) || 0);
    const monto = imp.monto !== undefined && imp.monto !== ''
      ? Number(imp.monto)
      : Number((base * alicuota / 100).toFixed(2));
    return {
      impuesto_id: imp.impuesto_id ? Number(imp.impuesto_id) : null,
      nombre,
      tipo,
      base: Number(base.toFixed(2)),
      alicuota,
      monto: Number(monto.toFixed(2)),
    };
  }).filter(imp => imp.nombre && imp.monto !== 0);
}

export function computeDocumentoTotales(lineas, rawImpuestos, {
  fallbackNeto = 0,
  fallbackAlicuotaIva = 0,
  catalogoImpuestos = null,
} = {}) {
  const neto = lineas.length > 0
    ? Number(lineas.reduce((s, l) => s + l.subtotal, 0).toFixed(2))
    : Number(Number(fallbackNeto || 0).toFixed(2));
  const ivaMonto = lineas.length > 0
    ? Number(lineas.reduce((s, l) => s + (Number(l.iva_monto) || 0), 0).toFixed(2))
    : Number((neto * Math.max(0, Number(fallbackAlicuotaIva || 0)) / 100).toFixed(2));
  const alicuotaIva = neto > 0 ? Number(((ivaMonto / neto) * 100).toFixed(2)) : 0;
  const impMap = catalogoImpuestos ?? getImpuestosCatalogMap();
  const impuestos = sanitizeDocumentoImpuestos(rawImpuestos, neto, impMap);
  const explicitImpIds = new Set(impuestos.map(i => Number(i.impuesto_id)).filter(Boolean));
  const extraFromLineas = new Map();
  for (const l of lineas) {
    const ids = Array.isArray(l.impuestos_ids) ? l.impuestos_ids : parseImpuestosIds(l.impuestos_json);
    for (const id of ids) {
      if (explicitImpIds.has(id)) continue;
      const imp = impMap.get(id);
      if (!imp || imp.tipo === TIPOS_IMPUESTO.IVA) continue;
      const ali = Math.max(0, Number(imp.alicuota_defecto || 0));
      const base = Number(l.subtotal || 0);
      const incluido = imp.tipo !== TIPOS_IMPUESTO.RETENCION && Number(imp.incluido_en_precio) === 1;
      const monto = Number((incluido ? base * ali / (100 + ali) : base * ali / 100).toFixed(2));
      if (!monto) continue;
      const prev = extraFromLineas.get(id) || {
        impuesto_id: id,
        nombre: imp.nombre,
        tipo: imp.tipo,
        base: 0,
        alicuota: ali,
        monto: 0,
        incluido,
      };
      prev.base = Number((prev.base + base).toFixed(2));
      prev.monto = Number((prev.monto + monto).toFixed(2));
      extraFromLineas.set(id, prev);
    }
  }
  const allImpuestos = [...impuestos, ...extraFromLineas.values()];
  const otrosImpuestosMonto = Number(
    allImpuestos.reduce((s, i) => s + (i.tipo === TIPOS_IMPUESTO.RETENCION ? -Number(i.monto) : Number(i.monto)), 0).toFixed(2),
  );
  let netoAjustado = neto;
  for (const p of extraFromLineas.values()) {
    if (p.incluido) netoAjustado = Number((netoAjustado - Number(p.monto || 0)).toFixed(2));
  }
  const alicuotaIvaAjustada = netoAjustado > 0 ? Number(((ivaMonto / netoAjustado) * 100).toFixed(2)) : alicuotaIva;
  const total = Number((netoAjustado + ivaMonto + otrosImpuestosMonto).toFixed(2));
  return { neto: netoAjustado, ivaMonto, alicuotaIva: alicuotaIvaAjustada, impuestos: allImpuestos, otrosImpuestosMonto, total };
}
