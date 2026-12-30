import { codigoDocumentoUnico } from '../../../core/print/printLayout.js';
import { fmtDateAr, fmtNumAr } from '../../../core/print/pdfBuilder.js';

/**
 * Fase 5 (§12): presupuesto, pedido, orden de producción y receta como spec
 * declarativo. La orden congela snapshot al pasar a En Proceso; presupuesto,
 * pedido y receta imprimen desde sus datos vivos (la receta es maestra, el
 * presupuesto ya guarda sus ítems al confirmar y el pedido es operativo).
 */

const LEYENDA_NO_FISCAL = 'DOCUMENTO NO VÁLIDO COMO FACTURA';

function encabezadoInterno(titulo, numero, fecha, extraRightLines = []) {
  return {
    tipo: 'fiscal',
    letra: 'X',
    codAfip: 'COD. 099',
    subLetra: LEYENDA_NO_FISCAL,
    titulo,
    numero: numero || '',
    // Secuencias internas sin punto de venta: solo el número del documento.
    sinPuntoDeVenta: true,
    fecha,
    extraRightLines,
  };
}

function textoCombinacion(l) {
  if (l.combinacion) return String(l.combinacion);
  if (l.combinacion_json) {
    try {
      const vals = Object.values(JSON.parse(l.combinacion_json) || {}).filter(Boolean);
      if (vals.length) return vals.join(' · ');
    } catch { /* etiqueta cruda */ }
  }
  return '';
}

function textoCurva(lineas, total) {
  const partes = (lineas || []).map(l => {
    const etiqueta = textoCombinacion(l) || l.sku || l.producto_nombre || '-';
    return `${etiqueta}: ${fmtNumAr(Number(l.cantidad || 0), 0)}`;
  });
  return partes.length
    ? `${partes.join('   |   ')}   =>   TOTAL: ${fmtNumAr(Number(total || 0), 0)} u.`
    : `Cantidad total planificada: ${fmtNumAr(Number(total || 0), 0)} u.`;
}

export function snapshotOrdenDesdeDetalle(detalle = {}) {
  const doc = { ...(detalle.orden || {}) };
  delete doc.snapshot_json;
  return {
    doc,
    lineas: (detalle.lineas || []).map(l => ({
      codigo: l.codigo || l.sku || '',
      descripcion: l.producto_nombre || l.descripcion || '-',
      combinacion: l.combinacion || '',
      combinacion_json: l.combinacion_json || '',
      cantidad: Number(l.cantidad || 0),
    })),
    etapas: (detalle.etapas || []).map(e => ({
      orden_num: e.orden_num ?? e.orden ?? '',
      nombre: e.nombre || '',
      taller_nombre: e.taller_nombre || '',
      fecha_inicio_est: e.fecha_inicio_est || '',
      fecha_fin_est: e.fecha_fin_est || '',
      cantidad_completada: Number(e.cantidad_completada || 0),
      estado: e.estado || '',
    })),
    insumos: (detalle.insumosPorEtapa || detalle.insumos || []).map(i => ({
      codigo: i.codigo || i.sku || '',
      producto_nombre: i.producto_nombre || '-',
      etapa_nombre: i.etapa_nombre || 'General',
      categoria: i.categoria || i.producto_tipo || '',
      cantidad_requerida: Number(i.cantidad_requerida || 0),
      udm: i.udm || '',
      stock_actual: Number(i.stock_actual || 0),
    })),
  };
}

export function specOrdenProduccion(detalle = {}, emp = {}) {
  const orden = detalle.orden || detalle.doc || {};
  const lineas = detalle.lineas || [];
  const etapas = detalle.etapas || [];
  const insumos = detalle.insumosPorEtapa || detalle.insumos || [];
  const totalCant = Number(orden.cantidad || lineas.reduce((s, l) => s + Number(l.cantidad || 0), 0));

  const bloques = [
    ...(lineas.length ? [{
      tipo: 'tabla',
      titulo: 'DETALLE DE LA ORDEN',
      columnas: [
        { clave: 'codigo', label: 'Código', ancho: 26 },
        { clave: 'producto', label: 'Producto', ancho: 88 },
        { clave: 'cantidad', label: 'Cant. Requerida', ancho: 36, align: 'right', formato: 'num', total: true },
      ],
      filas: lineas.map(l => ({
        codigo: l.codigo || l.sku || '-',
        producto: [l.producto_nombre || l.descripcion, textoCombinacion(l)].filter(Boolean).join(' · ') || '-',
        cantidad: Number(l.cantidad || 0),
      })),
    }] : [{ tipo: 'texto', texto: textoCurva(lineas, totalCant), bold: true }]),
    {
      tipo: 'tabla',
      titulo: 'HOJA DE RUTA — ETAPAS Y TALLERES ASIGNADOS',
      columnas: [
        { clave: '_etapa', label: '# / Etapa', ancho: 46 },
        { clave: 'taller_nombre', label: 'Taller / Responsable', ancho: 48 },
        { clave: '_fechas', label: 'Fechas Est.', ancho: 38 },
        { clave: '_avance', label: 'Avance', ancho: 24, align: 'right' },
        { clave: 'estado', label: 'Estado', ancho: 24, align: 'right' },
      ],
      filas: etapas.map(e => ({
        ...e,
        _etapa: `${e.orden_num ?? e.orden ?? ''}. ${e.nombre || ''}`.trim(),
        taller_nombre: e.taller_nombre || 'Sin asignar',
        _fechas: `${fmtDateAr(e.fecha_inicio_est) || '-'} al ${fmtDateAr(e.fecha_fin_est) || '-'}`,
        _avance: `${fmtNumAr(Number(e.cantidad_completada || 0), 0)}/${fmtNumAr(totalCant, 0)}`,
      })),
    },
    {
      tipo: 'tabla',
      titulo: 'INSUMOS Y MATERIALES REQUERIDOS POR RECETA',
      columnas: [
        { clave: 'codigo', label: 'Código', ancho: 20 },
        { clave: 'etapa_nombre', label: 'Etapa', ancho: 26 },
        { clave: 'producto_nombre', label: 'Insumo / Material', ancho: 46 },
        { clave: 'categoria', label: 'Categoría', ancho: 28 },
        { clave: 'cantidad_requerida', label: 'Cant. Requerida', ancho: 28, align: 'right', formato: 'num', total: true },
        { clave: 'udm', label: 'U.M.', ancho: 16 },
        { clave: 'stock_actual', label: 'Stock Act.', ancho: 22, align: 'right', formato: 'num' },
      ],
      filas: insumos.map(i => ({
        codigo: i.codigo || i.sku || '-',
        etapa_nombre: i.etapa_nombre || 'General',
        producto_nombre: i.producto_nombre || '-',
        categoria: i.categoria || i.producto_tipo || '-',
        cantidad_requerida: Number(i.cantidad_requerida || 0),
        udm: i.udm || '',
        stock_actual: Number(i.stock_actual || 0),
      })),
    },
    {
      tipo: 'firmas',
      izquierda: 'Responsable Producción:',
      derecha: 'Conformidad Taller / Control:',
    },
  ];

  return {
    formato: 'A4',
    encabezado: encabezadoInterno('ORDEN DE PRODUCCIÓN', orden.codigo || '', orden.fecha_inicio, [
      `Modelo: ${orden.plantilla_nombre || '-'}`,
      `Estado: ${orden.estado || '-'} · Total: ${fmtNumAr(totalCant, 0)} u.`,
      `Inicio: ${fmtDateAr(orden.fecha_inicio) || '-'} · Objetivo: ${fmtDateAr(orden.fecha_objetivo) || '-'}`,
    ]),
    contraparte: orden.pedido_codigo || orden.pedido_numero ? {
      rotulo: 'Pedido asociado:',
      nombre: orden.pedido_codigo || `#${orden.pedido_numero}`,
      datos: orden.receta_nombre ? `Receta: ${orden.receta_nombre}` : '',
    } : null,
    bloques,
    codigoBarras: null,
    anulado: String(detalle.estadoActual || orden.estado || '') === 'Cancelada',
  };
}

export function specPresupuesto(detalle = {}, emp = {}) {
  const pres = detalle.presupuesto || detalle.doc || detalle;
  const items = detalle.items || pres.items || [];
  const bloques = [
    {
      tipo: 'tabla',
      columnas: [
        { clave: 'codigo', label: 'Código', ancho: 20 },
        { clave: 'nombre', label: 'Insumo / Producto', ancho: 52 },
        { clave: 'categoria', label: 'Categoría', ancho: 26 },
        { clave: 'proveedor_nombre', label: 'Proveedor', ancho: 30 },
        { clave: 'precio_unitario', label: 'Precio Unit.', ancho: 24, align: 'right', formato: 'money' },
        { clave: 'cantidad_a_comprar', label: 'A Comprar', ancho: 22, align: 'right', formato: 'num', total: true },
        { clave: 'subtotal', label: 'Subtotal', ancho: 28, align: 'right', formato: 'money', total: true },
      ],
      filas: items.map(i => ({
        codigo: i.codigo || i.sku || '-',
        nombre: i.nombre || '-',
        categoria: i.categoria || '-',
        proveedor_nombre: i.proveedor_nombre || '-',
        precio_unitario: Number(i.precio_unitario ?? i.precio ?? 0),
        cantidad_a_comprar: Number(i.cantidad_a_comprar ?? i.cantidad ?? 0),
        subtotal: Number(i.subtotal ?? (Number(i.cantidad_a_comprar ?? i.cantidad ?? 0) * Number(i.precio_unitario ?? i.precio ?? 0))),
      })),
    },
    {
      tipo: 'totales',
      lineas: [{ label: `Total de insumos (${items.length} ítem(s)) · Pares calculados: ${fmtNumAr(Number(pres.total_pares || 0), 0)}`, monto: Number(pres.total_monto || items.reduce((s, i) => s + Number(i.subtotal || 0), 0)) }],
      total: { label: 'TOTAL PRESUPUESTO:', monto: Number(pres.total_monto || items.reduce((s, i) => s + Number(i.subtotal || 0), 0)) },
    },
  ];
  if (pres.observaciones) bloques.push({ tipo: 'texto', texto: `Observaciones: ${pres.observaciones}` });

  return {
    formato: 'A4',
    encabezado: encabezadoInterno('PRESUPUESTO TÉCNICO', pres.id ? `#${pres.id}` : '', pres.fecha, [
      `Total Pares / Unid.: ${fmtNumAr(Number(pres.total_pares || 0), 0)}`,
    ]),
    contraparte: {
      rotulo: 'Título / Referencia:',
      nombre: pres.titulo || '-',
      datos: pres.estado ? `Estado: ${pres.estado}` : '',
    },
    bloques,
    codigoBarras: null,
    anulado: String(detalle.estadoActual || pres.estado || '') === 'Cancelado',
  };
}

function quitarHtml(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function specReceta(detalle = {}, emp = {}, { conCostos = true } = {}) {
  const receta = detalle.receta || detalle.doc || {};
  const etapas = detalle.etapas || [];
  const lineas = detalle.lineas || [];
  const bloques = [];
  if (receta.plantilla_imagen) bloques.push({ tipo: 'imagen', dataUrl: receta.plantilla_imagen, anchoMm: 55, altoMm: 45 });

  const fichaTexto = quitarHtml(receta.ficha_tecnica_html);
  if (fichaTexto) {
    bloques.push({ tipo: 'seccion', titulo: 'ESPECIFICACIONES Y FICHA TÉCNICA', lineas: [{ label: 'Ficha', valor: fichaTexto }] });
  }
  if (receta.notas) {
    bloques.push({ tipo: 'seccion', titulo: 'NOTAS TÉCNICAS', lineas: [{ label: 'Notas', valor: receta.notas }] });
  }

  bloques.push({
    tipo: 'tabla',
    titulo: 'SECUENCIA DE ETAPAS Y PROCESOS',
    columnas: [
      { clave: '_etapa', label: 'Orden / Etapa', ancho: 48 },
      { clave: '_descripcion', label: 'Descripción', ancho: 54 },
      { clave: 'taller_nombre', label: 'Taller', ancho: 40 },
      { clave: '_plazo', label: 'Plazo Est.', ancho: 22, align: 'right' },
      ...(conCostos ? [{ clave: 'costo_unidad', label: 'Costo / u.', ancho: 26, align: 'right', formato: 'money' }] : []),
    ],
    filas: etapas.map(e => ({
      ...e,
      _etapa: `${e.orden ?? ''}. ${e.nombre || ''}`.trim(),
      _descripcion: quitarHtml(e.descripcion) || '-',
      taller_nombre: e.taller_nombre || '-',
      _plazo: e.dias_estimados !== null && e.dias_estimados !== undefined && e.dias_estimados !== ''
        ? `${Number(e.dias_estimados)} días`
        : String(e.plazo_est ?? e.plazo_dias ?? e.dias ?? '-'),
    })),
  });

  bloques.push({
    tipo: 'tabla',
    titulo: 'LISTA DE INSUMOS / MATERIALES',
    columnas: [
      { clave: 'producto_sku', label: 'Código', ancho: 20 },
      { clave: 'producto_nombre', label: 'Insumo', ancho: 44 },
      { clave: 'etapa_nombre', label: 'Etapa', ancho: 28 },
      { clave: 'categoria', label: 'Categoría', ancho: 26 },
      { clave: 'cantidad', label: 'Cant.', ancho: 18, align: 'right', formato: 'num' },
      { clave: 'udm_receta', label: 'UDM', ancho: 16 },
      ...(!conCostos ? [{ clave: '_variantes', label: 'Variantes', ancho: 40 }] : []),
      ...(conCostos ? [
        { clave: 'precio', label: 'Costo/u', ancho: 22, align: 'right', formato: 'money' },
        { clave: 'costo_par', label: 'Subtotal', ancho: 26, align: 'right', formato: 'money', total: true },
      ] : []),
    ],
    filas: lineas.map(l => ({
      producto_sku: l.producto_sku || l.sku || '-',
      producto_nombre: l.producto_nombre || l.nombre || '-',
      etapa_nombre: l.etapa_nombre || 'General',
      categoria: l.categoria || '-',
      cantidad: Number(l.cantidad ?? l.coeficiente ?? 0),
      udm_receta: l.udm_receta || l.udm || '',
      precio: Number(l.precio || 0),
      costo_par: Number(l.costo_par || 0),
      _variantes: Array.isArray(l.variantes) ? l.variantes.map(v => (v && typeof v === 'object' ? (v.nombre || v.sku || '') : String(v))).filter(Boolean).join(', ') : '',
    })),
  });

  if (conCostos && Array.isArray(detalle.desgloseVariantes) && detalle.desgloseVariantes.length) {
    bloques.push({
      tipo: 'tabla',
      titulo: 'DESGLOSE DE COSTOS POR VARIANTE',
      columnas: [
        { clave: 'sku', label: 'Código', ancho: 24 },
        { clave: 'nombre', label: 'Variante', ancho: 64 },
        { clave: 'materiales', label: 'Materiales', ancho: 32, align: 'right', formato: 'money' },
        { clave: 'procesos', label: 'Procesos', ancho: 32, align: 'right', formato: 'money' },
        { clave: 'total', label: 'Total', ancho: 32, align: 'right', formato: 'money' },
      ],
      filas: detalle.desgloseVariantes.map(v => ({ ...v, sku: v.sku || '-' })),
    });
  }

  if (conCostos && (receta.costo_total_unidad || receta.costo_materiales)) {
    bloques.push({
      tipo: 'totales',
      lineas: [
        { label: 'Costo materiales:', monto: Number(receta.costo_materiales || 0) },
        { label: 'Costo procesos:', monto: Number(receta.costo_procesos || 0) },
      ],
      total: { label: 'COSTO TOTAL / UNIDAD:', monto: Number(receta.costo_total_unidad || 0) },
    });
  }

  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'FICHA TÉCNICA' },
    contraparte: {
      rotulo: 'Producto:',
      nombre: receta.plantilla_nombre || receta.nombre || '-',
      datos: [
        receta.plantilla_codigo ? `Código: ${receta.plantilla_codigo}` : '',
        receta.referencia ? `Referencia: ${receta.referencia}` : '',
        receta.activa === 0 || receta.activa === false ? 'Estado: inactiva' : '',
      ].filter(Boolean).join('\n'),
    },
    bloques,
    codigoBarras: null,
    anulado: false,
  };
}

export function specRequerimiento(detalle = {}, emp = {}) {
  const pedido = detalle.requerimiento || detalle.pedido || detalle.doc || {};
  const insumos = detalle.snapshot || detalle.insumos || [];
  const lineasDetalle = detalle.lineas || [];
  const skuPorProductoId = new Map(lineasDetalle.map(l => [Number(l.producto_id), l.sku || '']));
  const totalMonto = insumos.reduce((s, i) => s + Number(i.subtotal || 0), 0);

  const pendPorProducto = new Map((detalle.pendiente?.lineas || []).map(l => [Number(l.producto_id), Number(l.pendiente || 0)]));
  const bloques = [];
  if (lineasDetalle.length) {
    bloques.push({
      tipo: 'tabla',
      titulo: 'DETALLE DEL REQUERIMIENTO',
      columnas: [
        { clave: 'codigo', label: 'Código', ancho: 20 },
        { clave: 'producto', label: 'Producto', ancho: 54 },
        { clave: 'cantidad', label: 'Cant. Requerida', ancho: 28, align: 'right', formato: 'num', total: true },
        { clave: 'pendiente', label: 'Pendiente', ancho: 28, align: 'right', formato: 'num', total: true },
      ],
      filas: lineasDetalle.map(l => ({
        codigo: l.sku || '-',
        producto: [l.producto_nombre, l.combinacion].filter(Boolean).join(' · ') || '-',
        cantidad: Number(l.cantidad || 0),
        pendiente: pendPorProducto.has(Number(l.producto_id)) ? pendPorProducto.get(Number(l.producto_id)) : Number(l.cantidad || 0),
      })),
    });
  }
  bloques.push(
    {
      tipo: 'tabla',
      titulo: 'INSUMOS DEL REQUERIMIENTO',
      columnas: [
        { clave: 'codigo', label: 'Código', ancho: 16 },
        { clave: 'nombre', label: 'Producto', ancho: 38 },
        { clave: 'etapa_nombre', label: 'Etapa', ancho: 24 },
        { clave: 'categoria', label: 'Categoría', ancho: 20 },
        { clave: 'cantidad_requerida', label: 'Cant. Requerida', ancho: 24, align: 'right', formato: 'num', total: true },
        { clave: 'udm', label: 'U.M.', ancho: 12 },
        { clave: 'cantidad_a_comprar', label: 'Lote de compra', ancho: 22, align: 'right', formato: 'num', total: true },
        { clave: 'subtotal', label: 'Subtotal', ancho: 24, align: 'right', formato: 'money', total: true },
      ],
      filas: insumos.map(i => ({
        codigo: i.sku || i.codigo || skuPorProductoId.get(Number(i.producto_id)) || '-',
        nombre: i.nombre || '-',
        etapa_nombre: i.etapa_nombre || 'Sin etapa',
        categoria: i.categoria || '-',
        cantidad_requerida: Number(i.cantidad_requerida || 0),
        udm: i.udm || '',
        cantidad_a_comprar: Number(i.cantidad_a_comprar || 0),
        subtotal: Number(i.subtotal || 0),
      })),
    },
  );
  if (totalMonto > 0) {
    bloques.push({ tipo: 'totales', lineas: [], total: { label: 'TOTAL:', monto: totalMonto } });
  }
  if (pedido.observaciones) bloques.push({ tipo: 'texto', texto: `Observaciones: ${pedido.observaciones}` });
  bloques.push({ tipo: 'firmas', izquierda: 'Solicitante', derecha: 'Entrega / Recepción' });

  const cbteNro = String(pedido.pedido || '').padStart(8, '0');
  return {
    formato: 'A4',
    encabezado: encabezadoInterno('REQUERIMIENTO', pedido.codigo || (pedido.pedido ? `#${pedido.pedido}` : ''), pedido.fecha, [
      `Estado: ${pedido.estado || '-'}`,
      pedido.fecha_est ? `Fecha necesaria: ${fmtDateAr(pedido.fecha_est)}` : '',
      pedido.compl ? `Entrega: ${fmtDateAr(pedido.compl)}` : '',
    ].filter(Boolean)),
    contraparte: {
      rotulo: 'Destino:',
      nombre: pedido.contacto_nombre || '-',
      datos: pedido.plantilla_nombre ? `Producto: ${pedido.plantilla_nombre}` : '',
    },
    bloques,
    codigoBarras: codigoDocumentoUnico('D', { cuit: emp.cuit, ptoVta: '0001', cbteNro, fecha: pedido.fecha }),
    anulado: /anulad|cancelad/i.test(String(detalle.estadoActual || pedido.estado || '')),
  };
}

// Alias histórico del spec (rutas viejas /api/print/pedido).
export const specPedido = specRequerimiento;

export function detalleDesdeSnapshotOrden(snapshotJson, estadoActual) {
  try {
    const parsed = snapshotJson ? JSON.parse(snapshotJson) : null;
    if (parsed?.doc) return { orden: parsed.doc, lineas: parsed.lineas, etapas: parsed.etapas, insumosPorEtapa: parsed.insumos, estadoActual };
  } catch { /* snapshot corrupto: detalle vivo */ }
  return null;
}
