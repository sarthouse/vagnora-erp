import { esc, getHora24, partesEnZona, parseWall, armWall, textoPicker } from './format.js';
import { renderActionBtn } from './icons.js';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Selector de fecha y hora propio (el desplegable nativo no se puede
 * estilizar). El valor vive en un input oculto como hora pared
 * «AAAA-MM-DDTHH:mm» en la zona horaria configurada; el texto visible
 * respeta el formato de fecha y de hora (12 o 24) de Parámetros técnicos.
 */
export function mountDateTimePicker(host, { id = null, name = null, dataField = null, value = '', required = false, disabled = false, readonly = false, onChange = null } = {}) {
  if (!host) return null;
  const es24 = getHora24();
  host.innerHTML = `
    <span class="dtp-wrap">
      <input type="hidden"${id ? ` id="${esc(id)}"` : ''}${name ? ` name="${esc(name)}"` : ''}${dataField || name ? ` data-field="${esc(dataField || name)}"` : ''} value="${esc(value || '')}">
      <span class="dtp-control">
        <input type="text" class="input dtp-texto" readonly value="${esc(textoPicker(value || ''))}" placeholder="${es24 ? 'dd/mm/aaaa, hh:mm' : 'dd/mm/aaaa, hh:mm a. m.'}" aria-label="Fecha y hora elegida"${required ? ' required' : ''}${disabled ? ' disabled' : ''}>
        ${renderActionBtn({ icon: 'clock', title: 'Elegir fecha y hora', className: 'dtp-btn', disabled: disabled || readonly, attrs: { 'aria-haspopup': 'dialog', 'aria-expanded': 'false' } })}
      </span>
      <span class="dtp-panel" hidden role="dialog" aria-label="Elegir fecha y hora">
        <span class="dtp-head">
          <button type="button" class="dtp-nav" data-dtp-mes="-1" aria-label="Mes anterior">‹</button>
          <strong class="dtp-mes-label"></strong>
          <button type="button" class="dtp-nav" data-dtp-mes="1" aria-label="Mes siguiente">›</button>
        </span>
        <span class="dtp-semana">${DIAS.map((d) => `<span>${d}</span>`).join('')}</span>
        <span class="dtp-grilla"></span>
        <span class="dtp-hora-row">
          <label>Hora <input type="number" class="input dtp-hora" min="${es24 ? 0 : 1}" max="${es24 ? 23 : 12}" step="1"></label>
          <label>Minutos <input type="number" class="input dtp-minuto" min="0" max="59" step="1"></label>
          ${es24 ? '' : '<label>Período <select class="input dtp-ampm"><option value="am">a. m.</option><option value="pm">p. m.</option></select></label>'}
        </span>
        <span class="dtp-pie">
          <button type="button" class="btn btn-sm" data-dtp-borrar>Borrar</button>
          <button type="button" class="btn btn-sm" data-dtp-hoy>Hoy</button>
          <button type="button" class="btn btn-sm btn-primary" data-dtp-ok>Aceptar</button>
        </span>
      </span>
    </span>`;

  const wrap = host.querySelector('.dtp-wrap');
  const hidden = host.querySelector('input[type="hidden"]');
  const texto = host.querySelector('.dtp-texto');
  const btn = host.querySelector('.dtp-btn');
  const panel = host.querySelector('.dtp-panel');
  const mesLabel = host.querySelector('.dtp-mes-label');
  const grilla = host.querySelector('.dtp-grilla');
  const inpHora = host.querySelector('.dtp-hora');
  const inpMin = host.querySelector('.dtp-minuto');
  const selAmpm = host.querySelector('.dtp-ampm');

  let seleccion = parseWall(value || '');
  const partesActuales = () => partesEnZona(new Date());
  let vista = seleccion ? { anio: seleccion.anio, mes: seleccion.mes } : (() => { const p = partesActuales(); return { anio: p.anio, mes: p.mes }; })();

  const cerrar = () => { panel.hidden = true; btn?.setAttribute('aria-expanded', 'false'); };
  const abrir = () => {
    panel.hidden = false;
    btn?.setAttribute('aria-expanded', 'true');
    render();
    const r = wrap.getBoundingClientRect();
    const cabeArriba = r.top > panel.offsetHeight + 16;
    panel.classList.toggle('dtp-panel-abajo', !cabeArriba);
  };

  const commit = () => {
    const wall = armWall(seleccion);
    hidden.value = wall;
    texto.value = textoPicker(wall);
    hidden.dispatchEvent(new Event('change', { bubbles: true }));
    hidden.dispatchEvent(new Event('input', { bubbles: true }));
    onChange?.(wall);
  };

  const render = () => {
    mesLabel.textContent = `${MESES[vista.mes - 1]} de ${vista.anio}`;
    const hoyP = partesActuales();
    const primero = Date.UTC(vista.anio, vista.mes - 1, 1);
    const offset = (new Date(primero).getUTCDay() + 6) % 7;
    const inicio = primero - offset * 86400000;
    let html = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(inicio + i * 86400000);
      const anio = d.getUTCFullYear(); const mes = d.getUTCMonth() + 1; const dia = d.getUTCDate();
      const esFuera = mes !== vista.mes;
      const esSel = seleccion && seleccion.anio === anio && seleccion.mes === mes && seleccion.dia === dia;
      const esHoy = hoyP.anio === anio && hoyP.mes === mes && hoyP.dia === dia;
      html += `<button type="button" class="dtp-dia${esFuera ? ' fuera' : ''}${esSel ? ' seleccionado' : ''}${esHoy ? ' hoy' : ''}" data-dtp-dia="${anio}-${pad2(mes)}-${pad2(dia)}">${dia}</button>`;
    }
    grilla.innerHTML = html;
    grilla.querySelectorAll('[data-dtp-dia]').forEach((b) => {
      b.addEventListener('click', () => {
        const [anio, mes, dia] = b.dataset.dtpDia.split('-').map(Number);
        seleccion = { anio, mes, dia, hora: seleccion?.hora ?? 9, minuto: seleccion?.minuto ?? 0 };
        vista = { anio, mes };
        commit();
        render();
      });
    });
    const p = seleccion || { hora: 9, minuto: 0 };
    if (es24) {
      inpHora.value = String(p.hora);
    } else {
      inpHora.value = String(p.hora % 12 || 12);
      if (selAmpm) selAmpm.value = p.hora < 12 ? 'am' : 'pm';
    }
    inpMin.value = pad2(p.minuto);
  };

  const leerHora = () => {
    let hora = Math.trunc(Number(inpHora.value));
    const minuto = Math.min(59, Math.max(0, Math.trunc(Number(inpMin.value) || 0)));
    if (!Number.isFinite(hora)) hora = 9;
    if (es24) {
      hora = Math.min(23, Math.max(0, hora));
    } else {
      hora = Math.min(12, Math.max(1, hora));
      hora = (hora % 12) + (selAmpm?.value === 'pm' ? 12 : 0);
    }
    if (!seleccion) { const p = partesActuales(); seleccion = { anio: p.anio, mes: p.mes, dia: p.dia, hora: 9, minuto: 0 }; }
    seleccion.hora = hora;
    seleccion.minuto = minuto;
    commit();
  };
  inpHora?.addEventListener('change', leerHora);
  inpMin?.addEventListener('change', leerHora);
  selAmpm?.addEventListener('change', leerHora);

  panel.querySelectorAll('[data-dtp-mes]').forEach((b) => {
    b.addEventListener('click', () => {
      const delta = Number(b.dataset.dtpMes);
      const total = vista.anio * 12 + (vista.mes - 1) + delta;
      vista = { anio: Math.floor(total / 12), mes: (total % 12) + 1 };
      render();
    });
  });
  panel.querySelector('[data-dtp-borrar]')?.addEventListener('click', () => {
    seleccion = null;
    commit();
    render();
    cerrar();
  });
  panel.querySelector('[data-dtp-hoy]')?.addEventListener('click', () => {
    const p = partesActuales();
    seleccion = { anio: p.anio, mes: p.mes, dia: p.dia, hora: p.hora, minuto: p.minuto };
    vista = { anio: p.anio, mes: p.mes };
    commit();
    cerrar();
  });
  panel.querySelector('[data-dtp-ok]')?.addEventListener('click', cerrar);

  btn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (panel.hidden) abrir(); else cerrar();
  });
  panel.addEventListener('click', (e) => e.stopPropagation());
  const alDocumento = (e) => {
    if (!host.isConnected) { document.removeEventListener('click', alDocumento); return; }
    if (!panel.hidden && !wrap.contains(e.target)) cerrar();
  };
  document.addEventListener('click', alDocumento);
  const alTecla = (e) => {
    if (e.key === 'Escape' && !panel.hidden) cerrar();
  };
  document.addEventListener('keydown', alTecla);

  return {
    setValue(wall) {
      seleccion = parseWall(wall || '');
      hidden.value = wall || '';
      texto.value = textoPicker(wall || '');
      if (seleccion) vista = { anio: seleccion.anio, mes: seleccion.mes };
      render();
    },
    getValue: () => hidden.value,
    focus: () => btn?.focus(),
  };
}
