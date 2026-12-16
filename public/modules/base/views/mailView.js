import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTime, renderActionBtn } from '../../../lib/format.js';
import {
  mountPageView,
  renderDataTable,
  renderFilterBar,
  createModal,
  showConfirmModal,
  mountRichEditor,
} from '../../../lib/engine/index.js';
import { MAIL_VARIABLES, openMailComposeModal } from '../components/mailCompose.js';
import { ESTADOS_MAIL } from '../../../lib/ssotConstants.js';

const CATEGORIAS_MAIL = ['general', 'ventas', 'compras', 'cobranza', 'produccion', 'rrhh', 'otro'];

export async function renderMailView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  const draw = async () => {
    const [plantillas, firmas, envios] = await Promise.all([
      api('/api/mail/plantillas').catch(() => []),
      api('/api/mail/firmas').catch(() => []),
      api('/api/mail/envios').catch(() => []),
    ]);
    const aReintentar = envios.filter(e => Number(e.pendiente_reintento) === 1).length;

    const abrirEditorPlantilla = (plantilla = null) => {
      let editor = null;
      createModal({
        title: plantilla ? `Editar plantilla · ${plantilla.nombre}` : 'Nueva plantilla de correo',
        size: 'lg',
        bodyHtml: `
          <form id="form-mail-plantilla" class="form-grid">
            <label><span>Nombre *</span><input type="text" name="nombre" required value="${esc(plantilla?.nombre || '')}" placeholder="Ej: Bienvenida a clientes" /></label>
            <label><span>Categoría</span>
              <select name="categoria">
                ${CATEGORIAS_MAIL.map(cat => `<option value="${cat}" ${(plantilla?.categoria || 'general') === cat ? 'selected' : ''}>${esc(cat)}</option>`).join('')}
              </select>
            </label>
            <label class="full"><span>Asunto *</span><input type="text" name="asunto" required value="${esc(plantilla?.asunto || '')}" placeholder="Hola {{contacto.nombre}}" /></label>
            <label><span>Firma</span>
              <select name="firma_id">
                <option value="">Automática (predeterminada)</option>
                ${(firmas || []).map(f => `<option value="${f.id}" ${String(plantilla?.firma_id || '') === String(f.id) ? 'selected' : ''}>${esc(f.nombre)}${Number(f.es_default) === 1 ? ' (predeterminada)' : ''}</option>`).join('')}
              </select>
            </label>
            <label><span>Activa</span><input type="checkbox" name="activo" ${Number(plantilla?.activo ?? 1) === 1 ? 'checked' : ''} /></label>
            <div class="full">
              <span class="muted text-sm">Cuerpo (insertá variables como {{contacto.nombre}} con el menú “Variable…”)</span>
              <div id="mail-plantilla-editor" class="mt-sm"></div>
            </div>
          </form>
        `,
        footerHtml: `
          <div class="actions">
            <button type="button" class="btn" data-ve-cancel>Cancelar</button>
            <button type="submit" form="form-mail-plantilla" class="btn btn-primary">Guardar plantilla</button>
          </div>
        `,
        onMount: (el, cleanup) => {
          editor = mountRichEditor(el.querySelector('#mail-plantilla-editor'), {
            value: plantilla?.cuerpo_html || '',
            placeholder: 'Escribí el cuerpo de la plantilla...',
            variables: MAIL_VARIABLES,
          });
          el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
          el.querySelector('input[name="nombre"]')?.focus();
          el.querySelector('#form-mail-plantilla')?.addEventListener('submit', async (ev) => {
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
              if (plantilla?.id) {
                await api(`/api/mail/plantillas/${plantilla.id}`, { method: 'PUT', body: JSON.stringify(payload) });
                toast('Plantilla actualizada');
              } else {
                await api('/api/mail/plantillas', { method: 'POST', body: JSON.stringify(payload) });
                toast('Plantilla creada');
              }
              cleanup();
              await draw();
            } catch (err) {
              toast(err.message, true);
            }
          });
        },
      });
    };

    const abrirEditorFirma = (firma = null) => {
      let editor = null;
      createModal({
        title: firma ? `Editar firma · ${firma.nombre}` : 'Nueva firma de correo',
        size: 'md',
        bodyHtml: `
          <form id="form-mail-firma" class="form-grid">
            <label><span>Nombre *</span><input type="text" name="nombre" required value="${esc(firma?.nombre || '')}" placeholder="Ej: Firma institucional" /></label>
            <label><span>Predeterminada</span><input type="checkbox" name="es_default" ${Number(firma?.es_default) === 1 ? 'checked' : ''} /></label>
            <label><span>Activa</span><input type="checkbox" name="activo" ${Number(firma?.activo ?? 1) === 1 ? 'checked' : ''} /></label>
            <div class="full">
              <span class="muted text-sm">Contenido de la firma (se agrega al final de cada correo)</span>
              <div id="mail-firma-editor" class="mt-sm"></div>
            </div>
          </form>
        `,
        footerHtml: `
          <div class="actions">
            <button type="button" class="btn" data-ve-cancel>Cancelar</button>
            <button type="submit" form="form-mail-firma" class="btn btn-primary">Guardar firma</button>
          </div>
        `,
        onMount: (el, cleanup) => {
          editor = mountRichEditor(el.querySelector('#mail-firma-editor'), {
            value: firma?.contenido_html || '',
            placeholder: 'Saludos cordiales, ...',
            variables: MAIL_VARIABLES,
          });
          el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
          el.querySelector('input[name="nombre"]')?.focus();
          el.querySelector('#form-mail-firma')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const fd = new FormData(ev.target);
            const payload = {
              nombre: String(fd.get('nombre') || '').trim(),
              contenido_html: editor?.getHtml() || '',
              es_default: fd.get('es_default') ? 1 : 0,
              activo: fd.get('activo') ? 1 : 0,
            };
            try {
              if (firma?.id) {
                await api(`/api/mail/firmas/${firma.id}`, { method: 'PUT', body: JSON.stringify(payload) });
                toast('Firma actualizada');
              } else {
                await api('/api/mail/firmas', { method: 'POST', body: JSON.stringify(payload) });
                toast('Firma creada');
              }
              cleanup();
              await draw();
            } catch (err) {
              toast(err.message, true);
            }
          });
        },
      });
    };

    const verEnvio = async (envio) => {
      const detalle = await api(`/api/mail/envios/${envio.id}`).catch(() => envio);
      createModal({
        title: `Correo enviado · ${detalle.asunto || ''}`,
        size: 'lg',
        bodyHtml: `
          <div class="kv-grid mb-md">
            <div><span class="muted">Para</span><strong>${esc(detalle.destinatario_nombre || '')} &lt;${esc(detalle.destinatario_email)}&gt;</strong></div>
            <div><span class="muted">Fecha</span><strong>${detalle.fecha_envio ? fmtDateTime(detalle.fecha_envio) : '-'}</strong></div>
            <div><span class="muted">Estado</span><strong>${esc(detalle.estado)}</strong></div>
            <div><span class="muted">Plantilla</span><strong>${esc(detalle.plantilla_nombre || 'Sin plantilla')}</strong></div>
            <div><span class="muted">Intentos</span><strong>${esc(detalle.intentos || 0)}</strong></div>
            ${Number(detalle.pendiente_reintento) === 1 && detalle.proximo_reintento_at ? `<div><span class="muted">Próximo reintento</span><strong>${fmtDateTime(detalle.proximo_reintento_at)}</strong></div>` : ''}
            ${(detalle.adjuntos || []).length ? `
              <div class="full"><span class="muted">Adjuntos</span><strong>
                ${(detalle.adjuntos || []).map(a => a.adjunto_id
                  ? `<div><a href="/api/adjuntos/${a.adjunto_id}/download" target="_blank" rel="noopener">${esc(a.nombre)}</a> <span class="muted text-sm">${a.origen === 'archivo' ? 'del servidor' : 'nuevo'}</span></div>`
                  : `<div>${esc(a.nombre)} <span class="muted text-sm">(ya no disponible)</span></div>`).join('')}
              </strong></div>
            ` : ''}
            ${detalle.error ? `<div class="full"><span class="muted">Error</span><strong>${esc(detalle.error)}</strong></div>` : ''}
            ${detalle.respuesta_smtp ? `<div class="full"><span class="muted">Respuesta SMTP</span><strong>${esc(detalle.respuesta_smtp)}</strong></div>` : ''}
          </div>
          <div class="muted text-sm mb-sm">Contenido enviado (texto plano)</div>
          <pre class="mail-detail-body">${esc(detalle.cuerpo_texto || '')}</pre>
        `,
        footerHtml: '<button type="button" class="btn btn-secondary" data-modal-close>Cerrar</button>',
        onMount: (el, cleanup) => {
          el.querySelector('[data-modal-close]')?.addEventListener('click', cleanup);
        },
      });
    };

    const borradores = (envios || []).filter(e => e.estado === ESTADOS_MAIL.BORRADOR);
    const enviadosYFallidos = (envios || []).filter(e => e.estado !== ESTADOS_MAIL.BORRADOR);

    mountPageView(root, {
      title: 'Correo',
      subtitle: 'Plantillas, firmas y registro de correos enviados a contactos por SMTP.',
      defaultTab: new URLSearchParams(window.location.search).get('tab') || undefined,
      actions: [
        { label: '+ Nueva plantilla', onClick: () => abrirEditorPlantilla() },
        { label: '+ Nuevo correo', href: '/configuracion/correo/nuevo', primary: true },
      ],
      kpis: [
        { label: 'Plantillas activas', value: String((plantillas || []).filter(p => Number(p.activo) !== 0).length) },
        { label: 'Firmas', value: String((firmas || []).length) },
        { label: 'Correos enviados', value: String(envios.filter(e => e.estado === 'Enviado').length), tone: 'ok' },
        { label: 'Borradores', value: String(borradores.length), tone: borradores.length ? 'warn' : 'default', href: '/configuracion/correo?tab=borradores' },
        { label: 'A reintentar', value: String(aReintentar), tone: aReintentar ? 'warn' : '' },
      ],
      tabs: [
        {
          id: 'plantillas',
          label: 'Plantillas',
          badge: (plantillas || []).length,
          html: '<div class="card"><div id="mail-plantillas-table"></div></div>',
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#mail-plantillas-table'), {
              tableKey: 'mail_plantillas',
              emptyText: 'Sin plantillas cargadas. Creá la primera con “+ Nueva plantilla”.',
              rows: plantillas || [],
              columns: [
                { key: 'nombre', label: 'Nombre', render: (p) => `${esc(p.nombre)}${Number(p.activo) === 0 ? ' <span class="badge badge-muted">Inactiva</span>' : ''}` },
                { key: 'categoria', label: 'Categoría', render: (p) => esc(p.categoria || 'general') },
                { key: 'asunto', label: 'Asunto', render: (p) => esc(p.asunto || '-') },
                { key: 'firma_nombre', label: 'Firma', render: (p) => esc(p.firma_nombre || 'Predeterminada') },
                {
                  key: 'acciones',
                  label: '',
                  align: 'right',
                  render: (p) => `
                    <div class="actions">
                      ${renderActionBtn({ icon: 'send', title: 'Enviar con esta plantilla', attrs: { 'data-mail-send': p.id } })}
                      ${renderActionBtn({ icon: 'edit', title: 'Editar plantilla', attrs: { 'data-mail-plantilla-edit': p.id } })}
                      ${renderActionBtn({ icon: 'delete', title: 'Eliminar plantilla', variant: 'danger', attrs: { 'data-mail-plantilla-del': p.id } })}
                    </div>
                  `,
                },
              ],
            });
            panel.querySelectorAll('[data-mail-send]').forEach(btn => btn.addEventListener('click', (e) => {
              e.stopPropagation();
              openMailComposeModal({ plantillaId: Number(btn.dataset.mailSend) });
            }));
            panel.querySelectorAll('[data-mail-plantilla-edit]').forEach(btn => btn.addEventListener('click', (e) => {
              e.stopPropagation();
              const p = (plantillas || []).find(x => String(x.id) === btn.dataset.mailPlantillaEdit);
              if (p) abrirEditorPlantilla(p);
            }));
            panel.querySelectorAll('[data-mail-plantilla-del]').forEach(btn => btn.addEventListener('click', async (e) => {
              e.stopPropagation();
              if (!(await showConfirmModal('¿Eliminar esta plantilla? Los correos ya enviados conservan su contenido en el registro.'))) return;
              try {
                await api(`/api/mail/plantillas/${btn.dataset.mailPlantillaDel}`, { method: 'DELETE' });
                toast('Plantilla eliminada');
                await draw();
              } catch (err) { toast(err.message, true); }
            }));
          },
        },
        {
          id: 'firmas',
          label: 'Firmas',
          badge: (firmas || []).length,
          html: `
            <div class="card">
              <div class="card-header">
                <h2>Firmas de correo</h2>
                <div class="actions"><button type="button" class="btn btn-primary" id="btn-mail-nueva-firma">+ Nueva firma</button></div>
              </div>
              <div id="mail-firmas-table"></div>
            </div>
          `,
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#mail-firmas-table'), {
              tableKey: 'mail_firmas',
              emptyText: 'Sin firmas cargadas.',
              rows: firmas || [],
              columns: [
                { key: 'nombre', label: 'Nombre', render: (f) => `${esc(f.nombre)}${Number(f.es_default) === 1 ? ' <span class="badge badge-ok">Predeterminada</span>' : ''}${Number(f.activo) === 0 ? ' <span class="badge badge-muted">Inactiva</span>' : ''}` },
                {
                  key: 'acciones',
                  label: '',
                  align: 'right',
                  render: (f) => `
                    <div class="actions">
                      ${renderActionBtn({ icon: 'edit', title: 'Editar firma', attrs: { 'data-mail-firma-edit': f.id } })}
                      ${renderActionBtn({ icon: 'delete', title: 'Eliminar firma', variant: 'danger', attrs: { 'data-mail-firma-del': f.id } })}
                    </div>
                  `,
                },
              ],
            });
            panel.querySelector('#btn-mail-nueva-firma')?.addEventListener('click', () => abrirEditorFirma());
            panel.querySelectorAll('[data-mail-firma-edit]').forEach(btn => btn.addEventListener('click', (e) => {
              e.stopPropagation();
              const f = (firmas || []).find(x => String(x.id) === btn.dataset.mailFirmaEdit);
              if (f) abrirEditorFirma(f);
            }));
            panel.querySelectorAll('[data-mail-firma-del]').forEach(btn => btn.addEventListener('click', async (e) => {
              e.stopPropagation();
              if (!(await showConfirmModal('¿Eliminar esta firma?'))) return;
              try {
                await api(`/api/mail/firmas/${btn.dataset.mailFirmaDel}`, { method: 'DELETE' });
                toast('Firma eliminada');
                await draw();
              } catch (err) { toast(err.message, true); }
            }));
          },
        },
        {
          id: 'enviados',
          label: 'Enviados',
          badge: enviadosYFallidos.length,
          html: `
            <div class="card">
              <div id="mail-envios-filters"></div>
              <div id="mail-envios-table"></div>
            </div>
          `,
          onMount: (panel) => {
            const filtros = { estado: '', q: '' };
            const dibujarEnvios = () => {
              const filas = enviadosYFallidos.filter(e =>
                (!filtros.estado || e.estado === filtros.estado)
                && (!filtros.q || `${e.destinatario_email} ${e.destinatario_nombre} ${e.asunto} ${e.contacto_nombre}`.toLowerCase().includes(filtros.q.toLowerCase())));
              renderDataTable(panel.querySelector('#mail-envios-table'), {
                tableKey: 'mail_envios',
                emptyText: 'Todavía no se envió ningún correo.',
                rows: filas,
                columns: [
                  { key: 'fecha_envio', label: 'Fecha', render: (e) => (e.fecha_envio ? fmtDateTime(e.fecha_envio) : '-') },
                  { key: 'destinatario_email', label: 'Destinatario', render: (e) => `<div><strong>${esc(e.destinatario_nombre || e.contacto_nombre || '')}</strong><div class="muted text-sm">${esc(e.destinatario_email)}</div></div>` },
                  { key: 'asunto', label: 'Asunto', render: (e) => esc(e.asunto || '-') },
                  { key: 'plantilla_nombre', label: 'Plantilla', render: (e) => esc(e.plantilla_nombre || '—') },
                  {
                    key: 'estado',
                    label: 'Estado',
                    render: (e) => `<span class="badge ${e.estado === 'Enviado' ? 'badge-ok' : 'badge-danger'}">${esc(e.estado)}</span>${Number(e.pendiente_reintento) === 1 ? `<div class="muted text-sm">A reintentar · intento ${esc(e.intentos || 1)}${e.proximo_reintento_at ? ` · ${fmtDateTime(e.proximo_reintento_at)}` : ''}</div>` : ''}`,
                  },
                  {
                    key: 'acciones',
                    label: '',
                    align: 'right',
                    render: (e) => `
                      <div class="actions">
                        ${e.estado === 'Fallido' ? renderActionBtn({ icon: 'send', title: 'Reintentar envío', variant: 'primary', attrs: { 'data-mail-reintentar': e.id } }) : ''}
                        ${renderActionBtn({ icon: 'view', title: 'Ver correo enviado', attrs: { 'data-mail-ver-envio': e.id } })}
                      </div>
                    `,
                  },
                ],
              });
              panel.querySelectorAll('[data-mail-ver-envio]').forEach(btn => btn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                const envio = (envios || []).find(x => String(x.id) === btn.dataset.mailVerEnvio);
                if (envio) verEnvio(envio);
              }));
              panel.querySelectorAll('[data-mail-reintentar]').forEach(btn => btn.addEventListener('click', async (ev) => {
                ev.stopPropagation();
                btn.disabled = true;
                try {
                  await api(`/api/mail/envios/${btn.dataset.mailReintentar}/reintentar`, { method: 'POST', body: JSON.stringify({}) });
                  toast('Correo reenviado correctamente');
                } catch (err) {
                  toast(err.message, true);
                }
                await draw();
              }));
            };
            renderFilterBar(panel.querySelector('#mail-envios-filters'), {
              fields: [
                {
                  key: 'estado',
                  label: 'Estado',
                  type: 'select',
                  value: '',
                  options: [
                    { value: '', label: 'Todos' },
                    { value: 'Enviado', label: 'Enviados' },
                    { value: 'Fallido', label: 'Fallidos' },
                  ],
                },
                { key: 'q', label: 'Buscar', type: 'text', value: '', placeholder: 'Email, nombre o asunto...' },
              ],
              onChange: (vals) => {
                Object.assign(filtros, vals);
                dibujarEnvios();
              },
            });
            dibujarEnvios();
          },
        },
        {
          id: 'borradores',
          label: 'Borradores',
          badge: borradores.length,
          html: '<div class="card"><div id="mail-borradores-table"></div></div>',
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#mail-borradores-table'), {
              tableKey: 'mail_borradores',
              emptyText: 'No hay borradores guardados. Los correos que dejaste a medio escribir aparecen acá.',
              rows: borradores,
              columns: [
                { key: 'destinatario_email', label: 'Para', render: (e) => `<div><strong>${esc(e.destinatario_nombre || e.contacto_nombre || '')}</strong><div class="muted text-sm">${esc(e.destinatario_email || '(sin destino)')}</div></div>` },
                { key: 'asunto', label: 'Asunto', render: (e) => esc(e.asunto || '(sin asunto)') },
                { key: 'plantilla_nombre', label: 'Plantilla', render: (e) => esc(e.plantilla_nombre || '—') },
                { key: 'adjuntos', label: 'Adjuntos', align: 'right', render: (e) => esc(String((e.adjuntos || []).length)) },
                {
                  key: 'acciones',
                  label: '',
                  align: 'right',
                  render: (e) => `
                    <div class="actions">
                      ${renderActionBtn({ icon: 'send', title: 'Enviar borrador', variant: 'primary', attrs: { 'data-mail-borrador-enviar': e.id } })}
                      ${renderActionBtn({ icon: 'edit', title: 'Abrir borrador', href: `/configuracion/correo/borrador/${e.id}` })}
                      ${renderActionBtn({ icon: 'delete', title: 'Eliminar borrador', variant: 'danger', attrs: { 'data-mail-borrador-del': e.id } })}
                    </div>
                  `,
                },
              ],
            });
            panel.querySelectorAll('[data-mail-borrador-enviar]').forEach(btn => btn.addEventListener('click', async (ev) => {
              ev.stopPropagation();
              btn.disabled = true;
              try {
                const res = await api(`/api/mail/borradores/${btn.dataset.mailBorradorEnviar}/enviar`, { method: 'POST', body: JSON.stringify({}) });
                toast(`Correo enviado a ${res.destinatario_email || 'destinatario'}`);
                await draw();
              } catch (err) {
                toast(err.message, true);
                await draw();
              }
            }));
            panel.querySelectorAll('[data-mail-borrador-del]').forEach(btn => btn.addEventListener('click', async (ev) => {
              ev.stopPropagation();
              if (!(await showConfirmModal('¿Eliminar este borrador?'))) return;
              try {
                await api(`/api/mail/envios/${btn.dataset.mailBorradorDel}`, { method: 'DELETE' });
                toast('Borrador eliminado');
                await draw();
              } catch (err) { toast(err.message, true); }
            }));
          },
        },
      ],
    });
  };

  await draw();

}
