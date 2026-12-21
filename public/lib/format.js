import { JURISDICCIONES_AR, PROVINCIAS_AR, getJurisdiccionByProvincia } from './jurisdicciones.js';
import { toast } from './api.js';
import { descargarBlob } from './download.js';
import { parseMontoAr } from './ssotConstants.js';

export { JURISDICCIONES_AR, PROVINCIAS_AR, getJurisdiccionByProvincia };

const DECIMALES = { monto: 2, cantidad: 3, porcentaje: 1 };
let FORMATO_FECHA = 'dd/mm/aaaa';
let ADJUNTO_MAX_MB = 10;
export function getAdjuntoMaxMb() { return ADJUNTO_MAX_MB; }
export function getAdjuntoMaxBytes() { return ADJUNTO_MAX_MB * 1024 * 1024; }
export function getFormatoFecha() { return FORMATO_FECHA; }
export function setFormatoFecha(valor) {
  FORMATO_FECHA = valor === 'dd/mm/aa' ? 'dd/mm/aa' : 'dd/mm/aaaa';
}
function anioSegunFormato(anio) {
  return FORMATO_FECHA === 'dd/mm/aa' ? String(anio).slice(-2) : String(anio);
}
let HORA_24 = true;
let ZONA_HORARIA = 'America/Argentina/Buenos_Aires';
export function getHora24() { return HORA_24; }
export function getZonaHoraria() { return ZONA_HORARIA; }
export function setZonaHoraria(valor) {
  const z = String(valor || '');
  try { new Intl.DateTimeFormat('es-AR', { timeZone: z }); ZONA_HORARIA = z; } catch { ZONA_HORARIA = 'America/Argentina/Buenos_Aires'; }
}
const pad2 = (n) => String(n).padStart(2, '0');
export function partesEnZona(fecha = new Date()) {
  const partes = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_HORARIA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(fecha);
  const m = Object.fromEntries(partes.map((x) => [x.type, x.value]));
  return { anio: Number(m.year), mes: Number(m.month), dia: Number(m.day), hora: Number(m.hour) % 24, minuto: Number(m.minute), segundo: Number(m.second) };
}
export function wallDesdeFecha(fecha = new Date()) {
  const p = partesEnZona(fecha);
  return `${p.anio}-${pad2(p.mes)}-${pad2(p.dia)}T${pad2(p.hora)}:${pad2(p.minuto)}`;
}
export function ahoraWallEnZona() { return wallDesdeFecha(new Date()); }
export function parseWall(wall) {
  const m = String(wall || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  return { anio: Number(m[1]), mes: Number(m[2]), dia: Number(m[3]), hora: Number(m[4]), minuto: Number(m[5]) };
}
export function armWall(p) {
  if (!p) return '';
  return `${p.anio}-${pad2(p.mes)}-${pad2(p.dia)}T${pad2(p.hora)}:${pad2(p.minuto)}`;
}
export function wallEnZonaADate(wall) {
  const p = parseWall(wall);
  if (!p) return null;
  const utcGuess = Date.UTC(p.anio, p.mes - 1, p.dia, p.hora, p.minuto);
  const z = partesEnZona(new Date(utcGuess));
  const diff = Date.UTC(z.anio, z.mes - 1, z.dia, z.hora, z.minuto, z.segundo) - utcGuess;
  const instante = new Date(utcGuess - diff);
  const z2 = partesEnZona(instante);
  const diff2 = Date.UTC(z2.anio, z2.mes - 1, z2.dia, z2.hora, z2.minuto, z2.segundo) - Date.UTC(p.anio, p.mes - 1, p.dia, p.hora, p.minuto);
  return diff2 === 0 ? instante : new Date(utcGuess - diff - diff2);
}
export function textoPicker(wall) {
  const p = parseWall(wall);
  if (!p) return '';
  const fecha = `${pad2(p.dia)}/${pad2(p.mes)}/${anioSegunFormato(p.anio)}`;
  if (HORA_24) return `${fecha}, ${pad2(p.hora)}:${pad2(p.minuto)}`;
  const h12 = p.hora % 12 || 12;
  return `${fecha}, ${pad2(h12)}:${pad2(p.minuto)} ${p.hora < 12 ? 'a. m.' : 'p. m.'}`;
}
const DECIMALES_DOMINIO = {};

export function resolverDecimales(dominio = null) {
  const extra = dominio ? (DECIMALES_DOMINIO[String(dominio)] || {}) : {};
  return {
    monto: extra.monto !== undefined ? extra.monto : DECIMALES.monto,
    cantidad: extra.cantidad !== undefined ? extra.cantidad : DECIMALES.cantidad,
    porcentaje: extra.porcentaje !== undefined ? extra.porcentaje : DECIMALES.porcentaje,
  };
}

export function setDecimalesConfig(cfg = {}) {
  if (cfg.formato_fecha) setFormatoFecha(cfg.formato_fecha);
  if (cfg.hora_24 !== undefined) HORA_24 = cfg.hora_24 === true || Number(cfg.hora_24) !== 0;
  if (cfg.zona_horaria) setZonaHoraria(cfg.zona_horaria);
  if (cfg.adjunto_max_mb !== undefined) {
    const mbAdj = Math.floor(Number(cfg.adjunto_max_mb));
    if (Number.isFinite(mbAdj) && mbAdj >= 1 && mbAdj <= 100) ADJUNTO_MAX_MB = mbAdj;
  }
  const clamp = (v, def, max) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) && n >= 0 ? Math.min(max, n) : def;
  };
  DECIMALES.monto = clamp(cfg.decimales_monto ?? cfg.formato_decimales_monto ?? cfg.monto, DECIMALES.monto, 4);
  DECIMALES.cantidad = clamp(cfg.decimales_cantidad ?? cfg.formato_decimales_cantidad ?? cfg.cantidad, DECIMALES.cantidad, 4);
  DECIMALES.porcentaje = clamp(cfg.decimales_porcentaje ?? cfg.formato_decimales_porcentaje ?? cfg.porcentaje, DECIMALES.porcentaje, 2);
  let dominiosRaw = cfg.dominios ?? cfg.formato_decimales_dominio_json;
  if (typeof dominiosRaw === 'string') {
    try { dominiosRaw = JSON.parse(dominiosRaw || '{}'); } catch { dominiosRaw = {}; }
  }
  for (const key of Object.keys(DECIMALES_DOMINIO)) delete DECIMALES_DOMINIO[key];
  if (dominiosRaw && typeof dominiosRaw === 'object') {
    for (const [dominio, item] of Object.entries(dominiosRaw)) {
      if (!item || typeof item !== 'object') continue;
      const limpio = {};
      if (item.monto !== undefined) limpio.monto = clamp(item.monto, DECIMALES.monto, 4);
      if (item.cantidad !== undefined) limpio.cantidad = clamp(item.cantidad, DECIMALES.cantidad, 4);
      if (item.porcentaje !== undefined) limpio.porcentaje = clamp(item.porcentaje, DECIMALES.porcentaje, 2);
      if (Object.keys(limpio).length) DECIMALES_DOMINIO[String(dominio)] = limpio;
    }
  }
}

export function getDecimalesConfig() {
  return { ...DECIMALES };
}

export function fmtMoney(n, dominio = null) {
  return '$' + Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: resolverDecimales(dominio).monto });
}

export function fmtMoneyInput(n) {
  return '$ ' + Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: DECIMALES.monto, maximumFractionDigits: DECIMALES.monto });
}

export function attachMoneyLiveFormat(inp) {
  if (!inp || inp.dataset.moneyLive === '1') return;
  inp.dataset.moneyLive = '1';
  const formatear = (mantenerCursor = false) => {
    const pos = mantenerCursor ? (inp.selectionStart ?? inp.value.length) : null;
    const digitosAntes = pos !== null ? inp.value.slice(0, pos).replace(/[^\d]/g, '').length : null;
    const limpio = parseMontoAr(inp.value);
    inp.value = fmtMoney(limpio);
    if (pos !== null && digitosAntes !== null) {
      let cont = 0;
      let idx = inp.value.length;
      for (let i = 0; i < inp.value.length; i++) {
        if (/\d/.test(inp.value[i])) cont++;
        if (cont === digitosAntes) { idx = i + 1; break; }
      }
      try { inp.setSelectionRange(idx, idx); } catch { /* sin seleccion disponible */ }
    }
  };
  inp.addEventListener('input', () => formatear(true));
  inp.addEventListener('blur', () => formatear(false));
  inp.addEventListener('focus', () => inp.select?.());
}

export function fmtPct(n, dominio = null) {
  const dec = resolverDecimales(dominio).porcentaje;
  return Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + '%';
}

export const UMBRALES_MARGEN_DEFAULT = Object.freeze({ verde: 20, amarillo: 10 });

export function claseMargenPct(pct, umbrales = {}) {
  const verde = Number(umbrales.margen_verde_min_pct ?? umbrales.verde ?? UMBRALES_MARGEN_DEFAULT.verde);
  const amarillo = Number(umbrales.margen_amarillo_min_pct ?? umbrales.amarillo ?? UMBRALES_MARGEN_DEFAULT.amarillo);
  const v = Number(pct || 0);
  if (v >= verde) return 'badge-ok';
  if (v >= amarillo) return 'badge-warn';
  return 'badge-danger';
}

export function badgeMargenPct(pct, umbrales = {}, texto = null) {
  const txt = texto !== null && texto !== undefined ? texto : fmtPct(pct, 'costos');
  return `<span class="badge ${claseMargenPct(pct, umbrales)}">${txt}</span>`;
}

const MONEY_INCLUDE_RE = /(costo|precio|price|monto|importe|saldo|tarifa|limite_credito|minimo_no_imponible|debe|haber|subtotal|total|fijo|efectivo|base)/i;
const MONEY_EXCLUDE_RE = /(pct|porcentaje|descuento|alicuota|cantidad|stock|dias|orden|padding|punto_venta|peso|coeficiente|tipo_cambio|cotizacion|moneda|minimo_compra|min_compra|no-money|decimales|dec_(ventas|compras|stock|costos|tesoreria|rrhh|produccion)_)/i;

function isMoneyNumberInput(el) {
  if (!el || el.tagName !== 'INPUT' || el.type !== 'number') return false;
  if (el.dataset.moneyInit === '1' || el.hasAttribute('data-no-money')) return false;
  if (el.dataset.money === '1') return true;
  const sig = [
    el.name || '',
    el.id || '',
    el.className || '',
    el.placeholder || '',
    el.title || '',
    ...Object.keys(el.dataset || {}),
  ].join(' ');
  if (MONEY_EXCLUDE_RE.test(sig)) return false;
  return MONEY_INCLUDE_RE.test(sig);
}

const valueDesc = typeof HTMLInputElement !== 'undefined'
  ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
  : null;

function enhanceMoneyInput(input) {
  if (!isMoneyNumberInput(input) || !input.parentNode) return;
  input.dataset.moneyInit = '1';
  input.classList.add('money-input');

  const wrap = document.createElement('span');
  wrap.className = 'money-wrap';
  if (input.classList.contains('pv-num-input')) {
    wrap.classList.add('pv-num-input');
  }
  if (input.style.width) {
    wrap.style.width = input.style.width;
    input.style.width = '100%';
  }
  if (input.style.minWidth) {
    wrap.style.minWidth = input.style.minWidth;
    input.style.minWidth = '0';
  }
  if (input.style.flex) {
    wrap.style.flex = input.style.flex;
  }

  const display = document.createElement('span');
  display.className = 'money-display';
  const isRight = input.style.textAlign === 'right' || input.closest('td.num, th.num');
  display.style.justifyContent = isRight ? 'flex-end' : 'flex-start';

  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  wrap.appendChild(display);

  const syncDisplay = () => {
    const raw = valueDesc ? valueDesc.get.call(input) : input.value;
    if (raw === '' || raw === null || raw === undefined) {
      display.textContent = '';
      display.classList.add('is-empty');
    } else {
      display.textContent = fmtMoneyInput(Number(raw) || 0);
      display.classList.remove('is-empty');
    }
  };

  if (valueDesc && valueDesc.configurable) {
    Object.defineProperty(input, 'value', {
      configurable: true,
      get() { return valueDesc.get.call(this); },
      set(v) {
        valueDesc.set.call(this, v);
        syncDisplay();
      },
    });
  }

  input.addEventListener('input', syncDisplay);
  input.addEventListener('change', syncDisplay);
  input.addEventListener('blur', syncDisplay);
  syncDisplay();
}

export function observeMoneyInputs(root = document.body) {
  if (!root || typeof MutationObserver === 'undefined') return;
  const scan = (node) => {
    if (!node || node.nodeType !== 1) return;
    if (node.tagName === 'INPUT') enhanceMoneyInput(node);
    node.querySelectorAll?.('input[type="number"]').forEach(enhanceMoneyInput);
  };
  scan(root);
  const obs = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const added of m.addedNodes) scan(added);
    }
  });
  obs.observe(root, { childList: true, subtree: true });
}

export function fmtNum(n, dec, dominio = null) {
  const decEfectivo = dec === undefined ? resolverDecimales(dominio).cantidad : dec;
  const v = Number(n || 0);
  if (Number.isInteger(v)) return v.toLocaleString('es-AR');
  return v.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: decEfectivo });
}

export function columnaModificacion({ label = 'Última modificación' } = {}) {
  return {
    key: 'updated_at',
    label,
    render: (r) => {
      const fecha = r?.updated_at || r?.created_at || '';
      const autor = r?.actualizado_por_nombre || r?.autor_nombre || '';
      if (!fecha && !autor) return '<span class="muted">-</span>';
      return `<div>${fecha ? fmtDateTime(fecha) : '-'}</div>${autor ? `<div class="muted text-sm">${esc(autor)}</div>` : ''}`;
    },
  };
}

export function fmtDateAr(val) {
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return String(val);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(val.getDate())}/${pad(val.getMonth() + 1)}/${anioSegunFormato(val.getFullYear())}`;
  }
  const s = String(val || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${anioSegunFormato(m[1])}`;
  return s;
}

export const fmtDate = fmtDateAr;

export function fmtDiaSemanaAr(val) {
  if (!val) return '';
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  const dia = d.toLocaleDateString('es-AR', { weekday: 'long' });
  return dia.charAt(0).toUpperCase() + dia.slice(1);
}

export function fmtDateTimeAr(val) {
  if (!val) return '';
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  const pad = (n) => String(n).padStart(2, '0');
  return `${fmtDateAr(d)}, ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function fmtHoraAr(val) {
  if (!val) return '';
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

export function fmtMonthYearAr(val) {
  if (!val) return '';
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Celda de producto en grillas de líneas: primero los códigos (SKU y código de barras), después el nombre. */
export function productoCellHtml(p) {
  if (!p) return '<span class="muted">Seleccionar producto...</span>';
  const codigos = [p.sku || p.codigo || '', p.codigo_barras || '']
    .map(c => String(c || '').trim())
    .filter((c, i, arr) => c && arr.indexOf(c) === i);
  const nombre = `<strong>${esc(p.nombre || '')}</strong>`;
  return codigos.length ? `<code>${esc(codigos.join(' · '))}</code> · ${nombre}` : nombre;
}

export function badgeForEstado(estado) {
  const e = (estado || '').toLowerCase();
  if (e.includes('entregado')) return `<span class="badge badge-entregado">${esc(estado)}</span>`;
  if (e.includes('parcial')) return `<span class="badge badge-parcial">${esc(estado)}</span>`;
  if (e.includes('cancel')) return `<span class="badge badge-cancelado">${esc(estado)}</span>`;
  return `<span class="badge badge-confirmado">${esc(estado)}</span>`;
}

export function badgeForTipo(tipo) {
  const t = (tipo || 'almacenable').toLowerCase();
  if (t === 'servicio') return '<span class="badge badge-warn">Servicio</span>';
  if (t === 'consumible') return '<span class="badge badge-confirmado">Consumible</span>';
  return '<span class="badge badge-ok">Almacenable</span>';
}

export function renderProvinciaOptions(selected = '') {
  const cur = String(selected || '').trim();
  const list = cur && !PROVINCIAS_AR.includes(cur) ? [cur, ...PROVINCIAS_AR] : PROVINCIAS_AR;
  return `<option value="">-- Seleccionar --</option>` + list
    .map(p => `<option value="${esc(p)}" ${p === cur ? 'selected' : ''}>${esc(p)}</option>`)
    .join('');
}

export function renderPuntoVentaOptions(puntosVenta = [], selectedNum = null) {
  const activos = (puntosVenta || []).filter(pv => pv.activo !== 0);
  const def = activos.find(pv => pv.es_default) || activos[0];
  const sel = selectedNum != null ? Number(selectedNum) : (def?.numero ?? 1);
  if (activos.length === 0) return '<option value="1" selected>0001 — Casa Central</option>';
  return activos.map(pv => {
    const pad = String(pv.numero).padStart(4, '0');
    return `<option value="${pv.numero}" ${Number(pv.numero) === sel ? 'selected' : ''}>${pad} — ${esc(pv.nombre || 'PV ' + pad)}</option>`;
  }).join('');
}

export function bindPuntoVentaSeq(pvSelectEl, numInputEl, tipo, apiFn, codeOrGetter = null) {
  if (!pvSelectEl || !numInputEl) return;
  pvSelectEl.addEventListener('change', async () => {
    try {
      const codeVal = typeof codeOrGetter === 'function' ? codeOrGetter() : codeOrGetter;
      const codeQs = codeVal ? `&code=${encodeURIComponent(codeVal)}` : '';
      const tipoVal = typeof tipo === 'function' ? tipo() : tipo;
      const res = await apiFn(`/api/secuencias/siguiente?tipo=${encodeURIComponent(tipoVal)}&pv=${encodeURIComponent(pvSelectEl.value)}${codeQs}`);
      if (res) {
        if (res.prefijo !== undefined) numInputEl.dataset.seqPrefijo = res.prefijo || '';
        if (res.sufijo !== undefined) numInputEl.dataset.seqSufijo = res.sufijo || '';
        if (res.padding !== undefined) numInputEl.dataset.seqPadding = String(res.padding || 8);
        if (res.numero) numInputEl.value = res.numero;
      }
    } catch (_) { /* ignore */ }
  });
}

export function formatComprobanteNumero(raw, { padding = 8, pvDefault = 1, prefijo = '', sufijo = '' } = {}) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const pad = Math.max(1, Number(padding) || 8);
  const suf = String(sufijo || '');
  const withoutSuf = suf && s.endsWith(suf) ? s.slice(0, s.length - suf.length).trim() : s;
  const m = withoutSuf.match(/^([A-Za-z-]+(?:\s+))?(\d+)(?:\s*[-/\s]\s*(\d+))?$/);
  if (!m) return s;
  const resolvedPref = m[1] ? m[1].trim() : String(prefijo || '').trim();
  const prefix = resolvedPref ? `${resolvedPref} ` : '';
  if (m[3] !== undefined) {
    const pv = String(parseInt(m[2], 10) || 0).padStart(4, '0');
    const num = String(parseInt(m[3], 10) || 0).padStart(pad, '0');
    return `${prefix}${pv}-${num}${suf}`;
  }
  const pv = String(parseInt(pvDefault, 10) || 1).padStart(4, '0');
  const num = String(parseInt(m[2], 10) || 0).padStart(pad, '0');
  return `${prefix}${pv}-${num}${suf}`;
}

export function bindNumeroPadding(numInputEl, getOpts = () => ({})) {
  if (!numInputEl || numInputEl.dataset.padBound === '1') return;
  numInputEl.dataset.padBound = '1';
  const apply = () => {
    const opts = getOpts() || {};
    const merged = {
      padding: opts.padding ?? (numInputEl.dataset.seqPadding ? Number(numInputEl.dataset.seqPadding) : undefined),
      prefijo: opts.prefijo ?? numInputEl.dataset.seqPrefijo ?? '',
      sufijo: opts.sufijo ?? numInputEl.dataset.seqSufijo ?? '',
      pvDefault: opts.pvDefault,
    };
    const formatted = formatComprobanteNumero(numInputEl.value, merged);
    if (formatted && formatted !== numInputEl.value) {
      numInputEl.value = formatted;
      numInputEl.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };
  numInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      apply();
    }
  });
  numInputEl.addEventListener('blur', apply);
  if (numInputEl.value) apply();
}

export function compressImageToDataUrl(file, { maxDim = 900, quality = 0.82 } = {}) {
  return new Promise((resolve, reject) => {
    if (!file) { resolve(''); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Archivo de imagen inválido'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function isSafeUrl(url, { allowData = false, allowDataImage = false, allowDataVideo = false } = {}) {
  const s = String(url || '').trim();
  if (!s) return false;
  if (/^(https?:\/\/|mailto:|\/)/i.test(s)) return true;
  if (allowData && /^data:/i.test(s) && !/^data:text\/html/i.test(s)) return true;
  if (allowDataImage && /^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(s)) return true;
  if (allowDataVideo && /^data:video\/(mp4|webm|ogg);base64,/i.test(s)) return true;
  return false;
}

export function sanitizeRichHtml(html) {
  if (!html) return '';
  const tpl = document.createElement('template');
  tpl.innerHTML = String(html);
  tpl.content.querySelectorAll('script,style,object,embed').forEach(el => el.remove());
  tpl.content.querySelectorAll('iframe').forEach(el => {
    const src = el.getAttribute('src') || '';
    if (!/^https:\/\/(www\.youtube\.com\/embed\/|player\.vimeo\.com\/video\/)/i.test(src)) {
      el.remove();
    }
  });
  tpl.content.querySelectorAll('*').forEach(el => {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.startsWith('on') || attr.name === 'style') el.removeAttribute(attr.name);
    }
    const tag = el.tagName;
    if (tag === 'A') {
      const href = el.getAttribute('href') || '';
      if (!isSafeUrl(href, { allowData: true })) el.removeAttribute('href');
      else {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      }
    } else if (tag === 'IMG') {
      const src = el.getAttribute('src') || '';
      if (!isSafeUrl(src, { allowDataImage: true })) el.remove();
    } else if (tag === 'VIDEO') {
      const src = el.getAttribute('src') || '';
      if (!isSafeUrl(src, { allowDataVideo: true })) el.remove();
      else el.setAttribute('controls', '');
    }
  });
  return tpl.innerHTML.trim();
}

export function setupFileDropzones(container) {
  if (!container) return;
  container.querySelectorAll('input[type="file"]').forEach((input) => {
    if (input.dataset.dropzoneReady === '1') return;
    input.dataset.dropzoneReady = '1';

    const zone = document.createElement('div');
    zone.className = 'file-dropzone';
    zone.tabIndex = 0;

    const label = document.createElement('div');
    label.className = 'file-dropzone-label';
    label.textContent = 'Arrastrá y soltá el archivo acá, o hacé clic para elegir';

    const hint = document.createElement('div');
    hint.className = 'file-dropzone-hint';
    hint.textContent = input.accept ? `Formatos: ${input.accept}` : 'Cualquier archivo';

    input.parentNode.insertBefore(zone, input);
    zone.appendChild(input);
    zone.appendChild(label);
    zone.appendChild(hint);

    const updateLabel = (files) => {
      if (files && files.length > 0) {
        label.textContent = `Archivo cargado: ${files[0].name}`;
      }
    };

    zone.addEventListener('click', () => input.click());
    zone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        input.click();
      }
    });

    ['dragenter', 'dragover'].forEach((evt) => {
      zone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        zone.classList.add('dragover');
      });
    });

    ['dragleave', 'dragend'].forEach((evt) => {
      zone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        zone.classList.remove('dragover');
      });
    });

    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      zone.classList.remove('dragover');
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      const dt = new DataTransfer();
      for (const f of files) dt.items.add(f);
      input.files = dt.files;
      updateLabel(input.files);
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    input.addEventListener('change', () => updateLabel(input.files));
  });
}

export function downloadCSV(csv, filename) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  descargarBlob(blob, filename);
}

export function exportRowsToCSV(headers, rows, filename) {
  const escCell = (v) => {
    let s = String(v ?? '').replace(/\r?\n/g, ' ');
    // Protección contra CSV Formula Injection (=, +, @, \t, \r o - no numérico)
    if (/^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-[\d.,\s]+$/.test(s))) {
      s = `'${s}`;
    }
    return /[;"\r\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    headers.map(escCell).join(';'),
    ...rows.map(r => r.map(escCell).join(';')),
  ];
  downloadCSV('\uFEFF' + lines.join('\r\n'), filename);
}

const METODOS_POR_TIPO_CUENTA = {
  efectivo: ['Efectivo', 'Transferencia', 'Otro'],
  caja: ['Efectivo', 'Transferencia', 'Otro'],
  banco: ['Transferencia', 'Cheque', 'Tarjeta de Débito', 'Tarjeta de Crédito'],
  billetera: ['MercadoPago', 'Transferencia', 'Otro'],
  cheque: ['Cheque'],
  digital: ['Transferencia', 'Otro'],
};
const ALL_METODOS_PAGO = ['Transferencia', 'Efectivo', 'Cheque', 'MercadoPago', 'Otro'];

export function getMetodosForCuenta(cuenta) {
  return METODOS_POR_TIPO_CUENTA[cuenta?.tipo] || ALL_METODOS_PAGO;
}

export function formatDocumento(raw, tipo = 'CUIT') {
  const str = String(raw || '').trim();
  if (!str) return '';
  const t = String(tipo || 'CUIT').toUpperCase();
  if (t === 'CUIT' || t === 'CUIL' || t === 'CDI') {
    const digits = str.replace(/\D/g, '').slice(0, 11);
    if (digits.length === 11) {
      return `${digits.slice(0, 2)}-${digits.slice(2, 10)}-${digits.slice(10)}`;
    }
    if (digits.length > 2 && digits.length <= 10) {
      return `${digits.slice(0, 2)}-${digits.slice(2)}`;
    }
    return digits;
  }
  if (t === 'DNI') {
    const digits = str.replace(/\D/g, '').slice(0, 9);
    if (!digits) return '';
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }
  return str;
}

export function bindDocumentoInput(inputEl, tipoSelectOrGetter = 'CUIT') {
  if (!inputEl) return;
  const getTipo = typeof tipoSelectOrGetter === 'function'
    ? tipoSelectOrGetter
    : (tipoSelectOrGetter && typeof tipoSelectOrGetter === 'object'
        ? () => tipoSelectOrGetter.value
        : () => String(tipoSelectOrGetter || 'CUIT'));
  const apply = () => {
    const formatted = formatDocumento(inputEl.value, getTipo());
    if (formatted !== inputEl.value) inputEl.value = formatted;
  };
  inputEl.addEventListener('blur', apply);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') apply();
  });
  if (tipoSelectOrGetter && typeof tipoSelectOrGetter === 'object') {
    tipoSelectOrGetter.addEventListener('change', apply);
  }
  apply();
}

export function bindCuentaMetodoSync(cuentaSelect, metodoSelect, cuentas = [], onMetodoChange = null) {
  if (!cuentaSelect || !metodoSelect) return;
  const sync = () => {
    if (String(cuentaSelect.value || '').startsWith('__')) return;
    const cta = cuentas.find(c => String(c.id) === String(cuentaSelect.value));
    const allowed = getMetodosForCuenta(cta);
    const prev = metodoSelect.value;
    metodoSelect.innerHTML = allowed.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
    metodoSelect.value = allowed.includes(prev) ? prev : allowed[0];
    if (typeof onMetodoChange === 'function') onMetodoChange(metodoSelect.value);
  };
  cuentaSelect.addEventListener('change', sync);
  sync();
}

export function isDocHidden(doc) {
  return Boolean(Number(doc?.archivado || 0) === 1 || ['Anulada', 'Anulado', 'Cancelado', 'Cancelada'].includes(doc?.estado));
}

export function filterVisibleDocs(docs = [], showHidden = false) {
  return showHidden ? docs : (docs || []).filter(d => !isDocHidden(d));
}

export function renderDocEstadoBadges(doc) {
  return badgeForEstado(doc?.estado || 'Confirmado')
    + (Number(doc?.archivado || 0) === 1 ? ' <span class="badge badge-muted">Archivado</span>' : '');
}

export function buildArchivarBulkActions({ api, toast, endpointPrefix, onDone, showHidden }) {
  const actions = [
    {
      id: 'archivar',
      label: 'Archivar',
      confirm: (sel) => {
        const n = sel.filter(d => Number(d.archivado || 0) !== 1).length;
        return n ? `¿Archivar ${n} documento(s) seleccionado(s)?` : null;
      },
      onClick: async (sel) => {
        const targets = sel.filter(d => Number(d.archivado || 0) !== 1);
        if (!targets.length) { toast('No hay documentos sin archivar en la selección', true); return; }
        let ok = 0; let errs = 0;
        for (const d of targets) {
          try { await api(`${endpointPrefix}/${d.id}/archivar`, { method: 'POST', body: JSON.stringify({ archivado: true }) }); ok++; }
          catch { errs++; }
        }
        toast(`${ok} archivado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
        await onDone();
      },
    },
  ];
  if (showHidden) {
    actions.push({
      id: 'desarchivar',
      label: 'Desarchivar',
      confirm: (sel) => {
        const n = sel.filter(d => Number(d.archivado || 0) === 1).length;
        return n ? `¿Desarchivar ${n} documento(s) seleccionado(s)?` : null;
      },
      onClick: async (sel) => {
        const targets = sel.filter(d => Number(d.archivado || 0) === 1);
        if (!targets.length) { toast('No hay documentos archivados en la selección', true); return; }
        let ok = 0; let errs = 0;
        for (const d of targets) {
          try { await api(`${endpointPrefix}/${d.id}/archivar`, { method: 'POST', body: JSON.stringify({ archivado: false }) }); ok++; }
          catch { errs++; }
        }
        toast(`${ok} desarchivado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
        await onDone();
      },
    });
  }
  return actions;
}

export function mountPasswordToggles(root = document) {
  const scope = root?.querySelectorAll ? root : document;
  scope.querySelectorAll('input[type="password"]').forEach((input) => {
    if (input.dataset.noToggle === '1' || input.dataset.passwordToggleMounted === '1') return;
    if (input.closest('[data-no-password-toggle]')) return;
    // Skip integration API keys/secrets unless explicitly allowed
    const name = `${input.name || ''} ${input.id || ''}`.toLowerCase();
    if (/(consumer_secret|consumer_key|client_secret|client_id|api_key|apikey|secret_key|webhook_secret)/.test(name) && input.dataset.allowToggle !== '1') return;
    const parent = input.parentElement;
    if (!parent) return;
    input.dataset.passwordToggleMounted = '1';
    const wrap = document.createElement('div');
    wrap.className = 'password-wrap';
    parent.insertBefore(wrap, input);
    wrap.appendChild(input);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'password-toggle-btn';
    btn.setAttribute('aria-label', 'Mostrar contraseña');
    btn.setAttribute('title', 'Mostrar contraseña');
    btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>';
    btn.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
      btn.setAttribute('title', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
      btn.innerHTML = show
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.58 10.58a2 2 0 1 0 2.83 2.83"/><path d="M9.36 5.37A10.94 10.94 0 0 1 12 5c6.5 0 10 7 10 7a17.3 17.3 0 0 1-4.07 4.93M6.61 6.61A17.28 17.28 0 0 0 2 12s3.5 7 10 7a10.94 10.94 0 0 0 5.39-1.39"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>';
      input.focus({ preventScroll: true });
    });
    wrap.appendChild(btn);
  });
}

export const fmtDateTime = fmtDateTimeAr;
export { ICONS, renderActionBtn } from './icons.js';
export { mountAvatarUploader } from './avatarUploader.js';

// ── Armonización UI: badge de estado único + carga con error visible ────────

const BADGE_ESTADO_MAPA = Object.freeze({
  borrador: ['badge-muted', 'Borrador'],
  presupuesto: ['badge-info', 'Presupuesto'],
  solicitado: ['badge-info', 'Solicitado'],
  abierta: ['badge-info', 'Abierta'],
  abierto: ['badge-info', 'Abierto'],
  generada: ['badge-warn', 'Generada'],
  activo: ['badge-ok', 'Activo'],
  activa: ['badge-ok', 'Activa'],
  pendiente: ['badge-warn', 'Pendiente'],
  encolada: ['badge-warn', 'Encolada'],
  confirmado: ['badge-ok', 'Confirmado'],
  confirmada: ['badge-ok', 'Confirmada'],
  aprobada: ['badge-ok', 'Aprobada'],
  aprobada_ac: ['badge-ok', 'Aprobada'],
  entregada: ['badge-ok', 'Entregada'],
  entregado: ['badge-ok', 'Entregado'],
  enviada: ['badge-ok', 'Enviada'],
  enviado: ['badge-ok', 'Enviado'],
  resuelto: ['badge-ok', 'Resuelto'],
  conciliado: ['badge-ok', 'Conciliado'],
  'en produccion': ['badge-warn', 'En producción'],
  'en analisis': ['badge-info', 'En análisis'],
  'en reparacion': ['badge-warn', 'En reparación'],
  'esperando cliente': ['badge-warn', 'Esperando cliente'],
  'entrega parcial': ['badge-info', 'Entrega parcial'],
  pausada: ['badge-warn', 'Pausada'],
  fallida: ['badge-danger', 'Fallida'],
  fallido: ['badge-danger', 'Fallido'],
  morosa: ['badge-danger', 'Morosa'],
  rechazada: ['badge-danger', 'Rechazada'],
  anulada: ['badge-danger', 'Anulada'],
  anulado: ['badge-danger', 'Anulado'],
  cerrada: ['badge-muted', 'Cerrada'],
  cerrado: ['badge-muted', 'Cerrado'],
  cancelada: ['badge-muted', 'Cancelada'],
  cancelado: ['badge-muted', 'Cancelado'],
  ignorado: ['badge-muted', 'Ignorado'],
  inactiva: ['badge-muted', 'Inactiva'],
  inactivo: ['badge-muted', 'Inactivo'],
  'conciliado_parcial': ['badge-info', 'Conciliado parcial'],
  parcial: ['badge-info', 'Parcial'],
});

/**
 * Badge de estado único para todas las vistas. El segundo parámetro
 * (dominio) hoy no cambia el mapa — queda para overrides puntuales sin
 * romper la firma cuando un módulo necesite variantes propias.
 */
/**
 * Avatar de iniciales para personas usuarias. El color se deriva del
 * identificador de forma determinista, sin foto cargada. Acepta el
 * usuario completo o un nombre suelto.
 */
export function avatarHtml(usuarioOTexto, { clase = '' } = {}) {
  if (typeof usuarioOTexto === 'object' && usuarioOTexto !== null && usuarioOTexto.username === 'vagnora.bot') {
    return `<span class="avatar avatar-bot ${esc(clase)}" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 8V4.5"/><circle cx="12" cy="3.2" r="1.3" fill="currentColor" stroke="none"/><rect x="4" y="8" width="16" height="11" rx="4"/><path d="M3 12.5v3M21 12.5v3"/><circle cx="9" cy="13" r="1.15" fill="currentColor" stroke="none"/><circle cx="15" cy="13" r="1.15" fill="currentColor" stroke="none"/><path d="M9.3 16.4q2.7 1.9 5.4 0"/></svg></span>`;
  }
  const texto = typeof usuarioOTexto === 'string'
    ? usuarioOTexto
    : String(usuarioOTexto?.nombre || usuarioOTexto?.username || '');
  const partes = texto.trim().split(/\s+/).filter(Boolean);
  const iniciales = ((partes[0]?.[0] || '') + (partes[1]?.[0] || '')).toUpperCase() || '?';
  const semilla = typeof usuarioOTexto === 'object' && usuarioOTexto !== null && usuarioOTexto.id != null
    ? String(usuarioOTexto.id)
    : texto;
  let hash = 0;
  for (let i = 0; i < semilla.length; i++) hash = (hash * 31 + semilla.charCodeAt(i)) >>> 0;
  return `<span class="avatar avatar-h${hash % 8} ${esc(clase)}" aria-hidden="true">${esc(iniciales)}</span>`;
}

export function estadoBadge(valor, _dominio = null) {
  const original = String(valor ?? '').trim();
  if (!original) return '<span class="badge badge-muted">—</span>';
  const clave = original.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const entrada = BADGE_ESTADO_MAPA[clave];
  if (entrada) return `<span class="badge ${entrada[0]}">${esc(entrada[1])}</span>`;
  if (clave.includes('parcial')) return `<span class="badge badge-info">${esc(original)}</span>`;
  return `<span class="badge badge-muted">${esc(original)}</span>`;
}

/**
 * Carga Promise.all tolerante: cada ítem cae a su fallback sin tumbar el
 * resto y cuenta cuántos fallaron, para poder mostrar un aviso visible
 * en vez de disfrazar el error como lista vacía.
 * Uso: const { valores, fallos } = await cargarConFallback([fn1, fn2], [[], []]);
 */
export async function cargarConFallback(fabricas = [], fallbacks = []) {
  let fallos = 0;
  const valores = await Promise.all((fabricas || []).map((fn, i) => Promise.resolve()
    .then(() => fn())
    .catch(() => { fallos += 1; return fallbacks[i]; })));
  return { valores, fallos };
}

export function bannerErrorCargaHTML(mensaje = 'No se pudo cargar la información. Reintentá en unos segundos.') {
  return `<div class="card mb-md"><p class="muted">${esc(mensaje)}</p></div>`;
}

/**
 * Links directos de mapas para una dirección/coordenada (sin API key):
 * con lat/lng válidos abre el punto exacto; sin coordenadas, Google Maps
 * busca por el texto de la dirección.
 */
export function linkMapa({ lat = null, lng = null, direccion = '', localidad = '', provincia = '' } = {}) {
  const latN = Number(lat);
  const lngN = Number(lng);
  const conCoords = Number.isFinite(latN) && Number.isFinite(lngN) && latN >= -90 && latN <= 90 && lngN >= -180 && lngN <= 180 && String(lat ?? '') !== '' && String(lng ?? '') !== '';
  if (conCoords) {
    const punto = `${latN},${lngN}`;
    return {
      googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(punto)}`,
      wazeUrl: `https://waze.com/ul?ll=${encodeURIComponent(punto)}&navigate=yes`,
    };
  }
  const texto = [direccion, localidad, provincia].map((p) => String(p || '').trim()).filter(Boolean).join(', ');
  if (!texto) return { googleMapsUrl: null, wazeUrl: null };
  return {
    googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(texto)}`,
    wazeUrl: `https://waze.com/ul?q=${encodeURIComponent(texto)}&navigate=yes`,
  };
}

const TRACKING_PROVEEDORES = [
  {
    claves: ['correo argentino', 'correo', 'micorreo', 'paq.ar', 'paqar', 'paq'],
    proveedor: 'Correo Argentino',
    armarUrl: (codigo) => `https://www.correoargentino.com.ar/seguimiento-envio?codigo=${encodeURIComponent(codigo)}`,
  },
  {
    claves: ['andreani'],
    proveedor: 'Andreani',
    armarUrl: (codigo) => `https://www.andreani.com/seguimiento?numero=${encodeURIComponent(codigo)}`,
  },
  {
    claves: ['oca'],
    proveedor: 'OCA',
    armarUrl: (codigo) => `https://www.oca.com.ar/Envios/Tracking?codigo=${encodeURIComponent(codigo)}`,
  },
  {
    claves: ['ocasa'],
    proveedor: 'OCASA',
    armarUrl: (codigo) => `https://www.ocasa.com.ar/seguimiento/${encodeURIComponent(codigo)}`,
  },
];

function normalizarNombreProveedor(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Link directo al seguimiento del transportista (Fase 0, sin API):
 * tolerante a mayúsculas y acentos en el nombre del proveedor.
 */
export function linkSeguimientoEnvio({ codigo_seguimiento = '', transportista = '', proveedor_envio = '', metodo_envio = '' } = {}) {
  const codigo = String(codigo_seguimiento || '').trim();
  const nombreCrudo = String(proveedor_envio || metodo_envio || transportista || '').trim();
  if (!codigo) return { proveedor: nombreCrudo || null, url: null, codigo: null };
  const buscado = normalizarNombreProveedor(nombreCrudo);
  const hallado = TRACKING_PROVEEDORES.find((tp) => tp.claves.some((c) => buscado === c))
    || TRACKING_PROVEEDORES.find((tp) => tp.claves.some((c) => buscado.includes(c)));
  if (!hallado) return { proveedor: nombreCrudo || null, url: null, codigo };
  return { proveedor: hallado.proveedor, url: hallado.armarUrl(codigo), codigo };
}

/** Etiquetas de tarea: parsea etiquetas_json a chips compactos (tokens). */
export function etiquetasTareaChips(json) {
  let lista = [];
  try { const parsed = JSON.parse(json || '[]'); if (Array.isArray(parsed)) lista = parsed; } catch { lista = []; }
  return lista.slice(0, 4).map((e) => `<span class="badge badge-muted">${esc(String(e))}</span>`).join(' ');
}

/** Progreso de checklist de tarea: hechos/total para mostrar en tarjetas. */
export function progresoChecklist(json) {
  let lista = [];
  try { const parsed = JSON.parse(json || '[]'); if (Array.isArray(parsed)) lista = parsed; } catch { lista = []; }
  const total = lista.length;
  const hechos = lista.filter((it) => it?.hecho).length;
  return { hechos, total, texto: total ? `${hechos}/${total}` : '' };
}

let ctxAvisoGlobal = null;
/** Beep corto de aviso (misma onda que el de mensajes): extra, nunca bloquea. */
export function sonarAvisoNotificacion() {
  try {
    ctxAvisoGlobal ||= new (window.AudioContext || window.webkitAudioContext)();
    void ctxAvisoGlobal.resume?.();
    const osc = ctxAvisoGlobal.createOscillator();
    const gan = ctxAvisoGlobal.createGain();
    const t0 = ctxAvisoGlobal.currentTime;
    osc.frequency.value = 880;
    gan.gain.setValueAtTime(0.3, t0);
    gan.gain.exponentialRampToValueAtTime(0.001, t0 + 0.16);
    osc.connect(gan).connect(ctxAvisoGlobal.destination);
    osc.start(t0);
    osc.stop(t0 + 0.18);
    const osc2 = ctxAvisoGlobal.createOscillator();
    const gan2 = ctxAvisoGlobal.createGain();
    osc2.frequency.value = 1174;
    gan2.gain.setValueAtTime(0.24, t0 + 0.09);
    gan2.gain.exponentialRampToValueAtTime(0.001, t0 + 0.31);
    osc2.connect(gan2).connect(ctxAvisoGlobal.destination);
    osc2.start(t0 + 0.09);
    osc2.stop(t0 + 0.33);
  } catch { /* el sonido es un extra */ }
}
