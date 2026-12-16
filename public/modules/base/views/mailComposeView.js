import { api, toast } from '../../../lib/api.js';
import { mountPageView } from '../../../lib/engine/index.js';
import { mountMailComposeForm } from '../components/mailCompose.js';
import { ESTADOS_MAIL } from '../../../lib/ssotConstants.js';
import { navigate } from '../../../router.js';

/**
 * Pantalla completa de composición de correo. Sin borradorId compone uno
 * nuevo; con borradorId edita el borrador guardado y puede enviarlo.
 */
export async function renderMailComposeView({ borradorId = null } = {}) {
  const root = document.getElementById('app-view');
  if (!root) return;

  let borrador = null;
  if (borradorId) {
    borrador = await api(`/api/mail/envios/${borradorId}`).catch(() => null);
    if (!borrador || borrador.estado !== ESTADOS_MAIL.BORRADOR) {
      root.innerHTML = `
        <div class="card">
          <div class="card-body text-center">
            <h1>Borrador no disponible</h1>
            <p class="muted">Este correo ya no es un borrador o no existe.</p>
            <a href="/configuracion/correo" data-link class="btn btn-primary">Volver a Correo</a>
          </div>
        </div>`;
      return;
    }
  }

  mountPageView(root, {
    title: borrador ? 'Editar borrador' : 'Nuevo correo',
    subtitle: borrador
      ? 'Completá el correo y envialo, o guardá los cambios en el borrador.'
      : 'Escribí el correo completo: podés guardarlo como borrador y enviarlo más tarde.',
    actions: [
      { label: 'Volver a Correo', href: '/configuracion/correo' },
    ],
    bodyHtml: `
      <div class="card">
        <div class="card-body">
          <div id="mail-compose-host"></div>
        </div>
      </div>
    `,
    onAfterMount: async (container) => {
      const host = container.querySelector('#mail-compose-host');
      await mountMailComposeForm(host, {
        inicial: borrador,
        textoEnviar: borrador ? 'Enviar borrador' : 'Enviar correo',
        onCancelar: () => navigate('/configuracion/correo'),
        onGuardarBorrador: async (payload) => {
          if (borrador) {
            await api(`/api/mail/borradores/${borrador.id}`, { method: 'PUT', body: JSON.stringify(payload) });
            toast('Borrador actualizado');
          } else {
            await api('/api/mail/borradores', { method: 'POST', body: JSON.stringify(payload) });
            toast('Borrador guardado');
          }
          navigate('/configuracion/correo?tab=borradores');
        },
        onEnviar: async (payload) => {
          let res;
          if (borrador) {
            await api(`/api/mail/borradores/${borrador.id}`, { method: 'PUT', body: JSON.stringify(payload) });
            res = await api(`/api/mail/borradores/${borrador.id}/enviar`, { method: 'POST', body: JSON.stringify({}) });
          } else {
            res = await api('/api/mail/enviar', { method: 'POST', body: JSON.stringify(payload) });
          }
          toast(`Correo enviado a ${res.destinatario_email || 'destinatario'}`);
          navigate('/configuracion/correo');
        },
      });
    },
  });
}
