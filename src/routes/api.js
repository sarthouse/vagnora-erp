import { hasActiveDatabase } from '../db.js';
import { ENV } from '../config/env.js';
import { runWithEmpresa } from '../core/empresaContext.js';
import { authSvc, authenticateApiKeyRequest, handleDbRoutes, handlePublicAuthRoutes, handlePublicPortalRoutes, handlePublicMailEntrantesRoutes, handlePublicSlackCommandRoutes, handlePublicCatalogoRoutes } from '../modules/base/index.js';
import { handlePublicFirmaRoutes, handlePublicCalendarFeedRoutes } from '../modules/proyectos/index.js';
import { handlePublicMetaWhatsAppWebhookRoutes, handlePublicCrmLeadsRoutes } from '../modules/crm/index.js';
import { handlePublicKioscoRoutes } from '../modules/rrhh/index.js';
import { handlePublicMpNotificacionesRoutes } from '../modules/mercadopago/index.js';
import { handlePublicMeliNotificacionesRoutes } from '../modules/mercadolibre/index.js';
import { handlePublicWooNotificacionesRoutes } from '../modules/woocommerce/index.js';
import { json, parseBody, serializeApiBooleans } from './http.js';
import { registerCoreManifests } from '../modules/manifests.js';
import { getEnabledModuleIdsForCurrentDb, toggleModuleForCurrentDb } from '../modules/moduleConfigService.js';
import { listFeatureStates, setFeatureEnabled } from '../modules/base/services/featureFlagsService.js';
import { dispatchModuleRoutes } from '../modules/routeRegistry.js';

const moduleRegistry = registerCoreManifests();

export { json };

/**
 * Evalúa las reglas ACL declaradas por cada módulo (longest-prefix match: exact > prefijo más largo).
 */
function checkAclPolicy(pathname, isWrite, user) {
  const rules = moduleRegistry.getAclRules();
  const exactRule = rules.find((r) => r.exact && r.exact.includes(pathname));
  let matchedRule = exactRule || null;
  if (!matchedRule) {
    let bestLen = -1;
    for (const rule of rules) {
      for (const prefix of rule.prefixes || []) {
        if (pathname.startsWith(prefix) && prefix.length > bestLen) {
          bestLen = prefix.length;
          matchedRule = rule;
        }
      }
    }
  }
  if (!matchedRule) return null;
  const esExportLectura = /(^|\/)export-[a-z0-9-]+$/.test(pathname);
  const reqPerm = (isWrite && !esExportLectura) ? matchedRule.write : matchedRule.read;
  if (!reqPerm) return null;
  const perms = Array.isArray(reqPerm) ? reqPerm : [reqPerm];
  if (perms.some((p) => authSvc.hasPermission(user, p))) return null;
  return matchedRule.denyCode || perms[0];
}

async function handleModuleConfigRoutes(req, res, pathname, user) {
  if (pathname === '/api/modules' && req.method === 'GET') {
    const estados = new Map(listFeatureStates({ registry: moduleRegistry }).map((f) => [`${f.module_id}.${f.key}`, f.enabled]));
    const modules = moduleRegistry.listManifests(getEnabledModuleIdsForCurrentDb(moduleRegistry))
      .map((m) => ({
        ...m,
        features: (m.features || []).map((f) => ({ ...f, enabled: estados.get(`${m.id}.${f.key}`) ?? f.default !== false })),
      }));
    json(res, 200, { modules });
    return true;
  }
  const featureMatch = pathname.match(/^\/api\/modules\/([a-z0-9-]+)\/features\/([a-z0-9_]+)$/);
  if (featureMatch && req.method === 'PUT') {
    if (!authSvc.hasPermission(user, 'sistema.config')) {
      json(res, 403, { error: 'Permiso denegado (sistema.config)' });
      return true;
    }
    try {
      const b = await parseBody(req);
      json(res, 200, { ok: true, feature: setFeatureEnabled(featureMatch[1], featureMatch[2], Boolean(b.enabled), user) });
    } catch (e) {
      json(res, 400, { error: e.message });
    }
    return true;
  }
  const modToggleMatch = pathname.match(/^\/api\/modules\/([a-z0-9-]+)\/toggle$/);
  if (modToggleMatch && req.method === 'PUT') {
    if (!authSvc.hasPermission(user, 'sistema.config')) {
      json(res, 403, { error: 'Permiso denegado (sistema.config)' });
      return true;
    }
    try {
      const b = await parseBody(req);
      json(res, 200, toggleModuleForCurrentDb(modToggleMatch[1], Boolean(b.enabled), { cascade: Boolean(b.cascade) }, user, moduleRegistry));
    } catch (e) {
      json(res, 400, { error: e.message });
    }
    return true;
  }
  return false;
}

const API_KEY_BLOCKED_PREFIXES = [
  '/api/usuarios', '/api/grupos', '/api/permisos', '/api/databases',
  '/api/api-keys', '/api/webhooks', '/api/modules',
  '/api/afip/generar-keys', '/api/afip/subir-crt', '/api/afip/entorno',
];

export async function handleApi(req, res, pathname) {
  if (await handleDbRoutes(req, res, pathname)) return;

  if (!hasActiveDatabase()) {
    if (pathname === '/api/auth/status' && req.method === 'GET') {
      return json(res, 200, { needs_db: true, needs_setup: false, demo_mode: ENV.DEMO_MODE });
    }
    if (pathname === '/api/auth/me' && req.method === 'GET') {
      return json(res, 401, { error: 'No hay base de datos activa', needs_db: true });
    }
    return json(res, 400, { error: 'No hay base de datos activa. Creá o seleccioná una instancia primero.' });
  }

  if (await handlePublicAuthRoutes(req, res, pathname)) return;
  if (await handlePublicFirmaRoutes(req, res, pathname)) return;
  if (await handlePublicPortalRoutes(req, res, pathname)) return;
  if (await handlePublicMetaWhatsAppWebhookRoutes(req, res, pathname)) return;
  if (await handlePublicCrmLeadsRoutes(req, res, pathname)) return;
  if (await handlePublicMpNotificacionesRoutes(req, res, pathname)) return;
  if (await handlePublicMeliNotificacionesRoutes(req, res, pathname)) return;
  if (await handlePublicWooNotificacionesRoutes(req, res, pathname)) return;
  if (await handlePublicSlackCommandRoutes(req, res, pathname)) return;
  if (await handlePublicCatalogoRoutes(req, res, pathname)) return;
  if (await handlePublicKioscoRoutes(req, res, pathname)) return;
  if (await handlePublicCalendarFeedRoutes(req, res, pathname)) return;
  if (await handlePublicMailEntrantesRoutes(req, res, pathname)) return;

  let user = authSvc.getSessionUser(req);
  if (!user) {
    const apiAuth = authenticateApiKeyRequest(req);
    if (apiAuth) {
      if (!apiAuth.ok) {
        for (const [k, v] of Object.entries(apiAuth.headers || {})) res.setHeader(k, v);
        return json(res, apiAuth.status, { error: apiAuth.error });
      }
      user = apiAuth.user;
    }
  }
  if (!user) {
    return json(res, 401, { error: 'Sesión expirada o no autenticado' });
  }

  const isV1 = pathname.startsWith('/api/v1/');
  if (isV1) res._jsonTransform = serializeApiBooleans;
  const apiPath = isV1 ? `/api/${pathname.slice(8)}` : pathname;
  if (user.es_api_key && API_KEY_BLOCKED_PREFIXES.some(p => apiPath.startsWith(p))) {
    return json(res, 403, { error: 'Endpoint administrativo no accesible mediante API Key' });
  }

  // 2FA obligatorio para administradores sin activar: la sesión alcanza
  // solo para activar el authenticator (y salir); el resto queda bloqueado.
  if (user.totp_requerido && !user.es_api_key) {
    const permitidosTotp = ['/api/auth/me', '/api/auth/logout', '/api/modules'];
    if (!permitidosTotp.includes(apiPath) && !apiPath.startsWith('/api/auth/totp/')) {
      return json(res, 403, { error: 'Activá la verificación en dos pasos para continuar.', totp_requerido: true });
    }
  }

  return runWithEmpresa(user.empresa_id || 1, async () => {
    const deniedPerm = checkAclPolicy(apiPath, req.method !== 'GET', user);
    if (deniedPerm) {
      return json(res, 403, { error: `Permiso denegado (${deniedPerm})` });
    }

    if (await handleModuleConfigRoutes(req, res, apiPath, user)) return;

    const enabledSet = getEnabledModuleIdsForCurrentDb(moduleRegistry);
    for (const mod of moduleRegistry.manifests.values()) {
      if (mod.kind === 'app' && !enabledSet.has(mod.id) && mod.routePrefixes.some(p => apiPath.startsWith(p))) {
        return json(res, 404, { error: `Módulo "${mod.name}" deshabilitado` });
      }
    }

    if (await dispatchModuleRoutes(req, res, apiPath, user)) return;

    return json(res, 404, { error: 'Endpoint no encontrado' });
  });
}
