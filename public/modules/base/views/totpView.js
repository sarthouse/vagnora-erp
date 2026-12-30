import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTime } from '../../../lib/format.js';
import { mountPageView } from '../../../lib/engine/index.js';
import { opcionesPublicKeyDesdeServidor, credencialAJson } from '../../../lib/webauthnClient.js';

async function mountWebauthnManager(container) {
  if (!container) return;
  const soporte = 'PublicKeyCredential' in window;
  const cargar = async () => {
    let credenciales = [];
    try { credenciales = await api('/api/auth/webauthn/credentials'); } catch { credenciales = []; }
    if (!Array.isArray(credenciales)) credenciales = [];
    container.innerHTML = `
      <p class="muted text-sm">Llaves de seguridad y passkeys (USB, huella/PIN del dispositivo) para ingresar sin contraseña o como segundo factor. La llave privada nunca sale de tu dispositivo.</p>
      ${!soporte ? `<p class="mt-sm"><span class="badge badge-warn">Este navegador no soporta WebAuthn: probá con Chrome/Edge actualizados.</span></p>` : ''}
      ${credenciales.length ? credenciales.map((c) => `
        <div class="flex gap-sm flex-wrap totp-device-row">
          <span>${esc(c.nombre || 'Llave de seguridad')}</span>
          <span class="muted text-sm">Último uso: ${c.ultimo_uso_en ? esc(fmtDateTime(c.ultimo_uso_en)) : '—'}</span>
          <button type="button" class="btn btn-sm btn-danger" data-wa-revoke="${esc(c.id)}">Revocar</button>
        </div>`).join('') : '<p class="muted text-sm mt-sm">Todavía no registraste ninguna llave.</p>'}
      <div class="actions mt-sm">
        <input type="text" id="wa-nombre" placeholder="Nombre de la llave (ej. YubiKey escritorio)" maxlength="80" />
        <button type="button" class="btn btn-primary" id="wa-registrar" ${soporte ? '' : 'disabled'}>Registrar llave / Passkey</button>
      </div>
    `;
    container.querySelectorAll('[data-wa-revoke]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/auth/webauthn/credentials/${btn.dataset.waRevoke}`, { method: 'DELETE' });
          toast('Llave revocada');
          await cargar();
        } catch (err) { toast(err.message, true); }
      });
    });
    container.querySelector('#wa-registrar')?.addEventListener('click', async () => {
      try {
        const { challengeId, options } = await api('/api/auth/webauthn/register/options', { method: 'POST', body: JSON.stringify({}) });
        const cred = await navigator.credentials.create({ publicKey: opcionesPublicKeyDesdeServidor(options) });
        if (!cred) return;
        await api('/api/auth/webauthn/register/verify', {
          method: 'POST',
          body: JSON.stringify({ challengeId, credential: credencialAJson(cred), nombre: container.querySelector('#wa-nombre')?.value?.trim() || '' }),
        });
        toast('Llave de seguridad registrada');
        await cargar();
      } catch (err) { toast(err.message || 'No se pudo registrar la llave', true); }
    });
  };
  await cargar();
}

function dibujarQr(canvas, matrix) {
  if (!canvas || !matrix?.length) return;
  const quiet = 2;
  const n = matrix.length;
  const scale = 6;
  const size = (n + quiet * 2) * scale;
  canvas.width = size;
  canvas.height = size;
  canvas.style.width = '192px';
  canvas.style.height = '192px';
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#111111';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
    }
  }
}

function mostrarCodigosRecuperacion(container, codigos) {
  container.innerHTML = `
    <h3>Guardá estos códigos de recuperación</h3>
    <p class="muted">Sirven una sola vez cada uno, por si perdés el authenticator. No se vuelven a mostrar: guardalos en un lugar seguro fuera del sistema.</p>
    <label class="full"><span>Códigos de recuperación</span><textarea rows="10" readonly>${esc(codigos.join('\n'))}</textarea></label>
  `;
}

/**
 * Alta de la verificación en dos pasos (paso a paso).
 * `forzado`: el alta es obligatoria (administradores sin activar).
 */
export function mountTotpEnrollment(container, { forzado = false, onDone = null } = {}) {
  if (!container) return;
  container.innerHTML = `
    <div class="form-grid">
      <p class="muted full">La verificación en dos pasos suma un código temporal de tu app authenticator (Google Authenticator, Microsoft Authenticator, Authy o similar) además de tu contraseña.${forzado ? ' Como administrador tenés que activarla para continuar.' : ''}</p>
      <label class="full"><span>Contraseña actual *</span><input type="password" id="totp-enroll-password" autocomplete="current-password" placeholder="••••••••" /></label>
      <div class="actions full"><button type="button" class="btn btn-primary" id="totp-enroll-start">Generar código QR</button></div>
      <div id="totp-enroll-paso2" hidden>
        <p>Escaneá el QR con tu authenticator, o cargá el código manual:</p>
        <p><span class="totp-qr-wrap"><canvas id="totp-enroll-qr" aria-label="Código QR para configurar el authenticator"></canvas></span></p>
        <p><code id="totp-enroll-secret"></code></p>
        <label class="full"><span>Código de 6 dígitos *</span><input type="text" id="totp-enroll-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" /></label>
        <div class="actions"><button type="button" class="btn btn-primary" id="totp-enroll-confirm">Confirmar activación</button></div>
      </div>
      <div id="totp-enroll-done" class="full" hidden></div>
    </div>
  `;

  container.querySelector('#totp-enroll-start')?.addEventListener('click', async () => {
    const password = container.querySelector('#totp-enroll-password')?.value || '';
    if (!password) { toast('Ingresá tu contraseña actual.', true); return; }
    try {
      const res = await api('/api/auth/totp/enroll/start', { method: 'POST', body: { password } });
      const paso2 = container.querySelector('#totp-enroll-paso2');
      paso2.hidden = false;
      dibujarQr(container.querySelector('#totp-enroll-qr'), res.qrMatrix);
      const sec = container.querySelector('#totp-enroll-secret');
      if (sec) sec.textContent = res.secretFormateado || res.secret || '';
      container.querySelector('#totp-enroll-code')?.focus();
    } catch (err) { toast(err.message, true); }
  });

  container.querySelector('#totp-enroll-confirm')?.addEventListener('click', async () => {
    const code = container.querySelector('#totp-enroll-code')?.value.trim() || '';
    if (!code) { toast('Ingresá el código de 6 dígitos.', true); return; }
    try {
      const res = await api('/api/auth/totp/enroll/confirm', { method: 'POST', body: { code } });
      if (res.user && window.__currentUser) {
        window.__currentUser.totp_activo = true;
        window.__currentUser.totp_requerido = false;
      }
      const paso2 = container.querySelector('#totp-enroll-paso2');
      paso2.hidden = true;
      const done = container.querySelector('#totp-enroll-done');
      done.hidden = false;
      mostrarCodigosRecuperacion(done, res.recoveryCodes || []);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-primary';
      btn.textContent = 'Ya los guardé';
      btn.addEventListener('click', () => { if (typeof onDone === 'function') onDone(); });
      done.appendChild(btn);
      toast('Verificación en dos pasos activada');
    } catch (err) { toast(err.message, true); }
  });
}

function mountTotpAdmin(container) {
  container.innerHTML = `
    <div class="form-grid">
      <p class="muted full">Para desactivar o regenerar los códigos de recuperación hace falta tu contraseña y un código válido (del authenticator o uno de recuperación).</p>
      <label class="full"><span>Contraseña actual *</span><input type="password" id="totp-admin-password" autocomplete="current-password" placeholder="••••••••" /></label>
      <label class="full"><span>Código *</span><input type="text" id="totp-admin-code" autocomplete="one-time-code" placeholder="Código de 6 dígitos o de recuperación" /></label>
      <div class="actions full">
        <button type="button" class="btn" id="totp-admin-regenerate">Regenerar códigos de recuperación</button>
        <button type="button" class="btn btn-danger" id="totp-admin-disable">Desactivar verificación en dos pasos</button>
      </div>
      <div id="totp-admin-done" class="full" hidden></div>
      <div id="totp-devices-host" class="full"><span class="muted text-sm">Cargando dispositivos confiables…</span></div>
    </div>
  `;
  const cargarDispositivos = async () => {
    const host = container.querySelector('#totp-devices-host');
    if (!host) return;
    try {
      const dispositivos = await api('/api/auth/totp/devices');
      const lista = Array.isArray(dispositivos) ? dispositivos : [];
      host.innerHTML = lista.length ? `
        <h3>Dispositivos confiables</h3>
        <p class="muted text-sm">En estos navegadores no se pide el código al iniciar sesión. Revocá los que no reconozcas.</p>
        ${lista.map((d) => `
          <div class="flex gap-sm flex-wrap totp-device-row">
            <span>${esc(d.actual ? 'Este dispositivo' : (d.nombre || 'Dispositivo'))}</span>
            <span class="muted text-sm">último uso ${esc(fmtDateTime(d.ultimo_uso_en))}</span>
            <button type="button" class="btn btn-sm btn-danger" data-device-revoke="${esc(d.id)}">Revocar</button>
          </div>`).join('')}
      ` : '<p class="muted text-sm">Todavía no confiaste ningún dispositivo.</p>';
      host.querySelectorAll('[data-device-revoke]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await api(`/api/auth/totp/devices/${btn.dataset.deviceRevoke}`, { method: 'DELETE' });
            toast('Dispositivo revocado');
            mountTotpAdmin(container);
          } catch (err) { toast(err.message, true); }
        });
      });
    } catch { host.innerHTML = '<p class="muted text-sm">No se pudieron cargar los dispositivos confiables.</p>'; }
  };
  void cargarDispositivos();
  const leer = () => ({
    password: container.querySelector('#totp-admin-password')?.value || '',
    code: container.querySelector('#totp-admin-code')?.value.trim() || '',
  });
  container.querySelector('#totp-admin-disable')?.addEventListener('click', async () => {
    const { password, code } = leer();
    if (!password || !code) { toast('Completá contraseña y código.', true); return; }
    try {
      await api('/api/auth/totp/disable', { method: 'POST', body: { password, code } });
      if (window.__currentUser) window.__currentUser.totp_activo = false;
      toast('Verificación en dos pasos desactivada');
      renderSeguridadView();
    } catch (err) { toast(err.message, true); }
  });
  container.querySelector('#totp-admin-regenerate')?.addEventListener('click', async () => {
    const { password, code } = leer();
    if (!password || !code) { toast('Completá contraseña y código.', true); return; }
    try {
      const res = await api('/api/auth/totp/recovery/regenerate', { method: 'POST', body: { password, code } });
      const done = container.querySelector('#totp-admin-done');
      done.hidden = false;
      mostrarCodigosRecuperacion(done, res.recoveryCodes || []);
      toast('Códigos de recuperación regenerados');
    } catch (err) { toast(err.message, true); }
  });
}

export async function renderSeguridadView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const yo = window.__currentUser || {};
  const activo = Boolean(yo.totp_activo);
  mountPageView(root, {
    title: 'Seguridad',
    subtitle: 'Verificación en dos pasos con app authenticator.',
    bodyHtml: `
      <div class="card">
        <div class="card-header"><div><h2>Verificación en dos pasos ${activo ? '<span class="badge badge-ok">Activa</span>' : '<span class="badge badge-muted">Inactiva</span>'}</h2><span class="muted text-sm">${activo ? 'Al iniciar sesión, además de tu contraseña se pide el código temporal de tu authenticator.' : 'Sumá un código temporal de tu authenticator como segundo factor al iniciar sesión.'}</span></div></div>
        <div class="card-body" id="totp-host"></div>
      </div>
      <div class="card">
        <div class="card-header"><div><h2>Llaves de seguridad / Passkeys</h2><span class="muted text-sm">Acceso con llave física o passkey del dispositivo (huella/PIN), con o sin contraseña.</span></div></div>
        <div class="card-body" id="webauthn-host"></div>
      </div>
    `,
    onAfterMount: () => {
      const host = root.querySelector('#totp-host');
      if (activo) mountTotpAdmin(host);
      else mountTotpEnrollment(host, { onDone: () => renderSeguridadView() });
      mountWebauthnManager(root.querySelector('#webauthn-host'));
    },
  });
}
