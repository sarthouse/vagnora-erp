import { codigoDocumentoUnico } from '../../../core/print/printLayout.js';

/**
 * Pilot de migración (§12, Fase 2): cobro y pago se imprimen desde un spec
 * declarativo (`core/print/declarative.js`). La fuente es el snapshot
 * congelado al confirmar (`snapshot_json`); sin snapshot (borrador o
 * histórico previo) se usa el detalle vivo con la misma forma.
 */

function dividirNumero(numero) {
  const m = String(numero || '').match(/(\d{4})-(\d{6,8})/);
  return m ? { ptoVta: m[1], cbteNro: m[2] } : { ptoVta: '0001', cbteNro: String(numero || '') };
}

function referenciaLinea(l) {
  if (l.cheque) {
    const ch = l.cheque;
    const partes = [ch.banco ? `Banco ${ch.banco}` : '', ch.numero ? `N° ${ch.numero}` : '', ch.fecha_pago ? `Vto. ${ch.fecha_pago}` : ''];
    return partes.filter(Boolean).join(' · ') || l.referencia || '-';
  }
  return l.referencia || '-';
}

function contraparteDesde(doc, esPago) {
  const nombre = doc.contacto_razon_social || doc.contacto_nombre || doc.cliente_nombre
    || doc.proveedor_nombre || (esPago ? doc.categoria_gasto : '') || '-';
  const datos = [
    doc.contacto_cuit ? `${doc.contacto_tipo_documento || 'CUIT'}: ${doc.contacto_cuit}` : (doc.cuit || ''),
    doc.contacto_condicion_iva || '',
    [doc.contacto_direccion, doc.contacto_localidad, doc.contacto_provincia].filter(Boolean).join(', '),
    doc.contacto_telefono ? `Teléfono: ${doc.contacto_telefono}` : '',
    doc.contacto_email || '',
  ].filter(Boolean).join('\n');
  return {
    rotulo: esPago ? 'Proveedor / Beneficiario:' : 'Cliente / Pagador:',
    nombre: String(nombre),
    datos,
  };
}

function specDesdeDetalle({ doc = {}, lineas = [], retenciones = [], esPago, estadoActual, cuitEmisor = '' }) {
  const esPagoBool = Boolean(esPago);
  const { ptoVta, cbteNro } = dividirNumero(doc.numero || '');
  const retencionesValidas = (retenciones || []).filter(r => Number(r.monto || 0) > 0);
  const totalBruto = Number(doc.total_bruto || doc.monto || 0);
  const bloques = [
    {
      tipo: 'tabla',
      columnas: [
        { clave: 'cuenta_nombre', label: 'Cuenta / Caja / Banco', ancho: 62 },
        { clave: 'metodo', label: 'Medio', ancho: 34 },
        { clave: '_referencia', label: 'Referencia / Cheque', ancho: 52 },
        { clave: 'monto', label: 'Importe', ancho: 32, align: 'right', formato: 'money', total: true },
      ],
      filas: lineas.map(l => ({ ...l, _referencia: referenciaLinea(l) })),
    },
  ];
  if (retencionesValidas.length) {
    bloques.push({
      tipo: 'tabla',
      titulo: 'Retenciones sufridas',
      columnas: [
        { clave: 'nombre', label: 'Concepto', ancho: 120 },
        { clave: 'monto', label: 'Monto', ancho: 40, align: 'right', formato: 'money', total: true },
      ],
      filas: retencionesValidas.map(r => ({ nombre: r.nombre || r.impuesto_nombre || 'Retención', monto: r.monto })),
    });
  }
  bloques.push({
    tipo: 'totales',
    lineas: retencionesValidas.length ? [{ label: 'Neto:', monto: Number(doc.monto || 0) }] : [],
    total: { label: 'TOTAL COMPROBANTE:', monto: totalBruto },
  });
  const concepto = doc.concepto || doc.observaciones || '';
  if (concepto) bloques.push({ tipo: 'texto', texto: `Concepto / Observaciones: ${concepto}` });
  bloques.push({
    tipo: 'firmas',
    izquierda: 'Recibí conforme / Firma:',
    subIzquierda: 'Aclaración y DNI:',
    derecha: 'Por la Empresa / Tesorería:',
    subDerecha: 'Firma autorizada',
  });

  const extraRightLines = [
    `Estado: ${doc.estado || 'Confirmado'}`,
    !esPagoBool && doc.venta_numero ? `Venta asociada: ${doc.venta_numero}`
      : esPagoBool && doc.compra_numero ? `Compra asociada: ${doc.compra_numero}` : '',
  ].filter(Boolean);

  return {
    formato: 'A4',
    encabezado: {
      tipo: 'fiscal',
      letra: 'X',
      codAfip: 'COD. 099',
      subLetra: 'DOCUMENTO NO VÁLIDO COMO FACTURA',
      titulo: esPagoBool ? 'ORDEN DE PAGO' : 'RECIBO DE COBRO',
      numero: doc.numero || '',
      sinPuntoDeVenta: true,
      fecha: doc.fecha,
      extraRightLines,
    },
    contraparte: contraparteDesde(doc, esPagoBool),
    bloques,
    codigoBarras: codigoDocumentoUnico(esPagoBool ? 'P' : 'K', { cuit: cuitEmisor, ptoVta, cbteNro, fecha: doc.fecha }),
    anulado: String(estadoActual || doc.estado || '') === 'Anulado',
  };
}

export function specCobro(detalle = {}, emp = {}) {
  return specDesdeDetalle({
    doc: detalle.cobro || detalle.doc || {},
    lineas: detalle.lineas || [],
    retenciones: detalle.retenciones || [],
    esPago: false,
    estadoActual: detalle.estadoActual,
    cuitEmisor: emp.cuit || '',
  });
}

export function specPago(detalle = {}, emp = {}) {
  return specDesdeDetalle({
    doc: detalle.pago || detalle.doc || {},
    lineas: detalle.lineas || [],
    retenciones: detalle.retenciones || [],
    esPago: true,
    estadoActual: detalle.estadoActual,
    cuitEmisor: emp.cuit || '',
  });
}

/**
 * Forma congelada que se guarda en snapshot_json al confirmar. Los datos de
 * la contraparte ya vienen enriquecidos en el detalle (getCobroById /
 * getPagoById); acá se agregan los cheques de las líneas.
 */
export function snapshotDesdeDetalle({ doc = {}, lineas = [], retenciones = [], chequesById = {} }) {
  return {
    doc,
    lineas: (lineas || []).map(l => ({
      cuenta_nombre: l.cuenta_nombre || '',
      metodo: l.metodo || '',
      referencia: l.referencia || '',
      monto: Number(l.monto || 0),
      cheque_id: l.cheque_id || null,
      ...(l.cheque_id && chequesById[l.cheque_id]
        ? { cheque: { banco: chequesById[l.cheque_id].banco || '', numero: chequesById[l.cheque_id].numero || '', fecha_pago: chequesById[l.cheque_id].fecha_pago || '' } }
        : {}),
    })),
    retenciones: (retenciones || []).map(r => ({
      nombre: r.nombre || '',
      impuesto_nombre: r.impuesto_nombre || '',
      monto: Number(r.monto || 0),
    })),
  };
}

export function detalleDesdeSnapshot(snapshotJson, estadoActual) {
  try {
    const parsed = snapshotJson ? JSON.parse(snapshotJson) : null;
    if (parsed?.doc) return { ...parsed, estadoActual };
  } catch { /* snapshot corrupto: se usa el detalle vivo */ }
  return null;
}
