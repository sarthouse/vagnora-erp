import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTime, renderActionBtn } from '../../../lib/format.js';
import { showConfirmModal, createModal, renderDataTable } from '../../../lib/engine/index.js';

const PERM_CATEGORY_LABELS = {
  produccion: 'Producción',
  inventario: 'Inventario',
  comercial: 'Comercial',
  tesoreria: 'Tesorería',
  contabilidad: 'Contabilidad',
  sistema: 'Sistema',
};

function splitPermission(perm) {
  const [catKey] = String(perm.key || '').split('.');
  const parts = String(perm.label || '').split('·').map(s => s.trim());
  const category = parts.length > 1 ? parts[0] : (PERM_CATEGORY_LABELS[catKey] || catKey || 'General');
  const action = parts.length > 1 ? parts.slice(1).join(' · ') : (perm.label || perm.key);
  return { catKey: catKey || 'general', category, action };
}

function groupPermissions(permsList) {
  const map = new Map();
  for (const p of permsList) {
    const { catKey, category, action } = splitPermission(p);
    if (!map.has(catKey)) map.set(catKey, { category, items: [] });
    map.get(catKey).items.push({ ...p, action });
  }
  return Array.from(map.values());
}

function renderGroupPerms(permisos, g) {
  const permByKey = new Map(permisos.map(p => [p.key, splitPermission(p)]));
  if (g.es_admin || (g.permisos || []).includes('*')) {
    return '<span class="badge badge-confirmado">Acceso total</span>';
  }
  const keys = g.permisos || [];
  if (!keys.length) return '<span class="muted">Sin permisos</span>';
  const byCat = new Map();
  for (const k of keys) {
    const meta = permByKey.get(k);
    const cat = meta?.category || k.split('.')[0] || 'General';
    const act = meta?.action || k.split('.').slice(1).join('.') || k;
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat).push(act);
  }
  return `<div class="perm-group-list">${Array.from(byCat.entries()).map(([cat, acts]) =>
    `<span class="perm-group-chip"><strong>${esc(cat)}:</strong> ${esc(acts.join(' · '))}</span>`
  ).join('')}</div>`;
}

async function enviarRecuperoUsuario(usr, btn = null) {
  if (!usr?.id) return;
  if (btn) btn.disabled = true;
  try {
    const res = await api(`/api/usuarios/${usr.id}/enviar-recupero`, { method: 'POST', body: JSON.stringify({}) });
    if (res?.sent_via === 'smtp') {
      toast(`Enviamos el enlace de recuperación a ${usr.email || 'su correo'}`);
    } else {
      toast('No se pudo enviar el recupero: el correo del servidor no está configurado o falló. Cargá una contraseña nueva desde la ficha.', true);
    }
  } catch (err) {
    toast(err.message, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function errorCardHtml(container, titulo, err) {
  container.innerHTML = `
    <div class="card">
      <div class="card-header"><h2>${titulo}</h2></div>
      <div class="empty-state">${esc(err.message || 'No tenés permisos para administrar esta sección.')}</div>
    </div>
  `;
}

export async function renderGruposSection(container) {
  if (!container) return;

  let permisos = [];
  let grupos = [];

  async function loadAndDraw() {
    try {
      [permisos, grupos] = await Promise.all([
        api('/api/permisos'),
        api('/api/grupos'),
      ]);
    } catch (err) {
      errorCardHtml(container, 'Grupos y Permisos', err);
      return;
    }
    draw();
  }

  function draw() {
    const openGrupoModal = (grupo = null) => {
      const gSelPerms = new Set(grupo?.permisos || []);

      createModal({
        title: grupo ? `Editar Grupo — ${grupo.nombre}` : 'Nuevo Grupo de Permisos',
        size: 'lg',
        bodyHtml: `
          <div class="form-grid">
            <label><span>Nombre del Grupo *</span><input type="text" id="grupo-nombre" value="${esc(grupo?.nombre || '')}" placeholder="Ej: Ventas" /></label>
            <label><span>Descripción</span><input type="text" id="grupo-descripcion" value="${esc(grupo?.descripcion || '')}" placeholder="Acceso a ventas y cobros" /></label>
            <label class="switch-field"><input type="checkbox" id="grupo-es-admin" ${grupo?.es_admin ? 'checked' : ''} /><span>Administrador total (acceso completo)</span></label>
            <label><span>Descuento máximo en POS % (vacío = sin tope propio; usa el de la empresa)</span><input type="number" id="grupo-descuento" min="0" max="100" value="${esc(grupo?.descuento_max_pos_pct ?? '')}" /></label>
            <label class="full"><span>Permisos asignados</span></label>
            <div id="grupo-perms-host" class="full"></div>
          </div>
        `,
        footerHtml: `<button type="button" class="btn-secondary" data-close-modal>Cancelar</button><button type="button" class="btn btn-primary" id="grupo-guardar">${grupo ? 'Guardar Grupo' : 'Crear Grupo'}</button>`,
        onMount: (panel, cleanup) => {
          const host = panel.querySelector('#grupo-perms-host');
          const st = {
            permisos: gSelPerms.has('*') ? permisos.map(p => p.key) : [...gSelPerms],
            get es_admin() { return Boolean(panel.querySelector('#grupo-es-admin')?.checked); },
          };
              const sel = new Set(Array.isArray(st.permisos) ? st.permisos : []);
              const gruposPerms = groupPermissions(permisos);
              const dibujar = () => {
                const busqueda = (host.querySelector('.perm-buscar')?.value || '').toLowerCase();
                host.innerHTML = `
                  <label><span>Buscar permiso</span><input type="search" class="perm-buscar input" placeholder="Escribí un módulo o una acción…" value="${esc(busqueda)}" /></label>
                  <p class="muted text-sm">${sel.size} de ${permisos.length} permisos seleccionados${st.es_admin ? ' · Administrador total: se asignan todos' : ''}</p>
                  ${gruposPerms.map((g) => {
                    const visibles = g.items.filter((i) => !busqueda || `${g.category} ${i.action} ${i.key}`.toLowerCase().includes(busqueda));
                    if (!visibles.length) return '';
                    const cant = g.items.filter((i) => sel.has(i.key)).length;
                    return `
                      <div class="perm-grupo">
                        <div class="perm-grupo-head">
                          <strong>${esc(g.category)}</strong>
                          <span class="muted text-sm">${cant}/${g.items.length}</span>
                          <label class="checkbox-inline"><input type="checkbox" data-perm-cat="${esc(g.catKey)}" ${cant === g.items.length ? 'checked' : ''} /> Todo</label>
                        </div>
                        <div class="form-grid">
                          ${visibles.map((i) => `<label class="checkbox-inline"><input type="checkbox" data-perm="${esc(i.key)}" ${sel.has(i.key) ? 'checked' : ''} /> ${esc(i.action)}</label>`).join('')}
                        </div>
                      </div>`;
                  }).join('') || '<p class="muted text-sm">Sin permisos para esa búsqueda.</p>'}
                `;
                const inpBuscar = host.querySelector('.perm-buscar');
                inpBuscar?.addEventListener('input', () => dibujar());
                host.querySelectorAll('[data-perm]').forEach((chk) => {
                  chk.addEventListener('change', () => {
                    if (chk.checked) sel.add(chk.dataset.perm); else sel.delete(chk.dataset.perm);
                    st.permisos = [...sel];
                    dibujar();
                  });
                });
                host.querySelectorAll('[data-perm-cat]').forEach((chk) => {
                  chk.addEventListener('change', () => {
                    const grupoCat = gruposPerms.find((g) => g.catKey === chk.dataset.permCat);
                    for (const i of grupoCat?.items || []) {
                      if (chk.checked) sel.add(i.key); else sel.delete(i.key);
                    }
                    st.permisos = [...sel];
                    dibujar();
                  });
                });
                if (document.activeElement === inpBuscar) inpBuscar.focus();
              };
              dibujar();
          panel.querySelector('#grupo-guardar')?.addEventListener('click', async () => {
            const nombre = String(panel.querySelector('#grupo-nombre')?.value || '').trim();
            if (!nombre) { toast('El nombre del grupo es obligatorio.', true); return; }
            const descuentoRaw = panel.querySelector('#grupo-descuento')?.value ?? '';
            const es_admin = Boolean(panel.querySelector('#grupo-es-admin')?.checked);
            const payload = {
              nombre,
              descripcion: String(panel.querySelector('#grupo-descripcion')?.value || '').trim(),
              es_admin,
              permisos: es_admin ? ['*'] : [...sel],
              descuento_max_pos_pct: descuentoRaw === '' || descuentoRaw === null || descuentoRaw === undefined ? null : Number(descuentoRaw),
            };
            try {
              if (grupo) {
                await api(`/api/grupos/${grupo.id}`, { method: 'PUT', body: JSON.stringify(payload) });
                toast('Grupo actualizado');
              } else {
                await api('/api/grupos', { method: 'POST', body: JSON.stringify(payload) });
                toast('Grupo creado');
              }
              cleanup();
              await loadAndDraw();
            } catch (err) {
              toast(err.message, true);
            }
          });
        },
      });
    };

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Grupos y Permisos</h2>
            <p class="subtitle">Definí roles y permisos por módulo para los usuarios del sistema.</p>
          </div>
          <button type="button" id="btn-nuevo-grupo" class="btn btn-primary btn-sm">+ Nuevo Grupo</button>
        </div>

        <div id="seg-grupos-table"></div>
      </div>
    `;

    renderDataTable(container.querySelector('#seg-grupos-table'), {
      rows: grupos,
      selectable: false,
      paginate: false,
      emptyText: 'Sin grupos configurados.',
      columns: [
        { label: 'Grupo', render: g => `<strong>${esc(g.nombre)}</strong> ${g.es_admin ? '<span class="badge badge-ok">Admin</span>' : ''}` },
        { label: 'Descripción', render: g => `<span class="muted">${esc(g.descripcion || '—')}</span>` },
        { label: 'Permisos', render: g => `<span class="sx-6b9c17">${renderGroupPerms(permisos, g)}</span>` },
        {
          label: 'Acciones',
          render: g => `
            <div class="actions">
              ${renderActionBtn({ icon: 'edit', title: 'Editar grupo', attrs: { 'data-edit-grupo': g.id } })}
              ${!g.es_admin ? renderActionBtn({ icon: 'delete', title: 'Eliminar grupo', variant: 'danger', attrs: { 'data-del-grupo': g.id } }) : ''}
            </div>
          `,
        },
      ],
    });

    container.querySelector('#btn-nuevo-grupo')?.addEventListener('click', () => openGrupoModal(null));

    container.querySelectorAll('[data-edit-grupo]').forEach(btn => btn.addEventListener('click', () => {
      const g = grupos.find(x => String(x.id) === String(btn.dataset.editGrupo)) || null;
      if (g) openGrupoModal(g);
    }));

    container.querySelectorAll('[data-del-grupo]').forEach(btn => btn.addEventListener('click', async () => {
      if (!(await showConfirmModal('¿Eliminar este grupo?'))) return;
      try {
        await api(`/api/grupos/${btn.dataset.delGrupo}`, { method: 'DELETE' });
        toast('Grupo eliminado');
        await loadAndDraw();
      } catch (err) {
        toast(err.message, true);
      }
    }));
  }

  await loadAndDraw();
}

export async function renderUsuariosSection(container) {
  if (!container) return;

  let usuarios = [];

  async function loadAndDraw() {
    try {
      usuarios = await api('/api/usuarios');
    } catch (err) {
      errorCardHtml(container, 'Usuarios', err);
      return;
    }
    draw();
  }

  function draw() {
    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Usuarios</h2>
            <p class="subtitle">Administrá cuentas de acceso, grupos asignados y estado.</p>
          </div>
          <a href="/sistema/usuarios/nuevo" data-link class="btn btn-primary btn-sm">+ Nuevo Usuario</a>
        </div>

        <div id="seg-usuarios-table"></div>
      </div>
    `;

    renderDataTable(container.querySelector('#seg-usuarios-table'), {
      rows: usuarios,
      selectable: false,
      paginate: false,
      emptyText: 'Sin usuarios configurados.',
      columns: [
        { label: 'Usuario', render: u => esc(u.username) },
        { label: 'Nombre', render: u => esc(u.nombre) },
        { label: 'Contacto / Doc.', render: u => u.contacto_id ? `${esc(u.contacto_nombre || u.nombre)}${u.contacto_cuit ? ` <span class="muted">(${esc(u.contacto_tipo_doc)} ${esc(u.contacto_cuit)})</span>` : ''}` : '<span class="muted">Sin vincular</span>' },
        { label: 'Email', render: u => `<span class="muted">${esc(u.email || '—')}</span>` },
        { label: 'Grupo', render: u => `<span class="badge badge-confirmado">${esc(u.grupo_nombre || '—')}</span>` },
        { label: 'Estado', render: u => u.activo ? '<span class="badge badge-ok">Activo</span>' : '<span class="badge badge-muted">Inactivo</span>' },
        { label: 'Último acceso', render: u => u.ultimo_acceso_en ? esc(fmtDateTime(u.ultimo_acceso_en)) : '<span class="muted">Sin ingresos</span>' },
        {
          label: 'Acciones',
          render: u => `<div class="actions">${renderActionBtn({ icon: 'edit', title: 'Editar usuario', href: `/sistema/usuarios/${u.id}` })}${renderActionBtn({ icon: 'power', title: u.activo ? 'Deshabilitar usuario' : 'Habilitar usuario', variant: u.activo ? 'danger' : 'success', attrs: { 'data-toggle-activo': u.id } })}${u.activo && u.email ? renderActionBtn({ icon: 'send', title: 'Enviar recupero de contraseña', attrs: { 'data-recupero-usr': u.id } }) : ''}</div>`,
        },
      ],
    });

    container.querySelectorAll('[data-toggle-activo]').forEach(btn => btn.addEventListener('click', async () => {
      const u = usuarios.find(x => String(x.id) === String(btn.dataset.toggleActivo)) || null;
      if (!u) return;
      const habilitar = !u.activo;
      if (!habilitar && !(await showConfirmModal(`¿Deshabilitar a ${u.nombre || u.username}? Se cierran sus sesiones abiertas y no va a poder iniciar sesión.`))) return;
      try {
        await api(`/api/usuarios/${u.id}/activo`, { method: 'PUT', body: JSON.stringify({ activo: habilitar }) });
        toast(habilitar ? 'Usuario habilitado' : 'Usuario deshabilitado');
        await loadAndDraw();
      } catch (err) {
        toast(err.message, true);
      }
    }));

    container.querySelectorAll('[data-recupero-usr]').forEach(btn => btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const u = usuarios.find(x => String(x.id) === String(btn.dataset.recuperoUsr)) || null;
      if (u) enviarRecuperoUsuario(u, btn);
    }));
  }

  await loadAndDraw();
}
