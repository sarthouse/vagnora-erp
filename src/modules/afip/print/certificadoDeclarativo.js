import { fmtDateAr } from '../../../core/print/pdfBuilder.js';

/**
 * Fase 6 (§12): certificado de retención como spec declarativo.
 * Sin firmas: es una constancia emitida por el sistema.
 */
export function specCertificado({ pago = {}, retencion = {} } = {}, emp = {}) {
  const sujeto = pago.contacto_razon_social || pago.contacto_nombre || pago.proveedor_nombre || '-';
  const domicilioSujeto = [pago.contacto_direccion, pago.contacto_localidad, pago.contacto_provincia].filter(Boolean).join(', ');

  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'CERTIFICADO DE RETENCIÓN IMPOSITIVA' },
    contraparte: null,
    bloques: [
      {
        tipo: 'seccion',
        titulo: 'Agente de retención',
        lineas: [
          { label: 'Razón social', valor: emp.razon_social || emp.nombre_fantasia || '-' },
          ...(emp.cuit ? [{ label: 'CUIT', valor: emp.cuit }] : []),
          ...(emp.condicion_iva ? [{ label: 'Condición frente al IVA', valor: emp.condicion_iva }] : []),
          ...(emp.direccion ? [{ label: 'Domicilio', valor: [emp.direccion, emp.localidad, emp.provincia].filter(Boolean).join(', ') }] : []),
        ],
      },
      {
        tipo: 'seccion',
        titulo: 'Datos del certificado',
        lineas: [
          { label: 'Certificado N°', valor: retencion.numero_certificado || pago.numero || '-' },
          { label: 'Fecha de emisión', valor: fmtDateAr(pago.fecha) || '-' },
          { label: 'Orden de pago', valor: pago.numero || `#${pago.id || ''}` },
          ...(pago.compra_numero ? [{ label: 'Comprobante origen', valor: pago.compra_numero }] : []),
        ],
      },
      {
        tipo: 'seccion',
        titulo: 'Sujeto retenido',
        lineas: [
          { label: 'Razón social / Nombre', valor: sujeto },
          { label: 'CUIT / Doc.', valor: pago.contacto_cuit || '-' },
          { label: 'Cond. IVA', valor: pago.contacto_condicion_iva || '-' },
          ...(domicilioSujeto ? [{ label: 'Domicilio', valor: domicilioSujeto }] : []),
        ],
      },
      {
        tipo: 'tabla',
        columnas: [
          { clave: 'nombre', label: 'Impuesto / Régimen', ancho: 72 },
          { clave: 'jurisdiccion_codigo', label: 'Jur.', ancho: 28 },
          { clave: 'codigo_regimen', label: 'Cód. Rég.', ancho: 28 },
          { clave: 'base_imponible', label: 'Base Imponible', ancho: 32, align: 'right', formato: 'money' },
          { clave: '_alicuota', label: 'Alíc.', ancho: 20, align: 'right' },
          { clave: 'monto', label: 'Importe Retenido', ancho: 36, align: 'right', formato: 'money', total: true },
        ],
        filas: [{
          nombre: retencion.nombre || retencion.impuesto_nombre || '-',
          jurisdiccion_codigo: retencion.jurisdiccion_codigo || '-',
          codigo_regimen: retencion.codigo_regimen || '-',
          base_imponible: Number(retencion.base_imponible || 0),
          _alicuota: retencion.alicuota !== undefined && retencion.alicuota !== null ? `${retencion.alicuota}%` : '-',
          monto: Number(retencion.monto || 0),
        }],
      },
      {
        tipo: 'totales',
        lineas: [],
        total: { label: 'TOTAL RETENIDO:', monto: Number(retencion.monto || 0) },
      },
    ],
    codigoBarras: null,
    anulado: String(pago.estado || '') === 'Anulado',
  };
}
