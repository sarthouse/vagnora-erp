import { esc } from '../format.js';

const DIAS_SEMANA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const toIso = (d) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const parseIso = (iso) => {
  const [y, m, d] = String(iso || toIso(new Date())).slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};

const addDays = (d, n) => {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  return copy;
};

const mondayOf = (d) => {
  const day = (d.getDay() + 6) % 7; // 0 = Lun .. 6 = Dom
  return addDays(d, -day);
};

const TIPO_CLASS = {
  reunion: 've-cal-chip--reunion',
  entrega: 've-cal-chip--entrega',
  recordatorio: 've-cal-chip--recordatorio',
  hito: 've-cal-chip--hito',
  tarea: 've-cal-chip--tarea',
};

const TIPO_LABEL = {
  reunion: 'Reunión',
  entrega: 'Entrega',
  recordatorio: 'Recordatorio',
  hito: 'Hito',
  tarea: 'Tarea',
};

/**
 * Motor agnóstico de calendario (Mes, Semana y Agenda) usando tokens del design system.
 * @param {HTMLElement} container
 * @param {{
 *   events?: Array<{ id?: any, uid?: string, titulo: string, fecha: string, fecha_fin?: string, tipo?: string, estado?: string, proyecto_nombre?: string }>,
 *   mode?: 'month'|'week'|'agenda',
 *   currentDate?: string,
 *   emptyText?: string,
 *   onEventClick?: (ev: any) => void,
 *   onDateClick?: (iso: string) => void,
 * }} [opts]
 */
export function renderCalendarView(container, opts = {}) {
  if (!container) return;
  const events = Array.isArray(opts.events) ? opts.events : [];
  let mode = opts.mode || (window.innerWidth <= 768 ? 'agenda' : 'month');
  let cursor = parseIso(opts.currentDate);
  const hoyIso = toIso(new Date());

  const eventsByDay = (iso) => events.filter((e) => {
    const start = String(e.fecha || e.fecha_inicio || '').slice(0, 10);
    const end = String(e.fecha_fin || start).slice(0, 10);
    return start && iso >= start && iso <= end;
  });

  const renderChip = (ev, idx) => {
    const cls = TIPO_CLASS[ev.tipo] || 've-cal-chip--tarea';
    const hora = !ev.todo_el_dia && String(ev.fecha_inicio || '').length > 10
      ? `<span class="ve-cal-chip-time">${esc(String(ev.fecha_inicio).slice(11, 16))}</span> `
      : '';
    return `<button type="button" class="ve-cal-chip ${cls}" data-cal-ev="${idx}" title="${esc(ev.titulo)}">${hora}${esc(ev.titulo)}</button>`;
  };

  const formatRangeTitle = () => {
    if (mode === 'week') {
      const start = mondayOf(cursor);
      const end = addDays(start, 6);
      return `${start.getDate()} ${MESES[start.getMonth()].slice(0, 3)} – ${end.getDate()} ${MESES[end.getMonth()].slice(0, 3)} ${end.getFullYear()}`;
    }
    return `${MESES[cursor.getMonth()]} ${cursor.getFullYear()}`;
  };

  const indexedEvents = events.map((e, i) => ({ ...e, __idx: i }));

  const draw = () => {
    let bodyHtml = '';

    if (mode === 'month') {
      const firstOfMonth = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
      const gridStart = mondayOf(firstOfMonth);
      const cells = [];
      for (let i = 0; i < 42; i++) {
        const d = addDays(gridStart, i);
        const iso = toIso(d);
        const inMonth = d.getMonth() === cursor.getMonth();
        const isToday = iso === hoyIso;
        const dayEvs = indexedEvents.filter((e) => {
          const s = String(e.fecha || e.fecha_inicio || '').slice(0, 10);
          const f = String(e.fecha_fin || s).slice(0, 10);
          return s && iso >= s && iso <= f;
        });
        const visible = dayEvs.slice(0, 3);
        const extra = dayEvs.length - visible.length;
        cells.push(`
          <div class="ve-cal-cell ${inMonth ? '' : 'is-out'} ${isToday ? 'is-today' : ''}" data-cal-day="${iso}">
            <div class="ve-cal-day-head">
              <span class="ve-cal-day-num">${d.getDate()}</span>
              ${extra > 0 ? `<span class="ve-cal-more">+${extra}</span>` : ''}
            </div>
            <div class="ve-cal-day-list">${visible.map((ev) => renderChip(ev, ev.__idx)).join('')}</div>
          </div>
        `);
      }
      bodyHtml = `
        <div class="ve-cal-weekdays">${DIAS_SEMANA.map((w) => `<div class="ve-cal-weekday">${w}</div>`).join('')}</div>
        <div class="ve-cal-grid">${cells.join('')}</div>
      `;
    } else if (mode === 'week') {
      const start = mondayOf(cursor);
      const cols = [];
      for (let i = 0; i < 7; i++) {
        const d = addDays(start, i);
        const iso = toIso(d);
        const dayEvs = indexedEvents.filter((e) => {
          const s = String(e.fecha || e.fecha_inicio || '').slice(0, 10);
          const f = String(e.fecha_fin || s).slice(0, 10);
          return s && iso >= s && iso <= f;
        });
        cols.push(`
          <div class="ve-cal-week-col ${iso === hoyIso ? 'is-today' : ''}" data-cal-day="${iso}">
            <div class="ve-cal-week-head">${DIAS_SEMANA[i]} <strong>${d.getDate()}</strong></div>
            <div class="ve-cal-week-list">
              ${dayEvs.length ? dayEvs.map((ev) => renderChip(ev, ev.__idx)).join('') : '<span class="ve-cal-empty-day">-</span>'}
            </div>
          </div>
        `);
      }
      bodyHtml = `<div class="ve-cal-week">${cols.join('')}</div>`;
    } else {
      const sorted = [...indexedEvents].sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')));
      bodyHtml = sorted.length
        ? `<div class="ve-cal-agenda">${sorted.map((ev) => `
            <button type="button" class="ve-cal-agenda-row" data-cal-ev="${ev.__idx}">
              <span class="ve-cal-agenda-date">${esc(String(ev.fecha || '').slice(0, 10))}</span>
              <span class="ve-cal-chip ${TIPO_CLASS[ev.tipo] || 've-cal-chip--tarea'}">${esc(TIPO_LABEL[ev.tipo] || ev.tipo || 'Evento')}</span>
              <span class="ve-cal-agenda-title">${esc(ev.titulo)}</span>
              <span class="ve-cal-agenda-meta">${esc(ev.proyecto_nombre || ev.responsable_nombre || '')}</span>
            </button>
          `).join('')}</div>`
        : `<p class="muted">${esc(opts.emptyText || 'Sin eventos ni vencimientos programados.')}</p>`;
    }

    container.innerHTML = `
      <div class="ve-cal">
        <div class="ve-cal-toolbar">
          <div class="ve-cal-nav">
            <button type="button" class="btn btn-sm" data-cal-nav="prev" aria-label="Anterior">‹</button>
            <button type="button" class="btn btn-sm" data-cal-nav="today">Hoy</button>
            <button type="button" class="btn btn-sm" data-cal-nav="next" aria-label="Siguiente">›</button>
            <strong class="ve-cal-title">${esc(formatRangeTitle())}</strong>
          </div>
          <div class="pill-group ve-cal-modes" role="tablist">
            <button type="button" class="pill ${mode === 'month' ? 'active' : ''}" data-cal-mode="month" role="tab" aria-selected="${mode === 'month'}">Mes</button>
            <button type="button" class="pill ${mode === 'week' ? 'active' : ''}" data-cal-mode="week" role="tab" aria-selected="${mode === 'week'}">Semana</button>
            <button type="button" class="pill ${mode === 'agenda' ? 'active' : ''}" data-cal-mode="agenda" role="tab" aria-selected="${mode === 'agenda'}">Agenda</button>
          </div>
        </div>
        ${bodyHtml}
      </div>
    `;

    container.querySelectorAll('[data-cal-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mode = btn.dataset.calMode;
        draw();
      });
    });

    container.querySelectorAll('[data-cal-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dir = btn.dataset.calNav;
        if (dir === 'today') cursor = new Date();
        else if (mode === 'week') cursor = addDays(cursor, dir === 'next' ? 7 : -7);
        else cursor = new Date(cursor.getFullYear(), cursor.getMonth() + (dir === 'next' ? 1 : -1), 1);
        draw();
      });
    });

    container.querySelectorAll('[data-cal-ev]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const ev = events[Number(btn.dataset.calEv)];
        if (ev && opts.onEventClick) opts.onEventClick(ev);
      });
    });

    container.querySelectorAll('[data-cal-day]').forEach((cell) => {
      cell.addEventListener('click', () => {
        if (opts.onDateClick) opts.onDateClick(cell.dataset.calDay);
      });
    });
  };

  draw();
}
