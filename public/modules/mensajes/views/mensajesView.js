import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTimeAr, avatarHtml, renderActionBtn, cargarConFallback } from '../../../lib/format.js';
import { mountPageView, showFormModal, createModal } from '../../../lib/engine/index.js';
import { registerRouteUnmount } from '../../../router.js';

const EMOJIS = ['😀', '😂', '😍', '👍', '👎', '🙏', '👏', '🔥', '✅', '❌', '⚠️', '🚀', '🎉', '💪', '👌', '🙂', '😎', '🤔', '👋', '❤️', '💯', '📌', '📎', '🙌'];

/**
 * Conversaciones: lateral con canales y conversaciones directas, hilo
 * principal al estilo chat. Transporte en tiempo real por SSE con
 * respaldo de polling. Llamadas de voz y video 1 a 1 por WebRTC con
 * senalizacion sobre el mismo canal de eventos.
 */
export async function renderMensajesView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  const yo = window.__currentUser || {};
  let conversaciones = { canales: [], directos: [], usuarios: [] };
  let seleccion = null; // { tipo: 'canal' | 'dm', id }
  let mensajesActuales = [];
  let hayMas = false;
  let filtroBusqueda = '';
  let adjuntoPendiente = null; // { url, nombre }
  let temporizador = null;
  let fuenteEventos = null;
  let sseVivo = false;
  let llamada = null; // { pc, streamLocal, remotoId, video, cerrarModal, entranteOferta }

  const hiloEl = () => root.querySelector('#msg-hilo');
  const headEl = () => root.querySelector('#msg-hilo-head');
  const inputEl = () => root.querySelector('#msg-input');
  const enviarBtnEl = () => root.querySelector('#msg-enviar');

  const haceCuanto = (iso) => {
    if (!iso) return 'sin conexión registrada';
    const dif = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(dif) || dif < 45000) return 'ahora';
    const min = Math.floor(dif / 60000);
    if (min < 60) return `hace ${min} min`;
    const hs = Math.floor(min / 60);
    if (hs < 24) return `hace ${hs} h`;
    const dias = Math.floor(hs / 24);
    if (dias < 7) return `hace ${dias} d`;
    return fmtDateTimeAr(iso);
  };

  const enLinea = (u) => u?.ultima_conexion_en && (Date.now() - new Date(u.ultima_conexion_en).getTime() < 45000);

  const conPresencia = (usuario) => {
    const estado = usuario.estado_presencia || 'disponible';
    const titulo = enLinea(usuario)
      ? `${estado}${usuario.estado_texto ? ` · ${usuario.estado_texto}` : ''}`
      : `Última conexión: ${haceCuanto(usuario.ultima_conexion_en)}`;
    return `<span class="msg-avatar-wrap">${avatarHtml(usuario)}<span class="msg-presencia msg-presencia-${esc(estado)}" title="${esc(titulo)}" aria-hidden="true"></span></span>`;
  };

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
              <span class="msg-item-preview">${esc(c.ultimo_mensaje ? `${c.ultimo_mensaje.remitente_nombre}: ${c.ultimo_mensaje.cuerpo}` : 'Sin mensajes todavía')}</span>
            </span>
          </button>`).join('')
      : '<p class="muted">Sin canales. Creá el primero con el botón +.</p>';

    dmsEl.innerHTML = conversaciones.directos.length
      ? conversaciones.directos.map((d) => `
          <button type="button" class="msg-item ${seleccion?.tipo === 'dm' && seleccion.id === d.usuario_id ? 'is-active' : ''}" data-msg-dm="${d.usuario_id}">
            ${conPresencia({ id: d.usuario_id, nombre: d.nombre, estado_presencia: d.estado_presencia, estado_texto: d.estado_texto, ultima_conexion_en: d.ultima_conexion_en })}
            <span class="msg-item-texts">
              <span class="msg-item-name">${esc(d.nombre)}${d.no_leidos ? `<span class="msg-unread">${d.no_leidos}</span>` : ''}</span>
              <span class="msg-item-preview">${esc(d.ultimo_mensaje?.cuerpo || '')}</span>
            </span>
          </button>`).join('')
      : '<p class="muted">Todavía no hay conversaciones directas.</p>';

    usuariosEl.innerHTML = conversaciones.usuarios.length
      ? conversaciones.usuarios.map((u) => `
          <button type="button" class="msg-item" data-msg-dm="${u.id}">
            ${conPresencia(u)}
            <span class="msg-item-texts">
              <span class="msg-item-name">${esc(u.nombre)}</span>
              <span class="msg-item-preview">${esc(u.estado_texto || haceCuanto(u.ultima_conexion_en))}</span>
            </span>
          </button>`).join('')
      : '<p class="muted">No hay otros usuarios en la empresa.</p>';

    canalesEl.querySelectorAll('[data-msg-canal]').forEach((btn) => {
      btn.addEventListener('click', () => abrirCanal(Number(btn.dataset.msgCanal)));
    });
    root.querySelectorAll('[data-msg-dm]').forEach((btn) => {
      btn.addEventListener('click', () => abrirDM(Number(btn.dataset.msgDm)));
    });
  };

  const pintarHilo = (mensajes, { conservarScroll = false } = {}) => {
    const hilo = hiloEl();
    if (!hilo) return;
    const visibes = filtroBusqueda
      ? mensajes.filter((m) => `${m.asunto || ''} ${m.cuerpo || ''}`.toLowerCase().includes(filtroBusqueda.toLowerCase()))
      : mensajes;
    if (!visibes.length) {
      hilo.innerHTML = filtroBusqueda
        ? `<div class="msg-vacio">Ningún mensaje coincide con «${esc(filtroBusqueda)}». Escribí /buscar sin texto para limpiar.</div>`
        : '<div class="msg-vacio">Todavía no hay mensajes acá. Escribí el primero abajo.</div>';
      return;
    }
    const altoPrevio = hilo.scrollHeight;
    const arribaPrevio = hilo.scrollTop;
    const cercaPrevio = hilo.scrollHeight - hilo.scrollTop - hilo.clientHeight < 40;
    const grupos = [];
    for (const m of visibes) {
      const ultimo = grupos[grupos.length - 1];
      if (ultimo && ultimo.remitente_usuario_id === m.remitente_usuario_id) ultimo.lineas.push(m);
      else grupos.push({ remitente_usuario_id: m.remitente_usuario_id, remitente_nombre: m.remitente_nombre, lineas: [m] });
    }
    const botonAnterior = hayMas && !filtroBusqueda
      ? '<div class="msg-cargar-ant"><button type="button" class="btn btn-sm" data-msg-anteriores>Cargar mensajes anteriores</button></div>'
      : '';
    hilo.innerHTML = botonAnterior + grupos.map((g) => `
      <div class="msg-grupo">
        ${avatarHtml({ id: g.remitente_usuario_id, nombre: g.remitente_nombre })}
        <div class="msg-grupo-cuerpo">
          <div class="msg-grupo-head">
            <span class="msg-grupo-nombre">${esc(g.remitente_nombre || 'Usuario')}</span>
            <span class="msg-grupo-hora">${esc(fmtDateTimeAr(g.lineas[g.lineas.length - 1].creado_en))}</span>
          </div>
          ${g.lineas.map((m) => `<div class="msg-linea">${m.asunto ? `<span class="msg-asunto">${esc(m.asunto)}</span><br>` : ''}${esc(m.cuerpo)}${m.adjunto_url ? `<span><img class="msg-adjunto-img" src="${esc(m.adjunto_url)}" alt="${esc(m.adjunto_nombre || 'Adjunto')}"></span><span class="msg-adjunto-nombre">${esc(m.adjunto_nombre || 'Adjunto')}</span>` : ''}</div>`).join('')}
        </div>
      </div>`).join('');
    hilo.querySelector('[data-msg-anteriores]')?.addEventListener('click', cargarAnteriores);
    if (conservarScroll) hilo.scrollTop = hilo.scrollHeight - altoPrevio + arribaPrevio;
    else if (cercaPrevio) hilo.scrollTop = hilo.scrollHeight;
  };

  const refrescarSidebar = async () => {
    const datos = await api('/api/mensajes/conversaciones').catch(() => null);
    if (datos) {
      conversaciones = datos;
      pintarSidebar();
    }
    return datos;
  };

  const cargarHiloActual = async () => {
    if (!seleccion) return;
    if (seleccion.tipo === 'canal') {
      const datos = await api(`/api/mensajes/canales/${seleccion.id}/mensajes`).catch(() => null);
      if (datos && seleccion.tipo === 'canal' && seleccion.id === datos.canal.id) {
        mensajesActuales = datos.mensajes;
        hayMas = Boolean(datos.hay_mas);
        pintarHilo(mensajesActuales, { conservarScroll: true });
      }
    } else {
      const datos = await api(`/api/mensajes/hilos/${seleccion.id}`).catch(() => null);
      if (datos && seleccion.tipo === 'dm' && seleccion.id === datos.otro.id) {
        mensajesActuales = datos.mensajes;
        hayMas = Boolean(datos.hay_mas);
        pintarHilo(mensajesActuales, { conservarScroll: true });
      }
    }
  };

  const cargarAnteriores = async () => {
    if (!seleccion || !mensajesActuales.length) return;
    const antesId = mensajesActuales[0].id;
    const datos = seleccion.tipo === 'canal'
      ? await api(`/api/mensajes/canales/${seleccion.id}/mensajes?antes_id=${antesId}`).catch(() => null)
      : await api(`/api/mensajes/hilos/${seleccion.id}?antes_id=${antesId}`).catch(() => null);
    if (!datos) return;
    mensajesActuales = [...(datos.mensajes || []), ...mensajesActuales];
    hayMas = Boolean(datos.hay_mas);
    pintarHilo(mensajesActuales, { conservarScroll: true });
  };

  const abrirCanal = async (canalId) => {
    seleccion = { tipo: 'canal', id: canalId };
    filtroBusqueda = '';
    pintarSidebar();
    const head = headEl();
    const hilo = await api(`/api/mensajes/canales/${canalId}/mensajes`).catch((err) => { toast(err.message, true); return null; });
    if (!hilo) return;
    mensajesActuales = hilo.mensajes;
    hayMas = Boolean(hilo.hay_mas);
    if (head) {
      head.innerHTML = `
        <span class="msg-canal-icon" aria-hidden="true">#</span>
        <span><span class="msg-hilo-head-nombre">${esc(hilo.canal.nombre)}</span>${hilo.canal.descripcion ? `<div class="msg-hilo-head-desc">${esc(hilo.canal.descripcion)}</div>` : ''}</span>
        <span class="msg-head-acciones">
          ${renderActionBtn({ icon: 'video', title: 'Sala virtual del canal', attrs: { id: 'msg-sala-virtual' } })}
          <button type="button" class="btn btn-sm" id="msg-miembros">Miembros</button>
        </span>`;
      head.querySelector('#msg-sala-virtual')?.addEventListener('click', () => {
        window.open(`https://meet.jit.si/Vagnora-${hilo.canal.id}-${encodeURIComponent(hilo.canal.nombre)}`, '_blank', 'noopener');
      });
      head.querySelector('#msg-miembros')?.addEventListener('click', () => abrirMiembros(hilo.canal.id));
    }
    pintarHilo(mensajesActuales);
    inputEl()?.focus();
    await refrescarSidebar();
  };

  const abrirDM = async (usuarioId) => {
    seleccion = { tipo: 'dm', id: usuarioId };
    filtroBusqueda = '';
    pintarSidebar();
    const head = headEl();
    const hilo = await api(`/api/mensajes/hilos/${usuarioId}`).catch((err) => { toast(err.message, true); return null; });
    if (!hilo) return;
    mensajesActuales = hilo.mensajes;
    hayMas = Boolean(hilo.hay_mas);
    if (head) {
      const u = conversaciones.usuarios.find((x) => x.id === hilo.otro.id)
        || conversaciones.directos.find((x) => x.usuario_id === hilo.otro.id);
      head.innerHTML = `
        ${conPresencia({ id: hilo.otro.id, nombre: hilo.otro.nombre, estado_presencia: u?.estado_presencia, estado_texto: u?.estado_texto, ultima_conexion_en: u?.ultima_conexion_en })}
        <span class="msg-hilo-head-nombre">${esc(hilo.otro.nombre)}</span>
        <span class="msg-head-acciones">
          ${renderActionBtn({ icon: 'phone', title: 'Llamada de voz', attrs: { id: 'msg-llamar-voz' } })}
          ${renderActionBtn({ icon: 'video', title: 'Videollamada', attrs: { id: 'msg-llamar-video' } })}
        </span>`;
      head.querySelector('#msg-llamar-voz')?.addEventListener('click', () => iniciarLlamada(hilo.otro.id, false));
      head.querySelector('#msg-llamar-video')?.addEventListener('click', () => iniciarLlamada(hilo.otro.id, true));
    }
    pintarHilo(mensajesActuales);
    inputEl()?.focus();
    await refrescarSidebar();
  };

  const abrirMiembros = async (canalId) => {
    const datos = await api(`/api/mensajes/canales/${canalId}/miembros`).catch((err) => { toast(err.message, true); return null; });
    if (!datos) return;
    const yaMiembros = new Set(datos.miembros.map((m) => m.usuario_id));
    const misIds = new Set((conversaciones.usuarios || []).filter((u) => !yaMiembros.has(u.id)).map((u) => String(u.id)));
    createModal({
      title: `Miembros de #${datos.canal.nombre}`,
      size: 'md',
      bodyHtml: `
        <div id="msg-miembros-lista">
          ${datos.miembros.map((m) => `
            <div class="msg-miembro-row">
              ${conPresencia(m)}
              <span><strong>${esc(m.nombre)}</strong>${m.es_creador ? ' <span class="muted text-sm">(creador)</span>' : ''}<div class="muted text-sm">${esc(m.estado_texto || haceCuanto(m.ultima_conexion_en))}</div></span>
              <button type="button" class="btn btn-sm msg-miembro-quitar" data-quitar-miembro="${m.usuario_id}">Quitar</button>
            </div>`).join('')}
        </div>
        <div class="form-grid mt-md">
          <label><span>Agregar usuario</span>
            <select id="msg-agregar-miembro">
              <option value="">Elegí un usuario…</option>
              ${(conversaciones.usuarios || []).filter((u) => misIds.has(String(u.id))).map((u) => `<option value="${u.id}">${esc(u.nombre)}</option>`).join('')}
            </select>
          </label>
        </div>`,
      footerHtml: `
        <button type="button" class="btn" data-msg-cerrar>Cerrar</button>
        <button type="button" class="btn btn-primary" id="msg-confirmar-agregar">Agregar</button>`,
      onMount: (el, cleanup) => {
        el.querySelector('[data-msg-cerrar]')?.addEventListener('click', cleanup);
        el.querySelectorAll('[data-quitar-miembro]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            try {
              await api(`/api/mensajes/canales/${canalId}/miembros/${btn.dataset.quitarMiembro}`, { method: 'DELETE' });
              cleanup();
              await refrescarSidebar();
              await abrirMiembros(canalId);
            } catch (err) { toast(err.message, true); }
          });
        });
        el.querySelector('#msg-confirmar-agregar')?.addEventListener('click', async () => {
          const uid = Number(el.querySelector('#msg-agregar-miembro')?.value || 0);
          if (!uid) { toast('Elegí un usuario para agregar.', true); return; }
          try {
            await api(`/api/mensajes/canales/${canalId}/miembros`, { method: 'POST', body: { usuario_id: uid } });
            cleanup();
            await abrirMiembros(canalId);
          } catch (err) { toast(err.message, true); }
        });
      },
    });
  };

  const senalar = (destinatarioId, tipo, video, data) => api('/api/mensajes/llamadas/senal', {
    method: 'POST',
    body: { destinatario_usuario_id: destinatarioId, tipo, video, data },
  }).catch(() => null);

  const cerrarLlamada = (avisar = true) => {
    if (!llamada) return;
    const actual = llamada;
    llamada = null;
    if (avisar && actual.remotoId) senalar(actual.remotoId, 'colgar', actual.video, null);
    try { actual.pc?.close(); } catch { /* ya cerrada */ }
    actual.streamLocal?.getTracks().forEach((t) => t.stop());
    actual.cerrarModal?.();
  };

  const montarUiLlamada = ({ titulo, entrante = false, video = true, conRemoto = false }) => new Promise((resolve) => {
    let resolverDecision = () => {};
    const decision = new Promise((res) => { resolverDecision = res; });
    createModal({
      title: titulo,
      size: 'lg',
      bodyHtml: `
        <div class="msg-llamada-videos">
          <div><div class="muted text-sm">Vos</div><video id="msg-llamada-local" autoplay muted playsinline></video></div>
          <div><div class="muted text-sm">${esc(titulo)}</div><video id="msg-llamada-remoto" autoplay playsinline></video></div>
        </div>`,
      footerHtml: entrante
        ? `<button type="button" class="btn" id="msg-llamada-rechazar">Rechazar</button><button type="button" class="btn btn-primary" id="msg-llamada-aceptar">Aceptar</button>`
        : `<button type="button" class="btn btn-danger" id="msg-llamada-colgar">Colgar</button>`,
      onMount: (el, cleanup) => {
        resolve({ el, cleanup, decision });
        el.querySelector('#msg-llamada-colgar')?.addEventListener('click', () => resolverDecision('colgar'));
        el.querySelector('#msg-llamada-aceptar')?.addEventListener('click', () => resolverDecision(true));
        el.querySelector('#msg-llamada-rechazar')?.addEventListener('click', () => resolverDecision(false));
      },
      onCancel: () => resolverDecision(entrante ? false : 'colgar'),
    });
    void conRemoto;
    void video;
  });

  const conectarAudioVideo = async ({ remotoId, video, ofertaEntrante = null, entranteNombre = '' }) => {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: Boolean(video) });
    } catch {
      toast('No se pudo acceder al micrófono o la cámara.', true);
      return null;
    }
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const ui = await montarUiLlamada({
      titulo: entranteNombre || 'Llamada',
      entrante: Boolean(ofertaEntrante),
      video,
    });
    const videoLocal = ui.el.querySelector('#msg-llamada-local');
    const videoRemoto = ui.el.querySelector('#msg-llamada-remoto');
    if (videoLocal) videoLocal.srcObject = stream;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.ontrack = (ev) => { if (videoRemoto) videoRemoto.srcObject = ev.streams[0]; };
    pc.onicecandidate = (ev) => { if (ev.candidate) senalar(remotoId, 'ice', video, ev.candidate.toJSON()); };
    llamada = { pc, streamLocal: stream, remotoId, video, cerrarModal: ui.cleanup, entranteOferta: ofertaEntrante };
    ui.el.querySelector('#msg-llamada-colgar')?.addEventListener('click', () => cerrarLlamada(true));
    return { pc, ui };
  };

  const iniciarLlamada = async (destinatarioId, video) => {
    if (llamada) { toast('Ya hay una llamada en curso.', true); return; }
    const conectado = await conectarAudioVideo({ remotoId: destinatarioId, video });
    if (!conectado) return;
    const { pc } = conectado;
    const oferta = await pc.createOffer();
    await pc.setLocalDescription(oferta);
    await senalar(destinatarioId, 'oferta', video, pc.localDescription.toJSON());
    toast(video ? 'Llamando con cámara…' : 'Llamando…');
  };

  const manejarSenalLlamada = async (senal, remitenteId) => {
    if (!senal) return;
    if (senal.tipo === 'oferta') {
      if (llamada) { senalar(remitenteId, 'colgar', senal.video, null); return; }
      const nombre = conversaciones.usuarios.find((u) => u.id === remitenteId)?.nombre
        || conversaciones.directos.find((d) => d.usuario_id === remitenteId)?.nombre || 'Usuario';
      const conectado = await conectarAudioVideo({ remotoId: remitenteId, video: senal.video, ofertaEntrante: senal.data, entranteNombre: nombre });
      if (!conectado) return;
      const { pc, ui } = conectado;
      const acepta = await ui.decision;
      if (acepta !== true) {
        await senalar(remitenteId, 'colgar', senal.video, null);
        cerrarLlamada(false);
        return;
      }
      await pc.setRemoteDescription(new RTCSessionDescription(senal.data));
      const respuesta = await pc.createAnswer();
      await pc.setLocalDescription(respuesta);
      await senalar(remitenteId, 'respuesta', senal.video, pc.localDescription.toJSON());
      return;
    }
    if (!llamada || Number(llamada.remotoId) !== Number(remitenteId)) return;
    if (senal.tipo === 'respuesta') {
      await llamada.pc.setRemoteDescription(new RTCSessionDescription(senal.data)).catch(() => null);
    } else if (senal.tipo === 'ice') {
      await llamada.pc.addIceCandidate(new RTCIceCandidate(senal.data)).catch(() => null);
    } else if (senal.tipo === 'colgar') {
      cerrarLlamada(false);
    }
  };

  const limpiarAdjunto = () => {
    adjuntoPendiente = null;
    const chip = root.querySelector('#msg-adjunto-chip');
    if (chip) chip.innerHTML = '';
  };

  const pintarAdjunto = () => {
    const chip = root.querySelector('#msg-adjunto-chip');
    if (!chip) return;
    chip.innerHTML = adjuntoPendiente
      ? `<span>Adjunto: <strong>${esc(adjuntoPendiente.nombre)}</strong></span>${renderActionBtn({ icon: 'close', title: 'Quitar adjunto', attrs: { id: 'msg-quitar-adjunto' } })}`
      : '';
    chip.querySelector('#msg-quitar-adjunto')?.addEventListener('click', limpiarAdjunto);
  };

  const adjuntarArchivo = async (file) => {
    if (!file) return;
    if (!String(file.type || '').startsWith('image/')) {
      toast('Por ahora solo se pueden adjuntar imágenes (PNG, JPEG o WebP).', true);
      return;
    }
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    }).catch(() => null);
    if (!dataUrl) { toast('No se pudo leer el archivo.', true); return; }
    try {
      const res = await api('/api/uploads/imagen', { method: 'POST', body: { dataUrl } });
      adjuntoPendiente = { url: res.url, nombre: file.name };
      pintarAdjunto();
    } catch (err) {
      toast(err.message, true);
    }
  };

  const mostrarAyudaComandos = () => {
    showFormModal({
      title: 'Comandos del compositor',
      submitLabel: 'Cerrar',
      fields: [
        { name: 'canal', label: '/canal nombre', value: 'Crea un canal nuevo con ese nombre', readonly: true },
        { name: 'buscar', label: '/buscar texto', value: 'Filtra el hilo actual por ese texto. /buscar sin texto limpia el filtro', readonly: true },
        { name: 'ir', label: '/ir canal-o-usuario', value: 'Salta al canal o a la conversación con esa persona', readonly: true },
        { name: 'ayuda', label: '/ayuda', value: 'Muestra esta lista', readonly: true },
      ],
    }).catch(() => null);
  };

  const procesarComando = (texto) => {
    const [primero, ...resto] = texto.split(/\s+/);
    const arg = resto.join(' ').trim();
    if (primero === '/ayuda') { mostrarAyudaComandos(); return true; }
    if (primero === '/buscar') {
      filtroBusqueda = arg;
      pintarHilo(mensajesActuales);
      if (arg) toast(`Filtro activo: ${arg}`);
      return true;
    }
    if (primero === '/canal') {
      if (!arg) { toast('Escribí el nombre del canal después del comando.', true); return true; }
      nuevoCanal(arg);
      return true;
    }
    if (primero === '/ir') {
      if (!arg) { toast('Escribí el nombre del canal o de la persona después del comando.', true); return true; }
      const q = arg.toLowerCase();
      const canal = conversaciones.canales.find((c) => c.nombre.toLowerCase().includes(q));
      if (canal) { abrirCanal(canal.id); return true; }
      const usuario = [...(conversaciones.usuarios || []), ...(conversaciones.directos || []).map((d) => ({ id: d.usuario_id, nombre: d.nombre }))]
        .find((u) => String(u.nombre || '').toLowerCase().includes(q));
      if (usuario) { abrirDM(usuario.id); return true; }
      toast('No encontré ese canal ni esa persona.', true);
      return true;
    }
    toast(`Comando no reconocido: ${primero}. Escribí /ayuda para ver los disponibles.`, true);
    return true;
  };

  const enviar = async () => {
    const inp = inputEl();
    const cuerpo = (inp?.value || '').trim();
    if (!seleccion) return;
    if (cuerpo.startsWith('/')) {
      if (procesarComando(cuerpo)) { inp.value = ''; return; }
    }
    if (!cuerpo && !adjuntoPendiente) return;
    const btn = enviarBtnEl();
    if (btn) btn.disabled = true;
    try {
      const adjunto = adjuntoPendiente || {};
      if (seleccion.tipo === 'canal') {
        await api(`/api/mensajes/canales/${seleccion.id}/mensajes`, { method: 'POST', body: { cuerpo, adjunto_url: adjunto.url || '', adjunto_nombre: adjunto.nombre || '' } });
      } else {
        await api('/api/mensajes', { method: 'POST', body: { destinatario_usuario_id: seleccion.id, cuerpo, adjunto_url: adjunto.url || '', adjunto_nombre: adjunto.nombre || '' } });
      }
      inp.value = '';
      limpiarAdjunto();
      if (seleccion.tipo === 'canal') await abrirCanal(seleccion.id);
      else await abrirDM(seleccion.id);
    } catch (err) {
      toast(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
      inp?.focus();
    }
  };

  const nuevoCanal = async (nombrePrevio = '') => {
    const vals = await showFormModal({
      title: 'Nuevo canal',
      submitLabel: 'Crear canal',
      fields: [
        { name: 'nombre', label: 'Nombre *', value: nombrePrevio, placeholder: 'Ej: Producción' },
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

  const guardarEstado = async () => {
    const estado = root.querySelector('#msg-mi-estado')?.value || 'disponible';
    const texto = root.querySelector('#msg-mi-estado-texto')?.value || '';
    await api('/api/mensajes/presencia', { method: 'POST', body: { estado, texto } }).catch(() => null);
    await refrescarSidebar();
  };

  mountPageView(root, {
    title: 'Conversaciones',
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
          <div class="msg-estado">
            ${avatarHtml(yo)}
            <select id="msg-mi-estado" aria-label="Mi estado">
              <option value="disponible">Disponible</option>
              <option value="ocupado">Ocupado</option>
              <option value="ausente">Ausente</option>
            </select>
            <input type="text" id="msg-mi-estado-texto" placeholder="Estado personal" maxlength="60">
          </div>
        </aside>
        <section class="msg-main" aria-label="Conversación">
          <header class="msg-hilo-head" id="msg-hilo-head"><span class="msg-hilo-head-nombre">Conversaciones</span></header>
          <div class="msg-hilo" id="msg-hilo"><div class="msg-vacio">Cargando…</div></div>
          <div class="msg-adjunto-chip" id="msg-adjunto-chip"></div>
          <div class="msg-emojis" id="msg-emojis" aria-label="Emojis">
            ${EMOJIS.map((e) => `<button type="button" class="msg-emoji-btn" data-emoji="${e}" aria-label="Insertar ${e}">${e}</button>`).join('')}
          </div>
          <div class="msg-composer">
            <span class="msg-composer-btns">
              ${renderActionBtn({ icon: 'attach', title: 'Adjuntar imagen', attrs: { id: 'msg-adjuntar' } })}
              ${renderActionBtn({ icon: 'emoji', title: 'Emojis', attrs: { id: 'msg-emojis-btn' } })}
            </span>
            <input type="file" id="msg-archivo" accept="image/png,image/jpeg,image/webp" hidden>
            <textarea id="msg-input" rows="2" placeholder="Escribí un mensaje… /ayuda muestra los comandos"></textarea>
            <button type="button" class="btn btn-primary" id="msg-enviar">Enviar</button>
          </div>
        </section>
      </div>`,
  });

  root.querySelector('#msg-nuevo-canal')?.addEventListener('click', () => nuevoCanal(''));
  root.querySelector('#msg-enviar')?.addEventListener('click', enviar);
  root.querySelector('#msg-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); enviar(); }
  });
  root.querySelector('#msg-emojis-btn')?.addEventListener('click', () => {
    root.querySelector('#msg-emojis')?.classList.toggle('is-open');
  });
  root.querySelectorAll('[data-emoji]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = inputEl();
      if (!inp) return;
      const inicio = inp.selectionStart ?? inp.value.length;
      inp.value = `${inp.value.slice(0, inicio)}${btn.dataset.emoji}${inp.value.slice(inicio)}`;
      inp.focus();
      inp.selectionStart = inp.selectionEnd = inicio + btn.dataset.emoji.length;
    });
  });
  root.querySelector('#msg-adjuntar')?.addEventListener('click', () => root.querySelector('#msg-archivo')?.click());
  root.querySelector('#msg-archivo')?.addEventListener('change', (e) => {
    adjuntarArchivo(e.target.files?.[0]);
    e.target.value = '';
  });
  root.querySelector('#msg-mi-estado')?.addEventListener('change', guardarEstado);
  root.querySelector('#msg-mi-estado-texto')?.addEventListener('change', guardarEstado);

  // Tiempo real por SSE con respaldo de polling
  try {
    fuenteEventos = new EventSource('/api/mensajes/eventos');
    fuenteEventos.onmessage = async (ev) => {
      let datos = null;
      try { datos = JSON.parse(ev.data); } catch { return; }
      if (!datos || datos.tipo === 'conectado') { if (datos?.tipo === 'conectado') sseVivo = true; return; }
      if (datos.tipo === 'llamada') {
        await manejarSenalLlamada(datos.senal, datos.remitente_usuario_id);
        return;
      }
      if (datos.tipo === 'mensaje') {
        const esMiHilo = seleccion && (
          (seleccion.tipo === 'canal' && Number(datos.canal_id) === Number(seleccion.id))
          || (seleccion.tipo === 'dm' && Number(datos.remitente_usuario_id) === Number(seleccion.id))
        );
        await refrescarSidebar();
        if (esMiHilo) await cargarHiloActual();
      }
    };
    fuenteEventos.onerror = () => { sseVivo = false; };
  } catch { /* sin SSE queda el polling */ }

  const { valores: [datos], fallos } = await cargarConFallback([() => api('/api/mensajes/conversaciones')], [{ canales: [], directos: [], usuarios: [] }]);
  if (fallos > 0) toast('No se pudieron cargar las conversaciones.', true);
  conversaciones = datos || { canales: [], directos: [], usuarios: [] };
  pintarSidebar();
  try {
    const miPresencia = await api('/api/mensajes/presencia', { method: 'POST', body: {} });
    const selEstado = root.querySelector('#msg-mi-estado');
    const inpEstado = root.querySelector('#msg-mi-estado-texto');
    if (selEstado && miPresencia?.estado) selEstado.value = miPresencia.estado;
    if (inpEstado && miPresencia?.estado_texto) inpEstado.value = miPresencia.estado_texto;
  } catch { /* presencia propia opcional */ }

  if (conversaciones.canales.length) await abrirCanal(conversaciones.canales[0].id);
  else if (conversaciones.directos.length) await abrirDM(conversaciones.directos[0].usuario_id);
  else pintarVacio('Elegí un usuario de la izquierda para empezar una conversación, o creá un canal nuevo.');

  let ciclosPolling = 0;
  temporizador = setInterval(async () => {
    if (!document.contains(root)) return;
    ciclosPolling++;
    if (ciclosPolling % 3 === 0) {
      await api('/api/mensajes/presencia', { method: 'POST', body: {} }).catch(() => null);
    }
    await refrescarSidebar();
    if (sseVivo || !seleccion) return;
    const hilo = hiloEl();
    const cercaDelFondo = hilo ? (hilo.scrollHeight - hilo.scrollTop - hilo.clientHeight < 40) : true;
    if (cercaDelFondo) await cargarHiloActual();
  }, 12000);
  registerRouteUnmount(() => {
    if (temporizador) clearInterval(temporizador);
    try { fuenteEventos?.close(); } catch { /* ya cerrada */ }
    if (llamada) cerrarLlamada(false);
  });
}
