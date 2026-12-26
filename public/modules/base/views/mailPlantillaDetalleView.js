import { api, toast } from '../../../lib/api.js';
import { esc } from '../../../lib/format.js';
import { mountPageView, mountRichEditor } from '../../../lib/engine/index.js';
import { MAIL_VARIABLES } from '../components/mailCompose.js';
import { CATEGORIAS_MAIL } from './mailView.js';
import { navigate } from '../../../router.js';

/**
 * Pantalla detalle de una plantilla de correo (alta y edición por ruta,
 * estándar §16): misma ficha para crear y editar, con editor enriquecido
 * y vista previa renderizada contra el servidor.
 */
export async function renderMailPlantillaDetalleView({ plantillaId = null } = {}) {
  const root = document.getElementById('app-view');
  if (!root) return;

  const esAlta = !plantillaId || Number.isNaN(Number(plantillaId));
  let plantilla = null;
  if (!esAlta) {
    plantilla = await api(`/api/mail/plantillas/${Number(plantillaId)}`).catch(() => null);
    if (!plantilla) {
      root.innerHTML = `
        <div class="card">
          <div class="card-body text-center">
            <h1>Plantilla no encontrada</h1>
            <p class="muted">La plantilla solicitada no existe o fue eliminada.</p>
            <a href="/configuracion/correo" data-link class="btn btn-primary">Volver a Correo</a>
          </div>
        </div>`;
      return;
    }
  }
  const firmas = await api('/api/mail/firmas').catch(() => []);

  mountPageView(root, {
    breadcrumb: { label: 'Correo', href: '/configuracion/correo' },
    title: esAlta ? 'Nueva plantilla de correo' : `Editar plantilla · ${plantilla.nombre}`,
    subtitle: 'El cuerpo admite variables como {{contacto.nombre}}; se insertan desde el menú «Variable…» del editor.',
    actions: [
      { label: 'Volver a Correo', href: '/configuracion/correo' },
    ],
    bodyHtml: `
      <div class="card">
        <div class="card-body">
          <form id="form-mail-plantilla" class="form-grid">
            <label><span>Nombre *</span><input type="text" name="nombre" required value="${esc(plantilla?.nombre || '')}" placeholder="Ej: Bienvenida a clientes" /></label>
            <label><span>Categoría</span>
              <select name="categoria">
                ${CATEGORIAS_MAIL.map(cat => `<option value="${esc(cat)}" ${(plantilla?.categoria || 'general') === cat ? 'selected' : ''}>${esc(cat)}</option>`).join('')}
              </select>
            </label>
            <label class="full"><span>Asunto *</span><input type="text" name="asunto" required value="${esc(plantilla?.asunto || '')}" placeholder="Hola {{contacto.nombre}}" /></label>
            <label><span>Firma</span>
              <select name="firma_id">
                <option value="">Automática (predeterminada)</option>
                ${(firmas || []).map(f => `<option value="${f.id}" ${String(plantilla?.firma_id || '') === String(f.id) ? 'selected' : ''}>${esc(f.nombre)}${Number(f.es_default) === 1 ? ' (predeterminada)' : ''}</option>`).join('')}
              </select>
            </label>
            <label class="switch-field"><input type="checkbox" name="activo" ${Number(plantilla?.activo ?? 1) === 1 ? 'checked' : ''} /><span>Activa</span></label>
            <div class="full">
              <span class="muted text-sm">Cuerpo (insertá variables como {{contacto.nombre}} con el menú «Variable…»)</span>
              <div id="mail-plantilla-editor" class="mt-sm"></div>
            </div>
            <div class="actions full">
              <button type="button" class="btn" id="btn-mail-plantilla-preview">Vista previa</button>
              <button type="submit" class="btn btn-primary">${esAlta ? 'Crear plantilla' : 'Guardar plantilla'}</button>
            </div>
          </form>
          <div id="mail-plantilla-preview-host" class="mt-md"></div>
        </div>
      </div>
    `,
    onAfterMount: (container) => {
      const editor = mountRichEditor(container.querySelector('#mail-plantilla-editor'), {
        value: plantilla?.cuerpo_html || '',
        placeholder: 'Escribí el cuerpo de la plantilla...',
        variables: MAIL_VARIABLES,
      });
      container.querySelector('input[name="nombre"]')?.focus();

      container.querySelector('#btn-mail-plantilla-preview')?.addEventListener('click', async (e) => {
        const host = container.querySelector('#mail-plantilla-preview-host');
        if (esAlta) {
          toast('Guardá la plantilla para ver la vista previa.', true);
          return;
        }
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const preview = await api(`/api/mail/plantillas/${plantilla.id}/preview`, {
            method: 'POST',
            body: JSON.stringify({}),
          });
          if (host) {
            host.innerHTML = `
              <div class="card">
                <div class="card-header"><h3>Vista previa</h3></div>
                <div class="card-body">
                  <p><span class="muted">Asunto:</span> <strong>${esc(preview.asunto || '')}</strong></p>
                  <div>${preview.cuerpo_html || ''}</div>
                </div>
              </div>`;
          }
        } catch (err) {
          toast(err.message, true);
        } finally {
          btn.disabled = false;
        }
      });

      container.querySelector('#form-mail-plantilla')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        const payload = {
          nombre: String(fd.get('nombre') || '').trim(),
          categoria: String(fd.get('categoria') || 'general'),
          asunto: String(fd.get('asunto') || '').trim(),
          cuerpo_html: editor?.getHtml() || '',
          firma_id: fd.get('firma_id') ? Number(fd.get('firma_id')) : null,
          activo: fd.get('activo') ? 1 : 0,
        };
        try {
          if (esAlta) {
            const creada = await api('/api/mail/plantillas', { method: 'POST', body: JSON.stringify(payload) });
            toast('Plantilla creada');
            navigate(creada?.id ? `/configuracion/correo/plantillas/${creada.id}` : '/configuracion/correo');
          } else {
            await api(`/api/mail/plantillas/${plantilla.id}`, { method: 'PUT', body: JSON.stringify(payload) });
            toast('Plantilla actualizada');
            navigate('/configuracion/correo');
          }
        } catch (err) {
          toast(err.message, true);
        }
      });
    },
  });
}
