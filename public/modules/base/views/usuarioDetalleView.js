import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTime } from '../../../lib/format.js';
import { mountViewSchema, showConfirmModal, renderDataTable, createModal } from '../../../lib/engine/index.js';
import { navigate } from '../../../router.js';
import { PASSWORD_MIN_LENGTH } from '../../../lib/ssotConstants.js';

/**
 * Detalle de usuario (alta y edición por ruta, estándar §16): la misma
 * definición de campos que alimentaba el modal viejo, ahora como ficha.
 */
export async function renderUsuarioDetalleView({ usuarioId = null } = {}) {
  const root = document.getElementById('app-view');
  if (!root) return;

  const [grupos, contactos, usuarios, empresas] = await Promise.all([
    api('/api/grupos').catch(() => []),
    api('/api/contactos?limit=500').catch(() => []),
    usuarioId ? api('/api/usuarios').catch(() => []) : Promise.resolve([]),
    api('/api/config/empresas').catch(() => []),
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
    firma_correo: usr?.firma_correo || '',
    password: '',
    grupo_id: usr?.grupo_id ? String(usr.grupo_id) : (grupos[0]?.id ? String(grupos[0].id) : ''),
    contacto_id: usr?.contacto_id ? String(usr.contacto_id) : '',
    tipo_documento: usr?.contacto_tipo_doc || 'DNI',
    cuit: usr?.contacto_cuit || '',
    direccion: usr?.contacto_direccion || '',
    activo: usr ? Boolean(usr.activo) : true,
    empresa_ids: Array.isArray(usr?.empresa_ids) ? usr.empresa_ids.map(String) : [],
  };
  const empresasActivas = (Array.isArray(empresas) ? empresas : []).filter(e => Number(e.activa ?? 1) === 1);

  const guardar = async () => {
    const payload = {
      username: String(state.username || '').trim(),
      nombre: String(state.nombre || '').trim(),
      email: String(state.email || '').trim(),
      firma_correo: String(state.firma_correo || ''),
      grupo_id: Number(state.grupo_id),
      activo: Boolean(state.activo),
      empresa_ids: (Array.isArray(state.empresa_ids) ? state.empresa_ids : []).map(Number),
    };
    if (state.contacto_id) payload.contacto_id = Number(state.contacto_id);
    // Documento y domicilio viajan siempre: el backend los refleja en el contacto vinculado.
    payload.tipo_documento = state.tipo_documento;
    payload.cuit = state.cuit;
    payload.direccion = state.direccion;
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

  const verSecretoTotp = async () => {
    if (!usr?.id) return;
    try {
      const res = await api(`/api/usuarios/${usr.id}/totp-secret/ver`, { method: 'POST', body: JSON.stringify({}) });
      createModal({
        title: `Secreto 2FA de ${usr.username}`,
        bodyHtml: `
          <p class="muted">Este secreto genera los códigos de verificación de ${esc(usr.username)}. La vista quedó registrada en su auditoría de accesos. Los códigos de recuperación no se pueden mostrar: están guardados hasheados.</p>
          <div class="form-grid">
            <label class="full"><span>Secreto (código manual)</span><textarea rows="2" readonly id="usr-totp-secret">${esc(res.secretFormateado || res.secret || '')}</textarea></label>
            <label class="full"><span>URI del authenticator</span><textarea rows="2" readonly id="usr-totp-uri">${esc(res.otpauth || '')}</textarea></label>
          </div>`,
        footerHtml: `
          <button type="button" class="btn btn-sm" data-copy-secret>Copiar secreto</button>
          <button type="button" class="btn btn-sm" data-copy-uri>Copiar URI</button>
          <button type="button" class="btn btn-sm btn-primary" data-close-modal>Cerrar</button>`,
        onMount: (el) => {
          const copiar = async (texto, okMsg) => {
            try { await navigator.clipboard.writeText(texto); toast(okMsg); }
            catch { toast('Copialo con Ctrl+C desde el cuadro de texto.', true); }
          };
          el.querySelector('[data-copy-secret]')?.addEventListener('click', () => copiar(res.secretFormateado || res.secret || '', 'Secreto copiado'));
          el.querySelector('[data-copy-uri]')?.addEventListener('click', () => copiar(res.otpauth || '', 'URI copiada'));
        },
      });
    } catch (err) { toast(err.message, true); }
  };

  const resetearTotp = async () => {
    if (!usr?.id) return;
    const ok = await showConfirmModal({
      title: 'Resetear verificación en dos pasos',
      message: `Se va a desactivar el 2FA de ${usr.username}. La próxima vez que ingrese va a tener que configurarlo de nuevo. ¿Continuar?`,
      confirmText: 'Resetear 2FA',
    });
    if (!ok) return;
    try {
      await api(`/api/usuarios/${usr.id}/totp-reset`, { method: 'POST', body: JSON.stringify({}) });
      toast('Verificación en dos pasos reseteada');
      renderUsuarioDetalleView({ usuarioId: usr.id });
    } catch (err) { toast(err.message, true); }
  };

  const enviarRecupero = async () => {
    if (!usr?.id) return;
    try {
      const res = await api(`/api/usuarios/${usr.id}/enviar-recupero`, { method: 'POST', body: JSON.stringify({}) });
      if (res?.sent_via === 'smtp') toast(`Enviamos el enlace de recuperación a ${usr.email || 'su correo'}`);
      else toast('No se pudo enviar el recupero: el correo del servidor no está configurado o falló. Cargá una contraseña nueva desde la ficha.', true);
    } catch (err) { toast(err.message, true); }
  };

  const eventoAccesoLabel = { login_ok: 'Ingreso', login_fallido: 'Ingreso fallido', logout: 'Salida', cambio_empresa: 'Cambio de empresa', login_totp_pendiente: 'Segundo paso pendiente', login_totp_ok: 'Código 2FA correcto', login_totp_fallido: 'Código 2FA inválido', login_totp_bloqueado: 'Segundo paso bloqueado', login_recuperacion_ok: 'Ingreso con código de recuperación', totp_alta_iniciada: 'Alta 2FA iniciada', totp_alta_fallida: 'Alta 2FA fallida', totp_activado: '2FA activado', totp_desactivado: '2FA desactivado', totp_desactivacion_fallida: 'Desactivación 2FA fallida', totp_codigos_regenerados: 'Códigos de recuperación regenerados', totp_codigos_regeneracion_fallida: 'Regeneración de códigos fallida', totp_reset_admin: '2FA reseteado por administrador', totp_secret_visto_admin: 'Secreto 2FA visto por administrador', login_totp_omitido_dispositivo: 'Ingreso sin código (dispositivo confiable)', dispositivo_revocado: 'Dispositivo confiable revocado' };
  const renderAccesos = (host) => {
    if (!host || !usr?.id) return;
    host.innerHTML = '<span class="muted text-sm">Cargando accesos…</span>';
    api(`/api/usuarios/${usr.id}/accesos?pageSize=50`)
      .then((res) => {
        const items = Array.isArray(res) ? res : (res?.items || []);
        renderDataTable(host, {
          rows: items,
          emptyText: 'Todavía no hay accesos registrados.',
          columns: [
            { label: 'Evento', render: (a) => esc(eventoAccesoLabel[a.evento] || a.evento) },
            { label: 'Fecha', render: (a) => esc(fmtDateTime(a.creado_en)) },
            { label: 'IP', render: (a) => a.ip ? esc(a.ip) : '<span class="muted">—</span>' },
            { label: 'Detalle', render: (a) => a.motivo_fallo ? `<span class="text-danger text-sm">${esc(a.motivo_fallo)}</span>` : '<span class="muted">—</span>' },
          ],
        });
        const titulo = host.closest('.card')?.querySelector('h2');
        if (titulo && usr.ultimo_acceso_en) titulo.innerHTML = `Accesos <span class="muted text-sm">· último ${esc(fmtDateTime(usr.ultimo_acceso_en))}</span>`;
      })
      .catch(() => { host.innerHTML = '<span class="muted text-sm">No se pudieron cargar los accesos.</span>'; });
  };

  mountViewSchema(root, {
    entity: 'usuarios',
    breadcrumb: { label: 'Usuarios', href: '/sistema/usuarios' },
    title: usr ? `Editar Usuario — ${esc(usr.username)}` : 'Nuevo Usuario',
    subtitle: 'Cuenta de acceso al sistema y su vínculo con el contacto.',
    statusbar: {
      actions: [
        { label: 'Volver a Usuarios', href: '/sistema/usuarios' },
        ...(usr?.totp_activo ? [{ label: 'Ver secreto 2FA', onClick: verSecretoTotp }, { label: 'Resetear 2FA', onClick: resetearTotp }] : []),
        ...(usr ? [{ label: 'Enviar recupero de contraseña', onClick: enviarRecupero }] : []),
        { label: usr ? 'Guardar Usuario' : 'Crear Usuario', primary: true, onClick: guardar },
      ],
    },
    state,
    sheet: {
      groups: [{
        fields: [
          { name: 'username', label: 'Usuario', type: 'text', required: true, disabled: Boolean(usr), placeholder: 'Ej: jperez', help: usr ? 'El nombre de usuario no se puede cambiar.' : undefined },
          { name: 'nombre', label: 'Nombre completo', type: 'text', required: true, placeholder: 'Juan Pérez', help: 'Se refleja en el contacto vinculado (la misma persona que edita sus datos en Mis datos del portal).' },
          { name: 'email', label: 'Email', type: 'email', placeholder: 'juan@empresa.com', help: 'Se refleja en el contacto vinculado y es la dirección de recupero de la contraseña.' },
          { name: 'firma_correo', label: 'Firma personal de correo (HTML)', type: 'textarea', placeholder: 'Ej: <p>Saludos,<br><strong>Juan Pérez</strong> · Mi Empresa</p>', help: 'Se anexa a los correos que enviés con tu usuario, salvo que el envío indique una firma puntual.', full: true },
          {
            name: 'password',
            label: usr ? `Nueva contraseña (opcional, mín. ${PASSWORD_MIN_LENGTH})` : `Contraseña (mín. ${PASSWORD_MIN_LENGTH})`,
            type: 'custom',
            required: !usr,
            help: `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`,
            render: (host, st) => {
              host.innerHTML = `
                <div class="ve-toolbar-actions">
                  <input type="password" id="usr-password-input" autocomplete="new-password" placeholder="••••••••" value="${esc(st.password || '')}" />
                  <button type="button" class="btn btn-secondary" id="usr-btn-generar-password">Generar</button>
                  <button type="button" class="btn btn-secondary" id="usr-btn-copiar-password" title="Copiar contraseña" aria-label="Copiar contraseña">Copiar</button>
                </div>`;
              const input = host.querySelector('#usr-password-input');
              input?.addEventListener('input', (e) => { st.password = e.target.value; });
              host.querySelector('#usr-btn-generar-password')?.addEventListener('click', async (e) => {
                const btn = e.currentTarget;
                btn.disabled = true;
                try {
                  const res = await api('/api/usuarios/generar-password', { method: 'POST', body: JSON.stringify({}) });
                  st.password = res.password;
                  if (input) {
                    input.value = res.password;
                    input.type = 'text';
                    input.select();
                  }
                  try {
                    await navigator.clipboard.writeText(res.password);
                    toast('Contraseña generada y copiada al portapapeles');
                  } catch {
                    toast('Contraseña generada: copiala con Ctrl+C', true);
                  }
                } catch (err) {
                  toast(err.message, true);
                } finally {
                  btn.disabled = false;
                }
              });
              host.querySelector('#usr-btn-copiar-password')?.addEventListener('click', async () => {
                if (!st.password) {
                  toast('Todavía no hay contraseña para copiar', true);
                  return;
                }
                try {
                  await navigator.clipboard.writeText(st.password);
                  toast('Contraseña copiada');
                } catch {
                  input?.select();
                  toast('Seleccioná la contraseña y copiala con Ctrl+C', true);
                }
              });
            },
          },
          {
            name: 'grupo_id',
            label: 'Grupo',
            type: 'select',
            required: true,
            options: (grupos || []).map(g => ({ value: String(g.id), label: g.nombre })),
          },
          {
            name: 'empresa_ids',
            label: 'Empresas habilitadas',
            widget: 'tags',
            placeholder: 'Seleccionar empresas…',
            help: usr?.es_admin
              ? 'Los administradores ven todas las empresas activas; esta selección aplica a usuarios no administradores.'
              : empresasActivas.length > 1
                ? 'Empresas entre las que puede cambiar este usuario desde el selector superior. Sin selección, solo ve la primera activa.'
                : undefined,
            options: empresasActivas.map(e => ({ value: String(e.id), label: `${e.nombre_fantasia || e.razon_social}${e.cuit ? ` (${e.cuit})` : ''}` })),
          },
          {
            name: 'contacto_id',
            label: 'Contacto vinculado',
            type: 'select',
            options: [{ value: '', label: '-- Sin vincular / Crear nuevo --' }, ...(Array.isArray(contactos) ? contactos : []).map(c => ({ value: String(c.id), label: `${c.nombre}${c.cuit ? ` (${c.cuit})` : ''}` }))],
          },
          {
            name: 'tipo_documento',
            label: 'Tipo de documento',
            type: 'select',
            options: ['DNI', 'CUIL', 'CUIT', 'Pasaporte', 'Otro'].map(v => ({ value: v, label: v })),
          },
          { name: 'cuit', label: 'N° Documento / CUIT', type: 'text', placeholder: 'Ej: 30123456', help: 'Se refleja en el contacto vinculado.' },
          { name: 'direccion', label: 'Dirección', type: 'text', placeholder: 'Av. Siempre Viva 123', help: 'Se refleja en el contacto vinculado.' },
          { name: 'activo', label: 'Usuario activo', type: 'checkbox' },
        ],
      }],
      tabs: usr ? [{
        id: 'accesos',
        label: 'Accesos',
        html: `
          <div class="card">
            <div class="card-header"><div><h2>Accesos</h2></div></div>
            <div id="usr-accesos-host"></div>
          </div>
        `,
        onMount: (panel) => renderAccesos(panel.querySelector('#usr-accesos-host')),
      }] : [],
    },
  });
}
