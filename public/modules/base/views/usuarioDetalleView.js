import { api, toast } from '../../../lib/api.js';
import { esc } from '../../../lib/format.js';
import { mountViewSchema } from '../../../lib/engine/index.js';
import { navigate } from '../../../router.js';
import { PASSWORD_MIN_LENGTH } from '../../../lib/ssotConstants.js';

/**
 * Detalle de usuario (alta y edición por ruta, estándar §16): la misma
 * definición de campos que alimentaba el modal viejo, ahora como ficha.
 */
export async function renderUsuarioDetalleView({ usuarioId = null } = {}) {
  const root = document.getElementById('app-view');
  if (!root) return;

  const [grupos, contactos, usuarios] = await Promise.all([
    api('/api/grupos').catch(() => []),
    api('/api/contactos?limit=500').catch(() => []),
    usuarioId ? api('/api/usuarios').catch(() => []) : Promise.resolve([]),
  ]);

  const usr = usuarioId ? (usuarios || []).find(u => String(u.id) === String(usuarioId)) : null;
  if (usuarioId && !usr) {
    root.innerHTML = `<div class="card"><div class="card-body text-center"><h1>Usuario no encontrado</h1><p class="muted">El usuario solicitado no existe o fue eliminado.</p><a href="/sistema/usuarios" data-link class="btn btn-primary">Volver a Usuarios</a></div></div>`;
    return;
  }

  const state = {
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
  };

  const guardar = async () => {
    const payload = {
      username: String(state.username || '').trim(),
      nombre: String(state.nombre || '').trim(),
      email: String(state.email || '').trim(),
      grupo_id: Number(state.grupo_id),
      activo: Boolean(state.activo),
    };
    if (state.contacto_id) payload.contacto_id = Number(state.contacto_id);
    else {
      payload.crear_contacto = Boolean(state.crear_contacto);
      payload.tipo_documento = state.tipo_documento;
      payload.cuit = state.cuit;
      payload.direccion = state.direccion;
    }
    if (String(state.password || '')) payload.password = String(state.password);
    if (!payload.username || !payload.nombre) { toast('Usuario y nombre son obligatorios', true); return; }
    if (!usr && !payload.password) { toast('La contraseña es obligatoria para crear el usuario', true); return; }
    if (!payload.grupo_id) { toast('Elegí un grupo para el usuario', true); return; }
    try {
      if (usr) {
        await api(`/api/usuarios/${usr.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('Usuario actualizado');
      } else {
        await api('/api/usuarios', { method: 'POST', body: JSON.stringify(payload) });
        toast('Usuario creado');
      }
      navigate('/sistema/usuarios');
    } catch (err) { toast(err.message, true); }
  };

  const enviarRecupero = async () => {
    if (!usr?.id) return;
    try {
      const res = await api(`/api/usuarios/${usr.id}/enviar-recupero`, { method: 'POST', body: JSON.stringify({}) });
      if (res?.sent_via === 'smtp') toast(`Enviamos el enlace de recuperación a ${usr.email || 'su correo'}`);
      else toast('SMTP no configurado: el enlace quedó solo en la consola del servidor (no llegó al usuario).', true);
    } catch (err) { toast(err.message, true); }
  };

  mountViewSchema(root, {
    entity: 'usuarios',
    breadcrumb: { label: 'Usuarios y Permisos', href: '/sistema/usuarios' },
    title: usr ? `Editar Usuario — ${esc(usr.username)}` : 'Nuevo Usuario',
    subtitle: 'Cuenta de acceso al sistema y su vínculo con el contacto.',
    statusbar: {
      actions: [
        { label: 'Volver a Usuarios', href: '/sistema/usuarios' },
        ...(usr ? [{ label: 'Enviar recupero de contraseña', onClick: enviarRecupero }] : []),
        { label: usr ? 'Guardar Usuario' : 'Crear Usuario', primary: true, onClick: guardar },
      ],
    },
    state,
    sheet: {
      groups: [{
        fields: [
          { name: 'username', label: 'Usuario', type: 'text', required: true, disabled: Boolean(usr), placeholder: 'Ej: jperez', help: usr ? 'El nombre de usuario no se puede cambiar.' : undefined },
          { name: 'nombre', label: 'Nombre completo', type: 'text', required: true, placeholder: 'Juan Pérez' },
          { name: 'email', label: 'Email', type: 'email', placeholder: 'juan@empresa.com' },
          { name: 'password', label: usr ? `Nueva contraseña (opcional, mín. ${PASSWORD_MIN_LENGTH})` : `Contraseña (mín. ${PASSWORD_MIN_LENGTH})`, type: 'password', required: !usr, placeholder: '••••••••', help: `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.` },
          {
            name: 'grupo_id',
            label: 'Grupo',
            type: 'select',
            required: true,
            options: (grupos || []).map(g => ({ value: String(g.id), label: g.nombre })),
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
      }],
    },
  });
}
