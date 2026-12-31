import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import { signLoginTicketRequest, parseCertificateInfo } from '../src/modules/afip/services/afipCrypto.js';
import * as afipSvc from '../src/modules/afip/services/afipService.js';
import * as compRecSvc from '../src/modules/afip/services/comprobantesRecibidosService.js';
import { createCompra } from '../src/modules/compras/services/compraService.js';

const HOY = new Date().toISOString().slice(0, 10);
const empresaRepo = new BaseRepository({ model: MODELS.empresa_config });
const puntoVentaRepo = new BaseRepository({ model: MODELS.puntos_venta });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });

import { withIsolatedDb } from './helpers/isolatedDb.js';

// Generador mínimo de certificado X.509 v3 autofirmado en PEM para pruebas locales sin OpenSSL
function derLen(len) {
  if (len < 128) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) { bytes.unshift(n & 0xff); n >>>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function derTag(tag, ...parts) {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
}
const derSeq = (...p) => derTag(0x30, ...p);
const derSet = (...p) => derTag(0x31, ...p);
const derCtx = (n, ...p) => derTag(0xa0 | n, ...p);
const derInt = (n) => derTag(0x02, Buffer.from([n]));
const derNull = () => Buffer.from([0x05, 0x00]);
const derBitString = (buf) => derTag(0x03, Buffer.from([0x00]), buf);
const derUtf8 = (s) => derTag(0x0c, Buffer.from(s, 'utf8'));
function derOid(oid) {
  const a = oid.split('.').map(Number);
  const out = [40 * a[0] + a[1]];
  for (let i = 2; i < a.length; i++) {
    let v = a[i];
    if (v < 128) out.push(v);
    else {
      const tmp = [];
      while (v > 0) { tmp.unshift((v & 0x7f) | (tmp.length ? 0x80 : 0)); v >>>= 7; }
      out.push(...tmp);
    }
  }
  return derTag(0x06, Buffer.from(out));
}
function derUtc(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const s = String(date.getUTCFullYear()).slice(-2)
    + pad(date.getUTCMonth() + 1) + pad(date.getUTCDate())
    + pad(date.getUTCHours()) + pad(date.getUTCMinutes()) + pad(date.getUTCSeconds()) + 'Z';
  return derTag(0x17, Buffer.from(s, 'ascii'));
}
function createTestCertAndKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const sigAlg = derSeq(derOid('1.2.840.113549.1.1.11'), derNull());
  const name = derSeq(derSet(derSeq(derOid('2.5.4.3'), derUtf8('Vagnora Test AFIP'))));
  const now = new Date();
  const future = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
  const tbs = derSeq(
    derCtx(0, derInt(2)),
    derInt(1),
    sigAlg,
    name,
    derSeq(derUtc(now), derUtc(future)),
    name,
    publicKey
  );
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(tbs);
  const sig = signer.sign(privateKey);
  const certDer = derSeq(tbs, sigAlg, derBitString(sig));
  const certPem = `-----BEGIN CERTIFICATE-----\n${certDer.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  return { certPem, privateKeyPem: privateKey };
}

function makeSoapResponse(xmlBody) {
  return {
    ok: true,
    status: 200,
    async text() {
      return xmlBody;
    },
  };
}

test('afipCrypto genera firma CMS/PKCS#7 válida sobre TRA XML y parsea metadatos del certificado', () => {
  const { certPem, privateKeyPem } = createTestCertAndKey();
  const info = parseCertificateInfo(certPem);
  assert.ok(info.subject.includes('Vagnora Test AFIP'));
  assert.equal(info.vigente, true);

  const uniqueId = 1700000123;
  const genTime = new Date(Date.now() - 60_000).toISOString();
  const expTime = new Date(Date.now() + 3600_000).toISOString();
  const traXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<loginTicketRequest version="1.0">',
    '  <header>',
    `    <uniqueId>${uniqueId}</uniqueId>`,
    `    <generationTime>${genTime}</generationTime>`,
    `    <expirationTime>${expTime}</expirationTime>`,
    '  </header>',
    '  <service>wsfe</service>',
    '</loginTicketRequest>',
  ].join('\n');

  const cmsBase64 = signLoginTicketRequest(traXml, certPem, privateKeyPem);
  const cmsBuf = Buffer.from(cmsBase64, 'base64');
  // Debe ser un SEQUENCE ASN.1 (0x30) conteniendo el OID de PKCS#7 SignedData y el XML TRA
  assert.equal(cmsBuf[0], 0x30);
  assert.ok(cmsBuf.includes(Buffer.from('<loginTicketRequest', 'utf8')));
});

test('WSAA getAuthToken parsea token/sign, persiste en caché y reutiliza sin re-llamar mientras esté vigente', async () => {
  await withIsolatedDb(async () => {
    const { certPem, privateKeyPem } = createTestCertAndKey();
    empresaRepo.update(1, {
      cuit: '30-71234567-1',
      afip_entorno: 'homologacion',
      afip_crt: certPem,
      afip_private_key: privateKeyPem,
      afip_ta_wsfe: '',
    });

    const expFuture = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
    let wsaaCalls = 0;
    const origFetch = globalThis.fetch;
    afipSvc.setSoapFetchForTests(stubFetchAfip);
    globalThis.fetch = stubFetchAfip;
    async function stubFetchAfip(url, opts) {
      wsaaCalls++;
      assert.ok(String(url).includes('wsaahomo.afip.gov.ar'));
      assert.ok(String(opts.body).includes('<wsaa:loginCms>'));
      const inner = `<loginTicketResponse><credentials><token>TOK-123</token><sign>SIG-456</sign></credentials><header><expirationTime>${expFuture}</expirationTime></header></loginTicketResponse>`
        .replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return makeSoapResponse(`<soapenv:Envelope><soapenv:Body><loginCmsResponse><loginCmsReturn>${inner}</loginCmsReturn></loginCmsResponse></soapenv:Body></soapenv:Envelope>`);
    };

    try {
      const auth1 = await afipSvc.getAuthToken('wsfe');
      assert.equal(auth1.token, 'TOK-123');
      assert.equal(auth1.sign, 'SIG-456');
      assert.equal(wsaaCalls, 1);

      // Segundo llamado debe usar el caché en empresa.afip_ta_wsfe sin llamar a fetch
      const auth2 = await afipSvc.getAuthToken('wsfe');
      assert.equal(auth2.token, 'TOK-123');
      assert.equal(auth2.sign, 'SIG-456');
      assert.equal(wsaaCalls, 1);
    } finally {
      globalThis.fetch = origFetch;
      afipSvc.setSoapFetchForTests(null);
    }
  });
});

test('WSFEv1 emitirFacturaAfip aprueba CAE, maneja rechazo Resultado=R y constatarComprobanteAfip valida WSCDC', async () => {
  await withIsolatedDb(async () => {
    const { certPem, privateKeyPem } = createTestCertAndKey();
    const expFuture = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
    const cachedTa = JSON.stringify({
      entorno: 'homologacion',
      token: 'TOK-CACHED',
      sign: 'SIG-CACHED',
      expirationTime: expFuture,
    });

    empresaRepo.update(1, {
      cuit: '30-71234567-1',
      condicion_iva: 'Responsable Inscripto',
      afip_entorno: 'homologacion',
      afip_crt: certPem,
      afip_private_key: privateKeyPem,
      afip_ta_wsfe: cachedTa,
      afip_ta_wscdc: cachedTa,
    });

    const pv = puntoVentaRepo.query().where('numero', 1).get();
    if (pv) puntoVentaRepo.update(pv.id, { es_electronica: 1, activo: 1 });
    else puntoVentaRepo.create({ numero: 1, nombre: 'PV 0001', es_electronica: 1, activo: 1 });

    const cliId = contactoSvc.createContacto({
      nombre: 'Cliente Fiscal SA',
      tipo_documento: 'CUIT',
      cuit: '30-70999888-5',
      condicion_iva: 'Responsable Inscripto',
      es_cliente: 1,
    });

    const v1Id = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'fiscal',
      tipo_comprobante: 'FA-A',
      punto_venta: '0001',
      fecha: HOY,
      lineas: [{ descripcion: 'Producto A', cantidad: 1, precio_unitario: 1000, alicuota_iva: 21 }],
    });

    const v2Id = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'fiscal',
      tipo_comprobante: 'FA-A',
      punto_venta: '0001',
      fecha: HOY,
      lineas: [{ descripcion: 'Producto B', cantidad: 1, precio_unitario: 500, alicuota_iva: 21 }],
    });

    let rejectNext = false;
    const origFetch = globalThis.fetch;
    afipSvc.setSoapFetchForTests(stubFetchAfip);
    globalThis.fetch = stubFetchAfip;
    async function stubFetchAfip(url, opts) {
      const body = String(opts?.body || '');
      if (body.includes('FECompUltimoAutorizado')) {
        return makeSoapResponse('<soap:Envelope><soap:Body><FECompUltimoAutorizadoResponse><FECompUltimoAutorizadoResult><CbteNro>41</CbteNro></FECompUltimoAutorizadoResult></FECompUltimoAutorizadoResponse></soap:Body></soap:Envelope>');
      }
      if (body.includes('FECAESolicitar')) {
        if (rejectNext) {
          return makeSoapResponse('<soap:Envelope><soap:Body><FECAESolicitarResponse><FECAESolicitarResult><FeCabResp><Resultado>R</Resultado></FeCabResp><Errors><Err><Code>10016</Code><Msg>El numero o fecha del comprobante no se corresponde con el proximo a autorizar</Msg></Err></Errors></FECAESolicitarResult></FECAESolicitarResponse></soap:Body></soap:Envelope>');
        }
        return makeSoapResponse('<soap:Envelope><soap:Body><FECAESolicitarResponse><FECAESolicitarResult><FeCabResp><Resultado>A</Resultado></FeCabResp><FeDetResp><FECAEDetResponse><Resultado>A</Resultado><CAE>74451234567890</CAE><CAEFchVto>20261130</CAEFchVto><CbteDesde>42</CbteDesde></FECAEDetResponse></FeDetResp></FECAESolicitarResult></FECAESolicitarResponse></soap:Body></soap:Envelope>');
      }
      if (body.includes('ComprobanteConstatar')) {
        assert.ok(String(url).includes('wswhomo.afip.gov.ar/wscdc'));
        return makeSoapResponse('<soap:Envelope><soap:Body><ComprobanteConstatarResponse><ComprobanteConstatarResult><Resultado>A</Resultado></ComprobanteConstatarResult></ComprobanteConstatarResponse></soap:Body></soap:Envelope>');
      }
      throw new Error(`Fetch inesperado en test AFIP: ${url}`);
    };

    try {
      // 1) Emisión aprobada (Resultado = 'A')
      const resOk = await afipSvc.emitirFacturaAfip(v1Id);
      assert.equal(resOk.cae, '74451234567890');
      assert.equal(resOk.cae_vto, '2026-11-30');
      const v1Saved = ventaRepo.findById(v1Id);
      assert.equal(v1Saved.cae, '74451234567890');
      assert.equal(v1Saved.cae_vto, '2026-11-30');

      // 2) Emisión rechazada (Resultado = 'R')
      rejectNext = true;
      await assert.rejects(
        () => afipSvc.emitirFacturaAfip(v2Id),
        /10016|proximo a autorizar/i
      );
      const v2Saved = ventaRepo.findById(v2Id);
      assert.equal(v2Saved.cae, '');

      // 3) Constatación de comprobante (WSCDC)
      const constRes = await afipSvc.constatarComprobanteAfip({
        cuitEmisor: '30-71234567-1',
        tipoComprobante: 'FA-A',
        puntoVenta: '0001',
        numero: '0001-00000042',
        fecha: HOY,
        total: 1210,
        cae: '74451234567890',
      });
      assert.equal(constRes.resultado, 'A');
      assert.equal(constRes.constatado, true);
    } finally {
      globalThis.fetch = origFetch;
      afipSvc.setSoapFetchForTests(null);
    }
  });
});

test('WSFEv1 Producción: Tributos, CanMisMonExt (USD), Concepto Servicios, FCE Opcionales y lock de concurrencia', async () => {
  await withIsolatedDb(async () => {
    const { certPem, privateKeyPem } = createTestCertAndKey();
    const emp = empresaRepo.findById(1);
    const afipData = {
      cuit: '30-71234567-1',
      condicion_iva: 'Responsable Inscripto',
      afip_entorno: 'homologacion',
      afip_private_key: privateKeyPem,
      afip_crt: certPem,
      afip_cbu_fce: '2850590940090418135201',
      afip_fce_opcion: 'SCA',
    };
    if (emp) empresaRepo.update(1, afipData);
    else empresaRepo.create({ id: 1, razon_social: 'Empresa Test', ...afipData });
    const empRepo2 = new BaseRepository({ model: MODELS.empresas });
    if (empRepo2.findById(1)) empRepo2.update(1, afipData);

    puntoVentaRepo.create({ numero: 2, nombre: 'PV2', es_electronica: 1, activo: 1 });
    const cliId = contactoSvc.createContacto({
      nombre: 'Cliente RI SA',
      es_cliente: 1,
      cuit: '30-60000001-9',
      tipo_documento: 'CUIT',
      condicion_iva: 'Responsable Inscripto',
    });

    // Venta 1: Servicios + USD + Percepción IIBB
    const vServId = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'fiscal',
      tipo_comprobante: 'FA-A',
      punto_venta: '0002',
      fecha: HOY,
      fecha_vencimiento: '2026-12-15',
      moneda: 'USD',
      tipo_cambio: 1050,
      afip_concepto: 2,
      afip_fch_serv_desde: '2026-12-01',
      afip_fch_serv_hasta: '2026-12-31',
      afip_can_mis_mon_ext: 'N',
      neto: 100,
      alicuota_iva: 21,
      iva_monto: 21,
      impuestos: [{
        nombre: 'Percepción IIBB ARBA',
        tipo: 'percepcion',
        base: 100,
        alicuota: 3,
        monto: 3,
      }],
      total: 124,
      estado: 'Confirmada',
    });

    // Venta 2: FCE-A
    const vFceId = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'fiscal',
      tipo_comprobante: 'FCE-A',
      punto_venta: '0002',
      fecha: HOY,
      fecha_vencimiento: '2026-12-31',
      neto: 1000,
      alicuota_iva: 21,
      iva_monto: 210,
      total: 1210,
      estado: 'Confirmada',
    });

    // Ventas 3 y 4 para testear lock de concurrencia
    const vConc1 = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'fiscal',
      tipo_comprobante: 'FA-A',
      punto_venta: '0002',
      fecha: HOY,
      neto: 100,
      alicuota_iva: 21,
      iva_monto: 21,
      total: 121,
      estado: 'Confirmada',
    });
    const vConc2 = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: 'fiscal',
      tipo_comprobante: 'FA-A',
      punto_venta: '0002',
      fecha: HOY,
      neto: 200,
      alicuota_iva: 21,
      iva_monto: 42,
      total: 242,
      estado: 'Confirmada',
    });

    const capturedBodies = [];
    let lastAuthNro = 10;
    const origFetch = globalThis.fetch;
    afipSvc.setSoapFetchForTests(stubFetchAfip);
    globalThis.fetch = stubFetchAfip;
    async function stubFetchAfip(url, opts) {
      const bodyStr = String(opts?.body || '');
      if (url.includes('LoginCms')) {
        return {
          ok: true,
          status: 200,
          text: async () => `<soapenv:Envelope><soapenv:Body><loginCmsResponse><loginCmsReturn>&lt;loginTicketResponse&gt;&lt;credentials&gt;&lt;token&gt;TK&lt;/token&gt;&lt;sign&gt;SG&lt;/sign&gt;&lt;/credentials&gt;&lt;header&gt;&lt;expirationTime&gt;${new Date(Date.now() + 3600000).toISOString()}&lt;/expirationTime&gt;&lt;/header&gt;&lt;/loginTicketResponse&gt;</loginCmsReturn></loginCmsResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }
      if (bodyStr.includes('FECompUltimoAutorizado')) {
        return {
          ok: true,
          status: 200,
          text: async () => `<soap:Envelope><soap:Body><FECompUltimoAutorizadoResponse><FECompUltimoAutorizadoResult><CbteNro>${lastAuthNro}</CbteNro></FECompUltimoAutorizadoResult></FECompUltimoAutorizadoResponse></soap:Body></soap:Envelope>`,
        };
      }
      if (bodyStr.includes('FECAESolicitar')) {
        capturedBodies.push(bodyStr);
        lastAuthNro += 1;
        return {
          ok: true,
          status: 200,
          text: async () => `<soap:Envelope><soap:Body><FECAESolicitarResponse><FECAESolicitarResult><FeDetResp><FECAEDetResponse><Resultado>A</Resultado><CAE>749900000000${lastAuthNro}</CAE><CAEFchVto>20261215</CAEFchVto></FECAEDetResponse></FeDetResp></FECAESolicitarResult></FECAESolicitarResponse></soap:Body></soap:Envelope>`,
        };
      }
      throw new Error(`Fetch inesperado: ${url}`);
    };

    try {
      await afipSvc.emitirFacturaAfip(vServId);
      const xmlServ = capturedBodies[0];
      assert.ok(xmlServ.includes('<ar:Concepto>2</ar:Concepto>'));
      assert.ok(xmlServ.includes('<ar:FchServDesde>20261201</ar:FchServDesde>'));
      assert.ok(xmlServ.includes('<ar:FchServHasta>20261231</ar:FchServHasta>'));
      assert.ok(xmlServ.includes('<ar:FchVtoPago>20261215</ar:FchVtoPago>'));
      assert.ok(xmlServ.includes('<ar:MonId>DOL</ar:MonId>'));
      assert.ok(xmlServ.includes('<ar:CanMisMonExt>N</ar:CanMisMonExt>'));
      assert.ok(xmlServ.includes('<ar:Tributos>'));
      assert.ok(xmlServ.includes('<ar:Id>7</ar:Id>'));
      assert.ok(xmlServ.includes('<ar:Importe>3.00</ar:Importe>'));

      await afipSvc.emitirFacturaAfip(vFceId);
      const xmlFce = capturedBodies[1];
      assert.ok(xmlFce.includes('<ar:CbteTipo>201</ar:CbteTipo>'));
      assert.ok(xmlFce.includes('<ar:Opcionales>'));
      assert.ok(xmlFce.includes('<ar:Id>2101</ar:Id>'));
      assert.ok(xmlFce.includes('<ar:Valor>2850590940090418135201</ar:Valor>'));
      assert.ok(xmlFce.includes('<ar:Id>27</ar:Id>'));
      assert.ok(xmlFce.includes('<ar:Valor>SCA</ar:Valor>'));

      // Emisión concurrente en mismo PV + Tipo -> números correlativos sin colisión
      const [c1, c2] = await Promise.all([
        afipSvc.emitirFacturaAfip(vConc1),
        afipSvc.emitirFacturaAfip(vConc2),
      ]);
      assert.notEqual(c1.cbte_nro, c2.cbte_nro);
      assert.equal(Math.abs(c2.cbte_nro - c1.cbte_nro), 1);
    } finally {
      globalThis.fetch = origFetch;
      afipSvc.setSoapFetchForTests(null);
    }
  });
});

test('WSFEv1 Matriz Comprobantes: FA-B/C, NC-A/B/C y ND-A/B/C con CbtesAsoc y persistencia CAE', async () => {
  await withIsolatedDb(async () => {
    const { certPem, privateKeyPem } = createTestCertAndKey();
    const emp = empresaRepo.findById(1);
    const afipData = {
      cuit: '30-71234567-1',
      condicion_iva: 'Responsable Inscripto',
      afip_entorno: 'homologacion',
      afip_private_key: privateKeyPem,
      afip_crt: certPem,
    };
    if (emp) empresaRepo.update(1, afipData);
    else empresaRepo.create({ id: 1, razon_social: 'Empresa Test', ...afipData });
    const empRepo2 = new BaseRepository({ model: MODELS.empresas });
    if (empRepo2.findById(1)) empRepo2.update(1, afipData);
    puntoVentaRepo.create({ numero: 2, nombre: 'PV2', es_electronica: 1, activo: 1 });

    const cliRiId = contactoSvc.createContacto({
      nombre: 'Cliente RI Matriz',
      tipo_documento: 'CUIT',
      cuit: '30-71112223-7',
      condicion_iva: 'Responsable Inscripto',
      es_cliente: 1,
    });
    const cliCfId = contactoSvc.createContacto({
      nombre: 'Cliente CF Matriz',
      tipo_documento: 'DNI',
      cuit: '32111222',
      condicion_iva: 'Consumidor Final',
      es_cliente: 1,
    });

    const casesRI = [
      { code: 'FA-B', cbteTipo: 6, cliId: cliCfId, clase: 'factura', doc: '0002-00000101', assoc: false },
      { code: 'NC-A', cbteTipo: 3, cliId: cliRiId, clase: 'nota_credito', doc: '0002-00000103', assoc: true },
      { code: 'NC-B', cbteTipo: 8, cliId: cliCfId, clase: 'nota_credito', doc: '0002-00000104', assoc: true },
      { code: 'ND-A', cbteTipo: 2, cliId: cliRiId, clase: 'nota_debito', doc: '0002-00000106', assoc: true },
      { code: 'ND-B', cbteTipo: 7, cliId: cliCfId, clase: 'nota_debito', doc: '0002-00000107', assoc: true },
    ];
    const casesMono = [
      { code: 'FA-C', cbteTipo: 11, cliId: cliCfId, clase: 'factura', doc: '0002-00000102', assoc: false },
      { code: 'NC-C', cbteTipo: 13, cliId: cliCfId, clase: 'nota_credito', doc: '0002-00000105', assoc: true },
      { code: 'ND-C', cbteTipo: 12, cliId: cliCfId, clase: 'nota_debito', doc: '0002-00000108', assoc: true },
    ];

    const vBaseRiId = ventaSvc.createVenta({
      contacto_id: cliRiId,
      caracter: 'fiscal',
      tipo_comprobante: 'FA-A',
      punto_venta: '0002',
      numero: '0002-00000050',
      fecha: HOY,
      neto: 100,
      alicuota_iva: 21,
      iva_monto: 21,
      total: 121,
      cae: '74990000000001',
      estado: 'Confirmada',
    });

    const vBaseCfId = ventaSvc.createVenta({
      contacto_id: cliCfId,
      caracter: 'fiscal',
      tipo_comprobante: 'FA-B',
      punto_venta: '0002',
      numero: '0002-00000051',
      fecha: HOY,
      neto: 100,
      alicuota_iva: 21,
      iva_monto: 21,
      total: 121,
      cae: '74990000000002',
      estado: 'Confirmada',
    });

    let vBaseMonoId = null;
    const mkVenta = (c) => ({
      ...c,
      id: ventaSvc.createVenta({
        contacto_id: c.cliId,
        caracter: 'fiscal',
        tipo_comprobante: c.code,
        clase_documento: c.clase,
        comprobante_origen_id: c.assoc ? (c.code.endsWith('-C') ? vBaseMonoId : (c.cliId === cliRiId ? vBaseRiId : vBaseCfId)) : null,
        punto_venta: '0002',
        numero: c.doc,
        fecha: HOY,
        neto: 100,
        alicuota_iva: c.code.endsWith('-C') ? 0 : 21,
        iva_monto: c.code.endsWith('-C') ? 0 : 21,
        total: c.code.endsWith('-C') ? 100 : 121,
        estado: 'Confirmada',
      }),
    });

    const createdRI = casesRI.map(mkVenta);
    let createdMono = [];
    const created = [...createdRI];

    const captured = [];
    let seq = 100;
    const origFetch = globalThis.fetch;
    afipSvc.setSoapFetchForTests(stubFetchAfip);
    globalThis.fetch = stubFetchAfip;
    async function stubFetchAfip(url, opts) {
      const bodyStr = String(opts?.body || '');
      if (url.includes('LoginCms')) {
        return {
          ok: true,
          status: 200,
          text: async () => `<soapenv:Envelope><soapenv:Body><loginCmsResponse><loginCmsReturn>&lt;loginTicketResponse&gt;&lt;credentials&gt;&lt;token&gt;TK&lt;/token&gt;&lt;sign&gt;SG&lt;/sign&gt;&lt;/credentials&gt;&lt;header&gt;&lt;expirationTime&gt;${new Date(Date.now() + 3600000).toISOString()}&lt;/expirationTime&gt;&lt;/header&gt;&lt;/loginTicketResponse&gt;</loginCmsReturn></loginCmsResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }
      if (bodyStr.includes('FECompUltimoAutorizado')) {
        return {
          ok: true,
          status: 200,
          text: async () => `<soap:Envelope><soap:Body><FECompUltimoAutorizadoResponse><FECompUltimoAutorizadoResult><CbteNro>${seq}</CbteNro></FECompUltimoAutorizadoResult></FECompUltimoAutorizadoResponse></soap:Body></soap:Envelope>`,
        };
      }
      if (bodyStr.includes('FECAESolicitar')) {
        captured.push(bodyStr);
        seq += 1;
        return {
          ok: true,
          status: 200,
          text: async () => `<soap:Envelope><soap:Body><FECAESolicitarResponse><FECAESolicitarResult><FeDetResp><FECAEDetResponse><Resultado>A</Resultado><CAE>7499000000${seq}</CAE><CAEFchVto>20261220</CAEFchVto></FECAEDetResponse></FeDetResp></FECAESolicitarResult></FECAESolicitarResponse></soap:Body></soap:Envelope>`,
        };
      }
      throw new Error(`Fetch inesperado: ${url}`);
    };

    try {
      for (let i = 0; i < createdRI.length; i++) {
        const c = createdRI[i];
        const res = await afipSvc.emitirFacturaAfip(c.id);
        const xml = captured[i];
        assert.ok(xml.includes(`<ar:CbteTipo>${c.cbteTipo}</ar:CbteTipo>`), `Falta CbteTipo ${c.cbteTipo} para ${c.code}`);
        if (c.assoc) {
          assert.ok(xml.includes('<ar:CbtesAsoc>'), `Falta CbtesAsoc para ${c.code}`);
        }
        assert.equal(res.cae, `7499000000${101 + i}`);
        const saved = ventaSvc.getVentaById(c.id)?.venta;
        assert.equal(saved.cae, res.cae);
        assert.ok(saved.cae_vto);
      }

      empresaRepo.update(1, { condicion_iva: 'Monotributo' });
      if (empRepo2.findById(1)) empRepo2.update(1, { condicion_iva: 'Monotributo' });
      vBaseMonoId = ventaSvc.createVenta({
        contacto_id: cliCfId,
        caracter: 'fiscal',
        tipo_comprobante: 'FA-C',
        punto_venta: '0002',
        numero: '0002-00000052',
        fecha: HOY,
        neto: 100,
        alicuota_iva: 0,
        iva_monto: 0,
        total: 100,
        cae: '74990000000003',
        estado: 'Confirmada',
      });
      createdMono = casesMono.map(mkVenta);
      for (let j = 0; j < createdMono.length; j++) {
        const c = createdMono[j];
        const res = await afipSvc.emitirFacturaAfip(c.id);
        const xml = captured[createdRI.length + j];
        assert.ok(xml.includes(`<ar:CbteTipo>${c.cbteTipo}</ar:CbteTipo>`), `Falta CbteTipo ${c.cbteTipo} para ${c.code}`);
        if (c.assoc) assert.ok(xml.includes('<ar:CbtesAsoc>'), `Falta CbtesAsoc para ${c.code}`);
        assert.equal(res.cae, `7499000000${101 + createdRI.length + j}`);
      }
    } finally {
      globalThis.fetch = origFetch;
      afipSvc.setSoapFetchForTests(null);
    }
  });
});

const CSV_RECIBIDOS = [
  'Fecha;Tipo de Comprobante;Punto de Venta;Número;CUIT;Denominación;Neto Gravado;IVA 21%;Otros Tributos;Importe Total;CAE',
  '05/12/2026;Factura A;0003;00000123;20-30111222-0;Proveedor Uno SA;10000,00;2100,00;0,00;12100,00;12345678901234',
  '06/12/2026;Factura B;0002;00000456;27-20999888-8;Proveedor Dos SRL;5000,00;0,00;100,00;5100,00;12345678901235',
].join('\n');

test('AFIP Mis Comprobantes: importar CSV ARCA, deduplicar y crear compra desde pendiente', async () => {
  await withIsolatedDb(async () => {
    const imp1 = compRecSvc.importarComprobantesRecibidos({ csvText: CSV_RECIBIDOS });
    assert.equal(imp1.creados, 2);
    assert.equal(imp1.duplicados, 0);

    const imp2 = compRecSvc.importarComprobantesRecibidos({ csvText: CSV_RECIBIDOS });
    assert.equal(imp2.creados, 0);
    assert.equal(imp2.duplicados, 2);

    const pendientes = compRecSvc.listComprobantesRecibidos({ estado: 'pendiente' });
    assert.equal(pendientes.length, 2);
    const filaA = pendientes.find(f => f.tipo_codigo === 'FA-A');
    assert.ok(filaA);
    assert.equal(Number(filaA.total), 12100);
    assert.equal(Number(filaA.neto), 10000);
    assert.equal(Number(filaA.iva_total), 2100);
    assert.equal(filaA.cuit_emisor, '20301112220');

    const res = await compRecSvc.crearCompraDesdeComprobanteRecibido(filaA.id);
    assert.equal(res.creado, true);
    assert.ok(res.compra_id);

    const compraRepo = new BaseRepository({ model: MODELS.compras });
    const compra = compraRepo.findById(res.compra_id);
    assert.equal(compra.numero, 'FA-A 0003-00000123');
    assert.equal(Number(compra.total), 12100);
    assert.equal(compra.cae, '12345678901234');

    const contactoRepo = new BaseRepository({ model: MODELS.contactos });
    const proveedor = contactoRepo.findById(compra.contacto_id);
    assert.equal(String(proveedor.cuit).replace(/\D/g, ''), '20301112220');
    assert.equal(proveedor.nombre, 'Proveedor Uno SA');

    const trasCrear = compRecSvc.listComprobantesRecibidos({ estado: 'vinculado' });
    assert.equal(trasCrear.length, 1);
    assert.equal(trasCrear[0].compra_id, res.compra_id);

    const filaB = compRecSvc.listComprobantesRecibidos({ estado: 'pendiente' }).find(f => f.tipo_codigo === 'FA-B');
    assert.ok(filaB);
    assert.equal(Number(filaB.otros_tributos), 100);
    compRecSvc.ignorarComprobanteRecibido(filaB.id);
    assert.equal(compRecSvc.listComprobantesRecibidos({ estado: 'pendiente' }).length, 0);
    await assert.rejects(() => compRecSvc.crearCompraDesdeComprobanteRecibido(filaB.id), /ignorado/);
  });
});

test('AFIP Mis Comprobantes: vincula solo contra compra existente con mismo numero y total', async () => {
  await withIsolatedDb(async () => {
    const contactoId = contactoSvc.createContacto({ nombre: 'Proveedor Uno SA', cuit: '20-30111222-0', es_proveedor: 1 });
    const compraId = createCompra({
      contacto_id: contactoId,
      fecha: HOY,
      numero: 'FA-A 0003-00000123',
      tipo_comprobante: 'FA-A',
      caracter: 'fiscal',
      clase_documento: 'factura',
      estado: 'Confirmado',
      lineas: [{
        descripcion: 'Compra previa',
        cantidad: 1,
        precio_unitario: 10000,
        alicuota_iva: 21,
      }],
    });
    assert.ok(compraId);

    const imp = compRecSvc.importarComprobantesRecibidos({ csvText: CSV_RECIBIDOS });
    assert.equal(imp.creados, 2);
    assert.equal(imp.vinculados, 1);

    const vinculados = compRecSvc.listComprobantesRecibidos({ estado: 'vinculado' });
    assert.equal(vinculados.length, 1);
    assert.equal(vinculados[0].compra_id, compraId);
  });
});

test('AFIP vencimientos: certificado sin configurar y CAIs vencidos/por vencer', async () => {
  await withIsolatedDb(async () => {
    const sinCert = afipSvc.getVencimientosAfip({ dias: 30 })
      .find(v => v.tipo === 'certificado');
    assert.ok(sinCert);
    assert.equal(sinCert.estado, 'sin_configurar');

    const pvId = puntoVentaRepo.query().where('numero', 1).get()?.id
      || puntoVentaRepo.create({ numero: 9999, nombre: 'PV 9999', es_electronica: 1, activo: 1 });
    const caiRepo = new BaseRepository({ model: MODELS.punto_venta_cais });
    const hoy = new Date();
    const iso = (d) => { const x = new Date(hoy); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10); };
    caiRepo.create({
      punto_venta_id: pvId,
      tipo_comprobante_code: 'FA-A',
      cai: '71234567890123',
      fecha_vencimiento: iso(-2),
      numero_desde: 1,
      numero_hasta: 999,
      activo: 1,
    });
    caiRepo.create({
      punto_venta_id: pvId,
      tipo_comprobante_code: 'FA-B',
      cai: '71234567890124',
      fecha_vencimiento: iso(10),
      numero_desde: 1,
      numero_hasta: 999,
      activo: 1,
    });
    caiRepo.create({
      punto_venta_id: pvId,
      tipo_comprobante_code: 'FA-C',
      cai: '71234567890125',
      fecha_vencimiento: iso(200),
      numero_desde: 1,
      numero_hasta: 999,
      activo: 1,
    });

    const vencs = afipSvc.getVencimientosAfip({ dias: 30 });
    const caiVencido = vencs.find(v => v.tipo === 'cai' && v.dias_restantes === -2);
    assert.ok(caiVencido);
    assert.equal(caiVencido.estado, 'vencido');
    const caiPorVencer = vencs.find(v => v.tipo === 'cai' && v.dias_restantes === 10);
    assert.ok(caiPorVencer);
    assert.equal(caiPorVencer.estado, 'por_vencer');
    assert.equal(vencs.some(v => v.descripcion.includes('FA-C')), false);
  });
});

test('AFIP Mis Comprobantes: constatar sin CAE rechaza sin llamar a ARCA', async () => {
  await withIsolatedDb(async () => {
    const csvSinCae = [
      'Fecha;Tipo de Comprobante;Punto de Venta;Número;CUIT;Denominación;Neto Gravado;IVA 21%;Importe Total;CAE',
      '05/12/2026;Factura A;0003;00000777;20-30111222-0;Proveedor Uno SA;100,00;21,00;121,00;',
    ].join('\n');
    compRecSvc.importarComprobantesRecibidos({ csvText: csvSinCae });
    const fila = compRecSvc.listComprobantesRecibidos({ estado: 'pendiente' })[0];
    assert.ok(fila);
    await assert.rejects(() => compRecSvc.constatarComprobanteRecibido(fila.id), /CAE/);
    await assert.rejects(() => compRecSvc.constatarComprobanteRecibido(999999), /no encontrado/);
  });
});

test('ARCA WSFEv1: ventana de fecha, umbral CF y recuperación FECompConsultar', async () => {
  await withIsolatedDb(async () => {
    const { certPem, privateKeyPem } = createTestCertAndKey();
    const expFuture = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
    const cachedTa = JSON.stringify({ entorno: 'homologacion', token: 'TOK', sign: 'SIG', expirationTime: expFuture });
    empresaRepo.update(1, {
      cuit: '30-71234567-1', condicion_iva: 'Responsable Inscripto', afip_entorno: 'homologacion',
      afip_crt: certPem, afip_private_key: privateKeyPem,
      afip_ta_wsfe: cachedTa, afip_ta_wsfex: cachedTa, afip_ta_wscdc: cachedTa,
    });
    const pv = puntoVentaRepo.query().where('numero', 1).get();
    if (pv) puntoVentaRepo.update(pv.id, { es_electronica: 1, activo: 1, es_caea: 1 });
    else puntoVentaRepo.create({ numero: 1, nombre: 'PV 0001', es_electronica: 1, es_caea: 1, activo: 1 });

    const cliRi = contactoSvc.createContacto({ nombre: 'Cliente Fiscal SA', tipo_documento: 'CUIT', cuit: '30-70999888-5', condicion_iva: 'Responsable Inscripto', es_cliente: 1 });
    const cliCf = contactoSvc.createContacto({ nombre: 'Consumidor Final', condicion_iva: 'Consumidor Final', es_cliente: 1 });
    const haceDias = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };

    const vVieja = ventaSvc.createVenta({ contacto_id: cliRi, caracter: 'fiscal', tipo_comprobante: 'FA-A', punto_venta: '0001', fecha: haceDias(6), lineas: [{ descripcion: 'Vieja', cantidad: 1, precio_unitario: 1000, alicuota_iva: 21 }] });
    const vCf = ventaSvc.createVenta({ contacto_id: cliCf, caracter: 'fiscal', tipo_comprobante: 'FA-B', punto_venta: '0001', fecha: HOY, lineas: [{ descripcion: 'Cara', cantidad: 1, precio_unitario: 10000000, alicuota_iva: 21 }] });
    const vRec = ventaSvc.createVenta({ contacto_id: cliRi, caracter: 'fiscal', tipo_comprobante: 'FA-A', punto_venta: '0001', fecha: HOY, lineas: [{ descripcion: 'Recuperable', cantidad: 1, precio_unitario: 1000, alicuota_iva: 21 }] });

    let caeSolicitado = false;
    afipSvc.setSoapFetchForTests(async (url, opts) => {
      const body = String(opts?.body || '');
      if (body.includes('FECompUltimoAutorizado')) {
        return makeSoapResponse('<soap:Envelope><soap:Body><FECompUltimoAutorizadoResponse><FECompUltimoAutorizadoResult><CbteNro>41</CbteNro></FECompUltimoAutorizadoResult></FECompUltimoAutorizadoResponse></soap:Body></soap:Envelope>');
      }
      if (body.includes('FECompConsultar')) {
        const fch = HOY.replace(/-/g, '');
        return makeSoapResponse(`<soap:Envelope><soap:Body><FECompConsultarResponse><FECompConsultarResult><FeCompResp><Resultado>A</Resultado><CbteFch>${fch}</CbteFch><ImpTotal>1210.00</ImpTotal><CAE>74451234567891</CAE><CAEFchVto>20270110</CAEFchVto></FeCompResp></FECompConsultarResult></FECompConsultarResponse></soap:Body></soap:Envelope>`);
      }
      if (body.includes('FECAESolicitar')) {
        caeSolicitado = true;
        throw new Error('Error de red comunicándose con AFIP: timeout de 25 s');
      }
      throw new Error(`Fetch inesperado: ${url}`);
    });

    try {
      await assert.rejects(() => afipSvc.emitirFacturaAfip(vVieja), /ventana de ARCA|5 días corridos/);
      assert.equal(caeSolicitado, false, 'la ventana se valida antes de pedir el CAE');

      await assert.rejects(() => afipSvc.emitirFacturaAfip(vCf), /consumidor final|identificado/);

      const res = await afipSvc.emitirFacturaAfip(vRec);
      assert.equal(res.cae, '74451234567891');
      assert.equal(res.recuperado_cae, true);
      assert.equal(ventaRepo.findById(vRec).cae, '74451234567891');
    } finally {
      afipSvc.setSoapFetchForTests(null);
    }
  });
});

test('ARCA WSFEX + CAEA: exportación de servicios y contingencia offline', async () => {
  await withIsolatedDb(async () => {
    const { certPem, privateKeyPem } = createTestCertAndKey();
    const expFuture = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
    const cachedTa = JSON.stringify({ entorno: 'homologacion', token: 'TOK', sign: 'SIG', expirationTime: expFuture });
    empresaRepo.update(1, {
      cuit: '30-71234567-1', condicion_iva: 'Responsable Inscripto', afip_entorno: 'homologacion',
      afip_crt: certPem, afip_private_key: privateKeyPem,
      afip_ta_wsfe: cachedTa, afip_ta_wsfex: cachedTa,
      features_json: JSON.stringify({ 'afip.caea_contingencia': true }),
    });
    const pv = puntoVentaRepo.query().where('numero', 1).get();
    if (pv) puntoVentaRepo.update(pv.id, { es_electronica: 1, activo: 1, es_caea: 1 });
    else puntoVentaRepo.create({ numero: 1, nombre: 'PV 0001', es_electronica: 1, es_caea: 1, activo: 1 });

    const cli = contactoSvc.createContacto({ nombre: 'Cliente Exterior LLC', tipo_documento: 'CUIT', cuit: '30-70999888-5', condicion_iva: 'Cliente del Exterior', es_cliente: 1 });
    const vExp = ventaSvc.createVenta({
      contacto_id: cli, caracter: 'fiscal', tipo_comprobante: 'FA-E', punto_venta: '0001', fecha: HOY,
      exp_tipo: 2, afip_fch_pago: HOY, exp_pais_destino: '12345678901',
      lineas: [{ descripcion: 'Servicio exportado', cantidad: 1, precio_unitario: 1000, alicuota_iva: 0 }],
    });
    const vCaea = ventaSvc.createVenta({
      contacto_id: cli, caracter: 'fiscal', tipo_comprobante: 'FA-B', punto_venta: '0001', fecha: HOY,
      lineas: [{ descripcion: 'Contingencia', cantidad: 1, precio_unitario: 100, alicuota_iva: 21 }],
    });

    afipSvc.setSoapFetchForTests(async (url, opts) => {
      const body = String(opts?.body || '');
      if (body.includes('FEXGetLast_CMP')) {
        return makeSoapResponse('<soap:Envelope><soap:Body><FEXGetLast_CMPResponse><FEXGetLast_CMPResult><FEXResult_LastCMP><Cbte_nro>7</Cbte_nro></FEXResult_LastCMP></FEXGetLast_CMPResult></FEXGetLast_CMPResponse></soap:Body></soap:Envelope>');
      }
      if (body.includes('FEXAuthorize')) {
        assert.ok(body.includes('<ar:Fecha_pago>'), 'WSFEX lleva Fecha_pago');
        return makeSoapResponse('<soap:Envelope><soap:Body><FEXAuthorizeResponse><FEXAuthorizeResult><FEXResultAuth><Cbte_nro>8</Cbte_nro><Cae>74451234567892</Cae><Fch_venc_Cae>20270110</Fch_venc_Cae><Resultado>A</Resultado></FEXResultAuth></FEXAuthorizeResult></FEXAuthorizeResponse></soap:Body></soap:Envelope>');
      }
      if (body.includes('FECAEASolicitar')) {
        const per = afipSvc.periodoCaeaParaFecha(HOY);
        return makeSoapResponse(`<soap:Envelope><soap:Body><FECAEASolicitarResponse><FECAEASolicitarResult><CAEA>80001234567890</CAEA><FchVigDesde>${per.desde.replace(/-/g, '')}</FchVigDesde><FchVigHasta>${per.hasta.replace(/-/g, '')}</FchVigHasta><FchTopeInf>${per.topeInforme.replace(/-/g, '')}</FchTopeInf></FECAEASolicitarResult></FECAEASolicitarResponse></soap:Body></soap:Envelope>`);
      }
      if (body.includes('FECAEARegInformativo')) {
        return makeSoapResponse('<soap:Envelope><soap:Body><FECAEARegInformativoResponse><FECAEARegInformativoResult><FeCabResp><Resultado>A</Resultado></FeCabResp><FeDetResp><FECAEADetResponse><Resultado>A</Resultado></FECAEADetResponse></FeDetResp></FECAEARegInformativoResult></FECAEARegInformativoResponse></soap:Body></soap:Envelope>');
      }
      throw new Error(`Fetch inesperado: ${url}`);
    });

    try {
      const resExp = await afipSvc.emitirFacturaAfip(vExp);
      assert.equal(resExp.cae, '74451234567892');
      assert.equal(resExp.cbte_nro, 8);
      assert.equal(ventaRepo.findById(vExp).cae, '74451234567892');

      const per = await afipSvc.solicitarCaea({});
      assert.equal(per.caea, '80001234567890');
      const resCaea = await afipSvc.emitirVentaConCaea(vCaea);
      assert.equal(resCaea.autorizacion_tipo, 'CAEA');
      assert.equal(ventaRepo.findById(vCaea).autorizacion_tipo, 'CAEA');

      const inf = await afipSvc.informarCaeaPeriodo(per.id);
      assert.equal(inf.informados, 1);
      assert.equal(inf.errores.length, 0);
      assert.equal(ventaRepo.findById(vCaea).caea_informado, true);
    } finally {
      afipSvc.setSoapFetchForTests(null);
    }
  });
});
