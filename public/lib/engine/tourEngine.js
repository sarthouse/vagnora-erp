import { navigate } from '../../router.js';
import { esc } from '../format.js';
import { defaultFrontendRegistry } from '../moduleRegistry.js';
import { createModal } from './modalEngine.js';

const STORAGE_PREFIX = 'vng_tour_state_v1';
const registeredTours = new Map();

let activeRun = null;

function getStorageKey() {
  const u = window.__currentUser || {};
  return `${STORAGE_PREFIX}:${u.id || 'anon'}:${u.empresa_id || 1}`;
}

function loadState() {
  try {
    const raw = localStorage.getItem(getStorageKey());
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      return {
        autoPromptDismissed: Boolean(parsed.autoPromptDismissed),
        tours: parsed.tours && typeof parsed.tours === 'object' ? parsed.tours : {},
      };
    }
  } catch { /* ignore storage errors */ }
  return { autoPromptDismissed: false, tours: {} };
}

function saveState(state) {
  try {
    localStorage.setItem(getStorageKey(), JSON.stringify(state));
  } catch { /* ignore storage errors */ }
}

function isAllowed(moduleId, perm) {
  if (moduleId && defaultFrontendRegistry.modules.has(moduleId) && !defaultFrontendRegistry.isEnabled(moduleId)) {
    return false;
  }
  if (perm && typeof window.__hasPerm === 'function' && !window.__hasPerm(perm)) {
    return false;
  }
  return true;
}

export function registerTour(tourDef) {
  if (!tourDef || !tourDef.id || !Array.isArray(tourDef.steps)) {
    throw new Error('La definición del tutorial requiere id y steps[].');
  }
  registeredTours.set(tourDef.id, {
    id: tourDef.id,
    category: tourDef.category || 'General',
    title: tourDef.title || tourDef.id,
    description: tourDef.description || '',
    moduleId: tourDef.moduleId || null,
    perm: tourDef.perm || null,
    order: Number.isFinite(tourDef.order) ? tourDef.order : 100,
    steps: tourDef.steps,
  });
}

export function getVisibleSteps(tour) {
  if (!tour) return [];
  return tour.steps.filter(s => isAllowed(s.moduleId ?? tour.moduleId, s.perm ?? tour.perm));
}

export function listAvailableTours() {
  const state = loadState();
  return [...registeredTours.values()]
    .filter(t => isAllowed(t.moduleId, t.perm))
    .map(t => {
      const steps = getVisibleSteps(t);
      const prog = state.tours[t.id] || {};
      return {
        ...t,
        steps,
        completed: Boolean(prog.completed),
        lastStep: Number(prog.lastStep || 0),
      };
    })
    .filter(t => t.steps.length > 0)
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
}

export function resetAllTours() {
  saveState({ autoPromptDismissed: false, tours: {} });
}

export function stopActiveTour() {
  if (!activeRun) return;
  activeRun.abortController.abort();
  activeRun.backdrop?.remove();
  activeRun.spotlight?.remove();
  activeRun.popover?.remove();
  activeRun = null;
}

function waitForTarget(selector, timeoutMs = 1600, signal = null) {
  return new Promise((resolve) => {
    if (!selector) return resolve(null);
    const immediate = document.querySelector(selector);
    if (immediate && immediate.offsetParent !== null) return resolve(immediate);

    let done = false;
    const finish = (el) => {
      if (done) return;
      done = true;
      observer.disconnect();
      clearTimeout(timer);
      resolve(el || null);
    };

    const observer = new MutationObserver(() => {
      const found = document.querySelector(selector);
      if (found && found.offsetParent !== null) finish(found);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    const timer = setTimeout(() => {
      const fallback = document.querySelector(selector);
      finish(fallback && fallback.offsetParent !== null ? fallback : null);
    }, timeoutMs);

    if (signal) {
      signal.addEventListener('abort', () => finish(null), { once: true });
    }
  });
}

function positionTourElements(targetEl, backdrop, spotlight, popover, placement = 'bottom') {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const topbarSafe = 72;

  if (!targetEl || placement === 'center') {
    backdrop.classList.add('is-dimmed');
    spotlight.classList.add('is-hidden');
    popover.classList.add('is-centered');
    popover.style.top = '';
    popover.style.left = '';
    return;
  }

  const rect = targetEl.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    backdrop.classList.add('is-dimmed');
    spotlight.classList.add('is-hidden');
    popover.classList.add('is-centered');
    popover.style.top = '';
    popover.style.left = '';
    return;
  }

  backdrop.classList.remove('is-dimmed');
  spotlight.classList.remove('is-hidden');
  popover.classList.remove('is-centered');

  const pad = 6;
  const spotTop = Math.max(topbarSafe, rect.top - pad);
  const spotLeft = Math.max(8, rect.left - pad);
  const spotWidth = Math.min(vw - spotLeft - 8, rect.width + pad * 2);
  const spotHeight = Math.min(vh - spotTop - 8, rect.height + pad * 2);

  spotlight.style.top = `${spotTop}px`;
  spotlight.style.left = `${spotLeft}px`;
  spotlight.style.width = `${Math.max(24, spotWidth)}px`;
  spotlight.style.height = `${Math.max(24, spotHeight)}px`;

  const popRect = popover.getBoundingClientRect();
  const pw = popRect.width || 380;
  const ph = popRect.height || 260;
  const gap = 14;

  let top = spotTop + spotHeight + gap;
  let left = spotLeft;

  // Si el elemento ocupa casi toda la pantalla (ej. tabla larga), ubicar el popover arriba a la derecha sin tapar
  if (spotHeight > vh * 0.55) {
    top = topbarSafe + 12;
    left = vw - pw - 20;
  } else if (placement === 'top' || (placement !== 'right' && placement !== 'left' && top + ph > vh - 16 && spotTop - ph - gap > topbarSafe)) {
    top = spotTop - ph - gap;
  } else if (placement === 'right' && spotLeft + spotWidth + gap + pw < vw - 16) {
    top = spotTop;
    left = spotLeft + spotWidth + gap;
  } else if (placement === 'left' && spotLeft - gap - pw > 16) {
    top = spotTop;
    left = spotLeft - pw - gap;
  }

  top = Math.max(topbarSafe, Math.min(vh - ph - 12, top));
  left = Math.max(12, Math.min(vw - pw - 12, left));
  popover.style.top = `${top}px`;
  popover.style.left = `${left}px`;
}

export async function startTour(tourId, { stepIndex = 0 } = {}) {
  const tour = registeredTours.get(tourId);
  if (!tour || !isAllowed(tour.moduleId, tour.perm)) return false;

  const steps = getVisibleSteps(tour);
  if (steps.length === 0) return false;

  stopActiveTour();

  const abortController = new AbortController();
  const backdrop = document.createElement('div');
  backdrop.className = 'vng-tour-backdrop';
  const spotlight = document.createElement('div');
  spotlight.className = 'vng-tour-spotlight is-hidden';
  const popover = document.createElement('div');
  popover.className = 'vng-tour-popover';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-modal', 'true');

  document.body.append(backdrop, spotlight, popover);

  const run = {
    tour,
    steps,
    index: Math.max(0, Math.min(stepIndex, steps.length - 1)),
    abortController,
    backdrop,
    spotlight,
    popover,
    currentTarget: null,
  };
  activeRun = run;

  const saveProgress = (completed = false) => {
    const st = loadState();
    st.tours[tour.id] = {
      completed: completed || Boolean(st.tours[tour.id]?.completed),
      lastStep: completed ? 0 : run.index,
      updatedAt: new Date().toISOString(),
    };
    saveState(st);
  };

  const renderStep = async () => {
    if (abortController.signal.aborted || activeRun !== run) return;
    const step = steps[run.index];
    saveProgress(false);

    if (step.route && window.location.pathname !== step.route) {
      navigate(step.route);
    }

    const targetEl = step.target
      ? await waitForTarget(step.target, 1600, abortController.signal)
      : null;
    if (abortController.signal.aborted || activeRun !== run) return;

    run.currentTarget = targetEl;
    if (targetEl) {
      const r = targetEl.getBoundingClientRect();
      if (r.top < 72 || r.top > window.innerHeight - 120) {
        targetEl.scrollIntoView({ behavior: 'instant', block: 'nearest', inline: 'nearest' });
      }
    }

    const isFirst = run.index === 0;
    const isLast = run.index === steps.length - 1;
    const pct = Math.round(((run.index + 1) / steps.length) * 100);

    popover.innerHTML = `
      <div class="vng-tour-head">
        <span class="vng-tour-badge">${esc(tour.title)} · Paso ${run.index + 1} de ${steps.length}</span>
        <button type="button" class="vng-tour-close" data-tour-act="close" aria-label="Cerrar tutorial">✕</button>
      </div>
      <div class="vng-tour-progress-track"><div class="vng-tour-progress-fill" data-pct="${pct}"></div></div>
      <h3 class="vng-tour-title">${esc(step.title)}</h3>
      ${step.whatIsIt ? `<div class="vng-tour-block"><strong>¿Para qué sirve?</strong><p>${esc(step.whatIsIt)}</p></div>` : ''}
      ${step.body ? `<div class="vng-tour-block"><strong>Cómo hacerlo</strong><p>${esc(step.body)}</p></div>` : ''}
      ${step.tip ? `<div class="vng-tour-tip"><strong>A tener en cuenta</strong><p>${esc(step.tip)}</p></div>` : ''}
      <div class="vng-tour-footer">
        <button type="button" class="btn secondary btn-sm" data-tour-act="skip">Salir</button>
        <div class="vng-tour-nav-btns">
          ${!isFirst ? '<button type="button" class="btn secondary btn-sm" data-tour-act="prev">← Anterior</button>' : ''}
          <button type="button" class="btn btn-primary btn-sm" data-tour-act="next">${isLast ? 'Finalizar ✓' : 'Siguiente →'}</button>
        </div>
      </div>
    `;

    const fillEl = popover.querySelector('.vng-tour-progress-fill');
    if (fillEl) fillEl.style.width = `${pct}%`;

    positionTourElements(targetEl, backdrop, spotlight, popover, step.placement || 'bottom');

    popover.querySelector('[data-tour-act="close"]')?.addEventListener('click', () => stopActiveTour());
    popover.querySelector('[data-tour-act="skip"]')?.addEventListener('click', () => stopActiveTour());
    popover.querySelector('[data-tour-act="prev"]')?.addEventListener('click', () => {
      if (run.index > 0) {
        run.index -= 1;
        renderStep();
      }
    });
    popover.querySelector('[data-tour-act="next"]')?.addEventListener('click', () => {
      if (isLast) {
        saveProgress(true);
        stopActiveTour();
      } else {
        run.index += 1;
        renderStep();
      }
    });
  };

  const reposition = () => {
    if (activeRun !== run) return;
    const step = steps[run.index];
    positionTourElements(run.currentTarget, backdrop, spotlight, popover, step?.placement || 'bottom');
  };

  window.addEventListener('resize', reposition, { signal: abortController.signal });
  window.addEventListener('scroll', reposition, { capture: true, signal: abortController.signal });
  window.addEventListener('keydown', (e) => {
    if (activeRun !== run) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      stopActiveTour();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (run.index === steps.length - 1) {
        saveProgress(true);
        stopActiveTour();
      } else {
        run.index += 1;
        renderStep();
      }
    } else if (e.key === 'ArrowLeft' && run.index > 0) {
      e.preventDefault();
      run.index -= 1;
      renderStep();
    }
  }, { signal: abortController.signal });

  backdrop.addEventListener('click', () => stopActiveTour(), { signal: abortController.signal });

  await renderStep();
  return true;
}

export function openTourCenter() {
  stopActiveTour();
  const tours = listAvailableTours();
  const categories = [...new Set(tours.map(t => t.category))];

  createModal({
    title: 'Centro de Tutoriales y Guías Paso a Paso',
    size: 'lg',
    bodyHtml: `
      <div class="vng-tour-center">
        <p class="muted">Elegí un recorrido guiado. Cada paso explica para qué sirve cada pantalla, cómo cargarlo y qué tener en cuenta para no equivocarte.</p>
        <div class="vng-tour-search-row">
          <input type="search" id="vng-tour-search" class="input" placeholder="Buscar tema (ej: diarios, recetas, facturas, cheques, importar, woocommerce...)" />
          <button type="button" class="btn secondary btn-sm" id="vng-tour-reset">Reiniciar avance</button>
        </div>
        <div id="vng-tour-catalog" class="vng-tour-catalog"></div>
      </div>
    `,
    footerHtml: '<button type="button" class="btn secondary" data-modal-close>Cerrar</button>',
    onMount: (el, close) => {
      const catalogEl = el.querySelector('#vng-tour-catalog');
      const searchEl = el.querySelector('#vng-tour-search');
      const resetBtn = el.querySelector('#vng-tour-reset');

      el.querySelector('[data-modal-close]')?.addEventListener('click', close);

      const renderCatalog = (query = '') => {
        const q = query.trim().toLowerCase();
        const currentTours = listAvailableTours();
        const filtered = !q ? currentTours : currentTours.filter(t => (
          t.title.toLowerCase().includes(q)
          || t.description.toLowerCase().includes(q)
          || t.category.toLowerCase().includes(q)
          || t.steps.some(s =>
            (s.title || '').toLowerCase().includes(q)
            || (s.whatIsIt || '').toLowerCase().includes(q)
            || (s.body || '').toLowerCase().includes(q))
        ));

        if (!filtered.length) {
          catalogEl.innerHTML = '<p class="muted">No encontramos tutoriales que coincidan con tu búsqueda.</p>';
          return;
        }

        const cats = categories.filter(c => filtered.some(t => t.category === c));
        catalogEl.innerHTML = cats.map(cat => {
          const items = filtered.filter(t => t.category === cat);
          return `
            <div class="vng-tour-cat-group">
              <h4 class="vng-tour-cat-title">${esc(cat)}</h4>
              <div class="vng-tour-card-list">
                ${items.map(t => {
                  const statusLabel = t.completed
                    ? 'Completado ✓'
                    : t.lastStep > 0
                      ? `En progreso (${t.lastStep + 1}/${t.steps.length})`
                      : `${t.steps.length} pasos`;
                  const statusCls = t.completed ? 'badge ok' : t.lastStep > 0 ? 'badge warn' : 'badge';
                  const btnLabel = t.completed ? 'Repasar' : t.lastStep > 0 ? 'Continuar' : 'Iniciar';
                  return `
                    <div class="vng-tour-card">
                      <div class="vng-tour-card-info">
                        <div class="vng-tour-card-top">
                          <strong>${esc(t.title)}</strong>
                          <span class="${statusCls}">${esc(statusLabel)}</span>
                        </div>
                        <p class="muted">${esc(t.description)}</p>
                      </div>
                      <button type="button" class="btn btn-primary btn-sm" data-start-tour="${esc(t.id)}" data-start-step="${t.completed ? 0 : t.lastStep}">${esc(btnLabel)}</button>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>
          `;
        }).join('');

        catalogEl.querySelectorAll('[data-start-tour]').forEach(btn => {
          btn.addEventListener('click', () => {
            const id = btn.dataset.startTour;
            const stepIdx = Number(btn.dataset.startStep || 0);
            close();
            startTour(id, { stepIndex: stepIdx });
          });
        });
      };

      searchEl?.addEventListener('input', () => renderCatalog(searchEl.value));
      resetBtn?.addEventListener('click', () => {
        resetAllTours();
        renderCatalog(searchEl?.value || '');
      });

      renderCatalog();
      searchEl?.focus();
    },
  });
}

export function maybePromptWelcomeTour() {
  const st = loadState();
  if (st.autoPromptDismissed || st.tours['primeros-pasos']?.completed) return;
  if (!registeredTours.has('primeros-pasos')) return;

  createModal({
    title: '¡Bienvenido a Vagnora ERP!',
    size: 'md',
    bodyHtml: `
      <div class="vng-tour-welcome">
        <p>Si es tu primera vez usando un sistema de gestión, preparamos un <strong>circuito guiado paso a paso</strong> para mostrarte cómo funciona todo desde cero.</p>
        <p class="muted">En cualquier momento podés abrir todos los tutoriales por módulo desde el botón <strong>? Tutoriales</strong> arriba a la derecha.</p>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn secondary btn-sm" id="vng-welcome-never">No volver a mostrar</button>
      <button type="button" class="btn secondary" data-modal-close>Más tarde</button>
      <button type="button" class="btn btn-primary" id="vng-welcome-start">Comenzar recorrido</button>
    `,
    onMount: (el, close) => {
      el.querySelector('[data-modal-close]')?.addEventListener('click', close);
      el.querySelector('#vng-welcome-never')?.addEventListener('click', () => {
        const next = loadState();
        next.autoPromptDismissed = true;
        saveState(next);
        close();
      });
      el.querySelector('#vng-welcome-start')?.addEventListener('click', () => {
        close();
        startTour('primeros-pasos', { stepIndex: st.tours['primeros-pasos']?.lastStep || 0 });
      });
    },
  });
}
