import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { DB_DIR } from '../../../db.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { MODELS } from '../../../db/models.js';
import { CARACTERES_DOCUMENTO, CLASES_DOCUMENTO, TIPOS_DOCUMENTO_IDENTIDAD, TIPOS_IMPUESTO } from '../../../core/stateMachine.js';
import {
  generateKeyAndCsr,
  signLoginTicketRequest,
  parseCertificateInfo,
} from './afipCrypto.js';
import { validateComprobanteFiscal, getMonedaAfipCode, codigoTipoComprobanteAfip, codigoDocumentoAfip, mensajeVentanaFechaArca, UMBRAL_IDENTIFICACION_CONSUMIDOR_FINAL } from './fiscalRules.js';
import { ESTADOS_VENTA } from '../../../core/stateMachine.js';
import { esCuitCuilValido } from '../../../../public/lib/ssotConstants.js';
import { domainBus } from '../../../core/eventBus.js';
import { featureEnabled } from '../../base/services/featureFlagsService.js';

const empresaRepo = new BaseRepository({ model: MODELS.empresa_config });
const empresasRepo = new BaseRepository({ model: MODELS.empresas });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const ventaLineaRepo = new BaseRepository({ model: MODELS.venta_lineas });
const puntoVentaRepo = new BaseRepository({ model: MODELS.puntos_venta });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const compraRepo = new BaseRepository({ model: MODELS.compras });
const ventaImpuestoRepo = new BaseRepository({ model: MODELS.venta_impuestos });
const impuestoConfigRepo = new BaseRepository({ model: MODELS.impuestos_config });
const asientoRepo = new BaseRepository({ model: MODELS.asientos });
const tipoComprobanteRepo = new BaseRepository({ model: MODELS.tipos_comprobante });
const afipXmlLogRepo = new BaseRepository({ model: MODELS.afip_xml_logs });
const caiRepo = new BaseRepository({ model: MODELS.punto_venta_cais });
const caeaPeriodoRepo = new BaseRepository({ model: MODELS.caea_periodos });

const ENDPOINTS = {
  homologacion: {
    wsaa: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms',
    wsfe: 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx',
    wsfex: 'https://wswhomo.afip.gov.ar/wsfexv1/service.asmx',
    wsfecred: 'https://fwshomo.afip.gov.ar/wsfecred/FECredService',
    padron: 'https://awshomo.afip.gov.ar/sr-padron/webservices/personaServiceA5',
    wscdc: 'https://wswhomo.afip.gov.ar/wscdc/service.asmx',
  },
  produccion: {
    wsaa: 'https://wsaa.afip.gov.ar/ws/services/LoginCms',
    wsfe: 'https://servicios1.afip.gov.ar/wsfev1/service.asmx',
    wsfex: 'https://servicios1.afip.gov.ar/wsfexv1/service.asmx',
    wsfecred: 'https://serviciosjava.afip.gob.ar/wsfecred/FECredService',
    padron: 'https://aws.afip.gov.ar/sr-padron/webservices/personaServiceA5',
    wscdc: 'https://servicios1.afip.gov.ar/WSCDC/service.asmx',
  },
};

// Códigos AFIP de comprobante y documento: registro único en fiscalRules
// (derivado de COMPROBANTES_AR / CODIGOS_DOCUMENTO_AFIP). No duplicar acá.

const AFIP_COND_IVA_RECEPTOR = {
  'Responsable Inscripto': 1,
  'IVA Responsable Inscripto': 1,
  Exento: 4,
  'IVA Sujeto Exento': 4,
  'Consumidor Final': 5,
  Monotributo: 6,
  Monotributista: 6,
  'Responsable Monotributo': 6,
  'No Categorizado': 7,
  'Sujeto No Categorizado': 7,
  'Proveedor del Exterior': 8,
  'Cliente del Exterior': 9,
  'IVA Liberado Ley 19640': 10,
  'IVA Liberado': 10,
  'IVA No Alcanzado': 15,
};

const AFIP_ALIC_IVA_ID = {
  0: 3,
  10.5: 4,
  21: 5,
  27: 6,
  5: 8,
  2.5: 9,
};

const AFIP_FCE_TIPOS = new Set([201, 202, 203, 206, 207, 208, 211, 212, 213]);
const afipSequenceLocks = new Map();

function withAfipSequenceLock(key, fn) {
  const prev = afipSequenceLocks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.then(() => {}, () => {}).finally(() => {
    if (afipSequenceLocks.get(key) === cleanup) {
      afipSequenceLocks.delete(key);
    }
  });
  afipSequenceLocks.set(key, cleanup);
  return next;
}

function resolveAfipTributoId(nombre = '', tipo = '') {
  const txt = `${nombre} ${tipo}`.toLowerCase();
  if (txt.includes('iibb') || txt.includes('ingresos brutos') || txt.includes('provincial')) return 7;
  if (txt.includes('municipal')) return 8;
  if (txt.includes('interno')) return 4;
  if (txt.includes('iva') && txt.includes('percep')) return 6;
  if (txt.includes('nacional') || txt.includes('ganancia')) return 1;
  return 99;
}

function buildTributosXml(ventaId, impTrib, impNeto) {
  if (impTrib <= 0) return '';
  const rows = ventaImpuestoRepo.query()
    .select('impuesto_id', 'nombre', 'tipo', 'base', 'alicuota', 'monto')
    .where('venta_id', Number(ventaId))
    .all()
    .filter(r => r.tipo !== TIPOS_IMPUESTO.IVA && Number(r.monto || 0) > 0);

  const impuestoIds = [...new Set(rows.map((r) => Number(r.impuesto_id)).filter(Boolean))];
  const tributoPorImpuesto = new Map(
    (impuestoIds.length ? impuestoConfigRepo.query().whereIn('id', impuestoIds).all() : [])
      .map((cfg) => [Number(cfg.id), cfg.tributo_afip_id]),
  );
  const nodes = rows.length > 0
    ? rows.map(r => {
      const cfgTributoId = r.impuesto_id ? tributoPorImpuesto.get(Number(r.impuesto_id)) : null;
      const id = cfgTributoId ? Number(cfgTributoId) : resolveAfipTributoId(r.nombre, r.tipo);
      const base = Number(r.base || impNeto || 0);
      const alic = Number(r.alicuota || 0);
      const imp = Number(r.monto || 0);
      return [
        '            <ar:Tributo>',
        `              <ar:Id>${id}</ar:Id>`,
        `              <ar:Desc>${escXml(String(r.nombre || 'Percepción / Tributo').slice(0, 100))}</ar:Desc>`,
        `              <ar:BaseImp>${base.toFixed(2)}</ar:BaseImp>`,
        `              <ar:Alic>${alic.toFixed(2)}</ar:Alic>`,
        `              <ar:Importe>${imp.toFixed(2)}</ar:Importe>`,
        '            </ar:Tributo>',
      ].join('\n');
    })
    : [[
      '            <ar:Tributo>',
      '              <ar:Id>99</ar:Id>',
      '              <ar:Desc>Otros Tributos / Percepciones</ar:Desc>',
      `              <ar:BaseImp>${Number(impNeto || 0).toFixed(2)}</ar:BaseImp>`,
      '              <ar:Alic>0.00</ar:Alic>',
      `              <ar:Importe>${impTrib.toFixed(2)}</ar:Importe>`,
      '            </ar:Tributo>',
    ].join('\n')];

  return `          <ar:Tributos>\n${nodes.join('\n')}\n          </ar:Tributos>`;
}

function addDaysIso(dateStr, days) {
  const base = dateStr ? new Date(`${String(dateStr).slice(0, 10)}T12:00:00Z`) : new Date();
  if (Number.isNaN(base.getTime())) return toAfipDate(new Date());
  base.setUTCDate(base.getUTCDate() + days);
  return toAfipDate(base);
}

// ── Helpers XML / SOAP ─────────────────────────────────────────────────────

function escXml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescXml(v) {
  return String(v ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractTag(xml, tagName) {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>`, 'i');
  const m = String(xml || '').match(re);
  return m ? m[1].trim() : '';
}

function extractAllBlocks(xml, tagName) {
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(String(xml || ''))) !== null) {
    out.push(m[1]);
  }
  return out;
}

// El servidor de producción de ARCA negocia DH de 1024 bits y OpenSSL 3 lo
// rechaza («dh key too small»); homologación ya usa 2048. Solo el transporte
// SOAP de AFIP baja el nivel de seguridad TLS para poder conectar en ambos.
const afipTlsAgent = new https.Agent({ minDHSize: 1024, ciphers: 'DEFAULT@SECLEVEL=1', keepAlive: true, maxSockets: 4 });

// Solo para tests: permite sustituir el transporte HTTPS por un fetch falso
// con la misma firma (url, opts) => { status, text() }.
let soapFetchForTests = null;
export function setSoapFetchForTests(fn) {
  soapFetchForTests = typeof fn === 'function' ? fn : null;
}

async function soapPost(url, soapAction, envelopeXml) {
  const headers = {
    'Content-Type': 'text/xml; charset=utf-8',
  };
  if (soapAction !== undefined && soapAction !== null) {
    headers.SOAPAction = `"${soapAction}"`;
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`URL de AFIP inválida: ${url}`);
  }
  const esHttps = parsed.protocol === 'https:';
  const text = soapFetchForTests
    ? await soapFetchForTests(url, { method: 'POST', headers, body: envelopeXml })
        .then(async (r) => ({ status: r.status ?? 200, body: await r.text() }))
    : await new Promise((resolve, reject) => {
        const req = (esHttps ? https : http).request({
          method: 'POST',
          hostname: parsed.hostname,
          port: parsed.port || (esHttps ? 443 : 80),
          path: `${parsed.pathname}${parsed.search}`,
          headers,
          agent: esHttps ? afipTlsAgent : undefined,
          timeout: 25000,
        }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('timeout', () => req.destroy(new Error('timeout de 25 s')));
        req.on('error', (err) => reject(new Error(`Error de red comunicándose con AFIP (${url}): ${err.message}`)));
        req.end(envelopeXml);
      });
  const fault = extractTag(text.body, 'faultstring');
  if (fault) {
    throw new Error(`AFIP SOAP Fault: ${unescXml(fault)}`);
  }
  if (text.status < 200 || text.status >= 300) {
    throw new Error(`AFIP HTTP ${text.status}: ${text.body.slice(0, 300)}`);
  }
  return text.body;
}

// ── Lectura / Escritura de configuración AFIP ──────────────────────────────

function resolveAfipEmpresaId() {
  return Number(getActiveEmpresaId() || 1);
}

function sufijoEntorno(entorno) {
  return entorno === 'produccion' ? '_prod' : '_homo';
}

function getEmpresaAfipRow() {
  const empId = resolveAfipEmpresaId();
  const cols = [
    'id', 'razon_social', 'cuit', 'condicion_iva',
    'afip_entorno', 'afip_private_key', 'afip_csr', 'afip_crt',
    'afip_private_key_homo', 'afip_private_key_prod', 'afip_csr_homo', 'afip_csr_prod', 'afip_crt_homo', 'afip_crt_prod',
    'afip_ta_wsfe', 'afip_ta_padron', 'afip_ta_wscdc', 'afip_ta_wsfex', 'afip_ta_wsfecred',
    'afip_cbu_fce', 'afip_fce_opcion', 'fce_umbral_monto',
  ];
  const row = empresasRepo.query().select(...cols).where('id', empId).get();
  let base;
  if (empId !== 1) {
    base = row || {};
  } else {
    const legacy = empresaRepo.query().select(...cols).where('id', 1).get();
    if (!row) {
      base = legacy || {};
    } else if (!legacy) {
      base = row;
    } else {
      base = { ...row };
      for (const k of cols) {
        if (!base[k] && legacy[k]) base[k] = legacy[k];
      }
    }
  }
  for (const f of ['afip_private_key', 'afip_private_key_homo', 'afip_private_key_prod']) {
    if (base[f]) base[f] = decryptSecret(base[f]);
  }
  // Juego activo: el del entorno vigente; si todavía no hay uno separado,
  // se usan las columnas legadas (compatibilidad con datos existentes).
  const suf = sufijoEntorno(getEntorno(base));
  base.afip_private_key = base[`afip_private_key${suf}`] || base.afip_private_key || '';
  base.afip_csr = base[`afip_csr${suf}`] || base.afip_csr || '';
  base.afip_crt = base[`afip_crt${suf}`] || base.afip_crt || '';
  return base;
}

function updateEmpresaAfip(fields) {
  const empId = resolveAfipEmpresaId();
  if (empresasRepo.findById(empId)) empresasRepo.update(empId, fields);
  if (empId === 1 && empresaRepo.findById(1)) empresaRepo.update(1, fields);
}

function getEntorno(row) {
  return row?.afip_entorno === 'produccion' ? 'produccion' : 'homologacion';
}

export function getAfipStatus() {
  const row = getEmpresaAfipRow();
  let certInfo = null;
  let certError = '';
  if (row.afip_crt) {
    try {
      certInfo = parseCertificateInfo(row.afip_crt);
    } catch (e) {
      certError = e.message;
    }
  }
  const cuitDigits = String(row.cuit || '').replace(/\D/g, '');
  const certVenceEnDias = certInfo?.validTo && Number.isFinite(Date.parse(certInfo.validTo))
    ? Math.floor((Date.parse(certInfo.validTo) - Date.now()) / 86400000)
    : null;
  const missing = [];
  if (cuitDigits.length !== 11) missing.push('CUIT de empresa (11 dígitos)');
  if (!row.afip_private_key) missing.push('clave privada');
  if (!row.afip_crt) missing.push('certificado (.crt)');
  else if (certError) missing.push(`certificado inválido (${certError})`);
  return {
    entorno: getEntorno(row),
    cuit_empresa: row.cuit || '',
    razon_social: row.razon_social || '',
    tiene_key: Boolean(row.afip_private_key),
    tiene_csr: Boolean(row.afip_csr),
    tiene_crt: Boolean(row.afip_crt),
    cert_info: certInfo,
    cert_error: certError,
    cert_vence_en_dias: certVenceEnDias,
    cert_vencido: Boolean(certInfo && certInfo.vigente === false),
    configurado: missing.length === 0,
    config_issues: missing,
  };
}

/**
 * Próximos vencimientos AFIP (certificado digital + CAI de puntos de venta)
 * dentro de la ventana pedida, incluyendo ya vencidos.
 * @param {{ dias?: number }} [opts]
 * @returns {Array<object>}
 */
export function getVencimientosAfip({ dias = 30 } = {}) {
  const hoyIso = new Date().toISOString().slice(0, 10);
  const limiteDate = new Date(`${hoyIso}T00:00:00Z`);
  limiteDate.setUTCDate(limiteDate.getUTCDate() + Math.max(0, Number(dias || 30)));
  const limiteIso = limiteDate.toISOString().slice(0, 10);
  const diasRestantes = (iso) => Math.ceil((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${hoyIso}T00:00:00Z`)) / 86400000);
  const out = [];

  const status = getAfipStatus();
  if (status.cert_info?.validTo) {
    const vence = String(status.cert_info.validTo).slice(0, 10);
    const restan = diasRestantes(vence);
    if (restan <= Number(dias || 30)) {
      out.push({
        tipo: 'certificado',
        descripcion: 'Certificado digital AFIP',
        fecha_vencimiento: vence,
        dias_restantes: restan,
        estado: restan < 0 ? 'vencido' : restan <= 30 ? 'por_vencer' : 'vigente',
      });
    }
  } else {
    out.push({
      tipo: 'certificado',
      descripcion: status.config_issues?.length ? 'Certificado AFIP sin configurar' : 'Certificado AFIP',
      fecha_vencimiento: '',
      dias_restantes: null,
      estado: 'sin_configurar',
    });
  }

  const cais = caiRepo.query('c')
    .select('c.*, pv.numero AS punto_venta_numero')
    .leftJoin('puntos_venta', 'pv', 'pv.id', 'c.punto_venta_id')
    .where('c.activo', 1)
    .all();
  for (const cai of cais) {
    const vence = String(cai.fecha_vencimiento || '').slice(0, 10);
    if (!vence) continue;
    const restan = diasRestantes(vence);
    if (restan > Number(dias || 30)) continue;
    out.push({
      tipo: 'cai',
      descripcion: `CAI ${cai.tipo_comprobante_code || ''} PV ${cai.punto_venta_numero || cai.punto_venta_id || ''}`.trim(),
      fecha_vencimiento: vence,
      dias_restantes: restan,
      estado: restan < 0 ? 'vencido' : 'por_vencer',
      cai_id: cai.id,
    });
  }

  return out.sort((a, b) => String(a.fecha_vencimiento || '9999').localeCompare(String(b.fecha_vencimiento || '9999')));
}

export function assertAfipEntornoConfigurado() {
  const status = getAfipStatus();
  if (!status.configurado) {
    throw new Error(`El entorno AFIP no está configurado (${status.config_issues.join(', ')}). Configuralo primero en Configuración → AFIP.`);
  }
  return status;
}

export function setAfipEntorno(entorno) {
  if (entorno !== 'homologacion' && entorno !== 'produccion') {
    throw new Error('Entorno AFIP inválido. Debe ser "homologacion" o "produccion"');
  }
  updateEmpresaAfip({
    afip_entorno: entorno,
    afip_ta_wsfe: '',
    afip_ta_padron: '',
    afip_ta_wscdc: '',
  });
  return getAfipStatus();
}

export function generarAfipKeys({ cn = 'vagnora' } = {}) {
  const row = getEmpresaAfipRow();
  const entorno = row?.afip_entorno === 'produccion' ? 'produccion' : 'homologacion';
  const empTag = `emp${resolveAfipEmpresaId()}_${entorno}`;
  const { privateKeyPem, csrPem } = generateKeyAndCsr({
    cuit: row.cuit,
    razonSocial: row.razon_social,
    cn,
  });
  const suf = sufijoEntorno(entorno);
  updateEmpresaAfip({
    [`afip_private_key${suf}`]: encryptSecret(privateKeyPem),
    [`afip_csr${suf}`]: csrPem,
    afip_ta_wsfe: '',
    afip_ta_padron: '',
    afip_ta_wscdc: '',
  });
  writeRestrictedAfipFile(`afip_${empTag}.key`, privateKeyPem);
  writeRestrictedAfipFile(`afip_${empTag}.csr`, csrPem);
  return getAfipStatus();
}

function writeRestrictedAfipFile(filename, content) {
  try {
    const dir = path.join(DB_DIR, 'afip_crts');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(dir, 0o700); } catch { /* Windows ACLs */ }
    const filePath = path.join(dir, filename);
    fs.writeFileSync(filePath, String(content || ''), { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(filePath, 0o600); } catch { /* Windows ACLs */ }
  } catch { /* no bloquear si el entorno de test no tiene DB_DIR escribible */ }
}

export function getAfipCsr() {
  const row = getEmpresaAfipRow();
  if (!row.afip_csr) {
    throw new Error('Todavía no se generó el CSR. Generá la clave y CSR primero.');
  }
  return row.afip_csr;
}

export function getAfipCrt() {
  const row = getEmpresaAfipRow();
  if (!row.afip_crt) {
    throw new Error('Todavía no cargaste el certificado (.crt).');
  }
  return row.afip_crt;
}

export function guardarAfipCertificado(crtPem) {
  const clean = String(crtPem || '').trim();
  if (!clean || clean.length > 65536) {
    throw new Error('El archivo de certificado es obligatorio y no puede superar los 64 KB');
  }
  if (!/-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/.test(clean)) {
    throw new Error('El archivo no es un certificado X.509 PEM válido (.crt / .pem / .cer)');
  }
  // Validar que Node pueda parsearlo
  parseCertificateInfo(clean);
  const row = getEmpresaAfipRow();
  const entorno = row?.afip_entorno === 'produccion' ? 'produccion' : 'homologacion';
  const empTag = `emp${resolveAfipEmpresaId()}_${entorno}`;
  updateEmpresaAfip({
    [`afip_crt${sufijoEntorno(entorno)}`]: clean,
    afip_ta_wsfe: '',
    afip_ta_padron: '',
    afip_ta_wscdc: '',
  });
  writeRestrictedAfipFile(`afip_${empTag}.crt`, clean);
  return getAfipStatus();
}

// ── WSAA (Autenticación y Ticket de Acceso) ────────────────────────────────

export async function getAuthToken(service = 'wsfe') {
  const row = getEmpresaAfipRow();
  const entorno = getEntorno(row);
  const cuitDigits = String(row.cuit || '').replace(/\D/g, '');
  if (cuitDigits.length !== 11) {
    throw new Error('Configurá el CUIT de la empresa (11 dígitos) antes de conectar con AFIP');
  }
  if (!row.afip_private_key || !row.afip_crt) {
    throw new Error('Falta configurar la clave privada y el certificado (.crt) de AFIP en Configuración');
  }

  const cacheCol = service === 'wsfe'
    ? 'afip_ta_wsfe'
    : service === 'wscdc'
      ? 'afip_ta_wscdc'
      : service === 'wsfex'
        ? 'afip_ta_wsfex'
        : service === 'wsfecred'
          ? 'afip_ta_wsfecred'
          : 'afip_ta_padron';
  if (row[cacheCol]) {
    try {
      const cached = JSON.parse(row[cacheCol]);
      const expMs = Date.parse(cached.expirationTime);
      if (
        cached.entorno === entorno
        && cached.token
        && cached.sign
        && Number.isFinite(expMs)
        && expMs - Date.now() > 5 * 60 * 1000
      ) {
        return { token: cached.token, sign: cached.sign, cuit: cuitDigits, entorno };
      }
    } catch {
      // Cache corrupto: regenerar
    }
  }

  const uniqueId = Math.floor(Date.now() / 1000);
  const genTime = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const expTime = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();

  const traXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<loginTicketRequest version="1.0">',
    '  <header>',
    `    <uniqueId>${uniqueId}</uniqueId>`,
    `    <generationTime>${genTime}</generationTime>`,
    `    <expirationTime>${expTime}</expirationTime>`,
    '  </header>',
    `  <service>${escXml(service)}</service>`,
    '</loginTicketRequest>',
  ].join('\n');

  const cmsBase64 = signLoginTicketRequest(traXml, row.afip_crt, row.afip_private_key);

  const soapEnvelope = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov">',
    '  <soapenv:Header/>',
    '  <soapenv:Body>',
    '    <wsaa:loginCms>',
    `      <wsaa:in0>${cmsBase64}</wsaa:in0>`,
    '    </wsaa:loginCms>',
    '  </soapenv:Body>',
    '</soapenv:Envelope>',
  ].join('\n');

  const respXml = await soapPost(ENDPOINTS[entorno].wsaa, '', soapEnvelope);
  const loginCmsReturn = unescXml(extractTag(respXml, 'loginCmsReturn'));
  const token = extractTag(loginCmsReturn, 'token');
  const sign = extractTag(loginCmsReturn, 'sign');
  const expirationTime = extractTag(loginCmsReturn, 'expirationTime') || expTime;

  if (!token || !sign) {
    throw new Error('WSAA no devolvió token/sign válidos');
  }

  updateEmpresaAfip({
    [cacheCol]: JSON.stringify({ entorno, token, sign, expirationTime }),
  });

  return { token, sign, cuit: cuitDigits, entorno };
}

// ── WSFEv1 (Facturación Electrónica) ───────────────────────────────────────

export async function checkEstadoAfip() {
  const status = getAfipStatus();
  const url = ENDPOINTS[status.entorno].wsfe;
  const envelope = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/">',
    '  <soap:Body>',
    '    <ar:FEDummy/>',
    '  </soap:Body>',
    '</soap:Envelope>',
  ].join('\n');

  try {
    const respXml = await soapPost(url, 'http://ar.gov.afip.dif.FEV1/FEDummy', envelope);
    return {
      ...status,
      wsfe: {
        appServer: extractTag(respXml, 'AppServer'),
        dbServer: extractTag(respXml, 'DbServer'),
        authServer: extractTag(respXml, 'AuthServer'),
      },
    };
  } catch (e) {
    // El estado local (clave/certificado) no depende de que ARCA responda:
    // si el dummy falla, se devuelve la configuración igual, con el error.
    return { ...status, wsfe: null, wsfe_error: e.message };
  }
}

export async function getUltimoComprobanteAfip(ptoVta, cbteTipo) {
  const { token, sign, cuit, entorno } = await getAuthToken('wsfe');
  const envelope = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/">',
    '  <soap:Body>',
    '    <ar:FECompUltimoAutorizado>',
    '      <ar:Auth>',
    `        <ar:Token>${escXml(token)}</ar:Token>`,
    `        <ar:Sign>${escXml(sign)}</ar:Sign>`,
    `        <ar:Cuit>${escXml(cuit)}</ar:Cuit>`,
    '      </ar:Auth>',
    `      <ar:PtoVta>${Number(ptoVta)}</ar:PtoVta>`,
    `      <ar:CbteTipo>${Number(cbteTipo)}</ar:CbteTipo>`,
    '    </ar:FECompUltimoAutorizado>',
    '  </soap:Body>',
    '</soap:Envelope>',
  ].join('\n');

  const respXml = await soapPost(
    ENDPOINTS[entorno].wsfe,
    'http://ar.gov.afip.dif.FEV1/FECompUltimoAutorizado',
    envelope
  );
  const errs = parseWsfeMessages(respXml, 'Err');
  if (errs.length) {
    throw new Error(`AFIP Error (${errs[0].code}): ${errs[0].msg}`);
  }
  return parseInt(extractTag(respXml, 'CbteNro') || '0', 10) || 0;
}

/**
 * FECompConsultar (Manual WSFEv1): recupera un comprobante ya autorizado por
 * tipo/PV/número. Es la vía de recuperación cuando la respuesta de
 * FECAESolicitar se pierde (timeout/red): sin esto, un reintento salta el
 * número y el CAE emitido en ARCA queda sin registrar localmente.
 */
export async function consultarComprobanteAfip({ puntoVenta, cbteTipo, cbteNro } = {}) {
  const { token, sign, cuit, entorno } = await getAuthToken('wsfe');
  const envelope = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/">',
    '  <soap:Body>',
    '    <ar:FECompConsultar>',
    '      <ar:Auth>',
    `        <ar:Token>${escXml(token)}</ar:Token>`,
    `        <ar:Sign>${escXml(sign)}</ar:Sign>`,
    `        <ar:Cuit>${escXml(cuit)}</ar:Cuit>`,
    '      </ar:Auth>',
    `      <ar:CbteTipo>${Number(cbteTipo)}</ar:CbteTipo>`,
    `      <ar:PtoVta>${Number(puntoVenta)}</ar:PtoVta>`,
    `      <ar:CbteNro>${Number(cbteNro)}</ar:CbteNro>`,
    '    </ar:FECompConsultar>',
    '  </soap:Body>',
    '</soap:Envelope>',
  ].join('\n');

  const respXml = await soapPost(
    ENDPOINTS[entorno].wsfe,
    'http://ar.gov.afip.dif.FEV1/FECompConsultar',
    envelope
  );
  const errs = parseWsfeMessages(respXml, 'Err');
  if (errs.length) {
    throw new Error(`AFIP Error (${errs[0].code}): ${errs[0].msg}`);
  }
  const cae = extractTag(respXml, 'CAE');
  if (!cae) return null;
  return {
    cae,
    cae_vto: fromAfipDate(extractTag(respXml, 'CAEFchVto')),
    fecha_cbte: fromAfipDate(extractTag(respXml, 'CbteFch')),
    importe: Number(extractTag(respXml, 'ImpTotal') || 0) || 0,
    resultado: extractTag(respXml, 'Resultado'),
    xml: respXml,
  };
}

// ── WSFEX (Facturación Electrónica de Exportación, RG 2758/4401) ─────────

function erroresFex(respXml) {
  return extractAllBlocks(respXml, 'FEXErr').map((b) => ({
    code: extractTag(b, 'ErrCode'),
    msg: unescXml(extractTag(b, 'ErrMsg')),
  }));
}

async function getUltimoComprobanteExportacion(ptoVta, cbteTipo) {
  const { token, sign, cuit, entorno } = await getAuthToken('wsfex');
  const envelope = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.fexv1/">',
    '  <soap:Body>',
    '    <ar:FEXGetLast_CMP>',
    '      <ar:Auth>',
    `        <ar:Token>${escXml(token)}</ar:Token>`,
    `        <ar:Sign>${escXml(sign)}</ar:Sign>`,
    `        <ar:Cuit>${escXml(cuit)}</ar:Cuit>`,
    `        <ar:Pto_venta>${Number(ptoVta)}</ar:Pto_venta>`,
    `        <ar:Cbte_Tipo>${Number(cbteTipo)}</ar:Cbte_Tipo>`,
    '      </ar:Auth>',
    '    </ar:FEXGetLast_CMP>',
    '  </soap:Body>',
    '</soap:Envelope>',
  ].join('\n');
  const respXml = await soapPost(ENDPOINTS[entorno].wsfex, 'http://ar.gov.afip.dif.fexv1/FEXGetLast_CMP', envelope);
  const errs = erroresFex(respXml);
  if (errs.length) throw new Error(`AFIP WSFEX Error (${errs[0].code}): ${errs[0].msg}`);
  return parseInt(extractTag(respXml, 'Cbte_nro') || '0', 10) || 0;
}

export async function emitirExportacionAfipInterno(ventaId, cbteTipoPre) {
  assertAfipEntornoConfigurado();
  const venta = ventaRepo.findById(ventaId);
  if (!venta) throw new Error('Venta no encontrada');
  if (venta.caracter !== CARACTERES_DOCUMENTO.FISCAL) throw new Error('Solo los comprobantes con carácter Fiscal pueden solicitar CAE en AFIP');
  if (venta.cae) throw new Error(`Este comprobante ya posee CAE (${venta.cae})`);
  const cbteTipo = Number(cbteTipoPre || codigoTipoComprobanteAfip(venta.tipo_comprobante));
  if (![19, 20, 21].includes(cbteTipo)) throw new Error('WSFEX solo autoriza comprobantes tipo E (19/20/21)');

  const ptoVtaNum = parseInt(String(venta.punto_venta || '').replace(/\D/g, ''), 10);
  if (!ptoVtaNum) throw new Error('La venta no tiene un Punto de Venta válido asignado');
  const pvRow = puntoVentaRepo.query().where('numero', ptoVtaNum).get();
  if (!pvRow || !pvRow.es_electronica) {
    throw new Error(`El Punto de Venta ${String(ptoVtaNum).padStart(4, '0')} no está marcado como Facturación Electrónica (WS) en Configuración`);
  }

  const conceptoVenta = [1, 2, 3].includes(Number(venta.afip_concepto)) ? Number(venta.afip_concepto) : 1;
  const ventanaMsg = mensajeVentanaFechaArca({ fecha: venta.fecha, concepto: conceptoVenta });
  if (ventanaMsg) throw new Error(ventanaMsg);

  const tipoExpo = Number(venta.exp_tipo) === 2 ? 2 : 1;
  if (tipoExpo === 2 && !venta.afip_fch_pago) {
    throw new Error('La exportación de servicios requiere la fecha de pago (cargala en la ficha de la venta).');
  }
  if (tipoExpo === 1 && (!String(venta.exp_permiso_embarque || '').trim() || !String(venta.exp_incoterm || '').trim())) {
    throw new Error('La exportación de bienes requiere permiso de embarque e Incoterm (cargalos en la ficha de la venta).');
  }

  const contacto = contactoRepo.findById(venta.contacto_id) || {};
  const cliente = String(contacto.razon_social || contacto.nombre || venta.cliente_nombre || '').trim();
  if (!cliente) throw new Error('La venta de exportación requiere el cliente identificado.');
  const domicilioCliente = [contacto.direccion, contacto.localidad, contacto.provincia].filter(Boolean).join(', ');
  const lineas = ventaLineaRepo.query().where('venta_id', Number(ventaId)).orderBy('orden', 'ASC').all();
  if (!lineas.length) throw new Error('La venta de exportación no tiene líneas para informar.');

  const empId = resolveAfipEmpresaId();
  const lockKey = `${empId}:wsfex:${ptoVtaNum}:${cbteTipo}`;
  return withAfipSequenceLock(lockKey, async () => {
    const { token, sign, cuit, entorno } = await getAuthToken('wsfex');
    const fresh = ventaRepo.findById(ventaId);
    if (fresh?.cae) throw new Error(`Este comprobante ya posee CAE (${fresh.cae})`);
    const cbteNro = (await getUltimoComprobanteExportacion(ptoVtaNum, cbteTipo)) + 1;
    const total = Number(Number(venta.total || 0).toFixed(2));
    const monId = getMonedaAfipCode(venta.moneda);
    const monCtz = Number(venta.tipo_cambio || 1) > 0 ? Number(venta.tipo_cambio) : 1;

    let cmpsAsocXml = '';
    if ((venta.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO || venta.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO) && venta.comprobante_origen_id) {
      const orig = ventaRepo.query().select('tipo_comprobante', 'punto_venta', 'numero').where('id', Number(venta.comprobante_origen_id)).get();
      const origTipo = orig ? codigoTipoComprobanteAfip(orig.tipo_comprobante) : null;
      const origNro = parseInt(String(orig?.numero || '').match(/(\d+)$/)?.[1] || '0', 10);
      if (orig && origTipo && origNro > 0) {
        cmpsAsocXml = [
          '        <ar:Cmps_asoc>',
          '          <ar:Cmp_asoc>',
          `            <ar:Cbte_tipo>${origTipo}</ar:Cbte_tipo>`,
          `            <ar:Cbte_punto_vta>${parseInt(String(orig.punto_venta || ptoVtaNum).replace(/\D/g, ''), 10) || ptoVtaNum}</ar:Cbte_punto_vta>`,
          `            <ar:Cbte_nro>${origNro}</ar:Cbte_nro>`,
          `            <ar:Cbte_cuit>${String(cuit).replace(/\D/g, '')}</ar:Cbte_cuit>`,
          '          </ar:Cmp_asoc>',
          '        </ar:Cmps_asoc>',
        ].join('\n');
      }
    }

    const permisosXml = tipoExpo === 1 ? [
      '        <ar:Permisos>',
      '          <ar:Permiso>',
      `            <ar:Id_permiso>${escXml(String(venta.exp_permiso_embarque).trim())}</ar:Id_permiso>`,
      `            <ar:Dst_merc>${Number(String(venta.exp_destino_mercaderia || '').replace(/\D/g, '')) || 0}</ar:Dst_merc>`,
      '          </ar:Permiso>',
      '        </ar:Permisos>',
    ].join('\n') : '';

    const itemsXml = lineas.map((l) => {
      const qty = Number(l.cantidad || 0);
      const tot = Number(l.subtotal || 0);
      const precioUni = qty > 0 ? tot / qty : Number(l.precio_unitario || 0);
      return [
        '          <ar:Item>',
        `            <ar:Pro_codigo>${escXml(String(l.producto_id || l.descripcion || '').slice(0, 30))}</ar:Pro_codigo>`,
        `            <ar:Pro_ds>${escXml(String(l.descripcion || 'Item').slice(0, 200))}</ar:Pro_ds>`,
        `            <ar:Pro_qty>${qty}</ar:Pro_qty>`,
        '            <ar:Pro_umed>7</ar:Pro_umed>',
        `            <ar:Pro_precio_uni>${precioUni.toFixed(2)}</ar:Pro_precio_uni>`,
        `            <ar:Pro_bonificacion>${(Number(l.descuento_pct || 0) > 0 ? (tot * Number(l.descuento_pct || 0)) / (100 + Number(l.descuento_pct || 0)) : 0).toFixed(2)}</ar:Pro_bonificacion>`,
        `            <ar:Pro_total_item>${tot.toFixed(2)}</ar:Pro_total_item>`,
        '          </ar:Item>',
      ].join('\n');
    }).join('\n');

    const envelope = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.fexv1/">',
      '  <soap:Body>',
      '    <ar:FEXAuthorize>',
      '      <ar:Auth>',
      `        <ar:Token>${escXml(token)}</ar:Token>`,
      `        <ar:Sign>${escXml(sign)}</ar:Sign>`,
      `        <ar:Cuit>${escXml(cuit)}</ar:Cuit>`,
      '      </ar:Auth>',
      '      <ar:Cmp>',
      `        <ar:Id>${Math.floor(Date.now() / 1000)}</ar:Id>`,
      `        <ar:Fecha_cbte>${toAfipDate(venta.fecha)}</ar:Fecha_cbte>`,
      `        <ar:Cbte_Tipo>${cbteTipo}</ar:Cbte_Tipo>`,
      `        <ar:Punto_vta>${ptoVtaNum}</ar:Punto_vta>`,
      `        <ar:Cbte_nro>${cbteNro}</ar:Cbte_nro>`,
      `        <ar:Tipo_expo>${tipoExpo}</ar:Tipo_expo>`,
      `        <ar:Permiso_existente>${tipoExpo === 1 ? 'S' : 'N'}</ar:Permiso_existente>`,
      ...(permisosXml ? [permisosXml] : []),
      `        <ar:Dst_cmp>${Number(String(venta.exp_pais_destino || '').replace(/\D/g, '')) || 0}</ar:Dst_cmp>`,
      `        <ar:Cliente>${escXml(cliente)}</ar:Cliente>`,
      `        <ar:Cuit_pais_cliente>${String(venta.exp_pais_destino || '').replace(/\D/g, '') || 0}</ar:Cuit_pais_cliente>`,
      `        <ar:Domicilio_cliente>${escXml(domicilioCliente)}</ar:Domicilio_cliente>`,
      `        <ar:Id_impositivo>${escXml(String(contacto.cuit || ''))}</ar:Id_impositivo>`,
      `        <ar:Moneda_Id>${monId}</ar:Moneda_Id>`,
      `        <ar:Moneda_ctz>${monCtz}</ar:Moneda_ctz>`,
      `        <ar:CanMisMonExt>${venta.afip_can_mis_mon_ext === 'S' ? 'S' : 'N'}</ar:CanMisMonExt>`,
      `        <ar:Obs_comerciales>${escXml(String(venta.observaciones || '').slice(0, 200))}</ar:Obs_comerciales>`,
      `        <ar:Imp_total>${total.toFixed(2)}</ar:Imp_total>`,
      ...(cmpsAsocXml ? [cmpsAsocXml] : []),
      `        <ar:Forma_pago>${escXml(String(venta.fecha_vencimiento || venta.afip_fch_pago || venta.fecha || '').slice(0, 50))}</ar:Forma_pago>`,
      ...(tipoExpo === 1 ? [`        <ar:Incoterms>${escXml(String(venta.exp_incoterm || '').trim().toUpperCase())}</ar:Incoterms>`] : []),
      '        <ar:Idioma_cbte>1</ar:Idioma_cbte>',
      '        <ar:Items>',
      itemsXml,
      '        </ar:Items>',
      ...(venta.afip_fch_pago ? [`        <ar:Fecha_pago>${toAfipDate(venta.afip_fch_pago)}</ar:Fecha_pago>`] : []),
      '      </ar:Cmp>',
      '    </ar:FEXAuthorize>',
      '  </soap:Body>',
      '</soap:Envelope>',
    ].filter(Boolean).join('\n');

    const respXml = await soapPost(ENDPOINTS[entorno].wsfex, 'http://ar.gov.afip.dif.fexv1/FEXAuthorize', envelope);
    const errs = erroresFex(respXml);
    const resultado = extractTag(respXml, 'Resultado');
    const cae = extractTag(respXml, 'Cae');
    const caeFchVto = fromAfipDate(extractTag(respXml, 'Fch_venc_Cae'));
    const pvPad = String(ptoVtaNum).padStart(4, '0');
    const nroPad = String(cbteNro).padStart(8, '0');
    const prefixMatch = String(venta.numero || '').match(/^([A-Z-]+)\s+/);
    const prefix = prefixMatch ? prefixMatch[1] : String(venta.tipo_comprobante || 'FA').replace('-', '');
    const numeroOficial = `${prefix} ${pvPad}-${nroPad}`;
    archiveAfipXml({
      entorno, servicio: 'wsfex', operacion: 'FEXAuthorize', entidadTipo: 'venta', entidadId: ventaId,
      referencia: numeroOficial, resultado: resultado || 'ERROR', cae, requestXml: envelope, responseXml: respXml,
    });
    if (resultado !== 'A' || !cae) {
      const detail = errs.map((m) => `[${m.code}] ${m.msg}`).join('; ') || unescXml(extractTag(respXml, 'Motivos_Obs')) || 'Solicitud WSFEX rechazada por AFIP';
      throw new Error(detail);
    }
    ventaRepo.update(ventaId, { cae, cae_vto: caeFchVto, numero: numeroOficial, afip_entorno: entorno, autorizacion_tipo: 'CAE' });
    return { cae, cae_vto: caeFchVto, entorno, cbte_nro: cbteNro, punto_venta: pvPad, cbte_tipo: cbteTipo, numero: numeroOficial, observaciones: [], avisos: [] };
  });
}

const PARAMETROS_WSFE_PERMITIDOS = new Set([
  'FEParamGetTiposIva',
  'FEParamGetTiposTributos',
  'FEParamGetTiposComprobante',
  'FEParamGetTiposConcepto',
  'FEParamGetTiposDocumento',
  'FEParamGetTiposMonedas',
]);

export async function consultarParametroWsfe(nombre) {
  if (!PARAMETROS_WSFE_PERMITIDOS.has(nombre)) {
    throw new Error(`Parámetro WSFE no soportado: ${nombre}`);
  }
  const { token, sign, cuit, entorno } = await getAuthToken('wsfe');
  const envelope = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/">',
    '  <soap:Body>',
    `    <ar:${nombre}>`,
    '      <ar:Auth>',
    `        <ar:Token>${escXml(token)}</ar:Token>`,
    `        <ar:Sign>${escXml(sign)}</ar:Sign>`,
    `        <ar:Cuit>${escXml(cuit)}</ar:Cuit>`,
    '      </ar:Auth>',
    `    </ar:${nombre}>`,
    '  </soap:Body>',
    '</soap:Envelope>',
  ].join('\n');

  const respXml = await soapPost(
    ENDPOINTS[entorno].wsfe,
    `http://ar.gov.afip.dif.FEV1/${nombre}`,
    envelope,
  );
  const errs = parseWsfeMessages(respXml, 'Err');
  if (errs.length) {
    throw new Error(`AFIP Error (${errs[0].code}): ${errs[0].msg}`);
  }
  const items = [];
  // La respuesta real de WSFE puede venir sin prefijo de namespace
  // (<Id>/<Desc>) o con él (<ar:Id>/<ar:Desc>); se aceptan ambos.
  const rxPar = /<(?:ar:)?Id>([^<]+)<\/(?:ar:)?Id>\s*<(?:ar:)?Desc>([^<]*)<\/(?:ar:)?Desc>/g;
  let m;
  while ((m = rxPar.exec(respXml)) !== null) {
    const idNum = Number(String(m[1]).trim());
    items.push({ id: Number.isFinite(idNum) ? idNum : String(m[1]).trim(), desc: unescXml(String(m[2]).trim()) });
  }
  return { nombre, entorno, items };
}

export async function verificarParametrosAfip() {
  const [tributos, ivas] = await Promise.allSettled([
    consultarParametroWsfe('FEParamGetTiposTributos'),
    consultarParametroWsfe('FEParamGetTiposIva'),
  ]);
  const desempaquetar = (res, nombre) => (res.status === 'fulfilled'
    ? { items: res.value.items, entorno: res.value.entorno, error: null }
    : { items: [], entorno: null, error: res.reason?.message || `Error al consultar ${nombre}` });
  const trib = desempaquetar(tributos, 'FEParamGetTiposTributos');
  const iva = desempaquetar(ivas, 'FEParamGetTiposIva');
  return {
    entorno: trib.entorno || iva.entorno,
    tributos: trib.items,
    ivas: iva.items,
    errores: [trib.error, iva.error].filter(Boolean),
  };
}

function parseWsfeMessages(xml, blockTag) {
  return extractAllBlocks(xml, blockTag).map((b) => ({
    code: extractTag(b, 'Code'),
    msg: unescXml(extractTag(b, 'Msg')),
  }));
}

function toAfipDate(isoDate) {
  const clean = String(isoDate || '').replace(/\D/g, '');
  if (clean.length >= 8) return clean.slice(0, 8);
  const now = new Date();
  return now.toISOString().slice(0, 10).replace(/-/g, '');
}

function fromAfipDate(yyyymmdd) {
  const s = String(yyyymmdd || '').replace(/\D/g, '');
  if (s.length === 8) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return s;
}

function avisarErrorEmisionAfip(ventaId, err) {
  try {
    const venta = ventaId ? ventaRepo.findById(Number(ventaId)) : null;
    const mensaje = String(err?.message || err || 'Error de emisión').slice(0, 300);
    const codigoMatch = mensaje.match(/\[(\d+)\]/);
    domainBus.emit('afip.error_emision', {
      empresa_id: resolveAfipEmpresaId() || venta?.empresa_id || 1,
      tipo_comprobante: venta?.tipo_comprobante || '',
      numero: venta?.numero || '',
      codigo: codigoMatch ? codigoMatch[1] : '',
      mensaje,
    });
  } catch {
    // El aviso nunca tapa el error original de emisión.
  }
}

export async function emitirFacturaAfip(ventaId) {
  try {
    return await emitirFacturaAfipInterno(ventaId);
  } catch (err) {
    avisarErrorEmisionAfip(ventaId, err);
    throw err;
  }
}

async function emitirFacturaAfipInterno(ventaId) {
  assertAfipEntornoConfigurado();
  const venta = ventaRepo.findById(ventaId);
  if (!venta) throw new Error('Venta no encontrada');
  if (venta.caracter !== CARACTERES_DOCUMENTO.FISCAL) {
    throw new Error('Solo los comprobantes con carácter Fiscal pueden solicitar CAE en AFIP');
  }
  if (venta.cae) {
    throw new Error(`Este comprobante ya posee CAE (${venta.cae})`);
  }

  const ptoVtaNum = parseInt(String(venta.punto_venta || '').replace(/\D/g, ''), 10);
  if (!ptoVtaNum) {
    throw new Error('La venta no tiene un Punto de Venta válido asignado');
  }
  const pvRow = puntoVentaRepo.query().where('numero', ptoVtaNum).get();
  if (!pvRow || !pvRow.es_electronica) {
    throw new Error(`El Punto de Venta ${String(ptoVtaNum).padStart(4, '0')} no está marcado como Facturación Electrónica (WSFE) en Configuración`);
  }

  const cbteTipo = codigoTipoComprobanteAfip(venta.tipo_comprobante);
  if (!cbteTipo) {
    throw new Error(`El tipo de comprobante "${venta.tipo_comprobante}" no tiene código AFIP WSFE mapeado`);
  }

  const contacto = contactoRepo.findById(venta.contacto_id);
  if (!contacto) throw new Error('Contacto/cliente no encontrado');

  const empRow = getEmpresaAfipRow();
  const empIva = empRow?.condicion_iva || '';
  validateComprobanteFiscal({
    caracter: venta.caracter || 'fiscal',
    tipoComprobante: venta.tipo_comprobante,
    emisorCondIva: empIva,
    receptorCondIva: contacto.condicion_iva || 'Consumidor Final',
    estado: ESTADOS_VENTA.CONFIRMADA,
  });

  // Ventana de retroactividad de la CbteFch (Manual WSFEv1): productos 5
  // días corridos, servicios 10. Bloquear antes de pedir el CAE.
  const conceptoVenta = [1, 2, 3].includes(Number(venta.afip_concepto)) ? Number(venta.afip_concepto) : 1;
  const ventanaMsg = mensajeVentanaFechaArca({ fecha: venta.fecha, concepto: conceptoVenta });
  if (ventanaMsg) throw new Error(ventanaMsg);

  // Exportación (tipos 19/20/21): se autoriza por WSFEX, no por WSFEv1.
  if ([19, 20, 21].includes(cbteTipo)) {
    return emitirExportacionAfipInterno(ventaId, cbteTipo);
  }

  const docNroDigits = String(contacto.cuit || '').replace(/\D/g, '');
  let docTipo = codigoDocumentoAfip(contacto.tipo_documento) ?? (docNroDigits.length === 11 ? 80 : docNroDigits.length >= 7 ? 96 : 99);
  let docNro = docTipo === 99 ? 0 : (docNroDigits || '0');
  if (docTipo !== 99 && !docNroDigits) {
    docTipo = 99;
    docNro = 0;
  }
  if (docTipo === 80 && !esCuitCuilValido(docNroDigits)) {
    throw new Error('El CUIT del cliente no es válido: revisá el documento del contacto antes de emitir.');
  }
  if (docTipo === 99 && [1, 2, 3, 4, 51, 52, 53, 201, 202, 203].includes(cbteTipo)) {
    throw new Error(`El comprobante ${venta.tipo_comprobante} requiere CUIT/DNI identificado en el cliente (no admite Consumidor Final anónimo).`);
  }

  // CondicionIVAReceptorId es obligatorio desde el 1/12/2026 (RG 5616 /
  // Manual WSFEv1 v4.8): sin condición reconocida no se emite, en vez de
  // caer en un default silencioso que ARCA puede rechazar o mal imputar.
  const condIvaId = AFIP_COND_IVA_RECEPTOR[contacto.condicion_iva || 'Consumidor Final'];
  if (condIvaId === undefined) {
    throw new Error(`El receptor no tiene una condición frente al IVA reconocida ("${contacto.condicion_iva || 'sin cargar'}"). Cargala en la ficha del contacto antes de emitir.`);
  }
  // RG 1415: desde el umbral, el consumidor final debe estar identificado.
  if (condIvaId === 5 && docTipo === 99 && Number(venta.total || 0) >= UMBRAL_IDENTIFICACION_CONSUMIDOR_FINAL) {
    throw new Error(`Operación a consumidor final por $${Number(venta.total).toLocaleString('es-AR')}: desde $${UMBRAL_IDENTIFICACION_CONSUMIDOR_FINAL.toLocaleString('es-AR')} el receptor debe estar identificado (CUIT/CUIL/CDI, DNI o pasaporte). Cargá el documento del cliente antes de emitir.`);
  }
  const esFce = AFIP_FCE_TIPOS.has(cbteTipo);
  const esFacturaFce = [201, 206, 211].includes(cbteTipo);
  const cbuFce = String(empRow?.afip_cbu_fce || '').replace(/\D/g, '');
  if (esFacturaFce && cbuFce.length !== 22) {
    throw new Error('Para emitir Factura de Crédito Electrónica (FCE) configurá el CBU de 22 dígitos en Ajustes de Empresa.');
  }

  const empId = resolveAfipEmpresaId();
  const lockKey = `${empId}:${ptoVtaNum}:${cbteTipo}`;

  return withAfipSequenceLock(lockKey, async () => {
    const freshVenta = ventaRepo.findById(ventaId);
    if (freshVenta?.cae) {
      throw new Error(`Este comprobante ya posee CAE (${freshVenta.cae})`);
    }

    const { token, sign, cuit, entorno } = await getAuthToken('wsfe');
    const ultimo = await getUltimoComprobanteAfip(ptoVtaNum, cbteTipo);
    const cbteNro = ultimo + 1;
    const cbteFch = toAfipDate(venta.fecha);

    // Tipos C (11, 12, 13, 15, 211, 212, 213) no discriminan IVA
    const esTipoC = [11, 12, 13, 15, 211, 212, 213].includes(cbteTipo);
    const total = Number(Number(venta.total || 0).toFixed(2));
    const impTrib = Number(Number(venta.otros_impuestos_monto || 0).toFixed(2));

    let impNeto = 0;
    let impIva = 0;
    let impOpEx = 0;
    const impTotConc = 0;
    let ivaXml = '';

    if (esTipoC) {
      impNeto = Number((total - impTrib).toFixed(2));
      impIva = 0;
    } else {
      const lineas = ventaLineaRepo.query().select('alicuota_iva', 'iva_monto', 'subtotal').where('venta_id', Number(ventaId)).all();
      const porAlic = new Map();
      for (const l of lineas) {
        const rate = Number(l.alicuota_iva || 0);
        const base = Number(l.subtotal || 0);
        const iva = Number(l.iva_monto || 0);
        const prev = porAlic.get(rate) || { base: 0, iva: 0 };
        prev.base += base;
        prev.iva += iva;
        porAlic.set(rate, prev);
      }
      if (porAlic.size === 0) {
        porAlic.set(Number(venta.alicuota_iva || 0), {
          base: Number(venta.neto || 0),
          iva: Number(venta.iva_monto || 0),
        });
      }
      const alicNodes = [];
      for (const [rate, vals] of porAlic.entries()) {
        const baseImp = Number(vals.base.toFixed(2));
        const importe = Number(vals.iva.toFixed(2));
        const id = AFIP_ALIC_IVA_ID[rate] ?? (rate === 0 ? 3 : 5);
        impNeto += baseImp;
        impIva += importe;
        alicNodes.push([
          '            <ar:AlicIva>',
          `              <ar:Id>${id}</ar:Id>`,
          `              <ar:BaseImp>${baseImp.toFixed(2)}</ar:BaseImp>`,
          `              <ar:Importe>${importe.toFixed(2)}</ar:Importe>`,
          '            </ar:AlicIva>',
        ].join('\n'));
      }
      impNeto = Number(impNeto.toFixed(2));
      impIva = Number(impIva.toFixed(2));
      if (alicNodes.length) {
        ivaXml = `          <ar:Iva>\n${alicNodes.join('\n')}\n          </ar:Iva>`;
      }
    }

    const sumaImportes = Number((impTotConc + impNeto + impOpEx + impTrib + impIva).toFixed(2));
    if (Math.abs(total - sumaImportes) > 0.05) {
      throw new Error(`Descuadre fiscal antes de enviar a ARCA: Total=${total.toFixed(2)} vs Suma=${sumaImportes.toFixed(2)}`);
    }

    const concepto = [1, 2, 3].includes(Number(venta.afip_concepto)) ? Number(venta.afip_concepto) : 1;
    const fchVtoPago = venta.fecha_vencimiento ? toAfipDate(venta.fecha_vencimiento) : (esFacturaFce ? addDaysIso(venta.fecha, 30) : cbteFch);
    const fechasServicioXml = [];
    if (concepto > 1) {
      const fchDesde = venta.afip_fch_serv_desde ? toAfipDate(venta.afip_fch_serv_desde) : cbteFch;
      const fchHasta = venta.afip_fch_serv_hasta ? toAfipDate(venta.afip_fch_serv_hasta) : cbteFch;
      fechasServicioXml.push(
        `            <ar:FchServDesde>${fchDesde}</ar:FchServDesde>`,
        `            <ar:FchServHasta>${fchHasta}</ar:FchServHasta>`,
        `            <ar:FchVtoPago>${fchVtoPago}</ar:FchVtoPago>`,
      );
    } else if (esFacturaFce) {
      fechasServicioXml.push(`            <ar:FchVtoPago>${fchVtoPago}</ar:FchVtoPago>`);
    }

    const monId = getMonedaAfipCode(venta.moneda);
    const monCotiz = Number(venta.tipo_cambio || 1) > 0 ? Number(venta.tipo_cambio || 1) : 1;
    const canMisMonExtXml = monId !== 'PES'
      ? `            <ar:CanMisMonExt>${venta.afip_can_mis_mon_ext === 'S' ? 'S' : 'N'}</ar:CanMisMonExt>`
      : '';

    const tributosXml = buildTributosXml(ventaId, impTrib, impNeto);

    // Comprobante asociado para NC / ND
    let cbtesAsocXml = '';
    if ((venta.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO || venta.clase_documento === CLASES_DOCUMENTO.NOTA_DEBITO) && venta.comprobante_origen_id) {
      const orig = ventaRepo.query().select('tipo_comprobante', 'punto_venta', 'numero', 'fecha').where('id', Number(venta.comprobante_origen_id)).get();
      if (orig) {
        const origTipo = codigoTipoComprobanteAfip(orig.tipo_comprobante) || cbteTipo;
        const origPv = parseInt(String(orig.punto_venta || ptoVtaNum).replace(/\D/g, ''), 10) || ptoVtaNum;
        const numMatch = String(orig.numero || '').match(/(\d+)$/);
        const origNro = numMatch ? parseInt(numMatch[1], 10) : 0;
        if (origNro > 0) {
          cbtesAsocXml = [
            '          <ar:CbtesAsoc>',
            '            <ar:CbteAsoc>',
            `              <ar:Tipo>${origTipo}</ar:Tipo>`,
            `              <ar:PtoVta>${origPv}</ar:PtoVta>`,
            `              <ar:Nro>${origNro}</ar:Nro>`,
            `              <ar:CbteFch>${toAfipDate(orig.fecha)}</ar:CbteFch>`,
            '            </ar:CbteAsoc>',
            '          </ar:CbtesAsoc>',
          ].join('\n');
        }
      }
    }

    let opcionalesXml = '';
    if (esFce) {
      const opcNodes = [];
      if (esFacturaFce) {
        const opcionTransf = ['SCA', 'ADC'].includes(empRow?.afip_fce_opcion) ? empRow.afip_fce_opcion : 'SCA';
        opcNodes.push(
          '            <ar:Opcional>\n              <ar:Id>2101</ar:Id>\n' + `              <ar:Valor>${escXml(cbuFce)}</ar:Valor>\n` + '            </ar:Opcional>',
          '            <ar:Opcional>\n              <ar:Id>27</ar:Id>\n' + `              <ar:Valor>${opcionTransf}</ar:Valor>\n` + '            </ar:Opcional>',
        );
      } else {
        const esAnul = venta.revierte_stock ? 'S' : 'N';
        opcNodes.push(
          '            <ar:Opcional>\n              <ar:Id>22</ar:Id>\n' + `              <ar:Valor>${esAnul}</ar:Valor>\n` + '            </ar:Opcional>',
        );
      }
      opcionalesXml = `          <ar:Opcionales>\n${opcNodes.join('\n')}\n          </ar:Opcionales>`;
    }

    const envelope = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/">',
      '  <soap:Body>',
      '    <ar:FECAESolicitar>',
      '      <ar:Auth>',
      `        <ar:Token>${escXml(token)}</ar:Token>`,
      `        <ar:Sign>${escXml(sign)}</ar:Sign>`,
      `        <ar:Cuit>${escXml(cuit)}</ar:Cuit>`,
      '      </ar:Auth>',
      '      <ar:FeCAEReq>',
      '        <ar:FeCabReq>',
      '          <ar:CantReg>1</ar:CantReg>',
      `          <ar:PtoVta>${ptoVtaNum}</ar:PtoVta>`,
      `          <ar:CbteTipo>${cbteTipo}</ar:CbteTipo>`,
      '        </ar:FeCabReq>',
      '        <ar:FeDetReq>',
      '          <ar:FECAEDetRequest>',
      `            <ar:Concepto>${concepto}</ar:Concepto>`,
      `            <ar:DocTipo>${docTipo}</ar:DocTipo>`,
      `            <ar:DocNro>${docNro}</ar:DocNro>`,
      `            <ar:CbteDesde>${cbteNro}</ar:CbteDesde>`,
      `            <ar:CbteHasta>${cbteNro}</ar:CbteHasta>`,
      `            <ar:CbteFch>${cbteFch}</ar:CbteFch>`,
      `            <ar:ImpTotal>${total.toFixed(2)}</ar:ImpTotal>`,
      `            <ar:ImpTotConc>${impTotConc.toFixed(2)}</ar:ImpTotConc>`,
      `            <ar:ImpNeto>${impNeto.toFixed(2)}</ar:ImpNeto>`,
      `            <ar:ImpOpEx>${impOpEx.toFixed(2)}</ar:ImpOpEx>`,
      `            <ar:ImpTrib>${impTrib.toFixed(2)}</ar:ImpTrib>`,
      `            <ar:ImpIVA>${impIva.toFixed(2)}</ar:ImpIVA>`,
      ...fechasServicioXml,
      `            <ar:MonId>${monId}</ar:MonId>`,
      `            <ar:MonCotiz>${monCotiz}</ar:MonCotiz>`,
      canMisMonExtXml,
      `            <ar:CondicionIVAReceptorId>${condIvaId}</ar:CondicionIVAReceptorId>`,
      cbtesAsocXml,
      tributosXml,
      ivaXml,
      opcionalesXml,
      '          </ar:FECAEDetRequest>',
      '        </ar:FeDetReq>',
      '      </ar:FeCAEReq>',
      '    </ar:FECAESolicitar>',
      '  </soap:Body>',
      '</soap:Envelope>',
    ].filter(Boolean).join('\n');

    // Si la respuesta se pierde (timeout/red), ARCA puede haber autorizado
    // igual: se consulta el número asignado antes de declarar el error.
    let respXml;
    let recuperado = null;
    try {
      respXml = await soapPost(
        ENDPOINTS[entorno].wsfe,
        'http://ar.gov.afip.dif.FEV1/FECAESolicitar',
        envelope
      );
    } catch (netErr) {
      try {
        const cons = await consultarComprobanteAfip({ puntoVenta: ptoVtaNum, cbteTipo, cbteNro });
        if (cons?.cae && Math.abs(cons.importe - total) < 0.011) recuperado = cons;
      } catch { /* sin recuperación: se relanza el error de red original */ }
      if (!recuperado) throw netErr;
      respXml = recuperado.xml;
    }

    const errs = recuperado ? [] : parseWsfeMessages(respXml, 'Err');
    const obs = recuperado
      ? [{ code: 'RECUPERADO', msg: 'CAE recuperado por FECompConsultar tras corte de red' }]
      : parseWsfeMessages(respXml, 'Obs');
    const resultado = recuperado ? 'A' : extractTag(respXml, 'Resultado');
    const cae = recuperado ? recuperado.cae : extractTag(respXml, 'CAE');
    const caeFchVto = recuperado ? recuperado.cae_vto : fromAfipDate(extractTag(respXml, 'CAEFchVto'));

    const pvPad = String(ptoVtaNum).padStart(4, '0');
    const nroPad = String(cbteNro).padStart(8, '0');
    const prefixMatch = String(venta.numero || '').match(/^([A-Z-]+)\s+/);
    const prefix = prefixMatch ? prefixMatch[1] : String(venta.tipo_comprobante || 'FA').replace('-', '');
    const numeroOficial = `${prefix} ${pvPad}-${nroPad}`;

    archiveAfipXml({
      entorno,
      servicio: 'wsfe',
      operacion: 'FECAESolicitar',
      entidadTipo: 'venta',
      entidadId: ventaId,
      referencia: numeroOficial,
      resultado: resultado || 'ERROR',
      cae,
      requestXml: envelope,
      responseXml: respXml,
    });

    if (resultado !== 'A' || !cae) {
      const detail = [...errs, ...obs].map((m) => `[${m.code}] ${m.msg}`).join('; ') || 'Solicitud rechazada por AFIP';
      throw new Error(detail);
    }

    ventaRepo.update(ventaId, {
      cae,
      cae_vto: caeFchVto,
      numero: numeroOficial,
      afip_entorno: entorno,
    });

    if (venta.asiento_id) {
      try {
        asientoRepo.update(Number(venta.asiento_id), { referencia: numeroOficial });
      } catch { /* ignore if seat missing */ }
    }
    try {
      const tcRow = tipoComprobanteRepo.query().where('code', venta.tipo_comprobante).get();
      if (tcRow && Number(tcRow.proximo_numero || 1) <= cbteNro) {
        tipoComprobanteRepo.update(tcRow.id, { proximo_numero: cbteNro + 1 });
      }
    } catch { /* ignore */ }

    // Aviso no bloqueante: operación sobre el umbral FCE configurado sin
    // emitir como Factura de Crédito (la obligatoriedad depende del receptor).
    const avisos = [];
    const umbralFce = Number(empRow?.fce_umbral_monto || 0);
    if (!recuperado && [1, 6].includes(cbteTipo) && umbralFce > 0 && total >= umbralFce) {
      avisos.push(`El importe ($${total.toLocaleString('es-AR')}) supera el umbral FCE configurado ($${umbralFce.toLocaleString('es-AR')}): evaluá si corresponde Factura de Crédito Electrónica MiPyME para este receptor.`);
    }

    return {
      cae,
      cae_vto: caeFchVto,
      entorno,
      cbte_nro: cbteNro,
      punto_venta: pvPad,
      cbte_tipo: cbteTipo,
      numero: numeroOficial,
      observaciones: obs,
      avisos,
      recuperado_cae: Boolean(recuperado),
    };
  });
}

/**
 * Reconciliación manual: si una emisión quedó sin CAE local pero ARCA sí
 * autorizó (corte de respuesta histórico), recupera ese CAE consultando el
 * último comprobante del PV/tipo y verificando importe y fecha.
 */
export async function recuperarCaeVenta(ventaId) {
  const venta = ventaRepo.findById(Number(ventaId));
  if (!venta) throw new Error('Venta no encontrada');
  if (venta.caracter !== CARACTERES_DOCUMENTO.FISCAL) throw new Error('Solo comprobantes fiscales pueden recuperar CAE.');
  if (venta.cae) throw new Error(`Este comprobante ya posee CAE (${venta.cae})`);
  const ptoVtaNum = parseInt(String(venta.punto_venta || '').replace(/\D/g, ''), 10);
  if (!ptoVtaNum) throw new Error('La venta no tiene un Punto de Venta válido asignado');
  const cbteTipo = codigoTipoComprobanteAfip(venta.tipo_comprobante);
  if (!cbteTipo) throw new Error(`El tipo de comprobante "${venta.tipo_comprobante}" no tiene código AFIP mapeado`);

  const ultimo = await getUltimoComprobanteAfip(ptoVtaNum, cbteTipo);
  if (!ultimo) throw new Error('ARCA no registra comprobantes autorizados para este PV/tipo: no hay CAE para recuperar.');
  const cons = await consultarComprobanteAfip({ puntoVenta: ptoVtaNum, cbteTipo, cbteNro: ultimo });
  if (!cons?.cae) throw new Error('ARCA no devolvió un CAE para el último comprobante de este PV/tipo.');
  const total = Number(Number(venta.total || 0).toFixed(2));
  if (Math.abs(cons.importe - total) >= 0.011) {
    throw new Error(`El último comprobante autorizado en ARCA (N° ${ultimo}) es por $${cons.importe.toFixed(2)} y esta venta es por $${total.toFixed(2)}: no se asigna para no vincular un CAE ajeno.`);
  }

  const pvPad = String(ptoVtaNum).padStart(4, '0');
  const nroPad = String(ultimo).padStart(8, '0');
  const prefixMatch = String(venta.numero || '').match(/^([A-Z-]+)\s+/);
  const prefix = prefixMatch ? prefixMatch[1] : String(venta.tipo_comprobante || 'FA').replace('-', '');
  const numeroOficial = `${prefix} ${pvPad}-${nroPad}`;
  const { entorno } = await getAuthToken('wsfe');
  ventaRepo.update(ventaId, {
    cae: cons.cae,
    cae_vto: cons.cae_vto,
    numero: numeroOficial,
    afip_entorno: entorno,
  });
  try {
    const tcRow = tipoComprobanteRepo.query().where('code', venta.tipo_comprobante).get();
    if (tcRow && Number(tcRow.proximo_numero || 1) <= ultimo) {
      tipoComprobanteRepo.update(tcRow.id, { proximo_numero: ultimo + 1 });
    }
  } catch { /* ignore */ }
  archiveAfipXml({
    entorno,
    servicio: 'wsfe',
    operacion: 'FECompConsultar',
    entidadTipo: 'venta',
    entidadId: ventaId,
    referencia: numeroOficial,
    resultado: 'A',
    cae: cons.cae,
    requestXml: '',
    responseXml: cons.xml || '',
  });
  return { cae: cons.cae, cae_vto: cons.cae_vto, numero: numeroOficial, cbte_nro: ultimo, recuperado_cae: true };
}

// ── CAEA (Código de Autorización Electrónico Anticipado, contingencia) ────

export function periodoCaeaParaFecha(fechaIso) {
  const f = String(fechaIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [y, m, d] = f.split('-').map(Number);
  const orden = d <= 15 ? 1 : 2;
  const desde = orden === 1 ? `${y}-${String(m).padStart(2, '0')}-01` : `${y}-${String(m).padStart(2, '0')}-16`;
  const meses = [31, (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const hasta = orden === 1 ? `${y}-${String(m).padStart(2, '0')}-15` : `${y}-${String(m).padStart(2, '0')}-${meses[m - 1]}`;
  const tope = new Date(Date.UTC(y, m - 1, Number(hasta.slice(8, 10))));
  tope.setUTCDate(tope.getUTCDate() + 8);
  return {
    periodo: `${y}${String(m).padStart(2, '0')}`,
    orden,
    desde,
    hasta,
    topeInforme: tope.toISOString().slice(0, 10),
  };
}

export function listarCaeaPeriodos() {
  return caeaPeriodoRepo.query().orderBy('periodo', 'DESC').orderBy('orden', 'DESC').all();
}

export async function solicitarCaea({ fecha } = {}) {
  if (!featureEnabled('afip', 'caea_contingencia')) {
    throw new Error('La contingencia CAEA está apagada: activá “Contingencia CAEA” en las características del módulo AFIP.');
  }
  assertAfipEntornoConfigurado();
  const per = periodoCaeaParaFecha(fecha);
  const { token, sign, cuit, entorno } = await getAuthToken('wsfe');
  const envelope = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/">',
    '  <soap:Body>',
    '    <ar:FECAEASolicitar>',
    '      <ar:Auth>',
    `        <ar:Token>${escXml(token)}</ar:Token>`,
    `        <ar:Sign>${escXml(sign)}</ar:Sign>`,
    `        <ar:Cuit>${escXml(cuit)}</ar:Cuit>`,
    '      </ar:Auth>',
    `      <ar:Periodo>${per.periodo}</ar:Periodo>`,
    `      <ar:Orden>${per.orden}</ar:Orden>`,
    '    </ar:FECAEASolicitar>',
    '  </soap:Body>',
    '</soap:Envelope>',
  ].join('\n');
  const respXml = await soapPost(ENDPOINTS[entorno].wsfe, 'http://ar.gov.afip.dif.FEV1/FECAEASolicitar', envelope);
  const errs = parseWsfeMessages(respXml, 'Err');
  if (errs.length) throw new Error(`AFIP Error (${errs[0].code}): ${errs[0].msg}`);
  const caea = extractTag(respXml, 'CAEA');
  if (!caea) throw new Error('ARCA no devolvió un CAEA para el período solicitado.');
  const fchVigDesde = fromAfipDate(extractTag(respXml, 'FchVigDesde')) || per.desde;
  const fchVigHasta = fromAfipDate(extractTag(respXml, 'FchVigHasta')) || per.hasta;
  const fchTope = fromAfipDate(extractTag(respXml, 'FchTopeInf')) || per.topeInforme;

  const existente = caeaPeriodoRepo.query().where('periodo', per.periodo).where('orden', per.orden).get();
  const campos = {
    periodo: per.periodo, orden: per.orden, punto_venta_id: null, caea,
    fch_vig_desde: fchVigDesde, fch_vig_hasta: fchVigHasta, fch_tope_informe: fchTope,
    informado: 0, informado_fecha: '',
  };
  const id = existente ? (caeaPeriodoRepo.update(existente.id, campos), existente.id) : caeaPeriodoRepo.create(campos);
  archiveAfipXml({ entorno, servicio: 'wsfe', operacion: 'FECAEASolicitar', entidadTipo: 'caea', entidadId: id, referencia: `${per.periodo}-${per.orden}`, resultado: 'A', cae: caea, requestXml: envelope, responseXml: respXml });
  return caeaPeriodoRepo.findById(id);
}

export async function emitirVentaConCaea(ventaId) {
  if (!featureEnabled('afip', 'caea_contingencia')) {
    throw new Error('La contingencia CAEA está apagada: activá “Contingencia CAEA” en las características del módulo AFIP.');
  }
  assertAfipEntornoConfigurado();
  const venta = ventaRepo.findById(Number(ventaId));
  if (!venta) throw new Error('Venta no encontrada');
  if (venta.caracter !== CARACTERES_DOCUMENTO.FISCAL) throw new Error('Solo comprobantes fiscales pueden emitirse con CAEA.');
  if (venta.cae) throw new Error(`Este comprobante ya posee CAE/CAEA (${venta.cae})`);
  const ptoVtaNum = parseInt(String(venta.punto_venta || '').replace(/\D/g, ''), 10);
  const pvRow = ptoVtaNum ? puntoVentaRepo.query().where('numero', ptoVtaNum).get() : null;
  if (!pvRow || Number(pvRow.es_caea) !== 1) {
    throw new Error('El punto de venta no está habilitado para CAEA: marcalo “es CAEA” en Configuración → Puntos de venta.');
  }
  const per = periodoCaeaParaFecha(venta.fecha);
  const periodoRow = caeaPeriodoRepo.query().where('periodo', per.periodo).where('orden', per.orden).get();
  if (!periodoRow?.caea) {
    throw new Error(`No hay CAEA solicitado para el período ${per.periodo} orden ${per.orden}: solicitalo primero (Fiscal → CAEA).`);
  }
  // Correlativo local dentro del PV CAEA para este tipo (ARCA no lo asigna).
  const previas = ventaRepo.query().select('numero', 'punto_venta', 'tipo_comprobante', 'autorizacion_tipo').all()
    .filter((v) => String(v.autorizacion_tipo || '').toUpperCase() === 'CAEA'
      && parseInt(String(v.punto_venta || '').replace(/\D/g, ''), 10) === ptoVtaNum
      && v.tipo_comprobante === venta.tipo_comprobante);
  const ultimoLocal = previas.reduce((max, v) => Math.max(max, parseInt(String(v.numero || '').match(/(\d+)$/)?.[1] || '0', 10) || 0), 0);
  const cbteNro = ultimoLocal + 1;
  const pvPad = String(ptoVtaNum).padStart(4, '0');
  const nroPad = String(cbteNro).padStart(8, '0');
  const prefixMatch = String(venta.numero || '').match(/^([A-Z-]+)\s+/);
  const prefix = prefixMatch ? prefixMatch[1] : String(venta.tipo_comprobante || 'FA').replace('-', '');
  const numeroOficial = `${prefix} ${pvPad}-${nroPad}`;
  ventaRepo.update(ventaId, {
    cae: periodoRow.caea,
    cae_vto: periodoRow.fch_vig_hasta,
    numero: numeroOficial,
    autorizacion_tipo: 'CAEA',
    caea_informado: 0,
  });
  return { cae: periodoRow.caea, cae_vto: periodoRow.fch_vig_hasta, numero: numeroOficial, cbte_nro: cbteNro, punto_venta: pvPad, autorizacion_tipo: 'CAEA' };
}

export async function informarCaeaPeriodo(periodoId) {
  if (!featureEnabled('afip', 'caea_contingencia')) {
    throw new Error('La contingencia CAEA está apagada: activá “Contingencia CAEA” en las características del módulo AFIP.');
  }
  const fila = caeaPeriodoRepo.findById(Number(periodoId));
  if (!fila) throw new Error('Período CAEA no encontrado.');
  const { token, sign, cuit, entorno } = await getAuthToken('wsfe');
  const authXml = [
    '      <ar:Auth>',
    `        <ar:Token>${escXml(token)}</ar:Token>`,
    `        <ar:Sign>${escXml(sign)}</ar:Sign>`,
    `        <ar:Cuit>${escXml(cuit)}</ar:Cuit>`,
    '      </ar:Auth>',
  ].join('\n');

  const pendientes = ventaRepo.query()
    .where('autorizacion_tipo', 'CAEA').where('caea_informado', 0).all()
    .filter((v) => String(v.cae) === String(fila.caea));
  let informados = 0;
  const errores = [];

  for (const v of pendientes) {
    const contacto = contactoRepo.findById(v.contacto_id) || {};
    const tipoCbte = codigoTipoComprobanteAfip(v.tipo_comprobante);
    const docTipo = codigoDocumentoAfip(contacto.tipo_documento) ?? (String(contacto.cuit || '').replace(/\D/g, '').length === 11 ? 80 : 99);
    const docNro = docTipo === 99 ? 0 : (String(contacto.cuit || '').replace(/\D/g, '') || 0);
    const concepto = Number(v.afip_concepto) > 1 ? Number(v.afip_concepto) : 1;
    const total = Number(Number(v.total || 0).toFixed(2));
    const impTrib = Number(Number(v.otros_impuestos_monto || 0).toFixed(2));
    const esTipoC = [11, 12, 13, 15, 211, 212, 213].includes(tipoCbte);
    const impNeto = esTipoC ? total - impTrib : Number(Number(v.neto || 0).toFixed(2));
    const impIva = esTipoC ? 0 : Number(Number(v.iva_monto || 0).toFixed(2));
    const condIvaId = AFIP_COND_IVA_RECEPTOR[contacto.condicion_iva || 'Consumidor Final'] ?? 5;
    const ptoVtaNum = parseInt(String(v.punto_venta || '').replace(/\D/g, ''), 10);
    const cbteNro = parseInt(String(v.numero || '').match(/(\d+)$/)?.[1] || '0', 10);
    const hsGen = `${toAfipDate(v.fecha)}${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`;
    const envelope = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/">',
      '  <soap:Body>',
      '    <ar:FECAEARegInformativo>',
      authXml,
      '      <ar:FeCAEARegInfReq>',
      '        <ar:FeCabReq>',
      '          <ar:CantReg>1</ar:CantReg>',
      `          <ar:PtoVta>${ptoVtaNum}</ar:PtoVta>`,
      `          <ar:CbteTipo>${tipoCbte}</ar:CbteTipo>`,
      '        </ar:FeCabReq>',
      '        <ar:FeDetReq>',
      '          <ar:FECAEADetRequest>',
      `            <ar:Concepto>${concepto}</ar:Concepto>`,
      `            <ar:DocTipo>${docTipo}</ar:DocTipo>`,
      `            <ar:DocNro>${docNro}</ar:DocNro>`,
      `            <ar:CbteDesde>${cbteNro}</ar:CbteDesde>`,
      `            <ar:CbteHasta>${cbteNro}</ar:CbteHasta>`,
      `            <ar:CbteFch>${toAfipDate(v.fecha)}</ar:CbteFch>`,
      `            <ar:ImpTotal>${total.toFixed(2)}</ar:ImpTotal>`,
      '            <ar:ImpTotConc>0.00</ar:ImpTotConc>',
      `            <ar:ImpNeto>${impNeto.toFixed(2)}</ar:ImpNeto>`,
      '            <ar:ImpOpEx>0.00</ar:ImpOpEx>',
      `            <ar:ImpTrib>${impTrib.toFixed(2)}</ar:ImpTrib>`,
      `            <ar:ImpIVA>${impIva.toFixed(2)}</ar:ImpIVA>`,
      ...(concepto > 1 && v.afip_fch_serv_desde ? [
        `            <ar:FchServDesde>${toAfipDate(v.afip_fch_serv_desde)}</ar:FchServDesde>`,
        `            <ar:FchServHasta>${toAfipDate(v.afip_fch_serv_hasta || v.afip_fch_serv_desde)}</ar:FchServHasta>`,
      ] : []),
      `            <ar:MonId>${getMonedaAfipCode(v.moneda)}</ar:MonId>`,
      `            <ar:MonCotiz>${Number(v.tipo_cambio) > 0 ? Number(v.tipo_cambio) : 1}</ar:MonCotiz>`,
      `            <ar:CondicionIVAReceptorId>${condIvaId}</ar:CondicionIVAReceptorId>`,
      `            <ar:CAEA>${escXml(String(fila.caea))}</ar:CAEA>`,
      `            <ar:CbteFchHsGen>${hsGen}</ar:CbteFchHsGen>`,
      '          </ar:FECAEADetRequest>',
      '        </ar:FeDetReq>',
      '      </ar:FeCAEARegInfReq>',
      '    </ar:FECAEARegInformativo>',
      '  </soap:Body>',
      '</soap:Envelope>',
    ].join('\n');
    try {
      const respXml = await soapPost(ENDPOINTS[entorno].wsfe, 'http://ar.gov.afip.dif.FEV1/FECAEARegInformativo', envelope);
      const errs = parseWsfeMessages(respXml, 'Err');
      const resultado = extractTag(respXml, 'Resultado');
      archiveAfipXml({ entorno, servicio: 'wsfe', operacion: 'FECAEARegInformativo', entidadTipo: 'venta', entidadId: v.id, referencia: v.numero, resultado: resultado || 'ERROR', cae: fila.caea, requestXml: envelope, responseXml: respXml });
      if (resultado !== 'A' && !errs.length) throw new Error('ARCA no confirmó el informe.');
      if (errs.length) throw new Error(errs.map((e) => `[${e.code}] ${e.msg}`).join('; '));
      ventaRepo.update(v.id, { caea_informado: 1 });
      informados++;
    } catch (err) {
      errores.push(`${v.numero || `#${v.id}`}: ${err.message || err}`);
    }
  }

  if (!pendientes.length) {
    // Sin movimiento: se informa por cada PV CAEA habilitado.
    const pvs = puntoVentaRepo.query().where('es_caea', 1).where('activo', 1).all();
    for (const pv of pvs) {
      const envelope = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/">',
        '  <soap:Body>',
        '    <ar:FECAEASinMovimientoInformar>',
        authXml,
        `      <ar:PtoVta>${Number(pv.numero)}</ar:PtoVta>`,
        `      <ar:CAEA>${escXml(String(fila.caea))}</ar:CAEA>`,
        '    </ar:FECAEASinMovimientoInformar>',
        '  </soap:Body>',
        '</soap:Envelope>',
      ].join('\n');
      try {
        const respXml = await soapPost(ENDPOINTS[entorno].wsfe, 'http://ar.gov.afip.dif.FEV1/FECAEASinMovimientoInformar', envelope);
        const errs = parseWsfeMessages(respXml, 'Err');
        if (errs.length) errores.push(`PV ${pv.numero}: ${errs.map((e) => `[${e.code}] ${e.msg}`).join('; ')}`);
      } catch (err) {
        errores.push(`PV ${pv.numero}: ${err.message || err}`);
      }
    }
  }

  if (!errores.length) {
    caeaPeriodoRepo.update(fila.id, { informado: 1, informado_fecha: new Date().toISOString().slice(0, 10) });
  }
  return { informados, errores, periodo: caeaPeriodoRepo.findById(fila.id) };
}

// ── WSFECred (consulta de estado de FCE emitidas) ──────────────────────────

export async function consultarEstadoFceArca(venta) {
  if (!venta) throw new Error('Venta no encontrada');
  const cbteTipo = codigoTipoComprobanteAfip(venta.tipo_comprobante);
  if (![201, 206, 211].includes(cbteTipo)) throw new Error('Solo las Facturas de Crédito MiPyME se consultan en WSFECred.');
  const contacto = contactoRepo.findById(venta.contacto_id) || {};
  const cuitContraparte = String(contacto.cuit || '').replace(/\D/g, '');
  const ptoVtaNum = parseInt(String(venta.punto_venta || '').replace(/\D/g, ''), 10);
  const nroCmp = parseInt(String(venta.numero || '').match(/(\d+)$/)?.[1] || '0', 10);
  if (!ptoVtaNum || !nroCmp) throw new Error('La venta no tiene número fiscal válido para consultar en WSFECred.');

  const { token, sign, cuit, entorno } = await getAuthToken('wsfecred');
  const baseFecha = String(venta.fecha || '').slice(0, 10);
  const desdeD = new Date(`${baseFecha || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  desdeD.setUTCDate(desdeD.getUTCDate() - 15);
  const hastaD = new Date(desdeD.getTime());
  hastaD.setUTCDate(hastaD.getUTCDate() + 30);
  const desde = desdeD.toISOString().slice(0, 10);
  const hasta = hastaD.toISOString().slice(0, 10);

  const envelope = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:tns="http://ar.gob.afip.wsfecred/FECredService/">',
    '  <soap:Body>',
    '    <tns:consultarComprobantes>',
    '      <tns:authRequest>',
    `        <tns:token>${escXml(token)}</tns:token>`,
    `        <tns:sign>${escXml(sign)}</tns:sign>`,
    `        <tns:cuitRepresentada>${escXml(cuit)}</tns:cuitRepresentada>`,
    '      </tns:authRequest>',
    '      <tns:rolCUITRepresentada>Emisor</tns:rolCUITRepresentada>',
    ...(cuitContraparte ? [`      <tns:CUITContraparte>${cuitContraparte}</tns:CUITContraparte>`] : []),
    `      <tns:codTipoCmp>${cbteTipo}</tns:codTipoCmp>`,
    '      <tns:fecha>',
    `        <tns:desde>${desde}</tns:desde>`,
    `        <tns:hasta>${hasta}</tns:hasta>`,
    '        <tns:tipo>Emision</tns:tipo>',
    '      </tns:fecha>',
    '    </tns:consultarComprobantes>',
    '  </soap:Body>',
    '</soap:Envelope>',
  ].join('\n');

  const respXml = await soapPost(ENDPOINTS[entorno].wsfecred, 'http://ar.gob.afip.wsfecred/FECredService/consultarComprobantes', envelope);
  const bloques = extractAllBlocks(respXml, 'comprobante');
  for (const b of bloques) {
    const pv = parseInt(extractTag(b, 'ptovta') || extractTag(b, 'ptoVta') || '0', 10);
    const nro = parseInt(extractTag(b, 'nroCmp') || '0', 10);
    if (pv === ptoVtaNum && nro === nroCmp) {
      return {
        encontrado: true,
        estado_raw: extractTag(b, 'estado'),
        tipo_aceptacion: extractTag(b, 'tipoAcep'),
        fecha_hora_aceptacion: extractTag(b, 'fechaHoraAcep'),
        xml: respXml,
      };
    }
  }
  return { encontrado: false, estado_raw: '', xml: respXml };
}

// ── WS_SR Padrón (Constancia de Inscripción A5 - getPersona_v2) ────────────

export async function consultarPadronAfip(cuitInput) {
  const cuitPersona = String(cuitInput || '').replace(/\D/g, '');
  if (cuitPersona.length !== 11) {
    throw new Error('Ingresá un CUIT válido de 11 dígitos para consultar el Padrón AFIP');
  }

  const { token, sign, cuit, entorno } = await getAuthToken('ws_sr_constancia_inscripcion');
  const envelope = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:a5="http://a5.soap.ws.server.puc.sr/">',
    '  <soapenv:Header/>',
    '  <soapenv:Body>',
    '    <a5:getPersona_v2>',
    `      <token>${escXml(token)}</token>`,
    `      <sign>${escXml(sign)}</sign>`,
    `      <cuitRepresentada>${escXml(cuit)}</cuitRepresentada>`,
    `      <idPersona>${escXml(cuitPersona)}</idPersona>`,
    '    </a5:getPersona_v2>',
    '  </soapenv:Body>',
    '</soapenv:Envelope>',
  ].join('\n');

  const respXml = await soapPost(ENDPOINTS[entorno].padron, '', envelope);

  const errorConstancia = extractTag(respXml, 'errorConstancia');
  if (errorConstancia) {
    const errMsg = extractTag(errorConstancia, 'error') || 'Sin datos en padrón';
    throw new Error(`Padrón AFIP: ${unescXml(errMsg)}`);
  }

  const datosGen = extractTag(respXml, 'datosGenerales');
  if (!datosGen) {
    throw new Error('No se encontró el contribuyente en el Padrón AFIP');
  }

  const razonSocial = unescXml(extractTag(datosGen, 'razonSocial'));
  const apellido = unescXml(extractTag(datosGen, 'apellido'));
  const nombre = unescXml(extractTag(datosGen, 'nombre'));
  const nombreCompleto = razonSocial || [apellido, nombre].filter(Boolean).join(' ').trim();

  const domFiscal = extractTag(datosGen, 'domicilioFiscal');
  const direccion = unescXml(extractTag(domFiscal, 'direccion'));
  const localidad = unescXml(extractTag(domFiscal, 'localidad'));
  const provincia = unescXml(extractTag(domFiscal, 'descripcionProvincia'));
  const codigoPostal = unescXml(extractTag(domFiscal, 'codPostal'));

  const datosMono = extractTag(respXml, 'datosMonotributo');
  const datosReg = extractTag(respXml, 'datosRegimenGeneral');
  const impuestos = extractAllBlocks(datosReg, 'impuesto').map((b) => ({
    id: parseInt(extractTag(b, 'idImpuesto') || '0', 10),
    desc: unescXml(extractTag(b, 'descripcionImpuesto')),
  }));

  let condicionIva = 'Consumidor Final';
  if (datosMono) {
    condicionIva = 'Monotributo';
  } else if (impuestos.some((i) => i.id === 30)) {
    condicionIva = 'Responsable Inscripto';
  } else if (impuestos.some((i) => i.id === 32)) {
    condicionIva = 'Exento';
  }

  const cuitFmt = `${cuitPersona.slice(0, 2)}-${cuitPersona.slice(2, 10)}-${cuitPersona.slice(10)}`;

  return {
    cuit: cuitFmt,
    cuit_raw: cuitPersona,
    tipo_documento: TIPOS_DOCUMENTO_IDENTIDAD.CUIT,
    nombre: nombreCompleto,
    razon_social: nombreCompleto,
    condicion_iva: condicionIva,
    direccion,
    localidad,
    provincia,
    codigo_postal: codigoPostal,
    tipo_persona: extractTag(datosGen, 'tipoPersona'),
    estado_clave: extractTag(datosGen, 'estadoClave'),
  };
}

// ── WSCDC (Constatación de Comprobantes Recibidos) ─────────────────────────

function parseNumeroComprobante(numeroStr, ptoVtaFallback) {
  const s = String(numeroStr || '').trim();
  const m = s.match(/(\d{1,5})\s*-\s*(\d{1,8})$/);
  if (m) {
    return {
      ptoVta: parseInt(m[1], 10),
      cbteNro: parseInt(m[2], 10),
    };
  }
  const digitsOnly = s.match(/(\d{1,8})$/);
  const pv = parseInt(String(ptoVtaFallback || '').replace(/\D/g, ''), 10);
  if (digitsOnly && pv > 0) {
    return { ptoVta: pv, cbteNro: parseInt(digitsOnly[1], 10) };
  }
  throw new Error('El número de comprobante debe incluir punto de venta y número (ej: 0001-00012345)');
}

/**
 * Constata un comprobante recibido ante AFIP (WSCDC - ComprobanteConstatar).
 * @param {{ cuitEmisor: string, tipoComprobante: string, numero: string, puntoVenta?: number|string, fecha: string, total: number, cae: string, cbteModo?: string }} params
 */
export async function constatarComprobanteAfip(params) {
  const cuitEmisor = String(params.cuitEmisor || '').replace(/\D/g, '');
  if (cuitEmisor.length !== 11) {
    throw new Error('El proveedor debe tener un CUIT válido de 11 dígitos para constatar en AFIP');
  }

  const cbteTipo = codigoTipoComprobanteAfip(params.tipoComprobante);
  if (!cbteTipo) {
    throw new Error(`El tipo de comprobante "${params.tipoComprobante}" no tiene código AFIP mapeado`);
  }

  const codAutorizacion = String(params.cae || '').replace(/\s+/g, '');
  if (!/^\d{10,16}$/.test(codAutorizacion)) {
    throw new Error('Ingresá un CAE / CAI / CAEA numérico válido (14 dígitos para CAE)');
  }

  const { ptoVta, cbteNro } = parseNumeroComprobante(params.numero, params.puntoVenta);
  if (!ptoVta || !cbteNro) {
    throw new Error('Punto de venta o número de comprobante inválido para constatar en AFIP');
  }

  const total = Number(Number(params.total || 0).toFixed(2));
  if (!(total > 0)) {
    throw new Error('El importe total del comprobante debe ser mayor a 0');
  }

  const cbteModo = ['CAE', 'CAEA', 'CAI'].includes(String(params.cbteModo || '').toUpperCase())
    ? String(params.cbteModo).toUpperCase()
    : 'CAE';

  const { token, sign, cuit, entorno } = await getAuthToken('wscdc');

  const envelope = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:cdc="http://servicios1.afip.gob.ar/wscdc/">',
    '  <soap:Body>',
    '    <cdc:ComprobanteConstatar>',
    '      <cdc:Auth>',
    `        <cdc:Token>${escXml(token)}</cdc:Token>`,
    `        <cdc:Sign>${escXml(sign)}</cdc:Sign>`,
    `        <cdc:Cuit>${escXml(cuit)}</cdc:Cuit>`,
    '      </cdc:Auth>',
    '      <cdc:CmpReq>',
    `        <cdc:CbteModo>${cbteModo}</cdc:CbteModo>`,
    `        <cdc:CuitEmisor>${escXml(cuitEmisor)}</cdc:CuitEmisor>`,
    `        <cdc:PtoVta>${ptoVta}</cdc:PtoVta>`,
    `        <cdc:CbteTipo>${cbteTipo}</cdc:CbteTipo>`,
    `        <cdc:CbteNro>${cbteNro}</cdc:CbteNro>`,
    `        <cdc:CbteFch>${toAfipDate(params.fecha)}</cdc:CbteFch>`,
    `        <cdc:ImpTotal>${total.toFixed(2)}</cdc:ImpTotal>`,
    `        <cdc:CodAutorizacion>${escXml(codAutorizacion)}</cdc:CodAutorizacion>`,
    '        <cdc:DocTipoReceptor>80</cdc:DocTipoReceptor>',
    `        <cdc:DocNroReceptor>${escXml(cuit)}</cdc:DocNroReceptor>`,
    '      </cdc:CmpReq>',
    '    </cdc:ComprobanteConstatar>',
    '  </soap:Body>',
    '</soap:Envelope>',
  ].join('\n');

  const respXml = await soapPost(
    ENDPOINTS[entorno].wscdc,
    'http://servicios1.afip.gob.ar/wscdc/ComprobanteConstatar',
    envelope
  );

  const resultado = extractTag(respXml, 'Resultado');
  const errs = parseWsfeMessages(respXml, 'Err');
  const obs = parseWsfeMessages(respXml, 'Obs');

  archiveAfipXml({
    entorno,
    servicio: 'wscdc',
    operacion: 'ComprobanteConstatar',
    entidadTipo: params.entidadTipo || '',
    entidadId: params.entidadId || null,
    referencia: `${params.tipoComprobante}_${String(ptoVta).padStart(4, '0')}-${String(cbteNro).padStart(8, '0')}`,
    resultado: resultado || 'ERROR',
    cae: codAutorizacion,
    requestXml: envelope,
    responseXml: respXml,
  });

  if (resultado !== 'A') {
    const detail = [...errs, ...obs].map((m) => `[${m.code}] ${m.msg}`).join('; ') || 'Comprobante NO constatado en AFIP';
    throw new Error(detail);
  }

  return {
    constatado: true,
    resultado,
    entorno,
    observaciones: obs,
    obs_texto: obs.map((o) => `[${o.code}] ${o.msg}`).join('; '),
  };
}

export async function constatarCompraAfip(compraId) {
  const compra = compraRepo.findById(compraId);
  if (!compra) throw new Error('Compra no encontrada');
  if (compra.caracter !== CARACTERES_DOCUMENTO.FISCAL) {
    throw new Error('Solo las compras fiscales pueden constatarse en AFIP (WSCDC)');
  }
  const prov = contactoRepo.query().select('cuit', 'nombre').where('id', Number(compra.contacto_id)).get();
  if (!prov) throw new Error('Proveedor no encontrado');

  try {
    const res = await constatarComprobanteAfip({
      cuitEmisor: prov.cuit,
      tipoComprobante: compra.tipo_comprobante,
      numero: compra.numero,
      puntoVenta: compra.punto_venta,
      fecha: compra.fecha,
      total: compra.total,
      cae: compra.cae,
      entidadTipo: 'compra',
      entidadId: compraId,
    });
    const fechaNow = new Date().toISOString().slice(0, 19).replace('T', ' ');
    compraRepo.update(compraId, {
      afip_entorno: res.entorno || getAfipEntorno(),
      afip_constatado: 1,
      afip_constatado_fecha: fechaNow,
      afip_constatado_obs: res.obs_texto || '',
    });
    return { ...res, fecha: fechaNow };
  } catch (err) {
    compraRepo.update(compraId, {
      afip_entorno: getAfipEntorno(),
      afip_constatado: 0,
      afip_constatado_obs: String(err.message || '').slice(0, 500),
    });
    throw err;
  }
}

// ── Archivado de XML originales AFIP (Disco + SQLite) ──────────────────────

function sanitizeFilePart(v) {
  return String(v || '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'doc';
}

export function archiveAfipXml({
  entorno = 'homologacion',
  servicio = 'wsfe',
  operacion = '',
  entidadTipo = '',
  entidadId = null,
  referencia = '',
  resultado = '',
  cae = '',
  requestXml = '',
  responseXml = '',
}) {
  const now = new Date();
  const yyyyMm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const envFolder = entorno === 'produccion' ? 'produccion' : 'homologacion';
  const relDir = path.join('afip_xml', envFolder, yyyyMm);
  const absDir = path.join(DB_DIR, relDir);

  fs.mkdirSync(absDir, { recursive: true });

  const baseName = `${stamp}_${sanitizeFilePart(servicio)}_${sanitizeFilePart(operacion)}_${sanitizeFilePart(referencia)}`;
  const reqRel = path.join(relDir, `${baseName}_req.xml`).replace(/\\/g, '/');
  const resRel = path.join(relDir, `${baseName}_res.xml`).replace(/\\/g, '/');

  if (requestXml) fs.writeFileSync(path.join(DB_DIR, reqRel), requestXml, 'utf8');
  if (responseXml) fs.writeFileSync(path.join(DB_DIR, resRel), responseXml, 'utf8');

  const id = afipXmlLogRepo.create({
    entorno: envFolder,
    servicio,
    operacion,
    entidad_tipo: entidadTipo || '',
    entidad_id: entidadId ? Number(entidadId) : null,
    referencia: referencia || '',
    resultado: resultado || '',
    cae: cae || '',
    archivo_req: requestXml ? reqRel : '',
    archivo_res: responseXml ? resRel : '',
    request_xml: requestXml || '',
    response_xml: responseXml || '',
  });

  return { id, archivo_req: reqRel, archivo_res: resRel };
}

export function listAfipXmlLogs({ entidad_tipo, entidad_id, entorno } = {}) {
  const qb = afipXmlLogRepo.query()
    .select(
      'id', 'entorno', 'servicio', 'operacion', 'entidad_tipo', 'entidad_id', 'referencia',
      'resultado', 'cae', 'archivo_req', 'archivo_res', 'created_at'
    )
    .orderBy('id', 'DESC')
    .limit(100);
  if (entidad_tipo) qb.where('entidad_tipo', entidad_tipo);
  if (entidad_id) qb.where('entidad_id', Number(entidad_id));
  if (entorno) qb.where('entorno', entorno);
  return qb.all();
}

export function getAfipXmlLogById(id) {
  return defaultAfipService.getAfipXmlLogById(id);
}

export class AfipService {
  constructor(deps = {}) {
    this.empresaRepo = deps.empresaRepo || empresaRepo;
    this.ventaRepo = deps.ventaRepo || ventaRepo;
    this.ventaLineaRepo = deps.ventaLineaRepo || ventaLineaRepo;
    this.puntoVentaRepo = deps.puntoVentaRepo || puntoVentaRepo;
    this.contactoRepo = deps.contactoRepo || contactoRepo;
    this.compraRepo = deps.compraRepo || compraRepo;
    this.afipXmlLogRepo = deps.afipXmlLogRepo || afipXmlLogRepo;
  }

  listAfipXmlLogs({ entidad_tipo, entidad_id, entorno } = {}) {
    const qb = this.afipXmlLogRepo.query()
      .select(
        'id', 'entorno', 'servicio', 'operacion', 'entidad_tipo', 'entidad_id', 'referencia',
        'resultado', 'cae', 'archivo_req', 'archivo_res', 'created_at'
      )
      .orderBy('id', 'DESC')
      .limit(100);
    if (entidad_tipo) qb.where('entidad_tipo', entidad_tipo);
    if (entidad_id) qb.where('entidad_id', Number(entidad_id));
    if (entorno) qb.where('entorno', entorno);
    return qb.all();
  }

  getAfipXmlLogById(id) {
    return this.afipXmlLogRepo.findById(Number(id));
  }

  getAfipStatus() {
    return getAfipStatus();
  }

  setAfipEntorno(entorno) {
    return setAfipEntorno(entorno);
  }

  emitirFacturaAfip(ventaId) {
    return emitirFacturaAfip(ventaId);
  }

  constatarCompraAfip(compraId) {
    return constatarCompraAfip(compraId);
  }

  consultarParametroWsfe(nombre) {
    return consultarParametroWsfe(nombre);
  }

  verificarParametrosAfip() {
    return verificarParametrosAfip();
  }
}

export const defaultAfipService = new AfipService();
