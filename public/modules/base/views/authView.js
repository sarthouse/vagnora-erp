import { api, toast } from '../../../lib/api.js';
import { esc } from '../../../lib/format.js';
import { PASSWORD_MIN_LENGTH, CONDICIONES_IVA, esCuitCuilValido, soloDigitosDocumento } from '../../../lib/ssotConstants.js';
import { renderDatabasesView } from './databasesView.js';
import { opcionesPublicKeyDesdeServidor, credencialAJson } from '../../../lib/webauthnClient.js';

function passwordHintHtml(id) {
  return `<p class="muted sx-0f9ed7" id="${esc(id)}">La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.</p>`;
}

export async function renderAuthView(container, onAuthSuccess) {
  let mode = 'login';
  let resetToken = '';
  let forgotSentMsg = '';
  let registerPendingMsg = '';
  let currentDb = 'database';
  let demoMode = false;
  let setupCatalogo = null;
  let totpChallengeId = '';
  let webauthnChallengeId = '';
  let webauthnDisponible = false;

  const ingresarConPasskey = async ({ esSegundoFactor }) => {
    if (!window.PublicKeyCredential) {
      toast('Este navegador no soporta llaves de seguridad (WebAuthn).', true);
      return false;
    }
    const { challengeId, options } = await api('/api/auth/login/webauthn/options', {
      method: 'POST',
      body: JSON.stringify(esSegundoFactor ? { challengeId: webauthnChallengeId } : {}),
    });
    const cred = await navigator.credentials.get({ publicKey: opcionesPublicKeyDesdeServidor(options) });
    if (!cred) return false;
    const res = await api('/api/auth/login/webauthn', {
      method: 'POST',
      body: JSON.stringify({
        challengeId,
        assertion: credencialAJson(cred),
        esSegundoFactor,
        trustDevice: Boolean(container.querySelector('#auth-totp-trust')?.checked),
      }),
    });
    toast(`Bienvenido, ${esc(res.user?.nombre || '')}`);
    if (res.fichajeAutoRegistrado) toast('Entrada fichada automáticamente');
    onAuthSuccess(res.user);
    return true;
  };

  const urlParams = new URLSearchParams(window.location.search);
  if (window.location.pathname === '/reset-password' && urlParams.get('token')) {
    mode = 'reset';
    resetToken = urlParams.get('token');
    try {
      const dbInfo = await api('/api/databases/current');
      if (dbInfo?.current) currentDb = dbInfo.current;
    } catch { /* ignore */ }
  } else {
    const [dbInfo, st] = await Promise.all([
      api('/api/databases/current').catch(() => null),
      api('/api/auth/status').catch(() => null),
    ]);
    if (dbInfo?.current) currentDb = dbInfo.current;
    if (st) {
      demoMode = Boolean(st?.demo_mode);
      setupCatalogo = st?.setup_catalogo || null;
      if (st?.needs_db) {
        if (window.location.pathname !== '/database') {
          window.history.replaceState({}, '', '/database');
        }
        await renderDatabasesView(container, { requireSelection: true });
        return;
      }
      if (st?.needs_setup) {
        mode = 'setup';
      } else if (window.location.pathname === '/register') {
        mode = 'register';
      }
      if (window.location.pathname !== '/login' && !(mode === 'register' && window.location.pathname === '/register')) {
        window.history.replaceState({}, '', '/login');
      }
    }
  }

  function dbFooterHtml() {
    return `
      <div class="sx-980e9f">
        <span>Base activa: <strong>${esc(currentDb)}.sqlite</strong></span>
        <button type="button" class="btn btn-sm btn-secondary" id="btn-open-db-mgr">Cambiar / Gestionar DB</button>
      </div>
    `;
  }

  function bindDbMgr() {
    container.querySelector('#btn-open-db-mgr')?.addEventListener('click', () => {
      window.history.replaceState({}, '', '/database');
      renderDatabasesView(container, {
        onBack: () => {
          window.history.replaceState({}, '', '/login');
          renderAuthView(container, onAuthSuccess);
        },
      });
    });
  }

  function draw() {
    if (mode === 'setup') {
      // Wizard inicial: cuenta -> empresa -> rubro -> modulos (una sola
      // submission al final; el backend valida todo antes de crear el admin).
      const catalogo = setupCatalogo || { presets: [], modulos_app: [] };
      const presetPorId = new Map((catalogo.presets || []).map((p) => [p.id, p]));
      const modulosApp = catalogo.modulos_app || [];
      const appPorId = new Map(modulosApp.map((m) => [m.id, m]));
      const COND_IVA_LABELS = { responsable_inscripto: 'Responsable Inscripto', monotributista: 'Monotributo', exento: 'Exento', consumidor_final: 'Consumidor Final', no_categorizado: 'No Categorizado' };
      const opcionesCondIva = '<option value="">Sin especificar</option>' + Object.values(CONDICIONES_IVA)
        .map((v) => `<option value="${esc(v)}">${esc(COND_IVA_LABELS[v] || v)}</option>`).join('');
      const TOTAL_PASOS = 4;
      const TITULOS_PASO = ['', 'Tu cuenta', 'Datos de la empresa', 'Rubro', 'Módulos a activar'];
      let paso = 1;

      container.innerHTML = `
        <div class="sx-c239b5">
          <div class="card">
            <div class="card-body">
              <div class="sx-c3f2e8">
                <div class="mb-sm"><img src="/favicon.svg" alt="VG" width="52" height="52" class="sx-8a9ab5" /></div>
                <h2 class="m-0">Configuración Inicial</h2>
                <p class="muted sx-0f9ed7">Creá tu empresa en unos pasos: cuenta, datos fiscales, rubro y módulos activos.</p>
              </div>
              <p class="muted" id="setup-stepper"></p>

              <form id="auth-setup-form" class="form-grid grid-1col" novalidate>
                <div data-paso="1" class="form-grid grid-1col">
                  <label class="full">
                    <span>Usuario *</span>
                    <input type="text" id="setup-username" autocomplete="username" placeholder="Ej: admin" />
                  </label>
                  <label class="full">
                    <span>Nombre completo *</span>
                    <input type="text" id="setup-nombre" placeholder="Nombre y Apellido" />
                  </label>
                  <label class="full">
                    <span>Email</span>
                    <input type="email" id="setup-email" placeholder="nombre@empresa.com" />
                  </label>
                  <label class="full">
                    <span>Contraseña *</span>
                    <input type="password" id="setup-password" aria-describedby="setup-password-hint" autocomplete="new-password" placeholder="••••••••" />
                  </label>
                  ${passwordHintHtml('setup-password-hint')}
                </div>

                <div data-paso="2" class="form-grid grid-1col" hidden>
                  <label class="full">
                    <span>Razón social *</span>
                    <input type="text" id="setup-empresa-razon" autocomplete="organization" placeholder="Ej: Calzado Sur SA" />
                  </label>
                  <label class="full">
                    <span>Nombre de fantasía</span>
                    <input type="text" id="setup-empresa-fantasia" placeholder="Ej: Calzado Sur" />
                  </label>
                  <label class="full">
                    <span>CUIT</span>
                    <input type="text" id="setup-empresa-cuit" inputmode="numeric" autocomplete="off" placeholder="20-12345678-9" />
                  </label>
                  <label class="full">
                    <span>Condición frente al IVA</span>
                    <select id="setup-empresa-condicion" class="input">${opcionesCondIva}</select>
                  </label>
                </div>

                <div data-paso="3" hidden>
                  <p class="muted">El preset de tu rubro agrega unidades, categorías y etapas de producción propios, y recomienda módulos. Solo se suma lo que falta: no borra ni sobrescribe nada.</p>
                  ${(catalogo.presets || []).map((p, i) => `
                    <label class="switch-field">
                      <input type="radio" name="setup-preset" value="${esc(p.id)}" ${i === 0 ? 'checked' : ''} />
                      <span><strong>${esc(p.nombre)}</strong> — ${esc(p.descripcion || '')}</span>
                    </label>`).join('') || '<p class="muted">Sin presets disponibles en este servidor.</p>'}
                </div>

                <div data-paso="4" hidden>
                  <p class="muted">Los módulos base (ventas, inventario, tesorería, contactos) están siempre activos. Estos son los opcionales: podés cambiarlos cuando quieras desde Configuración → Apps.</p>
                  ${(modulosApp).map((m) => `
                    <label class="switch-field">
                      <input type="checkbox" name="setup-modulo" value="${esc(m.id)}" />
                      <span><strong>${esc(m.nombre)}</strong>${m.categoria ? ` <span class="muted">(${esc(m.categoria)})</span>` : ''} — ${esc(m.descripcion || '')}</span>
                    </label>`).join('') || '<p class="muted">Sin módulos opcionales para elegir.</p>'}
                </div>

                <div class="actions mt-md">
                  <button type="button" class="btn btn-secondary" id="setup-back" hidden>Volver</button>
                  <button type="button" class="btn btn-primary" id="setup-next">Siguiente</button>
                  <button type="submit" class="btn btn-primary" id="setup-submit" hidden>Crear empresa y entrar</button>
                </div>
              </form>
              ${dbFooterHtml()}
            </div>
          </div>
        </div>
      `;

      bindDbMgr();
      const pintarPaso = () => {
        container.querySelectorAll('[data-paso]').forEach((el) => { el.hidden = Number(el.dataset.paso) !== paso; });
        const stepper = container.querySelector('#setup-stepper');
        if (stepper) stepper.textContent = `Paso ${paso} de ${TOTAL_PASOS} · ${TITULOS_PASO[paso]}`;
        container.querySelector('#setup-back').hidden = paso === 1;
        container.querySelector('#setup-next').hidden = paso === TOTAL_PASOS;
        container.querySelector('#setup-submit').hidden = paso !== TOTAL_PASOS;
      };
      const valor = (sel) => container.querySelector(sel)?.value.trim() || '';
      const validarPaso = () => {
        if (paso === 1) {
          if (valor('#setup-username').length < 3) { toast('El usuario debe tener al menos 3 caracteres', true); return false; }
          if (!valor('#setup-nombre')) { toast('El nombre es obligatorio', true); return false; }
          if (container.querySelector('#setup-password').value.length < PASSWORD_MIN_LENGTH) {
            toast(`La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`, true);
            return false;
          }
        }
        if (paso === 2) {
          if (!valor('#setup-empresa-razon')) { toast('La razón social es obligatoria', true); return false; }
          const cuit = soloDigitosDocumento(valor('#setup-empresa-cuit'));
          if (cuit && !esCuitCuilValido(cuit)) { toast('El CUIT cargado no es válido: revisá el número', true); return false; }
        }
        return true;
      };
      const presetElegido = () => container.querySelector('input[name="setup-preset"]:checked')?.value || '';
      const chkModulo = (id) => container.querySelector(`input[name="setup-modulo"][value="${id}"]`);
      const aplicarDependencias = (id, marcado) => {
        if (marcado) {
          const pila = [...(appPorId.get(id)?.requiere || [])];
          while (pila.length) {
            const dep = pila.pop();
            const depChk = chkModulo(dep);
            if (depChk && !depChk.checked) {
              depChk.checked = true;
              pila.push(...(appPorId.get(dep)?.requiere || []));
            }
          }
        } else {
          for (const m of modulosApp) {
            const c = chkModulo(m.id);
            if (c?.checked && (m.requiere || []).includes(id)) {
              c.checked = false;
              aplicarDependencias(m.id, false);
            }
          }
        }
      };
      const syncModulosDesdePreset = () => {
        const preset = presetPorId.get(presetElegido());
        const rec = new Set(preset?.apps_recomendadas || []);
        for (const m of modulosApp) {
          const chk = chkModulo(m.id);
          if (chk) chk.checked = rec.has(m.id) || Boolean(m.recomendado);
        }
        for (const m of modulosApp) {
          if (chkModulo(m.id)?.checked) aplicarDependencias(m.id, true);
        }
      };
      container.querySelectorAll('input[name="setup-preset"]').forEach((radio) => {
        radio.addEventListener('change', syncModulosDesdePreset);
      });
      container.querySelectorAll('input[name="setup-modulo"]').forEach((chk) => {
        chk.addEventListener('change', () => aplicarDependencias(chk.value, chk.checked));
      });
      syncModulosDesdePreset();
      pintarPaso();

      container.querySelector('#setup-next')?.addEventListener('click', () => {
        if (!validarPaso()) return;
        paso = Math.min(TOTAL_PASOS, paso + 1);
        pintarPaso();
      });
      container.querySelector('#setup-back')?.addEventListener('click', () => {
        paso = Math.max(1, paso - 1);
        pintarPaso();
      });
      container.querySelector('#auth-setup-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        if (paso < TOTAL_PASOS) {
          if (validarPaso()) { paso += 1; pintarPaso(); }
          return;
        }
        const pasoActual = paso;
        paso = 1;
        if (!validarPaso()) { paso = pasoActual; pintarPaso(); return; }
        paso = 2;
        if (!validarPaso()) { paso = pasoActual; pintarPaso(); return; }
        paso = pasoActual;
        try {
          const res = await api('/api/auth/setup', {
            method: 'POST',
            body: JSON.stringify({
              username: valor('#setup-username'),
              nombre: valor('#setup-nombre'),
              email: valor('#setup-email'),
              password: container.querySelector('#setup-password').value,
              empresa: {
                razon_social: valor('#setup-empresa-razon'),
                nombre_fantasia: valor('#setup-empresa-fantasia'),
                cuit: soloDigitosDocumento(valor('#setup-empresa-cuit')),
                condicion_iva: valor('#setup-empresa-condicion'),
              },
              ...(setupCatalogo ? {
                preset_id: presetElegido() || null,
                apps: [...container.querySelectorAll('input[name="setup-modulo"]:checked')].map((c) => c.value),
              } : {}),
            }),
          });
          toast(`Bienvenido, ${esc(res.user?.nombre || res.user?.username)}`);
          onAuthSuccess(res.user);
        } catch (err) {
          toast(err.message, true);
        }
      });
      return;
    }

    if (mode === 'forgot') {
      container.innerHTML = `
        <div class="auth-card">
          <div class="card">
            <div class="card-body">
              <div class="sx-b7ff7c">
                <div class="mb-sm"><img src="/favicon.svg" alt="VG" width="52" height="52" class="sx-8a9ab5" /></div>
                <h2 class="m-0">Recuperar Contraseña</h2>
                <p class="muted sx-0f9ed7">Ingresá tu usuario o email. Te enviamos un enlace para restablecer tu contraseña.</p>
              </div>

              ${forgotSentMsg ? `
                <div class="sx-c11955">
                  ${esc(forgotSentMsg)}
                </div>
              ` : ''}

              <form id="auth-forgot-form" class="form-grid grid-1col">
                <label class="full">
                  <span>Usuario o Email</span>
                  <input type="text" id="forgot-identifier" required placeholder="Usuario o correo@empresa.com" />
                </label>
                <button type="submit" class="btn btn-primary flex-center-full">Enviar enlace de recuperación</button>
                <button type="button" class="btn btn-secondary flex-center-full" id="btn-back-login">Volver al Login</button>
              </form>
              ${dbFooterHtml()}
            </div>
          </div>
        </div>
      `;

      bindDbMgr();
      container.querySelector('#btn-back-login').addEventListener('click', () => {
        forgotSentMsg = '';
        mode = 'login';
        draw();
      });

      container.querySelector('#auth-forgot-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await api('/api/auth/forgot-password', {
            method: 'POST',
            body: JSON.stringify({ identifier: container.querySelector('#forgot-identifier').value.trim() }),
          });
          forgotSentMsg = res.message || 'Si la cuenta existe y está activa, enviamos el enlace de recuperación a tu correo.';
          toast('Si la cuenta existe, te enviamos el enlace por correo.');
          draw();
        } catch (err) {
          toast(err.message, true);
        }
      });
      return;
    }

    if (mode === 'reset') {
      container.innerHTML = `
        <div class="auth-card">
          <div class="card">
            <div class="card-body">
              <div class="sx-b7ff7c">
                <div class="mb-sm"><img src="/favicon.svg" alt="VG" width="52" height="52" class="sx-8a9ab5" /></div>
                <h2 class="m-0">Restablecer Contraseña</h2>
                <p class="muted sx-0f9ed7">Elegí tu nueva contraseña para ingresar.</p>
              </div>

              <form id="auth-reset-form" class="form-grid grid-1col">
                <label class="full">
                  <span>Nueva Contraseña *</span>
                  <input type="password" id="reset-pass-1" required minlength="${PASSWORD_MIN_LENGTH}" aria-describedby="reset-password-hint" autocomplete="new-password" placeholder="••••••••" />
                </label>
                ${passwordHintHtml('reset-password-hint')}
                <label class="full">
                  <span>Confirmar Contraseña *</span>
                  <input type="password" id="reset-pass-2" required minlength="${PASSWORD_MIN_LENGTH}" autocomplete="new-password" placeholder="••••••••" />
                </label>
                <button type="submit" class="btn btn-primary flex-center-full">Guardar Nueva Contraseña</button>
                <button type="button" class="btn btn-secondary flex-center-full" id="btn-reset-to-login">Ir al Login</button>
              </form>
              ${dbFooterHtml()}
            </div>
          </div>
        </div>
      `;

      bindDbMgr();
      container.querySelector('#btn-reset-to-login').addEventListener('click', () => {
        window.history.replaceState({}, '', '/');
        mode = 'login';
        draw();
      });

      container.querySelector('#auth-reset-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const p1 = container.querySelector('#reset-pass-1').value;
        const p2 = container.querySelector('#reset-pass-2').value;
        if (p1.length < PASSWORD_MIN_LENGTH) {
          toast(`La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`, true);
          return;
        }
        if (p1 !== p2) {
          toast('Las contraseñas no coinciden', true);
          return;
        }
        try {
          await api('/api/auth/reset-password', {
            method: 'POST',
            body: JSON.stringify({ token: resetToken, password: p1 }),
          });
          toast('Contraseña actualizada. Ya podés iniciar sesión.');
          window.history.replaceState({}, '', '/');
          mode = 'login';
          draw();
        } catch (err) {
          toast(err.message, true);
        }
      });
      return;
    }

    if (mode === 'totp') {
      container.innerHTML = `
        <div class="auth-card">
          <div class="card">
            <div class="card-body">
              <div class="sx-c3f2e8">
                <div class="mb-sm"><img src="/favicon.svg" alt="VG" width="52" height="52" class="sx-8a9ab5" /></div>
                <h2 class="m-0">Verificación en dos pasos</h2>
                <p class="muted sx-0f9ed7">Ingresá el código de 6 dígitos de tu app authenticator, o uno de tus códigos de recuperación.</p>
              </div>
              <form id="auth-totp-form" class="form-grid grid-1col">
                <label class="full">
                  <span>Código *</span>
                  <input type="text" id="auth-totp-code" required inputmode="numeric" autocomplete="one-time-code" placeholder="000000" />
                </label>
                <label class="checkbox-inline totp-trust-label"><input type="checkbox" id="auth-totp-trust" /> Confiar este dispositivo por 30 días (no pedir el código en este navegador)</label>
                <button type="submit" class="btn btn-primary sx-f585b4">Entrar</button>
                ${webauthnDisponible ? `<button type="button" class="btn btn-secondary sx-f585b4" id="btn-totp-webauthn">Usar llave de seguridad / Passkey</button>` : ''}
                <button type="button" class="btn btn-secondary sx-f585b4" id="btn-totp-back">Volver al Login</button>
              </form>
              ${dbFooterHtml()}
            </div>
          </div>
        </div>
      `;
      bindDbMgr();
      container.querySelector('#btn-totp-back')?.addEventListener('click', () => {
        totpChallengeId = '';
        mode = 'login';
        draw();
      });
      container.querySelector('#auth-totp-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await api('/api/auth/login/totp', {
            method: 'POST',
            body: JSON.stringify({ challengeId: totpChallengeId, code: container.querySelector('#auth-totp-code').value.trim(), trustDevice: Boolean(container.querySelector('#auth-totp-trust')?.checked) }),
          });
          toast(`Bienvenido, ${esc(res.user?.nombre || '')}`);
          if (res.fichajeAutoRegistrado) toast('Entrada fichada automáticamente');
          onAuthSuccess(res.user);
        } catch (err) { toast(err.message, true); }
      });
      container.querySelector('#btn-totp-webauthn')?.addEventListener('click', async () => {
        try { await ingresarConPasskey({ esSegundoFactor: true }); }
        catch (err) { toast(err.message || 'No se pudo verificar con la llave de seguridad', true); }
      });
      container.querySelector('#auth-totp-code')?.focus();
      return;
    }

    container.innerHTML = `
      <div class="auth-card">
        <div class="card">
          <div class="card-body">
            <div class="sx-c3f2e8">
              <div class="mb-sm"><img src="/favicon.svg" alt="VG" width="52" height="52" class="sx-8a9ab5" /></div>
              <h2 class="m-0">Vagnora ERP</h2>
              <p class="muted sx-537dcb">ERP · MRP · MES · Contabilidad</p>
              <p class="muted sx-0f9ed7">Iniciá sesión o creá una cuenta para continuar</p>
            </div>

            <div class="sx-be29ac">
              <button type="button" class="btn ${mode === 'login' ? 'btn-primary' : 'btn-secondary'} sx-4b99fd" id="auth-tab-login">Iniciar Sesión</button>
              <button type="button" class="btn ${mode === 'register' ? 'btn-primary' : 'btn-secondary'} sx-4b99fd" id="auth-tab-register">Registrarse</button>
            </div>

            ${mode === 'login' && registerPendingMsg ? `
              <div class="sx-c11955">
                ${esc(registerPendingMsg)}
              </div>
            ` : ''}

            <form id="auth-form" class="form-grid grid-1col">
              <label class="full">
                <span>Usuario *</span>
                <input type="text" id="auth-username" required autocomplete="username" placeholder="Tu usuario" />
              </label>
              ${mode === 'register' ? `
                <label class="full">
                  <span>Nombre completo *</span>
                  <input type="text" id="auth-nombre" required placeholder="Ej: Juan Pérez" />
                </label>
                <label class="full">
                  <span>Email</span>
                  <input type="email" id="auth-email" placeholder="juan@empresa.com" />
                </label>
              ` : ''}
              <label class="full">
                <span>Contraseña *</span>
                <input type="password" id="auth-password" required ${mode === 'register' ? `minlength="${PASSWORD_MIN_LENGTH}" aria-describedby="auth-password-hint"` : ''} autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" placeholder="••••••••" />
              </label>
              ${mode === 'register' ? passwordHintHtml('auth-password-hint') : ''}
              ${mode === 'login' ? `<label class="checkbox-inline"><input type="checkbox" id="auth-remember" /> Recordar mi usuario</label>` : ''}
              <button type="submit" class="btn btn-primary sx-f585b4">
                ${mode === 'login' ? 'Entrar' : 'Crear Cuenta'}
              </button>
              ${mode === 'login' ? `<button type="button" class="btn btn-secondary sx-f585b4" id="btn-login-passkey">Ingresar con llave de seguridad / Passkey</button>` : ''}
            </form>

            ${mode === 'login' && demoMode ? `
              <div class="mt-sm">
                <button type="button" id="btn-start-demo-sandbox" class="btn btn-secondary sx-f585b4">
                  Probar Demo Aislada (base propia temporal)
                </button>
              </div>
            ` : ''}
            ${mode === 'login' ? `
              <div class="sx-d6c6d5">
                <button type="button" id="btn-forgot-pass" class="sx-89cc90">
                  ¿Olvidaste tu contraseña?
                </button>
              </div>
            ` : `
              <div class="sx-b26cd7">
                Las cuentas nuevas quedan <strong>pendientes de habilitación</strong> por un administrador en Configuración → Usuarios.
              </div>
            `}
            ${dbFooterHtml()}
          </div>
        </div>
      </div>
    `;

    bindDbMgr();
    try {
      const guardado = localStorage.getItem('vng_remember_username');
      if (guardado) {
        const inpUser = container.querySelector('#auth-username');
        if (inpUser) inpUser.value = guardado;
        const cbRemember = container.querySelector('#auth-remember');
        if (cbRemember) cbRemember.checked = localStorage.getItem('vng_remember_user') === '1';
      }
    } catch { /* sin almacenamiento: el login sigue igual */ }
    container.querySelector('#auth-tab-login').addEventListener('click', () => {
      mode = 'login';
      draw();
    });
    container.querySelector('#auth-tab-register').addEventListener('click', () => {
      mode = 'register';
      draw();
    });
    container.querySelector('#btn-login-passkey')?.addEventListener('click', async () => {
      try { await ingresarConPasskey({ esSegundoFactor: false }); }
      catch (err) { toast(err.message || 'No se pudo verificar con la llave de seguridad', true); }
    });
    container.querySelector('#btn-forgot-pass')?.addEventListener('click', () => {
      mode = 'forgot';
      forgotSentMsg = '';
      draw();
    });
    container.querySelector('#btn-start-demo-sandbox')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Creando base demo aislada...';
      try {
        await api('/api/demo/start', { method: 'POST', body: { reset: true } });
        const loginRes = await api('/api/auth/login', {
          method: 'POST',
          body: { username: 'admin', password: 'admin123' },
        });
        toast('Demo aislada lista para usar');
        if (typeof onAuthSuccess === 'function') onAuthSuccess(loginRes.user);
      } catch (err) {
        toast(err.message || 'No se pudo iniciar la demo', true);
        btn.disabled = false;
        btn.textContent = 'Probar Demo Aislada (base propia temporal)';
      }
    });

    container.querySelector('#auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = container.querySelector('#auth-username').value.trim();
      const password = container.querySelector('#auth-password').value;
      if (mode === 'register' && password.length < PASSWORD_MIN_LENGTH) {
        toast(`La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`, true);
        return;
      }
      if (mode === 'login') {
        try {
          if (container.querySelector('#auth-remember')?.checked) {
            localStorage.setItem('vng_remember_user', '1');
            localStorage.setItem('vng_remember_username', username);
          } else {
            localStorage.removeItem('vng_remember_user');
            localStorage.removeItem('vng_remember_username');
          }
        } catch { /* sin almacenamiento: no-persistente */ }
      }
      try {
        let res;
        if (mode === 'login') {
          res = await api('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ username, password }),
          });
          if (res.needsTotp) {
            totpChallengeId = res.challengeId || '';
            webauthnChallengeId = res.webauthnChallengeId || '';
            webauthnDisponible = Boolean(res.webauthnDisponible);
            mode = 'totp';
            draw();
            return;
          }
          toast(`Bienvenido, ${esc(res.user?.nombre || username)}`);
          if (res.fichajeAutoRegistrado) toast('Entrada fichada automáticamente');
          onAuthSuccess(res.user);
        } else {
          const nombre = container.querySelector('#auth-nombre').value.trim();
          const email = container.querySelector('#auth-email').value.trim();
          res = await api('/api/auth/register', {
            method: 'POST',
            body: JSON.stringify({ username, nombre, email, password }),
          });
          registerPendingMsg = res.message || 'Cuenta creada. Un administrador debe habilitar tu usuario antes de ingresar.';
          toast('Cuenta creada. Pendiente de habilitación.');
          mode = 'login';
          draw();
        }
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  draw();
}
