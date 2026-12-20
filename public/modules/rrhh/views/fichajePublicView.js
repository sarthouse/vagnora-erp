import { api, toast } from '../../../lib/api.js';
import { TIPOS_FICHAJE } from '../../../lib/ssotConstants.js';
import { esc, renderActionBtn } from '../../../lib/format.js';

/**
 * Reloj de fichaje público (`/fichaje`): pantalla completa sin sesión ni
 * menú interno. El operario ingresa legajo o CUIL + PIN; no requiere
 * usuario del ERP.
 */
export async function renderFichajePublicoView(container) {
  const root = container || document.getElementById('app-view') || document.body;
  root.innerHTML = `
    <div class="container">
      <div class="card">
        <div class="card-body">
          <h1 class="text-center">Reloj de fichaje</h1>
          <p class="muted text-center">Ingresá tu legajo o CUIL y tu PIN para registrar la entrada o la salida.</p>
          <form id="fichaje-form" class="form-grid">
            <label class="full">
              <span>Legajo o CUIL</span>
              <input type="text" id="fichaje-identificador" required autocomplete="off" placeholder="Ej: 001 o 20-12345678-9" />
            </label>
            <label class="full">
              <span>PIN</span>
              <input type="password" id="fichaje-pin" required autocomplete="off" inputmode="numeric" placeholder="Tu PIN" />
            </label>
            <label>
              <span>Tipo</span>
              <select id="fichaje-tipo">
                <option value="${TIPOS_FICHAJE.ENTRADA}">Entrada</option>
                <option value="${TIPOS_FICHAJE.SALIDA}">Salida</option>
                <option value="${TIPOS_FICHAJE.PAUSA_INICIO}">Inicio de pausa</option>
                <option value="${TIPOS_FICHAJE.PAUSA_FIN}">Fin de pausa</option>
              </select>
            </label>
            <div>
              <span class="field-title">Teclado</span>
              <div class="form-grid" id="fichaje-numpad">
                ${['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((n) => `<button type="button" class="btn" data-fichaje-key="${n}">${n}</button>`).join('')}
                <button type="button" class="btn" data-fichaje-key="borrar">Borrar</button>
              </div>
            </div>
            <div class="full" id="fichaje-resultado"></div>
            <div class="actions full">
              ${renderActionBtn({ icon: 'confirm', title: 'Registrar fichaje', variant: 'primary', attrs: { id: 'fichaje-submit' } })}
            </div>
          </form>
        </div>
      </div>
    </div>`;

  const pinInput = root.querySelector('#fichaje-pin');
  root.querySelectorAll('[data-fichaje-key]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.fichajeKey;
      if (key === 'borrar') pinInput.value = pinInput.value.slice(0, -1);
      else pinInput.value = `${pinInput.value}${key}`.slice(0, 12);
      pinInput.focus();
    });
  });

  root.querySelector('#fichaje-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const resultado = root.querySelector('#fichaje-resultado');
    try {
      const fichaje = await api('/api/public/fichajes', {
        method: 'POST',
        body: {
          identificador: root.querySelector('#fichaje-identificador')?.value || '',
          pin: pinInput.value,
          tipo: root.querySelector('#fichaje-tipo')?.value || TIPOS_FICHAJE.ENTRADA,
        },
      });
      resultado.innerHTML = `<p><strong>Fichaje registrado:</strong> ${esc(fichaje.tipo)} · ${esc(fichaje.fecha_hora || '')}</p>`;
      pinInput.value = '';
      toast('Fichaje registrado');
    } catch (err) {
      resultado.innerHTML = `<p class="muted">${esc(err.message || 'No se pudo registrar el fichaje.')}</p>`;
      toast(err.message, true);
    }
  });
}
