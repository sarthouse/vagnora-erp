import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTimeAr, avatarHtml, renderActionBtn, cargarConFallback } from '../../../lib/format.js';
import { mountPageView, showFormModal } from '../../../lib/engine/index.js';
import { registerRouteUnmount } from '../../../router.js';

/**
 * Mensajeria interna: lateral con canales y conversaciones directas, hilo
 * principal al estilo chat. La carcasa sigue siendo mountPageView.
 */
export async function renderMensajesView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  let conversaciones = { canales: [], directos: [], usuarios: [] };
  let seleccion = null; // { tipo: 'canal' | 'dm', id }
  let temporizador = null;

  const hiloEl = () => root.querySelector('#msg-hilo');
  const headEl = () => root.querySelector('#msg-hilo-head');
  const inputEl = () => root.querySelector('#msg-input');
  const enviarBtnEl = () => root.querySelector('#msg-enviar');

  const pintarVacio = (texto) => {
    const hilo = hiloEl();
    if (hilo) hilo.innerHTML = `<div class="msg-vacio">${esc(texto)}</div>`;
  };

  const pintarSidebar = () => {
    const canalesEl = root.querySelector('#msg-canales');
    const dmsEl = root.querySelector('#msg-dms');
    const usuariosEl = root.querySelector('#msg-usuarios');
    if (!canalesEl || !dmsEl || !usuariosEl) return;

    canalesEl.innerHTML = conversaciones.canales.length
      ? conversaciones.canales.map((c) => `
          <button type="button" class="msg-item ${seleccion?.tipo === 'canal' && seleccion.id === c.id ? 'is-active' : ''}" data-msg-canal="${c.id}">
            <span class="msg-canal-icon" aria-hidden="true">#</span>
            <span class="msg-item-texts">
              <span class="msg-item-name">${esc(c.nombre)}${c.no_leidos ? `<span class="msg-unread">${c.no_leidos}</span>` : ''}</span>
              <span class="msg-item-preview">${c.no_leidos ? '' : ''}${esc(c.ultimo_mensaje ? `${c.ultimo_mensaje.remitente_nombre}: ${c.ultimo_mensaje.cuerpo}` : 'Sin mensajes todavía')}</span>
            </span>
          </button>`).join('')
      : '<p class="muted">Sin canales. Creá el primero con el botón +.</p>';

    dmsEl.innerHTML = conversaciones.directos.length
      ? conversaciones.directos.map((d) => `
          <button type="button" class="msg-item ${seleccion?.tipo === 'dm' && seleccion.id === d.usuario_id ? 'is-active' : ''}" data-msg-dm="${d.usuario_id}">
            ${avatarHtml({ id: d.usuario_id, nombre: d.nombre })}
            <span class="msg-item-texts">
              <span class="msg-item-name">${esc(d.nombre)}${d.no_leidos ? `<span class="msg-unread">${d.no_leidos}</span>` : ''}</span>
              <span class="msg-item-preview">${esc(d.ultimo_mensaje?.cuerpo || '')}</span>
            </span>
          </button>`).join('')
      : '<p class="muted">Todavía no hay conversaciones directas.</p>';

    usuariosEl.innerHTML = conversaciones.usuarios.length
      ? conversaciones.usuarios.map((u) => `
          <button type="button" class="msg-item" data-msg-dm="${u.id}">
            ${avatarHtml(u)}
            <span class="msg-item-texts"><span class="msg-item-name">${esc(u.nombre)}</span></span>
          </button>`).join('')
      : '<p class="muted">No hay otros usuarios en la empresa.</p>';

    canalesEl.querySelectorAll('[data-msg-canal]').forEach((btn) => {
      btn.addEventListener('click', () => abrirCanal(Number(btn.dataset.msgCanal)));
    });
    root.querySelectorAll('[data-msg-dm]').forEach((btn) => {
      btn.addEventListener('click', () => abrirDM(Number(btn.dataset.msgDm)));
    });
  };

  const pintarHilo = (mensajes) => {
    const hilo = hiloEl();
    if (!hilo) return;
    if (!mensajes.length) {
      hilo.innerHTML = '<div class="msg-vacio">Todavía no hay mensajes acá. Escribí el primero abajo.</div>';
      return;
    }
    const grupos = [];
    for (const m of mensajes) {
      const ultimo = grupos[grupos.length - 1];
      if (ultimo && ultimo.remitente_usuario_id === m.remitente_usuario_id) ultimo.lineas.push(m);
      else grupos.push({ remitente_usuario_id: m.remitente_usuario_id, remitente_nombre: m.remitente_nombre, lineas: [m] });
    }
    hilo.innerHTML = grupos.map((g) => `
      <div class="msg-grupo">
        ${avatarHtml({ id: g.remitente_usuario_id, nombre: g.remitente_nombre })}
        <div class="msg-grupo-cuerpo">
          <div class="msg-grupo-head">
            <span class="msg-grupo-nombre">${esc(g.remitente_nombre || 'Usuario')}</span>
            <span class="msg-grupo-hora">${esc(fmtDateTimeAr(g.lineas[g.lineas.length - 1].creado_en))}</span>
          </div>
          ${g.lineas.map((m) => `<div class="msg-linea">${m.asunto ? `<span class="msg-asunto">${esc(m.asunto)}</span><br>` : ''}${esc(m.cuerpo)}</div>`).join('')}
        </div>
      </div>`).join('');
    hilo.scrollTop = hilo.scrollHeight;
  };

  const refrescarSidebar = async () => {
    const datos = await api('/api/mensajes/conversaciones').catch(() => null);
    if (datos) {
      conversaciones = datos;
      pintarSidebar();
    }
    return datos;
  };

  const abrirCanal = async (canalId) => {
    seleccion = { tipo: 'canal', id: canalId };
    pintarSidebar();
    const head = headEl();
    const hilo = await api(`/api/mensajes/canales/${canalId}/mensajes`).catch((err) => { toast(err.message, true); return null; });
    if (!hilo) return;
    if (head) {
      head.innerHTML = `<span class="msg-canal-icon" aria-hidden="true">#</span><span><span class="msg-hilo-head-nombre">${esc(hilo.canal.nombre)}</span>${hilo.canal.descripcion ? `<div class="msg-hilo-head-desc">${esc(hilo.canal.descripcion)}</div>` : ''}</span>`;
    }
    pintarHilo(hilo.mensajes);
    inputEl()?.focus();
    await refrescarSidebar();
  };

  const abrirDM = async (usuarioId) => {
    seleccion = { tipo: 'dm', id: usuarioId };
    pintarSidebar();
    const head = headEl();
    const hilo = await api(`/api/mensajes/hilos/${usuarioId}`).catch((err) => { toast(err.message, true); return null; });
    if (!hilo) return;
    if (head) {
      head.innerHTML = `${avatarHtml(hilo.otro)}<span class="msg-hilo-head-nombre">${esc(hilo.otro.nombre)}</span>`;
    }
    pintarHilo(hilo.mensajes);
    inputEl()?.focus();
    await refrescarSidebar();
  };

  const enviar = async () => {
    const inp = inputEl();
    const cuerpo = (inp?.value || '').trim();
    if (!cuerpo || !seleccion) return;
    const btn = enviarBtnEl();
    if (btn) btn.disabled = true;
    try {
      if (seleccion.tipo === 'canal') {
        await api(`/api/mensajes/canales/${seleccion.id}/mensajes`, { method: 'POST', body: { cuerpo } });
      } else {
        await api('/api/mensajes', { method: 'POST', body: { destinatario_usuario_id: seleccion.id, cuerpo } });
      }
      inp.value = '';
      if (seleccion.tipo === 'canal') await abrirCanal(seleccion.id);
      else await abrirDM(seleccion.id);
    } catch (err) {
      toast(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
      inp?.focus();
    }
  };

  const nuevoCanal = async () => {
    const vals = await showFormModal({
      title: 'Nuevo canal',
      submitLabel: 'Crear canal',
      fields: [
        { name: 'nombre', label: 'Nombre *', placeholder: 'Ej: Producción' },
        { name: 'descripcion', label: 'Descripción' },
        {
          name: 'miembro_ids', label: 'Integrantes', type: 'multiselect',
          items: (conversaciones.usuarios || []).map((u) => ({ value: String(u.id), label: u.nombre })),
          placeholder: 'Elegí usuarios…',
        },
      ],
    });
    if (!vals?.nombre?.trim()) return;
    try {
      const canal = await api('/api/mensajes/canales', {
        method: 'POST',
        body: {
          nombre: vals.nombre.trim(),
          descripcion: vals.descripcion || '',
          miembro_ids: (vals.miembro_ids || []).map(Number),
        },
      });
      toast(`Canal ${canal.nombre} creado`);
      await refrescarSidebar();
      await abrirCanal(canal.id);
    } catch (err) {
      toast(err.message, true);
    }
  };

  const nuevoDirecto = async () => {
    const vals = await showFormModal({
      title: 'Nuevo mensaje directo',
      submitLabel: 'Abrir conversación',
      fields: [
        {
          name: 'destinatario_usuario_id', label: 'Destinatario *', type: 'select', required: true, value: '',
          options: [{ value: '', label: 'Elegí un usuario…' }, ...(conversaciones.usuarios || []).map((u) => ({ value: String(u.id), label: u.nombre }))],
        },
      ],
    });
    if (vals?.destinatario_usuario_id) await abrirDM(Number(vals.destinatario_usuario_id));
  };

  mountPageView(root, {
    title: 'Mensajes internos',
    subtitle: 'Conversaciones y canales con las personas de tu empresa.',
    actions: [{ label: '+ Nuevo mensaje', primary: true, onClick: nuevoDirecto }],
    bodyHtml: `
      <div class="msg-layout">
        <aside class="msg-side" aria-label="Canales y conversaciones">
          <div class="msg-side-head"><span>Canales</span>${renderActionBtn({ icon: 'plus', title: 'Nuevo canal', attrs: { id: 'msg-nuevo-canal' } })}</div>
          <nav id="msg-canales"></nav>
          <div class="msg-side-head"><span>Conversaciones</span></div>
          <nav id="msg-dms"></nav>
          <div class="msg-side-head"><span>Usuarios</span></div>
          <nav id="msg-usuarios"></nav>
        </aside>
        <section class="msg-main" aria-label="Conversación">
          <header class="msg-hilo-head" id="msg-hilo-head"><span class="msg-hilo-head-nombre">Mensajes internos</span></header>
          <div class="msg-hilo" id="msg-hilo"><div class="msg-vacio">Cargando…</div></div>
          <div class="msg-composer">
            <textarea id="msg-input" rows="2" placeholder="Escribí un mensaje para este canal o conversación…"></textarea>
            <button type="button" class="btn btn-primary" id="msg-enviar">Enviar</button>
          </div>
        </section>
      </div>`,
  });

  root.querySelector('#msg-nuevo-canal')?.addEventListener('click', nuevoCanal);
  root.querySelector('#msg-enviar')?.addEventListener('click', enviar);
  root.querySelector('#msg-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); enviar(); }
  });

  const { valores: [datos], fallos } = await cargarConFallback([() => api('/api/mensajes/conversaciones')], [{ canales: [], directos: [], usuarios: [] }]);
  if (fallos > 0) toast('No se pudo cargar toda la mensajería interna.', true);
  conversaciones = datos || { canales: [], directos: [], usuarios: [] };
  pintarSidebar();

  if (conversaciones.canales.length) await abrirCanal(conversaciones.canales[0].id);
  else if (conversaciones.directos.length) await abrirDM(conversaciones.directos[0].usuario_id);
  else pintarVacio('Elegí un usuario de la izquierda para empezar una conversación, o creá un canal nuevo.');

  temporizador = setInterval(async () => {
    if (!document.contains(root)) return;
    const hilo = hiloEl();
    const cercaDelFondo = hilo ? (hilo.scrollHeight - hilo.scrollTop - hilo.clientHeight < 40) : true;
    await refrescarSidebar();
    if (!seleccion || !cercaDelFondo) return;
    if (seleccion.tipo === 'canal') {
      const datosHilo = await api(`/api/mensajes/canales/${seleccion.id}/mensajes`).catch(() => null);
      if (datosHilo) pintarHilo(datosHilo.mensajes);
    } else {
      const datosHilo = await api(`/api/mensajes/hilos/${seleccion.id}`).catch(() => null);
      if (datosHilo) pintarHilo(datosHilo.mensajes);
    }
  }, 12000);
  registerRouteUnmount(() => { if (temporizador) clearInterval(temporizador); });
}
