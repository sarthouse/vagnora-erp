import { api, apiBlob, toast } from '../../../lib/api.js';
import { esc, fmtDateAr, fmtDateTimeAr, fmtHoraAr, fmtDiaSemanaAr, avatarHtml, renderActionBtn, cargarConFallback, ICONS, getAdjuntoMaxMb, wallDesdeFecha, partesEnZona, wallEnZonaADate } from '../../../lib/format.js';
import { mdToHtml } from '../../../lib/markdownLite.js';
import { mountDateTimePicker } from '../../../lib/datetimePicker.js';
import { mountPageView, showFormModal, showConfirmModal, createModal } from '../../../lib/engine/index.js';
import { registerRouteUnmount, navigate } from '../../../router.js';

const EMOJIS_RAPIDOS = ['😀', '😂', '😍', '👍', '👎', '🙏', '👏', '🔥', '✅', '❌', '⚠️', '🚀'];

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
  let modoSeleccion = false;
  let observadorTema = null;
  const mensajesSeleccionados = new Set();
  let resultadosBusquedaHilo = null;
  let timerBusquedaHilo = null;
  let temporizador = null;
  let fuenteEventos = null;
  let sseVivo = false;
  let llamada = null; // { modo, pcs, streamLocal, remotoId, canalId, video, origen, inicioPedidoEn }
  const streamsRemotosLlamada = new Map();
  const colaIceLlamada = new Map();
  const encolarIce = (uid, cand) => {
    const clave = Number(uid);
    if (!colaIceLlamada.has(clave)) colaIceLlamada.set(clave, []);
    colaIceLlamada.get(clave).push(cand);
  };
  const aplicarIcePendientes = async (pc, uid) => {
    const clave = Number(uid);
    const pendientes = colaIceLlamada.get(clave) || [];
    colaIceLlamada.delete(clave);
    for (const cand of pendientes) {
      try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch { /* candidato viejo o duplicado */ }
    }
  };
  const ofertasGrupoPendientes = new Map();
  let fijadosActuales = [];
  let ultimoEnvioEscribiendo = 0;
  let temporizadorEscribiendo = null;
  let prefsLocal = { notificar_email: true, notificar_menciones: true, enter_envia: true, preview_enlaces: true, auto_leido: true, notif_escritorio: false, mostrar_hora: true };
  const previewCache = new Map();

  const hiloEl = () => root.querySelector('#msg-hilo');
  const headEl = () => root.querySelector('#msg-hilo-head');
  const inputEl = () => root.querySelector('#msg-input');

  // Borradores por conversación (§39): se guardan al cambiar de chat y al
  // tipear, se restauran al volver y se borran al enviar. Solo localStorage
  // por usuario+conversación (no viajan al servidor).
  const claveBorrador = (sel) => (sel ? `vagnora_borrador_${yo?.id || 'anon'}_${sel.tipo}_${sel.id}` : null);
  const guardarBorradorActual = () => {
    const clave = claveBorrador(seleccion);
    if (!clave) return;
    try {
      const valor = inputEl()?.value || '';
      if (valor.trim()) localStorage.setItem(clave, valor);
      else localStorage.removeItem(clave);
    } catch { /* almacenamiento no disponible */ }
  };
  const restaurarBorrador = () => {
    const clave = claveBorrador(seleccion);
    const inp = inputEl();
    if (!clave || !inp) return;
    try {
      const guardado = localStorage.getItem(clave);
      if (guardado && !inp.value) {
        inp.value = guardado;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
    } catch { /* almacenamiento no disponible */ }
  };
  const limpiarBorradorActual = () => {
    const clave = claveBorrador(seleccion);
    if (!clave) return;
    try { localStorage.removeItem(clave); } catch { /* almacenamiento no disponible */ }
  };
  const enviarBtnEl = () => root.querySelector('#msg-enviar-icono');
  const actualizarComposerDerecha = () => {
    const hayTexto = Boolean((inputEl()?.value || '').trim());
    const hayAdjunto = Boolean(adjuntoPendiente);
    const adjuntoEsAudio = adjuntoPendiente?.tipo === 'audio';
    const btnEnviar = root.querySelector('#msg-enviar-icono');
    const btnMic = root.querySelector('#msg-grabar');
    const btnProgramar = root.querySelector('#msg-programar-btn');
    const mostrarEnviar = hayTexto || hayAdjunto;
    if (btnEnviar) btnEnviar.hidden = !mostrarEnviar;
    if (btnMic) btnMic.hidden = mostrarEnviar || Boolean(grabacionVoz);
    if (btnProgramar) btnProgramar.hidden = !((hayTexto || (hayAdjunto && !adjuntoEsAudio)) && !grabacionVoz);
  };

  // Formato acotado del compositor y de la edición: envuelve la selección
  // con sintaxis Markdown (el cuerpo sigue guardándose como texto plano).
  const botonesFormatoHtml = () => [
    ['negrita', 'Negrita', '<strong>B</strong>'],
    ['cursiva', 'Cursiva', '<em>I</em>'],
    ['tachado', 'Tachado', '<s>S</s>'],
    ['codigo', 'Código', '<code>&lt;/&gt;</code>'],
    ['cita', 'Cita', '“'],
    ['lista', 'Lista', '• List'],
    ['enlace', 'Enlace', 'URL'],
  ].map(([tipo, label, simbolo]) => `<button type="button" class="btn btn-sm msg-formato-btn" data-formato="${tipo}" title="${label} en el texto seleccionado" aria-label="${label}">${simbolo}</button>`).join('');

  const aplicarFormatoTexto = (el, tipo) => {
    if (!el) return;
    el.focus();
    const valor = el.value || '';
    const inicio = el.selectionStart ?? valor.length;
    const fin = el.selectionEnd ?? inicio;
    const seleccionado = valor.slice(inicio, fin);
    const reemplazar = (desde, hasta, texto, selDesde, selHasta) => {
      el.setRangeText(texto, desde, hasta, 'end');
      el.focus();
      el.selectionStart = desde + selDesde;
      el.selectionEnd = desde + selHasta;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const inline = { negrita: ['**', 'texto'], cursiva: ['*', 'texto'], tachado: ['~~', 'texto'] }[tipo];
    if (inline) {
      const [marcas, placeholder] = inline;
      if (seleccionado.length > marcas.length * 2 && seleccionado.startsWith(marcas) && seleccionado.endsWith(marcas)) {
        const interno = seleccionado.slice(marcas.length, -marcas.length);
        reemplazar(inicio, fin, interno, 0, interno.length);
      } else {
        const interno = seleccionado || placeholder;
        reemplazar(inicio, fin, `${marcas}${interno}${marcas}`, marcas.length, marcas.length + interno.length);
      }
      return;
    }
    if (tipo === 'codigo') {
      const conSaltos = seleccionado.includes('\n');
      const marcas = conSaltos ? '```\n' : '`';
      const cierre = conSaltos ? '\n```' : '`';
      const interno = seleccionado || 'codigo';
      reemplazar(inicio, fin, `${marcas}${interno}${cierre}`, marcas.length, marcas.length + interno.length);
      return;
    }
    if (tipo === 'cita' || tipo === 'lista') {
      const prefijo = tipo === 'cita' ? '> ' : '- ';
      const desdeLinea = valor.lastIndexOf('\n', inicio - 1) + 1;
      const hastaLinea = valor.indexOf('\n', fin);
      const hasta = hastaLinea === -1 ? valor.length : hastaLinea;
      const lineas = valor.slice(desdeLinea, hasta).split('\n');
      const yaPrefijadas = lineas.some((l) => l.trim()) && lineas.every((l) => !l.trim() || l.startsWith(prefijo));
      const transformadas = yaPrefijadas
        ? lineas.map((l) => l.startsWith(prefijo) ? l.slice(prefijo.length) : l)
        : lineas.map((l) => `${prefijo}${l}`);
      const texto = transformadas.join('\n');
      reemplazar(desdeLinea, hasta, texto, 0, texto.length);
      return;
    }
    if (tipo === 'enlace') {
      const limpio = seleccionado.trim().replace(/\s*\n\s*/g, ' ');
      const esUrl = /^https?:\/\/\S+$/.test(limpio);
      const label = (esUrl ? limpio : limpio.replaceAll(']', '') || 'texto del enlace');
      const url = esUrl ? limpio : 'https://';
      const texto = `[${label}](${url})`;
      const urlDesde = label.length + 3;
      reemplazar(inicio, fin, texto, urlDesde, urlDesde + url.length);
    }
  };

  const haceCuanto = (iso) => {
    if (!iso) return 'Sin conexión registrada';
    const dif = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(dif) || dif < 45000) return 'Ahora';
    const min = Math.floor(dif / 60000);
    if (min < 60) return `Hace ${min} min`;
    const hs = Math.floor(min / 60);
    if (hs < 24) return `Hace ${hs} h`;
    const dias = Math.floor(hs / 24);
    if (dias < 7) return `Hace ${dias} d`;
    return fmtDateTimeAr(iso);
  };

  // En línea verdadero: conexión SSE viva que reporta el servidor
  // (`en_linea`); el timestamp queda solo como respaldo para datos viejos.
  const enLinea = (u) => {
    if (typeof u?.en_linea === 'boolean') return u.username === 'vagnora.bot' ? true : u.en_linea;
    return Boolean(u?.ultima_conexion_en && (Date.now() - new Date(u.ultima_conexion_en).getTime() < 45000));
  };

  const capitalizar = (t) => (t ? `${t.charAt(0).toUpperCase()}${t.slice(1)}` : t);
  const estadoVisual = (u) => {
    if (u?.username === 'vagnora.bot') {
      const claveBot = u?.estado_presencia || 'disponible';
      return { clave: claveBot, etiqueta: capitalizar(claveBot) };
    }
    if (!enLinea(u)) return { clave: 'no-disponible', etiqueta: 'No disponible' };
    const clave = u?.estado_presencia || 'disponible';
    return { clave, etiqueta: capitalizar(clave) };
  };
  const subtituloEstado = (u) => {
    if (u?.estado_texto) return u.estado_texto;
    if (enLinea(u)) return 'En línea';
    return u?.ultima_conexion_en ? haceCuanto(u.ultima_conexion_en) : 'No disponible';
  };
  const conPresencia = (usuario) => {
    const { clave, etiqueta } = estadoVisual(usuario);
    const titulo = usuario.username === 'vagnora.bot'
      ? `${etiqueta}${usuario.estado_texto ? ` · ${usuario.estado_texto}` : ''}`
      : !enLinea(usuario) && !usuario.ultima_conexion_en
        ? 'No disponible'
        : enLinea(usuario)
        ? `${etiqueta}${usuario.estado_texto ? ` · ${usuario.estado_texto}` : ''}`
        : `Última conexión: ${haceCuanto(usuario.ultima_conexion_en)}`;
    return `<span class="msg-avatar-wrap">${avatarHtml(usuario)}<span class="msg-presencia msg-presencia-${esc(clave)}" title="${esc(titulo)}" aria-hidden="true"></span></span>`;
  };

  const nombresParaMenciones = () => {
    const nombres = new Set(['todos', 'vagnora.bot']);
    if (yo.username) nombres.add(yo.username);
    if (conversaciones.yo?.username) nombres.add(conversaciones.yo.username);
    for (const u of [...(conversaciones.usuarios || []), ...(conversaciones.directos || [])]) {
      if (u.username) nombres.add(u.username);
    }
    return nombres;
  };

  const resaltarBusqueda = (html) => {
    const q = String(filtroBusqueda || root.querySelector('#msg-buscar-hilo-input')?.value || '').trim();
    if (!q || !html) return html;
    const escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`(${escapedQ})`, 'gi');
    return String(html).split(/(<[^>]+>)/g).map((seg) => (seg.startsWith('<') ? seg : seg.replace(rx, '<mark class="msg-hl">$1</mark>'))).join('');
  };

  const resaltarMenciones = (html) => {
    const nombres = [...nombresParaMenciones()]
      .map((n) => String(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    if (!nombres.length) return html;
    const miUsuario = String(yo.username || '').toLowerCase();
    return html.replace(new RegExp(`@(${nombres.join('|')})\\b`, 'gi'), (completa, nombre) => {
      const destinada = nombre.toLowerCase() === 'todos' || (miUsuario && nombre.toLowerCase() === miUsuario);
      return `<span class="msg-mencion${destinada ? ' destinada' : ''}">@${nombre}</span>`;
    });
  };

  const sinFormato = (t) => String(t || '').replace(/\*\*/g, '').replace(/`([^`]+)`/g, '$1');

  const pintarVacio = (texto) => {
    const hilo = hiloEl();
    if (hilo) hilo.innerHTML = `<div class="msg-vacio">${esc(texto)}</div>`;
  };

  const sufijoTotal = (n) => (n ? (Number(n) === 1 ? ' · 1 mensaje' : ` · ${n} mensajes`) : '');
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
              <span class="msg-item-name">${esc(c.nombre)}${c.llamada_participantes > 0 ? `<span class="msg-llamada-badge" title="${c.llamada_participantes} en llamada ahora">${ICONS.video}<span>${c.llamada_participantes}</span></span>` : ''}${c.no_leidos ? `<span class="msg-unread">${c.no_leidos}</span>` : ''}</span>
              <span class="msg-item-preview">${esc(c.ultimo_mensaje ? `${c.ultimo_mensaje.remitente_nombre}: ${sinFormato(c.ultimo_mensaje.cuerpo)}` : 'Sin mensajes todavía')}${sufijoTotal(c.total_mensajes)}</span>
            </span>
          </button>`).join('')
      : '<p class="muted msg-side-vacio">Sin canales. Creá el primero con el botón +.</p>';

    const botArchivado = (conversaciones.archivadas || []).some((a) => a.tipo === 'dm' && Number(a.id) === Number(conversaciones.bot?.id || 0));
    const botPinned = conversaciones.bot && !botArchivado && !conversaciones.directos.some((d) => d.usuario_id === conversaciones.bot.id)
      ? [{ usuario_id: conversaciones.bot.id, nombre: conversaciones.bot.nombre, username: conversaciones.bot.username, estado_presencia: conversaciones.bot.estado_presencia, estado_texto: conversaciones.bot.estado_texto, ultima_conexion_en: conversaciones.bot.ultima_conexion_en, no_leidos: 0, ultimo_mensaje: null, esBot: true }]
      : [];
    const yoPinned = conversaciones.yo
      ? [{ usuario_id: conversaciones.yo.id, nombre: conversaciones.yo.nombre, username: conversaciones.yo.username, estado_presencia: conversaciones.yo.estado_presencia, estado_texto: conversaciones.yo.estado_texto, ultima_conexion_en: conversaciones.yo.ultima_conexion_en, no_leidos: 0, ultimo_mensaje: null, esYo: true, total_mensajes: conversaciones.yo.total_mensajes || 0 }]
      : [];
    const listaDms = [...yoPinned, ...botPinned, ...conversaciones.directos.filter((d) => Number(d.usuario_id) !== Number(conversaciones.yo?.id || 0))];
    dmsEl.innerHTML = listaDms.length
      ? listaDms.map((d) => `
          <button type="button" class="msg-item ${seleccion?.tipo === 'dm' && seleccion.id === d.usuario_id ? 'is-active' : ''}" data-msg-dm="${d.usuario_id}">
            ${conPresencia({ id: d.usuario_id, nombre: d.nombre, username: d.username, estado_presencia: d.estado_presencia, estado_texto: d.estado_texto, ultima_conexion_en: d.ultima_conexion_en })}
            <span class="msg-item-texts">
              <span class="msg-item-name">${esc(d.esYo ? 'Notas para mí' : d.nombre)}${d.no_leidos ? `<span class="msg-unread">${d.no_leidos}</span>` : ''}</span>
              <span class="msg-item-preview">${esc(d.esYo ? (d.ultimo_mensaje ? sinFormato(d.ultimo_mensaje.cuerpo || '') : 'Tu espacio para notas y recordatorios') : d.esBot ? 'Escribile «ayuda» para empezar' : sinFormato(d.ultimo_mensaje?.cuerpo || ''))}${sufijoTotal(d.total_mensajes)}</span>
            </span>
          </button>`).join('')
      : '<p class="muted msg-side-vacio">Todavía no hay conversaciones directas.</p>';

    usuariosEl.innerHTML = conversaciones.usuarios.length
      ? conversaciones.usuarios.map((u) => `
          <button type="button" class="msg-item" data-msg-dm="${u.id}">
            ${conPresencia(u)}
            <span class="msg-item-texts">
              <span class="msg-item-name">${esc(u.nombre)}</span>
              <span class="msg-item-preview">${esc(subtituloEstado(u))}</span>
            </span>
          </button>`).join('')
      : '<p class="muted msg-side-vacio">No hay otros usuarios en la empresa.</p>';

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
        : '<p class="muted msg-side-vacio">Sin recordatorios pendientes.</p>';
      recEl.querySelectorAll('[data-recordatorio-hecho]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await api(`/api/mensajes/recordatorios/${btn.dataset.recordatorioHecho}/hecho`, { method: 'POST', body: {} }).catch(() => null);
          await cargarRecordatorios();
        });
      });
    }

    const archEl = root.querySelector('#msg-archivadas');
    const archHeadEl = root.querySelector('#msg-archivadas-head');
    const archivadasList = conversaciones.archivadas || [];
    if (archEl) {
      archEl.hidden = !archivadasList.length;
      if (archHeadEl) archHeadEl.hidden = !archivadasList.length;
      archEl.innerHTML = archivadasList.map((a) => (a.tipo === 'canal'
        ? `<button type="button" class="msg-item is-archivada" data-msg-canal="${a.id}" data-archivada="1"><span class="msg-canal-icon" aria-hidden="true">#</span><span class="msg-item-texts"><span class="msg-item-name">${esc(a.nombre)}</span><span class="msg-item-preview">${esc(a.ultimo_mensaje ? sinFormato(a.ultimo_mensaje.cuerpo || '') : 'Sin mensajes todavía')}</span></span></button>`
        : `<button type="button" class="msg-item is-archivada" data-msg-dm="${a.id}" data-archivada="1">${avatarHtml({ id: a.id, nombre: a.nombre })}<span class="msg-item-texts"><span class="msg-item-name">${esc(a.nombre)}</span><span class="msg-item-preview">${esc(a.ultimo_mensaje ? sinFormato(a.ultimo_mensaje.cuerpo || '') : '')}</span></span></button>`)).join('');
      archEl.querySelectorAll('[data-msg-canal]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await api(`/api/mensajes/archivadas/canal/${btn.dataset.msgCanal}`, { method: 'DELETE' }).catch(() => null);
          void abrirCanal(Number(btn.dataset.msgCanal));
        });
      });
    }

    canalesEl.querySelectorAll('[data-msg-canal]').forEach((btn) => {
      btn.addEventListener('click', () => abrirCanal(Number(btn.dataset.msgCanal)));
    });
    root.querySelectorAll('[data-msg-dm]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (btn.dataset.archivada) await api(`/api/mensajes/archivadas/dm/${btn.dataset.msgDm}`, { method: 'DELETE' }).catch(() => null);
        void abrirDM(Number(btn.dataset.msgDm));
      });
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

  const imagenPreviewSrc = (u) => (u ? `/api/mensajes/preview-imagen?url=${encodeURIComponent(u)}` : '');
  const previewCargandoHtml = () => '<div class="msg-preview-loading" aria-hidden="true"><span class="msg-shimmer msg-shimmer-img"></span><span class="msg-shimmer msg-shimmer-line"></span><span class="msg-shimmer msg-shimmer-line corto"></span></div>';

  const youtubeIdDe = (u) => {
    const m = String(u || '').match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
    return m ? m[1] : null;
  };
  const renderTarjetaPreviewHtml = (preview) => {
    const ytId = youtubeIdDe(preview.url);
    if (ytId && preview.embedPermitido !== false) return `<span class="msg-yt-embed" data-yt-embed="${esc(ytId)}"><button type="button" class="msg-yt-facade" data-yt-facade="${esc(ytId)}" title="Reproducir video" aria-label="Reproducir video de YouTube"><img src="/api/mensajes/preview-imagen?url=${encodeURIComponent(`https://i.ytimg.com/vi/${ytId}/mqdefault.jpg`)}" alt="" loading="lazy"><span class="msg-yt-facade-play">${ICONS.play}</span><span class="msg-yt-facade-txt">Ver video</span></button></span>`;
    return `
    <a class="msg-link-card" href="${esc(preview.url)}" target="_blank" rel="noopener noreferrer">
      ${preview.imagen ? `<img class="msg-link-img" src="${esc(imagenPreviewSrc(preview.imagen))}" alt="" loading="lazy">` : ''}
      <span class="msg-link-texts">
        <strong>${esc(preview.titulo || preview.dominio)}</strong>
        ${preview.descripcion ? `<small>${esc(preview.descripcion)}</small>` : ''}
        <small class="muted">${esc(preview.dominio)}</small>
      </span>
    </a>`;
  };

  const renderTarjetaMiniHtml = (preview) => `
    <span class="msg-link-mini">
      ${preview.imagen ? `<img class="msg-link-mini-img" src="${esc(imagenPreviewSrc(preview.imagen))}" alt="" loading="lazy">` : ''}
      <span class="msg-link-mini-txto"><strong>${esc(preview.titulo || preview.dominio || preview.url)}</strong>${preview.descripcion ? `<small class="msg-link-mini-desc">${esc(preview.descripcion)}</small>` : ''}<small>${esc(preview.dominio || preview.url)}</small></span>
    </span>`;

  const enlazarUrls = (html) => String(html || '').split(/(<[^>]+>)/g).map((seg) => {
    if (!seg || seg.startsWith('<')) return seg;
    return seg.replace(/https?:\/\/[^\s<]+/g, (m) => {
      const limpio = m.replace(/[.,;:!?)]+$/, '');
      const sufijo = m.slice(limpio.length);
      const urlReal = limpio.replace(/&amp;/g, '&');
      return `<a class="msg-link-inline" href="${esc(urlReal)}" target="_blank" rel="noopener noreferrer">${esc(urlReal)}</a>${esc(sufijo.replace(/&amp;/g, '&'))}`;
    });
  }).join('');

  let ytApiPromiseHilo = null;
  const playersYtHilo = new Map();
  const cargarYtApiHilo = () => {
    if (ytApiPromiseHilo) return ytApiPromiseHilo;
    if (window.YT?.Player) { ytApiPromiseHilo = Promise.resolve(window.YT); return ytApiPromiseHilo; }
    ytApiPromiseHilo = new Promise((resolve) => {
      let listo = false;
      const terminar = (yt) => { if (!listo) { listo = true; resolve(yt || null); } };
      const previo = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { try { previo?.(); } catch { /* noop */ } terminar(window.YT); };
      const sc = document.createElement('script');
      sc.src = 'https://www.youtube.com/iframe_api';
      sc.onerror = () => terminar(null);
      document.head.appendChild(sc);
      setTimeout(() => terminar(window.YT || null), 9000);
    });
    return ytApiPromiseHilo;
  };
  const destruirEmbedsYt = () => {
    for (const p of playersYtHilo.values()) { try { p?.destroy?.(); } catch { /* ya destruido */ } }
    playersYtHilo.clear();
  };
  const crearReproductorYt = async (c) => {
    if (!c || c.dataset.ytInit || !c.isConnected) return;
    c.dataset.ytInit = '1';
    c.innerHTML = '<span class="msg-yt-embed-ph">Cargando video…</span>';
    const YT = await cargarYtApiHilo().catch(() => null);
    if (!YT?.Player) {
      if (!c.isConnected) return;
      c.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${esc(c.dataset.ytEmbed)}?rel=0&controls=1&playsinline=1&origin=${esc(window.location.origin)}" title="Video de YouTube" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
      return;
    }
    {
      if (!c.isConnected) return;
      const holder = document.createElement('div');
      c.replaceChildren(holder);
      try {
        let listo = false;
        const mostrarFallbackYt = () => {
          playersYtHilo.delete(c);
          if (!c.isConnected) return;
          c.innerHTML = `<a class="msg-yt-fallback" href="https://www.youtube.com/watch?v=${encodeURIComponent(c.dataset.ytEmbed)}" target="_blank" rel="noopener noreferrer"><img src="/api/mensajes/preview-imagen?url=${encodeURIComponent(`https://i.ytimg.com/vi/${c.dataset.ytEmbed}/mqdefault.jpg`)}" alt="" loading="lazy"><span>Ver en YouTube</span></a>`;
        };
        const player = new YT.Player(holder, {
          width: '100%', height: '100%', videoId: c.dataset.ytEmbed, host: 'https://www.youtube-nocookie.com', playerVars: { rel: 0, modestbranding: 1, controls: 1, playsinline: 1 },
          events: {
            onReady: () => { listo = true; },
            onError: mostrarFallbackYt,
          },
        });
        setTimeout(() => { if (!listo) mostrarFallbackYt(); }, 6000);
        try { player.getIframe?.()?.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin'); } catch { /* sin iframe listo */ }
        playersYtHilo.set(c, player);
      } catch { /* el contenedor ya no esta */ }
    }
  };
  const inicializarEmbedsYt = () => {
    document.querySelectorAll('[data-yt-facade]:not([data-yt-click])').forEach((btn) => {
      btn.dataset.ytClick = '1';
      btn.addEventListener('click', () => void crearReproductorYt(btn.closest('[data-yt-embed]')));
    });
  };

  const resolverPreviews = () => {
    if (!prefsLocal.preview_enlaces) return;
    const hilo = hiloEl();
    if (!hilo) return;
    const hosts = [...hilo.querySelectorAll('[data-link-url]')].filter((h) => h.dataset.linkUrl && !h.dataset.previewEstado);
    if (!hosts.length) return;
    const cola = [];
    let activos = 0;
    const procesarCola = () => {
      while (activos < 3 && cola.length) {
        const host = cola.shift();
        const url = host.dataset.linkUrl;
        if (!url || !host.isConnected) continue;
        activos++;
        (async () => {
          let preview = previewCache.get(url) || null;
          if (!preview) {
            host.innerHTML = previewCargandoHtml();
            preview = await api(`/api/mensajes/preview-link?url=${encodeURIComponent(url)}`).catch(() => null);
            if (preview) previewCache.set(url, preview);
          }
          if (!preview || !host.isConnected) { host.remove(); return; }
          host.innerHTML = renderTarjetaPreviewHtml(preview);
          void inicializarEmbedsYt();
          const img = host.querySelector('.msg-link-img');
          if (img) img.addEventListener('error', () => img.remove());
        })().finally(() => { activos--; procesarCola(); });
      }
    };
    const encolar = (host) => {
      if (host.dataset.previewEstado) return;
      host.dataset.previewEstado = 'en-cola';
      cola.push(host);
      if (window.requestIdleCallback) window.requestIdleCallback(() => procesarCola(), { timeout: 1500 });
      else setTimeout(procesarCola, 0);
    };
    if ('IntersectionObserver' in window) {
      const observador = new IntersectionObserver((entradas) => {
        for (const entrada of entradas) {
          if (entrada.isIntersecting) { observador.unobserve(entrada.target); encolar(entrada.target); }
        }
      }, { root: hilo, rootMargin: '240px' });
      hosts.forEach((h) => {
        if (previewCache.get(h.dataset.linkUrl)) encolar(h);
        else observador.observe(h);
      });
    } else {
      hosts.forEach(encolar);
    }
  };

  const adjuntoSrc = (url) => {
    if (!url || !url.startsWith('/uploads/')) return url || '';
    return `/api/mensajes/adjuntos/${url.split('/').pop()}`;
  };

  const reproductorAudioHtml = (src, etiqueta = 'Audio') => `
    <span class="msg-player" data-audio-player>
      <button type="button" class="msg-player-btn" data-audio-toggle aria-label="Reproducir ${esc(etiqueta)}" title="Reproducir">${ICONS.play}</button>
      <input type="range" class="msg-player-range" min="0" max="1000" value="0" aria-label="Progreso del audio" disabled>
      <span class="msg-player-tiempo" data-audio-tiempo>0:00</span>
      <audio preload="metadata" src="${esc(src)}"></audio>
    </span>`;

  const montarReproductoresAudio = (scope = root) => {
    scope.querySelectorAll('[data-audio-player]').forEach((caja) => {
      if (caja.dataset.montado) return;
      caja.dataset.montado = '1';
      const audio = caja.querySelector('audio');
      const boton = caja.querySelector('[data-audio-toggle]');
      const rango = caja.querySelector('.msg-player-range');
      const tiempo = caja.querySelector('[data-audio-tiempo]');
      if (!audio || !boton) return;
      const fmtSeg = (s) => {
        if (!Number.isFinite(s) || s < 0) return '0:00';
        const t = Math.floor(s);
        return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
      };
      const pintarIcono = () => {
        const sonando = !audio.paused && !audio.ended;
        boton.innerHTML = sonando ? ICONS.pause : ICONS.play;
        boton.title = sonando ? 'Pausar' : 'Reproducir';
        boton.setAttribute('aria-label', sonando ? 'Pausar audio' : 'Reproducir audio');
      };
      const pintarTiempo = () => {
        if (tiempo) tiempo.textContent = audio.duration ? `${fmtSeg(audio.currentTime)} / ${fmtSeg(audio.duration)}` : fmtSeg(audio.currentTime);
        if (rango && audio.duration) rango.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
      };
      audio.addEventListener('loadedmetadata', () => { if (rango) rango.disabled = false; pintarTiempo(); });
      audio.addEventListener('timeupdate', pintarTiempo);
      audio.addEventListener('play', pintarIcono);
      audio.addEventListener('pause', pintarIcono);
      audio.addEventListener('ended', () => { pintarIcono(); pintarTiempo(); });
      boton.addEventListener('click', () => {
        if (audio.paused) void audio.play().catch(() => null);
        else audio.pause();
      });
      rango?.addEventListener('input', () => {
        if (audio.duration) audio.currentTime = (Number(rango.value) / 1000) * audio.duration;
        pintarTiempo();
      });
      pintarIcono();
      pintarTiempo();
    });
  };

  const iconoAdjunto = (m) => {
    const nombre = String(m?.adjunto_nombre || m?.adjunto_url || '').toLowerCase();
    const url = String(m?.adjunto_url || '').toLowerCase();
    if (/\.pdf$/.test(nombre)) return { html: ICONS.pdf, clase: 'adj-ico-pdf' };
    if (/\.(png|jpe?g|webp|gif|svg)$/.test(nombre) || url.startsWith('/uploads/imagenes/')) return { html: ICONS.image, clase: 'adj-ico-imagen' };
    if (/^audio-/.test(nombre) || /\.(ogg|mp3|wav|m4a)$/.test(nombre)) return { html: ICONS.mic, clase: 'adj-ico-audio' };
    if (/\.(mp4|mov)$/.test(nombre)) return { html: ICONS.video, clase: 'adj-ico-video' };
    if (/\.webm$/.test(nombre) && !/^audio-/.test(nombre)) return { html: ICONS.video, clase: 'adj-ico-video' };
    if (/\.(zip|rar|7z)$/.test(nombre)) return { html: ICONS.archive, clase: 'adj-ico-zip' };
    if (/\.txt$/.test(nombre)) return { html: ICONS.fileText, clase: 'adj-ico-texto' };
    return { html: ICONS.attach, clase: 'adj-ico-otro' };
  };

  const adjuntoHtml = (m) => {
    if (!m.adjunto_url) return '';
    const nombreAdj = String(m.adjunto_nombre || '');
    const esAudioGrabado = /^audio-/i.test(nombreAdj);
    const esAudio = /\.(ogg|mp3|wav|m4a)$/i.test(m.adjunto_url) || (esAudioGrabado && /\.webm$/i.test(m.adjunto_url));
    if (esAudio) {
      return `<span>${reproductorAudioHtml(adjuntoSrc(m.adjunto_url), m.adjunto_nombre || 'Audio')}</span><span class="msg-adjunto-nombre">${esc(m.adjunto_nombre || 'Audio')}</span>`;
    }
    const esVideo = /\.(mp4|webm|mov)$/i.test(m.adjunto_url) || /\.(mp4|mov)$/i.test(nombreAdj);
    if (esVideo) {
      return `<span><button type="button" class="msg-adjunto-abrir msg-video-thumb" data-abrir-media="${m.id}" title="Ver video" aria-label="Ver video ${esc(m.adjunto_nombre || 'adjunto')}"><video preload="metadata" muted playsinline src="${esc(adjuntoSrc(m.adjunto_url))}"></video><span class="msg-video-play" aria-hidden="true">${ICONS.play}</span></button></span><span class="msg-adjunto-nombre">${esc(m.adjunto_nombre || 'Video')}</span>`;
    }
    const esImagen = m.adjunto_url.startsWith('/uploads/imagenes/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(m.adjunto_url);
    if (esImagen) {
      return `<span><button type="button" class="msg-adjunto-abrir" data-abrir-media="${m.id}" title="Ver imagen" aria-label="Ver imagen ${esc(m.adjunto_nombre || 'Adjunto')}"><img class="msg-adjunto-img" src="${esc(adjuntoSrc(m.adjunto_url))}" alt="${esc(m.adjunto_nombre || 'Adjunto')}" loading="lazy" decoding="async"></button></span><span class="msg-adjunto-nombre">${esc(m.adjunto_nombre || 'Adjunto')}</span>`;
    }
    const icoAdj = iconoAdjunto(m);
    return `<span><span class="adj-ico ${icoAdj.clase}" aria-hidden="true">${icoAdj.html}</span><a class="msg-adjunto-archivo" href="${esc(adjuntoSrc(m.adjunto_url))}" target="_blank" rel="noopener">${esc(m.adjunto_nombre || 'Adjunto')}</a></span>`;
  };

  let galeriaInfoActual = [];
  let visorMedia = { lista: [], indice: 0 };
  const cerrarVisor = () => {
    const visor = root.querySelector('#msg-visor') || document.querySelector('#msg-visor');
    if (!visor) return;
    visor.querySelector('video')?.pause();
    visor.remove();
  };
  const pintarVisor = () => {
    const visor = document.querySelector('#msg-visor');
    if (!visor) return;
    const item = visorMedia.lista[visorMedia.indice];
    if (!item) { cerrarVisor(); return; }
    const esVideoItem = /\.(mp4|webm|mov)$/i.test(item.url || '');
    visor.innerHTML = `
      <button type="button" class="msg-visor-cerrar" data-visor-cerrar title="Cerrar" aria-label="Cerrar visor">${ICONS.close}</button>
      ${visorMedia.lista.length > 1 ? `<button type="button" class="msg-visor-flecha izq" data-visor-ant title="Anterior" aria-label="Media anterior">‹</button><button type="button" class="msg-visor-flecha der" data-visor-sig title="Siguiente" aria-label="Media siguiente">›</button>` : ''}
      <figure class="msg-visor-fig">
        ${esVideoItem
          ? `<video controls autoplay playsinline src="${esc(adjuntoSrc(item.url))}"></video>`
          : `<img src="${esc(adjuntoSrc(item.url))}" alt="${esc(item.nombre || 'Imagen')}">`}
        <figcaption><strong>${esc(item.nombre || 'Adjunto')}</strong><small>${esc(item.autor || '')} · ${esc(fmtDateTimeAr(item.creado_en || ''))} · ${visorMedia.indice + 1}/${visorMedia.lista.length}</small></figcaption>
      </figure>
      <span class="msg-visor-acciones">
        <a class="btn btn-sm" href="${esc(adjuntoSrc(item.url))}" download="${esc(item.nombre || '')}" target="_blank" rel="noopener">Descargar</a>
        ${esVideoItem ? '' : `<button type="button" class="btn btn-sm btn-primary" data-visor-guardar-sticker>Guardar como sticker</button>`}
      </span>`;
    visor.querySelector('[data-visor-cerrar]')?.addEventListener('click', cerrarVisor);
    visor.querySelector('[data-visor-ant]')?.addEventListener('click', () => { visorMedia.indice = (visorMedia.indice - 1 + visorMedia.lista.length) % visorMedia.lista.length; pintarVisor(); });
    visor.querySelector('[data-visor-sig]')?.addEventListener('click', () => { visorMedia.indice = (visorMedia.indice + 1) % visorMedia.lista.length; pintarVisor(); });
    visor.querySelector('[data-visor-guardar-sticker]')?.addEventListener('click', async () => {
      try {
        const blobOrig = await apiBlob(adjuntoSrc(item.url)).catch(() => null);
        const subido = blobOrig ? await subirImagenComprimida(blobOrig, item.nombre || 'Sticker.png').catch(() => null) : null;
        await api('/api/mensajes/stickers', { method: 'POST', body: { url: subido?.url || item.url, nombre: item.nombre || 'Sticker' } });
        toast('Sticker guardado');
        await cargarStickers();
      } catch (err) { toast(err.message, true); }
    });
  };
  const abrirVisor = (lista, indice) => {
    if (!lista?.length) return;
    visorMedia = { lista, indice: Math.max(0, Math.min(indice || 0, lista.length - 1)) };
    let visor = document.querySelector('#msg-visor');
    if (!visor) {
      visor = document.createElement('div');
      visor.id = 'msg-visor';
      visor.className = 'msg-visor';
      visor.addEventListener('click', (e) => { if (e.target === visor) cerrarVisor(); });
      document.body.appendChild(visor);
    }
    pintarVisor();
  };
  const mediaDelHilo = () => mensajesActuales
    .filter((m) => m.adjunto_url && !m.borrado)
    .filter((m) => /\.(png|jpe?g|webp|gif|svg|mp4|webm|mov)$/i.test(m.adjunto_url))
    .map((m) => ({ id: m.id, url: m.adjunto_url, nombre: m.adjunto_nombre || 'Adjunto', autor: m.remitente_nombre || '', creado_en: m.creado_en || '' }));
  const abrirVisorDesdeMensaje = (m) => {
    const lista = mediaDelHilo();
    const idx = lista.findIndex((x) => Number(x.id) === Number(m.id));
    if (idx >= 0) abrirVisor(lista, idx);
  };

  const pintarHilo = (mensajes, { conservarScroll = false } = {}) => {
    destruirEmbedsYt();
    const hilo = hiloEl();
    if (!hilo) return;
    hilo.classList.toggle('msg-seleccionando', modoSeleccion);
    hilo.classList.toggle('sin-horas', prefsLocal.mostrar_hora === false);
    aplicarFondoChat();
    if (!resultadosBusquedaHilo) mensajesActuales = mensajes;
    const fuente = resultadosBusquedaHilo || mensajes;
    const porId = new Map(fuente.map((m) => [Number(m.id), m]));
    const visibes = resultadosBusquedaHilo
      ? fuente
      : filtroBusqueda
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
            <button type="button" class="btn btn-sm" data-bot-cmd="resumen">resumen del día</button>
            <button type="button" class="btn btn-sm" data-bot-cmd="vencimientos">vencimientos</button>
            <button type="button" class="btn btn-sm" data-bot-cmd="stock bajo">stock bajo</button>
            <button type="button" class="btn btn-sm" data-bot-cmd="hora">hora</button>
            <button type="button" class="btn btn-sm" data-bot-cmd="ayuda">ayuda</button>
          </p>
          <p class="muted text-sm">Lo que no entiendo te lo digo. Esto es un bot de reglas, no una IA: responde sobre stock, caja, ventas, compras, vencimientos, casos, tareas y presencia de esta empresa.</p>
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
      hilo.innerHTML = resultadosBusquedaHilo
        ? '<div class="msg-vacio">Ningún mensaje coincide con ese criterio en esta conversación.</div>'
        : filtroBusqueda
          ? `<div class="msg-vacio">Ningún mensaje coincide con «${esc(filtroBusqueda)}». Escribí /buscar sin texto para limpiar.</div>`
          : '<div class="msg-vacio">Todavía no hay mensajes acá. Escribí el primero abajo.</div>';
      return;
    }
    const altoPrevio = hilo.scrollHeight;
    const arribaPrevio = hilo.scrollTop;
    const cercaPrevio = hilo.scrollHeight - hilo.scrollTop - hilo.clientHeight < 40;
    const etiquetaDia = (iso) => {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      const inicioDia = (f) => { const x = new Date(f); x.setHours(0, 0, 0, 0); return x.getTime(); };
      const diffDias = Math.round((inicioDia(new Date()) - inicioDia(d)) / 86400000);
      if (diffDias === 0) return 'Hoy';
      if (diffDias === 1) return 'Ayer';
      if (diffDias >= 2 && diffDias <= 6) return `El ${fmtDiaSemanaAr(d)}`;
      return fmtDateAr(iso);
    };
    const bloques = [];
    let ultimoGrupo = null;
    let diaPrevio = null;
    for (const m of visibes) {
      const fechaMsg = new Date(m.creado_en || '');
      const dia = Number.isNaN(fechaMsg.getTime())
        ? ''
        : `${fechaMsg.getFullYear()}-${String(fechaMsg.getMonth() + 1).padStart(2, '0')}-${String(fechaMsg.getDate()).padStart(2, '0')}`;
      if (dia && dia !== diaPrevio) {
        bloques.push({ separador: etiquetaDia(m.creado_en) });
        ultimoGrupo = null;
        diaPrevio = dia;
      }
      if (ultimoGrupo && ultimoGrupo.remitente_usuario_id === m.remitente_usuario_id) ultimoGrupo.lineas.push(m);
      else {
        ultimoGrupo = { remitente_usuario_id: m.remitente_usuario_id, remitente_nombre: m.remitente_nombre, lineas: [m] };
        bloques.push(ultimoGrupo);
      }
    }
    const miId = Number(yo.id || 0);
    const botonAnterior = hayMas && !filtroBusqueda
      ? '<div class="msg-cargar-ant"><button type="button" class="btn btn-sm" data-msg-anteriores>Cargar mensajes anteriores</button></div>'
      : '';
    const lineaHtml = (m) => {
      const original = m.responde_a_id ? porId.get(Number(m.responde_a_id)) : null;
      const cita = m.responde_a_id
        ? `<div class="msg-cita" data-ir-a="${m.responde_a_id}" title="Ir al mensaje citado" role="button" tabindex="0"><strong>${esc(original?.remitente_nombre || 'Mensaje')}</strong> ${enlazarUrls(esc((original?.cuerpo || 'Mensaje original').slice(0, 100)))}</div>`
        : '';
      const url = urlDeMensaje(m);
      const esSticker = m.asunto === 'Sticker' && /\.(png|jpe?g|webp|gif)$/i.test(m.adjunto_url || '');
      const esMio = Number(m.remitente_usuario_id) === Number(yo.id || 0);
      const vistoTxt = !m.borrado && esMio
        ? (m.canal_id
          ? (Number(m.vistos_cantidad || 0) > 0 ? ` · ${Number(m.vistos_cantidad)} visto${Number(m.vistos_cantidad) === 1 ? '' : 's'}` : '')
          : (m.visto ? ' · Visto' : ''))
        : '';
      const horaLinea = `<div class="msg-hora">${esc(fmtHoraAr(m.creado_en))}${m.editado_en ? ` · editado: ${esc(fmtHoraAr(m.editado_en))}` : ''}${esc(vistoTxt)}</div>`;
      if (m.borrado) return `<div class="msg-linea-wrap"><div class="msg-linea" data-msg-id="${m.id}"><div class="msg-rich"><span class="muted"><em>Mensaje eliminado</em></span></div></div>${horaLinea}</div>`;
      const meMenciona = (() => {
        const cuerpoMsg = String(m.cuerpo || '');
        if (/@todos\b/i.test(cuerpoMsg)) return true;
        return Boolean(yo.username) && new RegExp(`@${String(yo.username).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(cuerpoMsg);
      })();
      return `<div class="msg-linea-wrap"><div class="msg-linea${mensajesSeleccionados.has(Number(m.id)) ? ' is-selected' : ''}${esSticker ? ' msg-linea-sticker' : ''}${meMenciona ? ' msg-mencionado' : ''}" data-msg-id="${m.id}"><span class="msg-select-check" aria-hidden="true">✓</span>
        ${cita}
        ${url ? `<div class="msg-link-preview" data-link-url="${esc(url)}"></div>` : ''}
        <div class="msg-rich">${esSticker ? `<button type="button" class="msg-adjunto-abrir" data-abrir-media="${m.id}" title="Ver sticker" aria-label="Ver sticker"><img class="msg-sticker-img" src="${esc(adjuntoSrc(m.adjunto_url))}" alt="Sticker" loading="lazy" decoding="async"></button>` : `${m.asunto ? `<span class="msg-asunto">${resaltarBusqueda(esc(m.asunto))}</span><br>` : ''}${resaltarBusqueda(resaltarMenciones(enlazarUrls(m.cuerpo ? mdToHtml(m.cuerpo) : '')))}${adjuntoHtml(m)}`}</div>
        ${m.encuesta ? `<div class="msg-poll"><div class="msg-poll-titulo">Encuesta</div>${m.encuesta.opciones.map((op, idx) => `<button type="button" class="msg-poll-opcion${Number(m.encuesta.mi_voto) === idx ? ' mia' : ''}" data-votar-encuesta="${m.encuesta.id}:${idx}"><span>${esc(op.texto)}</span><small>${op.votos} · ${op.pct}%</small></button>`).join('')}<div class="msg-poll-total">${m.encuesta.total} voto${Number(m.encuesta.total) === 1 ? '' : 's'}</div></div>` : ''}
        ${(m.reacciones || []).length ? `<div class="msg-reacciones">${m.reacciones.map((r) => `<button type="button" class="msg-reaccion-chip ${r.mia ? 'mia' : ''}" data-reaccion="${m.id}:${esc(r.emoji)}" aria-label="Reacción ${esc(r.emoji)}">${esc(r.emoji)} ${r.total}</button>`).join('')}</div>` : ''}
        <div class="msg-picker-emojis" data-picker="${m.id}" hidden>
          ${EMOJIS_RAPIDOS.map((e) => `<button type="button" class="msg-emoji-btn" data-reaccion-emoji="${m.id}:${e}" aria-label="Reaccionar con ${e}">${e}</button>`).join('')}
        </div>
        <button type="button" class="msg-reaccion-btn" data-reaccionar-rapido="${m.id}" title="Reaccionar" aria-label="Reaccionar">${ICONS.emoji}<span class="msg-reaccion-plus" aria-hidden="true">+</span></button>
        <span class="msg-linea-menu-wrap msg-menu-esquina">
            ${renderActionBtn({ icon: 'more', title: 'Más acciones', attrs: { 'data-menu-msg': m.id } })}
            <span class="msg-menu" data-menu-panel="${m.id}" hidden>
              <button type="button" data-responder="${m.id}">Responder</button>
              <button type="button" data-reaccionar="${m.id}">Reaccionar</button>
              <button type="button" data-fijar="${m.id}">${fijadosActuales.some((f) => Number(f.id) === Number(m.id)) ? 'Desfijar' : 'Fijar'}</button>
              <button type="button" data-recordar="${m.id}">Recordar</button>
              <button type="button" data-reenviar="${m.id}">Reenviar</button>
              <button type="button" data-copiar="${m.id}">Copiar</button>
              <button type="button" data-seleccionar-msg="${m.id}">Seleccionar</button>
              ${Number(m.remitente_usuario_id) === miId && (Date.now() - new Date(m.creado_en || 0).getTime()) <= 3600000 ? `<button type="button" data-editar="${m.id}">Editar</button>` : ''}
              ${/\.(png|jpe?g|webp|gif)$/i.test(m.adjunto_url || '') ? `<button type="button" data-guardar-sticker="${m.id}">Guardar como sticker</button>` : ''}
              ${Number(m.remitente_usuario_id) === miId ? `<button type="button" class="peligro" data-eliminar="${m.id}">Eliminar</button>` : ''}
              ${m.editado_en ? `<button type="button" data-historial="${m.id}">Historial de ediciones</button>` : ''}
            </span>
            <span class="msg-recordatorio-popover" data-recordatorio-pop="${m.id}" hidden>
              <span class="msg-rec-pop-titulo">Recordarme este mensaje</span>
              <input type="text" class="input" data-rec-texto maxlength="200" aria-label="Texto del recordatorio">
              <span class="msg-rec-pop-chips">
                <button type="button" data-rec-min="60">En 1 hora</button>
                <button type="button" data-rec-min="1440">Mañana</button>
                <button type="button" data-rec-min="4320">En 3 días</button>
                <button type="button" data-rec-min="10080">En una semana</button>
              </span>
              <label class="msg-rec-pop-label">En minutos
                <input type="number" class="input" data-rec-minutos value="60" min="1" aria-label="En minutos">
              </label>
              <span class="msg-rec-pop-acciones">
                <button type="button" class="btn btn-sm" data-rec-cancelar>Cancelar</button>
                <button type="button" class="btn btn-sm btn-primary" data-rec-guardar>Recordar</button>
              </span>
            </span>
        </span>
      </div>${horaLinea}</div>`;
    };
    hilo.innerHTML = botonAnterior + bloques.map((g) => (g.separador ? `<div class="msg-dia-separador"><span>${esc(g.separador)}</span></div>` : `
      <div class="msg-grupo ${Number(g.remitente_usuario_id) === Number(yo.id) ? 'msg-grupo-propio' : ''}">
        ${avatarHtml({ id: g.remitente_usuario_id, nombre: g.remitente_nombre, username: Number(g.remitente_usuario_id) === Number(conversaciones.bot?.id || 0) ? 'vagnora.bot' : undefined })}
        <div class="msg-grupo-cuerpo">
          <div class="msg-grupo-head">
            <span class="msg-grupo-nombre">${esc(seleccion?.tipo === 'dm' && Number(seleccion.id) === Number(yo.id || 0) ? 'Notas para mí' : (g.remitente_nombre || 'Usuario'))}</span>
          </div>
          ${g.lineas.map(lineaHtml).join('')}
        </div>
      </div>`)).join('');
        hilo.querySelector('[data-msg-anteriores]')?.addEventListener('click', cargarAnteriores);
    montarReproductoresAudio(hilo);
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
    const v = vista || 'inicio';
    const layoutEl = root.querySelector('.msg-layout');
    if (layoutEl) layoutEl.classList.toggle('mobile-en-hilo', v !== 'inicio');
    try {
      const destino = v === 'inicio' ? '/mensajes' : v === 'hilo' ? window.location.pathname : `/mensajes/${v}`;
      window.history.replaceState({}, '', destino);
    } catch { /* ruta opcional */ }
    const hiloVisible = v === 'hilo' || v === 'inicio';
    root.querySelector('#msg-vista-hilo')?.toggleAttribute('hidden', !hiloVisible);
    root.querySelector('#msg-vista-bandeja')?.toggleAttribute('hidden', v !== 'bandeja');
    root.querySelector('#msg-vista-buscar')?.toggleAttribute('hidden', v !== 'buscar');
    root.querySelector('#msg-vista-preferencias')?.toggleAttribute('hidden', v !== 'preferencias');
    root.querySelector('#msg-vista-papelera')?.toggleAttribute('hidden', v !== 'papelera');
    root.querySelector('#msg-vista-programados')?.toggleAttribute('hidden', v !== 'programados');
    root.querySelector('#msg-ir-bandeja')?.classList.toggle('is-active', v === 'bandeja');
    root.querySelector('#msg-ir-papelera')?.classList.toggle('is-active', v === 'papelera');
    root.querySelector('#msg-ir-programados')?.classList.toggle('is-active', v === 'programados');
    if (v === 'hilo') root.querySelector('#msg-ir-bandeja')?.classList.remove('is-active');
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

  // Vuelta a la lista: deselecciona todo y deja /mensajes sin conversación
  // abierta (en mobile vuelve a mostrar la lista; en desktop, el vacío).
  const volverALista = () => {
    seleccion = null;
    mensajesActuales = [];
    hayMas = false;
    respuestaObjetivo = null;
    modoSeleccion = false;
    mensajesSeleccionados.clear();
    resultadosBusquedaHilo = null;
    filtroBusqueda = '';
    pintarRespuestaChip();
    actualizarBarraSeleccion();
    fijadosActuales = [];
    pintarFijados();
    const info = root.querySelector('#msg-info');
    if (info) info.hidden = true;
    root.querySelector('.msg-layout')?.classList.remove('has-info');
    const head = headEl();
    if (head) head.innerHTML = '<span class="msg-hilo-head-nombre">Conversaciones</span>';
    pintarSidebar();
    pintarVacio('Elegí una conversación de la lista para empezar.');
    mostrarVista('inicio');
  };

  const abrirContextoDeNotificacion = async (n) => {
    if (n.tipo === 'tarea' && n.entidad_id) { navigate(`/tareas/${Number(n.entidad_id)}`); return; }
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

  let bandejaItems = [];
  let filtroBandeja = 'todas';
  const pintarBandeja = () => {
    const host = root.querySelector('#msg-bandeja-lista');
    if (!host) return;
    const filtradas = bandejaItems.filter((n) => {
      if (filtroBandeja === 'menciones') return n.tipo === 'mencion' || n.tipo === 'todos';
      if (filtroBandeja === 'llamadas') return n.tipo === 'llamada';
      if (filtroBandeja === 'recordatorios') return n.tipo === 'recordatorio';
      if (filtroBandeja === 'directos') return n.tipo === 'dm';
      if (filtroBandeja === 'tareas') return n.tipo === 'tarea';
      return true;
    });
    host.innerHTML = filtradas.length ? filtradas.map((n) => {
      const msg = n.mensaje;
      const tituloCtx = n.tipo === 'tarea' ? (n.titulo || 'Tarea') : (n.canal_nombre ? `#${n.canal_nombre}` : (msg?.remitente_nombre || 'Mensaje'));
      const esMencion = n.tipo === 'mencion' || n.tipo === 'todos';
      return `
        <button type="button" class="msg-bandeja-item${esMencion ? ' es-mencion' : ''}" data-bandeja-notif="${n.id}" data-bandeja-canal="${n.canal_id || ''}" data-bandeja-msg="${msg?.id || ''}">
          ${avatarHtml({ id: msg?.remitente_usuario_id || n.usuario_id, nombre: msg?.remitente_nombre || tituloCtx, username: Number(msg?.remitente_usuario_id) === Number(conversaciones.bot?.id || 0) ? 'vagnora.bot' : undefined })}
          <span class="msg-item-texts">
            <span class="msg-item-name">${esc(tituloCtx)}${n.leida_en ? '' : ' <span class="msg-unread">Nuevo</span>'}</span>
            <span class="msg-item-preview">${esc(sinFormato((n.tipo === 'tarea' ? n.cuerpo : null) || msg?.cuerpo || msg?.asunto || 'Adjunto'))} · ${esc(haceCuanto(n.creado_en))}</span>
          </span>
        </button>`;
    }).join('') : `<p class="muted">${bandejaItems.length ? 'Ninguna notificación coincide con este filtro.' : 'Tu bandeja está al día. Nada sin leer.'}</p>`;
    host.querySelectorAll('[data-bandeja-notif]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const notif = bandejaItems.find((x) => Number(x.id) === Number(btn.dataset.bandejaNotif));
        await api(`/api/mensajes/bandeja/${btn.dataset.bandejaNotif}/leida`, { method: 'POST', body: {} }).catch(() => null);
        if (notif) await abrirContextoDeNotificacion(notif);
        await cargarBandeja();
      });
    });
  };
  const cargarBandeja = async () => {
    const datos = await api('/api/mensajes/bandeja').catch(() => null);
    if (!datos) return;
    bandejaItems = datos.notificaciones || [];
    actualizarContadorBandeja(datos.no_leidas || 0);
    pintarBandeja();
  };

  const actualizarContadorBandeja = (cantidad) => {
    const badge = root.querySelector('#msg-bandeja-count');
    if (!badge) return;
    badge.hidden = !cantidad;
    badge.textContent = cantidad > 99 ? '99+' : String(cantidad || 0);
  };

  const cargarBuscar = async () => {
    const qCrudo = root.querySelector('#msg-buscar-q')?.value.trim() || '';
    const host = root.querySelector('#msg-buscar-resultados');
    if (!host) return;
    const filtrosGlobales = parsearBusquedaHilo(qCrudo);
    if (!filtrosGlobales.q && !filtrosGlobales.desde && !filtrosGlobales.hasta && !filtrosGlobales.de && !filtrosGlobales.tipo_mensaje) {
      host.innerHTML = '<p class="muted">Escribí al menos 2 caracteres o un filtro como desde:, hasta:, de: o tipo: para buscar en todos tus mensajes.</p>';
      return;
    }
    if (filtrosGlobales.q.length === 1) { host.innerHTML = '<p class="muted">Escribí al menos 2 caracteres para buscar en todos tus mensajes.</p>'; return; }
    const params = new URLSearchParams({ q: filtrosGlobales.q });
    const desde = filtrosGlobales.desde || root.querySelector('#msg-buscar-desde')?.value;
    const hasta = filtrosGlobales.hasta || root.querySelector('#msg-buscar-hasta')?.value;
    const usuarioId = root.querySelector('#msg-buscar-usuario')?.value;
    if (desde) params.set('desde', desde);
    if (hasta) params.set('hasta', hasta);
    if (usuarioId) params.set('usuario_id', usuarioId);
    if (filtrosGlobales.de) params.set('de', filtrosGlobales.de);
    if (filtrosGlobales.tipo_mensaje) params.set('tipo_mensaje', filtrosGlobales.tipo_mensaje);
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

  // IA sobre el hilo (§39): resumen visible y borrador editable; nunca envía solo.
  const resumirActual = async () => {
    if (!seleccion) return;
    try {
      const res = await api('/api/mensajes/ia/resumir-hilo', { method: 'POST', body: { tipo: seleccion.tipo, id: seleccion.id } });
      createModal({
        title: 'Resumen del hilo',
        bodyHtml: `<p class="muted text-sm">IA · últimos ${esc(String(res?.mensajes_usados ?? ''))} mensajes. Revisalo antes de compartirlo.</p><p>${esc(res?.resumen || '').replace(/\n/g, '<br>')}</p>`,
        footerHtml: '<button type="button" class="btn btn-primary" data-ve-ok>Cerrar</button>',
        onMount: (el, cleanup) => { el.querySelector('[data-ve-ok]')?.addEventListener('click', cleanup); },
      });
    } catch (err) { toast(err.message, true); }
  };
  const sugerirActual = async () => {
    if (!seleccion) return;
    try {
      const res = await api('/api/mensajes/ia/sugerir-respuesta', { method: 'POST', body: { tipo: seleccion.tipo, id: seleccion.id } });
      const inp = inputEl();
      if (!inp || !res?.borrador) return;
      inp.value = inp.value.trim() ? `${inp.value.replace(/\s+$/, '')}\n${res.borrador}` : res.borrador;
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.focus();
      toast('Borrador de la IA listo para editar (no se envió)');
    } catch (err) { toast(err.message, true); }
  };

  const abrirCanal = async (canalId) => {
    guardarBorradorActual();
    seleccion = { tipo: 'canal', id: canalId };
    try { window.history.replaceState({}, '', `/mensajes/canal/${canalId}`); } catch { /* ruta opcional */ }
    filtroBusqueda = '';
    respuestaObjetivo = null;
    modoSeleccion = false;
    mensajesSeleccionados.clear();
    resultadosBusquedaHilo = null;
    pintarRespuestaChip();
    actualizarBarraSeleccion();
    pintarSidebar();
    const head = headEl();
    const hilo = await api(`/api/mensajes/canales/${canalId}/mensajes`).catch((err) => { toast(err.message, true); return null; });
    if (!hilo) return;
    mensajesActuales = hilo.mensajes;
    hayMas = Boolean(hilo.hay_mas);
    if (head) {
      const enLlamadaCanal = conversaciones.canales.find((x) => Number(x.id) === Number(canalId))?.llamada_participantes || 0;
      head.innerHTML = `
        <button type="button" class="btn btn-icon msg-mobile-back" id="msg-mobile-back" aria-label="Volver a canales" title="Volver">${ICONS.chevronLeft || '‹'}</button>
        <span class="msg-canal-icon" aria-hidden="true">#</span>
        <span><span class="msg-hilo-head-nombre">${esc(hilo.canal.nombre)}</span>${hilo.canal.descripcion ? `<div class="msg-hilo-head-desc">${esc(hilo.canal.descripcion)}</div>` : ''}<span class="msg-llamada-chip" id="msg-llamada-chip-canal" ${enLlamadaCanal > 0 ? '' : 'hidden'}>${ICONS.video}<span>${enLlamadaCanal} en llamada</span></span><span class="msg-escribiendo" id="msg-escribiendo"></span></span>
        <button type="button" class="btn btn-icon msg-head-more-btn" id="msg-head-more-btn" aria-label="Opciones del canal" aria-haspopup="true" aria-expanded="false" title="Opciones">⋮</button>
        <span class="msg-head-acciones" id="msg-head-acciones">
          ${prefsLocal.auto_leido === false ? renderActionBtn({ icon: 'confirm', title: 'Marcar como leído', attrs: { id: 'msg-marcar-leido' } }) : ''}
          ${renderActionBtn({ icon: 'search', title: 'Buscar en este canal', attrs: { id: 'msg-buscar-hilo-btn' } })}
          ${renderActionBtn({ icon: 'info', title: 'Información del canal', attrs: { id: 'msg-info-toggle' } })}
          ${renderActionBtn({ icon: 'phone', title: enLlamadaCanal > 0 ? `Sumarte a la llamada de voz (${enLlamadaCanal} en llamada)` : 'Llamada de voz del canal', attrs: { id: 'msg-llamada-grupo-voz' } })}
          ${renderActionBtn({ icon: 'video', title: enLlamadaCanal > 0 ? `Sumarte a la videollamada (${enLlamadaCanal} en llamada)` : 'Videollamada del canal', attrs: { id: 'msg-llamada-grupo-video' } })}
          <button type="button" class="btn btn-sm" id="msg-miembros">Miembros</button>
          <button type="button" class="btn btn-sm" id="msg-ia-resumir">Resumir</button>
          <button type="button" class="btn btn-sm" id="msg-ia-sugerir">Sugerir respuesta</button>
        </span>`;
      head.querySelector('#msg-mobile-back')?.addEventListener('click', () => volverALista());
      head.querySelector('#msg-head-more-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const acc = head.querySelector('#msg-head-acciones');
        const btn = head.querySelector('#msg-head-more-btn');
        const open = !acc?.classList.contains('is-open');
        acc?.classList.toggle('is-open', open);
        btn?.setAttribute('aria-expanded', String(open));
      });
      head.querySelector('#msg-head-acciones')?.addEventListener('click', () => {
        head.querySelector('#msg-head-acciones')?.classList.remove('is-open');
        head.querySelector('#msg-head-more-btn')?.setAttribute('aria-expanded', 'false');
      });
      head.querySelector('#msg-marcar-leido')?.addEventListener('click', async () => {
        await api('/api/mensajes/marcar-leido', { method: 'POST', body: { tipo: 'canal', id: canalId } }).catch((err) => toast(err.message, true));
        head.querySelector('#msg-marcar-leido')?.remove();
        toast('Marcado como leído');
        await refrescarSidebar();
      });
      head.querySelector('#msg-ia-resumir')?.addEventListener('click', () => { void resumirActual(); });
      head.querySelector('#msg-ia-sugerir')?.addEventListener('click', () => { void sugerirActual(); });
      head.querySelector('#msg-llamada-grupo-voz')?.addEventListener('click', () => { void iniciarLlamadaGrupo(hilo.canal.id, false); });
      head.querySelector('#msg-llamada-grupo-video')?.addEventListener('click', () => { void iniciarLlamadaGrupo(hilo.canal.id, true); });
      head.querySelector('#msg-miembros')?.addEventListener('click', () => abrirMiembros(hilo.canal.id));
    }
    mostrarVista('hilo');
    ubicarPanelLlamada();
    await cargarFijados();
    pintarHilo(mensajesActuales);
    if (!root.querySelector('#msg-info')?.hidden) await pintarInfo();
    restaurarBorrador();
    inputEl()?.focus();
    await refrescarSidebar();
  };

  const abrirDM = async (usuarioId) => {
    guardarBorradorActual();
    seleccion = { tipo: 'dm', id: usuarioId };
    try {
      const destinoDm = [conversaciones.yo, conversaciones.bot, ...(conversaciones.usuarios || []), ...(conversaciones.directos || []).map((d) => ({ id: d.usuario_id, username: d.username }))]
        .find((x) => x && Number(x.id) === Number(usuarioId));
      const slugDm = destinoDm?.username || String(usuarioId);
      window.history.replaceState({}, '', `/mensajes/${encodeURIComponent(slugDm)}`);
    } catch { /* ruta opcional */ }
    filtroBusqueda = '';
    respuestaObjetivo = null;
    modoSeleccion = false;
    mensajesSeleccionados.clear();
    resultadosBusquedaHilo = null;
    pintarRespuestaChip();
    actualizarBarraSeleccion();
    pintarSidebar();
    const head = headEl();
    const hilo = await api(`/api/mensajes/hilos/${usuarioId}`).catch((err) => { toast(err.message, true); return null; });
    if (!hilo) return;
    mensajesActuales = hilo.mensajes;
    hayMas = Boolean(hilo.hay_mas);
    if (head) {
      const esYo = Number(hilo.otro.id) === Number(yo.id || 0);
      const u = conversaciones.usuarios.find((x) => x.id === hilo.otro.id)
        || conversaciones.directos.find((x) => x.usuario_id === hilo.otro.id)
        || (conversaciones.bot?.id === hilo.otro.id ? conversaciones.bot : null)
        || (esYo ? conversaciones.yo : null);
      const esDmConLlamadas = !(hilo.otro.id === conversaciones.bot?.id || esYo);
      head.innerHTML = `
        <button type="button" class="btn btn-icon msg-mobile-back" id="msg-mobile-back" aria-label="Volver a canales" title="Volver">${ICONS.chevronLeft || '‹'}</button>
        ${conPresencia({ id: hilo.otro.id, nombre: hilo.otro.nombre, username: u?.username, estado_presencia: u?.estado_presencia, estado_texto: u?.estado_texto, ultima_conexion_en: u?.ultima_conexion_en, en_linea: u?.en_linea ?? hilo.otro.en_linea })}
        <span><span class="msg-hilo-head-nombre">${esc(esYo ? 'Notas para mí' : hilo.otro.nombre)}</span><div class="msg-escribiendo" id="msg-escribiendo"></div></span>
        ${esDmConLlamadas ? '<button type="button" class="btn btn-icon msg-head-more-btn" id="msg-head-more-btn" aria-label="Opciones de la conversación" aria-haspopup="true" aria-expanded="false" title="Opciones">⋮</button>' : ''}
        <span class="msg-head-acciones" id="msg-head-acciones">
          ${prefsLocal.auto_leido === false ? renderActionBtn({ icon: 'confirm', title: 'Marcar como leído', attrs: { id: 'msg-marcar-leido' } }) : ''}
          ${renderActionBtn({ icon: 'search', title: 'Buscar en esta conversación', attrs: { id: 'msg-buscar-hilo-btn' } })}
          ${renderActionBtn({ icon: 'info', title: 'Información de la conversación', attrs: { id: 'msg-info-toggle' } })}
          ${esDmConLlamadas ? `${renderActionBtn({ icon: 'phone', title: 'Llamada de voz', attrs: { id: 'msg-llamar-voz' } })}
          ${renderActionBtn({ icon: 'video', title: 'Videollamada', attrs: { id: 'msg-llamar-video' } })}
          <button type="button" class="btn btn-sm" id="msg-ia-resumir">Resumir</button>
          <button type="button" class="btn btn-sm" id="msg-ia-sugerir">Sugerir respuesta</button>` : ''}
        </span>`;
      head.querySelector('#msg-mobile-back')?.addEventListener('click', () => volverALista());
      head.querySelector('#msg-head-more-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const acc = head.querySelector('#msg-head-acciones');
        const btn = head.querySelector('#msg-head-more-btn');
        const open = !acc?.classList.contains('is-open');
        acc?.classList.toggle('is-open', open);
        btn?.setAttribute('aria-expanded', String(open));
      });
      head.querySelector('#msg-head-acciones')?.addEventListener('click', () => {
        head.querySelector('#msg-head-acciones')?.classList.remove('is-open');
        head.querySelector('#msg-head-more-btn')?.setAttribute('aria-expanded', 'false');
      });
      head.querySelector('#msg-marcar-leido')?.addEventListener('click', async () => {
        await api('/api/mensajes/marcar-leido', { method: 'POST', body: { tipo: 'dm', id: hilo.otro.id } }).catch((err) => toast(err.message, true));
        head.querySelector('#msg-marcar-leido')?.remove();
        toast('Marcado como leído');
        await refrescarSidebar();
      });
      head.querySelector('#msg-ia-resumir')?.addEventListener('click', () => { void resumirActual(); });
      head.querySelector('#msg-ia-sugerir')?.addEventListener('click', () => { void sugerirActual(); });
      head.querySelector('#msg-llamar-voz')?.addEventListener('click', () => iniciarLlamada(hilo.otro.id, false));
      head.querySelector('#msg-llamar-video')?.addEventListener('click', () => iniciarLlamada(hilo.otro.id, true));
    }
    mostrarVista('hilo');
    ubicarPanelLlamada();
    await cargarFijados();
    pintarHilo(mensajesActuales);
    if (!root.querySelector('#msg-info')?.hidden) await pintarInfo();
    restaurarBorrador();
    inputEl()?.focus();
    await refrescarSidebar();
  };

  const mostrarMiInfo = () => {
    const datos = conversaciones.yo || {};
    const nombre = yo.nombre || datos.nombre || 'Usuario';
    const username = yo.username || datos.username || '';
    const filaInfo = (clave, valor) => (valor ? `<div class="msg-info-fila"><span class="msg-info-clave">${esc(clave)}</span><span>${esc(valor)}</span></div>` : '');
    createModal({
      title: 'Mi información',
      size: 'sm',
      bodyHtml: `<div class="msg-info-mi">
        <div class="msg-info-titulo">${avatarHtml({ id: yo.id || datos.id, nombre, username }, { clase: 'avatar-lg' })}<span>${esc(nombre)}</span></div>
        ${filaInfo('Usuario', username ? `@${username}` : '')}
        ${filaInfo('Correo', yo.email || datos.email || 'Sin correo')}
        ${filaInfo('Empresa', yo.empresa_nombre || '')}
        ${filaInfo('CUIT', yo.empresa_cuit || '')}
        ${filaInfo('Grupo', yo.grupo_nombre || '')}
        ${filaInfo('Rol', yo.es_admin ? 'Administrador' : 'Usuario')}
        ${filaInfo('Estado', `${estadoVisual(datos).etiqueta}${datos.estado_texto ? ` · ${datos.estado_texto}` : ''}`)}
        ${filaInfo('Última conexión', haceCuanto(datos.ultima_conexion_en))}
      </div>`,
      footerHtml: `<button type="button" class="btn" data-mi-cerrar>Cerrar</button><button type="button" class="btn btn-primary" data-mi-prefs>Preferencias</button>`,
      onMount: (el, cleanup) => {
        el.querySelector('[data-mi-cerrar]')?.addEventListener('click', cleanup);
        el.querySelector('[data-mi-prefs]')?.addEventListener('click', () => { cleanup(); mostrarVista('preferencias'); });
      },
    });
  };

  const pintarInfo = async () => {
    const panel = root.querySelector('#msg-info');
    const layout = root.querySelector('.msg-layout');
    if (!panel || !seleccion) return;
    if (!panel.dataset.closeBound) {
      panel.dataset.closeBound = '1';
      panel.addEventListener('click', (e) => {
        if (e.target.closest('[data-msg-info-close]')) {
          panel.hidden = true;
          root.querySelector('.msg-layout')?.classList.remove('has-info');
        }
      });
    }
    if (seleccion.tipo === 'canal') {
      const datos = await api(`/api/mensajes/canales/${seleccion.id}/miembros`).catch(() => null);
      if (!datos) return;
      const creador = datos.miembros.find((m) => m.es_creador);
      panel.innerHTML = `
        <div class="msg-info-titulo"><span class="msg-canal-icon" aria-hidden="true">#</span><span>${esc(datos.canal.nombre)}</span><button type="button" class="btn btn-icon msg-info-close" data-msg-info-close aria-label="Cerrar información" title="Cerrar">×</button></div>
        ${datos.canal.descripcion ? `<div class="msg-info-fila"><span class="msg-info-clave">Descripción</span><span>${esc(datos.canal.descripcion)}</span></div>` : ''}
        <div class="msg-info-fila"><span class="msg-info-clave">Enlace directo</span><span>/mensajes/canal/${esc(seleccion.id)} <button type="button" class="btn btn-sm" data-copiar-enlace="/mensajes/canal/${esc(seleccion.id)}">Copiar</button></span></div>
        <div class="msg-info-fila"><span class="msg-info-clave">Creado por</span><span>${esc(creador?.nombre || 'Sistema')}</span></div>
        <div class="msg-info-fila"><span class="msg-info-clave">Adjuntos</span><span data-info-adjuntos><span class="muted text-sm">Cargando…</span></span></div>
        <div class="msg-info-fila"><span class="msg-info-clave">Reuniones y llamadas</span><span data-info-llamadas><span class="muted text-sm">Cargando…</span></span></div>
        <div class="msg-info-fila"><span class="msg-info-clave">Integrantes (${datos.miembros.length})</span>
          ${datos.miembros.map((m) => `<span class="msg-miembro-row">${conPresencia(m)}<span><strong>${esc(m.nombre)}</strong><div class="muted text-sm">${esc(subtituloEstado(m))}</div></span></span>`).join('')}
        </div>
        <div class="msg-info-fila"><span class="msg-info-clave">Canal</span>
          <span class="msg-info-acciones">
            ${Number(datos.canal.creado_por) === Number(yo.id || 0) ? '<button type="button" class="btn btn-sm" data-canal-editar>Editar</button><button type="button" class="btn btn-sm" data-canal-transferir>Transferir</button>' : ''}
            <button type="button" class="btn btn-sm btn-danger" data-canal-salir>Salir del canal</button>
          </span>
        </div>`;
      panel.querySelector('[data-canal-editar]')?.addEventListener('click', async () => {
        const vals = await showFormModal({
          title: 'Editar canal',
          submitLabel: 'Guardar',
          fields: [
            { name: 'nombre', label: 'Nombre *', value: datos.canal.nombre, required: true },
            { name: 'descripcion', label: 'Descripción', value: datos.canal.descripcion || '' },
          ],
        }).catch(() => null);
        if (!vals?.nombre?.trim()) return;
        try {
          await api(`/api/mensajes/canales/${seleccion.id}`, { method: 'PUT', body: { nombre: vals.nombre.trim(), descripcion: vals.descripcion || '' } });
          toast('Canal actualizado');
          await abrirCanal(seleccion.id);
          if (!panel.hidden) await pintarInfo();
        } catch (err) { toast(err.message, true); }
      });
      panel.querySelector('[data-canal-transferir]')?.addEventListener('click', async () => {
        const otros = datos.miembros.filter((m) => Number(m.usuario_id) !== Number(yo.id || 0));
        if (!otros.length) { toast('No hay otros integrantes para transferir el canal.', true); return; }
        const vals = await showFormModal({
          title: 'Transferir propiedad',
          submitLabel: 'Transferir',
          fields: [{ name: 'usuario_id', label: 'Nuevo responsable', type: 'select', required: true, options: otros.map((m) => ({ value: String(m.usuario_id), label: m.nombre })) }],
        }).catch(() => null);
        if (!vals?.usuario_id) return;
        try {
          await api(`/api/mensajes/canales/${seleccion.id}/transferir`, { method: 'POST', body: { usuario_id: Number(vals.usuario_id) } });
          toast('Propiedad transferida');
          await pintarInfo();
        } catch (err) { toast(err.message, true); }
      });
      panel.querySelector('[data-canal-salir]')?.addEventListener('click', async () => {
        if (!(await showConfirmModal('¿Salir de este canal? Vas a dejar de recibir sus mensajes.').catch(() => false))) return;
        try {
          await api(`/api/mensajes/canales/${seleccion.id}/salir`, { method: 'POST', body: {} });
          toast('Saliste del canal');
          panel.hidden = true;
          layout.classList.remove('has-info');
          await refrescarSidebar();
          volverALista();
        } catch (err) { toast(err.message, true); }
      });
    } else {
      const esInfoBot = Number(seleccion.id) === Number(conversaciones.bot?.id || 0);
      const esInfoYo = Number(seleccion.id) === Number(yo.id || 0);
      const u = conversaciones.usuarios.find((x) => x.id === seleccion.id)
        || conversaciones.directos.find((x) => x.usuario_id === seleccion.id)
        || (esInfoBot ? conversaciones.bot : null)
        || (esInfoYo ? conversaciones.yo : null);
      const nombre = esInfoBot ? 'Vagnora Bot' : esInfoYo ? 'Notas para mí' : (u?.nombre || root.querySelector('#msg-hilo-head .msg-hilo-head-nombre')?.textContent || 'Usuario');
      panel.innerHTML = `
        <div class="msg-info-titulo">${avatarHtml({ id: seleccion.id, nombre, username: u?.username || (esInfoBot ? 'vagnora.bot' : undefined) }, { clase: 'avatar-lg' })}<span>${esc(nombre)}</span><button type="button" class="btn btn-icon msg-info-close" data-msg-info-close aria-label="Cerrar información" title="Cerrar">×</button></div>
        ${u?.username ? `<div class="msg-info-fila"><span class="msg-info-clave">Usuario</span><span>@${esc(u.username)}</span></div>` : ''}
        ${u?.email ? `<div class="msg-info-fila"><span class="msg-info-clave">Email</span><span>${esc(u.email)}</span></div>` : ''}
        <div class="msg-info-fila"><span class="msg-info-clave">Estado</span><span>${esc(u?.estado_texto || estadoVisual(u).etiqueta)}${u?.estado_texto ? ` · ${esc(estadoVisual(u).etiqueta)}` : ''}</span></div>
        <div class="msg-info-fila"><span class="msg-info-clave">Última conexión</span><span>${esc(haceCuanto(u?.ultima_conexion_en))}</span></div>
        <div class="msg-info-fila"><span class="msg-info-clave">Enlace directo</span><span>/mensajes/${esc(u?.username || seleccion.id)} <button type="button" class="btn btn-sm" data-copiar-enlace="/mensajes/${esc(u?.username || seleccion.id)}">Copiar</button></span></div>
        <div class="msg-info-fila"><span class="msg-info-clave">Adjuntos</span><span data-info-adjuntos><span class="muted text-sm">Cargando…</span></span></div>
        <div class="msg-info-fila"><span class="msg-info-clave">Llamadas</span><span data-info-llamadas><span class="muted text-sm">Cargando…</span></span></div>
        ${(esInfoBot || esInfoYo) ? '' : `<div class="msg-info-fila"><span class="msg-info-clave">Llamar</span>
          <span class="msg-composer-btns">
            ${renderActionBtn({ icon: 'phone', title: 'Llamada de voz', attrs: { id: 'msg-info-voz' } })}
            ${renderActionBtn({ icon: 'video', title: 'Videollamada', attrs: { id: 'msg-info-video' } })}
          </span>
        </div>`}`;
      panel.querySelector('#msg-info-voz')?.addEventListener('click', () => iniciarLlamada(seleccion.id, false));
      panel.querySelector('#msg-info-video')?.addEventListener('click', () => iniciarLlamada(seleccion.id, true));
    }
    panel.querySelector('[data-copiar-enlace]')?.addEventListener('click', async (e) => {
      const rutaCopia = e.currentTarget.dataset.copiarEnlace;
      try {
        await navigator.clipboard.writeText(`${window.location.origin}${rutaCopia}`);
        toast('Enlace copiado');
      } catch { toast(rutaCopia, true); }
    });
    const contAdjuntos = panel.querySelector('[data-info-adjuntos]');
    if (contAdjuntos && seleccion) void cargarAdjuntosInfo(seleccion.tipo, seleccion.id, contAdjuntos);
    const contLlamadas = panel.querySelector('[data-info-llamadas]');
    if (contLlamadas && seleccion) void cargarLlamadasInfo(seleccion.tipo, seleccion.id, contLlamadas);
  };

  let contextoAudioAviso = null;
  const sonarAviso = () => {
    sonarNota(880, 0, 0.16, 0.3);
    sonarNota(1174, 0.09, 0.22, 0.24);
  };
  const sonarNota = (freq, offset = 0, dur = 0.16, vol = 0.08) => {
    try {
      contextoAudioAviso ||= new (window.AudioContext || window.webkitAudioContext)();
      void contextoAudioAviso.resume?.();
      const t0 = contextoAudioAviso.currentTime + offset;
      const osc = contextoAudioAviso.createOscillator();
      const gan = contextoAudioAviso.createGain();
      osc.frequency.value = freq;
      gan.gain.setValueAtTime(vol, t0);
      gan.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      osc.connect(gan).connect(contextoAudioAviso.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    } catch { /* el sonido es un extra */ }
  };
  const sonarSecuencia = (notas) => notas.forEach(([f, o, d, v]) => sonarNota(f, o, d, v));
  let timerTonoLlamada = null;
  const detenerTonoLlamada = () => {
    if (timerTonoLlamada) { clearInterval(timerTonoLlamada); timerTonoLlamada = null; }
  };
  const iniciarTonoLlamada = (suave = false) => {
    detenerTonoLlamada();
    const vol = suave ? 0.035 : 0.07;
    const tocar = () => {
      sonarNota(440, 0, 0.18, vol); sonarNota(480, 0, 0.18, vol);
      sonarNota(440, 0.24, 0.18, vol); sonarNota(480, 0.24, 0.18, vol);
    };
    tocar();
    timerTonoLlamada = setInterval(tocar, suave ? 2600 : 2100);
  };
  const sonarAceptar = () => sonarSecuencia([[659, 0, 0.12], [988, 0.1, 0.2]]);
  const sonarRechazar = () => sonarSecuencia([[523, 0, 0.14], [349, 0.13, 0.24]]);
  const sonarCortar = () => sonarSecuencia([[440, 0, 0.1], [262, 0.09, 0.18]]);
  const sonarMensajeEnviado = () => {
    if (!prefsLocal.notif_escritorio) return;
    sonarNota(1175, 0, 0.07, 0.09);
    sonarNota(880, 0.05, 0.09, 0.08);
  };

  const avisarNuevoMensaje = (datos) => {
    if (!prefsLocal.notif_escritorio) return;
    if (Number(datos.remitente_usuario_id || 0) === Number(yo.id || 0)) return;
    const esMiContexto = seleccion && (
      (seleccion.tipo === 'canal' && Number(datos.canal_id || 0) === Number(seleccion.id))
      || (seleccion.tipo === 'dm' && !datos.canal_id && Number(datos.remitente_usuario_id) === Number(seleccion.id))
    );
    if (esMiContexto && document.visibilityState === 'visible') return;
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification('Nuevo mensaje en Conversaciones', { body: 'Tenés un mensaje nuevo. Abrí Conversaciones para verlo.' }); } catch { /* sin permiso */ }
    }
    sonarAviso();
  };

  const cargarAdjuntosInfo = async (tipo, id, cont) => {
    const datos = await api(`/api/mensajes/adjuntos-hilo?tipo=${encodeURIComponent(tipo)}&id=${encodeURIComponent(id)}`).catch(() => null);
    if (!cont?.isConnected) return;
    if (!datos?.adjuntos?.length) { cont.innerHTML = '<span class="muted text-sm">Sin adjuntos todavía.</span>'; return; }
    const esImagenAdj = (a) => /\.(png|jpe?g|webp|gif|svg)$/i.test(a.adjunto_url || '');
    const esAudioAdj = (a) => /\.(webm|ogg|mp3|wav|m4a)$/i.test(a.adjunto_url || '');
    galeriaInfoActual = datos.adjuntos.filter((a) => esImagenAdj(a) || /\.(mp4|webm|mov)$/i.test(a.adjunto_url || '')).map((a) => ({ url: a.adjunto_url, nombre: a.adjunto_nombre || 'Adjunto', autor: a.remitente_nombre || '', creado_en: a.creado_en || '' }));
    const imagenes = datos.adjuntos.filter(esImagenAdj);
    const resto = datos.adjuntos.filter((a) => !esImagenAdj(a));
    cont.innerHTML = `
      ${imagenes.length ? `<span class="msg-galeria">${imagenes.map((a, gi) => `<button type="button" class="msg-adjunto-abrir" data-galeria-idx="${gi}" title="${esc(a.adjunto_nombre)}" aria-label="Ver ${esc(a.adjunto_nombre)}"><img loading="lazy" src="${esc(adjuntoSrc(a.adjunto_url))}" alt="${esc(a.adjunto_nombre)}"></button>`).join('')}</span>` : ''}
      ${resto.map((a) => esAudioAdj(a)
        ? reproductorAudioHtml(adjuntoSrc(a.adjunto_url), a.adjunto_nombre)
        : `<span class="msg-adjunto-doc">${ICONS.attach}<span class="msg-adjunto-doc-txto"><a href="${esc(adjuntoSrc(a.adjunto_url))}" target="_blank" rel="noopener">${esc(a.adjunto_nombre)}</a><small>${esc(fmtDateTimeAr(a.creado_en))} · ${esc(a.remitente_nombre || '')}</small></span></span>`).join('')}`;
    montarReproductoresAudio(cont);
    cont.querySelectorAll('[data-galeria-idx]').forEach((btn) => {
      btn.addEventListener('click', () => abrirVisor(galeriaInfoActual, Number(btn.dataset.galeriaIdx)));
    });
  };

  const cargarPapelera = async () => {
    const lista = root.querySelector('#msg-papelera-lista');
    if (!lista) return;
    const datos = await api('/api/mensajes/papelera').catch(() => null);
    const contador = root.querySelector('#msg-papelera-count');
    if (contador) { contador.hidden = !datos?.total; contador.textContent = datos?.total || 0; }
    if (!datos?.papelera?.length) { lista.innerHTML = '<p class="muted">No tenés mensajes eliminados.</p>'; return; }
    lista.innerHTML = datos.papelera.map((p) => `
      <div class="msg-bandeja-item msg-papelera-item">
        <span class="msg-item-texts">
          <span class="msg-item-name">${esc(p.contexto?.nombre || 'Conversación')}</span>
          <span class="msg-item-preview">${esc((p.cuerpo || p.adjunto_nombre || 'Adjunto').slice(0, 140))} · eliminado el ${esc(fmtDateTimeAr(p.borrado_en))}</span>
        </span>
        <button type="button" class="btn btn-sm" data-papelera-ir='${esc(JSON.stringify(p.contexto || {}))}'>Ir</button>
        <button type="button" class="btn btn-sm btn-primary" data-restaurar="${p.id}">Restaurar</button>
      </div>`).join('');
    lista.querySelectorAll('[data-restaurar]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api(`/api/mensajes/${btn.dataset.restaurar}/restaurar`, { method: 'POST', body: {} }).catch((err) => toast(err.message, true));
        toast('Mensaje restaurado');
        await cargarPapelera();
        await cargarHiloActual().catch(() => null);
      });
    });
    lista.querySelectorAll('[data-papelera-ir]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        let ctx = null;
        try { ctx = JSON.parse(btn.dataset.papeleraIr); } catch { ctx = null; }
        if (ctx?.tipo === 'canal') await abrirCanal(ctx.id);
        else if (ctx?.tipo === 'dm') await abrirDM(ctx.id);
        else if (ctx?.tipo === 'entidad') {
          const rutasPap = { venta: '/ventas/', compra: '/compras/', caso: '/casos/', proyecto: '/proyectos/', contacto: '/contactos/' };
          const base = rutasPap[ctx.entidad_tipo];
          if (base) navigate(`${base}${ctx.entidad_id}`);
        }
      });
    });
  };

  const clavePlantillas = () => `vagnora_plantillas_${yo.id || 'anon'}`;
  const leerPlantillas = () => {
    try {
      const listas = JSON.parse(localStorage.getItem(clavePlantillas()) || '[]');
      return Array.isArray(listas) ? listas.filter((p) => p && p.texto) : [];
    } catch { return []; }
  };
  const pintarPlantillas = () => {
    const lista = root.querySelector('#msg-plantillas-lista');
    if (!lista) return;
    const plantillas = leerPlantillas();
    lista.innerHTML = plantillas.length
      ? plantillas.map((p, i) => `<span class="msg-plantilla-row"><button type="button" class="msg-plantilla-txto" data-plantilla-idx="${i}"><strong>${esc(p.titulo)}</strong><small>${esc(String(p.texto).slice(0, 80))}</small></button><button type="button" class="btn btn-sm" data-plantilla-borrar="${i}" title="Borrar plantilla" aria-label="Borrar plantilla">×</button></span>`).join('')
      : '<p class="muted text-sm">Todavía no hay respuestas rápidas.</p>';
    lista.querySelectorAll('[data-plantilla-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pl = leerPlantillas()[Number(btn.dataset.plantillaIdx)];
        const el = inputEl();
        if (!el || !pl) return;
        el.value = el.value.trim() ? `${el.value.replace(/\s+$/, '')}\n${pl.texto}` : pl.texto;
        el.focus();
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });
    lista.querySelectorAll('[data-plantilla-borrar]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const actuales = leerPlantillas();
        actuales.splice(Number(btn.dataset.plantillaBorrar), 1);
        try { localStorage.setItem(clavePlantillas(), JSON.stringify(actuales)); } catch { /* sin almacenamiento */ }
        pintarPlantillas();
      });
    });
  };

  const pintarListaProgramados = (contenedor, filas) => {
    if (!contenedor) return;
    const esTab = contenedor.id === 'msg-programados-lista-tab';
    contenedor.innerHTML = filas.length
      ? `${contenedor.id === 'msg-programados-lista' ? '<div class="msg-composer-pop-titulo">Programados</div>' : ''}${filas.map((p) => esTab
        ? `<div class="msg-bandeja-item msg-programado-item"><span class="msg-item-texts"><span class="msg-item-name">${esc(p.contexto?.nombre || '')}</span><span class="msg-item-preview">${esc((p.cuerpo || p.adjunto_nombre || 'Adjunto').slice(0, 140))} · programado para el ${esc(fmtDateTimeAr(p.programado_en))}</span></span><button type="button" class="btn btn-sm" data-programado-cancelar="${p.id}" title="Cancelar programación" aria-label="Cancelar programación">×</button></div>`
        : `<span class="msg-plantilla-row"><span class="msg-plantilla-txto"><strong>${esc(p.contexto?.nombre || '')}</strong><small>${esc(fmtDateTimeAr(p.programado_en))} · ${esc((p.cuerpo || p.adjunto_nombre || 'Adjunto').slice(0, 50))}</small></span><button type="button" class="btn btn-sm" data-programado-cancelar="${p.id}" title="Cancelar programación" aria-label="Cancelar programación">×</button></span>`).join('')}`
      : '<p class="muted">No tenés mensajes programados.</p>';
    contenedor.querySelectorAll('[data-programado-cancelar]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api(`/api/mensajes/programados/${btn.dataset.programadoCancelar}`, { method: 'DELETE' }).catch((err) => toast(err.message, true));
        toast('Programación cancelada');
        await cargarProgramados();
      });
    });
  };
  const cargarProgramados = async () => {
    const datos = await api('/api/mensajes/programados').catch(() => null);
    const filas = datos?.programados || [];
    const contador = root.querySelector('#msg-programados-count');
    if (contador) { contador.hidden = !filas.length; contador.textContent = filas.length; }
    pintarListaProgramados(root.querySelector('#msg-programados-lista'), filas);
    pintarListaProgramados(root.querySelector('#msg-programados-lista-tab'), filas);
  };
  const programarDesdeComposer = async () => {
    const inp = inputEl();
    const cuerpo = (inp?.value || '').trim();
    if (!cuerpo && !adjuntoPendiente) { toast('Escribí un texto o adjuntá un archivo para programar.', true); return; }
    if (!seleccion) { toast('Abrí una conversación para programar el mensaje.', true); return; }
    const cuandoTxt = root.querySelector('#msg-programar-cuando')?.value || '';
    const cuando = wallEnZonaADate(cuandoTxt);
    if (!cuando || cuando.getTime() <= Date.now()) { toast('Elegí una fecha y hora futuras.', true); return; }
    const payload = {
      cuerpo,
      adjunto_url: adjuntoPendiente?.url || '',
      adjunto_nombre: adjuntoPendiente?.nombre || '',
      programado_en: cuando.toISOString(),
    };
    if (seleccion.tipo === 'canal') payload.canal_id = seleccion.id;
    else payload.destinatario_usuario_id = seleccion.id;
    try {
      await api('/api/mensajes/programados', { method: 'POST', body: payload });
    } catch (err) { toast(err.message, true); return; }
    if (inp) inp.value = '';
    limpiarAdjunto();
    respuestaObjetivo = null;
    pintarRespuestaChip();
    const pop = root.querySelector('#msg-programar-pop');
    if (pop) pop.hidden = true;
    toast(`Mensaje programado para el ${fmtDateTimeAr(cuando.toISOString())}`);
    await cargarProgramados();
  };

  const normalizarFechaBusqueda = (valor) => {
    const texto = String(valor || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return texto;
    const match = texto.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (match) return `${match[3]}-${String(match[2]).padStart(2, '0')}-${String(match[1]).padStart(2, '0')}`;
    return texto;
  };
  const parsearBusquedaHilo = (textoCrudo) => {
    const filtros = { q: '', desde: '', hasta: '', de: '', tipo_mensaje: '' };
    const restos = [];
    for (const tok of String(textoCrudo || '').split(/\s+/)) {
      if (!tok) continue;
      const match = tok.match(/^(desde|hasta|de|tipo):(.+)$/i);
      if (!match) { restos.push(tok); continue; }
      const clave = match[1].toLowerCase();
      const valor = match[2].trim();
      if (clave === 'desde') filtros.desde = normalizarFechaBusqueda(valor);
      else if (clave === 'hasta') filtros.hasta = normalizarFechaBusqueda(valor);
      else if (clave === 'de') filtros.de = valor;
      else if (clave === 'tipo') filtros.tipo_mensaje = valor;
    }
    filtros.q = restos.join(' ');
    return filtros;
  };
  const ejecutarBusquedaHilo = async () => {
    const inp = root.querySelector('#msg-buscar-hilo-input');
    const contador = root.querySelector('#msg-buscar-hilo-count');
    if (!inp || !seleccion) return;
    const textoCrudo = inp.value.trim();
    const filtros = parsearBusquedaHilo(textoCrudo);
    if (!textoCrudo || (!filtros.q && !filtros.desde && !filtros.hasta && !filtros.de && !filtros.tipo_mensaje)) {
      resultadosBusquedaHilo = null;
      if (contador) contador.textContent = '';
      pintarHilo(mensajesActuales);
      return;
    }
    const params = new URLSearchParams({ tipo: seleccion.tipo, id: String(seleccion.id) });
    for (const [clave, valor] of Object.entries(filtros)) if (valor) params.set(clave, valor);
    const datos = await api(`/api/mensajes/buscar-hilo?${params.toString()}`).catch((err) => { toast(err.message, true); return null; });
    if (!datos || !root.querySelector('#msg-buscar-hilo-input')) return;
    resultadosBusquedaHilo = datos.resultados;
    pintarHilo(mensajesActuales);
    const hilo = hiloEl();
    if (hilo) hilo.scrollTop = 0;
    if (contador) contador.textContent = datos.total === 1 ? '1 coincidencia' : `${datos.total} coincidencias`;
  };
  const limpiarBusquedaHilo = () => {
    const inp = root.querySelector('#msg-buscar-hilo-input');
    if (inp) inp.value = '';
    resultadosBusquedaHilo = null;
    const contador = root.querySelector('#msg-buscar-hilo-count');
    if (contador) contador.textContent = '';
    pintarHilo(mensajesActuales);
  };

  const FONDOS_CHAT = ['ninguno', 'trama', 'rayas', 'cuadros', 'lunares', 'olas', 'rombos', 'color', 'imagen'];
  const fondoChatActual = () => {
    try {
      const guardado = localStorage.getItem(`vagnora_fondo_chat_${yo.id || 'anon'}`);
      return FONDOS_CHAT.includes(guardado) ? guardado : 'trama';
    } catch { return 'trama'; }
  };
  const aplicarFondoChat = (nombre) => {
    const fondo = nombre && FONDOS_CHAT.includes(nombre) ? nombre : fondoChatActual();
    const hilo = hiloEl();
    if (hilo) {
      const hayColorGuardado = (() => { try { return !!localStorage.getItem(`vagnora_fondo_color_${yo.id || 'anon'}`); } catch { return false; } })();
      hilo.dataset.fondo = fondo;
      hilo.dataset.fondoColor = hayColorGuardado ? '1' : '0';
      let colorGuardado = '';
      let imagenGuardada = '';
      try {
        colorGuardado = localStorage.getItem(`vagnora_fondo_color_${yo.id || 'anon'}`) || '';
        imagenGuardada = localStorage.getItem(`vagnora_fondo_imagen_${yo.id || 'anon'}`) || '';
      } catch { /* sin almacenamiento */ }
      let colorEfectivo = colorGuardado || 'claro-01';
      if (!colorEfectivo.startsWith('#')) {
        const matchPaleta = colorEfectivo.match(/^(claro|oscuro)-(\d+)$/);
        if (matchPaleta) {
          const familiaTema = document.documentElement?.dataset?.theme === 'dark' ? 'oscuro' : 'claro';
          colorEfectivo = `${familiaTema}-${matchPaleta[2]}`;
        }
      }
      if (colorEfectivo.startsWith('#')) {
        hilo.style.setProperty('--fondo-color', colorEfectivo);
      } else {
        const muestra = root.querySelector(`[data-fondo-color-id="${colorEfectivo}"]`);
        if (muestra) hilo.style.setProperty('--fondo-color', getComputedStyle(muestra).backgroundColor);
      }
      if (imagenGuardada) hilo.style.setProperty('--fondo-imagen', `url("${imagenGuardada}")`);
      let opacidadGuardada = 50;
      try {
        const crudaRaw = localStorage.getItem(`vagnora_fondo_opacidad_${yo.id || 'anon'}`);
        const cruda = crudaRaw === null ? NaN : Number(crudaRaw);
        if (Number.isFinite(cruda)) opacidadGuardada = Math.min(90, Math.max(0, cruda));
      } catch { /* sin almacenamiento */ }
      hilo.style.setProperty('--fondo-opacidad', String(opacidadGuardada / 100));
      root.querySelectorAll('[data-fondo-color-id]').forEach((b) => b.classList.toggle('activa', b.dataset.fondoColorId === colorEfectivo));
    }
    root.querySelectorAll('[data-fondo]').forEach((b) => b.classList.toggle('activa', b.dataset.fondo === fondo));
  };

  const comprimirImagen = async (blob) => {
    try {
      if (!('createImageBitmap' in window)) return blob;
      const bmp = await createImageBitmap(blob);
      const escala = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
      if (escala >= 1 && blob.type === 'image/png' && blob.size <= 200 * 1024) { bmp.close?.(); return blob; }
      const ancho = Math.max(1, Math.round(bmp.width * escala));
      const alto = Math.max(1, Math.round(bmp.height * escala));
      const canvas = document.createElement('canvas');
      canvas.width = ancho;
      canvas.height = alto;
      canvas.getContext('2d').drawImage(bmp, 0, 0, ancho, alto);
      bmp.close?.();
      const salida = await new Promise((res) => canvas.toBlob(res, 'image/png'));
      return salida?.size ? salida : blob;
    } catch { return blob; }
  };
  const subirImagenComprimida = async (blob, nombre) => {
    const comprimida = await comprimirImagen(blob);
    const file = comprimida instanceof File ? comprimida : new File([comprimida], String(nombre || 'sticker').replace(/\.[^.]+$/, '.png'), { type: 'image/png' });
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    return api('/api/uploads/imagen', { method: 'POST', body: { dataUrl } });
  };

  let misStickers = [];
  const enviarSticker = async (sticker) => {
    if (!seleccion) { toast('Abrí una conversación para enviar el sticker.', true); return; }
    const payload = { cuerpo: '', adjunto_url: sticker.url, adjunto_nombre: sticker.nombre || 'Sticker', asunto: 'Sticker' };
    try {
      if (seleccion.tipo === 'canal') await api(`/api/mensajes/canales/${seleccion.id}/mensajes`, { method: 'POST', body: payload });
      else await api('/api/mensajes', { method: 'POST', body: { ...payload, destinatario_usuario_id: seleccion.id } });
    } catch (err) { toast(err.message, true); return; }
    root.querySelector('#msg-emojis')?.classList.remove('is-open');
    await cargarHiloActual();
  };
  const pintarStickers = () => {
    const cont = root.querySelector('#msg-stickers-lista');
    if (!cont) return;
    cont.innerHTML = misStickers.length
      ? misStickers.map((s) => `<span class="msg-sticker-item"><button type="button" class="msg-sticker-usar" data-sticker-usar="${s.id}" title="${esc(s.nombre)}" aria-label="Enviar sticker ${esc(s.nombre)}"><img loading="lazy" src="${esc(adjuntoSrc(s.url))}" alt="${esc(s.nombre)}"></button><button type="button" class="msg-sticker-borrar" data-sticker-borrar="${s.id}" title="Borrar sticker" aria-label="Borrar sticker">×</button></span>`).join('')
      : '<p class="muted text-sm">Todavía no guardaste stickers.</p>';
    cont.querySelectorAll('[data-sticker-usar]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const st = misStickers.find((x) => Number(x.id) === Number(btn.dataset.stickerUsar));
        if (st) void enviarSticker(st);
      });
    });
    cont.querySelectorAll('[data-sticker-borrar]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api(`/api/mensajes/stickers/${btn.dataset.stickerBorrar}`, { method: 'DELETE' }).catch((err) => toast(err.message, true));
        await cargarStickers();
      });
    });
  };
  const cargarStickers = async () => {
    const datos = await api('/api/mensajes/stickers').catch(() => null);
    misStickers = datos?.stickers || [];
    pintarStickers();
  };

  let topicosCatalogo = [];
  let suscripcionesTopicos = [];
  const opcionesDestinoTopico = (sub) => {
    const valorActual = sub?.canal_id ? `canal:${sub.canal_id}` : sub?.destino_usuario_id ? `usuario:${sub.destino_usuario_id}` : 'dm:0';
    const opt = (valor, etiqueta) => `<option value="${valor}" ${valor === valorActual ? 'selected' : ''}>${esc(etiqueta)}</option>`;
    return opt('dm:0', 'Para mí (directo)')
      + (conversaciones.canales || []).map((c) => opt(`canal:${c.id}`, `#${c.nombre}`)).join('')
      + (conversaciones.usuarios || []).map((u) => opt(`usuario:${u.id}`, u.nombre)).join('');
  };
  const pintarTablaTopicos = () => {
    const lista = root.querySelector('#msg-topicos-lista');
    if (!lista) return;
    if (!suscripcionesTopicos.length) {
      lista.innerHTML = '<p class="muted text-sm">No estás suscripto a ningún tópico todavía.</p>';
      return;
    }
    const nombreCanal = (id) => (conversaciones.canales || []).find((c) => Number(c.id) === Number(id))?.nombre || `Canal #${id}`;
    lista.innerHTML = `
      <div class="msg-topicos-tabla">
        <div class="msg-topicos-fila head"><span>Tópico</span><span>Destino</span><span></span></div>
        ${suscripcionesTopicos.map((s) => {
          const info = topicosCatalogo.find((t) => t.id === s.topico);
          const nombreDestinoUsuario = s.destino_usuario_id
            ? (conversaciones.usuarios || []).find((u) => Number(u.id) === Number(s.destino_usuario_id))?.nombre || `Usuario #${s.destino_usuario_id}`
            : '';
          return `<div class="msg-topicos-fila">
            <span class="msg-topico-txto"><strong>${esc(info?.descripcion || s.topico)}</strong><small>${esc(s.topico)} · ${esc(info?.modulo || '')}</small></span>
            <span>${s.canal_id ? `#${esc(nombreCanal(s.canal_id))}` : nombreDestinoUsuario ? esc(nombreDestinoUsuario) : 'Para mí (directo)'}</span>
            <button type="button" class="btn btn-sm" data-topico-quitar="${s.id}" title="Quitar suscripción" aria-label="Quitar suscripción a ${esc(s.topico)}">Quitar</button>
          </div>`;
        }).join('')}
      </div>`;
    lista.querySelectorAll('[data-topico-quitar]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api(`/api/mensajes/topicos/${btn.dataset.topicoQuitar}`, { method: 'DELETE' }).catch((err) => toast(err.message, true));
        toast('Suscripción quitada');
        await cargarTopicos();
      });
    });
  };
  const abrirBuscarTopicos = () => {
    createModal({
      title: 'Buscar tópicos',
      size: 'md',
      bodyHtml: `
        <div class="msg-topicos-modal">
          <input type="search" class="input" id="msg-topicos-buscar" placeholder="Buscar por nombre, evento o módulo…" aria-label="Buscar tópico">
          <div class="msg-topicos-resultados" id="msg-topicos-resultados"></div>
        </div>`,
      onMount: (el) => {
        const cont = el.querySelector('#msg-topicos-resultados');
        const inputBuscar = el.querySelector('#msg-topicos-buscar');
        const pintarResultados = (filtro = '') => {
          const q = filtro.trim().toLowerCase();
          const visibles = topicosCatalogo.filter((t) => !q || `${t.descripcion} ${t.id} ${t.modulo}`.toLowerCase().includes(q));
          cont.innerHTML = visibles.length
            ? visibles.map((t) => {
              const subs = suscripcionesTopicos.filter((s) => s.topico === t.id);
              return `<div class="msg-topico-row">
                <span class="msg-topico-txto"><strong>${esc(t.descripcion)}</strong><small>${esc(t.id)} · ${esc(t.modulo)}</small></span>
                <select data-topico-destino="${esc(t.id)}" aria-label="Destino de ${esc(t.id)}">${opcionesDestinoTopico(subs[0])}</select>
                <button type="button" class="btn btn-sm btn-primary" data-topico-suscribir="${esc(t.id)}">Suscribir</button>
                ${subs.length ? `<small class="muted">Ya suscrito</small>` : ''}
              </div>`;
            }).join('')
            : '<p class="muted text-sm">Sin coincidencias para ese criterio.</p>';
          cont.querySelectorAll('[data-topico-suscribir]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const topico = btn.dataset.topicoSuscribir;
              const sel = [...cont.querySelectorAll('[data-topico-destino]')].find((x) => x.dataset.topicoDestino === topico);
              const [tipoDestino, idDestino] = String(sel?.value || 'dm:0').split(':');
              const canalId = tipoDestino === 'canal' ? Number(idDestino) : null;
              const destinoUsuarioId = tipoDestino === 'usuario' ? Number(idDestino) : null;
              const existente = suscripcionesTopicos.find((s) => s.topico === topico && (s.canal_id || null) === canalId && (s.destino_usuario_id || null) === destinoUsuarioId);
              if (existente) { toast('Ya estás suscripto a este tópico con ese destino.'); return; }
              try {
                await api('/api/mensajes/topicos', { method: 'POST', body: { topico, canal_id: canalId, destino_usuario_id: destinoUsuarioId } });
              } catch (err) { toast(err.message, true); return; }
              toast('Suscripción guardada');
              await cargarTopicos();
              pintarResultados(inputBuscar?.value || '');
            });
          });
        };
        pintarResultados();
        inputBuscar?.addEventListener('input', () => pintarResultados(inputBuscar.value));
        inputBuscar?.focus();
      },
    });
  };
  const cargarTopicos = async () => {
    const datos = await api('/api/mensajes/topicos').catch(() => null);
    if (!datos) return;
    topicosCatalogo = datos.topicos || [];
    suscripcionesTopicos = datos.suscripciones || [];
    pintarTablaTopicos();
  };

  const cargarLlamadasInfo = async (tipo, id, cont) => {
    const datos = await api(`/api/mensajes/llamadas/registro?tipo=${encodeURIComponent(tipo)}&id=${encodeURIComponent(id)}`).catch(() => null);
    if (!cont?.isConnected) return;
    const filas = datos?.llamadas || [];
    if (!filas.length) { cont.innerHTML = '<span class="muted text-sm">Sin llamadas registradas.</span>'; return; }
    const etiquetaEstado = (l) => {
      if (l.estado === 'completada') return 'Completada';
      if (l.estado === 'rechazada') return 'Rechazada';
      if (l.estado === 'sin_respuesta') return 'Sin respuesta';
      if (l.estado === 'iniciada') return 'Iniciada';
      return 'Fallida';
    };
    const fmtDur = (seg) => `${String(Math.floor(Number(seg || 0) / 60)).padStart(2, '0')}:${String(Number(seg || 0) % 60).padStart(2, '0')}`;
    cont.innerHTML = filas.map((l) => `<span class="msg-llamada-reg">${esc(fmtDateAr(l.inicio_en))} · ${l.tipo === 'sala' ? 'Reunión' : (l.video ? 'Videollamada' : 'Llamada de voz')}${Number(l.duracion_seg) > 0 ? ` · ${fmtDur(l.duracion_seg)}` : ''} · ${esc(etiquetaEstado(l))}${l.tipo === 'sala' ? ` · ${esc(l.iniciada_por_nombre || '')}` : ''}</span>`).join('');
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
              <span><strong>${esc(m.nombre)}</strong>${m.es_creador ? ' <span class="muted text-sm">(creador)</span>' : ''}<div class="muted text-sm">${esc(subtituloEstado(m))}</div></span>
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

  const senalar = (destinatarioId, tipo, video, data, canalId = null) => api('/api/mensajes/llamadas/senal', {
    method: 'POST',
    body: { destinatario_usuario_id: destinatarioId, tipo, video, data, canal_id: canalId },
  }).catch(() => null);

  const registrarLlamadaEnServidor = (payload) => {
    void api('/api/mensajes/llamadas/registro', { method: 'POST', body: payload }).catch(() => null);
  };

  const nombreDeUsuarioLlamada = (uid) => {
    if (Number(uid) === Number(yo.id || 0)) return 'Vos';
    if (llamada?.nombres?.has(Number(uid))) return llamada.nombres.get(Number(uid));
    const u = [...(conversaciones.usuarios || []), ...(conversaciones.directos || []).map((d) => ({ id: d.usuario_id, nombre: d.nombre }))]
      .find((x) => Number(x.id) === Number(uid));
    return u?.nombre || 'Usuario';
  };

  const obtenerStreamLocal = async (video) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      toast('Este navegador no soporta llamadas acá. Se necesita un contexto seguro (HTTPS o localhost) y un navegador moderno.', true);
      return null;
    }
    const intentar = async (constraints) => {
      try { return await navigator.mediaDevices.getUserMedia(constraints); } catch { return null; }
    };
    let stream = await intentar({ audio: true, video: Boolean(video) });
    if (!stream && video) stream = await intentar({ audio: true, video: false });
    if (!stream && video) stream = await intentar({ audio: false, video: true });
    if (!stream) {
      toast('No se pudo usar el micrófono ni la cámara. Entrás a la llamada en modo solo escucha: revisá los permisos desde el candado de la barra de direcciones.');
      return new MediaStream();
    }
    if (!stream.getAudioTracks().length) {
      toast('No se pudo usar el micrófono. Entrás a la llamada solo con cámara, sin audio.');
    }
    return stream;
  };

  const tileDeUsuario = (clave) => document.querySelector(`[data-tile-user="${clave}"]`);
  const ubicarPanelLlamada = () => {
    const panel = document.querySelector('#msg-llamada-panel');
    const vistaHilo = root.querySelector('#msg-vista-hilo');
    if (!panel || !vistaHilo) return;
    const enContexto = Boolean(llamada) && !vistaHilo.hidden && (
      (llamada.modo === 'grupo' && seleccion?.tipo === 'canal' && Number(seleccion.id) === Number(llamada.canalId))
      || (llamada.modo === 'dm' && seleccion?.tipo === 'dm' && Number(seleccion.id) === Number(llamada.remotoId))
    );
    if (enContexto) {
      let host = root.querySelector('#msg-llamada-stage-host');
      if (!host) {
        host = document.createElement('div');
        host.id = 'msg-llamada-stage-host';
        vistaHilo.insertBefore(host, root.querySelector('#msg-hilo') || vistaHilo.firstChild);
      }
      host.appendChild(panel);
      panel.classList.add('en-canal');
    } else {
      document.body.appendChild(panel);
      panel.classList.remove('en-canal');
    }
  };
  const agregarTile = (clave, nombre, stream, esLocal = false) => {
    const esPantalla = /\(pantalla\)/i.test(String(nombre || ''));
    const cont = document.querySelector('#msg-llamada-tiles');
    if (!cont) return null;
    const iniciales = String(nombre || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0] || '').join('').toUpperCase() || '?';
    let tile = tileDeUsuario(clave);
    if (!tile) {
      tile = document.createElement('div');
      tile.className = 'msg-llamada-tile';
      tile.dataset.tileUser = clave;
      tile.innerHTML = `<video autoplay playsinline ${esLocal ? 'muted' : ''}></video><div class="msg-tile-avatar" aria-hidden="true">${esc(iniciales)}</div><span class="msg-llamada-tile-nombre">${esc(nombre)}</span><span class="msg-tile-mic-badge" aria-label="Micrófono silenciado" hidden>Mic off</span>`;
      cont.appendChild(tile);
    }
    const v = tile.querySelector('video');
    if (stream && v && v.srcObject !== stream) {
      v.srcObject = stream;
      if (!esLocal) { v.muted = false; v.play?.().catch(() => null); }
    }
    const tieneVideo = Boolean(stream?.getVideoTracks?.().some((t) => t.enabled !== false && t.readyState !== 'ended'));
    tile.classList.toggle('is-audio-only', !esPantalla && !tieneVideo);
    tile.classList.toggle('tile-pantalla', esPantalla);
    if (esLocal) {
      tile.classList.toggle('is-muted', Boolean(llamada?.micOff));
      const badge = tile.querySelector('.msg-tile-mic-badge');
      if (badge) badge.hidden = !llamada?.micOff;
    }
    const nom = tile.querySelector('.msg-llamada-tile-nombre');
    if (nom) nom.textContent = nombre;
    const av = tile.querySelector('.msg-tile-avatar');
    if (av) av.textContent = iniciales;
    return tile;
  };
  const quitarTile = (clave) => tileDeUsuario(clave)?.remove();

  const iniciarTimerLlamada = () => {
    if (!llamada || llamada.timerInterval) return;
    llamada.inicioEn = llamada.inicioEn || Date.now();
    const timerEl = document.querySelector('#msg-llamada-timer');
    const pintar = () => {
      if (!timerEl || !llamada) return;
      const seg = Math.max(0, Math.floor((Date.now() - llamada.inicioEn) / 1000));
      timerEl.textContent = `${String(Math.floor(seg / 60)).padStart(2, '0')}:${String(seg % 60).padStart(2, '0')}`;
    };
    if (timerEl) timerEl.hidden = false;
    pintar();
    llamada.timerInterval = setInterval(pintar, 1000);
  };

  const alternarMicrofonoLlamada = () => {
    const track = llamada?.streamLocal?.getAudioTracks()[0];
    if (!track || !llamada) return;
    track.enabled = !track.enabled;
    llamada.micOff = !track.enabled;
    const tile = tileDeUsuario('local');
    if (tile) {
      tile.classList.toggle('is-muted', Boolean(llamada.micOff));
      const badge = tile.querySelector('.msg-tile-mic-badge');
      if (badge) badge.hidden = !llamada.micOff;
    }
    renderizarControlesLlamada();
  };
  const trackVideoLocal = () => llamada?.streamLocal?.getVideoTracks()[0] || null;
  const reemplazarTrackVideoEnPares = async (trackNuevo) => {
    if (!llamada) return;
    for (const [uidPar, pc] of [...llamada.pcs.entries()]) {
      if (!llamada) return;
      const sender = pc.getSenders().find((snd) => snd.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(trackNuevo).catch(() => null);
      } else if (trackNuevo) {
        pc.addTrack(trackNuevo, llamada.streamLocal);
        if (pc.signalingState === 'stable') {
          try {
            const oferta = await pc.createOffer();
            await pc.setLocalDescription(oferta);
            const esGrupoPar = llamada.modo === 'grupo';
            await senalar(uidPar, esGrupoPar ? 'grupo-oferta' : 'oferta', Boolean(llamada.video), (pc.localDescription?.toJSON ? pc.localDescription.toJSON() : pc.localDescription), esGrupoPar ? llamada.canalId : null);
          } catch { /* la renegociacion es secundaria */ }
        }
      }
    }
  };
  const alternarCamaraLlamada = async () => {
    if (!llamada) return;
    let track = trackVideoLocal();
    if (!track) {
      const extra = await obtenerStreamLocal(true);
      if (!extra || !llamada) { extra?.getTracks().forEach((t) => t.stop()); return; }
      track = extra.getVideoTracks()[0];
      if (!track) { extra.getTracks().forEach((t) => t.stop()); return; }
      llamada.streamLocal.addTrack(track);
      await reemplazarTrackVideoEnPares(track);
      if (!llamada) return;
      llamada.camOff = false;
      agregarTile('local', 'Vos', llamada.streamLocal, true);
      renderizarControlesLlamada();
      return;
    }
    track.enabled = !track.enabled;
    llamada.camOff = !track.enabled;
    agregarTile('local', 'Vos', llamada.streamLocal, true);
    renderizarControlesLlamada();
  };
  const detenerPantalla = async () => {
    if (!llamada?.pantallaStream) return;
    llamada.pantallaStream.getTracks().forEach((t) => t.stop());
    llamada.pantallaStream = null;
    await reemplazarTrackVideoEnPares(trackVideoLocal());
    if (!llamada) return;
    agregarTile('local', 'Vos', llamada.streamLocal, true);
    renderizarControlesLlamada();
  };
  const alternarPantallaLlamada = async () => {
    if (!llamada) return;
    if (llamada.pantallaStream) { await detenerPantalla(); return; }
    const disp = await navigator.mediaDevices.getDisplayMedia({ video: true }).catch(() => null);
    if (!disp) return;
    if (!llamada) { disp.getTracks().forEach((t) => t.stop()); return; }
    llamada.pantallaStream = disp;
    const track = disp.getVideoTracks()[0];
    if (track) track.onended = () => { void detenerPantalla(); };
    await reemplazarTrackVideoEnPares(track || null);
    agregarTile('local', 'Vos (pantalla)', disp, true);
    renderizarControlesLlamada();
  };

  const renderizarControlesLlamada = () => {
    const cont = document.querySelector('#msg-llamada-controles');
    if (!cont || !llamada) return;
    cont.innerHTML = `
      <button type="button" class="msg-llamada-btn ${llamada.micOff ? 'apagado' : ''}" data-llamada-mic title="Micrófono" aria-label="Silenciar o activar el micrófono" aria-pressed="${!llamada.micOff}">${ICONS.mic}</button>
      <button type="button" class="msg-llamada-btn ${llamada.camOff ? 'apagado' : ''}" data-llamada-cam title="Cámara" aria-label="Apagar o prender la cámara" aria-pressed="${!llamada.camOff}">${ICONS.video}</button>
      <button type="button" class="msg-llamada-btn ${llamada.pantallaStream ? 'apagado' : ''}" data-llamada-pantalla title="Compartir pantalla" aria-label="Compartir pantalla" aria-pressed="${Boolean(llamada.pantallaStream)}">${ICONS.screen}</button>
      <button type="button" class="btn btn-danger" data-llamada-colgar>Colgar</button>`;
    cont.querySelector('[data-llamada-mic]')?.addEventListener('click', alternarMicrofonoLlamada);
    cont.querySelector('[data-llamada-cam]')?.addEventListener('click', () => { void alternarCamaraLlamada(); });
    cont.querySelector('[data-llamada-pantalla]')?.addEventListener('click', () => { void alternarPantallaLlamada(); });
    cont.querySelector('[data-llamada-colgar]')?.addEventListener('click', () => { sonarCortar(); cerrarLlamada(true); });
  };

  const cerrarLlamada = (avisar = true) => {
    if (!llamada) return;
    const actual = llamada;
    llamada = null;
    detenerTonoLlamada();
    if (actual.timerInterval) clearInterval(actual.timerInterval);
    try { actual.pantallaStream?.getTracks().forEach((t) => t.stop()); } catch { /* ya detenido */ }
    if (actual.modo === 'grupo') {
      void api('/api/mensajes/llamadas/grupo/salir', { method: 'POST', body: { canal_id: actual.canalId } }).catch(() => null);
      if (actual.conectado) {
        registrarLlamadaEnServidor({
          tipo: 'sala', canal_id: actual.canalId, video: Boolean(actual.video), estado: 'completada',
          inicio_en: new Date(actual.inicioEn || actual.inicioPedidoEn).toISOString(), fin_en: new Date().toISOString(),
        });
      }
    } else if (actual.origen === 'saliente' && actual.remotoId) {
      registrarLlamadaEnServidor({
        tipo: 'directa',
        otro_usuario_id: actual.remotoId,
        video: Boolean(actual.video),
        estado: actual.conectado ? 'completada' : 'sin_respuesta',
        inicio_en: new Date(actual.inicioPedidoEn || Date.now()).toISOString(),
        fin_en: new Date().toISOString(),
      });
    }
    if (avisar && actual.modo === 'dm' && actual.remotoId) senalar(actual.remotoId, 'colgar', actual.video, null);
    for (const pc of actual.pcs?.values() || []) {
      try { pc.close(); } catch { /* ya cerrada */ }
    }
    actual.streamLocal?.getTracks().forEach((t) => t.stop());
    streamsRemotosLlamada.clear();
    colaIceLlamada.clear();
    document.querySelector('#msg-llamada-panel')?.remove();
  };
  window.addEventListener('pagehide', () => {
    if (llamada?.modo === 'grupo') {
      try {
        navigator.sendBeacon('/api/mensajes/llamadas/grupo/salir', new Blob([JSON.stringify({ canal_id: llamada.canalId })], { type: 'application/json' }));
      } catch { /* la sala expira igual */ }
    }
  });

  const montarPanelLlamada = ({ titulo, entrante = false }) => new Promise((resolve) => {
    let resolverDecision = () => {};
    const decision = new Promise((res) => { resolverDecision = res; });
    document.querySelector('#msg-llamada-panel')?.remove();
    const panel = document.createElement('div');
    panel.id = 'msg-llamada-panel';
    panel.className = 'msg-llamada-panel';
    panel.innerHTML = `
      <div class="msg-llamada-head">
        <span class="msg-llamada-titulo">${esc(titulo)}</span>
        <span class="msg-llamada-timer" id="msg-llamada-timer" hidden>00:00</span>
        <span class="msg-llamada-headacciones">
          <button type="button" class="btn btn-sm" data-llamada-minimizar title="Minimizar" aria-label="Minimizar llamada">Minimizar</button>
        </span>
      </div>
      <div class="msg-llamada-cuerpo">
        <div class="msg-llamada-tiles" id="msg-llamada-tiles"></div>
        ${entrante ? '<p class="muted text-sm msg-llamada-entrante-txto">Llamada entrante…</p>' : ''}
      </div>
      <div class="msg-llamada-controles" id="msg-llamada-controles">
        ${entrante ? '<button type="button" class="btn" data-llamada-rechazar>Rechazar</button><button type="button" class="btn btn-primary" data-llamada-aceptar>Aceptar</button>' : ''}
      </div>`;
    document.body.appendChild(panel);
    const cleanup = () => panel.remove();
    panel.querySelector('[data-llamada-minimizar]')?.addEventListener('click', () => {
      panel.classList.toggle('minimizada');
      const b = panel.querySelector('[data-llamada-minimizar]');
      if (b) b.textContent = panel.classList.contains('minimizada') ? 'Expandir' : 'Minimizar';
    });
    panel.querySelector('[data-llamada-aceptar]')?.addEventListener('click', () => { sonarAceptar(); resolverDecision(true); });
    panel.querySelector('[data-llamada-rechazar]')?.addEventListener('click', () => { sonarRechazar(); resolverDecision(false); });
    resolve({ el: panel, cleanup, decision });
  });

  const ICE_CACHE_TTL_MS = 15 * 60 * 1000;
  let iceServersCache = null;
  let iceServersExpiraEn = 0;
  const obtenerIceServers = () => {
    if (!iceServersCache || Date.now() >= iceServersExpiraEn) {
      iceServersExpiraEn = Date.now() + ICE_CACHE_TTL_MS;
      iceServersCache = api('/api/mensajes/llamadas/ice')
        .then((r) => (r?.iceServers?.length ? r.iceServers : [{ urls: 'stun:stun.l.google.com:19302' }]))
        .catch(() => {
          iceServersCache = null;
          iceServersExpiraEn = 0;
          return [{ urls: 'stun:stun.l.google.com:19302' }];
        });
    }
    return iceServersCache;
  };

  const crearPar = async (uidRemoto, { esOferta = false, video = false } = {}) => {
    const existente = llamada.pcs.get(Number(uidRemoto));
    if (existente) {
      if (esOferta && existente.signalingState === 'stable') {
        const ofertaReuso = await existente.createOffer();
        await existente.setLocalDescription(ofertaReuso);
        const esGrupoReuso = llamada.modo === 'grupo';
        await senalar(uidRemoto, esGrupoReuso ? 'grupo-oferta' : 'oferta', video, (existente.localDescription?.toJSON ? existente.localDescription.toJSON() : existente.localDescription), esGrupoReuso ? llamada.canalId : null);
      }
      return existente;
    }
    const pc = new RTCPeerConnection({ iceServers: await obtenerIceServers() });
    llamada.pcs.set(Number(uidRemoto), pc);
    pc.ontrack = (ev) => {
      let streamRemoto = streamsRemotosLlamada.get(Number(uidRemoto));
      if (!streamRemoto) {
        streamRemoto = ev.streams?.[0] || new MediaStream();
        streamsRemotosLlamada.set(Number(uidRemoto), streamRemoto);
      }
      if (ev.track && !streamRemoto.getTracks().includes(ev.track)) streamRemoto.addTrack(ev.track);
      const tileRemoto = agregarTile(String(uidRemoto), nombreDeUsuarioLlamada(uidRemoto), streamRemoto);
      if (tileRemoto && ev.track?.kind === 'video' && /screen|window|tab|entire|pantalla/i.test(String(ev.track.label || ''))) tileRemoto.classList.add('tile-pantalla');
    };
    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return;
      const esGrupo = llamada.modo === 'grupo';
      senalar(uidRemoto, esGrupo ? 'grupo-ice' : 'ice', video, ev.candidate.toJSON(), esGrupo ? llamada.canalId : null);
    };
    let iceRestartHecho = false;
    pc.onconnectionstatechange = async () => {
      if (!llamada) return;
      if (pc.connectionState === 'connected') {
        iceRestartHecho = false;
        if (!llamada.conectado) {
          llamada.conectado = true;
          detenerTonoLlamada();
          iniciarTimerLlamada();
        }
      } else if ((pc.connectionState === 'disconnected' || pc.connectionState === 'failed') && !iceRestartHecho) {
        iceRestartHecho = true;
        toast('Reconectando llamada…');
        try {
          pc.restartIce?.();
          if (pc.signalingState === 'stable') {
            const oferta = await pc.createOffer({ iceRestart: true });
            await pc.setLocalDescription(oferta);
            const esGrupo = llamada.modo === 'grupo';
            await senalar(uidRemoto, esGrupo ? 'grupo-oferta' : 'oferta', video, (pc.localDescription?.toJSON ? pc.localDescription.toJSON() : pc.localDescription), esGrupo ? llamada.canalId : null);
          }
        } catch { /* el usuario puede reintentar colgar/llamar */ }
      }
    };
    if (llamada.streamLocal) {
      for (const track of llamada.streamLocal.getTracks()) {
        if (!pc.getSenders().some((s) => s.track === track)) pc.addTrack(track, llamada.streamLocal);
      }
    }
    if (!pc.getSenders().some((s) => s.track?.kind === 'audio')) pc.addTransceiver('audio', { direction: 'recvonly' });
    if (llamada.video && !pc.getSenders().some((s) => s.track?.kind === 'video')) pc.addTransceiver('video', { direction: 'recvonly' });
    if (esOferta) {
      const oferta = await pc.createOffer();
      await pc.setLocalDescription(oferta);
      const esGrupo = llamada.modo === 'grupo';
      await senalar(uidRemoto, esGrupo ? 'grupo-oferta' : 'oferta', video, (pc.localDescription?.toJSON ? pc.localDescription.toJSON() : pc.localDescription), esGrupo ? llamada.canalId : null);
    }
    return pc;
  };

  const responderOferta = async (uidRemoto, ofertaSDP, video) => {
    let pc = llamada.pcs.get(Number(uidRemoto));
    if (!pc) pc = await crearPar(uidRemoto, { video });
    if (pc.signalingState === 'have-local-offer' && Number(yo.id || 0) < Number(uidRemoto)) {
      try { await pc.setLocalDescription({ type: 'rollback' }); } catch { /* ya sin oferta local */ }
    }
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(ofertaSDP));
    } catch { return; }
    const respuesta = await pc.createAnswer();
    await pc.setLocalDescription(respuesta);
    await aplicarIcePendientes(pc, uidRemoto);
    const esGrupo = llamada.modo === 'grupo';
    await senalar(uidRemoto, esGrupo ? 'grupo-respuesta' : 'respuesta', video, (pc.localDescription?.toJSON ? pc.localDescription.toJSON() : pc.localDescription), esGrupo ? llamada.canalId : null);
  };

  const conectarAudioVideo = async ({ remotoId, video, ofertaEntrante = null, entranteNombre = '' }) => {
    const inicioPedidoEn = Date.now();
    const stream = await obtenerStreamLocal(video);
    if (!stream) return null;
    const ui = await montarPanelLlamada({ titulo: entranteNombre || 'Llamada', entrante: Boolean(ofertaEntrante) });
    llamada = {
      modo: 'dm', pcs: new Map(), streamLocal: stream, remotoId: Number(remotoId), canalId: null,
      video: Boolean(video), origen: ofertaEntrante ? 'entrante' : 'saliente', inicioPedidoEn,
      conectado: false, inicioEn: null, timerInterval: null, pantallaStream: null, micOff: false, camOff: false,
      nombres: new Map(),
    };
    agregarTile('local', 'Vos', stream, true);
    ubicarPanelLlamada();
    if (!ofertaEntrante) renderizarControlesLlamada();
    const pc = await crearPar(remotoId, { video: Boolean(video) });
    return { pc, ui };
  };

  const onPageHideLlamada = () => {
    if (llamada?.modo === 'grupo' && llamada.canalId && navigator.sendBeacon) {
      const payload = JSON.stringify({ canal_id: llamada.canalId });
      navigator.sendBeacon('/api/mensajes/llamadas/grupo/salir', new Blob([payload], { type: 'application/json' }));
    }
  };
  window.addEventListener('pagehide', onPageHideLlamada);

  const iniciarLlamadaGrupo = async (canalId, video) => {
    if (llamada) { toast('Ya hay una llamada en curso.', true); return; }
    const stream = await obtenerStreamLocal(video);
    if (!stream) return;
    let datosUnion;
    try {
      datosUnion = await api('/api/mensajes/llamadas/grupo/unirse', { method: 'POST', body: { canal_id: canalId, video: Boolean(video) } });
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      toast(err.message, true);
      return;
    }
    const canalInfo = conversaciones.canales.find((c) => Number(c.id) === Number(canalId));
    llamada = {
      modo: 'grupo', canalId: Number(canalId), pcs: new Map(), streamLocal: stream, remotoId: null,
      video: Boolean(video), origen: 'saliente', inicioPedidoEn: Date.now(),
      conectado: false, inicioEn: null, timerInterval: null, pantallaStream: null, micOff: false, camOff: false,
      nombres: new Map(),
    };
    registrarLlamadaEnServidor({ tipo: 'sala', canal_id: canalId, video: Boolean(video), estado: 'iniciada', inicio_en: new Date().toISOString(), fin_en: null });
    await montarPanelLlamada({ titulo: canalInfo?.nombre ? `Llamada en #${canalInfo.nombre}` : 'Llamada grupal' });
    ubicarPanelLlamada();
    agregarTile('local', 'Vos', stream, true);
    renderizarControlesLlamada();
    for (const part of datosUnion.participantes || []) {
      llamada.nombres.set(Number(part.usuario_id), part.nombre);
      // Sin oferta desde este lado: los que ya estan ofrecen al recibir grupo-unirse (evita colision).
      // eslint-disable-next-line no-await-in-loop
      await crearPar(part.usuario_id, { video: Boolean(video) });
    }
    for (const [uidPendiente, pend] of [...ofertasGrupoPendientes.entries()]) {
      if (Number(pend.canalId) !== Number(canalId)) continue;
      ofertasGrupoPendientes.delete(uidPendiente);
      // eslint-disable-next-line no-await-in-loop
      await responderOferta(uidPendiente, pend.sdp, pend.video);
    }
    toast(video ? 'Llamada grupal con cámara…' : 'Llamada grupal…');
  };

  const mostrarInvitacionGrupo = async (canalId, remitenteId, video) => {
    if (llamada || document.querySelector('#msg-llamada-panel')) return;
    const canalInfo = conversaciones.canales.find((c) => Number(c.id) === Number(canalId));
    const { el, decision } = await montarPanelLlamada({ titulo: `Llamada en #${canalInfo?.nombre || 'canal'}`, entrante: true });
    const btnAceptar = el.querySelector('[data-llamada-aceptar]');
    if (btnAceptar) btnAceptar.textContent = 'Unirme';
    iniciarTonoLlamada(false);
    const acepta = await decision;
    detenerTonoLlamada();
    if (acepta === true) await iniciarLlamadaGrupo(canalId, video);
    else document.querySelector('#msg-llamada-panel')?.remove();
  };

  const iniciarLlamada = async (destinatarioId, video) => {
    if (llamada) { toast('Ya hay una llamada en curso.', true); return; }
    const conectado = await conectarAudioVideo({ remotoId: destinatarioId, video });
    if (!conectado) return;
    const { pc } = conectado;
    const oferta = await pc.createOffer();
    await pc.setLocalDescription(oferta);
    await senalar(destinatarioId, 'oferta', video, (pc.localDescription?.toJSON ? pc.localDescription.toJSON() : pc.localDescription));
    iniciarTonoLlamada(true);
    toast(video ? 'Llamando con cámara…' : 'Llamando…');
  };

  const manejarSenalLlamada = async (senal, remitenteId, datosEvento = {}) => {
    if (!senal || Number(remitenteId) === Number(yo.id || 0)) return;
    const canalIdEv = datosEvento.canal_id ? Number(datosEvento.canal_id) : null;
    if (senal.tipo === 'grupo-unirse') {
      if (llamada?.modo === 'grupo' && Number(llamada.canalId) === canalIdEv && Number(remitenteId) !== Number(yo.id || 0)) {
        await crearPar(remitenteId, { esOferta: true, video: Boolean(senal.video) });
      } else if (!llamada) {
        void mostrarInvitacionGrupo(canalIdEv, remitenteId, Boolean(senal.video));
      }
      return;
    }
    if (senal.tipo === 'grupo-salio') {
      if (llamada?.modo === 'grupo' && Number(llamada.canalId) === canalIdEv) {
        const pc = llamada.pcs.get(Number(remitenteId));
        try { pc?.close(); } catch { /* ya cerrada */ }
        llamada.pcs.delete(Number(remitenteId));
        quitarTile(String(remitenteId));
      }
      return;
    }
    if (['grupo-oferta', 'grupo-respuesta', 'grupo-ice'].includes(senal.tipo)) {
      if (!llamada && senal.tipo === 'grupo-oferta') {
        ofertasGrupoPendientes.set(Number(remitenteId), { sdp: senal.data, video: Boolean(senal.video), canalId: canalIdEv });
        return;
      }
      if (llamada?.modo !== 'grupo' || Number(llamada.canalId) !== canalIdEv) return;
      if (senal.tipo === 'grupo-oferta') await responderOferta(remitenteId, senal.data, Boolean(senal.video));
      else if (senal.tipo === 'grupo-respuesta') {
        const pc = llamada.pcs.get(Number(remitenteId));
        await pc?.setRemoteDescription(new RTCSessionDescription(senal.data)).catch(() => null);
        if (pc) await aplicarIcePendientes(pc, remitenteId);
      } else {
        const pc = llamada.pcs.get(Number(remitenteId));
        if (pc && pc.remoteDescription) await pc.addIceCandidate(new RTCIceCandidate(senal.data)).catch(() => null);
        else encolarIce(remitenteId, senal.data);
      }
      return;
    }
    if (senal.tipo === 'oferta') {
      if (llamada) { senalar(remitenteId, 'colgar', senal.video, null); return; }
      const nombre = conversaciones.usuarios.find((u) => u.id === remitenteId)?.nombre
        || conversaciones.directos.find((d) => Number(d.usuario_id) === Number(remitenteId))?.nombre || 'Usuario';
      const conectado = await conectarAudioVideo({ remotoId: remitenteId, video: senal.video, ofertaEntrante: senal.data, entranteNombre: nombre });
      if (!conectado) return;
      const { ui } = conectado;
      iniciarTonoLlamada(false);
      const acepta = await ui.decision;
      detenerTonoLlamada();
      if (acepta !== true) {
        await senalar(remitenteId, 'colgar', senal.video, null);
        registrarLlamadaEnServidor({
          tipo: 'directa',
          otro_usuario_id: remitenteId,
          video: Boolean(senal.video),
          estado: 'rechazada',
          inicio_en: new Date(llamada?.inicioPedidoEn || Date.now()).toISOString(),
          fin_en: new Date().toISOString(),
        });
        cerrarLlamada(false);
        return;
      }
      document.querySelector('.msg-llamada-entrante-txto')?.remove();
      renderizarControlesLlamada();
      await responderOferta(remitenteId, senal.data, Boolean(senal.video));
      return;
    }
    if (!llamada || llamada.modo !== 'dm' || Number(llamada.remotoId) !== Number(remitenteId)) return;
    const pcDm = llamada.pcs.get(Number(remitenteId));
    if (senal.tipo === 'respuesta') {
      await pcDm?.setRemoteDescription(new RTCSessionDescription(senal.data)).catch(() => null);
      if (pcDm) await aplicarIcePendientes(pcDm, remitenteId);
    } else if (senal.tipo === 'ice') {
      if (pcDm && pcDm.remoteDescription) await pcDm.addIceCandidate(new RTCIceCandidate(senal.data)).catch(() => null);
      else encolarIce(remitenteId, senal.data);
    } else if (senal.tipo === 'colgar') {
      sonarCortar();
      cerrarLlamada(false);
    }
  };

  const limpiarAdjunto = () => {
    adjuntoPendiente = null;
    limpiarPreviewLinkComposer();
    const chip = root.querySelector('#msg-adjunto-chip');
    if (chip) { chip.innerHTML = ''; chip.hidden = true; }
    actualizarComposerDerecha();
  };

  const pintarAdjunto = () => {
    const chip = root.querySelector('#msg-adjunto-chip');
    if (!chip) return;
    chip.hidden = !adjuntoPendiente;
    if (!adjuntoPendiente) { chip.innerHTML = ''; return; }
    const esAudioAdj = adjuntoPendiente.tipo === 'audio';
    const esImagenAdj = adjuntoPendiente.tipo === 'imagen';
    const iconoAdjInfo = iconoAdjunto({ adjunto_nombre: adjuntoPendiente.nombre || '', adjunto_url: adjuntoPendiente.url || '' });
    const iconoAdj = iconoAdjInfo.html;
    const previewAdj = esImagenAdj
      ? `<img class="msg-adjunto-mini-img" src="${esc(adjuntoPendiente.previewUrl || adjuntoSrc(adjuntoPendiente.url))}" alt="Vista previa de ${esc(adjuntoPendiente.nombre)}">`
      : adjuntoPendiente.tipo === 'video'
        ? `<video class="msg-adjunto-mini-video" controls preload="metadata" src="${esc(adjuntoPendiente.previewUrl || adjuntoSrc(adjuntoPendiente.url))}"></video>`
        : esAudioAdj
          ? `<audio class="msg-adjunto-mini-audio" controls preload="metadata" src="${esc(adjuntoPendiente.previewUrl || adjuntoSrc(adjuntoPendiente.url))}"></audio>`
          : `<span class="adj-ico ${iconoAdjInfo.clase} msg-adjunto-mini-ico" aria-hidden="true">${iconoAdj}</span>`;
    const rotuloAdj = `${previewAdj}<span class="msg-adjunto-doc-txto"><strong>${esc(adjuntoPendiente.nombre)}</strong>${adjuntoPendiente.peso ? `<small>${esc(adjuntoPendiente.peso)}</small>` : ''}</span>`;
    const etiquetaAdj = '';
    chip.innerHTML = [rotuloAdj, etiquetaAdj, renderActionBtn({ icon: 'close', title: 'Quitar adjunto', attrs: { id: 'msg-quitar-adjunto' } })].join('');
    chip.querySelector('#msg-quitar-adjunto')?.addEventListener('click', limpiarAdjunto);
    actualizarComposerDerecha();
  };

  let timerPreviewLink = null;
  let urlPreviewLinkIgnorada = '';
  const limpiarPreviewLinkComposer = () => {
    const caja = root.querySelector('#msg-link-preview-chip');
    if (caja) { caja.innerHTML = ''; caja.hidden = true; }
  };
  const actualizarPreviewLinkComposer = () => {
    const caja = root.querySelector('#msg-link-preview-chip');
    const el = inputEl();
    if (!caja || !el) return;
    if (!prefsLocal.preview_enlaces) { limpiarPreviewLinkComposer(); return; }
    const url = urlDeMensaje({ cuerpo: el.value });
    if (!url || url === urlPreviewLinkIgnorada) { limpiarPreviewLinkComposer(); return; }
    clearTimeout(timerPreviewLink);
    timerPreviewLink = setTimeout(() => {
      void (async () => {
        if (urlDeMensaje({ cuerpo: inputEl()?.value || '' }) !== url) return;
        let preview = previewCache.get(url) || null;
        if (!preview) {
          preview = await api(`/api/mensajes/preview-link?url=${encodeURIComponent(url)}`).catch(() => null);
          if (preview) previewCache.set(url, preview);
        }
        if (!preview) { limpiarPreviewLinkComposer(); return; }
        if (urlDeMensaje({ cuerpo: inputEl()?.value || '' }) !== url || url === urlPreviewLinkIgnorada) return;
        caja.hidden = false;
        caja.innerHTML = `${renderTarjetaMiniHtml(preview)}${renderActionBtn({ icon: 'close', title: 'Quitar vista previa del enlace', className: 'msg-link-mini-cerrar', attrs: { id: 'msg-quitar-preview-link' } })}`;
        const imgMini = caja.querySelector('.msg-link-mini-img');
        if (imgMini) imgMini.addEventListener('error', () => imgMini.remove());
        caja.querySelector('#msg-quitar-preview-link')?.addEventListener('click', () => {
          urlPreviewLinkIgnorada = url;
          limpiarPreviewLinkComposer();
        });
      })();
    }, 600);
  };

  const pintarRespuestaChip = () => {
    const chip = root.querySelector('#msg-respuesta-chip');
    if (!chip) return;
    chip.hidden = !respuestaObjetivo;
    chip.innerHTML = respuestaObjetivo
      ? `<span class="msg-preview-bar-txto"><strong>Respondiendo a ${esc(respuestaObjetivo.autor)}</strong><small>${esc(respuestaObjetivo.extracto)}</small></span>${renderActionBtn({ icon: 'close', title: 'Cancelar respuesta', attrs: { id: 'msg-quitar-respuesta' } })}`
      : '';
    chip.querySelector('#msg-quitar-respuesta')?.addEventListener('click', () => {
      respuestaObjetivo = null;
      pintarRespuestaChip();
    });
  };

  const leerArchivoDataUrl = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const enviarArchivoDirecto = async (file) => {
    try {
      const dataUrl = await leerArchivoDataUrl(file).catch(() => null);
      if (!dataUrl) { toast(`No se pudo leer ${file.name}.`, true); return; }
      let res;
      let urlAdj;
      if (String(file.type || '').startsWith('image/')) {
        res = await api('/api/uploads/imagen', { method: 'POST', body: { dataUrl } });
        urlAdj = res.url;
      } else {
        res = await api('/api/mensajes/adjuntos', { method: 'POST', body: { dataUrl, nombre: file.name } });
        urlAdj = res.url;
      }
      const payload = { cuerpo: '', adjunto_url: urlAdj, adjunto_nombre: res.nombre || file.name };
      if (seleccion?.tipo === 'canal') await api(`/api/mensajes/canales/${seleccion.id}/mensajes`, { method: 'POST', body: payload });
      else if (seleccion) await api('/api/mensajes', { method: 'POST', body: { ...payload, destinatario_usuario_id: seleccion.id } });
      await cargarHiloActual();
    } catch (err) { toast(err.message, true); }
  };

  const adjuntarArchivo = async (file, opts = {}) => {
    if (!file) return;
    if (file.size > getAdjuntoMaxMb() * 1024 * 1024) {
      toast(`El archivo supera el máximo de ${getAdjuntoMaxMb()} MB.`, true);
      return;
    }
    const dataUrl = await leerArchivoDataUrl(file).catch(() => null);
    if (!dataUrl) { toast('No se pudo leer el archivo.', true); return; }
    try {
      let res;
      const esVideoFile = String(file.type || '').startsWith('video/') || /\.(mp4|mov)$/i.test(file.name || '');
      const esAudio = !esVideoFile && (Boolean(opts.esAudio) || String(file.type || '').startsWith('audio/')
        || /\.(webm|ogg|mp3|wav|m4a)$/i.test(file.name || ''));
      const pesoTxt = !Number.isFinite(file.size) ? '' : file.size < 1024
        ? `${file.size} B`
        : file.size < 1024 * 1024
          ? `${Math.round(file.size / 1024)} KB`
          : `${(file.size / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
      if (String(file.type || '').startsWith('image/')) {
        res = await api('/api/uploads/imagen', { method: 'POST', body: { dataUrl } });
        adjuntoPendiente = { url: res.url, nombre: file.name, tipo: 'imagen', previewUrl: URL.createObjectURL(file), peso: pesoTxt };
      } else {
        res = await api('/api/mensajes/adjuntos', { method: 'POST', body: { dataUrl, nombre: file.name } });
        adjuntoPendiente = { url: res.url, nombre: res.nombre || file.name, tipo: esAudio ? 'audio' : esVideoFile ? 'video' : 'archivo', previewUrl: opts.previewUrl || (esAudio || esVideoFile ? URL.createObjectURL(file) : ''), peso: pesoTxt };
      }
      pintarAdjunto();
    } catch (err) {
      toast(err.message, true);
    }
  };

  let grabacionVoz = null;
  const limpiarGrabacionVoz = () => {
    if (grabacionVoz?.timer) clearInterval(grabacionVoz.timer);
    grabacionVoz?.stream?.getTracks?.().forEach((tr) => tr.stop());
    grabacionVoz = null;
    actualizarComposerDerecha();
    const barra = root.querySelector('#msg-grabando');
    if (barra) barra.hidden = true;
  };
  const cancelarGrabacionVoz = () => {
    const g = grabacionVoz;
    limpiarGrabacionVoz();
    try { g?.recorder?.stop(); } catch { /* ya detenido */ }
  };
  const finalizarGrabacionVoz = async () => {
    const g = grabacionVoz;
    if (!g) return;
    const blob = await new Promise((resolve) => {
      g.recorder.onstop = () => resolve(new Blob(g.chunks, { type: g.recorder.mimeType || 'audio/webm' }));
      try { g.recorder.stop(); } catch { resolve(new Blob(g.chunks, { type: 'audio/webm' })); }
    });
    limpiarGrabacionVoz();
    if (!blob.size) { toast('La grabación quedó vacía. Probá de nuevo.', true); return; }
    const ext = blob.type.includes('ogg') ? 'ogg' : (blob.type.includes('mp4') ? 'm4a' : 'webm');
    const file = new File([blob], `audio-${Date.now()}.${ext}`, { type: blob.type || 'audio/webm' });
    await adjuntarArchivo(file, { esAudio: true, previewUrl: URL.createObjectURL(blob) });
  };
  const alternarGrabacionVoz = async () => {
    if (grabacionVoz) { await finalizarGrabacionVoz(); return; }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast('Este navegador no puede grabar audio acá. Se necesita un contexto seguro (HTTPS o localhost) y un navegador moderno.', true);
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      let msg = 'No se pudo acceder al micrófono.';
      if (err?.name === 'NotAllowedError') msg = 'Permiso de micrófono denegado. Permítelo desde el candado de la barra de direcciones y probá de nuevo.';
      else if (err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError') msg = 'No se encontró un micrófono en este equipo.';
      else if (err?.name === 'NotReadableError') msg = 'El micrófono está en uso por otra aplicación.';
      toast(msg, true);
      return;
    }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    const barra = root.querySelector('#msg-grabando');
    const tiempo = root.querySelector('#msg-grabando-tiempo');
    const desde = Date.now();
    const pintarTiempo = () => {
      const seg = Math.floor((Date.now() - desde) / 1000);
      if (tiempo) tiempo.textContent = `Grabando… ${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, '0')}`;
      if (seg >= 300) void finalizarGrabacionVoz();
    };
    grabacionVoz = { recorder, chunks, stream, timer: setInterval(pintarTiempo, 500) };
    recorder.start();
    actualizarComposerDerecha();
    if (barra) barra.hidden = false;
    pintarTiempo();
    root.querySelector('#msg-grabar-detener')?.focus();
  };

  const mostrarAyudaComandos = (forzarAbierto = false) => {
    const pop = root.querySelector('#msg-ayuda-pop');
    if (!pop) return;
    const abrir = forzarAbierto ? true : pop.hidden;
    if (abrir) {
      // Un solo menú a la vez: si está el desplegable de comandos, se cierra.
      const caja = root.querySelector('#msg-comandos');
      if (caja) { caja.hidden = true; caja.innerHTML = ''; comandosVisibles = []; }
      const popPl = root.querySelector('#msg-plantillas-pop');
      if (popPl) popPl.hidden = true;
    }
    pop.hidden = !abrir;
  };

  const crearTareaDesdeComposer = async (arg) => {
    const matchResp = String(arg || '').match(/@([\w.-]+)/);
    let responsableId = Number(yo.id || 0);
    let titulo = String(arg || '').trim();
    if (matchResp) {
      const cand = [...(conversaciones.usuarios || []), ...(conversaciones.directos || []).map((d) => ({ id: d.usuario_id, username: d.username, nombre: d.nombre }))]
        .find((u) => String(u.username || '').toLowerCase() === matchResp[1].toLowerCase());
      if (!cand) { toast(`No encontré a la persona @${matchResp[1]}.`, true); return; }
      responsableId = cand.id;
      titulo = titulo.replace(matchResp[0], '').replace(/\s+/g, ' ').trim();
    }
    if (!titulo) { toast('Escribí el título de la tarea después del comando.', true); return; }
    try {
      await api('/api/tareas', { method: 'POST', body: { titulo: titulo.slice(0, 200), responsable_id: responsableId } });
      toast('Tarea creada');
    } catch (err) { toast(err.message, true); }
  };
  const procesarComando = (texto) => {
    const [primero, ...resto] = texto.split(/\s+/);
    const arg = resto.join(' ').trim();
    // /ayuda no es un comando del bot: abre el menú de comandos (único) y no se envía.
    if (primero === '/ayuda') { mostrarAyudaComandos(true); return true; }
    if (primero === '/tarea') { void crearTareaDesdeComposer(arg); return true; }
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
    if (primero === '/llamar' || primero === '/video') {
      const conVideo = primero === '/video';
      if (!seleccion) { toast('Abrí una conversación o canal primero.', true); return true; }
      if (seleccion.tipo === 'canal') { void iniciarLlamadaGrupo(seleccion.id, conVideo); return true; }
      if (seleccion.id === conversaciones.bot?.id || Number(seleccion.id) === Number(yo.id || 0)) {
        toast('No podés llamar a esta conversación.', true);
        return true;
      }
      void iniciarLlamada(seleccion.id, conVideo);
      return true;
    }
    if (primero === '/estado') {
      api('/api/mensajes/presencia', { method: 'POST', body: { texto: arg } })
        .then(async () => {
          toast(arg ? `Estado actualizado: ${arg}` : 'Estado limpiado');
          await refrescarSidebar();
          const panelInfo = root.querySelector('#msg-info');
          if (panelInfo && !panelInfo.hidden) void pintarInfo();
        })
        .catch((err) => toast(err.message, true));
      return true;
    }
    if (primero === '/ia') {
      if (!arg) { toast('Escribí tu pregunta después de /ia.', true); return true; }
      const botId = conversaciones.bot?.id;
      if (!botId) { toast('Vagnora Bot no está disponible en esta empresa.', true); return true; }
      api('/api/mensajes/enviar', { method: 'POST', body: { destinatario_usuario_id: botId, cuerpo: `ia ${arg}` } })
        .then(() => { void abrirDM(botId); })
        .catch((err) => toast(err.message, true));
      return true;
    }
    toast(`Comando no reconocido: ${primero}. Escribí / para ver los comandos disponibles.`, true);
    return true;
  };

  const actualizarBarraSeleccion = () => {
    const bar = root.querySelector('#msg-seleccion-bar');
    if (bar) bar.hidden = !modoSeleccion;
    const contador = root.querySelector('#msg-sel-count');
    if (contador) contador.textContent = mensajesSeleccionados.size === 1 ? '1 seleccionado' : `${mensajesSeleccionados.size} seleccionados`;
    for (const idBtn of ['msg-sel-reenviar', 'msg-sel-copiar', 'msg-sel-eliminar']) {
      const b = root.querySelector(`#${idBtn}`);
      if (b) b.disabled = !mensajesSeleccionados.size;
    }
    hiloEl()?.classList.toggle('msg-seleccionando', modoSeleccion);
  };
  const salirSeleccion = () => {
    modoSeleccion = false;
    mensajesSeleccionados.clear();
    pintarHilo(mensajesActuales, { conservarScroll: true });
    actualizarBarraSeleccion();
  };
  const alternarSeleccionMensaje = (id) => {
    const mid = Number(id);
    if (mensajesSeleccionados.has(mid)) mensajesSeleccionados.delete(mid);
    else mensajesSeleccionados.add(mid);
    const linea = hiloEl()?.querySelector(`[data-msg-id="${mid}"]`);
    linea?.classList.toggle('is-selected', mensajesSeleccionados.has(mid));
    actualizarBarraSeleccion();
  };
  const activarSeleccion = (id) => {
    modoSeleccion = true;
    mensajesSeleccionados.clear();
    if (id) mensajesSeleccionados.add(Number(id));
    pintarHilo(mensajesActuales, { conservarScroll: true });
    actualizarBarraSeleccion();
  };
  const copiarMensajes = async (ids) => {
    const textos = mensajesActuales
      .filter((m) => ids.map(Number).includes(Number(m.id)))
      .sort((a, b) => Number(a.id) - Number(b.id))
      .map((m) => String(m.cuerpo || m.asunto || m.adjunto_nombre || '').trim())
      .filter(Boolean);
    const texto = textos.join('\n');
    if (!texto) { toast('No hay texto para copiar.', true); return; }
    try {
      await navigator.clipboard.writeText(texto);
      toast(textos.length > 1 ? `${textos.length} mensajes copiados` : 'Mensaje copiado');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = texto;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('Mensaje copiado'); } catch { toast('No se pudo copiar.', true); }
      ta.remove();
    }
  };
  const eliminarMensajes = async (ids) => {
    if (!ids.length) return;
    const confirmado = await showConfirmModal(ids.length === 1 ? '¿Eliminar el mensaje seleccionado?' : `¿Eliminar los ${ids.length} mensajes seleccionados?`).catch(() => false);
    if (!confirmado) return;
    let ok = 0;
    for (const id of ids) {
      try { await api(`/api/mensajes/${id}`, { method: 'DELETE' }); ok++; } catch { /* sigue con el resto */ }
    }
    salirSeleccion();
    await cargarHiloActual();
    await refrescarSidebar();
    if (ok) toast(ok === 1 ? 'Mensaje eliminado' : `${ok} mensajes eliminados`);
  };
  const reenviarMensajes = async (ids, destino) => {
    const originales = mensajesActuales
      .filter((m) => ids.map(Number).includes(Number(m.id)))
      .sort((a, b) => Number(a.id) - Number(b.id));
    let ok = 0;
    for (const original of originales) {
      const payload = {
        cuerpo: original.cuerpo || '',
        adjunto_url: original.adjunto_url || '',
        adjunto_nombre: original.adjunto_nombre || '',
        asunto: 'Reenviado',
      };
      try {
        if (destino.tipo === 'canal') await api(`/api/mensajes/canales/${destino.id}/mensajes`, { method: 'POST', body: payload });
        else await api('/api/mensajes', { method: 'POST', body: { ...payload, destinatario_usuario_id: destino.id } });
        ok++;
      } catch { /* sigue con el resto */ }
    }
    if (ok) toast(ok === 1 ? 'Mensaje reenviado' : `${ok} mensajes reenviados`);
    else toast('No se pudo reenviar.', true);
    await refrescarSidebar();
    return ok;
  };
  const abrirReenvio = (ids) => {
    const destinos = [];
    if (conversaciones.yo) destinos.push({ tipo: 'dm', id: conversaciones.yo.id, nombre: 'Notas para mí', subtitulo: 'Tu espacio personal', esYo: true });
    for (const u of conversaciones.usuarios || []) destinos.push({ tipo: 'dm', id: u.id, nombre: u.nombre, subtitulo: subtituloEstado(u), username: u.username });
    for (const c of conversaciones.canales || []) destinos.push({ tipo: 'canal', id: c.id, nombre: c.nombre, subtitulo: 'Canal' });
    const disponibles = destinos.filter((d) => !(seleccion?.tipo === d.tipo && Number(seleccion.id) === Number(d.id)));
    createModal({
      title: ids.length > 1 ? `Reenviar ${ids.length} mensajes` : 'Reenviar mensaje',
      size: 'md',
      bodyHtml: `
        <div class="msg-forward">
          <input type="search" class="input" id="msg-forward-buscar" placeholder="Buscar contacto o canal…" aria-label="Buscar contacto o canal">
          <div class="msg-forward-lista" id="msg-forward-lista"></div>
        </div>`,
      onMount: (el, cleanup) => {
        const lista = el.querySelector('#msg-forward-lista');
        const pintarDestinos = (filtro = '') => {
          const q = filtro.toLowerCase();
          const visibles = disponibles.filter((d) => !q || d.nombre.toLowerCase().includes(q));
          lista.innerHTML = visibles.length
            ? visibles.map((d) => `
              <button type="button" class="msg-forward-item" data-forward-destino="${d.tipo}:${d.id}">
                ${d.tipo === 'canal' ? '<span class="msg-canal-icon" aria-hidden="true">#</span>' : avatarHtml({ id: d.id, nombre: d.nombre, username: d.username })}
                <span class="msg-item-texts"><span class="msg-item-name">${esc(d.nombre)}</span><span class="msg-item-preview">${esc(d.subtitulo || '')}</span></span>
              </button>`).join('')
            : '<p class="muted">No hay destinos que coincidan.</p>';
          lista.querySelectorAll('[data-forward-destino]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const [tipo, idTxt] = btn.dataset.forwardDestino.split(':');
              cleanup();
              await reenviarMensajes(ids, { tipo, id: Number(idTxt) });
              if (modoSeleccion) salirSeleccion();
            });
          });
        };
        pintarDestinos();
        const buscador = el.querySelector('#msg-forward-buscar');
        buscador?.addEventListener('input', () => pintarDestinos(buscador.value));
        buscador?.focus();
      },
    });
  };

  const enviar = async () => {
    const inp = inputEl();
    const cuerpo = (inp?.value || '').trim();
    if (!seleccion) return;
    const esChatBot = seleccion.tipo === 'dm' && Number(seleccion.id) === Number(conversaciones.bot?.id || 0);
    if (cuerpo.startsWith('/') && !esChatBot) {
      if (procesarComando(cuerpo)) { limpiarBorradorActual(); inp.value = ''; return; }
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
      limpiarBorradorActual();
      inp.value = '';
      sonarMensajeEnviado();
        autogrowComposer();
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


  const guardarEstado = async () => {
    const estado = root.querySelector('#msg-mi-estado')?.value || 'disponible';
    const texto = '';
    await api('/api/mensajes/presencia', { method: 'POST', body: { estado, texto } }).catch(() => null);
    await refrescarSidebar();
  };

  mountPageView(root, {
    title: 'Conversaciones',
    subtitle: 'Conversaciones y canales con las personas de tu empresa.',
    bodyHtml: `
      <div class="msg-layout">
        <div class="msg-resize-handle msg-resize-izq" data-resize="side" role="separator" aria-orientation="vertical" aria-label="Ajustar ancho del panel lateral" title="Arrastrá para ajustar · doble clic restablece"></div>
        <div class="msg-resize-handle msg-resize-der" data-resize="info" role="separator" aria-orientation="vertical" aria-label="Ajustar ancho del panel de información" title="Arrastrá para ajustar · doble clic restablece"></div>
        <aside class="msg-side" aria-label="Canales y conversaciones">
          <div class="msg-side-fija">
          <div class="msg-side-toggle-row"><button type="button" class="btn btn-sm" id="msg-side-toggle" aria-expanded="true" title="Contraer panel lateral" aria-label="Contraer panel lateral">‹</button></div>
          <button type="button" class="msg-item" id="msg-ir-bandeja">
            <span class="msg-canal-icon" aria-hidden="true">@</span>
            <span class="msg-item-texts"><span class="msg-item-name">Bandeja de entradas<span class="msg-unread" id="msg-bandeja-count" hidden>0</span></span><span class="msg-item-preview">Menciones, directos y recordatorios</span></span>
          </button>
          <button type="button" class="msg-item" id="msg-ir-papelera">
            <span class="msg-canal-icon" aria-hidden="true">${ICONS.delete}</span>
            <span class="msg-item-texts"><span class="msg-item-name">Papelera<span class="msg-unread" id="msg-papelera-count" hidden>0</span></span><span class="msg-item-preview">Tus mensajes eliminados</span></span>
          </button>
          <button type="button" class="msg-item" id="msg-ir-programados">
            <span class="msg-canal-icon" aria-hidden="true">${ICONS.clock}</span>
            <span class="msg-item-texts"><span class="msg-item-name">Programados<span class="msg-unread" id="msg-programados-count" hidden>0</span></span><span class="msg-item-preview">Mensajes para enviar después</span></span>
          </button>
          <div class="msg-buscar-box">
            <input type="search" id="msg-buscar-input" placeholder="Buscar mensajes en todo…" aria-label="Buscar mensajes">
          </div>
          </div>
          <div class="msg-side-scroll">
          <div class="msg-side-head"><span>Canales</span>${renderActionBtn({ icon: 'plus', title: 'Nuevo canal', attrs: { id: 'msg-nuevo-canal' } })}</div>
          <nav id="msg-canales"></nav>
          <div class="msg-side-head"><span>Conversaciones</span></div>
          <nav id="msg-dms"></nav>
          <div class="msg-side-head" id="msg-archivadas-head" hidden><span>Archivadas</span></div>
          <nav id="msg-archivadas" hidden></nav>
          <div class="msg-side-head"><span>Recordatorios</span></div>
          <nav id="msg-recordatorios"></nav>
          <div class="msg-side-head"><span>Usuarios</span></div>
          <nav id="msg-usuarios"></nav>
          </div>
          <div class="msg-estado">
            <button type="button" class="msg-mi-avatar-btn" id="msg-mi-info-btn" title="Mi información" aria-label="Ver mi información">${avatarHtml(yo)}</button>
            <select id="msg-mi-estado" data-no-search="1" aria-label="Mi estado">
              <option value="disponible">Disponible</option>
              <option value="ocupado">Ocupado</option>
              <option value="ausente">Ausente</option>
            </select>
          </div>
        </aside>
        <section class="msg-main" aria-label="Conversación">
          <div class="msg-vista-hilo" id="msg-vista-hilo">
          <header class="msg-hilo-head" id="msg-hilo-head"><span class="msg-hilo-head-nombre">Conversaciones</span></header>
          <div class="msg-buscar-hilo" id="msg-buscar-hilo" hidden>
            <input type="search" class="input" id="msg-buscar-hilo-input" placeholder="Buscar acá… desde:2026-01-01 hasta:2026-01-31 de:usuario tipo:imagen" aria-label="Buscar en esta conversación">
            <span class="muted text-sm" id="msg-buscar-hilo-count"></span>
            ${renderActionBtn({ icon: 'close', title: 'Limpiar búsqueda', attrs: { id: 'msg-buscar-hilo-limpiar' } })}
          </div>
          <div class="msg-seleccion-bar" id="msg-seleccion-bar" hidden>
            ${renderActionBtn({ icon: 'close', title: 'Cancelar selección', attrs: { id: 'msg-sel-cancelar' } })}
            <span id="msg-sel-count">0 seleccionados</span>
            <span class="msg-sel-acciones">
              <button type="button" class="btn btn-sm" id="msg-sel-reenviar" disabled>Reenviar</button>
              <button type="button" class="btn btn-sm" id="msg-sel-copiar" disabled>Copiar</button>
              <button type="button" class="btn btn-sm btn-danger" id="msg-sel-eliminar" disabled>Eliminar</button>
            </span>
          </div>
          <div class="msg-fijados" id="msg-fijados" hidden></div>
          <div class="msg-hilo" id="msg-hilo"><div class="msg-vacio">Cargando…</div></div>
          <div class="msg-soltar-zona" id="msg-soltar-zona" hidden><span id="msg-soltar-texto">Soltá para adjuntar</span></div>
          ${renderActionBtn({ icon: 'arrowDown', title: 'Bajar al final', className: 'msg-bajar-btn', attrs: { id: 'msg-bajar-btn', hidden: true } })}
          <div class="msg-menciones" id="msg-menciones" hidden></div>
          <div class="msg-emojis" id="msg-emojis" aria-label="Emojis y stickers">
            <div class="msg-emojis-tabs" role="tablist" aria-label="Emojis y stickers">
              <button type="button" class="msg-emojis-tab activa" data-tab-emojis="emojis" role="tab" aria-selected="true">Emojis</button>
              <button type="button" class="msg-emojis-tab" data-tab-emojis="stickers" role="tab" aria-selected="false">Stickers</button>
            </div>
            <div class="msg-emojis-tabpanel" id="msg-tab-emojis">
              <p class="muted text-sm msg-emojis-loading">Cargando emojis…</p>
            </div>
            <div class="msg-emojis-tabpanel" id="msg-tab-stickers" hidden>
              <div class="msg-stickers-seccion">
              <span class="msg-composer-pop-titulo">Mis stickers</span>
              <div class="msg-stickers-lista" id="msg-stickers-lista"><p class="muted text-sm">Todavía no guardaste stickers.</p></div>
              <button type="button" class="btn btn-sm" id="msg-sticker-crear">Crear sticker desde una imagen</button>
              <input type="file" id="msg-sticker-archivo" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
              </div>
            </div>
          </div>
          <div class="msg-grabando" id="msg-grabando" hidden><span class="msg-grabando-dot" aria-hidden="true"></span><span id="msg-grabando-tiempo">Grabando… 0:00</span><span class="msg-grabando-acciones"><button type="button" class="btn btn-sm" id="msg-grabar-cancelar">Cancelar</button><button type="button" class="btn btn-sm btn-primary" id="msg-grabar-detener">Detener y escuchar</button></span></div>
          <div class="msg-comandos" id="msg-comandos" hidden></div>
          <div class="msg-composer-box">
            <div class="msg-preview-bar" id="msg-respuesta-chip" hidden></div>
            <div class="msg-preview-bar" id="msg-adjunto-chip" hidden></div>
            <div class="msg-composer-preview-mini" id="msg-link-preview-chip" hidden></div>
            <div class="msg-formato-bar" id="msg-formato-bar" role="toolbar" aria-label="Formato de texto" hidden>${botonesFormatoHtml()}</div>
          <div class="msg-composer">
            <div class="msg-ayuda-pop msg-composer-pop" id="msg-plantillas-pop" hidden>
              <div class="msg-composer-pop-titulo">Respuestas rápidas</div>
              <div id="msg-plantillas-lista"></div>
              <input type="text" class="input" id="msg-plantilla-titulo" placeholder="Título (opcional)" aria-label="Título de la respuesta rápida" maxlength="60">
              <textarea id="msg-plantilla-texto" rows="2" placeholder="Texto de la respuesta…" aria-label="Texto de la respuesta rápida"></textarea>
              <button type="button" class="btn btn-sm btn-primary" id="msg-plantilla-guardar">Guardar plantilla</button>
            </div>
            <div class="msg-ayuda-pop msg-composer-pop" id="msg-programar-pop" hidden>
              <div class="msg-composer-pop-titulo">Programar mensaje</div>
              <div class="msg-rec-pop-chips">
                <button type="button" data-prog-min="60">En 1 hora</button>
                <button type="button" data-prog-manana>Mañana 9:00</button>
                <button type="button" data-prog-min="4320">En 3 días</button>
              </div>
              <div id="msg-programar-cuando-host"></div>
              <button type="button" class="btn btn-sm btn-primary" id="msg-programar-ok">Programar</button>
              <div id="msg-programados-lista"></div>
            </div>
            <div class="msg-ayuda-pop msg-composer-pop" id="msg-encuesta-pop" hidden>
              <div class="msg-composer-pop-titulo">Encuesta del canal</div>
              <input type="text" class="input" id="msg-encuesta-pregunta" placeholder="Pregunta…" maxlength="200" aria-label="Pregunta de la encuesta">
              <input type="text" class="input" data-encuesta-opcion placeholder="Opción 1" maxlength="80" aria-label="Opción 1">
              <input type="text" class="input" data-encuesta-opcion placeholder="Opción 2" maxlength="80" aria-label="Opción 2">
              <input type="text" class="input" data-encuesta-opcion placeholder="Opción 3 (opcional)" maxlength="80" aria-label="Opción 3">
              <button type="button" class="btn btn-sm btn-primary" id="msg-encuesta-crear">Crear encuesta</button>
            </div>
            <div class="msg-ayuda-pop" id="msg-ayuda-pop" hidden></div>
            <span class="msg-composer-btns">
              <button type="button" class="btn btn-icon msg-formato-toggle" id="msg-formato-btn" title="Formato de texto" aria-label="Formato de texto" aria-expanded="false">Aa</button>
              ${renderActionBtn({ icon: 'emoji', title: 'Emojis', attrs: { id: 'msg-emojis-btn' } })}
              ${renderActionBtn({ icon: 'attach', title: 'Adjuntar archivo', attrs: { id: 'msg-adjuntar' } })}
              ${renderActionBtn({ icon: 'zap', title: 'Respuestas rápidas', attrs: { id: 'msg-plantillas-btn' } })}
              ${renderActionBtn({ icon: 'poll', title: 'Crear encuesta en el canal', attrs: { id: 'msg-encuesta-btn' } })}
            </span>
            <input type="file" id="msg-archivo" accept="image/png,image/jpeg,image/webp,application/pdf,.txt,.zip,audio/*,video/*,.webm,.ogg,.mp3,.wav,.m4a,.mp4,.mov" hidden>
            <textarea id="msg-input" rows="1" title="Enter envía el mensaje · Ctrl+Enter o Shift+Enter para una línea nueva" placeholder="Escribí un mensaje…"></textarea>
            ${renderActionBtn({ icon: 'clock', title: 'Programar mensaje', attrs: { id: 'msg-programar-btn' } })}
            <button type="button" class="btn btn-primary msg-enviar-icono" id="msg-enviar-icono" title="Enviar mensaje" aria-label="Enviar mensaje" hidden>${ICONS.send}</button>
            ${renderActionBtn({ icon: 'mic', title: 'Grabar mensaje de voz', attrs: { id: 'msg-grabar' } })}
          </div>
          </div>
          </div>
          <div class="msg-vista-panel" id="msg-vista-bandeja" hidden>
            <p class="msg-volver-fila"><button type="button" class="btn btn-sm" data-msg-volver aria-label="Volver a conversaciones">‹ Mensajes</button></p>
            <h3>Bandeja de entradas</h3>
            <p class="msg-vista-desc">Menciones, mensajes directos, llamadas y recordatorios sin leer.</p>
            <p class="msg-vista-acciones"><button type="button" class="btn btn-sm" id="msg-bandeja-todas">Marcar todas como leídas</button> <button type="button" class="btn btn-sm btn-danger" id="msg-bandeja-vaciar">Vaciar leídas</button></p>
            <div class="msg-bandeja-filtros" role="group" aria-label="Filtrar bandeja">
              <button type="button" class="msg-bandeja-filtro activa" data-bandeja-filtro="todas">Todas</button>
              <button type="button" class="msg-bandeja-filtro" data-bandeja-filtro="menciones">Menciones</button>
              <button type="button" class="msg-bandeja-filtro" data-bandeja-filtro="llamadas">Llamadas</button>
              <button type="button" class="msg-bandeja-filtro" data-bandeja-filtro="recordatorios">Recordatorios</button>
              <button type="button" class="btn btn-sm msg-bandeja-filtro" data-bandeja-filtro="directos">Directos</button>
              <button type="button" class="btn btn-sm msg-bandeja-filtro" data-bandeja-filtro="tareas">Tareas</button>
            </div>
            <div id="msg-bandeja-lista"></div>
          </div>
          <div class="msg-vista-panel" id="msg-vista-papelera" hidden>
            <p class="msg-volver-fila"><button type="button" class="btn btn-sm" data-msg-volver aria-label="Volver a conversaciones">‹ Mensajes</button></p>
            <h3>Papelera</h3>
            <p class="msg-vista-desc">Tus mensajes eliminados. Podés restaurarlos o ir a la conversación donde estaban.</p>
            <div id="msg-papelera-lista"><p class="muted">Cargando…</p></div>
          </div>
          <div class="msg-vista-panel" id="msg-vista-programados" hidden>
            <p class="msg-volver-fila"><button type="button" class="btn btn-sm" data-msg-volver aria-label="Volver a conversaciones">‹ Mensajes</button></p>
            <h3>Programados</h3>
            <p class="msg-vista-desc">Tus mensajes con envío programado. Se envían solos a la hora elegida; cancelá cualquiera antes de ese momento.</p>
            <div id="msg-programados-lista-tab"><p class="muted">Cargando…</p></div>
          </div>
          <div class="msg-vista-panel" id="msg-vista-preferencias" hidden>
            <p class="msg-volver-fila"><button type="button" class="btn btn-sm" data-msg-volver aria-label="Volver a conversaciones">‹ Mensajes</button></p>
            <h3>Preferencias</h3>
            <p class="muted">Se guarda en tu usuario y aplica en todos tus dispositivos.</p>
            <div class="pill-group mb-md" id="msg-prefs-tabs" role="tablist" aria-label="Secciones de preferencias">
              <button type="button" class="pill active" data-pref-tab="notificaciones" role="tab" aria-selected="true">Notificaciones</button>
              <button type="button" class="pill" data-pref-tab="chat" role="tab" aria-selected="false">Chat y escritura</button>
              <button type="button" class="pill" data-pref-tab="apariencia" role="tab" aria-selected="false">Apariencia</button>
            </div>
            <form id="msg-prefs-form">
              <div class="msg-pref-pane" data-pref-pane="notificaciones">
                <label class="switch-field"><input type="checkbox" id="msg-pref-email"><span>Avisarme por correo</span></label>
                <p class="muted text-sm">Recibís un correo ante un mensaje directo, mención o recordatorio.</p>
                <label class="switch-field"><input type="checkbox" id="msg-pref-menciones"><span>Notificarme menciones en canales</span></label>
                <p class="muted text-sm">Las menciones a tu usuario y @todos avisan en la Bandeja de entradas.</p>
                <label class="switch-field"><input type="checkbox" id="msg-pref-escritorio"><span>Avisos de escritorio y sonido</span></label>
                <p><button type="button" class="btn btn-sm" id="msg-push-activar">Activar avisos en este dispositivo</button></p>
                <label class="block-label mt-sm" for="msg-pref-tono">Tono de notificación</label>
                <select id="msg-pref-tono" class="input w-auto">
                  <option value="suave">Suave</option>
                  <option value="clasico">Clásico</option>
                  <option value="silencioso">Silencioso</option>
                </select>
              </div>
              <div class="msg-pref-pane" data-pref-pane="chat" hidden>
                <label class="switch-field"><input type="checkbox" id="msg-pref-preview"><span>Vista previa de enlaces</span></label>
                <p class="muted text-sm">Muestra título, resumen e imagen al pegar un enlace.</p>
                <label class="switch-field"><input type="checkbox" id="msg-pref-enter"><span>Enter envía el mensaje</span></label>
                <p class="muted text-sm">Desactivado: Enter agrega línea nueva y Ctrl+Enter envía.</p>
                <label class="switch-field"><input type="checkbox" id="msg-pref-auto"><span>Marcar como leído al abrir la conversación</span></label>
                <p class="muted text-sm">Desactivalo para leer sin enviar confirmación de lectura.</p>
                <label class="switch-field"><input type="checkbox" id="msg-pref-hora"><span>Mostrar hora y vistos en cada mensaje</span></label>
                <label class="switch-field"><input type="checkbox" id="msg-pref-confirmar-borrar"><span>Confirmar antes de eliminar mensajes</span></label>
                <label class="block-label mt-sm" for="msg-pref-densidad">Densidad del chat</label>
                <select id="msg-pref-densidad" class="input w-auto">
                  <option value="comodo">Cómodo</option>
                  <option value="compacto">Compacto</option>
                </select>
              </div>
              <div class="msg-pref-pane" data-pref-pane="apariencia" hidden>
              <div class="msg-fondo-seccion">
                <h4>Fondo del chat</h4>
                <p class="muted text-sm">Un patrón, un color o una imagen subida. Se recuerda en este equipo.</p>
                <div class="msg-fondos">
                  <button type="button" data-fondo="ninguno"><span class="msg-fondo-muestra fondo-ninguno"></span>Ninguno</button>
                  <button type="button" data-fondo="trama"><span class="msg-fondo-muestra fondo-trama"></span>Trama</button>
                  <button type="button" data-fondo="rayas"><span class="msg-fondo-muestra fondo-rayas"></span>Rayas</button>
                  <button type="button" data-fondo="cuadros"><span class="msg-fondo-muestra fondo-cuadros"></span>Cuadros</button>
                <button type="button" data-fondo="lunares"><span class="msg-fondo-muestra fondo-lunares"></span>Lunares</button>
                <button type="button" data-fondo="olas"><span class="msg-fondo-muestra fondo-olas"></span>Olas</button>
                <button type="button" data-fondo="rombos"><span class="msg-fondo-muestra fondo-rombos"></span>Rombos</button>
                  <button type="button" data-fondo="color"><span class="msg-fondo-muestra fondo-color-muestra"></span>Color</button>
                  <button type="button" data-fondo="imagen"><span class="msg-fondo-muestra fondo-imagen-muestra"></span>Imagen</button>
                </div>
                <div class="msg-fondo-paleta paleta-claro">
                  <span class="msg-fondo-paleta-titulo">Para modo claro</span>
                  <div class="msg-fondo-muestras">
                    ${Array.from({ length: 16 }, (_, i) => `claro-${String(i + 1).padStart(2, '0')}`).map((idColor) => `<button type="button" class="msg-fondo-muestra fondo-${idColor}" data-fondo-color-id="${idColor}" title="Color ${idColor}" aria-label="Color de fondo ${idColor}"></button>`).join('')}
                  </div>
                </div>
                <div class="msg-fondo-paleta paleta-oscuro">
                  <span class="msg-fondo-paleta-titulo">Para modo oscuro</span>
                  <div class="msg-fondo-muestras">
                    ${Array.from({ length: 16 }, (_, i) => `oscuro-${String(i + 1).padStart(2, '0')}`).map((idColor) => `<button type="button" class="msg-fondo-muestra fondo-${idColor}" data-fondo-color-id="${idColor}" title="Color ${idColor}" aria-label="Color de fondo ${idColor}"></button>`).join('')}
                  </div>
                </div>
                <button type="button" class="btn btn-sm" id="msg-fondo-subir">Subir imagen de fondo</button>
                <input type="file" id="msg-fondo-archivo" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
                <div class="msg-fondo-opacidad">
                  <label for="msg-fondo-opacidad">Oscurecer la imagen de fondo</label>
                  <input type="range" id="msg-fondo-opacidad" min="0" max="90" step="5" value="50" aria-label="Oscurecimiento de la imagen de fondo">
                  <output id="msg-fondo-opacidad-valor" for="msg-fondo-opacidad">50%</output>
                </div>
                <p class="muted text-xs">Aplica solo con el fondo Imagen. Por defecto oscurece al 50%.</p>
              </div>
              </div>
              <div class="msg-topicos-seccion" data-pref-pane="notificaciones">
                <h4>Tópicos del sistema</h4>
                <p class="muted text-sm">Estos son los eventos del sistema que seguís: el bot te avisa por mensaje directo o en el canal elegido. Buscá un tópico nuevo para sumarlo.</p>
                <button type="button" class="btn btn-sm btn-primary" id="msg-topicos-nuevo">Buscar tópicos para suscribirme</button>
                <div id="msg-topicos-lista"><p class="muted text-sm">Cargando suscripciones…</p></div>
              </div>
              <p><button type="button" class="btn btn-primary" id="msg-pref-guardar">Guardar preferencias</button></p>
            </form>
          </div>
          <div class="msg-vista-panel" id="msg-vista-buscar" hidden>
            <p class="msg-volver-fila"><button type="button" class="btn btn-sm" data-msg-volver aria-label="Volver a conversaciones">‹ Mensajes</button></p>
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

  const prefsTabsEl = root.querySelector('#msg-prefs-tabs');
  prefsTabsEl?.querySelectorAll('[data-pref-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.prefTab;
      prefsTabsEl.querySelectorAll('[data-pref-tab]').forEach((b) => {
        const activa = b === btn;
        b.classList.toggle('active', activa);
        b.setAttribute('aria-selected', String(activa));
      });
      root.querySelectorAll('#msg-vista-preferencias [data-pref-pane]').forEach((p) => {
        p.hidden = p.dataset.prefPane !== target;
      });
    });
  });
  const prefTonoEl = root.querySelector('#msg-pref-tono');
  const prefDensEl = root.querySelector('#msg-pref-densidad');
  const prefConfBorrarEl = root.querySelector('#msg-pref-confirmar-borrar');
  if (prefTonoEl) {
    prefTonoEl.value = localStorage.getItem('msg_pref_tono') || 'suave';
    prefTonoEl.addEventListener('change', () => localStorage.setItem('msg_pref_tono', prefTonoEl.value));
  }
  if (prefDensEl) {
    const dens = localStorage.getItem('msg_pref_densidad') || 'comodo';
    prefDensEl.value = dens;
    root.querySelector('.msg-layout')?.classList.toggle('is-compacto', dens === 'compacto');
    prefDensEl.addEventListener('change', () => {
      localStorage.setItem('msg_pref_densidad', prefDensEl.value);
      root.querySelector('.msg-layout')?.classList.toggle('is-compacto', prefDensEl.value === 'compacto');
    });
  }
  if (prefConfBorrarEl) {
    prefConfBorrarEl.checked = localStorage.getItem('msg_pref_confirmar_borrar') !== '0';
    prefConfBorrarEl.addEventListener('change', () => localStorage.setItem('msg_pref_confirmar_borrar', prefConfBorrarEl.checked ? '1' : '0'));
  }

  let menuCtxSidebar = null;
  let accionesCtxSidebar = [];
  const cerrarMenusCtx = () => {
    hiloEl()?.querySelectorAll('.msg-menu').forEach((m) => { m.hidden = true; m.classList.remove('msg-menu-contexto'); m.style.left = ''; m.style.top = ''; });
    if (menuCtxSidebar) menuCtxSidebar.hidden = true;
  };
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    cerrarMenusCtx();
    if (modoSeleccion) salirSeleccion();
    else window.getSelection?.()?.removeAllRanges();
  });
  window.addEventListener('resize', () => cerrarMenusCtx());
  root.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea, select, [contenteditable]')) return;
    let linea = e.target.closest('.msg-linea-wrap');
    if (!linea) {
      const grupo = e.target.closest('.msg-grupo');
      const ambito = grupo || hiloEl();
      if (ambito) {
        let mejor = null;
        let mejorDist = Infinity;
        for (const w of ambito.querySelectorAll('.msg-linea-wrap')) {
          const r = w.getBoundingClientRect();
          const dist = e.clientY < r.top ? r.top - e.clientY : e.clientY > r.bottom ? e.clientY - r.bottom : 0;
          if (dist < mejorDist) { mejorDist = dist; mejor = w; }
        }
        if (mejor && mejorDist <= (grupo ? Infinity : 28)) linea = mejor;
      }
    }
    const item = e.target.closest('[data-msg-canal], [data-msg-dm]');
    if (!linea && !item) return;
    if (linea) {
      const menu = linea.querySelector('.msg-menu');
      if (!menu) return;
      e.preventDefault();
      cerrarMenusCtx();
      menu.classList.add('msg-menu-contexto');
      menu.style.left = `${Math.max(8, Math.min(e.clientX, window.innerWidth - 210))}px`;
      menu.style.top = `${Math.max(8, Math.min(e.clientY, window.innerHeight - 340))}px`;
      menu.hidden = false;
      return;
    }
    e.preventDefault();
    const esCanal = item.hasAttribute('data-msg-canal');
    const idCtx = Number(esCanal ? item.dataset.msgCanal : item.dataset.msgDm);
    const usuarioCtx = esCanal ? null : ([...(conversaciones.usuarios || []), ...(conversaciones.directos || [])].find((u) => Number(u.id ?? u.usuario_id) === idCtx));
    const enlaceCtx = esCanal ? `/mensajes/canal/${idCtx}` : `/mensajes/${encodeURIComponent(usuarioCtx?.username || idCtx)}`;
    if (!menuCtxSidebar) {
      menuCtxSidebar = document.createElement('div');
      menuCtxSidebar.id = 'msg-ctx-sidebar';
      menuCtxSidebar.className = 'msg-menu msg-menu-contexto';
      menuCtxSidebar.hidden = true;
      root.appendChild(menuCtxSidebar);
    }
    const yaArchivada = Boolean(item.closest('#msg-archivadas'));
    accionesCtxSidebar = [
      { label: 'Abrir', fn: () => { if (esCanal) void abrirCanal(idCtx); else void abrirDM(idCtx); } },
      yaArchivada
        ? { label: 'Desarchivar', fn: async () => { await api(`/api/mensajes/archivadas/${esCanal ? 'canal' : 'dm'}/${idCtx}`, { method: 'DELETE' }).catch((err) => toast(err.message, true)); await refrescarSidebar(); } }
        : { label: 'Archivar conversación', fn: async () => { await api('/api/mensajes/archivadas', { method: 'POST', body: { tipo: esCanal ? 'canal' : 'dm', id: idCtx } }).catch((err) => toast(err.message, true)); await refrescarSidebar(); } },
      {
        label: 'Marcar como leído',
        fn: async () => {
          await api('/api/mensajes/marcar-leido', { method: 'POST', body: { tipo: esCanal ? 'canal' : 'dm', id: idCtx } }).catch((err) => toast(err.message, true));
          await refrescarSidebar();
        },
      },
      {
        label: 'Copiar enlace directo',
        fn: async () => {
          try { await navigator.clipboard.writeText(`${window.location.origin}${enlaceCtx}`); toast('Enlace copiado'); }
          catch { toast('No se pudo copiar el enlace.', true); }
        },
      },
    ];
    menuCtxSidebar.innerHTML = accionesCtxSidebar.map((a, i) => `<button type="button" data-ctx-accion="${i}">${esc(a.label)}</button>`).join('');
    menuCtxSidebar.querySelectorAll('[data-ctx-accion]').forEach((b) => {
      b.addEventListener('click', async () => {
        const accion = accionesCtxSidebar[Number(b.dataset.ctxAccion)];
        if (menuCtxSidebar) menuCtxSidebar.hidden = true;
        await accion?.fn?.();
      });
    });
    menuCtxSidebar.style.left = `${Math.max(8, Math.min(e.clientX, window.innerWidth - 230))}px`;
    menuCtxSidebar.style.top = `${Math.max(8, Math.min(e.clientY, window.innerHeight - 180))}px`;
    menuCtxSidebar.hidden = false;
  });

  root.addEventListener('click', (e) => {
    if (e.target.closest('#msg-info-toggle')) alternarInfo();
    if (!e.target.closest('.msg-linea-menu-wrap')) {
      root.querySelectorAll('.msg-menu').forEach((m) => { m.hidden = true; m.classList.remove('msg-menu-contexto'); m.style.left = ''; m.style.top = ''; });
      const ctxSide = root.querySelector('#msg-ctx-sidebar');
      if (ctxSide && !e.target.closest('#msg-ctx-sidebar')) ctxSide.hidden = true;
    }
    if (!e.target.closest('[data-picker]') && !e.target.closest('[data-reaccionar-rapido]') && !e.target.closest('[data-reaccionar]')) {
      root.querySelectorAll('.msg-picker-emojis.is-open').forEach((p) => { p.classList.remove('is-open'); p.hidden = true; });
    }
    if (!e.target.closest('[data-recordatorio-pop]') && !e.target.closest('[data-recordar]')) {
      root.querySelectorAll('[data-recordatorio-pop]').forEach((p) => { p.hidden = true; });
    }
    if (!e.target.closest('#msg-ayuda-pop') && !e.target.closest('#msg-comandos')) {
      const popAyuda = root.querySelector('#msg-ayuda-pop');
      if (popAyuda) popAyuda.hidden = true;
    }
    if (!e.target.closest('#msg-plantillas-pop') && !e.target.closest('#msg-plantillas-btn')) {
      const popPl = root.querySelector('#msg-plantillas-pop');
      if (popPl) popPl.hidden = true;
    }
    if (!e.target.closest('#msg-programar-pop') && !e.target.closest('#msg-programar-btn')) {
      const popPr = root.querySelector('#msg-programar-pop');
      if (popPr) popPr.hidden = true;
    }
    if (!e.target.closest('#msg-encuesta-pop') && !e.target.closest('#msg-encuesta-btn')) {
      const popEn = root.querySelector('#msg-encuesta-pop');
      if (popEn) popEn.hidden = true;
    }
  });
  root.addEventListener('keydown', (e) => {
    const visorAbierto = document.querySelector('#msg-visor');
    if (visorAbierto && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      visorMedia.indice = (visorMedia.indice + (e.key === 'ArrowRight' ? 1 : -1) + visorMedia.lista.length) % visorMedia.lista.length;
      pintarVisor();
      return;
    }
    if (e.key !== 'Escape') return;
    if (visorAbierto) cerrarVisor();
    root.querySelectorAll('.msg-menu').forEach((m) => { m.hidden = true; });
    root.querySelectorAll('.msg-picker-emojis.is-open').forEach((p) => { p.classList.remove('is-open'); p.hidden = true; });
    root.querySelectorAll('[data-recordatorio-pop]').forEach((p) => { p.hidden = true; });
    root.querySelectorAll('#msg-plantillas-pop, #msg-programar-pop, #msg-encuesta-pop, #msg-ayuda-pop').forEach((p) => { p.hidden = true; });
    const barFormato = root.querySelector('#msg-formato-bar');
    if (barFormato) barFormato.hidden = true;
    root.querySelector('#msg-formato-btn')?.setAttribute('aria-expanded', 'false');
  });
  root.querySelector('#msg-nuevo-canal')?.addEventListener('click', () => nuevoCanal(''));
  root.querySelector('#msg-enviar-icono')?.addEventListener('click', enviar);
  root.querySelector('#msg-mi-info-btn')?.addEventListener('click', mostrarMiInfo);
  root.querySelector('#msg-topicos-nuevo')?.addEventListener('click', abrirBuscarTopicos);
  // Delegación: el pop de ayuda se renderiza desde COMANDOS (fuente única).
  root.querySelector('#msg-ayuda-pop')?.addEventListener('click', (e) => {
    const btnAyuda = e.target.closest('[data-ayuda-cmd]');
    if (!btnAyuda) return;
    const popAyuda = root.querySelector('#msg-ayuda-pop');
    if (popAyuda) popAyuda.hidden = true;
    const cmd = btnAyuda.dataset.ayudaCmd;
    if (!cmd) return;
    const el = inputEl();
    if (!el) return;
    el.value = cmd;
    el.focus();
    el.selectionStart = el.selectionEnd = el.value.length;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  root.querySelector('#msg-ir-programados')?.addEventListener('click', async () => {
    mostrarVista('programados');
    await cargarProgramados();
  });
  root.querySelector('#msg-ir-papelera')?.addEventListener('click', async () => {
    mostrarVista('papelera');
    await cargarPapelera();
  });
  root.querySelector('#msg-plantillas-btn')?.addEventListener('click', () => {
    const pop = root.querySelector('#msg-plantillas-pop');
    if (!pop) return;
    pop.hidden = !pop.hidden;
    if (!pop.hidden) {
      // Un solo pop a la vez: respuestas rápidas cierra comandos y ayuda.
      const caja = root.querySelector('#msg-comandos');
      if (caja) { caja.hidden = true; caja.innerHTML = ''; comandosVisibles = []; }
      const popAyuda = root.querySelector('#msg-ayuda-pop');
      if (popAyuda) popAyuda.hidden = true;
      pintarPlantillas();
    }
  });
  const pickerCuando = mountDateTimePicker(root.querySelector('#msg-programar-cuando-host'), { id: 'msg-programar-cuando', name: 'msg-programar-cuando' });
  root.querySelector('#msg-programar-btn')?.addEventListener('click', async () => {
    const pop = root.querySelector('#msg-programar-pop');
    if (!pop) return;
    pop.hidden = !pop.hidden;
    if (!pop.hidden) {
      if (pickerCuando && !pickerCuando.getValue()) pickerCuando.setValue(wallDesdeFecha(new Date(Date.now() + 3600000)));
      await cargarProgramados();
    }
  });
  root.querySelector('#msg-encuesta-btn')?.addEventListener('click', () => {
    if (seleccion?.tipo !== 'canal') { toast('Las encuestas están disponibles dentro de los canales.', true); return; }
    const pop = root.querySelector('#msg-encuesta-pop');
    if (pop) pop.hidden = !pop.hidden;
  });
  root.querySelectorAll('[data-fondo]').forEach((btnFondo) => {
    btnFondo.addEventListener('click', () => {
      if (btnFondo.dataset.fondo === 'imagen') {
        let hayImagenSubida = '';
        try { hayImagenSubida = localStorage.getItem(`vagnora_fondo_imagen_${yo.id || 'anon'}`) || ''; } catch { /* sin almacenamiento */ }
        if (!hayImagenSubida) {
          toast('Subí una imagen con el botón de abajo para usar ese fondo.', true);
          return;
        }
      }
      try { localStorage.setItem(`vagnora_fondo_chat_${yo.id || 'anon'}`, btnFondo.dataset.fondo); } catch { /* sin almacenamiento */ }
      aplicarFondoChat(btnFondo.dataset.fondo);
    });
  });
  root.querySelectorAll('[data-fondo-color-id]').forEach((btnColor) => {
    btnColor.addEventListener('click', () => {
      try {
        localStorage.setItem(`vagnora_fondo_color_${yo.id || 'anon'}`, btnColor.dataset.fondoColorId);
      } catch { /* sin almacenamiento */ }
      const fondoNow = fondoChatActual();
      aplicarFondoChat(fondoNow);
      if (fondoNow !== 'color' && !['trama', 'rayas', 'cuadros', 'lunares', 'olas', 'rombos'].includes(fondoNow)) {
        toast('Color guardado. Se aplica con un patrón o con el fondo Color.');
      }
    });
  });
  root.querySelector('#msg-fondo-subir')?.addEventListener('click', () => root.querySelector('#msg-fondo-archivo')?.click());
  {
    const rangoOpacidad = root.querySelector('#msg-fondo-opacidad');
    const salidaOpacidad = root.querySelector('#msg-fondo-opacidad-valor');
    if (rangoOpacidad) {
      let inicial = 50;
      try {
        const crudaRaw = localStorage.getItem(`vagnora_fondo_opacidad_${yo.id || 'anon'}`);
        const cruda = crudaRaw === null ? NaN : Number(crudaRaw);
        if (Number.isFinite(cruda)) inicial = Math.min(90, Math.max(0, cruda));
      } catch { /* sin almacenamiento */ }
      rangoOpacidad.value = String(inicial);
      if (salidaOpacidad) salidaOpacidad.textContent = `${inicial}%`;
      rangoOpacidad.addEventListener('input', () => {
        const valor = Math.min(90, Math.max(0, Number(rangoOpacidad.value) || 0));
        if (salidaOpacidad) salidaOpacidad.textContent = `${valor}%`;
        try { localStorage.setItem(`vagnora_fondo_opacidad_${yo.id || 'anon'}`, String(valor)); } catch { /* sin almacenamiento */ }
        hiloEl()?.style.setProperty('--fondo-opacidad', String(valor / 100));
      });
    }
  }
  observadorTema = new MutationObserver(() => aplicarFondoChat());
  observadorTema.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  {
    const layoutMsg = root.querySelector('.msg-layout');
    const clampAncho = (v, min, max, def) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, Math.round(n))) : def; };
    const leerAncho = (clave, def, min, max) => {
      try { const cruda = localStorage.getItem(clave); return cruda === null ? def : clampAncho(Number(cruda), min, max, def); } catch { return def; }
    };
    const K_SIDE = `vagnora_msg_sidew_${yo.id || 'anon'}`;
    const K_INFO = `vagnora_msg_infow_${yo.id || 'anon'}`;
    const K_CONTRAIDA = `vagnora_msg_side_contraida_${yo.id || 'anon'}`;
    const aplicarAnchosMsg = () => {
      if (!layoutMsg) return;
      layoutMsg.style.setProperty('--msg-side-w', `${leerAncho(K_SIDE, 300, 200, 420)}px`);
      layoutMsg.style.setProperty('--msg-info-w', `${leerAncho(K_INFO, 280, 240, 520)}px`);
      let contraida = false;
      try { contraida = localStorage.getItem(K_CONTRAIDA) === '1'; } catch { /* sin almacenamiento */ }
      layoutMsg.classList.toggle('side-contraida', contraida);
      const btnT = root.querySelector('#msg-side-toggle');
      if (btnT) {
        btnT.textContent = contraida ? '›' : '‹';
        btnT.title = contraida ? 'Desplegar panel lateral' : 'Contraer panel lateral';
        btnT.setAttribute('aria-expanded', String(!contraida));
      }
    };
    aplicarAnchosMsg();
    root.querySelector('#msg-side-toggle')?.addEventListener('click', () => {
      if (!layoutMsg) return;
      const contraida = !layoutMsg.classList.contains('side-contraida');
      layoutMsg.classList.toggle('side-contraida', contraida);
      try { localStorage.setItem(K_CONTRAIDA, contraida ? '1' : '0'); } catch { /* sin almacenamiento */ }
      const btnT = root.querySelector('#msg-side-toggle');
      if (btnT) { btnT.textContent = contraida ? '›' : '‹'; btnT.title = contraida ? 'Desplegar panel lateral' : 'Contraer panel lateral'; btnT.setAttribute('aria-expanded', String(!contraida)); }
    });
    const registrarArrastre = (handle, { clave, varName, def, min, max, invertir = false }) => {
      if (!handle) return;
      handle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const inicioX = e.clientX;
        const previo = leerAncho(clave, def, min, max);
        let actual = previo;
        const mover = (ev) => {
          actual = Math.min(max, Math.max(min, Math.round(previo + (ev.clientX - inicioX) * (invertir ? -1 : 1))));
          layoutMsg.style.setProperty(varName, `${actual}px`);
        };
        const soltar = () => {
          window.removeEventListener('pointermove', mover);
          try { localStorage.setItem(clave, String(actual)); } catch { /* sin almacenamiento */ }
        };
        window.addEventListener('pointermove', mover);
        window.addEventListener('pointerup', soltar, { once: true });
      });
      handle.addEventListener('dblclick', () => {
        try { localStorage.removeItem(clave); } catch { /* sin almacenamiento */ }
        aplicarAnchosMsg();
      });
    };
    registrarArrastre(root.querySelector('[data-resize="side"]'), { clave: K_SIDE, varName: '--msg-side-w', def: 300, min: 200, max: 420 });
    registrarArrastre(root.querySelector('[data-resize="info"]'), { clave: K_INFO, varName: '--msg-info-w', def: 280, min: 240, max: 520, invertir: true });
  }
  root.querySelector('#msg-fondo-archivo')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const dataUrl = await leerArchivoDataUrl(file).catch(() => null);
    if (!dataUrl) { toast('No se pudo leer la imagen.', true); return; }
    try {
      const res = await api('/api/uploads/imagen', { method: 'POST', body: { dataUrl } });
      localStorage.setItem(`vagnora_fondo_imagen_${yo.id || 'anon'}`, res.url);
      localStorage.setItem(`vagnora_fondo_chat_${yo.id || 'anon'}`, 'imagen');
      aplicarFondoChat('imagen');
      toast('Fondo actualizado');
    } catch (err) { toast(err.message, true); }
  });
  root.querySelector('#msg-plantilla-guardar')?.addEventListener('click', () => {
    const texto = root.querySelector('#msg-plantilla-texto')?.value.trim() || '';
    if (!texto) { toast('Escribí el texto de la respuesta rápida.', true); return; }
    const tituloTxt = root.querySelector('#msg-plantilla-titulo')?.value.trim() || texto.split(/\s+/).slice(0, 4).join(' ');
    const actuales = leerPlantillas();
    actuales.push({ titulo: tituloTxt.slice(0, 60), texto: texto.slice(0, 500) });
    try { localStorage.setItem(clavePlantillas(), JSON.stringify(actuales)); } catch { toast('No se pudo guardar en este navegador.', true); return; }
    const inTit = root.querySelector('#msg-plantilla-titulo');
    const inTxt = root.querySelector('#msg-plantilla-texto');
    if (inTit) inTit.value = '';
    if (inTxt) inTxt.value = '';
    pintarPlantillas();
    toast('Respuesta rápida guardada');
  });
  root.querySelectorAll('[data-prog-min]').forEach((chip) => {
    chip.addEventListener('click', () => {
      pickerCuando?.setValue(wallDesdeFecha(new Date(Date.now() + Number(chip.dataset.progMin) * 60000)));
    });
  });
  root.querySelector('[data-prog-manana]')?.addEventListener('click', () => {
    if (!pickerCuando) return;
    const hoyP = partesEnZona(new Date());
    const mananaUtc = new Date(Date.UTC(hoyP.anio, hoyP.mes - 1, hoyP.dia) + 86400000);
    const pad = (n) => String(n).padStart(2, '0');
    pickerCuando.setValue(`${mananaUtc.getUTCFullYear()}-${pad(mananaUtc.getUTCMonth() + 1)}-${pad(mananaUtc.getUTCDate())}T09:00`);
  });
  root.querySelector('#msg-programar-ok')?.addEventListener('click', programarDesdeComposer);
  root.querySelector('#msg-encuesta-crear')?.addEventListener('click', async () => {
    if (seleccion?.tipo !== 'canal') { toast('Las encuestas están disponibles dentro de los canales.', true); return; }
    const pregunta = root.querySelector('#msg-encuesta-pregunta')?.value.trim() || '';
    const opciones = [...root.querySelectorAll('[data-encuesta-opcion]')].map((i) => i.value.trim()).filter(Boolean);
    try {
      await api(`/api/mensajes/canales/${seleccion.id}/encuesta`, { method: 'POST', body: { pregunta, opciones } });
    } catch (err) { toast(err.message, true); return; }
    const pop = root.querySelector('#msg-encuesta-pop');
    if (pop) pop.hidden = true;
    const preg = root.querySelector('#msg-encuesta-pregunta');
    if (preg) preg.value = '';
    root.querySelectorAll('[data-encuesta-opcion]').forEach((i) => { i.value = ''; });
    toast('Encuesta creada');
    await cargarHiloActual();
  });
  root.querySelector('#msg-sticker-crear')?.addEventListener('click', () => root.querySelector('#msg-sticker-archivo')?.click());
  root.querySelector('#msg-sticker-archivo')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!seleccion) { toast('Abrí una conversación para crear el sticker.', true); return; }
    try {
      const res = await subirImagenComprimida(file, file.name);
      await api('/api/mensajes/stickers', { method: 'POST', body: { url: res.url, nombre: file.name } });
      await cargarStickers();
      await enviarSticker({ url: res.url, nombre: file.name });
      toast('Sticker creado');
    } catch (err) { toast(err.message, true); }
  });
  root.querySelector('#msg-sel-cancelar')?.addEventListener('click', salirSeleccion);
  const alternarBarraBusqueda = () => {
    const barra = root.querySelector('#msg-buscar-hilo');
    if (!barra) return;
    barra.hidden = !barra.hidden;
    if (!barra.hidden) root.querySelector('#msg-buscar-hilo-input')?.focus();
    else limpiarBusquedaHilo();
  };
  root.addEventListener('click', (e) => {
    if (e.target.closest('#msg-buscar-hilo-btn')) alternarBarraBusqueda();
  });
  root.querySelector('#msg-buscar-hilo-input')?.addEventListener('input', () => {
    clearTimeout(timerBusquedaHilo);
    timerBusquedaHilo = setTimeout(() => { void ejecutarBusquedaHilo(); }, 450);
  });
  root.querySelector('#msg-buscar-hilo-limpiar')?.addEventListener('click', limpiarBusquedaHilo);
  root.querySelector('#msg-sel-copiar')?.addEventListener('click', () => copiarMensajes([...mensajesSeleccionados]));
  root.querySelector('#msg-sel-reenviar')?.addEventListener('click', () => { if (mensajesSeleccionados.size) abrirReenvio([...mensajesSeleccionados]); });
  root.querySelector('#msg-sel-eliminar')?.addEventListener('click', () => eliminarMensajes([...mensajesSeleccionados]));
  const inp = inputEl();
  inp?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' && !inp.value) {
      const limiteEdicion = Date.now() - 3600000;
      const ultimoMio = [...mensajesActuales].reverse().find((m) => Number(m.remitente_usuario_id) === Number(yo.id || 0) && !m.borrado && String(m.cuerpo || '').trim() && new Date(m.creado_en || 0).getTime() >= limiteEdicion);
      if (ultimoMio) {
        e.preventDefault();
        const lineaUltimo = hiloEl()?.querySelector(`[data-msg-id="${ultimoMio.id}"]`);
        const btnEditarUltimo = lineaUltimo?.querySelector('[data-editar]');
        if (btnEditarUltimo) btnEditarUltimo.click();
        else scrollToMensaje(ultimoMio.id);
      }
      return;
    }
    if (e.key !== 'Enter' || e.shiftKey) return;
    const enterEnvia = prefsLocal.enter_envia !== false;
    const conCtrl = e.ctrlKey || e.altKey || e.metaKey;
    const enviarAhora = () => {
      e.preventDefault();
      const caja = root.querySelector('#msg-comandos');
      if (caja && !caja.hidden && comandosVisibles.length) elegirComando(comandosVisibles[0]);
      else enviar();
    };
    if (conCtrl && enterEnvia) {
      e.preventDefault();
      const desde = inp.selectionStart ?? inp.value.length;
      const hasta = inp.selectionEnd ?? desde;
      inp.setRangeText('\n', desde, hasta, 'end');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (conCtrl || enterEnvia) enviarAhora();
  });

  // Barra de formato: se despliega con «Aa» y no pierde la selección al tocar un botón
  {
    const barFormato = root.querySelector('#msg-formato-bar');
    const btnFormato = root.querySelector('#msg-formato-btn');
    btnFormato?.addEventListener('mousedown', (e) => { e.preventDefault(); });
    btnFormato?.addEventListener('click', () => {
      if (!barFormato) return;
      const abrir = barFormato.hidden;
      if (abrir) {
        root.querySelector('#msg-emojis')?.classList.remove('is-open');
        const cmd = root.querySelector('#msg-comandos');
        if (cmd) cmd.hidden = true;
      }
      barFormato.hidden = !abrir;
      btnFormato.setAttribute('aria-expanded', String(abrir));
      inputEl()?.focus();
    });
    barFormato?.querySelectorAll('[data-formato]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => { e.preventDefault(); });
      btn.addEventListener('click', () => aplicarFormatoTexto(inputEl(), btn.dataset.formato));
    });
  }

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
  // Fuente única de comandos: el desplegable al tipear y el pop de ayuda
  // se renderizan desde esta lista (antes cada superficie tenía la suya y
  // quedaban comandos en una que faltaban en la otra).
  const COMANDOS = [
    { cmd: '/canal', desc: 'Crear un canal nuevo' },
    { cmd: '/buscar', desc: 'Filtrar este hilo por un texto' },
    { cmd: '/ir', desc: 'Ir a un canal o conversación' },
    { cmd: '/tarea', desc: 'Crear una tarea rápida' },
    { cmd: '/llamar', desc: 'Llamada de voz en este chat', sinArg: true },
    { cmd: '/video', desc: 'Videollamada en este chat', sinArg: true },
    { cmd: '/estado', desc: 'Cambiar tu texto de estado' },
    { cmd: '/ia', desc: 'Preguntar al bot con IA' },
  ];
  // Consultas del bot (backend): en el DM con Vagnora Bot el texto llega
  // tal cual al bot, que entiende estos comandos (con o sin barra inicial).
  const BOT_COMANDOS = [
    { cmd: '/stock', desc: 'Consultar stock: /stock <nombre o código>' },
    { cmd: '/resumen', desc: 'Resumen del día' },
    { cmd: '/ventas', desc: 'Ventas de hoy' },
    { cmd: '/venta', desc: 'Buscar venta: /venta <número, cliente o ID>' },
    { cmd: '/compras', desc: 'Compras de hoy' },
    { cmd: '/compra', desc: 'Buscar compra: /compra <número, proveedor o ID>' },
    { cmd: '/caja', desc: 'Sesiones de caja abiertas' },
    { cmd: '/costos', desc: 'Comparativo de costos por modelo' },
    { cmd: '/vencimientos', desc: 'Próximos vencimientos por cobrar' },
    { cmd: '/orden', desc: 'Ver orden: /orden <código, nombre o ID>' },
    { cmd: '/cronograma', desc: 'Órdenes de producción activas' },
    { cmd: '/agenda', desc: 'Agenda de los próximos 14 días' },
    { cmd: '/calendario', desc: 'Calendario de los próximos 14 días' },
    { cmd: '/contacto', desc: 'Buscar contacto: /contacto <nombre, CUIT, email o ID>' },
    { cmd: '/tareas', desc: 'Tus tareas pendientes' },
    { cmd: '/casos', desc: 'Casos abiertos' },
    { cmd: '/grafico', desc: 'Gráficos: /grafico flujo|costos|cronograma|calendario|stock|cuadro' },
    { cmd: '/hora', desc: 'Hora actual', sinArg: true },
    { cmd: '/adjunto', desc: 'Buscar adjunto: /adjunto <texto>' },
    { cmd: '/ia', desc: 'Preguntar al bot con IA: /ia <pregunta>' },
  ];
  {
    const popAyuda = root.querySelector('#msg-ayuda-pop');
    if (popAyuda) {
      popAyuda.innerHTML = COMANDOS.map((c) => `
        <button type="button" data-ayuda-cmd="${esc(c.sinArg ? c.cmd : `${c.cmd} `)}"><strong>${esc(c.cmd)}</strong><span>${esc(c.desc)}</span></button>`).join('');
    }
  }
  let comandosVisibles = [];
  const pintarComandos = () => {
    const caja = root.querySelector('#msg-comandos');
    const el = inputEl();
    if (!caja || !el) return;
    const hastaCursor = el.value.slice(0, el.selectionStart ?? el.value.length);
    const match = hastaCursor.match(/^\/[a-z]*$/i);
    if (!match) { caja.hidden = true; caja.innerHTML = ''; comandosVisibles = []; return; }
    const q = match[0].toLowerCase();
    const esChatBot = seleccion?.tipo === 'dm' && Number(seleccion.id) === Number(conversaciones.bot?.id || 0);
    const deComandos = (esChatBot ? BOT_COMANDOS : COMANDOS).filter((c) => c.cmd.startsWith(q));
    const dePlantillas = leerPlantillas()
      .map((p, idx) => ({
        cmd: `/${String(p.titulo || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'respuesta'}`,
        desc: String(p.texto).slice(0, 70),
        plantillaIdx: idx,
      }))
      .filter((c) => c.cmd.startsWith(q));
    comandosVisibles = [...deComandos, ...dePlantillas];
    if (!comandosVisibles.length) { caja.hidden = true; caja.innerHTML = ''; return; }
    // Un solo menú a la vez: el desplegable cierra ayuda y respuestas rápidas.
    const popAyuda = root.querySelector('#msg-ayuda-pop');
    if (popAyuda) popAyuda.hidden = true;
    const popPl2 = root.querySelector('#msg-plantillas-pop');
    if (popPl2) popPl2.hidden = true;
    caja.hidden = false;
    caja.innerHTML = comandosVisibles.map((c, idx) => `
      <button type="button" class="msg-comando-item" data-comando-idx="${idx}">
        <span class="msg-comando-nombre">${esc(c.cmd)}</span><span class="msg-comando-desc">${esc(c.desc)}</span>
      </button>`).join('');
    caja.querySelectorAll('[data-comando-idx]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        elegirComando(comandosVisibles[Number(btn.dataset.comandoIdx)]);
      });
    });
  };
  const elegirComando = (item) => {
    const el = inputEl();
    const caja = root.querySelector('#msg-comandos');
    if (caja) { caja.hidden = true; caja.innerHTML = ''; }
    comandosVisibles = [];
    if (!el || !item) return;
    if (item.plantillaIdx !== undefined) {
      const pl = leerPlantillas()[item.plantillaIdx];
      if (pl) {
        el.value = pl.texto;
        el.focus();
        el.selectionStart = el.selectionEnd = el.value.length;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return;
    }
    if (item.cmd === '/ayuda') {
      el.value = '';
      mostrarAyudaComandos();
      return;
    }
    el.value = `${item.cmd} `;
    el.focus();
    el.selectionStart = el.selectionEnd = el.value.length;
  };
  inp?.addEventListener('input', pintarComandos);
  inp?.addEventListener('input', actualizarPreviewLinkComposer);
  const autogrowComposer = () => {
    const el = inputEl();
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };
  inp?.addEventListener('input', autogrowComposer);
  inp?.addEventListener('input', guardarBorradorActual);
  inp?.addEventListener('input', actualizarComposerDerecha);
  actualizarComposerDerecha();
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

  let emojisCargados = false;
  const cargarEmojisLazy = async () => {
    if (emojisCargados) return;
    const host = root.querySelector('#msg-tab-emojis');
    if (!host) return;
    try {
      const { EMOJIS_CATEGORIAS } = await import('../data/emojis.js');
      host.innerHTML = EMOJIS_CATEGORIAS.map((cat) => `<div class="msg-emojis-cat"><span class="msg-emojis-cat-titulo">${esc(cat.nombre)}</span><span class="msg-emojis-grid">${[...new Set(cat.emojis)].map((e) => `<button type="button" class="msg-emoji-btn" data-emoji="${e}" aria-label="Insertar ${e}">${e}</button>`).join('')}</span></div>`).join('');
      emojisCargados = true;
    } catch {
      host.innerHTML = '<p class="muted text-sm">No se pudieron cargar los emojis.</p>';
    }
  };

  root.querySelector('#msg-emojis-btn')?.addEventListener('click', () => {
    const emojisEl = root.querySelector('#msg-emojis');
    if (!emojisEl) return;
    const abrir = !emojisEl.classList.contains('is-open');
    if (abrir) {
      const barFormato = root.querySelector('#msg-formato-bar');
      if (barFormato) barFormato.hidden = true;
      root.querySelector('#msg-formato-btn')?.setAttribute('aria-expanded', 'false');
      const cmd = root.querySelector('#msg-comandos');
      if (cmd) cmd.hidden = true;
      void cargarEmojisLazy();
    }
    emojisEl.classList.toggle('is-open', abrir);
    inputEl()?.focus();
  });
  root.querySelectorAll('[data-tab-emojis]').forEach((btnTab) => {
    btnTab.addEventListener('click', () => {
      const cual = btnTab.dataset.tabEmojis;
      root.querySelectorAll('[data-tab-emojis]').forEach((b) => {
        const activa = b === btnTab;
        b.classList.toggle('activa', activa);
        b.setAttribute('aria-selected', String(activa));
      });
      root.querySelector('#msg-tab-emojis')?.toggleAttribute('hidden', cual !== 'emojis');
      root.querySelector('#msg-tab-stickers')?.toggleAttribute('hidden', cual !== 'stickers');
    });
  });
  root.querySelector('#msg-tab-emojis')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-emoji]');
    const el = inputEl();
    if (!btn || !el) return;
    const inicio = el.selectionStart ?? el.value.length;
    el.value = `${el.value.slice(0, inicio)}${btn.dataset.emoji}${el.value.slice(inicio)}`;
    el.focus();
    el.selectionStart = el.selectionEnd = inicio + btn.dataset.emoji.length;
    pintarSugerenciasMencion();
  });
  root.querySelector('#msg-grabar')?.addEventListener('click', alternarGrabacionVoz);
  root.querySelector('#msg-grabar-cancelar')?.addEventListener('click', cancelarGrabacionVoz);
  root.querySelector('#msg-grabar-detener')?.addEventListener('click', finalizarGrabacionVoz);
  root.querySelector('#msg-adjuntar')?.addEventListener('click', () => root.querySelector('#msg-archivo')?.click());
  let dragsActivos = 0;
  const zonaSoltar = root.querySelector('#msg-soltar-zona');
  const btnBajar = root.querySelector('#msg-bajar-btn');
  const actualizarBtnBajar = () => {
    const h = hiloEl();
    if (!h || !btnBajar) return;
    btnBajar.hidden = !(h.scrollHeight - h.scrollTop - h.clientHeight > 160);
  };
  hiloEl()?.addEventListener('scroll', actualizarBtnBajar, { passive: true });
  btnBajar?.addEventListener('click', () => {
    const h = hiloEl();
    if (!h) return;
    h.scrollTo({ top: h.scrollHeight, behavior: 'smooth' });
    setTimeout(() => { h.scrollTop = h.scrollHeight; }, 900);
  });
  actualizarBtnBajar();
  const textoSoltarSegunTipos = (tipos) => {
    if (tipos.some((t) => t.startsWith('video/'))) return 'Soltá para adjuntar el video';
    if (tipos.some((t) => t.startsWith('audio/'))) return 'Soltá para adjuntar el audio';
    if (tipos.some((t) => t.startsWith('image/'))) return 'Soltá para adjuntar la imagen';
    return 'Soltá para adjuntar el archivo';
  };
  root.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragsActivos++;
    if (zonaSoltar) {
      zonaSoltar.hidden = false;
      const txt = root.querySelector('#msg-soltar-texto');
      if (txt) txt.textContent = textoSoltarSegunTipos([...e.dataTransfer.items].map((i) => i.type));
    }
  });
  root.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  root.addEventListener('dragleave', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    dragsActivos = Math.max(0, dragsActivos - 1);
    if (!dragsActivos && zonaSoltar) zonaSoltar.hidden = true;
  });
  root.addEventListener('paste', async (e) => {
    const archivos = [...(e.clipboardData?.files || [])];
    if (!archivos.length) return;
    e.preventDefault();
    if (!seleccion) { toast('Abrí una conversación para adjuntar archivos.', true); return; }
    await adjuntarArchivo(archivos[0]);
    for (const resto of archivos.slice(1)) {
      // eslint-disable-next-line no-await-in-loop
      await enviarArchivoDirecto(resto);
    }
  });
  root.addEventListener('drop', async (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    dragsActivos = 0;
    if (zonaSoltar) zonaSoltar.hidden = true;
    if (!seleccion) { toast('Abrí una conversación para adjuntar archivos.', true); return; }
    const archivos = [...e.dataTransfer.files];
    await adjuntarArchivo(archivos[0]);
    for (const resto of archivos.slice(1)) {
      // eslint-disable-next-line no-await-in-loop
      await enviarArchivoDirecto(resto);
    }
  });
  window.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  window.addEventListener('drop', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  root.querySelector('#msg-archivo')?.addEventListener('change', (e) => {
    adjuntarArchivo(e.target.files?.[0]);
    e.target.value = '';
  });
  root.querySelectorAll('[data-msg-volver]').forEach((btn) => btn.addEventListener('click', () => volverALista()));
  root.querySelector('#msg-ir-bandeja')?.addEventListener('click', async () => {
    mostrarVista('bandeja');
    await cargarBandeja();
  });
  root.querySelector('#msg-bandeja-vaciar')?.addEventListener('click', async () => {
    if (!(await showConfirmModal('¿Vaciar las notificaciones ya leídas de la Bandeja? Las no leídas quedan. Esta acción no se puede deshacer.').catch(() => false))) return;
    const res = await api('/api/mensajes/bandeja/vaciar-leidas', { method: 'POST', body: {} }).catch((err) => { toast(err.message, true); return null; });
    if (!res) return;
    toast(res.eliminadas ? `${res.eliminadas} notificación(es) eliminada(s)` : 'No había notificaciones leídas para vaciar');
    await cargarBandeja();
    await refrescarSidebar();
  });
  root.querySelectorAll('[data-bandeja-filtro]').forEach((btnFiltro) => {
    btnFiltro.addEventListener('click', () => {
      filtroBandeja = btnFiltro.dataset.bandejaFiltro;
      root.querySelectorAll('[data-bandeja-filtro]').forEach((b) => b.classList.toggle('activa', b === btnFiltro));
      pintarBandeja();
    });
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
  // La caja de la sidebar comparte el mismo circuito que el panel de
  // búsqueda avanzada (GET /api/mensajes/buscar): al tipear abre el panel
  // y busca en todos los mensajes; al limpiar vuelve a la lista.
  const sidebarBuscarInput = root.querySelector('#msg-buscar-input');
  let timerSidebarBuscar = null;
  const ejecutarBuscarSidebar = () => {
    const texto = (sidebarBuscarInput?.value || '').trim();
    const qInput = root.querySelector('#msg-buscar-q');
    if (qInput) qInput.value = texto;
    if (!texto) { mostrarVista('inicio'); return; }
    if (texto.length < 2) return;
    mostrarVista('buscar');
    void cargarBuscar();
  };
  sidebarBuscarInput?.addEventListener('input', () => {
    clearTimeout(timerSidebarBuscar);
    timerSidebarBuscar = setTimeout(ejecutarBuscarSidebar, 300);
  });
  sidebarBuscarInput?.addEventListener('search', () => {
    clearTimeout(timerSidebarBuscar);
    ejecutarBuscarSidebar();
  });
  sidebarBuscarInput?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    clearTimeout(timerSidebarBuscar);
    ejecutarBuscarSidebar();
  });
  root.querySelector('#msg-mi-estado')?.addEventListener('change', guardarEstado);
  root.querySelector('#msg-push-activar')?.addEventListener('click', async () => {
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        toast('Este navegador no soporta avisos con la pestaña cerrada.', true);
        return;
      }
      const permiso = await Notification.requestPermission();
      if (permiso !== 'granted') {
        toast('Permiso de notificaciones denegado. Habilitalo desde el candado de la barra de direcciones.', true);
        return;
      }
      const registro = await navigator.serviceWorker.register('/sw.js');
      const { publica } = await api('/api/mensajes/push/vapid-public');
      const claveApp = Uint8Array.from(atob(publica.replace(/-/g, '+').replace(/_/g, '/')));
      const sub = await registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveApp.buffer });
      await api('/api/mensajes/push/suscribir', { method: 'POST', body: { endpoint: sub.endpoint, keys: { p256dh: sub.toJSON().keys?.p256dh || '', auth: sub.toJSON().keys?.auth || '' } } });
      toast('Avisos activados en este dispositivo');
    } catch (err) {
      toast(err.message || 'No se pudieron activar los avisos en este dispositivo.', true);
    }
  });
  root.querySelector('#msg-pref-guardar')?.addEventListener('click', async () => {
    const payload = {
      notificar_email: root.querySelector('#msg-pref-email')?.checked || false,
      notificar_menciones: root.querySelector('#msg-pref-menciones')?.checked || false,
      preview_enlaces: root.querySelector('#msg-pref-preview')?.checked || false,
      enter_envia: root.querySelector('#msg-pref-enter')?.checked || false,
      auto_leido: root.querySelector('#msg-pref-auto')?.checked || false,
      notif_escritorio: root.querySelector('#msg-pref-escritorio')?.checked || false,
      mostrar_hora: root.querySelector('#msg-pref-hora')?.checked || false,
    };
    try {
      prefsLocal = await api('/api/mensajes/preferencias', { method: 'PUT', body: payload });
      window.__notifSonido = Boolean(prefsLocal.notif_escritorio);
      if (payload.notif_escritorio && 'Notification' in window && Notification.permission === 'default') {
        void Notification.requestPermission().catch(() => null);
      }
      hiloEl()?.classList.toggle('sin-horas', prefsLocal.mostrar_hora === false);
      toast('Preferencias guardadas');
      if (!prefsLocal.preview_enlaces) {
        hiloEl()?.querySelectorAll('.msg-link-preview').forEach((host) => { host.innerHTML = ''; });
      }
    } catch (err) { toast(err.message, true); }
  });

  hiloEl()?.addEventListener('click', async (e) => {
    if (modoSeleccion) {
      const lineaSel = e.target.closest('.msg-linea');
      if (lineaSel && !e.target.closest('a,button,input,textarea,select,audio,video')) {
        alternarSeleccionMensaje(lineaSel.dataset.msgId);
      }
      return;
    }
    const btnAbrirMedia = e.target.closest('[data-abrir-media]');
    if (btnAbrirMedia) {
      const msgMedia = mensajesActuales.find((m) => Number(m.id) === Number(btnAbrirMedia.dataset.abrirMedia));
      if (msgMedia) abrirVisorDesdeMensaje(msgMedia);
      return;
    }
    const btnMenu = e.target.closest('[data-menu-msg]');
    if (btnMenu) {
      const panelMenu = hiloEl()?.querySelector(`[data-menu-panel="${btnMenu.dataset.menuMsg}"]`);
      const estabaOculto = panelMenu?.hidden;
      hiloEl()?.querySelectorAll('.msg-menu').forEach((m) => { m.hidden = true; m.classList.remove('msg-menu-contexto'); m.style.left = ''; m.style.top = ''; });
      if (panelMenu) panelMenu.hidden = !estabaOculto;
      return;
    }
    const btnFijar = e.target.closest('[data-fijar]');
    const btnReaccionar = e.target.closest('[data-reaccionar]');
    const btnReaccionRapida = e.target.closest('[data-reaccionar-rapido]');
    const btnRecChip = e.target.closest('[data-rec-min]');
    const btnRecGuardar = e.target.closest('[data-rec-guardar]');
    const btnRecCancelar = e.target.closest('[data-rec-cancelar]');
    const btnReaccionEmoji = e.target.closest('[data-reaccion-emoji]');
    const btnVotarEncuesta = e.target.closest('[data-votar-encuesta]');
    const btnCita = e.target.closest('[data-ir-a]');
    if (btnCita) {
      if (!scrollToMensaje(Number(btnCita.dataset.irA))) {
        toast('El mensaje citado quedó fuera de la ventana cargada. Usá «Cargar mensajes anteriores» para llegar hasta él.', true);
      }
      return;
    }
    if (btnVotarEncuesta) {
      const [idEncuesta, idxTxt] = btnVotarEncuesta.dataset.votarEncuesta.split(':');
      await api(`/api/mensajes/encuestas/${idEncuesta}/votar`, { method: 'POST', body: { opcion_idx: Number(idxTxt) } }).catch((err) => toast(err.message, true));
      await cargarHiloActual();
      return;
    }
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
    if (btnRecChip) {
      const popRec = btnRecChip.closest('[data-recordatorio-pop]');
      const minEl = popRec?.querySelector('[data-rec-minutos]');
      if (minEl) { minEl.value = btnRecChip.dataset.recMin; minEl.focus(); }
      return;
    }
    if (btnRecCancelar) {
      const popRec = btnRecCancelar.closest('[data-recordatorio-pop]');
      if (popRec) popRec.hidden = true;
      return;
    }
    if (btnRecGuardar) {
      const popRec = btnRecGuardar.closest('[data-recordatorio-pop]');
      const midRec = Number(popRec?.dataset.recordatorioPop || 0);
      const textoRec = popRec?.querySelector('[data-rec-texto]')?.value.trim() || '';
      const minutosRec = Number(popRec?.querySelector('[data-rec-minutos]')?.value || 60);
      if (!textoRec) { toast('Escribí el texto del recordatorio.', true); return; }
      try {
        await api('/api/mensajes/recordatorios', { method: 'POST', body: { texto: textoRec, en_minutos: minutosRec, mensaje_id: midRec } });
        toast('Recordatorio creado');
        if (popRec) popRec.hidden = true;
        await cargarRecordatorios();
      } catch (err) { toast(err.message, true); }
      return;
    }
    if (btnReaccionar || btnReaccionRapida) {
      const botonOrigen = btnReaccionar || btnReaccionRapida;
      const midReaccion = btnReaccionar?.dataset.reaccionar || btnReaccionRapida?.dataset.reaccionarRapido;
      const linea = botonOrigen.closest('.msg-linea');
      const picker = linea?.querySelector(`[data-picker="${midReaccion}"]`);
      if (picker) {
        hiloEl()?.querySelectorAll('.msg-picker-emojis.is-open').forEach((p) => {
          if (p !== picker) { p.classList.remove('is-open'); p.hidden = true; }
        });
        picker.classList.toggle('is-open');
        picker.hidden = !picker.classList.contains('is-open');
        if (!picker.hidden) {
          const hiloRect = hiloEl()?.getBoundingClientRect();
          const lineaRect = linea?.getBoundingClientRect();
          picker.classList.toggle('hacia-arriba', Boolean(hiloRect && lineaRect && lineaRect.bottom + 64 > hiloRect.bottom));
        }
      }
      hiloEl()?.querySelectorAll('.msg-menu').forEach((m) => { m.hidden = true; });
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
    const btnReenviarMenu = e.target.closest('[data-reenviar]');
    const btnCopiarMenu = e.target.closest('[data-copiar]');
    const btnSeleccionarMenu = e.target.closest('[data-seleccionar-msg]');
    if (btnReenviarMenu) {
      hiloEl()?.querySelectorAll('.msg-menu').forEach((m) => { m.hidden = true; });
      abrirReenvio([Number(btnReenviarMenu.dataset.reenviar)]);
      return;
    }
    if (btnCopiarMenu) {
      hiloEl()?.querySelectorAll('.msg-menu').forEach((m) => { m.hidden = true; });
      await copiarMensajes([Number(btnCopiarMenu.dataset.copiar)]);
      return;
    }
    if (btnSeleccionarMenu) {
      hiloEl()?.querySelectorAll('.msg-menu').forEach((m) => { m.hidden = true; });
      activarSeleccion(Number(btnSeleccionarMenu.dataset.seleccionarMsg));
      return;
    }
    const btnGuardarSticker = e.target.closest('[data-guardar-sticker]');
    if (btnGuardarSticker) {
      const msgGuardar = mensajesActuales.find((m) => Number(m.id) === Number(btnGuardarSticker.dataset.guardarSticker));
      hiloEl()?.querySelectorAll('.msg-menu').forEach((m) => { m.hidden = true; });
      if (msgGuardar) {
        try {
          const blobOrig = await apiBlob(adjuntoSrc(msgGuardar.adjunto_url)).catch(() => null);
          const subido = blobOrig ? await subirImagenComprimida(blobOrig, msgGuardar.adjunto_nombre || 'Sticker.png').catch(() => null) : null;
          await api('/api/mensajes/stickers', { method: 'POST', body: { url: subido?.url || msgGuardar.adjunto_url, nombre: msgGuardar.adjunto_nombre || 'Sticker' } });
          toast('Sticker guardado');
        } catch (err) { toast(err.message, true); }
        await cargarStickers();
      }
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
      const midRec = btnRecordar.dataset.recordar;
      const original = mensajesActuales.find((m) => Number(m.id) === Number(midRec));
      if (!original) return;
      hiloEl()?.querySelectorAll('.msg-menu').forEach((m) => { m.hidden = true; });
      hiloEl()?.querySelectorAll('[data-recordatorio-pop]').forEach((p) => { p.hidden = true; });
      const wrapRec = btnRecordar.closest('.msg-linea-menu-wrap');
      const popRec = wrapRec?.querySelector(`[data-recordatorio-pop="${midRec}"]`);
      if (!popRec) return;
      const textoEl = popRec.querySelector('[data-rec-texto]');
      if (textoEl && !textoEl.value) textoEl.value = String(original.cuerpo || original.asunto || 'Adjunto').slice(0, 200);
      popRec.hidden = false;
      const hiloRect = hiloEl()?.getBoundingClientRect();
      const wrapRect = wrapRec.getBoundingClientRect();
      popRec.classList.toggle('hacia-arriba', Boolean(hiloRect && wrapRect.bottom + 260 > hiloRect.bottom));
      textoEl?.focus();
      textoEl?.select();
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
        <div class="msg-formato-bar">${botonesFormatoHtml()}</div>
        <textarea rows="2">${esc(original.cuerpo || '')}</textarea>
        <span class="msg-composer-btns">
          <button type="button" class="btn btn-sm" data-editar-cancelar>Cancelar</button>
          <button type="button" class="btn btn-sm btn-primary" data-editar-guardar="${original.id}">Guardar</button>
        </span>`;
      caja.querySelectorAll('[data-formato]').forEach((btn) => {
        btn.addEventListener('mousedown', (e) => { e.preventDefault(); });
        btn.addEventListener('click', () => aplicarFormatoTexto(caja.querySelector('textarea'), btn.dataset.formato));
      });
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
        if (datos.senal?.tipo === 'grupo-unirse' || datos.senal?.tipo === 'grupo-salio') void refrescarSidebar();
        await manejarSenalLlamada(datos.senal, datos.remitente_usuario_id, datos);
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
      if (datos.tipo === 'presencia') {
        const uidPres = Number(datos.usuario_id || 0);
        const enLineaPres = Boolean(datos.en_linea);
        for (const u of conversaciones.usuarios || []) if (Number(u.id) === uidPres) u.en_linea = enLineaPres;
        for (const d of conversaciones.directos || []) if (Number(d.usuario_id) === uidPres) d.en_linea = enLineaPres;
        if (conversaciones.yo && Number(conversaciones.yo.id) === uidPres) conversaciones.yo.en_linea = enLineaPres;
        pintarSidebar();
        if (seleccion?.tipo === 'dm' && Number(seleccion.id) === uidPres) {
          const wrap = headEl()?.querySelector('.msg-avatar-wrap');
          const u = (conversaciones.usuarios || []).find((x) => Number(x.id) === uidPres)
            || (conversaciones.directos || []).find((x) => Number(x.usuario_id) === uidPres)
            || (conversaciones.yo && Number(conversaciones.yo.id) === uidPres ? conversaciones.yo : null);
          if (wrap && u) {
            wrap.outerHTML = conPresencia({ id: uidPres, nombre: u.nombre, username: u.username, estado_presencia: u.estado_presencia, estado_texto: u.estado_texto, ultima_conexion_en: u.ultima_conexion_en, en_linea: enLineaPres });
          }
        }
        return;
      }
      if (datos.tipo === 'mensaje' || datos.tipo === 'mensaje_editado') {
        if (datos.tipo === 'mensaje') avisarNuevoMensaje(datos);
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
  await cargarPapelera();
  await cargarProgramados();
  await cargarStickers();
  await cargarTopicos();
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
    window.__notifSonido = Boolean(prefsLocal.notif_escritorio);
    const marcar = (sel, valor) => { const el = root.querySelector(sel); if (el) el.checked = Boolean(valor); };
    marcar('#msg-pref-email', prefsLocal.notificar_email);
    marcar('#msg-pref-menciones', prefsLocal.notificar_menciones);
    marcar('#msg-pref-preview', prefsLocal.preview_enlaces);
    marcar('#msg-pref-enter', prefsLocal.enter_envia !== false);
    marcar('#msg-pref-auto', prefsLocal.auto_leido !== false);
    marcar('#msg-pref-escritorio', prefsLocal.notif_escritorio === true);
    marcar('#msg-pref-hora', prefsLocal.mostrar_hora !== false);
    hiloEl()?.classList.toggle('sin-horas', prefsLocal.mostrar_hora === false);
  } catch { /* preferencias opcionales */ }

  const abrirDesdeRuta = async () => {
    const segmentos = (window.location.pathname || '').split('/').filter(Boolean);
    if (segmentos[0] !== 'mensajes' || segmentos.length < 2) return false;
    const esCanalExplicito = segmentos[1] === 'canal';
    const esUsuarioExplicito = segmentos[1] === 'usuario';
    const valor = decodeURIComponent(esCanalExplicito || esUsuarioExplicito ? (segmentos[2] || '') : segmentos[1]);
    if (!valor) return false;
    if (!esCanalExplicito && !esUsuarioExplicito && ['preferencias', 'bandeja', 'papelera', 'programados'].includes(valor.toLowerCase())) {
      mostrarVista(valor.toLowerCase());
      return true;
    }
    if (!esCanalExplicito && valor.toLowerCase() === 'me' && conversaciones.yo) { await abrirDM(conversaciones.yo.id); return true; }
    if (!esCanalExplicito && valor.toLowerCase() === 'bot' && conversaciones.bot) { await abrirDM(conversaciones.bot.id); return true; }
    if (esCanalExplicito || (!esUsuarioExplicito && /^\d+$/.test(valor) && conversaciones.canales.some((c) => Number(c.id) === Number(valor)))) {
      const canalRuta = conversaciones.canales.find((c) => Number(c.id) === Number(valor));
      if (canalRuta) { await abrirCanal(canalRuta.id); return true; }
    }
    if (!esCanalExplicito) {
      const candidatos = [
        conversaciones.yo,
        conversaciones.bot,
        ...(conversaciones.usuarios || []),
        ...(conversaciones.directos || []).map((d) => ({ id: d.usuario_id, username: d.username })),
      ].filter(Boolean);
      const usuarioRuta = candidatos.find((x) => String(x.username || '').toLowerCase() === valor.toLowerCase())
        || candidatos.find((x) => String(x.id) === valor);
      if (usuarioRuta) { await abrirDM(usuarioRuta.id); return true; }
    }
    toast(`No se encontró la conversación «${valor}».`, true);
    return false;
  };
  const vistaInicial = new URLSearchParams(window.location.search).get('vista');
  const vistaDeEntrada = ['preferencias', 'bandeja', 'papelera', 'programados'].includes(vistaInicial) ? vistaInicial : null;
  const abiertaPorRuta = vistaDeEntrada ? true : await abrirDesdeRuta().catch(() => false);
  if (!abiertaPorRuta && !vistaDeEntrada) {
    // /mensajes pelado: lista sin conversación abierta (sin auto-selección).
    mostrarVista('inicio');
    pintarVacio('Elegí una conversación de la lista para empezar.');
  }
  if (vistaDeEntrada) mostrarVista(vistaDeEntrada);

  let ciclosPolling = 0;
  temporizador = setInterval(async () => {
    if (!document.contains(root)) return;
    ciclosPolling++;
    if (ciclosPolling % 3 === 0) {
      await api('/api/mensajes/presencia', { method: 'POST', body: {} }).catch(() => null);
    }
    await refrescarSidebar();
    if (seleccion?.tipo === 'canal') {
      const chip = root.querySelector('#msg-llamada-chip-canal');
      const cant = conversaciones.canales.find((x) => Number(x.id) === Number(seleccion.id))?.llamada_participantes || 0;
      if (chip) {
        chip.hidden = cant === 0;
        const txt = chip.querySelector('span:last-child');
        if (txt) txt.textContent = `${cant} en llamada`;
      }
      const btnVoz = root.querySelector('#msg-llamada-grupo-voz');
      const btnVideo = root.querySelector('#msg-llamada-grupo-video');
      if (btnVoz) btnVoz.title = cant > 0 ? `Sumarte a la llamada de voz (${cant} en llamada)` : 'Llamada de voz del canal';
      if (btnVideo) btnVideo.title = cant > 0 ? `Sumarte a la videollamada (${cant} en llamada)` : 'Videollamada del canal';
    }
    if (sseVivo || !seleccion) return;
    if (root.querySelector('.msg-menu-contexto:not([hidden])')) return;
    const hilo = hiloEl();
    const cercaDelFondo = hilo ? (hilo.scrollHeight - hilo.scrollTop - hilo.clientHeight < 40) : true;
    if (cercaDelFondo) await cargarHiloActual();
  }, 12000);
  registerRouteUnmount(() => {
    observadorTema?.disconnect();
    cancelarGrabacionVoz();
    if (temporizador) clearInterval(temporizador);
    try { fuenteEventos?.close(); } catch { /* ya cerrada */ }
    if (llamada) cerrarLlamada(false);
  });
}
