import { api, toast } from '../../../lib/api.js';
import { esc } from '../../../lib/format.js';

export async function renderProveedoresTab(container) {
  const cfg = await api('/api/config/proveedores-transaccionales').catch(() => null);
  if (!cfg) {
    container.innerHTML = '<div class="card"><p class="muted">No se pudo cargar la configuración de proveedores.</p></div>';
    return;
  }
  const sel = (actual, options) => options.map(([v, l]) => `<option value="${v}" ${actual === v ? 'selected' : ''}>${l}</option>`).join('');
  container.innerHTML = `
    <div class="card">
      <div class="card-header"><div><h2>Proveedores transaccionales</h2><span class="muted text-sm">Email y SMS/WhatsApp. Las claves se guardan cifradas y nunca se muestran al volver a entrar.</span></div></div>
      <div class="card-body">
        <div class="form-grid">
          <label><span>Proveedor de email activo</span><select id="prov-email-provider" class="input">${sel(cfg.email_provider, [['smtp_propio', 'SMTP propio (actual)'], ['brevo', 'Brevo'], ['sendgrid', 'SendGrid']])}</select></label>
          <label><span>API key (Brevo/SendGrid)</span><input type="password" id="prov-email-key" value="" placeholder="${cfg.has_email_api_key ? 'Guardada (dejar vacío para no cambiar)' : 'Sin configurar'}" autocomplete="new-password" /></label>
          <label><span>Remitente (From)</span><input type="text" id="prov-email-sender" value="${esc(cfg.email_sender || '')}" /></label>
          <label><span>Proveedor SMS/WhatsApp</span><select id="prov-sms-provider" class="input">${sel(cfg.sms_provider, [['ninguno', 'Ninguno'], ['twilio', 'Twilio']])}</select></label>
          <label><span>Twilio Account SID</span><input type="password" id="prov-twilio-sid" value="" placeholder="${cfg.has_twilio_sid ? 'Guardado (dejar vacío para no cambiar)' : 'Sin configurar'}" autocomplete="new-password" /></label>
          <label><span>Twilio Auth Token</span><input type="password" id="prov-twilio-token" value="" placeholder="${cfg.has_twilio_token ? 'Guardado (dejar vacío para no cambiar)' : 'Sin configurar'}" autocomplete="new-password" /></label>
          <label><span>Número remitente (From)</span><input type="text" id="prov-sms-from" value="${esc(cfg.sms_from || '')}" /></label>
          <label class="switch-field"><input type="checkbox" id="prov-sms-ev-venta" ${cfg.sms_eventos?.venta_confirmada ? 'checked' : ''} /><span>Avisar por SMS al confirmar una venta</span></label>
          <label class="switch-field"><input type="checkbox" id="prov-sms-ev-entrega" ${cfg.sms_eventos?.venta_entregada ? 'checked' : ''} /><span>Avisar por SMS al entregar/despachar</span></label>
          <label class="switch-field"><input type="checkbox" id="prov-sms-ev-mprev" ${cfg.sms_eventos?.mp_pago_en_revision ? 'checked' : ''} /><span>Avisar por SMS pago MP en revisión</span></label>
          <label class="switch-field"><input type="checkbox" id="prov-sms-ev-venc" ${cfg.sms_eventos?.vencimientos ? 'checked' : ''} /><span>Avisar por SMS cheques y facturas próximos a vencer</span></label>
          <label class="switch-field"><input type="checkbox" id="prov-sms-ev-cobranza" ${cfg.sms_eventos?.cobranza ? 'checked' : ''} /><span>Cobranza: SMS a clientes con deuda vencida (escalonado)</span></label>
          <label class="switch-field"><input type="checkbox" id="prov-cobranza-email" ${cfg.cobranza_email_habilitado ? 'checked' : ''} /><span>Cobranza: email a clientes con deuda vencida</span></label>
        </div>
        <div class="actions mt-md">
          <button type="button" class="btn btn-primary" id="prov-guardar">Guardar proveedores</button>
          <button type="button" class="btn btn-secondary" id="prov-verificar">Verificar estado</button>
        </div>
        <p class="muted text-sm mt-md" id="prov-estado"></p>
      </div>
    </div>`;
  container.querySelector('#prov-guardar')?.addEventListener('click', async () => {
    try {
      await api('/api/config/proveedores-transaccionales', {
        method: 'PUT',
        body: {
          email_provider: container.querySelector('#prov-email-provider')?.value || 'smtp_propio',
          email_api_key: container.querySelector('#prov-email-key')?.value || '',
          email_sender: container.querySelector('#prov-email-sender')?.value || '',
          sms_provider: container.querySelector('#prov-sms-provider')?.value || 'ninguno',
          twilio_sid: container.querySelector('#prov-twilio-sid')?.value || '',
          twilio_token: container.querySelector('#prov-twilio-token')?.value || '',
          sms_from: container.querySelector('#prov-sms-from')?.value || '',
          sms_eventos: {
            venta_confirmada: Boolean(container.querySelector('#prov-sms-ev-venta')?.checked),
            venta_entregada: Boolean(container.querySelector('#prov-sms-ev-entrega')?.checked),
            mp_pago_en_revision: Boolean(container.querySelector('#prov-sms-ev-mprev')?.checked),
            vencimientos: Boolean(container.querySelector('#prov-sms-ev-venc')?.checked),
            cobranza: Boolean(container.querySelector('#prov-sms-ev-cobranza')?.checked),
          },
          cobranza_email_habilitado: Boolean(container.querySelector('#prov-cobranza-email')?.checked),
        },
      });
      toast('Proveedores transaccionales guardados');
      await renderProveedoresTab(container);
    } catch (err) { toast(err.message, true); }
  });
  container.querySelector('#prov-verificar')?.addEventListener('click', async () => {
    const estado = await api('/api/config/proveedores-transaccionales/verificar', { method: 'POST', body: {} }).catch(() => null);
    const el = container.querySelector('#prov-estado');
    if (el && estado) el.textContent = `Email (${estado.email.proveedor}): ${estado.email.detalle} · SMS (${estado.sms.proveedor}): ${estado.sms.detalle}`;
  });
}
