import { ENTORNOS_AFIP } from '../../../core/stateMachine.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';

/**
 * Logística externa (§19): configuración por proveedor con credenciales
 * cifradas y adaptadores REST con fetch nativo (sin dependencias).
 * Correo Argentino y Andreani tienen adaptador real; OCA/OCASA quedan como
 * stub explícito hasta que exista contrato comercial activo.
 */

export const LOGISTICA_PROVEEDORES = ['correo_argentino', 'andreani', 'oca', 'ocasa'];

const BASES_DEFAULT = {
  correo_argentino: 'https://api.correoargentino.com.ar',
  andreani: 'https://api.andreani.com/v2',
  oca: '',
  ocasa: '',
};

const MENSAJE_SIN_CONTRATO = 'Requiere contrato comercial activo: este proveedor todavía no está habilitado en el sistema.';

export function normalizarProveedorLogistica(valor) {
  const v = String(valor || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  if (['correo argentino', 'correo', 'micorreo', 'paq.ar', 'paqar', 'paq'].some((c) => v.includes(c))) return 'correo_argentino';
  if (v.includes('andreani')) return 'andreani';
  if (v.includes('ocasa')) return 'ocasa';
  if (v === 'oca' || v.includes('oca')) return 'oca';
  if (LOGISTICA_PROVEEDORES.includes(v)) return v;
  return null;
}

function mascarar(valorEnc) {
  return valorEnc ? '••••••••' : '';
}

export class LogisticaProviderService {
  constructor(deps = {}) {
    this.configRepo = deps.configRepo || new BaseRepository({ model: MODELS.logistica_config });
    this.operacionRepo = deps.operacionRepo || new BaseRepository({ model: MODELS.operaciones_stock });
    this.metodoEnvioRepo = deps.metodoEnvioRepo || new BaseRepository({ model: MODELS.metodos_envio });
    this.fetchFn = deps.fetchFn || null;
  }

  /**
   * Tracking de una operación de stock: resuelve el proveedor desde el
   * método de envío y consulta su API si hay configuración activa.
   * Sin configuración devuelve el estado legible sin romper el remito.
   */
  async consultarTrackingOperacion(operacionId, opts = {}) {
    const op = this.operacionRepo.findById(Number(operacionId));
    if (!op) return null;
    const codigo = String(op.codigo_seguimiento || '').trim();
    const proveedorKey = this._proveedorDeOperacion(op);
    if (!codigo) {
      return { operacion_id: op.id, codigo: null, proveedor: proveedorKey, estado: 'Sin código de seguimiento', detalle: 'La operación no tiene código de seguimiento cargado.' };
    }
    if (!proveedorKey) {
      return { operacion_id: op.id, codigo, proveedor: null, estado: 'Proveedor no reconocido', detalle: 'El método de envío no coincide con un proveedor logístico conocido.' };
    }
    const config = this.getConfigParaProveedor(proveedorKey);
    if (!config) {
      return { operacion_id: op.id, codigo, proveedor: proveedorKey, estado: 'Sin configurar', detalle: 'No hay credenciales activas para este proveedor en Configuración → Logística. El link de seguimiento de la Fase 0 sigue disponible.' };
    }
    const resultado = await this.consultarTracking(config, codigo, opts);
    return { operacion_id: op.id, ...resultado };
  }

  _proveedorDeOperacion(op) {
    const metodo = op?.metodo_envio_id ? this.metodoEnvioRepo.findById(Number(op.metodo_envio_id)) : null;
    return normalizarProveedorLogistica(metodo?.nombre || op?.envio || '');
  }

  /**
   * Crea el envío (etiqueta) de una operación de stock con el proveedor de
   * su método de envío. Sin credenciales activas devuelve un error legible
   * sin tocar la operación. Si el proveedor devuelve un código de
   * seguimiento nuevo, queda guardado en la operación.
   */
  async crearEnvioOperacion(operacionId, datos = {}, opts = {}) {
    const op = this.operacionRepo.findById(Number(operacionId));
    if (!op) return null;
    const proveedorKey = this._proveedorDeOperacion(op);
    if (!proveedorKey) throw new Error('El método de envío no coincide con un proveedor logístico conocido. Cargá el transportista en la operación.');
    const config = this.getConfigParaProveedor(proveedorKey);
    if (!config) throw new Error('No hay credenciales activas para este proveedor en Configuración → Logística.');
    const payload = {
      referencia: op.numero || String(op.id),
      bultos: Number(op.bultos || 0) || 1,
      ...(op.codigo_seguimiento ? { codigo_seguimiento: op.codigo_seguimiento } : {}),
      ...datos,
    };
    const data = await this.crearEnvio(config, payload, opts);
    const codigoNuevo = String(
      data?.codigo_seguimiento || data?.codigo || data?.tracking || data?.nro_envio || data?.numero_envio || ''
    ).trim();
    if (codigoNuevo && codigoNuevo !== String(op.codigo_seguimiento || '').trim()) {
      this.operacionRepo.update(op.id, { codigo_seguimiento: codigoNuevo });
    }
    return {
      operacion_id: op.id,
      proveedor: proveedorKey,
      codigo_seguimiento: codigoNuevo || String(op.codigo_seguimiento || ''),
      etiqueta_url: data?.etiqueta_url || data?.url_etiqueta || data?.etiqueta || null,
      raw: data,
    };
  }

  _fetcher(extra = {}) {
    if (extra.fetchFn) return extra.fetchFn;
    if (this.fetchFn) return this.fetchFn;
    return (...args) => globalThis.fetch(...args);
  }

  _baseUrl(config) {
    const override = String(config?.api_url || '').trim().replace(/\/+$/, '');
    if (override) return override;
    return BASES_DEFAULT[config?.proveedor] || '';
  }

  _headers(config, json = true) {
    const headers = {};
    if (json) headers['Content-Type'] = 'application/json';
    if (config?.api_key) headers.Authorization = `Bearer ${config.api_key}`;
    else if (config?.usuario && config?.password) {
      headers.Authorization = `Basic ${Buffer.from(`${config.usuario}:${config.password}`).toString('base64')}`;
    }
    return headers;
  }

  async _request(config, path, { method = 'GET', body = null, fetchFn = null } = {}) {
    const base = this._baseUrl(config);
    if (!base) throw new Error(MENSAJE_SIN_CONTRATO);
    const url = `${base}${path.startsWith('/') ? path : `/${path}`}`;
    let res;
    try {
      res = await this._fetcher({ fetchFn })(url, {
        method,
        headers: this._headers(config, body !== null),
        body: body !== null ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new Error('No se pudo contactar el servicio del proveedor logístico. Revisá la conexión e intentá de nuevo.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detalle = data?.message || data?.error || `HTTP ${res.status}`;
      throw new Error(`El proveedor logístico respondió un error: ${detalle}`);
    }
    return data;
  }

  _assertContrato(proveedor) {
    if (proveedor === 'oca' || proveedor === 'ocasa') throw new Error(MENSAJE_SIN_CONTRATO);
  }

  /** Cotiza un envío según el proveedor configurado. */
  async cotizarEnvio(config, datos = {}, opts = {}) {
    this._assertContrato(config?.proveedor);
    if (config.proveedor === 'correo_argentino') {
      return this._request(config, '/v1/envios/cotizar', { method: 'POST', body: datos, ...opts });
    }
    if (config.proveedor === 'andreani') {
      return this._request(config, '/tarifas/cotizar', { method: 'POST', body: datos, ...opts });
    }
    throw new Error(MENSAJE_SIN_CONTRATO);
  }

  /** Crea el envío (etiqueta) según el proveedor configurado. */
  async crearEnvio(config, datos = {}, opts = {}) {
    this._assertContrato(config?.proveedor);
    if (config.proveedor === 'correo_argentino') {
      return this._request(config, '/v1/envios', { method: 'POST', body: datos, ...opts });
    }
    if (config.proveedor === 'andreani') {
      return this._request(config, '/ordenes', { method: 'POST', body: datos, ...opts });
    }
    throw new Error(MENSAJE_SIN_CONTRATO);
  }

  /** Consulta el estado de tracking de un código de seguimiento. */
  async consultarTracking(config, codigoSeguimiento, opts = {}) {
    const codigo = String(codigoSeguimiento || '').trim();
    if (!codigo) throw new Error('No hay código de seguimiento para consultar.');
    this._assertContrato(config?.proveedor);
    if (config.proveedor === 'correo_argentino') {
      const data = await this._request(config, `/v1/envios/${encodeURIComponent(codigo)}/tracking`, opts);
      return {
        proveedor: 'correo_argentino',
        codigo,
        estado: data?.estado || data?.status || data?.situacion || 'Sin actualizar',
        detalle: data?.detalle || data?.descripcion || '',
        raw: data,
      };
    }
    if (config.proveedor === 'andreani') {
      const data = await this._request(config, `/envios/${encodeURIComponent(codigo)}`, opts);
      return {
        proveedor: 'andreani',
        codigo,
        estado: data?.estado?.descripcion || data?.estado || data?.situacion || 'Sin actualizar',
        detalle: data?.destino || data?.descripcion || '',
        raw: data,
      };
    }
    throw new Error(MENSAJE_SIN_CONTRATO);
  }

  // ── Configuración (credenciales cifradas, lectura enmascarada) ─────────────

  getConfig(proveedor) {
    const key = normalizarProveedorLogistica(proveedor);
    if (!key) return null;
    const row = this.configRepo.query().where('proveedor', key).get();
    if (!row) {
      return { proveedor: key, activo: 0, entorno: ENTORNOS_AFIP.HOMOLOGACION, api_url: '', contrato: '', cliente_id: '', usuario: '', password: '', api_key: '' };
    }
    return {
      proveedor: row.proveedor,
      activo: Number(row.activo) === 1 ? 1 : 0,
      entorno: row.entorno || 'homologacion',
      api_url: row.api_url || '',
      contrato: row.contrato || '',
      cliente_id: row.cliente_id || '',
      usuario: mascarar(row.usuario_enc),
      password: mascarar(row.password_enc),
      api_key: mascarar(row.api_key_enc),
    };
  }

  saveConfig(proveedor, b = {}, user = null) {
    const key = normalizarProveedorLogistica(proveedor);
    if (!key) throw new Error(`Proveedor logístico no reconocido: ${proveedor || '(vacío)'}.`);
    const ahora = new Date().toISOString();
    const existente = this.configRepo.query().where('proveedor', key).get();
    const patch = {
      entorno: ['homologacion', 'produccion'].includes(b.entorno) ? b.entorno : (existente?.entorno || 'homologacion'),
      api_url: b.api_url !== undefined ? String(b.api_url || '').trim() : (existente?.api_url || ''),
      contrato: b.contrato !== undefined ? String(b.contrato || '').trim() : (existente?.contrato || ''),
      cliente_id: b.cliente_id !== undefined ? String(b.cliente_id || '').trim() : (existente?.cliente_id || ''),
      activo: b.activo !== undefined ? (b.activo ? 1 : 0) : (existente ? Number(existente.activo) || 0 : 0),
      actualizado_en: ahora,
    };
    // Credenciales: solo se reemplazan si viene un valor nuevo (no la máscara).
    for (const [campoForm, campoCol] of [['usuario', 'usuario_enc'], ['password', 'password_enc'], ['api_key', 'api_key_enc']]) {
      const valor = b[campoForm];
      if (valor === undefined || valor === null || String(valor).trim() === '' || String(valor).includes('•')) continue;
      patch[campoCol] = encryptSecret(String(valor));
    }
    if (existente) {
      this.configRepo.update(existente.id, patch, user);
    } else {
      this.configRepo.create({ proveedor: key, ...patch, creado_en: ahora }, user);
    }
    return this.getConfig(key);
  }

  /** Todas las configuraciones guardadas (lectura enmascarada, para la lista de la pantalla). */
  listConfigs() {
    return this.configRepo.query().orderBy('proveedor', 'ASC').all().map((row) => ({
      proveedor: row.proveedor,
      activo: Number(row.activo) === 1 ? 1 : 0,
      entorno: row.entorno || 'homologacion',
      api_url: row.api_url || '',
      contrato: row.contrato || '',
      cliente_id: row.cliente_id || '',
      tiene_usuario: Boolean(row.usuario_enc),
      tiene_password: Boolean(row.password_enc),
      tiene_api_key: Boolean(row.api_key_enc),
    }));
  }

  deleteConfig(proveedor) {
    const key = normalizarProveedorLogistica(proveedor);
    if (!key) return null;
    const row = this.configRepo.query().where('proveedor', key).get();
    if (!row) return null;
    this.configRepo.delete(row.id);
    return { ok: true };
  }

  /** Config activa y descrifrada para llamar al proveedor (uso interno). */
  getConfigParaProveedor(proveedor) {
    const key = normalizarProveedorLogistica(proveedor);
    if (!key) return null;
    const row = this.configRepo.query().where('proveedor', key).get();
    if (!row || Number(row.activo) !== 1) return null;
    return {
      proveedor: row.proveedor,
      entorno: row.entorno || 'homologacion',
      api_url: row.api_url || '',
      contrato: row.contrato || '',
      cliente_id: row.cliente_id || '',
      usuario: row.usuario_enc ? decryptSecret(row.usuario_enc) : '',
      password: row.password_enc ? decryptSecret(row.password_enc) : '',
      api_key: row.api_key_enc ? decryptSecret(row.api_key_enc) : '',
    };
  }
}

export const defaultLogisticaProviderService = new LogisticaProviderService();
