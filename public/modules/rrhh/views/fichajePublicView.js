import { api, toast } from '../../../lib/api.js';
import { TIPOS_FICHAJE } from '../../../lib/ssotConstants.js';
import { esc, renderActionBtn } from '../../../lib/format.js';

/**
 * Reloj de fichaje público (`/fichaje`): pantalla completa sin sesión ni
 * menú interno. El operario ingresa legajo o CUIL + PIN con el teclado
 * numérico en pantalla (targets grandes, navegable por teclado físico);
 * no requiere usuario del ERP.
 */
export async function renderFichajePublicoView(container) {
  const root = container || document.getElementById('app-view') || document.body;
  const estado = await api('/api/public/fichajes/estado').catch(() => ({ habilitado: true }));
  if (estado?.habilitado === false) {
    root.innerHTML = `
      <div class="fichaje-shell">
        <div class="card">
          <div class="card-body">
            <h1 class="text-center">Reloj de fichaje</h1>
            <p class="muted text-center">El registro de fichajes está desactivado en la configuración de la empresa.</p>
          </div>
        </div>
      </div>`;
    return;
  }
  const filasTeclado = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
  ];
  const tecladoHtml = `${filasTeclado.map((fila) => fila.map((n) => `<button type="button" class="btn fichaje-key" data-fichaje-key="${n}" aria-label="Dígito ${n}">${n}</button>`).join('')).join('')}
    <button type="button" class="btn fichaje-key fichaje-key-aux" data-fichaje-key="limpiar" aria-label="Limpiar PIN">Limpiar</button>
    <button type="button" class="btn fichaje-key" data-fichaje-key="0" aria-label="Dígito 0">0</button>
    <button type="button" class="btn fichaje-key fichaje-key-aux" data-fichaje-key="borrar" aria-label="Borrar último dígito">Borrar</button>`;
  root.innerHTML = `
    <div class="fichaje-shell">
      <div class="card">
        <div class="card-body">
          <h1 class="text-center">Reloj de fichaje</h1>
          <p class="muted text-center">Ingresá tu legajo o CUIL y tu PIN para registrar la entrada o la salida.</p>
          <form id="fichaje-form" class="fichaje-form">
            <label class="fichaje-campo">
              <span>Legajo o CUIL</span>
              <input type="text" id="fichaje-identificador" required autocomplete="off" placeholder="Ej: 001 o 20-12345678-9" aria-label="Legajo o CUIL" />
            </label>
            <label class="fichaje-campo">
              <span>Tipo de movimiento</span>
              <select id="fichaje-tipo" aria-label="Tipo de movimiento">
                <option value="${TIPOS_FICHAJE.ENTRADA}">Entrada</option>
                <option value="${TIPOS_FICHAJE.SALIDA}">Salida</option>
                <option value="${TIPOS_FICHAJE.PAUSA_INICIO}">Inicio de pausa</option>
                <option value="${TIPOS_FICHAJE.PAUSA_FIN}">Fin de pausa</option>
              </select>
            </label>
            <label class="fichaje-campo">
              <span>PIN</span>
              <input type="password" id="fichaje-pin" required autocomplete="off" inputmode="numeric" pattern="[0-9]*" placeholder="Tu PIN" aria-label="PIN" aria-describedby="fichaje-pin-ayuda" />
            </label>
            <p class="muted text-sm" id="fichaje-pin-ayuda">Podés usar el teclado de la pantalla o el teclado físico.</p>
            <div class="fichaje-numpad" id="fichaje-numpad" role="group" aria-label="Teclado numérico para el PIN">
              ${tecladoHtml}
            </div>
            <div id="fichaje-resultado" role="status" aria-live="polite"></div>
            <div class="actions fichaje-submit-wrap">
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
      else if (key === 'limpiar') pinInput.value = '';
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
      root.querySelector('#fichaje-identificador')?.focus();
      toast('Fichaje registrado');
    } catch (err) {
      resultado.innerHTML = `<p class="muted">${esc(err.message || 'No se pudo registrar el fichaje.')}</p>`;
      toast(err.message, true);
    }
  });
}
