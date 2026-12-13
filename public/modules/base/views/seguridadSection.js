import { api, toast } from '../../../lib/api.js';
import { esc, renderActionBtn } from '../../../lib/format.js';
import { showConfirmModal, showFormModal, renderDataTable } from '../../../lib/engine/index.js';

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

export async function renderSeguridadSection(container) {
  if (!container) return;

  let permisos = [];
  let grupos = [];
  let usuarios = [];
  let contactos = [];
  let editingGrupo = null;
  let editingUsuario = null;

  async function loadAndDraw() {
    try {
      [permisos, grupos, usuarios, contactos] = await Promise.all([
        api('/api/permisos'),
        api('/api/grupos'),
        api('/api/usuarios'),
        api('/api/contactos?limit=200').catch(() => []),
      ]);
    } catch (err) {
      container.innerHTML = `
        <div class="card">
          <div class="card-header"><h2>Usuarios, Grupos y Permisos</h2></div>
          <div class="empty-state">${esc(err.message || 'No tenés permisos para administrar usuarios y grupos.')}</div>
        </div>
      `;
      return;
    }
    draw();
  }

  function draw() {
    const permByKey = new Map(permisos.map(p => [p.key, splitPermission(p)]));

    const renderGroupPerms = (g) => {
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
    };

    const openGrupoModal = (grupo = null) => {
      const gSelPerms = new Set(grupo?.permisos || []);

      showFormModal({
        title: grupo ? `Editar Grupo — ${grupo.nombre}` : 'Nuevo Grupo de Permisos',
        submitText: grupo ? 'Guardar Grupo' : 'Crear Grupo',
        size: 'lg',
        initialState: {
          nombre: grupo?.nombre || '',
          descripcion: grupo?.descripcion || '',
          es_admin: Boolean(grupo?.es_admin),
          permisos: gSelPerms.has('*') ? permisos.map(p => p.key) : [...gSelPerms],
        },
        fields: [
          { name: 'nombre', label: 'Nombre del Grupo', type: 'text', required: true, placeholder: 'Ej: Ventas' },
          { name: 'descripcion', label: 'Descripción', type: 'text', placeholder: 'Acceso a ventas y cobros' },
          { name: 'es_admin', label: 'Administrador total (acceso completo)', type: 'checkbox' },
          {
            name: 'permisos',
            label: 'Permisos asignados',
            type: 'multiselect',
            items: permisos.map(p => {
              const meta = permByKey.get(p.key);
              return { value: p.key, label: `${meta?.category || 'General'} · ${meta?.action || p.key}` };
            }),
          },
        ],
        onSubmit: async (data) => {
          const es_admin = Boolean(data.es_admin);
          const payload = {
            nombre: data.nombre,
            descripcion: data.descripcion,
            es_admin,
            permisos: es_admin ? ['*'] : (Array.isArray(data.permisos) ? data.permisos : []),
          };
          try {
            if (grupo) {
              await api(`/api/grupos/${grupo.id}`, { method: 'PUT', body: JSON.stringify(payload) });
              toast('Grupo actualizado');
            } else {
              await api('/api/grupos', { method: 'POST', body: JSON.stringify(payload) });
              toast('Grupo creado');
            }
            await loadAndDraw();
            return true;
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
      });
    };

    const enviarRecupero = async (usr, btn = null) => {
      if (!usr?.id) return;
      if (btn) btn.disabled = true;
      try {
        const res = await api(`/api/usuarios/${usr.id}/enviar-recupero`, { method: 'POST', body: JSON.stringify({}) });
        if (res?.sent_via === 'smtp') {
          toast(`Enviamos el enlace de recuperación a ${usr.email || 'su correo'}`);
        } else {
          toast('SMTP no configurado: el enlace quedó solo en la consola del servidor (no llegó al usuario).', true);
        }
      } catch (err) {
        toast(err.message, true);
      } finally {
        if (btn) btn.disabled = false;
      }
    };

    const openUsuarioModal = (usr = null) => {
      showFormModal({
        title: usr ? `Editar Usuario — ${usr.username}` : 'Nuevo Usuario',
        submitText: usr ? 'Guardar Usuario' : 'Crear Usuario',
        footerExtraHtml: usr ? '<button type="button" class="btn btn-secondary" id="btn-enviar-recupero">Enviar recupero de contraseña</button>' : '',
        onMount: (el) => {
          el.querySelector('#btn-enviar-recupero')?.addEventListener('click', (e) => enviarRecupero(usr, e.currentTarget));
        },
        size: 'md',
        initialState: {
          username: usr?.username || '',
          nombre: usr?.nombre || '',
          email: usr?.email || '',
          password: '',
          grupo_id: usr?.grupo_id ? String(usr.grupo_id) : (grupos[0]?.id ? String(grupos[0].id) : ''),
          contacto_id: usr?.contacto_id ? String(usr.contacto_id) : '',
          crear_contacto: !usr,
          tipo_documento: usr?.contacto_tipo_doc || 'DNI',
          cuit: usr?.contacto_cuit || '',
          direccion: usr?.contacto_direccion || '',
          activo: usr ? Boolean(usr.activo) : true,
        },
        fields: [
          { name: 'username', label: 'Usuario', type: 'text', required: true, disabled: Boolean(usr), placeholder: 'Ej: jperez', help: usr ? 'El nombre de usuario no se puede cambiar.' : undefined },
          { name: 'nombre', label: 'Nombre completo', type: 'text', required: true, placeholder: 'Juan Pérez' },
          { name: 'email', label: 'Email', type: 'email', placeholder: 'juan@empresa.com' },
          { name: 'password', label: usr ? 'Nueva contraseña (opcional, mín. 8)' : 'Contraseña (mín. 8)', type: 'password', required: !usr, placeholder: '••••••••' },
          {
            name: 'grupo_id',
            label: 'Grupo',
            type: 'select',
            required: true,
            options: grupos.map(g => ({ value: String(g.id), label: g.nombre })),
          },
          {
            name: 'contacto_id',
            label: 'Contacto vinculado',
            type: 'select',
            options: [{ value: '', label: '-- Sin vincular / Crear nuevo --' }, ...(Array.isArray(contactos) ? contactos : []).map(c => ({ value: String(c.id), label: `${c.nombre}${c.cuit ? ` (${c.cuit})` : ''}` }))],
          },
          { name: 'crear_contacto', label: 'Crear contacto automático si no elegiste uno', type: 'checkbox' },
          {
            name: 'tipo_documento',
            label: 'Tipo de documento',
            type: 'select',
            options: ['DNI', 'CUIL', 'CUIT', 'Pasaporte', 'Otro'].map(v => ({ value: v, label: v })),
          },
          { name: 'cuit', label: 'N° Documento / CUIT', type: 'text', placeholder: 'Ej: 30123456' },
          { name: 'direccion', label: 'Dirección', type: 'text', placeholder: 'Av. Siempre Viva 123' },
          { name: 'activo', label: 'Usuario activo', type: 'checkbox' },
        ],
        onSubmit: async (data) => {
          const payload = {
            username: data.username,
            nombre: data.nombre,
            email: data.email,
            grupo_id: Number(data.grupo_id),
            activo: Boolean(data.activo),
          };
          if (data.contacto_id) payload.contacto_id = Number(data.contacto_id);
          else {
            payload.crear_contacto = Boolean(data.crear_contacto);
            payload.tipo_documento = data.tipo_documento;
            payload.cuit = data.cuit;
            payload.direccion = data.direccion;
          }
          if (String(data.password || '')) payload.password = String(data.password);
          try {
            if (usr) {
              await api(`/api/usuarios/${usr.id}`, { method: 'PUT', body: JSON.stringify(payload) });
              toast('Usuario actualizado');
            } else {
              await api('/api/usuarios', { method: 'POST', body: JSON.stringify(payload) });
              toast('Usuario creado');
            }
            await loadAndDraw();
            return true;
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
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

      <div class="card">
        <div class="card-header">
          <div>
            <h2>Usuarios</h2>
            <p class="subtitle">Administrá cuentas de acceso, grupos asignados y estado.</p>
          </div>
          <button type="button" id="btn-nuevo-usuario" class="btn btn-primary btn-sm">+ Nuevo Usuario</button>
        </div>

        <div id="seg-usuarios-table"></div>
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
        { label: 'Permisos', render: g => `<span class="sx-6b9c17">${renderGroupPerms(g)}</span>` },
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
        {
          label: 'Acciones',
          render: u => `<div class="actions">${renderActionBtn({ icon: 'edit', title: 'Editar usuario', attrs: { 'data-edit-usr': u.id } })}${u.activo && u.email ? renderActionBtn({ icon: 'send', title: 'Enviar recupero de contraseña', attrs: { 'data-recupero-usr': u.id } }) : ''}</div>`,
        },
      ],
    });

    container.querySelector('#btn-nuevo-grupo')?.addEventListener('click', () => openGrupoModal(null));
    container.querySelector('#btn-nuevo-usuario')?.addEventListener('click', () => openUsuarioModal(null));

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

    container.querySelectorAll('[data-edit-usr]').forEach(btn => btn.addEventListener('click', () => {
      const u = usuarios.find(x => String(x.id) === String(btn.dataset.editUsr)) || null;
      if (u) openUsuarioModal(u);
    }));

    container.querySelectorAll('[data-recupero-usr]').forEach(btn => btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const u = usuarios.find(x => String(x.id) === String(btn.dataset.recuperoUsr)) || null;
      if (u) enviarRecupero(u, btn);
    }));
  }

  await loadAndDraw();
}
