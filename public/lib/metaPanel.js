import { api, toast } from './api.js';
import { esc, fmtDateTime as fmtDateTimeBase, fmtDate as fmtDateBase, setupFileDropzones } from './format.js';
import { ESTADOS_TAREA } from './ssotConstants.js';
import { showConfirmModal, showPromptModal, showFormModal } from './engine/index.js';

function fmtDateTime(val) {
  if (!val) return '—';
  return fmtDateTimeBase(val) || '—';
}

function fmtSize(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Error leyendo el archivo'));
    reader.readAsDataURL(file);
  });
}

function textoCambio(c) {
  if (c.campo === 'mensaje') {
    if (c.accion === 'creacion') return `Escribió: ${c.valor_nuevo || ''}`;
    if (c.accion === 'estado') return 'Eliminó un mensaje';
    return `Editó un mensaje: ${c.valor_nuevo || ''}`;
  }
  if (c.accion === 'creacion') return 'Creó el registro';
  const campo = c.campo || 'campo';
  const anterior = c.valor_anterior || '—';
  const nuevo = c.valor_nuevo || '—';
  return c.accion === 'estado'
    ? `Cambió ${campo}: ${anterior} → ${nuevo}`
    : `${campo}: ${anterior} → ${nuevo}`;
}

const FILTROS_META = [
  { id: 'todo', label: 'Todo' },
  { id: 'nota', label: 'Notas' },
  { id: 'mensaje', label: 'Conversación' },
  { id: 'adjunto', label: 'Adjuntos' },
  { id: 'cambio', label: 'Cambios' },
];

export async function renderMetaPanel(container, { entidadTipo, entidadId, titulo, record = null, onClose = null, onCrearTarea = null, filtroInicial = 'todo', compacto = false, tareasVinculadas = null } = {}) {
  if (!container) return;
  container.innerHTML = `<div class="card"><div class="empty-state">Cargando actividad…</div></div>`;

  let bundle = { notas: [], adjuntos: [], cambios: [] };
  try {
    bundle = await api(`/api/meta/${encodeURIComponent(entidadTipo)}/${encodeURIComponent(entidadId)}`);
  } catch (err) {
    container.innerHTML = `<div class="card"><div class="empty-state">${esc(err.message)}</div></div>`;
    return;
  }

  let tareas = [];
  if (tareasVinculadas) {
    const qsT = new URLSearchParams({ referencia_tipo: String(tareasVinculadas.entidadTipo), referencia_id: String(tareasVinculadas.entidadId) });
    const respT = await api(`/api/tareas?${qsT.toString()}`).catch(() => []);
    tareas = Array.isArray(respT) ? respT : (respT?.items || respT?.rows || []);
  }

  const notas = bundle.notas || [];
  const adjuntos = bundle.adjuntos || [];
  const mensajes = bundle.mensajes || [];
  const cambios = bundle.cambios || [];
  const filtroActivo = FILTROS_META.some((f) => f.id === filtroInicial) ? filtroInicial : 'todo';
  const puedeCrearTarea = !tareasVinculadas && (Boolean(onCrearTarea) || entidadTipo === 'proyecto');

  const items = [
    ...notas.map((n) => ({ kind: 'nota', fecha: n.created_at || '', ref: n })),
    ...adjuntos.map((a) => ({ kind: 'adjunto', fecha: a.created_at || '', ref: a })),
    ...mensajes.map((m) => ({ kind: 'mensaje', fecha: m.creado_en || '', ref: m })),
    ...cambios.map((c) => ({ kind: 'cambio', fecha: c.creado_en || '', ref: c })),
  ].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));

  const visibles = filtroActivo === 'todo' ? items : items.filter((it) => it.kind === filtroActivo);
  if (container.isConnected) container.dispatchEvent(new CustomEvent('ve-meta-count', { detail: { total: items.length }, bubbles: true }));
  const vacioPorFiltro = {
    todo: 'Sin actividad registrada.',
    nota: 'Sin notas internas.',
    mensaje: 'Sin mensajes en este registro.',
    adjunto: 'Sin archivos adjuntos.',
    cambio: 'Sin cambios registrados.',
  };

  const itemHtml = (it) => {
    if (it.kind === 'mensaje') {
      const m = it.ref;
      return `
        <div class="sx-16cf6c">
          <div class="sx-132437">
            <span><strong>${esc(m.remitente_nombre || m.autor_nombre || 'Usuario')}</strong> · ${fmtDateTime(m.creado_en)}</span>
            <span class="badge badge-info">Conversación</span>
          </div>
          <div class="sx-cc9088">${esc(m.cuerpo)}${m.asunto ? '' : ''}${m.adjunto_url ? `<div><a href="${esc(m.adjunto_url)}" target="_blank" rel="noopener">${esc(m.adjunto_nombre || 'Adjunto')}</a></div>` : ''}</div>
        </div>`;
    }
    if (it.kind === 'nota') {
      const n = it.ref;
      return `
        <div class="sx-16cf6c">
          <div class="sx-132437">
            <span><strong>${esc(n.autor_nombre || 'Sistema')}</strong> · ${fmtDateTime(n.created_at)}</span>
            <button type="button" class="btn-danger btn-sm sx-50ad51" data-del-nota="${n.id}">×</button>
          </div>
          <div class="sx-cc9088">${esc(n.contenido)}</div>
        </div>`;
    }
    if (it.kind === 'adjunto') {
      const a = it.ref;
      return `
        <div class="sx-16cf6c">
          <div class="sx-132437">
            <a href="/api/adjuntos/${a.id}/download" target="_blank" rel="noopener" class="sx-819219">${esc(a.nombre_original)}</a>
            <button type="button" class="btn-danger btn-sm sx-50ad51" data-del-adj="${a.id}">×</button>
          </div>
          <div class="sx-8f12e5">${fmtSize(a.tamano)} · ${esc(a.autor_nombre || 'Sistema')} · ${fmtDateTime(a.created_at)}</div>
        </div>`;
    }
    const c = it.ref;
    return `
      <div class="sx-16cf6c">
        <div class="sx-132437">
          <span><strong>${esc(c.usuario_nombre || 'Sistema')}</strong> · ${fmtDateTime(c.creado_en)}</span>
          <span class="badge ${c.accion === 'estado' ? 'badge-warn' : 'badge-muted'}">${esc(c.accion === 'creacion' ? 'Creación' : c.accion === 'estado' ? 'Estado' : 'Cambio')}</span>
        </div>
        <div class="sx-cc9088">${esc(textoCambio(c))}</div>
      </div>`;
  };

  container.innerHTML = `
    <div class="card sx-60acac${compacto ? ' meta-panel-compacto' : ''}">
      <div class="card-header sx-f390bf">
        <div>
          <h3 class="m-0">${esc(titulo || `${entidadTipo} #${entidadId}`)}</h3>
          <p class="subtitle sx-b11216">Actividad, notas internas, archivos y cambios</p>
        </div>
        <div>
          ${puedeCrearTarea ? '<button type="button" class="btn btn-primary btn-sm" id="meta-btn-tarea">+ Tarea</button>' : ''}
          ${onClose ? '<button type="button" class="btn btn-secondary" id="btn-close-meta">Cerrar</button>' : ''}
        </div>
      </div>
      <div class="card-body">

      ${record ? `
        <div class="sx-d5deb5">
          <div><span class="sx-9b5b0a">Creado por:</span> <strong>${esc(record.autor_nombre || 'Sistema')}</strong></div>
          <div><span class="sx-9b5b0a">Creación:</span> <strong>${fmtDateTime(record.created_at)}</strong></div>
          <div><span class="sx-9b5b0a">Actualizado por:</span> <strong>${esc(record.actualizado_por_nombre || record.autor_nombre || 'Sistema')}</strong></div>
          <div><span class="sx-9b5b0a">Últ. actualización:</span> <strong>${fmtDateTime(record.updated_at || record.created_at)}</strong></div>
        </div>
      ` : ''}

      ${tareasVinculadas ? `
      <div class="meta-tareas">
        <div class="meta-tareas-head">
          <h4>Tareas vinculadas</h4>
          <button type="button" class="btn btn-sm btn-primary" id="meta-tarea-nueva">+ Nueva tarea</button>
        </div>
        ${tareas.length ? tareas.map((t) => `
          <div class="meta-tarea-item">
            <span class="meta-tarea-textos">
              <span class="meta-tarea-titulo">${esc(t.titulo)}</span>
              <span class="meta-tarea-meta">${esc(t.responsable_nombre || 'Sin responsable')} · ${esc(t.prioridad || 'Media')}${t.fecha_vencimiento ? ` · vence ${esc(fmtDateBase(t.fecha_vencimiento))}` : ''}</span>
            </span>
            <span class="badge ${t.estado === ESTADOS_TAREA.COMPLETADA ? 'badge-ok' : 'badge-parcial'}">${esc(t.estado)}</span>
            ${t.estado !== ESTADOS_TAREA.COMPLETADA && t.estado !== ESTADOS_TAREA.CANCELADA ? `<button type="button" class="btn btn-sm" data-meta-tarea-completar="${t.id}">Completar</button>` : ''}
          </div>`).join('') : '<p class="muted">Sin tareas vinculadas.</p>'}
      </div>
      ` : ''}
      <div class="meta-composer">
        <div class="meta-composer-destino" role="group" aria-label="Destino del mensaje">
          <button type="button" class="meta-destino-btn activa" data-meta-destino="nota" aria-pressed="true" title="Queda en la ficha, sin abrir conversación">Nota interna</button>
          <button type="button" class="meta-destino-btn" data-meta-destino="mensaje" aria-pressed="false" title="Se publica en la conversación del registro">Mensaje al equipo</button>
        </div>
        <form id="meta-composer-form" class="sx-da64e6">
          <input type="text" id="meta-composer-input" placeholder="Escribir nota interna..." required class="sx-da5cd6" />
          <button type="submit" class="btn btn-primary" id="meta-composer-btn">Agregar</button>
        </form>
        <div>
          <h4 class="sx-4c7b29">Subir archivo</h4>
          <div class="sx-a7409f">
            <input type="file" id="meta-file-input" multiple />
          </div>
        </div>
      </div>

      <div class="meta-actividad-head">
        <h4 class="sx-4c7b29">Actividad (${visibles.length})</h4>
        <select id="meta-filtro-select" class="input meta-filtro-select" aria-label="Filtrar actividad" title="Filtrar la actividad por tipo">
          ${FILTROS_META.map((f) => `<option value="${esc(f.id)}" ${filtroActivo === f.id ? 'selected' : ''}>${f.id === 'todo' ? 'Ver todo' : esc(f.label)}</option>`).join('')}
        </select>
      </div>
      ${visibles.length === 0 ? `<div class="empty-state sx-6069bb">${esc(vacioPorFiltro[filtroActivo])}</div>` : `
        <div class="sx-40c28f">
          ${visibles.map(itemHtml).join('')}
        </div>
      `}
      </div>
    </div>
  `;

  setupFileDropzones(container);
  const recargar = () => renderMetaPanel(container, { entidadTipo, entidadId, titulo, record, onClose, onCrearTarea, filtroInicial: filtroActivo, compacto, tareasVinculadas });

  container.querySelector('#btn-close-meta')?.addEventListener('click', () => {
    container.innerHTML = '';
    if (onClose) onClose();
  });

  container.querySelector('#meta-filtro-select')?.addEventListener('change', (e) => {
    void renderMetaPanel(container, { entidadTipo, entidadId, titulo, record, onClose, onCrearTarea, filtroInicial: e.target.value, compacto, tareasVinculadas });
  });

  container.querySelector('#meta-tarea-nueva')?.addEventListener('click', async () => {
    const vals = await showFormModal({
      title: 'Nueva tarea',
      submitLabel: 'Crear tarea',
      fields: [
        { name: 'titulo', label: 'Título *', required: true, placeholder: 'Ej. Llamar al cliente / Revisar entrega' },
        { name: 'prioridad', label: 'Prioridad', type: 'select', value: 'Media', options: ['Baja', 'Media', 'Alta', 'Urgente'].map((x) => ({ value: x, label: x })) },
        { name: 'fecha_vencimiento', label: 'Vencimiento', type: 'date' },
        { name: 'descripcion', label: 'Descripción', type: 'textarea', rows: 3, full: true },
      ],
    });
    if (!vals) return;
    try {
      await api('/api/tareas', {
        method: 'POST',
        body: JSON.stringify({
          ...vals,
          referencia_tipo: String(tareasVinculadas.entidadTipo),
          referencia_id: Number(tareasVinculadas.entidadId),
        }),
      });
      toast('Tarea creada');
      await recargar();
    } catch (err) {
      toast(err.message, true);
    }
  });

  container.querySelectorAll('[data-meta-tarea-completar]').forEach((btnT) => {
    btnT.addEventListener('click', async () => {
      try {
        await api(`/api/tareas/${btnT.dataset.metaTareaCompletar}`, { method: 'PUT', body: JSON.stringify({ estado: ESTADOS_TAREA.COMPLETADA }) });
        toast('Tarea completada');
        await recargar();
      } catch (err) {
        toast(err.message, true);
      }
    });
  });

  container.querySelector('#meta-btn-tarea')?.addEventListener('click', async () => {
    try {
      if (onCrearTarea) {
        await onCrearTarea();
        return;
      }
      const tituloTarea = await showPromptModal('Título de la tarea:', { title: 'Nueva tarea', required: true, confirmText: 'Crear tarea' });
      if (!tituloTarea) return;
      await api('/api/tareas', {
        method: 'POST',
        body: JSON.stringify({ titulo: String(tituloTarea).trim(), proyecto_id: Number(entidadId) }),
      });
      toast('Tarea creada');
    } catch (err) {
      toast(err.message, true);
    }
  });

  let destinoComposer = 'nota';
  container.querySelectorAll('[data-meta-destino]').forEach((btnD) => {
    btnD.addEventListener('click', () => {
      destinoComposer = btnD.dataset.metaDestino;
      container.querySelectorAll('[data-meta-destino]').forEach((b) => {
        const activa = b === btnD;
        b.classList.toggle('activa', activa);
        b.setAttribute('aria-pressed', String(activa));
      });
      const inp = container.querySelector('#meta-composer-input');
      const btnEnviar = container.querySelector('#meta-composer-btn');
      if (inp) inp.placeholder = destinoComposer === 'nota' ? 'Escribir nota interna...' : 'Escribir en la conversación del registro...';
      if (btnEnviar) btnEnviar.textContent = destinoComposer === 'nota' ? 'Agregar' : 'Enviar';
      inp?.focus();
    });
  });

  container.querySelector('#meta-composer-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const texto = container.querySelector('#meta-composer-input').value.trim();
    if (!texto) return;
    try {
      if (destinoComposer === 'nota') {
        await api(`/api/notas/${encodeURIComponent(entidadTipo)}/${encodeURIComponent(entidadId)}`, {
          method: 'POST',
          body: JSON.stringify({ contenido: texto }),
        });
        toast('Nota agregada');
      } else {
        await api(`/api/mensajes/entidad/${encodeURIComponent(entidadTipo)}/${encodeURIComponent(entidadId)}`, {
          method: 'POST',
          body: JSON.stringify({ cuerpo: texto }),
        });
        toast('Mensaje enviado');
      }
      await recargar();
    } catch (err) {
      toast(err.message, true);
    }
  });

  container.querySelectorAll('[data-del-nota]').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/notas/${btn.dataset.delNota}`, { method: 'DELETE' });
        toast('Nota eliminada');
        await recargar();
      } catch (err) {
        toast(err.message, true);
      }
    });
  });

  container.querySelector('#meta-file-input')?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    for (const file of files) {
      if (file.size > 10 * 1024 * 1024) {
        toast(`"${file.name}" supera el límite de 10 MB`, true);
        continue;
      }
      try {
        const data_base64 = await fileToBase64(file);
        await api(`/api/adjuntos/${encodeURIComponent(entidadTipo)}/${encodeURIComponent(entidadId)}`, {
          method: 'POST',
          body: JSON.stringify({
            nombre: file.name,
            mime_type: file.type || 'application/octet-stream',
            data_base64,
          }),
        });
        toast(`Adjunto "${file.name}" subido`);
      } catch (err) {
        toast(err.message, true);
      }
    }
    await recargar();
  });

  container.querySelectorAll('[data-del-adj]').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!(await showConfirmModal('¿Eliminar archivo adjunto?'))) return;
      try {
        await api(`/api/adjuntos/${btn.dataset.delAdj}`, { method: 'DELETE' });
        toast('Adjunto eliminado');
        await recargar();
      } catch (err) {
        toast(err.message, true);
      }
    });
  });
}
