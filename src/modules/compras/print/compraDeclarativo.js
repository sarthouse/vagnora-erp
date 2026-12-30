import { codigoDocumentoUnico } from '../../../core/print/printLayout.js';
import { resolverLetraFiscal } from '../../../core/print/declarative.js';
import { fmtDateAr } from '../../../core/print/pdfBuilder.js';

/**
 * Fase 3 (§12): compra y orden de compra como spec declarativo.
 * La fuente es el snapshot congelado al confirmar/enviar; sin snapshot
 * (borrador o histórico previo) se usa el detalle vivo con la misma forma.
 */

function dividirNumero(numero) {
  const m = String(numero || '').match(/(\d{4})-(\d{6,8})/);
  return m ? { ptoVta: m[1], cbteNro: m[2] } : { ptoVta: '0001', cbteNro: String(numero || '') };
}

export function snapshotCompraDesdeDetalle(detalle = {}, skuPorProductoId = {}) {
  const doc = { ...(detalle.compra || {}) };
  delete doc.snapshot_json;
  return {
    doc,
    lineas: (detalle.lineas || []).map(l => ({
      codigo: l.codigo || skuPorProductoId[l.producto_id] || '',
      descripcion: l.descripcion || l.item_nombre || l.producto_nombre || '-',
      cantidad: Number(l.cantidad || 0),
      udm: l.udm || '',
      precio_unitario: Number(l.precio_unitario || 0),
      subtotal: Number(l.subtotal ?? (Number(l.cantidad || 0) * Number(l.precio_unitario || 0))),
      alicuota_iva: Number(l.alicuota_iva || 0),
    })),
    impuestos: (detalle.impuestos || []).map(i => ({
      nombre: i.nombre || '',
      tipo: i.tipo || '',
      monto: Number(i.monto || 0),
    })),
  };
}

export function specCompra(detalle = {}, emp = {}) {
  const doc = detalle.compra || detalle.doc || {};
  const lineas = detalle.lineas || [];
  const impuestos = detalle.impuestos || [];
  const fiscal = resolverLetraFiscal({
    tipoComprobante: doc.tipo_comprobante || '',
    cae: doc.cae || '',
    cai: doc.cai || '',
    caracter: doc.caracter || '',
  });
  const { ptoVta, cbteNro } = dividirNumero(doc.numero || '');
  const discrimina = fiscal.esFiscalOficial && ['A', 'M'].includes(fiscal.letra);
  const percepciones = impuestos.filter(i => i.tipo && i.tipo !== 'iva');

  const bloques = [
    {
      tipo: 'tabla',
      columnas: [
        { clave: 'codigo', label: 'Código', ancho: 24 },
        { clave: 'descripcion', label: 'Descripción', ancho: 59 },
        { clave: 'cantidad', label: 'Cantidad', ancho: 16, align: 'right', formato: 'num', total: true },
        { clave: 'udm', label: 'U.M.', ancho: 20 },
        { clave: 'precio_unitario', label: 'Precio u.', ancho: 26, align: 'right', formato: 'money' },
        { clave: 'subtotal', label: 'Subtotal', ancho: 30, align: 'right', formato: 'money', total: true },
      ],
      filas: lineas.map(l => ({
        codigo: l.codigo || l.sku || '-',
        descripcion: l.descripcion || l.item_nombre || l.producto_nombre || '-',
        cantidad: Number(l.cantidad || 0),
        udm: l.udm || '',
        precio_unitario: Number(l.precio_unitario || 0),
        subtotal: Number(l.subtotal ?? (Number(l.cantidad || 0) * Number(l.precio_unitario || 0))),
      })),
    },
    {
      tipo: 'totales',
      lineas: [
        ...(discrimina ? [
          { label: 'Neto Gravado:', monto: Number(doc.neto || 0) },
          { label: 'IVA:', monto: Number(doc.iva_monto || 0) },
        ] : []),
        ...percepciones.map(i => ({ label: `Percepción ${i.nombre || ''}:`, monto: Number(i.monto || 0) })),
      ],
      total: { label: 'TOTAL:', monto: Number(doc.total || 0) },
    },
  ];

  if (doc.cae || doc.cai) {
    bloques.push({
      tipo: 'notaFiscal',
      cae: doc.cae || '',
      vtoCae: doc.cae_vencimiento || doc.cae_vto || '',
      cai: doc.cai || '',
      vtoCai: doc.cai_vencimiento || '',
    });
  }

  const datosContraparte = [
    doc.proveedor_cuit ? `CUIT: ${doc.proveedor_cuit}` : '',
    doc.proveedor_condicion_iva || doc.condicion_iva || '',
    [doc.proveedor_direccion, doc.proveedor_localidad].filter(Boolean).join(', '),
    doc.proveedor_telefono ? `Teléfono: ${doc.proveedor_telefono}` : '',
    doc.proveedor_email || '',
  ].filter(Boolean).join('\n');

  const seccionDatos = [
    doc.numero_remito_proveedor ? { label: 'Remito del proveedor', valor: doc.numero_remito_proveedor } : null,
    doc.condicion_pago ? { label: 'Condición de pago', valor: doc.condicion_pago } : null,
    doc.estado ? { label: 'Estado', valor: doc.estado } : null,
  ].filter(Boolean);
  if (seccionDatos.length) bloques.push({ tipo: 'seccion', titulo: 'Comprobante', lineas: seccionDatos });
  if (doc.observaciones) bloques.push({ tipo: 'texto', texto: `Observaciones: ${doc.observaciones}` });

  return {
    formato: 'A4',
    encabezado: {
      tipo: 'fiscal',
      letra: fiscal.letra,
      codAfip: fiscal.codAfip,
      subLetra: fiscal.subLetra,
      titulo: 'COMPROBANTE DE COMPRA',
      numero: doc.numero || '',
      sinPuntoDeVenta: doc.caracter === 'interno',
      fecha: doc.fecha,
    },
    contraparte: {
      rotulo: 'Proveedor:',
      nombre: doc.proveedor_nombre || doc.contacto_nombre || '-',
      datos: datosContraparte,
    },
    bloques,
    codigoBarras: codigoDocumentoUnico('C', { cuit: doc.proveedor_cuit || emp.cuit, ptoVta, cbteNro, fecha: doc.fecha }),
    anulado: String(detalle.estadoActual || doc.estado || '') === 'Anulada' || String(detalle.estadoActual || doc.estado || '') === 'Anulado',
  };
}

export function snapshotOrdenCompraDesdeDetalle(detalle = {}) {
  const doc = { ...(detalle.orden || {}) };
  delete doc.snapshot_json;
  return {
    doc,
    lineas: (detalle.lineas || []).map(l => ({
      codigo: l.codigo || l.sku || '',
      descripcion: l.descripcion || l.producto_nombre || '-',
      cantidad: Number(l.cantidad || 0),
      udm: l.udm || '',
      precio_unitario: Number(l.precio_unitario || 0),
      subtotal: Number(l.subtotal ?? (Number(l.cantidad || 0) * Number(l.precio_unitario || 0))),
    })),
  };
}

export function specOrdenCompra(detalle = {}, emp = {}) {
  const doc = detalle.orden || detalle.doc || {};
  const lineas = detalle.lineas || [];
  const bloques = [
    {
      tipo: 'tabla',
      columnas: [
        { clave: 'codigo', label: 'Código', ancho: 24 },
        { clave: 'descripcion', label: 'Descripción', ancho: 59 },
        { clave: 'cantidad', label: 'Cantidad', ancho: 16, align: 'right', formato: 'num', total: true },
        { clave: 'udm', label: 'U.M.', ancho: 20 },
        { clave: 'precio_unitario', label: 'Precio u.', ancho: 26, align: 'right', formato: 'money' },
        { clave: 'subtotal', label: 'Subtotal', ancho: 30, align: 'right', formato: 'money', total: true },
      ],
      filas: lineas.map(l => ({
        codigo: l.codigo || l.sku || '-',
        descripcion: l.descripcion || l.producto_nombre || '-',
        cantidad: Number(l.cantidad || 0),
        udm: l.udm || '',
        precio_unitario: Number(l.precio_unitario || 0),
        subtotal: Number(l.subtotal ?? (Number(l.cantidad || 0) * Number(l.precio_unitario || 0))),
      })),
    },
    {
      tipo: 'totales',
      lineas: [],
      total: { label: 'TOTAL ESTIMADO:', monto: Number(doc.total_estimado ?? lineas.reduce((s, l) => s + Number(l.subtotal ?? (Number(l.cantidad || 0) * Number(l.precio_unitario || 0))), 0)) },
    },
  ];

  const seccionDatos = [
    doc.fecha_entrega_est ? { label: 'Entrega estimada', valor: fmtDateAr(doc.fecha_entrega_est) } : null,
    doc.estado ? { label: 'Estado', valor: doc.estado } : null,
  ].filter(Boolean);
  if (seccionDatos.length) bloques.push({ tipo: 'seccion', titulo: 'Orden', lineas: seccionDatos });
  if (doc.observaciones) bloques.push({ tipo: 'texto', texto: `Observaciones: ${doc.observaciones}` });
  bloques.push({ tipo: 'firmas', izquierda: 'Proveedor', derecha: 'Recepción (firma y aclaración)' });

  return {
    formato: 'A4',
    encabezado: {
      tipo: 'fiscal',
      letra: 'X',
      codAfip: 'COD. 099',
      subLetra: 'DOCUMENTO NO VÁLIDO COMO FACTURA',
      titulo: 'ORDEN DE COMPRA',
      numero: doc.numero || '',
      sinPuntoDeVenta: true,
      fecha: doc.fecha,
    },
    contraparte: {
      rotulo: 'Proveedor:',
      nombre: doc.proveedor_nombre || '-',
      datos: [
        doc.proveedor_cuit ? `CUIT: ${doc.proveedor_cuit}` : '',
        doc.proveedor_telefono ? `Teléfono: ${doc.proveedor_telefono}` : '',
        doc.proveedor_email || '',
      ].filter(Boolean).join('\n'),
    },
    bloques,
    codigoBarras: null,
    anulado: String(detalle.estadoActual || doc.estado || '') === 'Cancelada',
  };
}

export function detalleDesdeSnapshotCompra(snapshotJson, estadoActual) {
  try {
    const parsed = snapshotJson ? JSON.parse(snapshotJson) : null;
    if (parsed?.doc) return { compra: parsed.doc, lineas: parsed.lineas, impuestos: parsed.impuestos, estadoActual };
  } catch { /* snapshot corrupto: detalle vivo */ }
  return null;
}

export function detalleDesdeSnapshotOc(snapshotJson, estadoActual) {
  try {
    const parsed = snapshotJson ? JSON.parse(snapshotJson) : null;
    if (parsed?.doc) return { orden: parsed.doc, lineas: parsed.lineas, estadoActual };
  } catch { /* snapshot corrupto: detalle vivo */ }
  return null;
}
