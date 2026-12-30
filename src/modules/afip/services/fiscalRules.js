/**
 * Reglas fiscales ARCA / AFIP (RG 1415/03, Ley 27.618 / RG 5003/21, RG 5762/25).
 * SSOT (Single Source of Truth) del catálogo de comprobantes y validación de letra fiscal.
 */

import { CARACTERES_DOCUMENTO } from '../../../core/stateMachine.js';

export const COMPROBANTES_AR = [
  // Facturas Fiscales
  { code: 'FA-A', codigo_afip: '001', nombre: 'Factura A', label: '001 · Factura A', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'A', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'FA', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 10 },
  { code: 'FA-B', codigo_afip: '006', nombre: 'Factura B', label: '006 · Factura B', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'B', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'FB', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 20 },
  { code: 'FA-C', codigo_afip: '011', nombre: 'Factura C', label: '011 · Factura C', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'C', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'FC', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 30 },
  { code: 'FA-M', codigo_afip: '051', nombre: 'Factura M', label: '051 · Factura M', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'M', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'FM', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 40 },
  { code: 'FA-E', codigo_afip: '019', nombre: 'Factura de Exportación E', label: '019 · Factura de Exportación E', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'E', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'FE', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 50 },
  { code: 'FCE-A', codigo_afip: '201', nombre: 'Factura de Crédito MiPyME A', label: '201 · Factura de Crédito MiPyME A', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'A', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'FCEA', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 60 },
  { code: 'FCE-B', codigo_afip: '206', nombre: 'Factura de Crédito MiPyME B', label: '206 · Factura de Crédito MiPyME B', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'B', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'FCEB', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 70 },
  { code: 'FCE-C', codigo_afip: '211', nombre: 'Factura de Crédito MiPyME C', label: '211 · Factura de Crédito MiPyME C', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'C', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'FCEC', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 80 },
  { code: 'TKT-A', codigo_afip: '081', nombre: 'Tique Factura A', label: '081 · Tique Factura A', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'A', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'TKTA', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 90 },
  { code: 'TKT-B', codigo_afip: '082', nombre: 'Tique Factura B', label: '082 · Tique Factura B', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'B', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'TKTB', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 100 },
  { code: 'REC-A', codigo_afip: '004', nombre: 'Recibo A', label: '004 · Recibo A', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'A', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'RECA', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 110 },
  { code: 'REC-B', codigo_afip: '009', nombre: 'Recibo B', label: '009 · Recibo B', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'B', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'RECB', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 120 },
  { code: 'REC-C', codigo_afip: '015', nombre: 'Recibo C', label: '015 · Recibo C', clase: 'factura', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'C', seqBase: 'venta', group: 'Facturas Fiscales', prefijo: 'RECC', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 130 },

  // Notas de Crédito Fiscales
  { code: 'NC-A', codigo_afip: '003', nombre: 'Nota de Crédito A', label: '003 · Nota de Crédito A', clase: 'nota_credito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'A', seqBase: 'nc_venta', group: 'Notas de Crédito Fiscales', prefijo: 'NCA', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 210 },
  { code: 'NC-B', codigo_afip: '008', nombre: 'Nota de Crédito B', label: '008 · Nota de Crédito B', clase: 'nota_credito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'B', seqBase: 'nc_venta', group: 'Notas de Crédito Fiscales', prefijo: 'NCB', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 220 },
  { code: 'NC-C', codigo_afip: '013', nombre: 'Nota de Crédito C', label: '013 · Nota de Crédito C', clase: 'nota_credito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'C', seqBase: 'nc_venta', group: 'Notas de Crédito Fiscales', prefijo: 'NCC', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 230 },
  { code: 'NC-M', codigo_afip: '053', nombre: 'Nota de Crédito M', label: '053 · Nota de Crédito M', clase: 'nota_credito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'M', seqBase: 'nc_venta', group: 'Notas de Crédito Fiscales', prefijo: 'NCM', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 240 },
  { code: 'NC-E', codigo_afip: '021', nombre: 'Nota de Crédito Exportación E', label: '021 · Nota de Crédito Exportación E', clase: 'nota_credito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'E', seqBase: 'nc_venta', group: 'Notas de Crédito Fiscales', prefijo: 'NCE', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 250 },
  { code: 'NCE-A', codigo_afip: '203', nombre: 'Nota de Crédito MiPyME A', label: '203 · Nota de Crédito MiPyME A', clase: 'nota_credito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'A', seqBase: 'nc_venta', group: 'Notas de Crédito Fiscales', prefijo: 'NCEA', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 260 },
  { code: 'NCE-B', codigo_afip: '208', nombre: 'Nota de Crédito MiPyME B', label: '208 · Nota de Crédito MiPyME B', clase: 'nota_credito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'B', seqBase: 'nc_venta', group: 'Notas de Crédito Fiscales', prefijo: 'NCEB', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 270 },
  { code: 'NCE-C', codigo_afip: '213', nombre: 'Nota de Crédito MiPyME C', label: '213 · Nota de Crédito MiPyME C', clase: 'nota_credito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'C', seqBase: 'nc_venta', group: 'Notas de Crédito Fiscales', prefijo: 'NCEC', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 280 },

  // Notas de Débito Fiscales
  { code: 'ND-A', codigo_afip: '002', nombre: 'Nota de Débito A', label: '002 · Nota de Débito A', clase: 'nota_debito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'A', seqBase: 'nd_venta', group: 'Notas de Débito Fiscales', prefijo: 'NDA', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 310 },
  { code: 'ND-B', codigo_afip: '007', nombre: 'Nota de Débito B', label: '007 · Nota de Débito B', clase: 'nota_debito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'B', seqBase: 'nd_venta', group: 'Notas de Débito Fiscales', prefijo: 'NDB', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 320 },
  { code: 'ND-C', codigo_afip: '012', nombre: 'Nota de Débito C', label: '012 · Nota de Débito C', clase: 'nota_debito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'C', seqBase: 'nd_venta', group: 'Notas de Débito Fiscales', prefijo: 'NDC', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 330 },
  { code: 'ND-M', codigo_afip: '052', nombre: 'Nota de Débito M', label: '052 · Nota de Débito M', clase: 'nota_debito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'M', seqBase: 'nd_venta', group: 'Notas de Débito Fiscales', prefijo: 'NDM', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 340 },
  { code: 'ND-E', codigo_afip: '020', nombre: 'Nota de Débito Exportación E', label: '020 · Nota de Débito Exportación E', clase: 'nota_debito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'E', seqBase: 'nd_venta', group: 'Notas de Débito Fiscales', prefijo: 'NDE', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 350 },
  { code: 'NDE-A', codigo_afip: '202', nombre: 'Nota de Débito MiPyME A', label: '202 · Nota de Débito MiPyME A', clase: 'nota_debito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'A', seqBase: 'nd_venta', group: 'Notas de Débito Fiscales', prefijo: 'NDEA', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 360 },
  { code: 'NDE-B', codigo_afip: '207', nombre: 'Nota de Débito MiPyME B', label: '207 · Nota de Débito MiPyME B', clase: 'nota_debito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'B', seqBase: 'nd_venta', group: 'Notas de Débito Fiscales', prefijo: 'NDEB', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 370 },
  { code: 'NDE-C', codigo_afip: '212', nombre: 'Nota de Débito MiPyME C', label: '212 · Nota de Débito MiPyME C', clase: 'nota_debito', caracter: CARACTERES_DOCUMENTO.FISCAL, letra: 'C', seqBase: 'nd_venta', group: 'Notas de Débito Fiscales', prefijo: 'NDEC', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 380 },

  // Comprobantes Internos X
  { code: 'FX', codigo_afip: '099', nombre: 'Factura X (Interna)', label: 'FX · Factura X (Interna)', clase: 'factura', caracter: CARACTERES_DOCUMENTO.INTERNO, letra: 'X', seqBase: 'venta', group: 'Comprobantes Internos', prefijo: 'FX-', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 410 },
  { code: 'NCX', codigo_afip: '099', nombre: 'Nota de Crédito X (Interna)', label: 'NCX · Nota de Crédito X (Interna)', clase: 'nota_credito', caracter: CARACTERES_DOCUMENTO.INTERNO, letra: 'X', seqBase: 'nc_venta', group: 'Comprobantes Internos', prefijo: 'NCX-', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 420 },
  { code: 'NDX', codigo_afip: '099', nombre: 'Nota de Débito X (Interna)', label: 'NDX · Nota de Débito X (Interna)', clase: 'nota_debito', caracter: CARACTERES_DOCUMENTO.INTERNO, letra: 'X', seqBase: 'nd_venta', group: 'Comprobantes Internos', prefijo: 'NDX-', usa_ventas: 1, usa_compras: 1, activo: 1, orden: 430 },
];

export function resolveComprobanteMeta(code, fallbackClase = 'factura') {
  const norm = String(code || '').trim().toUpperCase();
  if (norm === 'INT') {
    const mapped = fallbackClase === 'nota_credito' ? 'NCX' : fallbackClase === 'nota_debito' ? 'NDX' : 'FX';
    return resolveComprobanteMeta(mapped);
  }
  const found = COMPROBANTES_AR.find(c => c.code === norm) || COMPROBANTES_AR[0];
  let seqCode = found.seqBase;
  if (found.caracter === CARACTERES_DOCUMENTO.INTERNO) {
    seqCode = `${found.seqBase}_x`;
  } else if (found.letra === 'B' || found.letra === 'C') {
    seqCode = `${found.seqBase}_${found.letra.toLowerCase()}`;
  }
  return { ...found, seqCode };
}

export function normalizeCondicionIva(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'OTRO';
  if (s === 'mono' || s.includes('monotribut')) return 'MONO';
  if (s.includes('no alcanzado')) return 'NO_ALCANZADO';
  if (s === 'ex' || s.includes('exento')) return 'EXENTO';
  if (s === 'cf' || s.includes('consumidor final')) return 'CF';
  if (s === 'ri' || (s.includes('inscripto') && !s.includes('no inscripto'))) return 'RI';
  return 'OTRO';
}

export function canonicalizeCondicionIva(raw, fallback = 'Consumidor Final') {
  const canon = normalizarCondicionIva(raw);
  if (canon) return canon;
  const s = String(raw || '').trim();
  return s || fallback;
}

export function normalizeRegimenIibb(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!s) return '';
  if (s === 'local' || s.includes('contribuyente_local')) return 'local';
  if (s === 'cm' || s === 'convenio' || s.includes('convenio_multilateral')) return 'convenio_multilateral';
  if (s.includes('simplificado')) return 'simplificado';
  if (s.includes('exento')) return 'exento';
  return s;
}

/**
 * Devuelve la letra fiscal obligatoria ('A' | 'B' | 'C') o null si el emisor no está categorizado.
 */
export function resolveLetraFiscal(emisorCondIva, receptorCondIva) {
  const emisor = normalizeCondicionIva(emisorCondIva);
  const receptor = normalizeCondicionIva(receptorCondIva);

  if (emisor === 'RI') {
    return (receptor === 'RI' || receptor === 'MONO') ? 'A' : 'B';
  }
  if (emisor === 'MONO' || emisor === 'EXENTO' || emisor === 'NO_ALCANZADO') {
    return 'C';
  }
  return null;
}

export function extractLetraComprobante(tipoComprobante) {
  const norm = String(tipoComprobante || '').trim().toUpperCase();
  if (norm === 'FX' || norm === 'NCX' || norm === 'NDX' || norm === 'INT') return 'X';
  const m = norm.match(/-(A|B|C|M|E)$/);
  return m ? m[1] : null;
}

export function resolveNotaTipoFromOrigen(origTipoComprobante, claseDocumento = 'nota_credito') {
  const norm = String(origTipoComprobante || '').trim().toUpperCase();
  const isND = claseDocumento === 'nota_debito';
  if (norm === 'FX' || norm === 'INT' || norm === 'NCX' || norm === 'NDX') {
    return isND ? 'NDX' : 'NCX';
  }
  const letra = extractLetraComprobante(norm) || 'B';
  if (norm.startsWith('FCE-')) return `${isND ? 'NDE' : 'NCE'}-${letra}`;
  return `${isND ? 'ND' : 'NC'}-${letra}`;
}

/**
 * Indica si corresponde la leyenda obligatoria RG 5003/21 (RI -> Monotributista en Factura/NC/ND A).
 */
export function isFacturaAMonotributo(emisorCondIva, receptorCondIva, tipoOrLetra) {
  const letra = String(tipoOrLetra || '').includes('-')
    ? extractLetraComprobante(tipoOrLetra)
    : String(tipoOrLetra || '').trim().toUpperCase();
  return letra === 'A'
    && normalizeCondicionIva(emisorCondIva) === 'RI'
    && normalizeCondicionIva(receptorCondIva) === 'MONO';
}

/**
 * Valida que el tipo_comprobante fiscal sea compatible con Emisor x Receptor según normativa ARCA.
 * Omite comprobantes internos ('X'), presupuestos/borradores y comprobantes de exportación ('E').
 */
export function validateComprobanteFiscal({ caracter = 'fiscal', tipoComprobante, emisorCondIva, receptorCondIva, estado = 'Confirmada' }) {
  if (caracter === CARACTERES_DOCUMENTO.INTERNO) return;
  if (estado === 'Presupuesto' || estado === 'Borrador' || estado === 'Anulada') return;

  const letra = extractLetraComprobante(tipoComprobante);
  if (!letra || letra === 'E') return;

  const expected = resolveLetraFiscal(emisorCondIva, receptorCondIva);
  if (!expected) return;

  if (expected === 'C' && letra !== 'C') {
    throw new Error(`Normativa ARCA: un emisor "${emisorCondIva}" solo puede emitir comprobantes tipo C (recibido: ${tipoComprobante}).`);
  }
  if (expected === 'A' && letra !== 'A' && letra !== 'M') {
    throw new Error(`Normativa ARCA (RG 1415 / RG 5003): para emisor Responsable Inscripto y receptor "${receptorCondIva}" corresponde comprobante tipo A (recibido: ${tipoComprobante}).`);
  }
  if (expected === 'B' && letra !== 'B') {
    throw new Error(`Normativa ARCA (RG 1415): para emisor Responsable Inscripto y receptor "${receptorCondIva || 'Consumidor Final'}" corresponde comprobante tipo B (recibido: ${tipoComprobante}).`);
  }
}

export const MONEDAS_AR = Object.freeze([
  { code: 'ARS', afip: 'PES', nombre: 'Pesos Argentinos', simbolo: '$' },
  { code: 'USD', afip: 'DOL', nombre: 'Dólares Estadounidenses', simbolo: 'US$' },
  { code: 'EUR', afip: '060', nombre: 'Euros', simbolo: '€' },
  { code: 'BRL', afip: '012', nombre: 'Reales', simbolo: 'R$' },
]);

export function normalizeMoneda(moneda = 'ARS') {
  const raw = String(moneda || 'ARS').toUpperCase().trim();
  if (raw === 'PES') return 'ARS';
  if (raw === 'DOL') return 'USD';
  return raw || 'ARS';
}

export function getMonedaAfipCode(moneda = 'ARS') {
  const norm = normalizeMoneda(moneda);
  const found = MONEDAS_AR.find(m => m.code === norm);
  return found ? found.afip : 'PES';
}

/**
 * Normalizador único de condición frente al IVA: devuelve el valor
 * canónico display o '' si el texto no se reconoce. Lo usan la carga de
 * contactos y los importadores de canales (antes cada uno tenía el suyo).
 */
/**
 * Umbral de identificación del consumidor final (RG 1415, Anexo II): desde
 * este importe la operación debe identificarse (CUIT/CUIL/CDI o DNI; para
 * extranjeros, documento de origen o pasaporte).
 */
export const UMBRAL_IDENTIFICACION_CONSUMIDOR_FINAL = 10000000;

function fechaUtc(iso) {
  const m = String(iso || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Días corridos entre dos fechas ISO (b − a). Null si alguna no es válida. */
export function diasCorridosDesde(hastaIso, desdeIso) {
  const a = fechaUtc(desdeIso);
  const b = fechaUtc(hastaIso);
  if (!a || !b) return null;
  return Math.round((b - a) / 86400000);
}

/**
 * Ventana de retroactividad de la `CbteFch` ante ARCA (Manual WSFEv1):
 * Concepto 1 (productos) hasta 5 días corridos; servicios (2/3) hasta 10.
 * Devuelve null si está dentro de ventana o un mensaje si la excede.
 */
export function mensajeVentanaFechaArca({ fecha, concepto = 1, hoy } = {}) {
  const f = String(fecha || '').slice(0, 10);
  const h = String(hoy || new Date().toISOString().slice(0, 10)).slice(0, 10);
  if (!fechaUtc(f)) return `La fecha del comprobante (${f || 'sin fecha'}) no es válida para autorizar en ARCA.`;
  const dias = diasCorridosDesde(h, f);
  const maxDias = Number(concepto) > 1 ? 10 : 5;
  if (dias !== null && dias > maxDias) {
    return `La fecha del comprobante ${f} queda fuera de la ventana de ARCA: con concepto ${Number(concepto) > 1 ? 'de servicios' : 'de productos'} solo se puede emitir hasta ${maxDias} días corridos antes (van ${dias}). Emitila con fecha de hoy o elegí otra fecha dentro de la ventana.`;
  }
  return null;
}

export function normalizarCondicionIva(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const code = normalizeCondicionIva(s);
  if (code === 'RI') return 'Responsable Inscripto';
  if (code === 'MONO') return 'Monotributo';
  if (code === 'EXENTO') return 'Exento';
  if (code === 'CF') return 'Consumidor Final';
  const norm = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (norm.includes('no alcanzado')) return 'IVA No Alcanzado';
  if (norm.includes('proveedor del exterior') || norm.includes('proveedor exterior')) return 'Proveedor del Exterior';
  if (norm.includes('cliente del exterior') || norm.includes('cliente exterior') || norm.includes('exterior')) return 'Cliente del Exterior';
  if (norm.includes('liberado') || norm.includes('19640')) return 'IVA Liberado Ley 19640';
  if (norm.includes('no categorizado') || norm === 'nc') return 'No Categorizado';
  if (norm === 'responsable') return 'Responsable Inscripto';
  return '';
}

/** Códigos AFIP de tipo de documento (único registro: emisión y Libro IVA). */
export const CODIGOS_DOCUMENTO_AFIP = Object.freeze({
  CUIT: 80,
  CUIL: 86,
  CDI: 87,
  LE: 89,
  LC: 90,
  CI: 91,
  Pasaporte: 94,
  DNI: 96,
  Otro: 99,
  'Consumidor Final': 99,
});

export function codigoDocumentoAfip(tipoDocumento) {
  const clave = String(tipoDocumento || '').trim();
  return Object.prototype.hasOwnProperty.call(CODIGOS_DOCUMENTO_AFIP, clave) ? CODIGOS_DOCUMENTO_AFIP[clave] : null;
}

/** Alias históricos de tipos de comprobante (sin guion / FC-*) → código del catálogo. */
const ALIAS_TIPO_COMPROBANTE_AFIP = Object.freeze({
  NDA: 'ND-A', NCA: 'NC-A', NDB: 'ND-B', NCB: 'NC-B', NDC: 'ND-C', NCC: 'NC-C', NDM: 'ND-M', NCM: 'NC-M',
  'FC-A': 'FA-A', 'FC-B': 'FA-B', 'FC-C': 'FA-C', 'FC-M': 'FA-M',
});

const CODIGO_AFIP_POR_TIPO = new Map(COMPROBANTES_AR.map((c) => [c.code, Number(c.codigo_afip)]));

/**
 * Tipo de comprobante fiscal por defecto según clase y letra, derivado del
 * catálogo único (ventas usa letra B, compras letra A). Devuelve el `code`
 * del catálogo o el armado por prefijo si no estuviera catalogado.
 */
export function tipoComprobanteDefaultAfip({ claseDocumento = 'factura', letra = 'B' } = {}) {
  const clase = String(claseDocumento || 'factura').trim().toLowerCase();
  const letraNorm = String(letra || 'B').trim().toUpperCase();
  const found = COMPROBANTES_AR.find((c) => c.clase === clase && c.letra === letraNorm && c.caracter === CARACTERES_DOCUMENTO.FISCAL);
  if (found) return found.code;
  const prefijo = clase === 'nota_credito' ? 'NC' : clase === 'nota_debito' ? 'ND' : 'FA';
  return `${prefijo}-${letraNorm}`;
}

/** Código numérico AFIP de un tipo de comprobante, derivado del catálogo único. */
export function codigoTipoComprobanteAfip(tipoComprobante) {
  const crudo = String(tipoComprobante || '').trim().toUpperCase();
  const canon = ALIAS_TIPO_COMPROBANTE_AFIP[crudo] || crudo;
  const n = CODIGO_AFIP_POR_TIPO.get(canon);
  return Number.isFinite(n) ? n : null;
}
