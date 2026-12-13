import { api, toast } from '../../../lib/api.js';
import { esc } from '../../../lib/format.js';
import { createModal, mountRichEditor } from '../../../lib/engine/index.js';

export const MAIL_VARIABLES = [
  { key: 'contacto.nombre', label: 'Nombre del contacto' },
  { key: 'contacto.email', label: 'Email del contacto' },
  { key: 'contacto.telefono', label: 'Teléfono del contacto' },
  { key: 'contacto.razon_social', label: 'Razón social' },
  { key: 'contacto.cuit', label: 'CUIT del contacto' },
  { key: 'empresa.nombre', label: 'Nombre de la empresa' },
  { key: 'empresa.email', label: 'Email de la empresa' },
  { key: 'empresa.telefono', label: 'Teléfono de la empresa' },
  { key: 'usuario.nombre', label: 'Nombre de quien envía' },
  { key: 'fecha', label: 'Fecha de hoy' },
  { key: 'anio', label: 'Año actual' },
];

/**
 * Modal de composición de correo: destinatario (contacto o email sueltos),
 * plantilla opcional con vista previa renderizada, editor enriquecido y firma.
 */
export async function openMailComposeModal({ contacto = null, plantillaId = null } = {}) {
  const [plantillas, firmas, contactos] = await Promise.all([
    api('/api/mail/plantillas?activas=1').catch(() => []),
    api('/api/mail/firmas?activas=1').catch(() => []),
    contacto ? Promise.resolve([contacto]) : api('/api/contactos?limit=500').catch(() => []),
  ]);
  const contactosConEmail = (contactos || []).filter(c => c.email);
  const firmaDefault = (firmas || []).find(f => Number(f.es_default) === 1);

  createModal({
    title: contacto ? `Enviar correo a ${contacto.nombre || contacto.email}` : 'Enviar correo',
    size: 'lg',
    bodyHtml: `
      <form id="form-mail-compose" class="form-grid">
        ${contacto ? `
          <input type="hidden" name="contacto_id" value="${esc(contacto.id)}" />
          <label class="full"><span>Para</span><input type="text" value="${esc(`${contacto.nombre || ''} <${contacto.email || ''}>`)}" readonly /></label>
        ` : `
          <label><span>Contacto</span>
            <select name="contacto_id" id="mail-compose-contacto">
              <option value="">Email suelto (sin contacto)</option>
              ${contactosConEmail.map(c => `<option value="${c.id}">${esc(c.nombre)} — ${esc(c.email)}</option>`).join('')}
            </select>
          </label>
        `}
        <label><span>Email destino *</span><input type="email" name="destinatario_email" required value="${esc(contacto?.email || '')}" placeholder="nombre@ejemplo.com" /></label>
        <label>
          <span>Plantilla</span>
          <select name="plantilla_id" id="mail-compose-plantilla">
            <option value="">Sin plantilla (escribir)</option>
            ${(plantillas || []).map(p => `<option value="${p.id}" ${String(plantillaId || '') === String(p.id) ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
          </select>
        </label>
        <label>
          <span>Firma</span>
          <select name="firma_id" id="mail-compose-firma">
            <option value="">Automática (la de la plantilla o la predeterminada)</option>
            ${(firmas || []).map(f => `<option value="${f.id}" ${Number(firmaDefault?.id) === Number(f.id) ? 'selected' : ''}>${esc(f.nombre)}${Number(f.es_default) === 1 ? ' (predeterminada)' : ''}</option>`).join('')}
          </select>
        </label>
        <label class="full"><span>Asunto *</span><input type="text" name="asunto" required placeholder="Asunto del correo" /></label>
        <div class="full">
          <span class="muted text-sm">Mensaje (podés insertar variables con el menú “Variable…” de la barra)</span>
          <div id="mail-compose-editor" class="mt-sm"></div>
        </div>
        <div class="full">
          <span>Adjuntos</span>
          <div class="actions mt-sm">
            <button type="button" class="btn btn-secondary" id="mail-adj-servidor-btn">Desde el servidor</button>
            <label class="btn btn-secondary" for="mail-adj-file">Adjuntar archivo nuevo</label>
            <input type="file" id="mail-adj-file" class="hidden" multiple />
          </div>
          <div id="mail-adj-picker" class="hidden mt-sm">
            <input type="search" id="mail-adj-search" placeholder="Buscar en los archivos del servidor..." />
            <div id="mail-adj-results" class="mt-sm"></div>
          </div>
          <ul id="mail-adj-list" class="mail-adj-list"></ul>
          <p class="muted text-sm" id="mail-adj-help">Sin adjuntos</p>
        </div>
        <p class="muted text-sm full">Si el SMTP no está configurado o el envío falla, el intento queda guardado en el registro de envíos.</p>
      </form>
    `,
    footerHtml: `
      <div class="actions">
        <button type="button" class="btn" data-ve-cancel>Cancelar</button>
        <button type="submit" form="form-mail-compose" class="btn btn-primary">Enviar correo</button>
      </div>
    `,
    onMount: (el, cleanup) => {
      const form = el.querySelector('#form-mail-compose');
      const editor = mountRichEditor(el.querySelector('#mail-compose-editor'), {
        placeholder: 'Escribí el mensaje...',
        variables: MAIL_VARIABLES,
      });
      const contactoSel = el.querySelector('#mail-compose-contacto');
      const emailInput = el.querySelector('input[name="destinatario_email"]');
      const plantillaSel = el.querySelector('#mail-compose-plantilla');
      const asuntoInput = el.querySelector('input[name="asunto"]');
      const firmaSel = el.querySelector('#mail-compose-firma');

      // ----- Adjuntos: del servidor (Archivos) o nuevos desde el dispositivo -----
      const adjuntosSeleccionados = [];
      const adjListEl = el.querySelector('#mail-adj-list');
      const adjHelpEl = el.querySelector('#mail-adj-help');
      const fmtTam = (bytes) => {
        const n = Number(bytes || 0);
        if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
        if (n >= 1024) return `${Math.round(n / 1024)} KB`;
        return `${n} B`;
      };
      const pintarAdjuntos = () => {
        if (adjListEl) {
          adjListEl.innerHTML = adjuntosSeleccionados.map((a, idx) => `
            <li>
              <span><strong>${esc(a.nombre)}</strong> <span class="muted text-sm">${fmtTam(a.tamano)}${a.adjunto_id ? ' · del servidor' : ' · nuevo'}</span></span>
              <button type="button" class="btn" data-mail-adj-remove="${idx}" aria-label="Quitar adjunto ${esc(a.nombre)}">Quitar</button>
            </li>
          `).join('');
          adjListEl.querySelectorAll('[data-mail-adj-remove]').forEach(btn => {
            btn.addEventListener('click', () => {
              adjuntosSeleccionados.splice(Number(btn.dataset.mailAdjRemove), 1);
              pintarAdjuntos();
            });
          });
        }
        if (adjHelpEl) adjHelpEl.textContent = adjuntosSeleccionados.length ? `${adjuntosSeleccionados.length} adjunto(s) · se guardan con el correo para poder reenviarlo si falla` : 'Sin adjuntos';
      };
      pintarAdjuntos();

      const pickerEl = el.querySelector('#mail-adj-picker');
      const searchEl = el.querySelector('#mail-adj-search');
      const resultsEl = el.querySelector('#mail-adj-results');
      let archivosCache = [];
      const pintarResultados = () => {
        if (!resultsEl) return;
        if (!archivosCache.length) {
          resultsEl.innerHTML = '<span class="muted text-sm">No se encontraron archivos en el servidor.</span>';
          return;
        }
        resultsEl.innerHTML = archivosCache.map(a => {
          const yaAgregado = adjuntosSeleccionados.some(x => Number(x.adjunto_id) === Number(a.id));
          return `
            <div class="mail-adj-row">
              <span><strong>${esc(a.nombre_original)}</strong> <span class="muted text-sm">${esc(a.entidad_tipo)} #${esc(a.entidad_id)} · ${fmtTam(a.tamano)}</span></span>
              ${yaAgregado
                ? '<span class="badge badge-ok">Agregado</span>'
                : `<button type="button" class="btn" data-mail-adj-add="${a.id}">Agregar</button>`}
            </div>
          `;
        }).join('');
        resultsEl.querySelectorAll('[data-mail-adj-add]').forEach(btn => {
          btn.addEventListener('click', () => {
            const a = archivosCache.find(x => String(x.id) === btn.dataset.mailAdjAdd);
            if (!a) return;
            adjuntosSeleccionados.push({
              adjunto_id: Number(a.id),
              nombre: a.nombre_original,
              mime_type: a.mime_type || '',
              tamano: Number(a.tamano || 0),
            });
            pintarAdjuntos();
            pintarResultados();
          });
        });
      };
      const cargarArchivosServidor = async (q = '') => {
        if (resultsEl) resultsEl.innerHTML = '<span class="muted text-sm">Buscando…</span>';
        const rows = await api(`/api/archivos${q ? `?q=${encodeURIComponent(q)}` : ''}`).catch(() => []);
        archivosCache = (rows || []).slice(0, 20);
        pintarResultados();
      };
      el.querySelector('#mail-adj-servidor-btn')?.addEventListener('click', () => {
        const abrir = pickerEl?.classList.toggle('hidden') === false;
        if (abrir) cargarArchivosServidor(searchEl?.value || '');
      });
      let busquedaTimer = null;
      searchEl?.addEventListener('input', () => {
        clearTimeout(busquedaTimer);
        busquedaTimer = setTimeout(() => cargarArchivosServidor(searchEl.value || ''), 250);
      });

      const leerComoBase64 = (file) => new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ''));
        r.onerror = () => reject(new Error('No se pudo leer el archivo'));
        r.readAsDataURL(file);
      });
      el.querySelector('#mail-adj-file')?.addEventListener('change', async (ev) => {
        const files = [...(ev.target.files || [])];
        ev.target.value = '';
        for (const file of files) {
          if (file.size > 10 * 1024 * 1024) {
            toast(`"${file.name}" supera el máximo de 10 MB por adjunto.`, true);
            continue;
          }
          try {
            adjuntosSeleccionados.push({
              nombre: file.name,
              mime_type: file.type || 'application/octet-stream',
              tamano: file.size,
              data_base64: await leerComoBase64(file),
            });
          } catch (err) {
            toast(err.message, true);
          }
        }
        pintarAdjuntos();
      });

      const cargarPlantilla = async () => {
        const pid = plantillaSel?.value;
        if (!pid) return;
        try {
          const preview = await api(`/api/mail/plantillas/${pid}/preview`, {
            method: 'POST',
            body: JSON.stringify({ contacto_id: contactoSel?.value || contacto?.id || null }),
          });
          if (preview?.asunto) asuntoInput.value = preview.asunto;
          editor?.setHtml(preview?.cuerpo_html || '');
          if (preview?.firma_id && firmaSel) firmaSel.value = String(preview.firma_id);
        } catch (err) {
          toast(err.message, true);
        }
      };

      contactoSel?.addEventListener('change', () => {
        const elegido = contactosConEmail.find(c => String(c.id) === String(contactoSel.value));
        if (elegido?.email && emailInput) emailInput.value = elegido.email;
        if (plantillaSel?.value) cargarPlantilla();
      });
      plantillaSel?.addEventListener('change', cargarPlantilla);
      if (plantillaSel?.value) cargarPlantilla();

      el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
      form?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        const submitBtn = el.querySelector('[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;
        try {
          const contactoId = fd.get('contacto_id') ? Number(fd.get('contacto_id')) : null;
          const res = await api('/api/mail/enviar', {
            method: 'POST',
            body: JSON.stringify({
              contacto_id: contactoId,
              destinatario_email: String(fd.get('destinatario_email') || '').trim(),
              plantilla_id: fd.get('plantilla_id') ? Number(fd.get('plantilla_id')) : null,
              asunto: String(fd.get('asunto') || '').trim(),
              cuerpo_html: editor?.getHtml() || '',
              firma_id: fd.get('firma_id') ? Number(fd.get('firma_id')) : null,
              adjuntos: adjuntosSeleccionados.map(a => (a.adjunto_id
                ? { adjunto_id: a.adjunto_id, nombre: a.nombre }
                : { nombre: a.nombre, mime_type: a.mime_type, data_base64: a.data_base64 })),
            }),
          });
          toast(`Correo enviado a ${res.destinatario_email || 'destinatario'}`);
          cleanup();
        } catch (err) {
          toast(err.message, true);
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    },
  });
}
