import { api, toast } from '../../../lib/api.js';
import { esc } from '../../../lib/format.js';
import { mountViewSchema } from '../../../lib/engine/index.js';

export async function renderIaConfigView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  const cfg = await api('/api/mensajes/ia/config').catch(() => ({
    proveedor: 'gemini', modelo: 'gemini-2.5-flash', activo: false, tiene_api_key: false, feature_habilitada: false,
  }));

  const state = {
    proveedor: cfg.proveedor || 'gemini',
    modelo: cfg.modelo || 'gemini-2.5-flash',
    api_key: '',
    activo: Boolean(cfg.activo),
  };

  const guardar = async () => {
    try {
      const payload = { proveedor: state.proveedor, modelo: String(state.modelo || '').trim(), activo: Boolean(state.activo) };
      if (String(state.api_key || '').trim()) payload.api_key = String(state.api_key).trim();
      await api('/api/mensajes/ia/config', { method: 'PUT', body: JSON.stringify(payload) });
      toast('Configuración de IA guardada');
      await renderIaConfigView();
    } catch (err) { toast(err.message, true); }
  };

  mountViewSchema(root, {
    entity: 'ia_config',
    title: 'IA del bot',
    subtitle: 'Responde preguntas con el comando ia en Conversaciones. La clave se guarda cifrada y nunca vuelve en claro.',
    badge: cfg.feature_habilitada
      ? { text: 'Característica activada', className: 'badge-ok' }
      : { text: 'Característica apagada', className: 'badge-warn' },
    statusbar: {
      actions: [
        { label: 'Guardar configuración', primary: true, onClick: guardar },
      ],
    },
    state,
    sheet: {
      groups: [{
        fields: [
          {
            name: 'proveedor',
            label: 'Proveedor',
            type: 'select',
            options: [
              { value: 'gemini', label: 'Google Gemini' },
              { value: 'openai', label: 'OpenAI' },
              { value: 'anthropic', label: 'Claude (Anthropic)' },
            ],
            help: 'La clave cargada se usa con el proveedor elegido.',
          },
          {
            name: 'modelo',
            label: 'Modelo',
            type: 'text',
            placeholder: 'gemini-2.5-flash · gpt-4o-mini · claude-haiku-4-5-20251001',
            help: 'Nombre del modelo a usar; vacío vuelve al modelo por defecto del proveedor.',
          },
          {
            name: 'api_key',
            label: cfg.tiene_api_key ? 'Clave de API (dejar vacío para conservar la actual)' : 'Clave de API de Gemini',
            type: 'custom',
            help: 'La del proveedor elegido (Google AI Studio, OpenAI o Anthropic). Queda cifrada en la base de la empresa.',
            render: (host, st) => {
              host.innerHTML = `<input type="password" id="ia-api-key-input" autocomplete="new-password" placeholder="••••••••" value="" />`;
              host.querySelector('#ia-api-key-input')?.addEventListener('input', (e) => { st.api_key = e.target.value; });
            },
          },
          {
            name: 'activo',
            label: 'IA activada en esta empresa',
            type: 'checkbox',
            help: cfg.feature_habilitada
              ? 'La característica ia está activada, así que el bot va a responder si además está tildado acá y hay clave cargada.'
              : 'Además hace falta activar la característica ia en Aplicaciones y Módulos.',
          },
          {
            name: 'estado',
            label: 'Estado',
            type: 'custom',
            render: (host) => {
              host.innerHTML = `<span class="muted">${esc(
                cfg.tiene_api_key
                  ? 'Clave cargada. '
                  : 'Sin clave cargada. ',
              )}${esc(
                cfg.feature_habilitada
                  ? 'Característica ia activada para esta empresa.'
                  : 'Característica ia apagada: activala en Aplicaciones y Módulos → Conversaciones.',
              )}</span>`;
            },
          },
        ],
      }],
    },
  });
}
