// Tooltip propio para ayudas de campo ([data-help]): burbuja fija posicionada
// por JS (sin depender del `title` nativo ni de recortes por overflow).

let bubbleEl = null;
let currentTarget = null;

function ensureBubble() {
  if (bubbleEl) return bubbleEl;
  bubbleEl = document.createElement('div');
  bubbleEl.className = 've-tooltip';
  bubbleEl.setAttribute('role', 'tooltip');
  bubbleEl.hidden = true;
  document.body.appendChild(bubbleEl);
  return bubbleEl;
}

function hideTooltip() {
  if (bubbleEl) bubbleEl.hidden = true;
  currentTarget = null;
}

function showTooltip(target) {
  const text = target.dataset?.help;
  if (!text) return;
  const bubble = ensureBubble();
  bubble.textContent = text;
  bubble.hidden = false;
  currentTarget = target;
  const rect = target.getBoundingClientRect();
  const bw = Math.min(260, Math.max(160, bubble.offsetWidth || 220));
  const bh = bubble.offsetHeight || 40;
  let left = rect.left + rect.width / 2 - bw / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - bw - 8));
  let top = rect.bottom + 8;
  if (rect.top < 140) {
    top = rect.bottom + 8;
  } else {
    top = rect.top - bh - 8;
  }
  bubble.style.left = `${Math.round(left)}px`;
  bubble.style.top = `${Math.round(top)}px`;
  bubble.style.width = `${bw}px`;
}

export function initFieldTooltips(rootEl = document.body) {
  if (!rootEl || rootEl.__veTooltipsInit) return;
  rootEl.__veTooltipsInit = true;
  const targetOf = (node) => (node instanceof Element ? node.closest('[data-help]') : null);
  rootEl.addEventListener('mouseover', (e) => {
    const t = targetOf(e.target);
    if (t && t !== currentTarget) showTooltip(t);
  });
  rootEl.addEventListener('mouseout', (e) => {
    if (currentTarget && !currentTarget.contains(e.relatedTarget)) hideTooltip();
  });
  rootEl.addEventListener('focusin', (e) => {
    const t = targetOf(e.target);
    if (t) showTooltip(t);
  });
  rootEl.addEventListener('focusout', () => hideTooltip());
  window.addEventListener('scroll', hideTooltip, true);
  window.addEventListener('resize', hideTooltip);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideTooltip();
  });
}
