import crypto from 'node:crypto';

/**
 * Firma AWS SigV4 sin dependencias (node:crypto) para almacenes compatibles
 * con S3: AWS S3, Cloudflare R2, Backblaze B2, MinIO y Garage.
 * Testeable de forma determinista pasando `ahora` fijo.
 */

function sha256Hex(datos) {
  return crypto.createHash('sha256').update(datos ?? '').digest('hex');
}

function hmacHex(clave, datos) {
  return crypto.createHmac('sha256', clave).update(datos, 'utf8').digest('hex');
}

function hmacRaw(clave, datos) {
  return crypto.createHmac('sha256', clave).update(datos, 'utf8').digest();
}

/**
 * Arma la URL del objeto según el estilo:
 * - path:    {endpoint}/{bucket}/{key}   (MinIO, Garage)
 * - virtual: {bucket}.{host}/{key}       (S3, R2, B2)
 */
export function construirUrlS3({ endpoint = '', bucket = '', key = '', urlStyle = 'virtual' } = {}) {
  const base = String(endpoint || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('Falta el endpoint del almacenamiento S3.');
  const claveCodificada = String(key || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
  if (urlStyle === 'path') {
    return `${base}/${bucket}${claveCodificada ? `/${claveCodificada}` : ''}`;
  }
  const u = new URL(base);
  const hostVirtual = `${bucket}.${u.hostname}${u.port ? `:${u.port}` : ''}`;
  return `${u.protocol}//${hostVirtual}${claveCodificada ? `/${claveCodificada}` : ''}`;
}

function formatoAmzDate(fecha) {
  return fecha.toISOString().replace(/[:-]/g, '').replace(/\.\d{3}/, '');
}

/**
 * Firma una request S3 con SigV4. Devuelve los headers firmados (claves en
 * minúscula) listos para pasar a `fetch`, incluyendo `authorization`.
 */
export function signSigV4({
  method = 'GET', url = '', headers = {}, body = null,
  region = 'us-east-1', service = 's3', accessKeyId = '', secretAccessKey = '', ahora = null,
} = {}) {
  if (!accessKeyId || !secretAccessKey) throw new Error('Faltan las credenciales S3 (access key / secret key).');
  const u = new URL(url);
  const fecha = ahora instanceof Date ? ahora : new Date(ahora || Date.now());
  const amzDate = formatoAmzDate(fecha);
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body ?? '');

  const headersFirmables = {};
  for (const [k, v] of Object.entries(headers || {})) {
    headersFirmables[String(k).toLowerCase()] = String(v).trim().replace(/\s+/g, ' ');
  }
  headersFirmables.host = u.host;
  headersFirmables['x-amz-content-sha256'] = payloadHash;
  headersFirmables['x-amz-date'] = amzDate;

  const signedHeaders = Object.keys(headersFirmables).sort();
  const canonicalHeaders = signedHeaders.map((k) => `${k}:${headersFirmables[k]}\n`).join('');
  const queryParams = [...u.searchParams.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const canonicalUri = u.pathname || '/';
  const canonicalRequest = [String(method).toUpperCase(), canonicalUri, queryParams, canonicalHeaders, signedHeaders.join(';'), payloadHash].join('\n');

  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const kDate = hmacRaw(`AWS${secretAccessKey}`, dateStamp);
  const kRegion = hmacRaw(kDate, region);
  const kService = hmacRaw(kRegion, service);
  const kSigning = hmacRaw(kService, 'aws4_request');
  const signature = hmacHex(kSigning, stringToSign);

  return {
    ...headersFirmables,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders.join(';')}, Signature=${signature}`,
  };
}
