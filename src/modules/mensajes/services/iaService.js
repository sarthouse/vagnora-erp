import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';
import { featureEnabledParaEmpresa } from '../../base/services/featureFlagsService.js';

export const IA_MODELO_DEFAULT = 'gemini-2.5-flash';
const IA_RATE_MAX = 6;
const IA_RATE_VENTANA_MS = 60000;
const IA_TIMEOUT_MS = 30000;

const IA_PROVEEDORES = {
  gemini: {
    label: 'Google Gemini',
    modeloDefault: 'gemini-2.5-flash',
    url: (modelo) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`,
    headers: (apiKey) => ({ 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }),
    body: (sistema, prompt) => ({
      systemInstruction: { parts: [{ text: sistema }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 900, temperature: 0.4 },
    }),
    parsear: (data) => (data?.candidates?.[0]?.content?.parts || []).map((p) => String(p?.text || '')).join(''),
  },
  openai: {
    label: 'OpenAI',
    modeloDefault: 'gpt-4o-mini',
    url: () => 'https://api.openai.com/v1/chat/completions',
    headers: (apiKey) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` }),
    body: (sistema, prompt, modelo) => ({
      model: modelo,
      messages: [
        { role: 'system', content: sistema },
        { role: 'user', content: prompt },
      ],
      max_tokens: 900,
      temperature: 0.4,
    }),
    parsear: (data) => String(data?.choices?.[0]?.message?.content || ''),
  },
  anthropic: {
    label: 'Claude (Anthropic)',
    modeloDefault: 'claude-haiku-4-5-20251001',
    url: () => 'https://api.anthropic.com/v1/messages',
    headers: (apiKey) => ({ 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }),
    body: (sistema, prompt, modelo) => ({
      model: modelo,
      max_tokens: 900,
      temperature: 0.4,
      system: sistema,
      messages: [{ role: 'user', content: prompt }],
    }),
    parsear: (data) => (data?.content || []).filter((b) => b?.type === 'text').map((b) => String(b.text || '')).join(''),
  },
};

function proveedorDe(clave) {
  return IA_PROVEEDORES[String(clave || '').trim().toLowerCase()] || IA_PROVEEDORES.gemini;
}

export const IA_PROVEEDORES_LISTA = Object.entries(IA_PROVEEDORES).map(([key, p]) => ({
  key,
  label: p.label,
  modeloDefault: p.modeloDefault,
}));

/**
 * IA del bot de Conversaciones (Gemini, OpenAI o Claude según configuración):
 * la credencial vive cifrada en la configuración de la empresa, la
 * característica arranca apagada y cada consulta se limita por usuario.
 * V1 sin herramientas: responde preguntas generales; los datos operativos
 * se derivan a los comandos del bot.
 */
export class IaService {
  constructor(deps = {}) {
    this.cfgRepo = deps.cfgRepo || new BaseRepository({ model: MODELS.ia_config });
    this.fetchFn = deps.fetchFn || ((...args) => fetch(...args));
    this.featureFn = deps.featureFn || ((empresaId) => featureEnabledParaEmpresa(empresaId, 'mensajes-internos', 'ia'));
    this._ventana = new Map();
  }

  _empresaId(user) {
    return Number(user?.empresa_id || getActiveEmpresaId() || 1) || 1;
  }

  _puedeConfigurar(user) {
    return Boolean(user?.es_admin)
      || (Array.isArray(user?.permisos) && (user.permisos.includes('*') || user.permisos.includes('sistema.config')));
  }

  _exigirConfig(user) {
    if (!this._puedeConfigurar(user)) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
  }

  _fila(empresaId) {
    try { return this.cfgRepo.query().where('empresa_id', Number(empresaId)).get() || null; }
    catch { return null; }
  }

  obtenerConfig(user) {
    this._exigirConfig(user);
    const empresaId = this._empresaId(user);
    const fila = this._fila(empresaId);
    const prov = proveedorDe(fila?.proveedor);
    return {
      proveedor: IA_PROVEEDORES[fila?.proveedor] ? fila.proveedor : 'gemini',
      modelo: fila?.modelo || prov.modeloDefault,
      activo: Boolean(fila?.activo),
      tiene_api_key: Boolean(fila?.api_key_enc),
      feature_habilitada: Boolean(this.featureFn(empresaId)),
    };
  }

  guardarConfig(user, body = {}) {
    this._exigirConfig(user);
    const empresaId = this._empresaId(user);
    const proveedorClave = IA_PROVEEDORES[String(body.proveedor || '').trim().toLowerCase()]
      ? String(body.proveedor).trim().toLowerCase()
      : (this._fila(empresaId)?.proveedor && IA_PROVEEDORES[this._fila(empresaId).proveedor]
        ? this._fila(empresaId).proveedor
        : 'gemini');
    const prov = proveedorDe(proveedorClave);
    const modeloCrudo = String(body.modelo || '').trim();
    const modelo = /^[a-z0-9][a-z0-9.\-_]*$/i.test(modeloCrudo) ? modeloCrudo : prov.modeloDefault;
    const payload = {
      empresa_id: empresaId,
      proveedor: proveedorClave,
      modelo,
      activo: body.activo === false ? 0 : 1,
    };
    const claveNueva = String(body.api_key || '').trim();
    if (claveNueva) payload.api_key_enc = encryptSecret(claveNueva);
    const fila = this._fila(empresaId);
    if (fila) this.cfgRepo.update(fila.id, payload, user);
    else this.cfgRepo.create(payload, user);
    return this.obtenerConfig(user);
  }

  habilitada(empresaId) {
    const fila = this._fila(empresaId);
    return Boolean(fila?.activo && fila?.api_key_enc && this.featureFn(Number(empresaId)));
  }

  _controlarRateLimit(empresaId, usuarioId) {
    const clave = `${empresaId}:${usuarioId}`;
    const ahora = Date.now();
    const marcas = (this._ventana.get(clave) || []).filter((ts) => ahora - ts < IA_RATE_VENTANA_MS);
    if (marcas.length >= IA_RATE_MAX) {
      throw new Error('Demasiadas consultas a la IA en un minuto. Probá de nuevo en un momento.');
    }
    marcas.push(ahora);
    this._ventana.set(clave, marcas);
  }

  async preguntar(user, pregunta, { empresaNombre = '' } = {}) {
    const empresaId = this._empresaId(user);
    if (!this.featureFn(empresaId)) {
      throw new Error('La IA del bot no está activada en esta empresa. Un administrador puede activarla en Aplicaciones y Módulos.');
    }
    const fila = this._fila(empresaId);
    if (!fila?.activo || !fila?.api_key_enc) {
      throw new Error('La IA del bot no está configurada (falta activar y cargar la clave del proveedor en Configuración → IA del bot).');
    }
    const prompt = String(pregunta || '').trim().slice(0, 1500);
    if (!prompt) throw new Error('Escribí tu pregunta después de ia.');
    this._controlarRateLimit(empresaId, Number(user?.id || 0));

    const sistema = [
      'Sos el asistente de Vagnora, un ERP para PyMEs. Respondés en español rioplatense, breve y claro, sin listas con viñetas ni renglones en blanco.',
      empresaNombre ? `Empresa: ${empresaNombre}.` : '',
      `Fecha y hora actual: ${new Date().toISOString()}.`,
      'Si te preguntan por datos operativos de la empresa (stock, ventas, caja, costos, vencimientos), no inventes respuestas: decíles que usen los comandos del bot (stock, ventas, caja, costos, resumen, cronograma, tareas).',
    ].filter(Boolean).join('\n');

    const prov = proveedorDe(fila.proveedor);
    const modelo = /^[a-z0-9][a-z0-9.\-_]*$/i.test(String(fila.modelo || '')) ? fila.modelo : prov.modeloDefault;
    let res;
    try {
      res = await this.fetchFn(prov.url(modelo), {
        method: 'POST',
        headers: prov.headers(decryptSecret(fila.api_key_enc)),
        body: JSON.stringify(prov.body(sistema, prompt, modelo)),
        signal: AbortSignal.timeout(IA_TIMEOUT_MS),
      });
    } catch {
      throw new Error(`No pude contactar a ${prov.label}. Revisá la conexión e intentá de nuevo.`);
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`${prov.label} respondió HTTP ${res.status}. Revisá la clave y el modelo configurados.`);
    }
    const texto = prov.parsear(data).trim();
    if (!texto) throw new Error(`${prov.label} no devolvió una respuesta válida.`);
    return texto.slice(0, 4000);
  }
}

export const defaultIaService = new IaService();
