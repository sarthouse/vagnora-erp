import { codigoDocumentoUnico, resolveCopyLabels } from '../../../core/print/printLayout.js';
import { resolverLetraFiscal } from '../../../core/print/declarative.js';
import { isFacturaAMonotributo } from '../../afip/services/fiscalRules.js';

/**
 * Fase 4 (§12): venta y ticket como spec declarativo. La fuente es el
 * snapshot congelado al confirmar; sin snapshot (borrador o histórico)
 * se usa el detalle vivo con la misma forma.
 */

function dividirNumero(numero) {
  const m = String(numero || '').match(/(\d{4})-(\d{6,8})/);
  return m ? { ptoVta: m[1], cbteNro: m[2] } : { ptoVta: '0001', cbteNro: String(numero || '') };
}

function subtotalLinea(l) {
  return Number(l.subtotal ?? (Number(l.cantidad || 0) * Number(l.precio_unitario || 0) * (1 - (Number(l.descuento_pct || 0) / 100))));
}

export function snapshotVentaDesdeDetalle(payload = {}, { skuPorProductoId = {}, lotePorId = {} } = {}) {
  const doc = { ...(payload.venta || {}) };
  delete doc.snapshot_json;
  return {
    doc,
    lineas: (payload.lineas || []).map(l => ({
      codigo: l.codigo || skuPorProductoId[l.producto_id] || '',
      descripcion: l.descripcion || l.producto_nombre || '-',
      lote: l.lote || lotePorId[l.lote_id] || '',
      cantidad: Number(l.cantidad || 0),
      udm: l.udm || '',
      precio_unitario: Number(l.precio_unitario || 0),
      descuento_pct: Number(l.descuento_pct || 0),
      subtotal: subtotalLinea(l),
      alicuota_iva: Number(l.alicuota_iva || 0),
    })),
    impuestos: (payload.impuestos || []).map(i => ({
      nombre: i.nombre || '',
      tipo: i.tipo || '',
      monto: Number(i.monto || 0),
    })),
  };
}

function tituloVenta(doc, fiscal, isPresupuesto) {
  if (doc.clase_documento === 'nota_credito') return 'NOTA DE CRÉDITO';
  if (doc.clase_documento === 'nota_debito') return 'NOTA DE DÉBITO';
  if (isPresupuesto) return 'PRESUPUESTO';
  if (doc.caracter === 'interno' || fiscal.letra === 'X') return 'NOTA DE PEDIDO';
  return 'FACTURA';
}

function qrUrlVenta(doc, emp, fiscal, ptoVta, cbteNro) {
  if (!doc.cae) return '';
  const recDigits = String(doc.cliente_cuit || '').replace(/\D/g, '');
  const payload = {
    ver: 1,
    fecha: String(doc.fecha || '').slice(0, 10),
    cuit: Number(String(emp.cuit || '').replace(/\D/g, '')) || 0,
    ptoVta: Number(ptoVta) || 1,
    tipoCmp: Number(String(fiscal.codAfip).replace(/\D/g, '')) || 1,
    nroCmp: Number(cbteNro) || 1,
    importe: Number(Number(doc.total || 0).toFixed(2)),
    moneda: 'PES',
    ctz: 1,
    tipoDocRec: recDigits.length === 11 ? 80 : (recDigits.length >= 7 ? 96 : 99),
    nroDocRec: Number(recDigits) || 0,
    tipoCodAut: 'E',
    codAut: Number(String(doc.cae).replace(/\D/g, '')) || 0,
  };
  return `https://www.afip.gob.ar/fe/qr/?p=${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')}`;
}

export function specVenta(detalle = {}, emp = {}, { formato } = {}) {
  const doc = detalle.venta || detalle.doc || {};
  const lineas = detalle.lineas || [];
  const impuestos = detalle.impuestos || [];
  const esTicket = String(formato || '').startsWith('ticket');
  const fiscal = resolverLetraFiscal({
    tipoComprobante: doc.tipo_comprobante || '',
    clase: doc.clase_documento || '',
    cae: doc.cae || '',
    cai: doc.cai || '',
    caracter: doc.caracter || '',
  });
  const isPresupuesto = doc.estado === 'Borrador' || doc.estado === 'Presupuesto';
  const titulo = tituloVenta(doc, fiscal, isPresupuesto);
  const { ptoVta, cbteNro } = dividirNumero(doc.numero || '');
  const discrimina = fiscal.esFiscalOficial && ['A', 'M'].includes(fiscal.letra);
  const otrosImp = impuestos.filter(i => i.tipo && i.tipo !== 'iva').reduce((s, i) => s + (Number(i.monto || 0) || 0), 0);
  const totalFinal = Number(doc.total || 0);
  const estadoActual = detalle.estadoActual || doc.estado || '';

  const conLote = !esTicket && lineas.some(l => l.lote);
  const columnasHoja = [
    { clave: 'codigo', label: 'Código', ancho: 22 },
    { clave: 'descripcion', label: 'Descripción', ancho: 51 },
    ...(conLote ? [{ clave: 'lote', label: 'Lote', ancho: 18 }] : []),
    { clave: 'cantidad', label: 'Cantidad', ancho: 15, align: 'right', formato: 'num', total: true },
    { clave: 'udm', label: 'U.M.', ancho: 20 },
    { clave: 'precio_unitario', label: 'Precio u.', ancho: 24, align: 'right', formato: 'money' },
    { clave: 'subtotal', label: 'Subtotal', ancho: 28, align: 'right', formato: 'money', total: true },
  ];
  const columnasTicket = [
    { clave: '_cantDesc', label: 'Cant. x Descripción', ancho: 48 },
    { clave: 'subtotal', label: 'Importe', ancho: 26, align: 'right', formato: 'money', total: true },
  ];

  const bloques = [
    {
      tipo: 'tabla',
      columnas: esTicket ? columnasTicket : columnasHoja,
      filas: lineas.map(l => ({
        codigo: l.codigo || l.sku || '-',
        descripcion: l.descripcion || l.producto_nombre || '-',
        lote: l.lote || '-',
        cantidad: Number(l.cantidad || 0),
        udm: l.udm || '',
        precio_unitario: Number(l.precio_unitario || 0),
        subtotal: subtotalLinea(l),
        _cantDesc: `${Number(l.cantidad || 0)} x ${l.descripcion || l.producto_nombre || '-'}`,
      })),
    },
    {
      tipo: 'totales',
      lineas: [
        ...(discrimina ? [
          { label: 'Neto Gravado:', monto: Number(doc.neto || 0) },
          { label: 'IVA Débito Fiscal:', monto: Number(doc.iva_monto || 0) },
        ] : []),
        ...(otrosImp > 0 ? [{ label: 'Otros Impuestos:', monto: otrosImp }] : []),
      ],
      total: { label: 'TOTAL:', monto: totalFinal },
    },
  ];

  if (doc.cae || doc.cai) {
    const leyendaBase = doc.cae
      ? (isFacturaAMonotributo(emp.condicion_iva, doc.cliente_condicion_iva, fiscal.letra)
        ? 'RG 5003/21: El crédito fiscal discriminado en el presente comprobante, sólo podrá ser computado a efectos del Régimen de Sostenimiento e Inclusión Fiscal (Ley 27.618).'
        : emp.afip_entorno === 'homologacion'
          ? '[ENTORNO DE HOMOLOGACIÓN / PRUEBAS - AFIP] Sin validez tributaria.'
          : 'Comprobante Autorizado por ARCA (Agencia de Recaudación y Control Aduanero).')
      : 'Comprobante de resguardo manual autorizado por ARCA (RG 100 / RG 1415).';
    // RG 1415: comprobante a consumidor final lleva la leyenda explícita.
    const esConsumidorFinal = /consumidor final/i.test(String(doc.cliente_condicion_iva || ''));
    bloques.push({
      tipo: 'notaFiscal',
      cae: doc.cae || '',
      vtoCae: doc.cae_vencimiento || '',
      cai: doc.cai || '',
      vtoCai: doc.cai_vencimiento || '',
      caeLabel: String(doc.autorizacion_tipo || '').toUpperCase() === 'CAEA' ? 'CAEA' : 'CAE',
      qrUrl: qrUrlVenta(doc, emp, fiscal, ptoVta, cbteNro),
      leyenda: esConsumidorFinal ? `${leyendaBase}\nA CONSUMIDOR FINAL` : leyendaBase,
    });
  } else if (isPresupuesto) {
    bloques.push({ tipo: 'texto', texto: 'Presupuesto / Borrador:\nDocumento comercial no válido como factura ni comprobante fiscal.\nPrecios, impuestos y disponibilidad sujetos a confirmación.' });
  } else if (!fiscal.esFiscalOficial) {
    bloques.push({ tipo: 'texto', texto: 'Aviso Informativo:\nEste comprobante es un documento interno emitido a efectos de control comercial.\nNo reemplaza a la factura fiscal electrónica emitida ante ARCA / AFIP.' });
  }

  const datosCliente = [
    doc.cliente_cuit ? `${doc.cliente_tipo_documento || 'CUIT'}: ${doc.cliente_cuit}` : '',
    doc.cliente_condicion_iva || '',
    [doc.cliente_direccion, doc.cliente_localidad, doc.cliente_provincia, doc.cliente_codigo_postal ? `(CP ${doc.cliente_codigo_postal})` : ''].filter(Boolean).join(', '),
    doc.cliente_telefono ? `Teléfono: ${doc.cliente_telefono}` : '',
    doc.cliente_email || '',
    doc.vendedor_nombre ? `Vendedor: ${doc.vendedor_nombre}` : '',
    doc.comisionista_nombre ? `Comisionista: ${doc.comisionista_nombre}` : '',
  ].filter(Boolean).join('\n');

  return {
    formato: formato || emp.print_formato_comprobante || 'A4',
    copias: resolveCopyLabels(undefined, emp.print_copias_defecto),
    encabezado: {
      tipo: 'fiscal',
      letra: fiscal.letra,
      codAfip: fiscal.codAfip,
      subLetra: fiscal.subLetra,
      titulo,
      numero: doc.numero || '',
      sinPuntoDeVenta: Boolean(isPresupuesto || doc.caracter === 'interno' || fiscal.letra === 'X'),
      fecha: doc.fecha,
    },
    contraparte: {
      rotulo: 'Cliente:',
      nombre: doc.cliente_razon_social || doc.cliente_nombre || doc.contacto_nombre || '-',
      datos: datosCliente,
    },
    bloques,
    codigoBarras: esTicket
      ? codigoDocumentoUnico('V', { ptoVta, cbteNro })
      : codigoDocumentoUnico('V', { cuit: emp.cuit, ptoVta, cbteNro, fecha: doc.fecha }),
    anulado: estadoActual === 'Anulada' || estadoActual === 'Anulado',
  };
}

export function detalleDesdeSnapshotVenta(snapshotJson, estadoActual) {
  try {
    const parsed = snapshotJson ? JSON.parse(snapshotJson) : null;
    if (parsed?.doc) return { venta: parsed.doc, lineas: parsed.lineas, impuestos: parsed.impuestos, estadoActual };
  } catch { /* snapshot corrupto: detalle vivo */ }
  return null;
}
