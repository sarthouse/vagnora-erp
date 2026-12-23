import { api, toast } from '../../../lib/api.js';
import { ESTADOS_CONTRATO_COMERCIAL } from '../../../lib/ssotConstants.js';
import { esc, fmtDate, fmtMoney, renderActionBtn } from '../../../lib/format.js';
import { mountRichEditor } from '../../../lib/engine/richEditorEngine.js';
import { navigate } from '../../../router.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { renderMetaPanel } from '../../../lib/metaPanel.js';
import { mountPageView, renderDataTable, createModal, showConfirmModal } from '../../../lib/engine/index.js';
import { openFirmaModal } from '../components/firmaModal.js';

const TIPOS_CONTRATO = [
  { value: 'venta_servicios', label: 'Venta de Servicios' },
  { value: 'suministro_compra', label: 'Suministro / Compra' },
  { value: 'fazon_taller', label: 'Fazón / Taller' },
  { value: 'confidencialidad', label: 'Confidencialidad' },
  { value: 'acuerdo_marco', label: 'Acuerdo Marco' },
];

const VARIABLES_CONTRATO = [
  { key: 'cliente.razon_social', label: 'Cliente · Razón Social' },
  { key: 'cliente.cuit', label: 'Cliente · CUIT' },
  { key: 'cliente.direccion', label: 'Cliente · Dirección' },
  { key: 'empresa.razon_social', label: 'Nuestra Empresa · Razón Social' },
  { key: 'empresa.cuit', label: 'Nuestra Empresa · CUIT' },
  { key: 'contrato.numero', label: 'Contrato · Número' },
  { key: 'contrato.monto_total', label: 'Contrato · Monto Total' },
  { key: 'contrato.fecha_inicio', label: 'Contrato · Inicio' },
  { key: 'contrato.fecha_fin', label: 'Contrato · Fin' },
  { key: 'fecha_hoy', label: 'Fecha de Hoy' },
];

const ESTADO_BADGE = {
  [ESTADOS_CONTRATO_COMERCIAL.BORRADOR]: 'badge-muted',
  [ESTADOS_CONTRATO_COMERCIAL.EN_REVISION]: 'badge-info',
  [ESTADOS_CONTRATO_COMERCIAL.PENDIENTE_FIRMA]: 'badge-warn',
  [ESTADOS_CONTRATO_COMERCIAL.VIGENTE]: 'badge-ok',
  [ESTADOS_CONTRATO_COMERCIAL.POR_VENCER]: 'badge-warn',
  [ESTADOS_CONTRATO_COMERCIAL.VENCIDO]: 'badge-danger',
  [ESTADOS_CONTRATO_COMERCIAL.RESCINDIDO]: 'badge-danger',
};

export async function renderContratosView() {
  const root = document.getElementById('app-view');
  const [contactos, proyectos, carpetas] = await Promise.all([
    api('/api/contactos?limit=200').catch(() => []),
    api('/api/proyectos').catch(() => []),
    api('/api/carpetas').catch(() => []),
  ]);

  const draw = async () => {
    const [contratos, plantillas, clausulas] = await Promise.all([
      api('/api/contratos').catch(() => []),
      api('/api/plantillas-doc').catch(() => []),
      api('/api/clausulas').catch(() => []),
    ]);

    const openClausulaModal = (cl = null) => {
      const isEdit = Boolean(cl?.id);
      let editor = null;
      createModal({
        title: isEdit ? `Editar Cláusula · ${cl.titulo}` : 'Nueva Cláusula',
        size: 'lg',
        bodyHtml: `
          <form id="form-clausula" class="form-grid">
            <label>
              <span>Título *</span>
              <input type="text" name="titulo" required value="${esc(cl?.titulo || '')}" />
            </label>
            <label>
              <span>Categoría</span>
              <select name="categoria">
                ${['comercial', 'confidencialidad', 'servicios', 'garantia', 'penalidades', 'laboral'].map(c => `<option value="${c}" ${(cl?.categoria || 'comercial') === c ? 'selected' : ''}>${c}</option>`).join('')}
              </select>
            </label>
            <div class="full">
              <span class="field-title">Texto de la cláusula</span>
              <div id="cl-editor"></div>
            </div>
          </form>
        `,
        footerHtml: `
          <div class="actions">
            <button type="button" class="btn" data-ve-cancel>Cancelar</button>
            <button type="submit" form="form-clausula" class="btn btn-primary">Guardar Cláusula</button>
          </div>
        `,
        onMount: (el, cleanup) => {
          editor = mountRichEditor(el.querySelector('#cl-editor'), { value: cl?.contenido_html || '', variables: VARIABLES_CONTRATO });
          el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
          el.querySelector('#form-clausula')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const payload = { titulo: fd.get('titulo'), categoria: fd.get('categoria'), contenido_html: editor.getHtml() };
            try {
              if (isEdit) await api(`/api/clausulas/${cl.id}`, { method: 'PUT', body: JSON.stringify(payload) });
              else await api('/api/clausulas', { method: 'POST', body: JSON.stringify(payload) });
              toast('Cláusula guardada');
              cleanup();
              await draw();
            } catch (err) { toast(err.message, true); }
          });
        },
      });
    };

    const openPlantillaModal = (pl = null) => {
      const isEdit = Boolean(pl?.id);
      const selCl = new Set(pl?.clausulas_ids || []);
      let editor = null;
      createModal({
        title: isEdit ? `Editar Plantilla · ${pl.nombre}` : 'Nueva Plantilla de Documento',
        size: 'xl',
        bodyHtml: `
          <form id="form-plantilla-doc" class="form-grid">
            <label>
              <span>Nombre *</span>
              <input type="text" name="nombre" required value="${esc(pl?.nombre || '')}" />
            </label>
            <label>
              <span>Tipo de documento</span>
              <select name="tipo_documento">
                ${['contrato', 'anexo', 'informe', 'acta'].map(t => `<option value="${t}" ${(pl?.tipo_documento || 'contrato') === t ? 'selected' : ''}>${t}</option>`).join('')}
              </select>
            </label>
            <div class="full">
              <span class="field-title">Cláusulas incluidas</span>
              <div class="ve-checkbox-grid">
                ${clausulas.map(c => `<label><input type="checkbox" name="clausula" value="${c.id}" ${selCl.has(c.id) ? 'checked' : ''} /> <span>${esc(c.titulo)}</span></label>`).join('') || '<span class="muted">Sin cláusulas creadas todavía.</span>'}
              </div>
            </div>
            <div class="full">
              <span class="field-title">Encabezado / Cuerpo base</span>
              <div id="pl-editor"></div>
            </div>
          </form>
        `,
        footerHtml: `
          <div class="actions">
            <button type="button" class="btn" data-ve-cancel>Cancelar</button>
            <button type="submit" form="form-plantilla-doc" class="btn btn-primary">Guardar Plantilla</button>
          </div>
        `,
        onMount: (el, cleanup) => {
          editor = mountRichEditor(el.querySelector('#pl-editor'), { value: pl?.cuerpo_html || '', variables: VARIABLES_CONTRATO });
          el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
          el.querySelector('#form-plantilla-doc')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const clausulas_ids = Array.from(el.querySelectorAll('input[name="clausula"]:checked')).map(c => Number(c.value));
            const payload = { nombre: fd.get('nombre'), tipo_documento: fd.get('tipo_documento'), cuerpo_html: editor.getHtml(), clausulas_ids };
            try {
              if (isEdit) await api(`/api/plantillas-doc/${pl.id}`, { method: 'PUT', body: JSON.stringify(payload) });
              else await api('/api/plantillas-doc', { method: 'POST', body: JSON.stringify(payload) });
              toast('Plantilla guardada');
              cleanup();
              await draw();
            } catch (err) { toast(err.message, true); }
          });
        },
      });
    };

    const openContratoModal = (ctr = null) => {
      const isEdit = Boolean(ctr?.id);
      let editor = null;
      createModal({
        title: isEdit ? `${ctr.numero} · ${ctr.titulo}` : 'Nuevo Contrato Comercial',
        size: 'xl',
        bodyHtml: `
          <div class="ve-detail-grid ${isEdit ? 'has-sidebar' : ''}">
            <form id="form-contrato-modal" class="form-grid ve-detail-main">
            <label class="full">
              <span>Título *</span>
              <input type="text" name="titulo" required value="${esc(ctr?.titulo || '')}" />
            </label>
            <label>
              <span>Tipo</span>
              <select name="tipo">
                ${TIPOS_CONTRATO.map(t => `<option value="${t.value}" ${(ctr?.tipo || 'venta_servicios') === t.value ? 'selected' : ''}>${t.label}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Estado</span>
              <select name="estado" ${isEdit ? '' : 'disabled'}>
                ${Object.values(ESTADOS_CONTRATO_COMERCIAL).map(e => `<option value="${e}" ${(ctr?.estado || ESTADOS_CONTRATO_COMERCIAL.BORRADOR) === e ? 'selected' : ''}>${e}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Cliente / Contraparte</span>
              <select name="contacto_id">
                <option value="">-- Seleccionar --</option>
                ${(Array.isArray(contactos) ? contactos : []).map(c => `<option value="${c.id}" ${String(ctr?.contacto_id || '') === String(c.id) ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Plantilla base</span>
              <select name="plantilla_id">
                <option value="">-- Redacción libre --</option>
                ${plantillas.map(p => `<option value="${p.id}" ${String(ctr?.plantilla_id || '') === String(p.id) ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Expediente / Carpeta</span>
              <select name="carpeta_id">
                <option value="">-- Sin expediente --</option>
                ${carpetas.map(c => `<option value="${c.id}" ${String(ctr?.carpeta_id || '') === String(c.id) ? 'selected' : ''}>${esc(c.codigo ? `${c.codigo} · ` : '')}${esc(c.nombre)}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Proyecto</span>
              <select name="proyecto_id">
                <option value="">-- Sin proyecto --</option>
                ${proyectos.map(p => `<option value="${p.id}" ${String(ctr?.proyecto_id || '') === String(p.id) ? 'selected' : ''}>${esc(p.codigo)} · ${esc(p.nombre)}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Fecha Inicio</span>
              <input type="date" name="fecha_inicio" value="${esc(ctr?.fecha_inicio || '')}" />
            </label>
            <label>
              <span>Fecha Fin</span>
              <input type="date" name="fecha_fin" value="${esc(ctr?.fecha_fin || '')}" />
            </label>
            <label>
              <span>Monto Total ($)</span>
              <input type="number" step="0.01" min="0" name="monto_total" value="${esc(ctr?.monto_total ?? 0)}" />
            </label>
            <label>
              <span>Días de preaviso</span>
              <input type="number" min="0" name="dias_preaviso" value="${esc(ctr?.dias_preaviso ?? 30)}" />
            </label>
            <div class="full">
              <div class="card-header">
                <span class="field-title">Texto del Contrato</span>
                <button type="button" class="btn btn-sm" id="btn-ctr-ensamblar">Armar desde Plantilla</button>
              </div>
              <div id="ctr-editor"></div>
            </div>
            </form>
            ${isEdit ? '<aside class="ve-detail-sidebar" id="ctr-meta-panel"></aside>' : ''}
          </div>
        `,
        footerHtml: `
          <div class="sx-dc0d28">
            <div class="actions">
              ${isEdit ? '<button type="button" id="btn-ctr-firmas" class="btn">Firmar / Firmas</button>' : ''}
              ${isEdit ? '<button type="button" id="btn-ctr-pdf" class="btn">Exportar PDF</button>' : ''}
              ${isEdit && ctr.contacto_id && ctr.monto_total > 0 ? '<button type="button" id="btn-ctr-facturar" class="btn">Generar Borrador Venta</button>' : ''}
            </div>
            <div class="actions">
              <button type="button" class="btn" data-ve-cancel>Cancelar</button>
              <button type="submit" form="form-contrato-modal" class="btn btn-primary">${isEdit ? 'Guardar Contrato' : 'Crear Contrato'}</button>
            </div>
          </div>
        `,
        onMount: (el, cleanup) => {
          editor = mountRichEditor(el.querySelector('#ctr-editor'), { value: ctr?.documento_html || '', variables: VARIABLES_CONTRATO });
          el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);

          el.querySelector('#btn-ctr-ensamblar')?.addEventListener('click', async () => {
            const fd = new FormData(el.querySelector('#form-contrato-modal'));
            const pltId = fd.get('plantilla_id');
            if (!pltId) { toast('Elegí una plantilla base primero', true); return; }
            const res = await api('/api/plantillas-doc/ensamblar', {
              method: 'POST',
              body: JSON.stringify({
                plantilla_id: Number(pltId),
                contacto_id: fd.get('contacto_id') ? Number(fd.get('contacto_id')) : null,
                contrato: { numero: ctr?.numero || 'BORRADOR', titulo: fd.get('titulo'), monto_total: fd.get('monto_total'), fecha_inicio: fd.get('fecha_inicio'), fecha_fin: fd.get('fecha_fin') },
              }),
            });
            editor.setHtml(res.html);
            toast('Contrato armado con datos del cliente y empresa');
          });

          el.querySelector('#btn-ctr-firmas')?.addEventListener('click', () => {
            openFirmaModal({ entidadTipo: 'contrato', entidadId: ctr.id, titulo: `${ctr.numero} · ${ctr.titulo}` });
          });
          if (isEdit) {
            renderMetaPanel(el.querySelector('#ctr-meta-panel'), {
              entidadTipo: 'contrato',
              entidadId: ctr.id,
              titulo: `${ctr.numero} · ${ctr.titulo}`,
              record: ctr,
              compacto: true,
            });
          }
          el.querySelector('#btn-ctr-pdf')?.addEventListener('click', () => {
            openPdfFromGetEndpoint(`/api/print/contrato/${ctr.id}/pdf`);
          });
          el.querySelector('#btn-ctr-facturar')?.addEventListener('click', async () => {
            try {
              const res = await api(`/api/contratos/${ctr.id}/facturar`, { method: 'POST', body: '{}' });
              toast(`Borrador de venta #${res.venta_id} creado`);
            } catch (err) { toast(err.message, true); }
          });

          el.querySelector('#form-contrato-modal')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            const payload = {
              titulo: fd.get('titulo'),
              tipo: fd.get('tipo'),
              contacto_id: fd.get('contacto_id') ? Number(fd.get('contacto_id')) : null,
              plantilla_id: fd.get('plantilla_id') ? Number(fd.get('plantilla_id')) : null,
              carpeta_id: fd.get('carpeta_id') ? Number(fd.get('carpeta_id')) : null,
              proyecto_id: fd.get('proyecto_id') ? Number(fd.get('proyecto_id')) : null,
              fecha_inicio: fd.get('fecha_inicio') || '',
              fecha_fin: fd.get('fecha_fin') || '',
              monto_total: Number(fd.get('monto_total') || 0),
              dias_preaviso: Number(fd.get('dias_preaviso') || 30),
              documento_html: editor.getHtml(),
            };
            if (isEdit) payload.estado = fd.get('estado');
            try {
              if (isEdit) await api(`/api/contratos/${ctr.id}`, { method: 'PUT', body: JSON.stringify(payload) });
              else await api('/api/contratos', { method: 'POST', body: JSON.stringify(payload) });
              toast(isEdit ? 'Contrato actualizado' : 'Contrato creado');
              cleanup();
              await draw();
            } catch (err) { toast(err.message, true); }
          });
        },
      });
    };

    mountPageView(root, {
      title: 'Contratos, Plantillas y Cláusulas',
      subtitle: 'Armado automático de contratos comerciales, control de vencimientos y firma electrónica.',
      actions: [
        {
          label: 'Revisar Vencimientos',
          onClick: async () => {
            const res = await api('/api/contratos/alertas-vencimiento', { method: 'POST', body: '{}' });
            toast(`Revisados: ${res.alertas?.length || 0} contrato(s) próximos a vencer o vencidos`);
            await draw();
          },
        },
        { label: '+ Nuevo Contrato', primary: true, href: '/proyectos/contratos/nuevo' },
      ],
      tabs: [
        {
          id: 'contratos',
          label: 'Contratos',
          badge: contratos.length,
          html: '<div class="card"><div id="ctr-table"></div></div>',
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#ctr-table'), {
              tableKey: 'proyecto_contratos',
              emptyText: 'Sin contratos registrados.',
              rows: contratos,
              onRowClick: (c) => navigate(`/proyectos/contratos/${c.id}`),
              columns: [
                { key: 'numero', label: 'Número', render: (c) => `<a href="/proyectos/contratos/${c.id}" data-link class="link-primary">${esc(c.numero)}</a>` },
                { key: 'titulo', label: 'Contrato', render: (c) => `<a href="/proyectos/contratos/${c.id}" data-link class="link-primary"><strong>${esc(c.titulo)}</strong></a>${c.contacto_nombre ? `<div class="muted">${esc(c.contacto_nombre)}</div>` : ''}` },
                { key: 'estado', label: 'Estado', render: (c) => `<span class="badge ${ESTADO_BADGE[c.estado] || 'badge-muted'}">${esc(c.estado)}</span>` },
                { key: 'fecha_fin', label: 'Vence', render: (c) => (c.fecha_fin ? fmtDate(c.fecha_fin) : '-') },
                { key: 'monto_total', label: 'Monto', align: 'right', render: (c) => fmtMoney(c.monto_total || 0) },
                {
                  key: 'acciones',
                  label: '',
                  align: 'right',
                  render: (c) => `
                    <div class="actions">
                      ${renderActionBtn({ icon: 'edit', title: 'Editar', attrs: { 'data-ctr-edit': c.id } })}
                      ${renderActionBtn({ icon: 'pdf', title: 'PDF', attrs: { 'data-ctr-pdf': c.id } })}
                      ${c.estado === ESTADOS_CONTRATO_COMERCIAL.BORRADOR ? renderActionBtn({ icon: 'delete', title: 'Eliminar', variant: 'danger', attrs: { 'data-ctr-del': c.id } }) : ''}
                    </div>
                  `,
                },
              ],
            });
            panel.querySelectorAll('[data-ctr-edit]').forEach(b => b.addEventListener('click', (e) => {
              e.stopPropagation();
              navigate(`/proyectos/contratos/${b.dataset.ctrEdit}`);
            }));
            panel.querySelectorAll('[data-ctr-pdf]').forEach(b => b.addEventListener('click', (e) => {
              e.stopPropagation();
              openPdfFromGetEndpoint(`/api/print/contrato/${b.dataset.ctrPdf}/pdf`);
            }));
            panel.querySelectorAll('[data-ctr-del]').forEach(b => b.addEventListener('click', async (e) => {
              e.stopPropagation();
              if (!(await showConfirmModal('¿Eliminar este contrato en borrador?'))) return;
              await api(`/api/contratos/${b.dataset.ctrDel}`, { method: 'DELETE' });
              toast('Contrato eliminado');
              await draw();
            }));
          },
        },
        {
          id: 'plantillas',
          label: 'Plantillas',
          badge: plantillas.length,
          html: '<div class="card"><div class="card-header"><h2>Plantillas de Documentos</h2><button type="button" class="btn btn-sm btn-primary" id="btn-nueva-pl">+ Nueva Plantilla</button></div><div id="pl-table"></div></div>',
          onMount: (panel) => {
            panel.querySelector('#btn-nueva-pl')?.addEventListener('click', () => navigate('/proyectos/plantillas/nuevo'));
            renderDataTable(panel.querySelector('#pl-table'), {
              tableKey: 'proyecto_plantillas_doc',
              emptyText: 'Sin plantillas.',
              rows: plantillas,
              onRowClick: (p) => navigate(`/proyectos/plantillas/${p.id}`),
              columns: [
                { key: 'nombre', label: 'Nombre', render: (p) => `<a href="/proyectos/plantillas/${p.id}" data-link class="link-primary">${esc(p.nombre)}</a>` },
                { key: 'tipo_documento', label: 'Tipo' },
                { key: 'clausulas_ids', label: 'Cláusulas', align: 'right', render: (p) => String(p.clausulas_ids?.length || 0) },
                {
                  key: 'acciones',
                  label: '',
                  align: 'right',
                  render: (p) => renderActionBtn({ icon: 'delete', title: 'Eliminar', variant: 'danger', attrs: { 'data-pl-del': p.id } }),
                },
              ],
            });
            panel.querySelectorAll('[data-pl-del]').forEach(b => b.addEventListener('click', async (e) => {
              e.stopPropagation();
              if (!(await showConfirmModal('¿Eliminar plantilla?'))) return;
              await api(`/api/plantillas-doc/${b.dataset.plDel}`, { method: 'DELETE' });
              await draw();
            }));
          },
        },
        {
          id: 'clausulas',
          label: 'Cláusulas',
          badge: clausulas.length,
          html: '<div class="card"><div class="card-header"><h2>Biblioteca de Cláusulas</h2><button type="button" class="btn btn-sm btn-primary" id="btn-nueva-cl">+ Nueva Cláusula</button></div><div id="cl-table"></div></div>',
          onMount: (panel) => {
            panel.querySelector('#btn-nueva-cl')?.addEventListener('click', () => navigate('/proyectos/clausulas/nuevo'));
            renderDataTable(panel.querySelector('#cl-table'), {
              tableKey: 'proyecto_clausulas',
              emptyText: 'Sin cláusulas.',
              rows: clausulas,
              onRowClick: (c) => navigate(`/proyectos/clausulas/${c.id}`),
              columns: [
                { key: 'titulo', label: 'Título', render: (c) => `<a href="/proyectos/clausulas/${c.id}" data-link class="link-primary"><strong>${esc(c.titulo)}</strong></a>` },
                { key: 'categoria', label: 'Categoría' },
                {
                  key: 'acciones',
                  label: '',
                  align: 'right',
                  render: (c) => renderActionBtn({ icon: 'delete', title: 'Eliminar', variant: 'danger', attrs: { 'data-cl-del': c.id } }),
                },
              ],
            });
            panel.querySelectorAll('[data-cl-del]').forEach(b => b.addEventListener('click', async (e) => {
              e.stopPropagation();
              if (!(await showConfirmModal('¿Eliminar cláusula?'))) return;
              await api(`/api/clausulas/${b.dataset.clDel}`, { method: 'DELETE' });
              await draw();
            }));
          },
        },
      ],
    });
  };

  await draw();
}
