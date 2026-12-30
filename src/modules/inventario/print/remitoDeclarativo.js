import { resolverLetraRemito } from '../../../core/print/declarative.js';

/**
 * Fase 6 (§12): remito como spec declarativo desde la operación de stock.
 * La fuente es el snapshot congelado al confirmar la operación; sin snapshot
 * (borrador o histórico previo) se usa el detalle vivo con la misma forma.
 */

export function snapshotRemitoDesdeDetalle(detalle = {}, skuPorProductoId = {}) {
  const doc = { ...(detalle.operacion || {}) };
  delete doc.snapshot_json;
  return {
    doc,
    lineas: (detalle.lineas || []).map(l => ({
      codigo: l.codigo || skuPorProductoId[l.producto_id] || '',
      descripcion: l.descripcion || l.item_nombre || '-',
      lote: l.lote_codigo || l.lote || '',
      cantidad: Number(l.cantidad || 0),
      udm: l.udm || '',
    })),
  };
}

const TITULO_POR_TIPO = {
  recepcion: 'REMITO DE RECEPCIÓN',
  entrega: 'REMITO DE ENTREGA',
  traslado: 'REMITO DE TRASLADO INTERNO',
  remito_taller: 'REMITO DE TRASLADO A TALLER',
  ajuste: 'COMPROBANTE DE AJUSTE',
};

function tituloRemito(doc) {
  if (doc.tipo === 'recepcion' && doc.referencia_tipo === 'compra') return 'RECEPCIÓN DE COMPRA';
  return TITULO_POR_TIPO[doc.tipo] || 'REMITO';
}

export function specRemito(detalle = {}, emp = {}) {
  const doc = detalle.operacion || detalle.doc || {};
  const lineas = detalle.lineas || [];
  const letra = resolverLetraRemito(doc.cai || '');

  const datosContraparte = [
    doc.contacto_cuit ? `${doc.contacto_tipo_documento || 'CUIT'}: ${doc.contacto_cuit}` : '',
    doc.contacto_iva ? `Cond. IVA: ${doc.contacto_iva}` : '',
    [doc.contacto_direccion, doc.contacto_localidad, doc.contacto_provincia].filter(Boolean).join(', '),
    doc.contacto_telefono ? `Teléfono: ${doc.contacto_telefono}` : '',
    doc.contacto_email || '',
  ].filter(Boolean).join('\n');

  const seccionMovimiento = [
    doc.motivo ? { label: 'Comprobante / Motivo', valor: doc.motivo } : null,
    doc.referencia_externa ? { label: 'Remito del proveedor', valor: doc.referencia_externa } : null,
    doc.vendedor_nombre ? { label: 'Vendedor', valor: doc.vendedor_nombre } : null,
    doc.comisionista_nombre ? { label: 'Comisionista', valor: doc.comisionista_nombre } : null,
    doc.origen_nombre ? { label: 'Origen', valor: doc.origen_nombre } : null,
    doc.destino_nombre ? { label: 'Destino', valor: doc.destino_nombre } : null,
    doc.estado ? { label: 'Estado', valor: doc.estado } : null,
  ].filter(Boolean);

  const seccionTransporte = [
    doc.envio ? { label: 'Envío', valor: doc.envio } : (doc.metodo_envio_nombre ? { label: 'Envío', valor: doc.metodo_envio_nombre } : null),
    doc.transportista_nombre ? { label: 'Transporte', valor: doc.transportista_nombre } : null,
    doc.patente ? { label: 'Patente', valor: doc.patente } : null,
    Number(doc.bultos || 0) > 0 ? { label: 'Bultos', valor: String(doc.bultos) } : null,
    doc.codigo_seguimiento ? { label: 'Seguimiento', valor: doc.codigo_seguimiento } : null,
  ].filter(Boolean);

  const totalUnidades = lineas.reduce((s, l) => s + Number(l.cantidad || 0), 0);
  const notas = [
    ...(Array.isArray(doc.notas_internas) ? doc.notas_internas : []),
    doc.observaciones || '',
  ].filter(Boolean);

  const bloques = [
    {
      tipo: 'tabla',
      columnas: [
        { clave: 'codigo', label: 'Código', ancho: 24 },
        { clave: 'descripcion', label: 'Descripción del Producto', ancho: 72 },
        { clave: 'lote', label: 'Lote', ancho: 30 },
        { clave: 'cantidad', label: 'Cantidad', ancho: 24, align: 'right', formato: 'num', total: true },
        { clave: 'udm', label: 'UdM', ancho: 20 },
      ],
      filas: lineas.map(l => ({
        codigo: l.codigo || l.sku || '-',
        descripcion: l.descripcion || l.item_nombre || l.producto_nombre || '-',
        lote: l.lote_codigo || l.lote || '-',
        cantidad: Number(l.cantidad || 0),
        udm: l.udm || '',
      })),
    },
    { tipo: 'texto', texto: `Total de ítems: ${lineas.length} · Total de unidades: ${totalUnidades} un.`, bold: true },
  ];
  if (seccionMovimiento.length) bloques.push({ tipo: 'seccion', titulo: 'Movimiento', lineas: seccionMovimiento });
  if (seccionTransporte.length) bloques.push({ tipo: 'seccion', titulo: 'Transporte', lineas: seccionTransporte });
  if (notas.length) bloques.push({ tipo: 'texto', texto: `Observaciones: ${notas.join(' | ')}` });
  if (doc.cai && emp.afip_entorno === 'homologacion') {
    bloques.push({ tipo: 'texto', texto: '[ENTORNO DE HOMOLOGACIÓN / PRUEBAS - AFIP] Sin validez tributaria.' });
  }
  if (doc.id) {
    bloques.push({
      tipo: 'notaFiscal',
      qrUrl: `VG-OP|${doc.id}|${doc.numero || ''}`,
      leyenda: 'Escaneá para abrir esta operación en el sistema.',
    });
  }
  if (Array.isArray(detalle.firmas) && detalle.firmas.length) {
    bloques.push({ tipo: 'firmasElectronicas', firmas: detalle.firmas });
  } else {
    bloques.push({ tipo: 'firmas', izquierda: 'Firma y aclaración', derecha: 'DNI y fecha de recepción' });
  }

  return {
    formato: doc.formato || 'A4',
    encabezado: {
      tipo: 'fiscal',
      letra: letra.letra,
      codAfip: letra.codAfip,
      subLetra: letra.subLetra,
      titulo: tituloRemito(doc),
      numero: doc.numero || '',
      sinPuntoDeVenta: !letra.esFiscalOficial,
      fecha: doc.fecha,
      nroLabel: 'Remito Nro',
      extraRightLines: [
        doc.cai ? `CAI: ${doc.cai}${doc.cai_vto ? ` · Vto: ${doc.cai_vto}` : ''}` : '',
      ].filter(Boolean),
    },
    contraparte: (doc.contacto_nombre || doc.contacto_razon_social) ? {
      rotulo: doc.tipo === 'recepcion' ? 'Proveedor:' : 'Destinatario:',
      nombre: doc.contacto_razon_social || doc.contacto_nombre || '-',
      datos: datosContraparte,
    } : null,
    bloques,
    codigoBarras: doc.numero
      ? `S${String(emp.cuit || '').replace(/\D/g, '')}-${String(doc.numero).replace(/[^A-Za-z0-9]/g, '')}-${String(doc.fecha || '').replace(/\D/g, '')}`
      : null,
    anulado: String(detalle.estadoActual || doc.estado || '') === 'Anulada' || String(detalle.estadoActual || doc.estado || '') === 'Anulado',
  };
}

export function detalleDesdeSnapshotRemito(snapshotJson, estadoActual) {
  try {
    const parsed = snapshotJson ? JSON.parse(snapshotJson) : null;
    if (parsed?.doc) return { operacion: parsed.doc, lineas: parsed.lineas, estadoActual };
  } catch { /* snapshot corrupto: detalle vivo */ }
  return null;
}
