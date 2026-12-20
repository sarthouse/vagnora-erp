import { api, toast } from '../../../lib/api.js';
import { TIPOS_FIRMA_ELECTRONICA } from '../../../lib/ssotConstants.js';
import { esc, fmtDateTimeAr } from '../../../lib/format.js';
import { createModal } from '../../../lib/engine/index.js';

const TIPO_FIRMA_LABEL = {
  [TIPOS_FIRMA_ELECTRONICA.INTERNA_REAUTH]: 'Confirmación con contraseña',
  [TIPOS_FIRMA_ELECTRONICA.TRAZO_CANVAS]: 'Firma dibujada en pantalla',
  [TIPOS_FIRMA_ELECTRONICA.ENLACE_EXTERNO]: 'Firma por enlace enviado',
};

/** Inicializa un canvas simple de firma manuscrita y devuelve getter de path SVG (`M x y L x y...`). */
export function bindSignatureCanvas(canvas, clearBtn = null) {
  if (!canvas) return () => '';
  const ctx = canvas.getContext('2d');
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim();
  let drawing = false;
  let paths = [];
  let current = [];

  const getPos = (e) => {
    const r = canvas.getBoundingClientRect();
    const pt = e.touches ? e.touches[0] : e;
    return {
      x: Math.round(((pt.clientX - r.left) / (r.width || 1)) * canvas.width),
      y: Math.round(((pt.clientY - r.top) / (r.height || 1)) * canvas.height),
    };
  };

  const start = (e) => {
    e.preventDefault();
    drawing = true;
    const p = getPos(e);
    current = [p];
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const move = (e) => {
    if (!drawing) return;
    e.preventDefault();
    const p = getPos(e);
    current.push(p);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };
  const end = () => {
    if (!drawing) return;
    drawing = false;
    if (current.length > 1) paths.push(current);
    current = [];
  };

  canvas.addEventListener('mousedown', start);
  canvas.addEventListener('mousemove', move);
  window.addEventListener('mouseup', end);
  canvas.addEventListener('touchstart', start, { passive: false });
  canvas.addEventListener('touchmove', move, { passive: false });
  canvas.addEventListener('touchend', end);

  clearBtn?.addEventListener('click', () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    paths = [];
  });

  return () => paths.map(pts => `M ${pts[0].x} ${pts[0].y} ` + pts.slice(1).map(p => `L ${p.x} ${p.y}`).join(' ')).join(' ').trim();
}

/**
 * Modal reutilizable de Firma Electrónica (Ley 25.506 Art. 5) para cualquier entidad firmable.
 */
export async function openFirmaModal({ entidadTipo, entidadId, titulo = 'Documento', onSigned = null } = {}) {
  const firmas = await api(`/api/firmas/${entidadTipo}/${entidadId}`).catch(() => []);
  const invalidCount = firmas.filter(f => f.integridad_valida === false).length;

  createModal({
    title: `Firma Electrónica · ${titulo}`,
    size: 'lg',
    bodyHtml: `
      ${invalidCount ? '<div class="badge badge-danger">Advertencia: el documento fue modificado con posterioridad a una o más firmas.</div>' : ''}
      <div class="card">
        <div class="card-header"><strong>Firmas registradas (${firmas.length})</strong></div>
        ${firmas.length ? `
          <div class="tb-widgets-cfg">
            ${firmas.map(f => `
              <div class="card">
                <div>
                  <strong>${esc(f.firmante_nombre)}</strong>
                  ${f.firmante_dni ? ` <span class="muted">(${esc(f.firmante_tipo_doc || 'Doc')}: ${esc(f.firmante_dni)})</span>` : ''}
                  <span class="badge ${f.integridad_valida ? 'badge-ok' : 'badge-danger'}">${f.integridad_valida ? 'Integridad OK' : 'Modificado post-firma'}</span>
                </div>
                <div class="muted">${esc(TIPO_FIRMA_LABEL[f.tipo_firma] || f.tipo_firma)} · ${fmtDateTimeAr(f.firmado_at)} · Verificación: <code>${esc(String(f.documento_hash_sha256).slice(0, 12))}…</code></div>
              </div>
            `).join('')}
          </div>
        ` : '<p class="muted">Este documento aún no tiene firmas electrónicas.</p>'}
      </div>

      <form id="form-firma-interna" class="form-grid">
        <label>
          <span>Método de firma</span>
          <select name="tipo_firma" id="firma-tipo-sel">
            <option value="${TIPOS_FIRMA_ELECTRONICA.INTERNA_REAUTH}">Confirmar con contraseña</option>
            <option value="${TIPOS_FIRMA_ELECTRONICA.TRAZO_CANVAS}">Trazo manuscrito en pantalla</option>
          </select>
        </label>
        <label id="firma-pass-wrap">
          <span>Contraseña del usuario *</span>
          <input type="password" name="password" placeholder="Tu contraseña actual" />
        </label>
        <div class="full hidden" id="firma-canvas-wrap">
          <div class="card-header">
            <span class="field-title">Dibujá tu firma</span>
            <button type="button" class="btn btn-sm" id="btn-firma-clear">Limpiar</button>
          </div>
          <canvas id="firma-canvas" class="firma-canvas" width="520" height="140"></canvas>
        </div>
        <div class="full actions">
          <button type="submit" class="btn btn-primary">Firmar Documento</button>
          <button type="button" class="btn" id="btn-firma-gen-link">Generar enlace externo (7 días)</button>
        </div>
      </form>
      <div id="firma-link-result" class="hidden"></div>
    `,
    footerHtml: '<div class="actions"><button type="button" class="btn" data-ve-cancel>Cerrar</button></div>',
    onMount: (el, cleanup) => {
      el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
      const tipoSel = el.querySelector('#firma-tipo-sel');
      const passWrap = el.querySelector('#firma-pass-wrap');
      const canvasWrap = el.querySelector('#firma-canvas-wrap');
      const getSvgPath = bindSignatureCanvas(el.querySelector('#firma-canvas'), el.querySelector('#btn-firma-clear'));

      tipoSel?.addEventListener('change', () => {
        const isCanvas = tipoSel.value === TIPOS_FIRMA_ELECTRONICA.TRAZO_CANVAS;
        passWrap?.classList.toggle('hidden', isCanvas);
        canvasWrap?.classList.toggle('hidden', !isCanvas);
      });

      el.querySelector('#form-firma-interna')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const tipo = fd.get('tipo_firma');
        try {
          await api('/api/firmas/interna', {
            method: 'POST',
            body: JSON.stringify({
              entidad_tipo: entidadTipo,
              entidad_id: entidadId,
              tipo_firma: tipo,
              password: fd.get('password') || '',
              trazo_svg_data: tipo === TIPOS_FIRMA_ELECTRONICA.TRAZO_CANVAS ? getSvgPath() : '',
            }),
          });
          toast('Firma electrónica registrada');
          cleanup();
          await onSigned?.();
        } catch (err) {
          toast(err.message, true);
        }
      });

      el.querySelector('#btn-firma-gen-link')?.addEventListener('click', async () => {
        try {
          const res = await api('/api/firmas/enlace', {
            method: 'POST',
            body: JSON.stringify({ entidad_tipo: entidadTipo, entidad_id: entidadId, dias_validez: 7 }),
          });
          const fullUrl = `${window.location.origin}${res.url}`;
          const out = el.querySelector('#firma-link-result');
          out.classList.remove('hidden');
          out.innerHTML = `<div class="card"><strong>Enlace público de firma:</strong> <input type="text" readonly class="input-sm" value="${esc(fullUrl)}" /></div>`;
          try { await navigator.clipboard?.writeText(fullUrl); toast('Enlace copiado al portapapeles'); } catch { toast('Enlace generado'); }
        } catch (err) {
          toast(err.message, true);
        }
      });
    },
  });
}
