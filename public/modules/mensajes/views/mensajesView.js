import { api, toast } from '../../../lib/api.js';
import { esc, fmtDateTimeAr, avatarHtml, renderActionBtn, cargarConFallback } from '../../../lib/format.js';
import { mdToHtml } from '../../../lib/markdownLite.js';
import { mountPageView, showFormModal, showConfirmModal, createModal } from '../../../lib/engine/index.js';
import { registerRouteUnmount, navigate } from '../../../router.js';

const EMOJIS = ['😀', '😂', '😍', '👍', '👎', '🙏', '👏', '🔥', '✅', '❌', '⚠️', '🚀', '🎉', '💪', '👌', '🙂', '😎', '🤔', '👋', '❤️', '💯', '📌', '📎', '🙌'];

/**
 * Conversaciones: lateral con canales y conversaciones directas, hilo
 * principal al estilo chat. Tiempo real por SSE con respaldo de polling.
 * Llamadas de voz y video 1 a 1 por WebRTC senalizadas por el mismo canal.
 */
export async function renderMensajesView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  const yo = window.__currentUser || {};
  let conversaciones = { canales: [], directos: [], usuarios: [] };
  let recordatorios = [];
  let seleccion = null; // { tipo: 'canal' | 'dm', id }
  let mensajesActuales = [];
  let hayMas = false;
  let filtroBusqueda = '';
  let adjuntoPendiente = null; // { url, nombre }
  let respuestaObjetivo = null; // { id, autor, extracto }
  let temporizador = null;
  let fuenteEventos = null;
  let sseVivo = false;
  let llamada = null; // { pc, streamLocal, remotoId, video, cerrarModal, entranteOferta }
  let fijadosActuales = [];
  let ultimoEnvioEscribiendo = 0;
  let temporizadorEscribiendo = null;
  let prefsLocal = { notificar_email: true, notificar_menciones: true, enter_envia: false, preview_enlaces: true };
  const previewCache = new Map();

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

  const nombresParaMenciones = () => {
    const nombres = new Set(['todos']);
    for (const u of [...(conversaciones.usuarios || []), ...(conversaciones.directos || [])]) {
      if (u.username) nombres.add(u.username);
    }
    return nombres;
  };

  const resaltarMenciones = (html) => {
    const nombres = [...nombresParaMenciones()]
      .map((n) => String(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    if (!nombres.length) return html;
    return html.replace(new RegExp(`@(${nombres.join('|')})\\b`, 'gi'), '<span class="msg-mencion">@$1</span>');
  };

  const sinFormato = (t) => String(t || '').replace(/\*\*/g, '').replace(/`([^`]+)`/g, '$1');

  const pintarVacio = (texto) => {
    const hilo = hiloEl();
    if (hilo) hilo.innerHTML = `<div class="msg-vacio">${esc(texto)}</div>`;
  };

  const pintarSidebar = () => {
    const canalesEl = root.querySelector('#msg-canales');
    const dmsEl = root.querySelector('#msg-dms');
    const usuariosEl = root.querySelector('#msg-usuarios');
    const recEl = root.querySelector('#msg-recordatorios');
    if (!canalesEl || !dmsEl || !usuariosEl) return;

    canalesEl.innerHTML = conversaciones.canales.length
      ? conversaciones.canales.map((c) => `
          <button type="button" class="msg-item ${seleccion?.tipo === 'canal' && seleccion.id === c.id ? 'is-active' : ''}" data-msg-canal="${c.id}">
            <span class="msg-canal-icon" aria-hidden="true">#</span>
            <span class="msg-item-texts">
              <span class="msg-item-name">${esc(c.nombre)}${c.no_leidos ? `<span class="msg-unread">${c.no_leidos}</span>` : ''}</span>
              <span class="msg-item-preview">${esc(c.ultimo_mensaje ? `${c.ultimo_mensaje.remitente_nombre}: ${sinFormato(c.ultimo_mensaje.cuerpo)}` : 'Sin mensajes todavía')}</span>
            </span>
          </button>`).join('')
      : '<p class="muted">Sin canales. Creá el primero con el botón +.</p>';

    const botPinned = conversaciones.bot && !conversaciones.directos.some((d) => d.usuario_id === conversaciones.bot.id)
      ? [{ usuario_id: conversaciones.bot.id, nombre: conversaciones.bot.nombre, username: conversaciones.bot.username, estado_presencia: conversaciones.bot.estado_presencia, estado_texto: conversaciones.bot.estado_texto, ultima_conexion_en: conversaciones.bot.ultima_conexion_en, no_leidos: 0, ultimo_mensaje: null, esBot: true }]
      : [];
    const listaDms = [...botPinned, ...conversaciones.directos];
    dmsEl.innerHTML = listaDms.length
      ? listaDms.map((d) => `
          <button type="button" class="msg-item ${seleccion?.tipo === 'dm' && seleccion.id === d.usuario_id ? 'is-active' : ''}" data-msg-dm="${d.usuario_id}">
            ${conPresencia({ id: d.usuario_id, nombre: d.nombre, estado_presencia: d.estado_presencia, estado_texto: d.estado_texto, ultima_conexion_en: d.ultima_conexion_en })}
            <span class="msg-item-texts">
              <span class="msg-item-name">${esc(d.nombre)}${d.no_leidos ? `<span class="msg-unread">${d.no_leidos}</span>` : ''}</span>
              <span class="msg-item-preview">${esc(d.esBot ? 'Escribile «ayuda» para empezar' : sinFormato(d.ultimo_mensaje?.cuerpo || ''))}</span>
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

    if (recEl) {
      recEl.innerHTML = recordatorios.length
        ? recordatorios.map((r) => `
            <div class="msg-recordatorio">
              <span class="msg-item-texts">
                <span class="msg-item-name">${esc(r.texto)}</span>
                <span class="msg-item-preview">Vence ${esc(fmtDateTimeAr(r.vence_en))}</span>
              </span>
              <button type="button" class="btn btn-sm" data-recordatorio-hecho="${r.id}">Hecho</button>
            </div>`).join('')
        : '<p class="muted">Sin recordatorios pendientes.</p>';
      recEl.querySelectorAll('[data-recordatorio-hecho]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await api(`/api/mensajes/recordatorios/${btn.dataset.recordatorioHecho}/hecho`, { method: 'POST', body: {} }).catch(() => null);
          await cargarRecordatorios();
        });
      });
    }

    canalesEl.querySelectorAll('[data-msg-canal]').forEach((btn) => {
      btn.addEventListener('click', () => abrirCanal(Number(btn.dataset.msgCanal)));
    });
    root.querySelectorAll('[data-msg-dm]').forEach((btn) => {
      btn.addEventListener('click', () => abrirDM(Number(btn.dataset.msgDm)));
    });
  };

  const cargarRecordatorios = async () => {
    const datos = await api('/api/mensajes/recordatorios').catch(() => null);
    if (datos) recordatorios = datos.recordatorios || [];
    pintarSidebar();
  };

  const urlDeMensaje = (m) => {
    const match = String(m.cuerpo || '').match(/https?:\/\/[^\s<]+/);
    return match ? match[0].replace(/[.,;:!?)]+$/, '') : null;
  };

  const resolverPreviews = () => {
    if (!prefsLocal.preview_enlaces) return;
    const hilo = hiloEl();
    if (!hilo) return;
    hilo.querySelectorAll('[data-link-url]').forEach(async (host) => {
      const url = host.dataset.linkUrl;
      if (!url) return;
      let preview = previewCache.get(url) || null;
      if (!preview) {
        preview = await api(`/api/mensajes/preview-link?url=${encodeURIComponent(url)}`).catch(() => null);
        if (preview) previewCache.set(url, preview);
      }
      if (!preview || !host.isConnected) { host.remove(); return; }
      host.innerHTML = `
        <a class="msg-link-card" href="${esc(preview.url)}" target="_blank" rel="noopener noreferrer">
          ${preview.imagen ? `<img class="msg-link-img" src="${esc(preview.imagen)}" alt="">` : ''}
          <span class="msg-link-texts">
            <strong>${esc(preview.titulo || preview.dominio)}</strong>
            ${preview.descripcion ? `<small>${esc(preview.descripcion)}</small>` : ''}
            <small class="muted">${esc(preview.dominio)}</small>
          </span>
        </a>`;
    });
  };

  const adjuntoSrc = (url) => {
    if (!url || !url.startsWith('/uploads/')) return url || '';
    return `/api/mensajes/adjuntos/${url.split('/').pop()}`;
  };

  const adjuntoHtml = (m) => {
    if (!m.adjunto_url) return '';
    const esImagen = m.adjunto_url.startsWith('/uploads/imagenes/') || /\.(png|jpe?g|webp|gif)$/i.test(m.adjunto_url);
    if (esImagen) {
      return `<span><img class="msg-adjunto-img" src="${esc(adjuntoSrc(m.adjunto_url))}" alt="${esc(m.adjunto_nombre || 'Adjunto')}"></span><span class="msg-adjunto-nombre">${esc(m.adjunto_nombre || 'Adjunto')}</span>`;
    }
    return `<span><a class="msg-adjunto-archivo" href="${esc(adjuntoSrc(m.adjunto_url))}" target="_blank" rel="noopener">${esc(m.adjunto_nombre || 'Adjunto')}</a></span>`;
  };

  const pintarHilo = (mensajes, { conservarScroll = false } = {}) => {
    const hilo = hiloEl();
    if (!hilo) return;
    mensajesActuales = mensajes;
    const porId = new Map(mensajes.map((m) => [Number(m.id), m]));
    const visibes = filtroBusqueda
      ? mensajes.filter((m) => `${m.asunto || ''} ${m.cuerpo || ''}`.toLowerCase().includes(filtroBusqueda.toLowerCase()))
      : mensajes;
    if (!visibes.length) {
      if (!filtroBusqueda && seleccion?.tipo === 'dm' && Number(seleccion.id) === Number(conversaciones.bot?.id || 0) && !mensajes.length) {
        hilo.innerHTML = `<div class="msg-vacio">
          <p><strong>Soy Vagnora Bot.</strong> Preguntame por mensaje directo:</p>
          <p class="msg-bot-chips">
            <button type="button" class="btn btn-sm" data-bot-cmd="stock ">stock …</button>
            <button type="button" class="btn btn-sm" data-bot-cmd="ventas">ventas de hoy</button>
            <button type="button" class="btn btn-sm" data-bot-cmd="caja">caja abierta</button>
            <button type="button" class="btn btn-sm" data-bot-cmd="tareas">mis tareas</button>
            <button type="button" class="btn btn-sm" data-bot-cmd="en linea">quién está en línea</button>
            <button type="button" class="btn btn-sm" data-bot-cmd="hora">hora</button>
            <button type="button" class="btn btn-sm" data-bot-cmd="ayuda">ayuda</button>
          </p>
          <p class="muted text-sm">Lo que no entiendo te lo digo. Esto es un bot de reglas, no una IA: responde sobre stock, caja, ventas, tareas y presencia de esta empresa.</p>
        </div>`;
        hilo.querySelectorAll('[data-bot-cmd]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const el = inputEl();
            if (!el) return;
            const texto = btn.dataset.botCmd;
            if (texto.endsWith(' ')) { el.value = texto; el.focus(); return; }
            el.value = texto;
            await enviar();
          });
        });
        return;
      }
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
    const miId = Number(yo.id || 0);
    const botonAnterior = hayMas && !filtroBusqueda
      ? '<div class="msg-cargar-ant"><button type="button" class="btn btn-sm" data-msg-anteriores>Cargar mensajes anteriores</button></div>'
      : '';
    const lineaHtml = (m) => {
      const original = m.responde_a_id ? porId.get(Number(m.responde_a_id)) : null;
      const cita = m.responde_a_id
        ? `<div class="msg-cita"><strong>${esc(original?.remitente_nombre || 'Mensaje')}</strong> ${esc((original?.cuerpo || 'Mensaje original').slice(0, 100))}</div>`
        : '';
      const url = urlDeMensaje(m);
      if (m.borrado) return `<div class="msg-linea" data-msg-id="${m.id}"><div class="msg-rich"><span class="muted"><em>Mensaje eliminado</em></span></div></div>`;
      return `<div class="msg-linea" data-msg-id="${m.id}">
        ${cita}
        <div class="msg-rich">${m.asunto ? `<span class="msg-asunto">${esc(m.asunto)}</span><br>` : ''}${resaltarMenciones(m.cuerpo ? mdToHtml(m.cuerpo) : '')}${adjuntoHtml(m)}</div>
        ${url ? `<div class="msg-link-preview" data-link-url="${esc(url)}"></div>` : ''}
        ${(m.reacciones || []).length ? `<div class="msg-reacciones">${m.reacciones.map((r) => `<button type="button" class="msg-reaccion-chip ${r.mia ? 'mia' : ''}" data-reaccion="${m.id}:${esc(r.emoji)}" aria-label="Reacción ${esc(r.emoji)}">${esc(r.emoji)} ${r.total}</button>`).join('')}</div>` : ''}
        <div class="msg-picker-emojis" data-picker="${m.id}" hidden>
          ${EMOJIS.slice(0, 12).map((e) => `<button type="button" class="msg-emoji-btn" data-reaccion-emoji="${m.id}:${e}" aria-label="Reaccionar con ${e}">${e}</button>`).join('')}
        </div>
        <div class="msg-linea-acciones">
          ${m.editado_en ? '<span class="muted text-sm">(editado)</span>' : ''}
          <span class="msg-linea-menu-wrap">
            ${renderActionBtn({ icon: 'more', title: 'Más acciones', attrs: { 'data-menu-msg': m.id } })}
            <span class="msg-menu" data-menu-panel="${m.id}" hidden>
              <button type="button" data-responder="${m.id}">Responder</button>
              <button type="button" data-reaccionar="${m.id}">Reaccionar</button>
              <button type="button" data-fijar="${m.id}">${fijadosActuales.some((f) => Number(f.id) === Number(m.id)) ? 'Desfijar' : 'Fijar'}</button>
              <button type="button" data-recordar="${m.id}">Recordar</button>
              ${Number(m.remitente_usuario_id) === miId ? `<button type="button" data-editar="${m.id}">Editar</button><button type="button" class="peligro" data-eliminar="${m.id}">Eliminar</button>` : ''}
              ${m.editado_en ? `<button type="button" data-historial="${m.id}">Historial de ediciones</button>` : ''}
            </span>
          </span>
        </div>
      </div>`;
    };
    hilo.innerHTML = botonAnterior + grupos.map((g) => `
      <div class="msg-grupo ${Number(g.remitente_usuario_id) === Number(yo.id) ? 'msg-grupo-propio' : ''}">
        ${avatarHtml({ id: g.remitente_usuario_id, nombre: g.remitente_nombre })}
        <div class="msg-grupo-cuerpo">
          <div class="msg-grupo-head">
            <span class="msg-grupo-nombre">${esc(g.remitente_nombre || 'Usuario')}</span>
            <span class="msg-grupo-hora">${esc(fmtDateTimeAr(g.lineas[g.lineas.length - 1].creado_en))}</span>
          </div>
          ${g.lineas.map(lineaHtml).join('')}
        </div>
      </div>`).join('');
    hilo.querySelector('[data-msg-anteriores]')?.addEventListener('click', cargarAnteriores);
    resolverPreviews();
    if (conservarScroll) hilo.scrollTop = hilo.scrollHeight - altoPrevio + arribaPrevio;
    else if (cercaPrevio) hilo.scrollTop = hilo.scrollHeight;
  };

  const refrescarSidebar = async () => {
    const band = await api('/api/mensajes/bandeja?solo_no_leidas=1').catch(() => null);
    if (band) actualizarContadorBandeja(band.no_leidas || 0);
    const datos = await api('/api/mensajes/conversaciones').catch(() => null);
    if (datos) {
      conversaciones = datos;
      pintarSidebar();
    }
    await cargarRecordatorios();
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


  const mostrarVista = (vista) => {
    root.querySelector('#msg-vista-hilo')?.toggleAttribute('hidden', vista !== 'hilo');
    root.querySelector('#msg-vista-bandeja')?.toggleAttribute('hidden', vista !== 'bandeja');
    root.querySelector('#msg-vista-buscar')?.toggleAttribute('hidden', vista !== 'buscar');
    root.querySelector('#msg-vista-preferencias')?.toggleAttribute('hidden', vista !== 'preferencias');
    root.querySelector('#msg-ir-bandeja')?.classList.toggle('is-active', vista === 'bandeja');
    if (vista === 'hilo') root.querySelector('#msg-ir-bandeja')?.classList.remove('is-active');
  };

  const scrollToMensaje = (mensajeId) => {
    const hilo = hiloEl();
    const el = hilo?.querySelector(`[data-msg-id="${mensajeId}"]`);
    if (!el) return false;
    el.scrollIntoView({ block: 'center' });
    el.classList.add('msg-resaltado');
    setTimeout(() => el.classList.remove('msg-resaltado'), 2200);
    return true;
  };

  const pintarFijados = () => {
    const bar = root.querySelector('#msg-fijados');
    if (!bar) return;
    if (!fijadosActuales.length) { bar.hidden = true; bar.innerHTML = ''; return; }
    bar.hidden = false;
    bar.innerHTML = `<strong>Fijados:</strong>` + fijadosActuales.map((f) => `
      <button type="button" class="msg-fijado-item" data-scroll-msg="${f.id}">
        <strong>${esc(f.remitente_nombre || 'Usuario')}</strong><span>${esc(String(f.cuerpo || f.asunto || 'Adjunto').slice(0, 80))}</span>
      </button>`).join('');
    bar.querySelectorAll('[data-scroll-msg]').forEach((btn) => {
      btn.addEventListener('click', () => scrollToMensaje(btn.dataset.scrollMsg));
    });
  };

  const cargarFijados = async () => {
    if (!seleccion) { fijadosActuales = []; pintarFijados(); return; }
    const qs = seleccion.tipo === 'canal' ? `canal_id=${seleccion.id}` : `usuario_id=${seleccion.id}`;
    const datos = await api(`/api/mensajes/fijados?${qs}`).catch(() => null);
    fijadosActuales = datos?.fijados || [];
    pintarFijados();
  };

  const abrirContextoDeNotificacion = async (n) => {
    const msg = n.mensaje;
    if (n.canal_id) { await abrirCanal(Number(n.canal_id)); }
    else if (msg?.entidad_tipo) {
      const rutasEntidad = { venta: '/ventas/', compra: '/compras/', caso: '/casos/', proyecto: '/proyectos/', contacto: '/contactos/' };
      const base = rutasEntidad[msg.entidad_tipo];
      if (base) { navigate(`${base}${msg.entidad_id}`); return; }
      await abrirDM(Number(msg.remitente_usuario_id));
    } else if (msg) {
      const otroId = Number(msg.remitente_usuario_id) === Number(yo.id) ? Number(msg.destinatario_usuario_id) : Number(msg.remitente_usuario_id);
      await abrirDM(otroId);
    }
    if (msg?.id) scrollToMensaje(msg.id);
  };

  const cargarBandeja = async () => {
    const datos = await api('/api/mensajes/bandeja').catch(() => null);
    const host = root.querySelector('#msg-bandeja-lista');
    if (!host) return;
    const items = datos?.notificaciones || [];
    actualizarContadorBandeja(datos?.no_leidas || 0);
    host.innerHTML = items.length ? items.map((n) => {
      const msg = n.mensaje;
      const tituloCtx = n.canal_nombre ? `#${n.canal_nombre}` : (msg?.remitente_nombre || 'Mensaje');
      return `
        <button type="button" class="msg-bandeja-item" data-bandeja-notif="${n.id}" data-bandeja-canal="${n.canal_id || ''}" data-bandeja-msg="${msg?.id || ''}">
          ${avatarHtml({ id: msg?.remitente_usuario_id || n.usuario_id, nombre: msg?.remitente_nombre || tituloCtx })}
          <span class="msg-item-texts">
            <span class="msg-item-name">${esc(tituloCtx)}${n.leida_en ? '' : ' <span class="msg-unread">Nuevo</span>'}</span>
            <span class="msg-item-preview">${esc(sinFormato(msg?.cuerpo || msg?.asunto || 'Adjunto'))} · ${esc(haceCuanto(n.creado_en))}</span>
          </span>
        </button>`;
    }).join('') : '<p class="muted">Tu bandeja está al día. Nada sin leer.</p>';
    host.querySelectorAll('[data-bandeja-notif]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const notif = items.find((x) => Number(x.id) === Number(btn.dataset.bandejaNotif));
        await api(`/api/mensajes/bandeja/${btn.dataset.bandejaNotif}/leida`, { method: 'POST', body: {} }).catch(() => null);
        if (notif) await abrirContextoDeNotificacion(notif);
        await cargarBandeja();
      });
    });
  };

  const actualizarContadorBandeja = (cantidad) => {
    const badge = root.querySelector('#msg-bandeja-count');
    if (!badge) return;
    badge.hidden = !cantidad;
    badge.textContent = cantidad > 99 ? '99+' : String(cantidad || 0);
  };

  const cargarBuscar = async () => {
    const q = root.querySelector('#msg-buscar-q')?.value.trim() || '';
    const host = root.querySelector('#msg-buscar-resultados');
    if (!host) return;
    if (q.length < 2) { host.innerHTML = '<p class="muted">Escribí al menos 2 caracteres para buscar en todos tus mensajes.</p>'; return; }
    const params = new URLSearchParams({ q });
    const desde = root.querySelector('#msg-buscar-desde')?.value;
    const hasta = root.querySelector('#msg-buscar-hasta')?.value;
    const usuarioId = root.querySelector('#msg-buscar-usuario')?.value;
    if (desde) params.set('desde', desde);
    if (hasta) params.set('hasta', hasta);
    if (usuarioId) params.set('usuario_id', usuarioId);
    const datos = await api(`/api/mensajes/buscar?${params.toString()}`).catch((err) => { toast(err.message, true); return null; });
    if (!datos) return;
    host.innerHTML = datos.resultados.length ? `
      <p class="muted">${datos.total} coincidencia${datos.total === 1 ? '' : 's'}</p>
      ${datos.resultados.map((m) => `
        <button type="button" class="msg-resultado" data-buscar-ctx='${esc(JSON.stringify(m.contexto))}' data-buscar-msg="${m.id}">
          <strong>${esc(m.remitente_nombre || 'Usuario')}</strong> <span class="muted text-sm">en ${esc(m.contexto?.nombre || '')} · ${esc(fmtDateTimeAr(m.creado_en))}</span>
          <div>${esc(String(m.cuerpo || m.asunto || 'Adjunto').slice(0, 160))}</div>
        </button>`).join('')}` : '<p class="muted">Sin coincidencias para ese criterio.</p>';
    host.querySelectorAll('[data-buscar-ctx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        let ctx = null;
        try { ctx = JSON.parse(btn.dataset.buscarCtx); } catch { ctx = null; }
        if (ctx?.tipo === 'canal') await abrirCanal(ctx.id);
        else if (ctx?.tipo === 'dm') await abrirDM(ctx.id);
        else if (ctx?.tipo === 'entidad') {
          const rutasEntidad = { venta: '/ventas/', compra: '/compras/', caso: '/casos/', proyecto: '/proyectos/', contacto: '/contactos/' };
          const base = rutasEntidad[ctx.entidad_tipo];
          if (base) navigate(`${base}${ctx.entidad_id}`);
          return;
        }
        if (!scrollToMensaje(btn.dataset.buscarMsg)) {
          toast('El mensaje quedó fuera de la ventana cargada. Usá «Cargar mensajes anteriores» en el hilo.', true);
        }
      });
    });
  };

  const abrirCanal = async (canalId) => {
    seleccion = { tipo: 'canal', id: canalId };
    filtroBusqueda = '';
    respuestaObjetivo = null;
    pintarRespuestaChip();
    pintarSidebar();
    const head = headEl();
    const hilo = await api(`/api/mensajes/canales/${canalId}/mensajes`).catch((err) => { toast(err.message, true); return null; });
    if (!hilo) return;
    mensajesActuales = hilo.mensajes;
    hayMas = Boolean(hilo.hay_mas);
    if (head) {
      head.innerHTML = `
        <span class="msg-canal-icon" aria-hidden="true">#</span>
        <span><span class="msg-hilo-head-nombre">${esc(hilo.canal.nombre)}</span>${hilo.canal.descripcion ? `<div class="msg-hilo-head-desc">${esc(hilo.canal.descripcion)}</div>` : ''}<span class="msg-escribiendo" id="msg-escribiendo"></span></span>
        <span class="msg-head-acciones">
          ${renderActionBtn({ icon: 'info', title: 'Información del canal', attrs: { id: 'msg-info-toggle' } })}
          ${renderActionBtn({ icon: 'video', title: 'Sala virtual del canal', attrs: { id: 'msg-sala-virtual' } })}
          <button type="button" class="btn btn-sm" id="msg-miembros">Miembros</button>
        </span>`;
      head.querySelector('#msg-sala-virtual')?.addEventListener('click', () => {
        window.open(`https://meet.jit.si/Vagnora-${hilo.canal.id}-${encodeURIComponent(hilo.canal.nombre)}`, '_blank', 'noopener');
      });
      head.querySelector('#msg-miembros')?.addEventListener('click', () => abrirMiembros(hilo.canal.id));
    }
    mostrarVista('hilo');
    await cargarFijados();
    pintarHilo(mensajesActuales);
    inputEl()?.focus();
    await refrescarSidebar();
  };

  const abrirDM = async (usuarioId) => {
    seleccion = { tipo: 'dm', id: usuarioId };
    filtroBusqueda = '';
    respuestaObjetivo = null;
    pintarRespuestaChip();
    pintarSidebar();
    const head = headEl();
    const hilo = await api(`/api/mensajes/hilos/${usuarioId}`).catch((err) => { toast(err.message, true); return null; });
    if (!hilo) return;
    mensajesActuales = hilo.mensajes;
    hayMas = Boolean(hilo.hay_mas);
    if (head) {
      const u = conversaciones.usuarios.find((x) => x.id === hilo.otro.id)
        || conversaciones.directos.find((x) => x.usuario_id === hilo.otro.id)
        || (conversaciones.bot?.id === hilo.otro.id ? conversaciones.bot : null);
      head.innerHTML = `
        ${conPresencia({ id: hilo.otro.id, nombre: hilo.otro.nombre, estado_presencia: u?.estado_presencia, estado_texto: u?.estado_texto, ultima_conexion_en: u?.ultima_conexion_en })}
        <span><span class="msg-hilo-head-nombre">${esc(hilo.otro.nombre)}</span><div class="msg-escribiendo" id="msg-escribiendo"></div></span>
        <span class="msg-head-acciones">
          ${renderActionBtn({ icon: 'info', title: 'Información de la conversación', attrs: { id: 'msg-info-toggle' } })}
          ${hilo.otro.id === conversaciones.bot?.id ? '' : `${renderActionBtn({ icon: 'phone', title: 'Llamada de voz', attrs: { id: 'msg-llamar-voz' } })}
          ${renderActionBtn({ icon: 'video', title: 'Videollamada', attrs: { id: 'msg-llamar-video' } })}`}
        </span>`;
      head.querySelector('#msg-llamar-voz')?.addEventListener('click', () => iniciarLlamada(hilo.otro.id, false));
      head.querySelector('#msg-llamar-video')?.addEventListener('click', () => iniciarLlamada(hilo.otro.id, true));
    }
    mostrarVista('hilo');
    await cargarFijados();
    pintarHilo(mensajesActuales);
    inputEl()?.focus();
    await refrescarSidebar();
  };

  const pintarInfo = async () => {
    const panel = root.querySelector('#msg-info');
    const layout = root.querySelector('.msg-layout');
    if (!panel || !seleccion) return;
    if (seleccion.tipo === 'canal') {
      const datos = await api(`/api/mensajes/canales/${seleccion.id}/miembros`).catch(() => null);
      if (!datos) return;
      const creador = datos.miembros.find((m) => m.es_creador);
      panel.innerHTML = `
        <div class="msg-info-titulo"><span class="msg-canal-icon" aria-hidden="true">#</span><span>${esc(datos.canal.nombre)}</span></div>
        ${datos.canal.descripcion ? `<div class="msg-info-fila"><span class="msg-info-clave">Descripción</span><span>${esc(datos.canal.descripcion)}</span></div>` : ''}
        <div class="msg-info-fila"><span class="msg-info-clave">Creado por</span><span>${esc(creador?.nombre || 'Sistema')}</span></div>
        <div class="msg-info-fila"><span class="msg-info-clave">Integrantes (${datos.miembros.length})</span>
          ${datos.miembros.map((m) => `<span class="msg-miembro-row">${conPresencia(m)}<span><strong>${esc(m.nombre)}</strong><div class="muted text-sm">${esc(m.estado_texto || haceCuanto(m.ultima_conexion_en))}</div></span></span>`).join('')}
        </div>`;
    } else {
      const u = conversaciones.usuarios.find((x) => x.id === seleccion.id)
        || conversaciones.directos.find((x) => x.usuario_id === seleccion.id);
      const nombre = u?.nombre || root.querySelector('#msg-hilo-head .msg-hilo-head-nombre')?.textContent || 'Usuario';
      panel.innerHTML = `
        <div class="msg-info-titulo">${avatarHtml({ id: seleccion.id, nombre }, { clase: 'avatar-lg' })}<span>${esc(nombre)}</span></div>
        ${u?.username ? `<div class="msg-info-fila"><span class="msg-info-clave">Usuario</span><span>@${esc(u.username)}</span></div>` : ''}
        ${u?.email ? `<div class="msg-info-fila"><span class="msg-info-clave">Email</span><span>${esc(u.email)}</span></div>` : ''}
        <div class="msg-info-fila"><span class="msg-info-clave">Estado</span><span>${esc(u?.estado_texto || u?.estado_presencia || 'disponible')}</span></div>
        <div class="msg-info-fila"><span class="msg-info-clave">Última conexión</span><span>${esc(haceCuanto(u?.ultima_conexion_en))}</span></div>
        <div class="msg-info-fila"><span class="msg-info-clave">Llamar</span>
          <span class="msg-composer-btns">
            ${renderActionBtn({ icon: 'phone', title: 'Llamada de voz', attrs: { id: 'msg-info-voz' } })}
            ${renderActionBtn({ icon: 'video', title: 'Videollamada', attrs: { id: 'msg-info-video' } })}
          </span>
        </div>`;
      panel.querySelector('#msg-info-voz')?.addEventListener('click', () => iniciarLlamada(seleccion.id, false));
      panel.querySelector('#msg-info-video')?.addEventListener('click', () => iniciarLlamada(seleccion.id, true));
    }
  };

  const alternarInfo = async () => {
    const panel = root.querySelector('#msg-info');
    const layout = root.querySelector('.msg-layout');
    if (!panel || !layout) return;
    const abrir = panel.hidden;
    panel.hidden = !abrir;
    layout.classList.toggle('has-info', abrir);
    if (abrir) await pintarInfo();
  };

  const abrirMiembros = async (canalId) => {
    const datos = await api(`/api/mensajes/canales/${canalId}/miembros`).catch((err) => { toast(err.message, true); return null; });
    if (!datos) return;
    const yaMiembros = new Set(datos.miembros.map((m) => m.usuario_id));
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
              ${(conversaciones.usuarios || []).filter((u) => !yaMiembros.has(u.id)).map((u) => `<option value="${u.id}">${esc(u.nombre)}</option>`).join('')}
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
        </div>${video ? '' : '<p class="muted text-sm">Llamada de voz</p>'}`,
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
    } catch (err) {
      let msg = 'No se pudo acceder al micrófono o la cámara.';
      if (!navigator.mediaDevices?.getUserMedia) {
        msg = 'Este navegador no soporta llamadas acá. Se necesita un contexto seguro (HTTPS o localhost) y un navegador moderno.';
      } else if (err?.name === 'NotAllowedError') {
        msg = 'Permiso de micrófono o cámara denegado. Permitilo desde el candado de la barra de direcciones y probá de nuevo.';
      } else if (err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError') {
        msg = 'No se encontró un micrófono o cámara disponible en este equipo.';
      } else if (err?.name === 'NotReadableError') {
        msg = 'El micrófono o la cámara están en uso por otra aplicación.';
      }
      toast(msg, true);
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

  const pintarRespuestaChip = () => {
    const chip = root.querySelector('#msg-respuesta-chip');
    if (!chip) return;
    chip.innerHTML = respuestaObjetivo
      ? `<span>Respondiendo a <strong>${esc(respuestaObjetivo.autor)}</strong>: ${esc(respuestaObjetivo.extracto)}</span>${renderActionBtn({ icon: 'close', title: 'Cancelar respuesta', attrs: { id: 'msg-quitar-respuesta' } })}`
      : '';
    chip.querySelector('#msg-quitar-respuesta')?.addEventListener('click', () => {
      respuestaObjetivo = null;
      pintarRespuestaChip();
    });
  };

  const adjuntarArchivo = async (file) => {
    if (!file) return;
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    }).catch(() => null);
    if (!dataUrl) { toast('No se pudo leer el archivo.', true); return; }
    try {
      let res;
      if (String(file.type || '').startsWith('image/')) {
        res = await api('/api/uploads/imagen', { method: 'POST', body: { dataUrl } });
        adjuntoPendiente = { url: res.url, nombre: file.name };
      } else {
        res = await api('/api/mensajes/adjuntos', { method: 'POST', body: { dataUrl, nombre: file.name } });
        adjuntoPendiente = { url: res.url, nombre: res.nombre || file.name };
      }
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
    const esChatBot = seleccion.tipo === 'dm' && Number(seleccion.id) === Number(conversaciones.bot?.id || 0);
    if (cuerpo.startsWith('/') && !esChatBot) {
      if (procesarComando(cuerpo)) { inp.value = ''; return; }
    }
    if (!cuerpo && !adjuntoPendiente) return;
    const btn = enviarBtnEl();
    if (btn) btn.disabled = true;
    try {
      const adjunto = adjuntoPendiente || {};
      const payload = {
        cuerpo,
        adjunto_url: adjunto.url || '',
        adjunto_nombre: adjunto.nombre || '',
        responde_a_id: respuestaObjetivo?.id || null,
      };
      if (seleccion.tipo === 'canal') {
        await api(`/api/mensajes/canales/${seleccion.id}/mensajes`, { method: 'POST', body: payload });
      } else {
        await api('/api/mensajes', { method: 'POST', body: { ...payload, destinatario_usuario_id: seleccion.id } });
      }
      inp.value = '';
      limpiarAdjunto();
      respuestaObjetivo = null;
      pintarRespuestaChip();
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
          <div class="msg-side-fija">
          <button type="button" class="msg-item" id="msg-ir-bandeja">
            <span class="msg-canal-icon" aria-hidden="true">@</span>
            <span class="msg-item-texts"><span class="msg-item-name">Bandeja de entradas<span class="msg-unread" id="msg-bandeja-count" hidden>0</span></span><span class="msg-item-preview">Menciones, directos y recordatorios</span></span>
          </button>
          <div class="msg-buscar-box">
            <input type="search" id="msg-buscar-input" placeholder="Buscar mensajes en todo…" aria-label="Buscar mensajes">
          </div>
          </div>
          <div class="msg-side-head"><span>Canales</span>${renderActionBtn({ icon: 'plus', title: 'Nuevo canal', attrs: { id: 'msg-nuevo-canal' } })}</div>
          <nav id="msg-canales"></nav>
          <div class="msg-side-head"><span>Conversaciones</span></div>
          <nav id="msg-dms"></nav>
          <div class="msg-side-head"><span>Recordatorios</span></div>
          <nav id="msg-recordatorios"></nav>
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
          <div class="msg-vista-hilo" id="msg-vista-hilo">
          <header class="msg-hilo-head" id="msg-hilo-head"><span class="msg-hilo-head-nombre">Conversaciones</span></header>
          <div class="msg-fijados" id="msg-fijados" hidden></div>
          <div class="msg-hilo" id="msg-hilo"><div class="msg-vacio">Cargando…</div></div>
          <div class="msg-adjunto-chip" id="msg-respuesta-chip"></div>
          <div class="msg-adjunto-chip" id="msg-adjunto-chip"></div>
          <div class="msg-menciones" id="msg-menciones" hidden></div>
          <div class="msg-emojis" id="msg-emojis" aria-label="Emojis">
            ${EMOJIS.map((e) => `<button type="button" class="msg-emoji-btn" data-emoji="${e}" aria-label="Insertar ${e}">${e}</button>`).join('')}
          </div>
          <div class="msg-comandos" id="msg-comandos" hidden></div>
          <div class="msg-composer">
            <span class="msg-composer-btns">
              ${renderActionBtn({ icon: 'attach', title: 'Adjuntar archivo', attrs: { id: 'msg-adjuntar' } })}
              ${renderActionBtn({ icon: 'emoji', title: 'Emojis', attrs: { id: 'msg-emojis-btn' } })}
            </span>
            <input type="file" id="msg-archivo" accept="image/png,image/jpeg,image/webp,application/pdf,.txt,.zip" hidden>
            <textarea id="msg-input" rows="2" placeholder="Escribí un mensaje… /ayuda muestra los comandos"></textarea>
            <button type="button" class="btn btn-primary" id="msg-enviar">Enviar</button>
          </div>
          </div>
          <div class="msg-vista-panel" id="msg-vista-bandeja" hidden>
            <h3>Bandeja de entradas</h3>
            <p class="muted">Menciones, mensajes directos, llamadas y recordatorios sin leer.</p>
            <p><button type="button" class="btn btn-sm" id="msg-bandeja-todas">Marcar todas como leídas</button></p>
            <div id="msg-bandeja-lista"></div>
          </div>
          <div class="msg-vista-panel" id="msg-vista-preferencias" hidden>
            <h3>Preferencias</h3>
            <p class="muted">Tu configuración personal de Conversaciones. Se guarda en tu usuario y aplica en todos tus dispositivos.</p>
            <form id="msg-prefs-form">
              <label class="checkbox-field"><input type="checkbox" id="msg-pref-email"><span>Avisarme por correo</span></label>
              <p class="muted text-sm">Recibís un correo cuando te llega un mensaje directo, una mención o un recordatorio, si tenés email cargado en tu usuario.</p>
              <label class="checkbox-field"><input type="checkbox" id="msg-pref-menciones"><span>Notificarme menciones en canales</span></label>
              <p class="muted text-sm">Las menciones a tu usuario y los @todos en canales generan un aviso en la Bandeja de entradas. Los directos y recordatorios siempre avisan.</p>
              <label class="checkbox-field"><input type="checkbox" id="msg-pref-preview"><span>Vista previa de enlaces</span></label>
              <p class="muted text-sm">Al pegar un enlace a una página, el hilo muestra su título, resumen e imagen. Desactivalo si preferís solo el texto.</p>
              <p><button type="button" class="btn btn-primary" id="msg-pref-guardar">Guardar preferencias</button></p>
            </form>
          </div>
          <div class="msg-vista-panel" id="msg-vista-buscar" hidden>
            <h3>Buscar mensajes</h3>
            <form id="msg-buscar-form" class="msg-buscar-filtros">
              <label>Texto<input type="search" id="msg-buscar-q" placeholder="Palabra o frase…"></label>
              <label>Desde<input type="date" id="msg-buscar-desde"></label>
              <label>Hasta<input type="date" id="msg-buscar-hasta"></label>
              <label>De<select id="msg-buscar-usuario"><option value="">Cualquier persona</option></select></label>
              <button type="submit" class="btn btn-primary btn-sm">Buscar</button>
            </form>
            <div id="msg-buscar-resultados"></div>
          </div>
        </section>
        <aside class="msg-info" id="msg-info" hidden aria-label="Información"></aside>
      </div>`,
  });

  root.addEventListener('click', (e) => {
    if (e.target.closest('#msg-info-toggle')) alternarInfo();
    if (!e.target.closest('.msg-linea-menu-wrap')) {
      root.querySelectorAll('.msg-menu').forEach((m) => { m.hidden = true; });
    }
  });
  root.querySelector('#msg-nuevo-canal')?.addEventListener('click', () => nuevoCanal(''));
  root.querySelector('#msg-enviar')?.addEventListener('click', enviar);
  const inp = inputEl();
  inp?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const caja = root.querySelector('#msg-comandos');
      if (caja && !caja.hidden && comandosVisibles.length) elegirComando(comandosVisibles[0].cmd);
      else enviar();
    }
  });

  const pintarSugerenciasMencion = () => {
    const caja = root.querySelector('#msg-menciones');
    if (!caja || !inp) return;
    const hastaCursor = inp.value.slice(0, inp.selectionStart ?? inp.value.length);
    const match = hastaCursor.match(/@([\w.-]*)$/);
    if (!match) { caja.hidden = true; caja.innerHTML = ''; return; }
    const q = match[1].toLowerCase();
    const candidatos = [];
    if (seleccion?.tipo === 'canal') candidatos.push({ username: 'todos', nombre: 'todos' });
    for (const u of [...(conversaciones.usuarios || []), ...(conversaciones.directos || []).map((d) => ({ id: d.usuario_id, nombre: d.nombre, username: d.username }))]) {
      if (u.username && (!q || u.username.toLowerCase().includes(q) || String(u.nombre || '').toLowerCase().includes(q))) {
        if (!candidatos.some((c) => c.username === u.username)) candidatos.push(u);
      }
    }
    if (!candidatos.length) { caja.hidden = true; caja.innerHTML = ''; return; }
    caja.hidden = false;
    caja.innerHTML = candidatos.slice(0, 6).map((u) => `
      <button type="button" class="msg-mencion-item" data-mencion-user="${esc(u.username)}">${avatarHtml(u)}<span>@${esc(u.username)}</span><span class="muted">${esc(u.nombre || '')}</span></button>`).join('');
    caja.querySelectorAll('[data-mencion-user]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const textoPrevio = inp.value.slice(0, inp.selectionStart ?? inp.value.length);
        const base = textoPrevio.replace(/@[\w.-]*$/, `@${btn.dataset.mencionUser} `);
        const resto = inp.value.slice(inp.selectionStart ?? inp.value.length);
        inp.value = base + resto;
        inp.focus();
        inp.selectionStart = inp.selectionEnd = base.length;
        caja.hidden = true;
      });
    });
  };
  const COMANDOS = [
    { cmd: '/ayuda', desc: 'Muestra los comandos disponibles' },
    { cmd: '/canal', desc: 'Crea un canal nuevo con ese nombre' },
    { cmd: '/buscar', desc: 'Filtra el hilo actual por ese texto' },
    { cmd: '/ir', desc: 'Salta a un canal o a una conversación' },
  ];
  let comandosVisibles = [];
  const pintarComandos = () => {
    const caja = root.querySelector('#msg-comandos');
    const el = inputEl();
    if (!caja || !el) return;
    const hastaCursor = el.value.slice(0, el.selectionStart ?? el.value.length);
    const match = hastaCursor.match(/^\/[a-z]*$/i);
    if (!match) { caja.hidden = true; caja.innerHTML = ''; comandosVisibles = []; return; }
    const q = match[0].toLowerCase();
    comandosVisibles = COMANDOS.filter((c) => c.cmd.startsWith(q));
    if (!comandosVisibles.length) { caja.hidden = true; caja.innerHTML = ''; return; }
    caja.hidden = false;
    caja.innerHTML = comandosVisibles.map((c) => `
      <button type="button" class="msg-comando-item" data-comando="${c.cmd}">
        <span class="msg-comando-nombre">${esc(c.cmd)}</span><span class="msg-comando-desc">${esc(c.desc)}</span>
      </button>`).join('');
    caja.querySelectorAll('[data-comando]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        elegirComando(btn.dataset.comando);
      });
    });
  };
  const elegirComando = (cmd) => {
    const el = inputEl();
    const caja = root.querySelector('#msg-comandos');
    if (caja) { caja.hidden = true; caja.innerHTML = ''; }
    comandosVisibles = [];
    if (!el) return;
    if (cmd === '/ayuda') {
      el.value = '';
      mostrarAyudaComandos();
      return;
    }
    el.value = `${cmd} `;
    el.focus();
    el.selectionStart = el.selectionEnd = el.value.length;
  };
  inp?.addEventListener('input', pintarComandos);
  inp?.addEventListener('input', pintarSugerenciasMencion);
  inp?.addEventListener('input', () => {
    if (!seleccion) return;
    const ahora = Date.now();
    if (ahora - ultimoEnvioEscribiendo < 3000) return;
    ultimoEnvioEscribiendo = ahora;
    api('/api/mensajes/escribiendo', {
      method: 'POST',
      body: seleccion.tipo === 'canal' ? { canal_id: seleccion.id } : { destinatario_usuario_id: seleccion.id },
    }).catch(() => null);
  });
  inp?.addEventListener('blur', () => {
    setTimeout(() => { const caja = root.querySelector('#msg-menciones'); if (caja) caja.hidden = true; }, 180);
  });

  root.querySelector('#msg-emojis-btn')?.addEventListener('click', () => {
    root.querySelector('#msg-emojis')?.classList.toggle('is-open');
  });
  root.querySelectorAll('[data-emoji]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const el = inputEl();
      if (!el) return;
      const inicio = el.selectionStart ?? el.value.length;
      el.value = `${el.value.slice(0, inicio)}${btn.dataset.emoji}${el.value.slice(inicio)}`;
      el.focus();
      el.selectionStart = el.selectionEnd = inicio + btn.dataset.emoji.length;
      pintarSugerenciasMencion();
    });
  });
  root.querySelector('#msg-adjuntar')?.addEventListener('click', () => root.querySelector('#msg-archivo')?.click());
  root.querySelector('#msg-archivo')?.addEventListener('change', (e) => {
    adjuntarArchivo(e.target.files?.[0]);
    e.target.value = '';
  });
  root.querySelector('#msg-ir-bandeja')?.addEventListener('click', async () => {
    mostrarVista('bandeja');
    await cargarBandeja();
  });
  root.querySelector('#msg-bandeja-todas')?.addEventListener('click', async () => {
    await api('/api/mensajes/bandeja/leidas', { method: 'POST', body: {} }).catch(() => null);
    await cargarBandeja();
    await refrescarSidebar();
  });
  root.querySelector('#msg-buscar-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    mostrarVista('buscar');
    cargarBuscar();
  });
  root.querySelector('#msg-mi-estado')?.addEventListener('change', guardarEstado);
  root.querySelector('#msg-mi-estado-texto')?.addEventListener('change', guardarEstado);
  root.querySelector('#msg-pref-guardar')?.addEventListener('click', async () => {
    const payload = {
      notificar_email: root.querySelector('#msg-pref-email')?.checked || false,
      notificar_menciones: root.querySelector('#msg-pref-menciones')?.checked || false,
      preview_enlaces: root.querySelector('#msg-pref-preview')?.checked || false,
    };
    try {
      prefsLocal = await api('/api/mensajes/preferencias', { method: 'PUT', body: payload });
      toast('Preferencias guardadas');
      if (!prefsLocal.preview_enlaces) {
        hiloEl()?.querySelectorAll('.msg-link-preview').forEach((host) => { host.innerHTML = ''; });
      }
    } catch (err) { toast(err.message, true); }
  });

  hiloEl()?.addEventListener('click', async (e) => {
    const btnMenu = e.target.closest('[data-menu-msg]');
    if (btnMenu) {
      const panelMenu = hiloEl()?.querySelector(`[data-menu-panel="${btnMenu.dataset.menuMsg}"]`);
      const estabaOculto = panelMenu?.hidden;
      hiloEl()?.querySelectorAll('.msg-menu').forEach((m) => { m.hidden = true; });
      if (panelMenu) panelMenu.hidden = !estabaOculto;
      return;
    }
    const btnFijar = e.target.closest('[data-fijar]');
    const btnReaccionar = e.target.closest('[data-reaccionar]');
    const btnReaccionEmoji = e.target.closest('[data-reaccion-emoji]');
    const btnReaccionChip = e.target.closest('[data-reaccion]');
    const btnHistorial = e.target.closest('[data-historial]');
    const btnEliminar = e.target.closest('[data-eliminar]');
    if (btnReaccionEmoji || btnReaccionChip) {
      const ref = btnReaccionEmoji?.dataset.reaccionEmoji || btnReaccionChip?.dataset.reaccion || '';
      const [mid, emoji] = ref.split(':');
      if (mid && emoji) {
        await api(`/api/mensajes/${mid}/reacciones`, { method: 'POST', body: { emoji } }).catch((err) => toast(err.message, true));
        await cargarHiloActual();
      }
      return;
    }
    if (btnReaccionar) {
      const linea = btnReaccionar.closest('.msg-linea');
      linea?.querySelector(`[data-picker="${btnReaccionar.dataset.reaccionar}"]`)?.classList.toggle('is-open');
      return;
    }
    if (btnFijar) {
      const mid = btnFijar.dataset.fijar;
      const yaFijado = fijadosActuales.some((f) => Number(f.id) === Number(mid));
      try {
        if (yaFijado) await api(`/api/mensajes/${mid}/desfijar`, { method: 'POST', body: {} });
        else await api(`/api/mensajes/${mid}/fijar`, { method: 'POST', body: {} });
        await cargarFijados();
        pintarHilo(mensajesActuales, { conservarScroll: true });
      } catch (err) { toast(err.message, true); }
      return;
    }
    if (btnHistorial) {
      const datos = await api(`/api/mensajes/${btnHistorial.dataset.historial}/historial`).catch((err) => { toast(err.message, true); return null; });
      if (!datos) return;
      const versiones = datos.versiones || [];
      showFormModal({
        title: 'Historial de ediciones',
        submitLabel: 'Cerrar',
        fields: versiones.length
          ? versiones.map((v, i) => ({ name: `v${i}`, label: fmtDateTimeAr(v.editado_en), value: v.cuerpo_anterior || '(vacío)', readonly: true, type: 'textarea', rows: 3, full: true }))
          : [{ name: 'sin', label: 'Versiones', value: 'Este mensaje no registra ediciones anteriores.', readonly: true }],
      }).catch(() => null);
      return;
    }
    if (btnEliminar) {
      if (!(await showConfirmModal('¿Eliminar este mensaje? Queda registrado en el historial del registro.').catch(() => false))) return;
      try {
        await api(`/api/mensajes/${btnEliminar.dataset.eliminar}`, { method: 'DELETE' });
        await cargarHiloActual();
        await refrescarSidebar();
      } catch (err) { toast(err.message, true); }
      return;
    }
    const btnResponder = e.target.closest('[data-responder]');
    const btnRecordar = e.target.closest('[data-recordar]');
    const btnEditar = e.target.closest('[data-editar]');
    const btnGuardarEdicion = e.target.closest('[data-editar-guardar]');
    const btnCancelarEdicion = e.target.closest('[data-editar-cancelar]');
    if (btnResponder) {
      const original = mensajesActuales.find((m) => Number(m.id) === Number(btnResponder.dataset.responder));
      if (!original) return;
      respuestaObjetivo = {
        id: original.id,
        autor: original.remitente_nombre || 'Usuario',
        extracto: String(original.cuerpo || original.asunto || 'Adjunto').slice(0, 80),
      };
      pintarRespuestaChip();
      inputEl()?.focus();
      return;
    }
    if (btnRecordar) {
      const original = mensajesActuales.find((m) => Number(m.id) === Number(btnRecordar.dataset.recordar));
      if (!original) return;
      const vals = await showFormModal({
        title: 'Recordarme este mensaje',
        submitLabel: 'Crear recordatorio',
        fields: [
          { name: 'texto', label: 'Texto del recordatorio *', required: true, value: String(original.cuerpo || '').slice(0, 200) },
          { name: 'en_minutos', label: 'En minutos', type: 'number', value: 60, min: 1 },
        ],
      }).catch(() => null);
      if (!vals?.texto?.trim()) return;
      try {
        await api('/api/mensajes/recordatorios', { method: 'POST', body: { texto: vals.texto.trim(), en_minutos: Number(vals.en_minutos || 60), mensaje_id: original.id } });
        toast('Recordatorio creado');
        await cargarRecordatorios();
      } catch (err) { toast(err.message, true); }
      return;
    }
    if (btnEditar) {
      const linea = btnEditar.closest('.msg-linea');
      if (!linea) return;
      const original = mensajesActuales.find((m) => Number(m.id) === Number(btnEditar.dataset.editar));
      if (!original) return;
      const caja = document.createElement('div');
      caja.className = 'msg-editar-caja';
      caja.innerHTML = `
        <textarea rows="2">${esc(original.cuerpo || '')}</textarea>
        <span class="msg-composer-btns">
          <button type="button" class="btn btn-sm" data-editar-cancelar>Cancelar</button>
          <button type="button" class="btn btn-sm btn-primary" data-editar-guardar="${original.id}">Guardar</button>
        </span>`;
      const cuerpoEl = linea.querySelector('.msg-rich');
      if (cuerpoEl) cuerpoEl.replaceWith(caja);
      caja.querySelector('textarea')?.focus();
      return;
    }
    if (btnCancelarEdicion) {
      await cargarHiloActual();
      return;
    }
    if (btnGuardarEdicion) {
      const caja = btnGuardarEdicion.closest('.msg-editar-caja');
      const cuerpo = caja?.querySelector('textarea')?.value.trim();
      if (!cuerpo) { toast('El mensaje no puede quedar vacío.', true); return; }
      try {
        await api(`/api/mensajes/${btnGuardarEdicion.dataset.editarGuardar}`, { method: 'PUT', body: { cuerpo } });
        await cargarHiloActual();
      } catch (err) { toast(err.message, true); }
    }
  });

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
      if (datos.tipo === 'escribiendo') {
        const esMiContexto = seleccion && (
          (seleccion.tipo === 'canal' && Number(datos.canal_id) === Number(seleccion.id))
          || (seleccion.tipo === 'dm' && Number(datos.remitente_usuario_id) === Number(seleccion.id))
        );
        if (esMiContexto) {
          const nombre = conversaciones.usuarios.find((u) => u.id === datos.remitente_usuario_id)?.nombre
            || conversaciones.directos.find((d) => d.usuario_id === datos.remitente_usuario_id)?.nombre || 'Alguien';
          const span = root.querySelector('#msg-escribiendo');
          if (span) {
            span.textContent = `${nombre} está escribiendo…`;
            clearTimeout(temporizadorEscribiendo);
            temporizadorEscribiendo = setTimeout(() => { span.textContent = ''; }, 4000);
          }
        }
        return;
      }
      if (datos.tipo === 'mensaje' || datos.tipo === 'mensaje_editado') {
        const esMiHilo = seleccion && (
          (seleccion.tipo === 'canal' && Number(datos.canal_id) === Number(seleccion.id))
          || (seleccion.tipo === 'dm' && !datos.canal_id && Number(datos.remitente_usuario_id) === Number(seleccion.id))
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
  const selRemitente = root.querySelector('#msg-buscar-usuario');
  if (selRemitente) {
    selRemitente.innerHTML = `<option value="">Cualquier persona</option>` + (conversaciones.usuarios || [])
      .map((u) => `<option value="${u.id}">${esc(u.nombre)}</option>`).join('');
  }
  await cargarBandeja();
  try {
    const miPresencia = await api('/api/mensajes/presencia', { method: 'POST', body: {} });
    const selEstado = root.querySelector('#msg-mi-estado');
    const inpEstado = root.querySelector('#msg-mi-estado-texto');
    if (selEstado && miPresencia?.estado) selEstado.value = miPresencia.estado;
    if (inpEstado && miPresencia?.estado_texto) inpEstado.value = miPresencia.estado_texto;
  } catch { /* presencia propia opcional */ }
  await cargarRecordatorios();

  try {
    prefsLocal = await api('/api/mensajes/preferencias');
    const marcar = (sel, valor) => { const el = root.querySelector(sel); if (el) el.checked = Boolean(valor); };
    marcar('#msg-pref-email', prefsLocal.notificar_email);
    marcar('#msg-pref-menciones', prefsLocal.notificar_menciones);
    marcar('#msg-pref-preview', prefsLocal.preview_enlaces);
  } catch { /* preferencias opcionales */ }

  if (conversaciones.canales.length) await abrirCanal(conversaciones.canales[0].id);
  else if (conversaciones.directos.length) await abrirDM(conversaciones.directos[0].usuario_id);
  else pintarVacio('Elegí un usuario de la izquierda para empezar una conversación, o creá un canal nuevo.');
  if (new URLSearchParams(window.location.search).get('vista') === 'preferencias') mostrarVista('preferencias');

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
