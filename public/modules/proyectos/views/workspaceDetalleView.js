import { api, apiBlob, toast } from '../../../lib/api.js';
import { esc, renderActionBtn } from '../../../lib/format.js';
import { mdToHtml, htmlToMd } from '../../../lib/markdownLite.js';
import { descargarBlob } from '../../../lib/download.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { mountDetailView, mountRichEditor, mountGoogleSheet, renderDataTable, showConfirmModal } from '../../../lib/engine/index.js';
import { evaluateGrid, indexToColLetters, SUPPORTED_FUNCTIONS, FUNCTION_CATALOG } from '../lib/formulaEngine.js';
import { navigate } from '../../../router.js';

const RESOURCE_CFG = {
  documento: {
    backHref: '/proyectos/documentos',
    backLabel: '← Base de Conocimiento',
    apiBase: '/api/proyecto-documentos',
    titleField: 'titulo',
    htmlField: 'contenido_html',
    defaultTitle: 'Nuevo Documento / Artículo',
    refTipo: 'proyecto_documento',
  },
  hoja: {
    backHref: '/proyectos/hojas',
    backLabel: '← Tablas y Hojas',
    apiBase: '/api/proyecto-hojas',
    titleField: 'nombre',
    defaultTitle: 'Nueva Hoja de Cálculo',
    refTipo: 'proyecto_hoja',
  },
  contrato: {
    backHref: '/proyectos/contratos',
    backLabel: '← Contratos y Plantillas',
    apiBase: '/api/contratos',
    titleField: 'titulo',
    htmlField: 'documento_html',
    defaultTitle: 'Nuevo Contrato',
    refTipo: 'contrato',
  },
  plantilla: {
    backHref: '/proyectos/contratos',
    detailBase: '/proyectos/plantillas',
    backLabel: 'Contratos y Plantillas',
    apiBase: '/api/plantillas-doc',
    titleField: 'nombre',
    htmlField: 'cuerpo_html',
    defaultTitle: 'Nueva Plantilla de Documento',
    refTipo: 'plantilla_doc',
  },
  clausula: {
    backHref: '/proyectos/contratos',
    detailBase: '/proyectos/clausulas',
    backLabel: 'Contratos y Plantillas',
    apiBase: '/api/clausulas',
    titleField: 'titulo',
    htmlField: 'contenido_html',
    defaultTitle: 'Nueva Cláusula',
    refTipo: 'clausula',
  },
  expediente: {
    backHref: '/proyectos/expedientes',
    backLabel: '← Expedientes y Carpetas',
    apiBase: '/api/carpetas',
    titleField: 'nombre',
    defaultTitle: 'Nuevo Expediente / Carpeta',
    refTipo: 'carpeta',
  },
  tarea: {
    backHref: '/tareas',
    backLabel: '← Todas las Tareas',
    apiBase: '/api/tareas',
    titleField: 'titulo',
    htmlField: 'descripcion',
    defaultTitle: 'Nueva Tarea',
    refTipo: 'tarea',
  },
};

export async function renderWorkspaceDetalleView(container, tipo, idParam) {
  const root = container || document.getElementById('app-view');
  const cfg = RESOURCE_CFG[tipo];
  if (!root || !cfg) return;

  const isNew = String(idParam) === 'nuevo';
  const cfEntityMap = {
    documento: 'proyecto_documentos',
    hoja: 'proyecto_hojas',
    contrato: 'contratos',
    expediente: 'carpetas',
    tarea: 'tareas',
  };
  const cfEntity = cfEntityMap[tipo] || '';
  const [item, proyectos, contactos, plantillas, clausulas, cfDefs, responsablesTarea] = await Promise.all([
    isNew ? Promise.resolve({}) : api(`${cfg.apiBase}/${idParam}`),
    api('/api/proyectos').catch(() => []),
    (tipo === 'contrato' || tipo === 'expediente') ? api('/api/contactos?limit=200').catch(() => []) : Promise.resolve([]),
    tipo === 'contrato' ? api('/api/plantillas-doc').catch(() => []) : Promise.resolve([]),
    tipo === 'contrato' ? api('/api/clausulas').catch(() => []) : Promise.resolve([]),
    cfEntity ? api(`/api/custom-fields?entidad=${cfEntity}`).catch(() => []) : Promise.resolve([]),
    tipo === 'tarea' ? api('/api/tareas/responsables').catch(() => []) : Promise.resolve([]),
  ]);

  let editor = null;
  let sheetCtrl = null;
  let sheetRows = Array.isArray(item?.filas) && item.filas.length ? item.filas : [];
  let sheetCols = Array.isArray(item?.columnas) && item.columnas.length ? item.columnas : [];
  let sheetStyles = (item?.estilos && typeof item.estilos === 'object') ? item.estilos : {};

  const title = isNew ? cfg.defaultTitle : (item?.[cfg.titleField] || `${tipo} #${idParam}`);

  const buildPropsHtml = () => {
    const presetProyectoId = isNew ? (new URLSearchParams(window.location.search).get('proyecto_id') || '') : '';
    const selectedPryId = item?.proyecto_id ?? presetProyectoId;
    const pryOpts = `<option value="">-- Sin proyecto --</option>${(proyectos || []).map(p =>
      `<option value="${p.id}" ${Number(selectedPryId) === Number(p.id) ? 'selected' : ''}>${esc(p.nombre)}</option>`,
    ).join('')}`;

    if (tipo === 'documento') {
      return `
        <label class="full"><span>Título *</span><input type="text" name="titulo" required value="${esc(item?.titulo || '')}" placeholder="Título del artículo, guía o informe..." /></label>
        <label><span>Tipo</span><select name="tipo">
          ${['articulo', 'guia', 'minuta', 'informe'].map(t => `<option value="${t}" ${(item?.tipo || 'articulo') === t ? 'selected' : ''}>${t}</option>`).join('')}
        </select></label>
        <label><span>Estado</span><select name="estado">
          ${['Borrador', 'Publicado', 'Archivado'].map(e => `<option value="${e}" ${(item?.estado || 'Borrador') === e ? 'selected' : ''}>${e}</option>`).join('')}
        </select></label>
        <label class="full"><span>Proyecto</span><select name="proyecto_id">${pryOpts}</select></label>
      `;
    }
    if (tipo === 'hoja') {
      return `
        <label><span>Nombre *</span><input type="text" name="nombre" required value="${esc(item?.nombre || '')}" /></label>
        <label><span>Proyecto</span><select name="proyecto_id">${pryOpts}</select></label>
      `;
    }
    if (tipo === 'contrato') {
      const presetCarpetaId = isNew ? (new URLSearchParams(window.location.search).get('carpeta_id') || '') : '';
      const ctoOpts = `<option value="">-- Sin contacto --</option>${(contactos || []).map(c =>
        `<option value="${c.id}" ${Number(item?.contacto_id) === Number(c.id) ? 'selected' : ''}>${esc(c.nombre)}</option>`,
      ).join('')}`;
      return `
        <input type="hidden" name="carpeta_id" value="${esc(item?.carpeta_id ?? presetCarpetaId)}" />
        <label><span>Número *</span><input type="text" name="numero" required value="${esc(item?.numero || `CTR-${Date.now().toString().slice(-5)}`)}" /></label>
        <label><span>Título *</span><input type="text" name="titulo" required value="${esc(item?.titulo || '')}" /></label>
        <label><span>Contacto</span><select name="contacto_id">${ctoOpts}</select></label>
        <label><span>Proyecto</span><select name="proyecto_id">${pryOpts}</select></label>
        <label><span>Fecha Inicio</span><input type="date" name="fecha_inicio" value="${esc(item?.fecha_inicio || '')}" /></label>
        <label><span>Fecha Fin</span><input type="date" name="fecha_fin" value="${esc(item?.fecha_fin || '')}" /></label>
      `;
    }
    if (tipo === 'plantilla') {
      return `
        <label><span>Nombre *</span><input type="text" name="nombre" required value="${esc(item?.nombre || '')}" /></label>
        <label><span>Tipo</span><select name="tipo_documento">
          ${['contrato', 'anexo', 'informe', 'acta'].map(t => `<option value="${t}" ${(item?.tipo_documento || 'contrato') === t ? 'selected' : ''}>${t}</option>`).join('')}
        </select></label>
      `;
    }
    if (tipo === 'clausula') {
      return `
        <label><span>Código</span><input type="text" name="codigo" value="${esc(item?.codigo || '')}" /></label>
        <label><span>Título *</span><input type="text" name="titulo" required value="${esc(item?.titulo || '')}" /></label>
        <label><span>Categoría</span><select name="categoria">
          ${['comercial', 'confidencialidad', 'servicios', 'garantia', 'penalidades', 'laboral'].map(c => `<option value="${c}" ${(item?.categoria || 'comercial') === c ? 'selected' : ''}>${c}</option>`).join('')}
        </select></label>
      `;
    }
    if (tipo === 'expediente') {
      const ctoOpts = `<option value="">-- Sin contacto --</option>${(contactos || []).map(c =>
        `<option value="${c.id}" ${Number(item?.contacto_id) === Number(c.id) ? 'selected' : ''}>${esc(c.nombre)}</option>`,
      ).join('')}`;
      return `
        <label><span>Nombre *</span><input type="text" name="nombre" required value="${esc(item?.nombre || '')}" /></label>
        <label><span>Tipo</span><select name="tipo">
          ${['carpeta', 'expediente'].map(t => `<option value="${t}" ${(item?.tipo || 'expediente') === t ? 'selected' : ''}>${t}</option>`).join('')}
        </select></label>
        <label><span>Estado</span><select name="estado">
          ${['Abierto', 'En Trámite', 'Cerrado', 'Archivado'].map(e => `<option value="${e}" ${(item?.estado || 'Abierto') === e ? 'selected' : ''}>${e}</option>`).join('')}
        </select></label>
        <label><span>Contacto</span><select name="contacto_id">${ctoOpts}</select></label>
        <label><span>Proyecto</span><select name="proyecto_id">${pryOpts}</select></label>
        <label class="full"><span>Descripción</span><textarea name="descripcion" rows="2">${esc(item?.descripcion || '')}</textarea></label>
      `;
    }
    if (tipo === 'tarea') {
      const respOpts = `<option value="">-- Sin asignar --</option>${(responsablesTarea || []).map(u =>
        `<option value="${u.id}" ${Number(item?.responsable_id) === Number(u.id) ? 'selected' : ''}>${esc(u.nombre)}</option>`,
      ).join('')}`;
      return `
        <label class="full"><span>Título *</span><input type="text" name="titulo" required value="${esc(item?.titulo || '')}" /></label>
        <label><span>Estado</span><select name="estado">
          ${['Pendiente', 'En Proceso', 'En Revisión', 'Completada', 'Cancelada'].map(e => `<option value="${e}" ${(item?.estado || 'Pendiente') === e ? 'selected' : ''}>${e}</option>`).join('')}
        </select></label>
        <label><span>Prioridad</span><select name="prioridad">
          ${['Baja', 'Media', 'Alta', 'Urgente'].map(p => `<option value="${p}" ${(item?.prioridad || 'Media') === p ? 'selected' : ''}>${p}</option>`).join('')}
        </select></label>
        <label><span>Responsable</span><select name="responsable_id">${respOpts}</select></label>
        <label><span>Fecha Inicio</span><input type="date" name="fecha_inicio" value="${esc(item?.fecha_inicio || '')}" /></label>
        <label><span>Vencimiento</span><input type="date" name="fecha_vencimiento" value="${esc(item?.fecha_vencimiento || '')}" /></label>
        <label><span>Proyecto</span><select name="proyecto_id">${pryOpts}</select></label>
      `;
    }
    return `
      <label class="full"><span>Título *</span><input type="text" name="titulo" required value="${esc(item?.titulo || '')}" /></label>
    `;
  };

  const actions = [];
  if (tipo === 'hoja') {
    actions.push({
      label: 'Importar Excel',
      variant: 'secondary',
      onClick: () => {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = '.xlsx';
        inp.onchange = async () => {
          const file = inp.files?.[0];
          if (!file) return;
          try {
            const data_base64 = await new Promise((resolve, reject) => {
              const r = new FileReader();
              r.onload = () => resolve(String(r.result || ''));
              r.onerror = () => reject(new Error('No se pudo leer el archivo'));
              r.readAsDataURL(file);
            });
            const res = await api('/api/proyecto-hojas/parse-xlsx', {
              method: 'POST',
              body: JSON.stringify({ data_base64 }),
            });
            const agregadas = sheetCtrl?.addTabs(res.solapas || []) || 0;
            if (agregadas > 0) {
              toast(`${agregadas} solapa(s) agregada(s) desde ${file.name}. Guardá para aplicar los cambios.`);
            } else {
              toast('No se agregaron solapas (máximo 20 por hoja).', true);
            }
          } catch (err) {
            toast(err.message, true);
          }
        };
        inp.click();
      },
    });
  }
  if (!isNew && tipo === 'contrato') {
    actions.push({ label: 'Descargar PDF', variant: 'secondary', onClick: () => openPdfFromGetEndpoint(`/api/print/contrato/${idParam}/pdf`) });
  }
  if (!isNew && tipo === 'documento') {
    actions.push({ label: 'Descargar PDF', variant: 'secondary', onClick: () => openPdfFromGetEndpoint(`/api/print/documento/${idParam}/pdf`) });
  }
  if (!isNew && tipo === 'tarea') {
    const seguidoresTarea = Array.isArray(item?.seguidores) ? item.seguidores : [];
    const yoIdTarea = Number(window.__currentUser?.id || 0);
    const sigoTarea = seguidoresTarea.some((seg) => Number(seg.usuario_id) === yoIdTarea);
    actions.push({
      label: sigoTarea ? `Siguiendo (${seguidoresTarea.length})` : `Seguir tarea${seguidoresTarea.length ? ` (${seguidoresTarea.length})` : ''}`,
      variant: 'secondary',
      onClick: async () => {
        try {
          if (sigoTarea) await api(`/api/tareas/${idParam}/seguir`, { method: 'DELETE' });
          else await api(`/api/tareas/${idParam}/seguir`, { method: 'POST', body: {} });
          toast(sigoTarea ? 'Dejaste de seguir la tarea' : 'Ahora seguís esta tarea');
          await renderWorkspaceDetalleView(root, tipo, idParam);
        } catch (err) {
          toast(err.message || 'No se pudo actualizar el seguimiento', true);
        }
      },
    });
    actions.push({
      label: 'Eliminar tarea',
      variant: 'danger',
      onClick: async () => {
        if (!(await showConfirmModal(`¿Eliminar la tarea "${item?.titulo || ''}"?`))) return;
        try {
          await api(`/api/tareas/${idParam}`, { method: 'DELETE' });
          toast('Tarea eliminada');
          navigate('/tareas');
        } catch (err) {
          toast(err.message || 'No se pudo eliminar la tarea', true);
        }
      },
    });
  }

  let customFieldVals = {};
  try {
    customFieldVals = typeof item?.custom_fields_json === 'string'
      ? JSON.parse(item.custom_fields_json || '{}')
      : (item?.custom_fields || {});
  } catch { customFieldVals = {}; }

  const buildCustomPropsHtml = () => {
    if (!cfEntity) return '';
    return `
      <div class="card-body">
        <div class="ws-doc-props-toggle mb-xs">
          <span class="muted">Propiedades personalizadas</span>
          <button type="button" class="btn btn-sm secondary" id="ws-add-cf-btn">+ Propiedad</button>
        </div>
        <div id="ws-cf-inline-box" class="toolbar mb-xs hidden">
          <input type="text" id="ws-cf-new-label" placeholder="Nombre de la propiedad (ej. Área)" />
          <select id="ws-cf-new-type" class="w-auto">
            <option value="text">Texto</option>
            <option value="number">Número</option>
            <option value="date">Fecha</option>
          </select>
          <button type="button" class="btn btn-sm btn-primary" id="ws-cf-new-save">Agregar</button>
          <button type="button" class="btn btn-sm secondary" id="ws-cf-new-cancel">Cancelar</button>
        </div>
        <div class="form-grid" id="ws-cf-grid">
          ${(cfDefs || []).map(cf => `
            <div class="ws-cf-field">
              <label>
                <span>${esc(cf.etiqueta || cf.nombre_tecnico)}</span>
                <input type="${cf.tipo === 'number' ? 'number' : (cf.tipo === 'date' ? 'date' : 'text')}"
                  data-ws-cf="${esc(cf.nombre_tecnico)}"
                  value="${esc(customFieldVals[cf.nombre_tecnico] ?? '')}" />
              </label>
              ${renderActionBtn({ icon: 'delete', title: `Eliminar propiedad ${cf.etiqueta || cf.nombre_tecnico}`, variant: 'danger', attrs: { 'data-ws-cf-del': cf.id } })}
            </div>
          `).join('') || '<span class="muted text-sm">Sin propiedades personalizadas todavía. Usá "+ Propiedad" para agregar campos propios.</span>'}
        </div>
      </div>
    `;
  };

  const ctrTemplatesBarHtml = tipo === 'contrato' ? `
    <div class="card-body">
      <div class="toolbar">
        <select id="ws-sel-plantilla" class="w-auto">
          <option value="">-- Importar plantilla de contrato --</option>
          ${(plantillas || []).map(p => `<option value="${p.id}">${esc(p.nombre)} (${esc(p.tipo_documento || 'contrato')})</option>`).join('')}
        </select>
        <button type="button" class="btn btn-sm secondary" id="ws-btn-apply-pl">Aplicar plantilla</button>
        <select id="ws-sel-clausula" class="w-auto">
          <option value="">-- Insertar cláusula --</option>
          ${(clausulas || []).map(c => `<option value="${c.id}">${esc(c.titulo)} (${esc(c.categoria || 'comercial')})</option>`).join('')}
        </select>
        <button type="button" class="btn btn-sm secondary" id="ws-btn-insert-cl">Insertar cláusula</button>
      </div>
    </div>
  ` : '';

  await mountDetailView(root, {
    breadcrumb: { href: cfg.backHref, label: cfg.backLabel.replace(/^←\s*/, '') },
    title,
    subtitle: isNew ? 'Creación integrada en vista de trabajo' : `Registro #${idParam}`,
    actions,
    meta: isNew ? null : { entidadTipo: cfg.refTipo, entidadId: Number(idParam), titulo: title, record: item },
    tabs: [
      {
        id: 'contenido',
        label: 'Contenido y Propiedades',
        html: `
          <form id="ws-det-form" class="card mb-md">
            <div class="card-body">
              <input type="text" class="ws-doc-title-input" id="ws-big-title" value="${esc(item?.[cfg.titleField] || '')}" placeholder="${esc(cfg.defaultTitle)}" />
            </div>
            <div class="form-grid">${buildPropsHtml()}</div>
            ${buildCustomPropsHtml()}
            ${ctrTemplatesBarHtml}
            ${cfg.htmlField ? `<div class="card-body">${tipo === 'tarea' ? '<span class="field-title">Descripción</span>' : ''}${tipo === 'documento' ? `<div class="actions mb-md">${renderActionBtn({ icon: 'receive', title: 'Exportar .md', className: 'btn-sm', attrs: { id: 'ws-md-exportar' } })}${renderActionBtn({ icon: 'send', title: 'Importar .md', className: 'btn-sm', attrs: { id: 'ws-md-importar' } })}<input type="file" id="ws-md-file" accept=".md,text/markdown" class="hidden" /></div>` : ''}<div id="ws-block-editor-host"></div></div>` : ''}
            ${tipo === 'hoja' ? `<div class="card-body"><div id="ws-sheet-host"></div></div>` : ''}
            <div class="card-body">
              <div class="actions">
                <button type="submit" class="btn btn-primary">${isNew ? 'Crear' : 'Guardar cambios'}</button>
              </div>
            </div>
          </form>
          ${(!isNew && tipo === 'expediente') ? `
            <div class="card">
              <div class="card-header">
                <h3>Contenido del Expediente</h3>
                <div class="ve-toolbar-actions">
                  <a href="/proyectos/contratos/nuevo?carpeta_id=${idParam}&proyecto_id=${esc(item?.proyecto_id || '')}" data-link class="btn btn-sm secondary">+ Contrato</a>
                  <a href="/proyectos/documentos/nuevo?proyecto_id=${esc(item?.proyecto_id || '')}" data-link class="btn btn-sm secondary">+ Documento</a>
                  <a href="/proyectos/hojas/nuevo?proyecto_id=${esc(item?.proyecto_id || '')}" data-link class="btn btn-sm secondary">+ Hoja</a>
                </div>
              </div>
              <div id="ws-exp-contenido"></div>
            </div>
          ` : ''}
        `,
        onMount: async (panel) => {
          const bigTitle = panel.querySelector('#ws-big-title');
          const formTitleInp = panel.querySelector(`#ws-det-form [name="${cfg.titleField}"]`);
          if (bigTitle && formTitleInp) {
            bigTitle.addEventListener('input', () => { formTitleInp.value = bigTitle.value; });
            formTitleInp.addEventListener('input', () => { bigTitle.value = formTitleInp.value; });
          }

          const cfInlineBox = panel.querySelector('#ws-cf-inline-box');
          panel.querySelector('#ws-add-cf-btn')?.addEventListener('click', () => {
            cfInlineBox?.classList.remove('hidden');
            panel.querySelector('#ws-cf-new-label')?.focus();
          });
          panel.querySelector('#ws-cf-new-cancel')?.addEventListener('click', () => {
            cfInlineBox?.classList.add('hidden');
          });
          panel.querySelector('#ws-cf-new-save')?.addEventListener('click', async () => {
            const label = String(panel.querySelector('#ws-cf-new-label')?.value || '').trim();
            const cfType = String(panel.querySelector('#ws-cf-new-type')?.value || 'text');
            if (!label) return toast('Ingresá el nombre de la propiedad', true);
            const nombreTecnico = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `prop_${Date.now()}`;
            try {
              await api('/api/custom-fields', {
                method: 'POST',
                body: { entidad: cfEntity, nombre_tecnico: nombreTecnico, etiqueta: label, tipo: cfType },
              });
              toast('Propiedad agregada');
              await renderWorkspaceDetalleView(root, tipo, idParam);
            } catch (err) {
              toast(err.message || 'No se pudo crear la propiedad', true);
            }
          });

          panel.querySelectorAll('[data-ws-cf-del]').forEach(btn => btn.addEventListener('click', async () => {
            const cf = (cfDefs || []).find(x => String(x.id) === btn.dataset.wsCfDel);
            if (!(await showConfirmModal(`¿Eliminar la propiedad "${cf?.etiqueta || cf?.nombre_tecnico || ''}"? Se borra la definición y su valor en los registros.`))) return;
            try {
              await api(`/api/custom-fields/${btn.dataset.wsCfDel}`, { method: 'DELETE' });
              toast('Propiedad eliminada');
              await renderWorkspaceDetalleView(root, tipo, idParam);
            } catch (err) {
              toast(err.message || 'No se pudo eliminar la propiedad', true);
            }
          }));

          const edHost = panel.querySelector('#ws-block-editor-host');
          if (edHost) {
            // Editor único: el enriquecido (con menú "/" de bloques) para todos los tipos.
            // El editor de bloques por texto plano perdió formato inline en el round-trip.
            editor = mountRichEditor(edHost, {
              value: item?.[cfg.htmlField] || '',
              placeholder: tipo === 'tarea' ? 'Escribí la descripción...' : 'Escribí el contenido...',
            });
          }

          panel.querySelector('#ws-md-exportar')?.addEventListener('click', () => {
            if (!editor) return;
            const md = htmlToMd(editor.getHtml() || '');
            descargarBlob(new Blob([md], { type: 'text/markdown;charset=utf-8;' }), `${String(item?.titulo || 'documento').replace(/[^a-zA-Z0-9_.-]+/g, '_')}.md`);
          });
          panel.querySelector('#ws-md-importar')?.addEventListener('click', () => {
            panel.querySelector('#ws-md-file')?.click();
          });
          panel.querySelector('#ws-md-file')?.addEventListener('change', async (e) => {
            const archivo = e.target.files?.[0];
            if (!archivo || !editor) return;
            const texto = await archivo.text();
            editor.setHtml(mdToHtml(texto));
            toast('Markdown importado al editor');
            e.target.value = '';
          });
          panel.querySelector('#ws-btn-apply-pl')?.addEventListener('click', async () => {
            const pid = Number(panel.querySelector('#ws-sel-plantilla')?.value || 0);
            if (!pid) return toast('Seleccioná una plantilla primero', true);
            const pl = (plantillas || []).find(p => Number(p.id) === pid);
            if (!pl) return;
            try {
              const res = await api('/api/plantillas-doc/ensamblar', {
                method: 'POST',
                body: { plantilla_id: pid, variables: { titulo: bigTitle?.value || '', numero: panel.querySelector('[name="numero"]')?.value || '' } },
              });
              if (editor && res?.html) {
                editor.setHtml(res.html);
                toast(`Plantilla "${pl.nombre}" aplicada`);
              }
            } catch {
              if (editor && pl.cuerpo_html) {
                editor.setHtml(pl.cuerpo_html);
                toast(`Plantilla "${pl.nombre}" aplicada`);
              }
            }
          });

          panel.querySelector('#ws-btn-insert-cl')?.addEventListener('click', () => {
            const cid = Number(panel.querySelector('#ws-sel-clausula')?.value || 0);
            if (!cid) return toast('Seleccioná una cláusula primero', true);
            const cl = (clausulas || []).find(c => Number(c.id) === cid);
            if (!cl || !editor) return;
            const cur = editor.getHtml() || '';
            editor.setHtml(`${cur}\n<h2>${esc(cl.titulo)}</h2>\n${cl.contenido_html || ''}`);
            toast(`Cláusula "${cl.titulo}" insertada`);
          });

          const shHost = panel.querySelector('#ws-sheet-host');
          if (shHost) {
            sheetCtrl = mountGoogleSheet(shHost, {
              columns: sheetCols,
              rows: sheetRows,
              styles: sheetStyles,
              tabs: item?.solapas?.length ? item.solapas : undefined,
              sheetName: item?.nombre || undefined,
              evaluateGrid,
              indexToColLetters,
              supportedFunctions: SUPPORTED_FUNCTIONS,
              functionCatalog: FUNCTION_CATALOG,
              onExportXlsx: async ({ cachedValues }) => {
                if (!idParam || idParam === 'nuevo') {
                  toast('Guardá la hoja primero para exportar el XLSX.', true);
                  return;
                }
                try {
                  const blob = await apiBlob(`/api/proyectos/hojas/${idParam}/export-xlsx`, {
                    method: 'POST',
                    body: { cachedValues },
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${String(item?.nombre || 'hoja').replace(/[^a-zA-Z0-9_.-]+/g, '_') || 'hoja'}.xlsx`;
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                } catch (err) {
                  toast(err.message || 'No se pudo exportar el XLSX', true);
                }
              },
            });
          }

          const expHost = panel.querySelector('#ws-exp-contenido');
          if (expHost) {
            const cont = await api(`/api/carpetas/${idParam}/contenido`).catch(() => ({ contratos: [], documentos: [], hojas: [] }));
            const items = [
              ...(cont.contratos || []).map(c => ({ tipo: 'Contrato', nombre: c.titulo, href: `/proyectos/contratos/${c.id}` })),
              ...(cont.documentos || []).map(d => ({ tipo: 'Documento', nombre: d.titulo, href: `/proyectos/documentos/${d.id}` })),
              ...(cont.hojas || []).map(h => ({ tipo: 'Hoja', nombre: h.nombre, href: `/proyectos/hojas/${h.id}` })),
            ];
            renderDataTable(expHost, {
              rows: items,
              selectable: false,
              paginate: false,
              emptyText: 'Expediente vacío.',
              columns: [
                { key: 'tipo', label: 'Tipo' },
                { key: 'nombre', label: 'Elemento', render: r => `<a href="${r.href}" data-link class="link-primary">${esc(r.nombre)}</a>` },
              ],
            });
          }

          panel.querySelector('#ws-det-form')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const fd = new FormData(ev.currentTarget);
            const payload = Object.fromEntries(fd.entries());
            if (payload.proyecto_id === '') payload.proyecto_id = null;
            else if (payload.proyecto_id) payload.proyecto_id = Number(payload.proyecto_id);
            if (payload.contacto_id === '') payload.contacto_id = null;
            else if (payload.contacto_id) payload.contacto_id = Number(payload.contacto_id);
            if (payload.responsable_id === '') payload.responsable_id = null;
            else if (payload.responsable_id) payload.responsable_id = Number(payload.responsable_id);
            if (payload.carpeta_id === '') payload.carpeta_id = null;
            else if (payload.carpeta_id) payload.carpeta_id = Number(payload.carpeta_id);
            if (cfg.htmlField && editor) payload[cfg.htmlField] = editor.getHtml();
            if (cfEntity) {
              const cfOut = {};
              panel.querySelectorAll('[data-ws-cf]').forEach(inp => {
                cfOut[inp.dataset.wsCf] = inp.value;
              });
              payload.custom_fields = cfOut;
              payload.custom_fields_json = JSON.stringify(cfOut);
            }
            if (tipo === 'hoja') {
              const d = sheetCtrl ? sheetCtrl.getData() : { columns: sheetCols, rows: sheetRows, styles: sheetStyles, tabs: undefined };
              payload.columnas = d.columns;
              payload.filas = d.rows;
              payload.estilos = d.styles;
              if (d.tabs) payload.solapas = d.tabs;
            }
            try {
              if (isNew) {
                const res = await api(cfg.apiBase, { method: 'POST', body: payload });
                toast('Creado correctamente');
                const baseRoute = cfg.detailBase || (cfg.backHref === '/tareas' ? '/tareas' : cfg.backHref);
                navigate(`${baseRoute}/${res.id}`);
              } else {
                await api(`${cfg.apiBase}/${idParam}`, { method: 'PUT', body: payload });
                toast('Cambios guardados');
              }
            } catch (err) {
              toast(err.message || 'Error al guardar', true);
            }
          });
        },
      },
    ],
  });
}
