import { ENV } from '../../../config/env.js';
import { createLogger } from '../../../core/logger.js';

const log = createLogger('HOSTINGER-CACHE');

/**
 * Purga de la caché del hosting (Hostinger) al arrancar el servidor.
 *
 * Cada deploy reinicia el proceso Node con la versión nueva ya en disco,
 * así que purgar en el arranque corre siempre después del deploy y antes
 * de que el CDN pueda volver a cachear archivos viejos: no hace falta un
 * cron job ni un paso externo. Sin las variables HOSTINGER_* cargadas la
 * purga se omite (desarrollo local y otros hosts quedan intactos).
 *
 * API oficial: DELETE /api/hosting/v1/accounts/{username}/websites/{domain}/cache/clear
 * Limpia el caché del servidor y, si la CDN está activa, también el CDN.
 */
export class HostingerCacheService {
  constructor(deps = {}) {
    this.fetchFn = deps.fetchFn || null;
  }

  _fetcher() {
    return this.fetchFn || ((...args) => globalThis.fetch(...args));
  }

  async purgarCacheAlArrancar(opts = {}) {
    const token = String(opts.token ?? ENV.HOSTINGER_API_TOKEN ?? '').trim();
    const username = String(opts.username ?? ENV.HOSTINGER_USERNAME ?? '').trim();
    const domain = String(opts.domain ?? ENV.HOSTINGER_DOMAIN ?? '').trim();
    if (!token || !username || !domain) {
      return { omitido: true, motivo: 'sin configurar' };
    }
    const url = `https://developers.hostinger.com/api/hosting/v1/accounts/${encodeURIComponent(username)}/websites/${encodeURIComponent(domain)}/cache/clear`;
    try {
      const res = await this._fetcher()(url, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000),
      });
      if (res?.ok) {
        log.info(`Caché de Hostinger purgada para ${domain} al arrancar.`);
        return { ok: true };
      }
      log.warn(`Hostinger no aceptó la purga de caché para ${domain} (HTTP ${res?.status || 'sin respuesta'}). Los archivos pueden servirse viejos hasta que venzan según el TTL de la CDN.`);
      return { ok: false, status: res?.status || null };
    } catch {
      log.warn(`No se pudo contactar la API de Hostinger para purgar la caché de ${domain}. El servidor sigue funcionando; la caché vence por TTL.`);
      return { ok: false };
    }
  }
}

export const defaultHostingerCacheService = new HostingerCacheService();

/** Disparo fire-and-forget desde el arranque del servidor: nunca lo traba. */
export function iniciarPurgaCacheHostinger() {
  defaultHostingerCacheService.purgarCacheAlArrancar().catch(() => null);
}
