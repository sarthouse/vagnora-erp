import { ENV } from '../config/env.js';
import { MODELS } from '../db/models.js';
import { conContextoConsulta } from '../db/queryStats.js';

const BOOLEAN_FIELDS = new Set();
for (const m of Object.values(MODELS)) {
  for (const [k, def] of Object.entries(m.fields || {})) {
    if (def?.boolean) BOOLEAN_FIELDS.add(k);
  }
}

export function serializeApiBooleans(val) {
  if (Array.isArray(val)) return val.map(serializeApiBooleans);
  if (!val || typeof val !== 'object' || val instanceof Date || Buffer.isBuffer(val)) return val;
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (BOOLEAN_FIELDS.has(k) && (v === 0 || v === 1 || v === '0' || v === '1' || typeof v === 'boolean')) {
      out[k] = v === true || Number(v) === 1;
    } else if (v && typeof v === 'object') {
      out[k] = serializeApiBooleans(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function parseBoolParam(val) {
  if (val === undefined || val === null || val === '') return undefined;
  const s = String(val).trim().toLowerCase();
  if (s === '1' || s === 'true') return true;
  if (s === '0' || s === 'false') return false;
  return val;
}

export function json(res, status, data) {
  const payload = typeof res._jsonTransform === 'function' ? res._jsonTransform(data) : data;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

export function parseBody(req, maxBytes = 2e6) {
  return new Promise((resolve, reject) => {
    let body = '';
    let excede = false;
    req.on('data', chunk => {
      if (excede) return;
      body += chunk;
      if (body.length > maxBytes) excede = true;
    });
    req.on('end', () => {
      if (excede) {
        const err = new Error('La solicitud supera el tamaño máximo permitido.');
        err.status = 413;
        return reject(err);
      }
      const done = (valor) => { req._parsedBody = valor; resolve(valor); };
      if (!body) return done({});
      const contentType = String(req.headers?.['content-type'] || '');
      if (contentType.includes('application/x-www-form-urlencoded')) {
        // Formularios de impresión en pestaña nueva: el payload va como
        // JSON en el campo «payload» y reemplaza al cuerpo completo.
        try {
          const campos = Object.fromEntries(new URLSearchParams(body));
          if (campos.payload !== undefined) return done(JSON.parse(campos.payload || '{}'));
          return done(campos);
        } catch {
          return reject(new Error('JSON inválido'));
        }
      }
      try {
        done(JSON.parse(body));
      } catch {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

export function parseBinaryBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let excede = false;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        excede = true;
        chunks.length = 0;
        return;
      }
      if (!excede) chunks.push(chunk);
    });
    req.on('end', () => {
      if (excede) {
        const err = new Error('El archivo supera el tamaño máximo permitido.');
        err.status = 413;
        return reject(err);
      }
      return resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

export function esRequestHttps(req) {
  if (req?.socket?.encrypted) return true;
  if (!ENV.TRUST_PROXY) return false;
  const proto = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

export function debeUsarCookieSecure(req) {
  return Boolean(ENV.COOKIE_SECURE || esRequestHttps(req));
}

export function cookieFlags(maxAge, req = null) {
  return `HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${debeUsarCookieSecure(req) ? '; Secure' : ''}`;
}

export function setSessionCookie(res, token, req = null) {
  res.setHeader('Set-Cookie', `calc_sid=${encodeURIComponent(token)}; ${cookieFlags(2592000, req)}`);
}

export async function handlePdfPrint(req, res, generatorFn, getFilename, getEmpresaFn = null) {
  try {
    // El router ya parseó el cuerpo: reutilizarlo en vez de releer el stream agotado.
    const body = req._parsedBody ?? await parseBody(req);
    const emp = body.empresa || (getEmpresaFn ? getEmpresaFn() : null) || {};
    const pdfBuf = generatorFn(body, emp);
    const safeName = String(getFilename(body) || 'documento').replace(/[^a-zA-Z0-9_.-]+/g, '_');
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${safeName}"`,
      'Content-Length': pdfBuf.length,
      'Cache-Control': 'no-store',
    });
    res.end(pdfBuf);
  } catch (e) {
    json(res, 400, { error: e.message });
  }
}

export function sendPdf(res, pdfBuf, filename = 'documento.pdf') {
  const safeName = String(filename || 'documento.pdf').replace(/[^a-zA-Z0-9_.-]+/g, '_');
  res.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `inline; filename="${safeName}"`,
    'Content-Length': pdfBuf.length,
  });
  res.end(pdfBuf);
}

export function sendXlsx(res, buffer, filename = 'datos.xlsx') {
  const safeName = String(filename || 'datos.xlsx').replace(/[^a-zA-Z0-9_.-]+/g, '_');
  res.writeHead(200, {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${safeName}"`,
  });
  res.end(buffer);
}

export function sendTxtAttachment(res, txt, filename = 'datos.txt') {
  const buf = Buffer.from(String(txt ?? ''), 'utf8');
  const safeName = String(filename || 'datos.txt').replace(/[^a-zA-Z0-9_.-]+/g, '_');
  res.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Disposition': `attachment; filename="${safeName}"`,
    'Content-Length': buf.length,
  });
  res.end(buf);
}

export function sendCsv(res, csvText, filename = 'datos.csv') {
  const safeName = String(filename || 'datos.csv').replace(/[^a-zA-Z0-9_.-]+/g, '_');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${safeName}"`,
  });
  res.end(csvText);
}

export function orNotFound(val, message = 'Recurso no encontrado') {
  if (val === null || val === undefined || val === false) {
    const err = new Error(message);
    err.status = 404;
    throw err;
  }
  return val;
}

export function parsePaginationParams(query) {
  if (!query || (!query.has('page') && !query.has('pageSize'))) return null;
  return {
    page: Math.max(1, Number(query.get('page')) || 1),
    pageSize: Math.min(500, Math.max(1, Number(query.get('pageSize')) || 50)),
    search: (query.get('search') || '').trim(),
    sortBy: (query.get('sortBy') || '').trim(),
    sortDir: (query.get('sortDir') || 'DESC').toUpperCase() === 'ASC' ? 'ASC' : 'DESC',
  };
}

export function parseCustomFieldFilters(query) {
  if (!query) return null;
  const out = [];
  for (const [k, v] of query.entries()) {
    if (k.startsWith('cf_') && v !== '') {
      const key = k.slice(3).trim();
      if (/^[a-z][a-z0-9_]*$/.test(key)) out.push({ key, value: v });
    }
  }
  return out.length ? out : null;
}

export function applyListOptions(rows, { pagination = null, customFields = null, searchFields = [] } = {}) {
  let out = rows;
  if (Array.isArray(customFields) && customFields.length) {
    out = out.filter(r => customFields.every(f => {
      const val = r?.custom_fields?.[f.key];
      return val !== undefined && val !== null && String(val).toLowerCase() === String(f.value).toLowerCase();
    }));
  }
  if (!pagination) return out;
  if (pagination.search && searchFields.length) {
    const q = pagination.search.toLowerCase();
    out = out.filter(r => searchFields.some(f => String(r?.[f] ?? '').toLowerCase().includes(q)));
  }
  if (pagination.sortBy) {
    const k = pagination.sortBy;
    const dir = pagination.sortDir === 'ASC' ? 1 : -1;
    out = [...out].sort((a, b) => {
      const va = a?.[k];
      const vb = b?.[k];
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
      return String(va ?? '').localeCompare(String(vb ?? ''), 'es', { numeric: true }) * dir;
    });
  }
  const total = out.length;
  const start = (pagination.page - 1) * pagination.pageSize;
  return {
    items: out.slice(start, start + pagination.pageSize),
    total,
    page: pagination.page,
    pageSize: pagination.pageSize,
  };
}

function compilePattern(pattern) {
  if (pattern instanceof RegExp) return { regex: pattern, keys: [] };
  const keys = [];
  const escaped = String(pattern).replace(/\/:([a-zA-Z0-9_]+)/g, (_, k) => {
    keys.push(k);
    return '/([^/]+)';
  });
  return { regex: new RegExp(`^${escaped}$`), keys };
}

/**
 * Micro-router declarativo sin dependencias: centraliza params, query, parseBody, 404 y try/catch.
 */
/** Registro global de rutas declaradas (para generar la documentación OpenAPI). */
export const ROUTE_DEFS = [];

export function createRouter() {
  const routes = [];

  const add = (methods, pattern, fn, opts = {}) => {
    if (typeof pattern === 'string') {
      for (const m of (Array.isArray(methods) ? methods : [methods])) {
        ROUTE_DEFS.push({ method: m, pattern });
      }
    }
    const methodSet = new Set(Array.isArray(methods) ? methods : [methods]);
    const { regex, keys } = compilePattern(pattern);
    const patronTexto = typeof pattern === 'string' ? pattern : 'regex';
    routes.push({ methods: methodSet, regex, keys, fn, patronTexto, status: opts.status || 200, maxBytes: opts.maxBytes || 2e6 });
    return router;
  };

  const router = {
    get: (p, fn, opts) => add('GET', p, fn, opts),
    post: (p, fn, opts) => add('POST', p, fn, { status: 201, ...opts }),
    put: (p, fn, opts) => add(['PUT', 'PATCH'], p, fn, opts),
    del: (p, fn, opts) => add('DELETE', p, fn, opts),
    handler() {
      return async (req, res, pathname, user = null) => {
        for (const r of routes) {
          if (!r.methods.has(req.method)) continue;
          const m = pathname.match(r.regex);
          if (!m) continue;
          try {
            const params = {};
            r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
            const query = new URL(req.url, 'http://localhost').searchParams;
            const hasBody = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH';
            const body = hasBody ? await parseBody(req, r.maxBytes) : {};
            const result = await conContextoConsulta(`${req.method} ${r.patronTexto}`, () => r.fn({ req, res, pathname, user, params, query, body }));
            if (result !== undefined && !res.writableEnded) {
              json(res, r.status, result);
            }
          } catch (e) {
            if (!res.writableEnded) json(res, e.status || 400, { error: e.message });
          }
          return true;
        }
        return false;
      };
    },
  };
  return router;
}

/** Registra las 5 rutas CRUD estándar sobre un `createRouter()`. */
export function mountCrud(router, basePath, { list, get, create, update, remove, notFoundMsg = 'No encontrado' }) {
  if (list) router.get(basePath, ({ query, user }) => list(query, user));
  if (create) router.post(basePath, ({ body, user }) => ({ id: create(body, user) }));
  if (get) router.get(`${basePath}/:id`, ({ params }) => orNotFound(get(Number(params.id)), notFoundMsg));
  if (update) {
    router.put(`${basePath}/:id`, ({ params, body, user }) => {
      orNotFound(update(Number(params.id), body, user), notFoundMsg);
      return { ok: true };
    });
  }
  if (remove) {
    router.del(`${basePath}/:id`, ({ params }) => {
      orNotFound(remove(Number(params.id)), notFoundMsg);
      return { ok: true };
    });
  }
}
