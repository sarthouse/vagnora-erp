import { api, toast } from './api.js';
import { esc } from './format.js';
import { createModal } from './engine/index.js';

/**
 * Crea un enlace del portal de terceros para un documento y lo muestra
 * para copiar o enviar por correo al contacto del documento.
 */
export async function compartirEnlacePortal({ entidad_tipo, entidad_id, titulo = '', contacto_id = null, tituloEnlace = '' } = {}) {
  try {
    const enlace = await api('/api/portal/enlaces', {
      method: 'POST',
      body: JSON.stringify({ entidad_tipo, entidad_id, contacto_id: contacto_id ? Number(contacto_id) : null }),
    });
    let urlAbsoluta = `${window.location.origin}${enlace.url}`;
    try {
      const actual = await api('/api/databases/current').catch(() => null);
      if (actual?.current) urlAbsoluta += `${enlace.url.includes('?') ? '&' : '?'}db=${encodeURIComponent(actual.current)}`;
    } catch { /* la cookie de base alcanza en la misma sesión */ }

    createModal({
      title: tituloEnlace || 'Enlace para el cliente o proveedor',
      bodyHtml: `
        <p class="muted text-sm">Quien reciba este enlace ve el documento y puede descargarlo, sin usuario ni contraseña. Vence el ${esc(String(enlace.expira_at || '').slice(0, 10))}.</p>
        <div class="form-grid">
          <label class="full"><span>Enlace</span><input type="text" id="portal-link-url" readonly value="${esc(urlAbsoluta)}" /></label>
        </div>`,
      footerHtml: `
        <button type="button" class="btn" data-ve-cancel>Cerrar</button>
        ${contacto_id ? '<button type="button" class="btn" id="portal-link-mail">Enviar por correo</button>' : ''}
        <button type="button" class="btn btn-primary" id="portal-link-copy">Copiar enlace</button>`,
      onMount: (el, cleanup) => {
        el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
        el.querySelector('#portal-link-copy')?.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(urlAbsoluta);
            toast('Enlace copiado');
          } catch {
            el.querySelector('#portal-link-url')?.select();
            toast('Seleccioná el enlace y copialo con Ctrl+C', true);
          }
        });
        el.querySelector('#portal-link-mail')?.addEventListener('click', async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          try {
            const plantillas = await api('/api/mail/plantillas?activas=1').catch(() => []);
            const plantillaPortal = (Array.isArray(plantillas) ? plantillas : []).find(t => t.nombre === 'Documento compartido por portal');
            await api('/api/mail/enviar', {
              method: 'POST',
              body: JSON.stringify(plantillaPortal ? {
                contacto_id: Number(contacto_id),
                plantilla_id: plantillaPortal.id,
                variables: {
                  titulo_documento: titulo || 'Documento',
                  enlace: urlAbsoluta,
                  vencimiento: String(enlace.expira_at || '').slice(0, 10),
                },
              } : {
                contacto_id: Number(contacto_id),
                asunto: `${titulo || 'Documento'} — enlace para verlo y descargarlo`,
                cuerpo_texto: `Podés ver tu documento y descargarlo desde este enlace:\n${urlAbsoluta}\n\nEl enlace vence el ${String(enlace.expira_at || '').slice(0, 10)}.`,
                cuerpo_html: `<p>Podés ver tu documento y descargarlo desde este enlace:</p><p><a href="${esc(urlAbsoluta)}">${esc(urlAbsoluta)}</a></p><p>El enlace vence el ${esc(String(enlace.expira_at || '').slice(0, 10))}.</p>`,
              }),
            });
            toast('Enlace enviado por correo');
            cleanup();
          } catch (err) {
            toast(err.message, true);
            btn.disabled = false;
          }
        });
      },
    });
    return enlace;
  } catch (err) {
    toast(err.message, true);
    return null;
  }
}
