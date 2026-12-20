import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, renderActionBtn } from '../../../lib/format.js';
import { createModal, showFormModal } from '../../../lib/engine/index.js';

/**
 * Catálogo público liviano (`/catalogo/:slug`): solo lectura, sin sesión.
 * Grilla responsive, buscador simple, carrito de consulta y pedido de presupuesto.
 */
export async function renderCatalogoPublicoView(container, slug) {
  const root = container || document.getElementById('app-view') || document.body;
  let data = null;
  let errorMsg = '';
  try {
    data = await api(`/api/public/catalogo/${encodeURIComponent(slug)}`);
  } catch (err) {
    errorMsg = err?.message || 'No se pudo cargar el catálogo.';
  }
  if (!data) {
    root.innerHTML = `
      <div class="container">
        <div class="card">
          <div class="card-body text-center">
            <div class="muted fw-bold">CATÁLOGO NO DISPONIBLE</div>
            <h1>No se pudo abrir el catálogo</h1>
            <p class="muted">${esc(errorMsg)}</p>
          </div>
        </div>
      </div>`;
    return;
  }

  const carrito = new Map();
  const productos = data.productos || [];
  const nombreEmpresa = data.empresa?.nombre || 'Tienda';

  const dibujar = (termino = '') => {
    const t = String(termino || '').trim().toLowerCase();
    const visibles = productos.filter((p) => !t || String(p.nombre || '').toLowerCase().includes(t) || String(p.sku || '').toLowerCase().includes(t));
    const grilla = root.querySelector('#catalogo-grilla');
    if (!grilla) return;
    grilla.innerHTML = visibles.length
      ? visibles.map((p) => `
          <article class="card">
            <div class="card-body">
              <h3>${esc(p.nombre || '—')}</h3>
              <p class="muted text-sm">SKU ${esc(p.sku || '—')}</p>
              <p><strong>${p.precio === null || p.precio === undefined ? 'Consultar' : fmtMoney(p.precio)}</strong></p>
              <div class="actions">
                ${renderActionBtn({ icon: 'plus', title: 'Agregar al pedido', className: 'btn-sm btn-primary', attrs: { 'data-catalogo-add': p.id } })}
              </div>
            </div>
          </article>`).join('')
      : '<p class="muted">Sin productos para mostrar.</p>';
    grilla.querySelectorAll('[data-catalogo-add]').forEach((btn) => btn.addEventListener('click', () => {
      const id = Number(btn.dataset.catalogoAdd);
      const actual = carrito.get(id) || { producto_id: id, cantidad: 0 };
      actual.cantidad += 1;
      carrito.set(id, actual);
      const contador = root.querySelector('#catalogo-carrito-count');
      if (contador) contador.textContent = String([...carrito.values()].reduce((s, i) => s + i.cantidad, 0));
      toast('Producto agregado al pedido');
    }));
  };

  root.innerHTML = `
    <div class="container catalogo-publico">
      <header class="card mb-md">
        <div class="card-body">
          <h1>${esc(nombreEmpresa)}</h1>
          <p class="muted">Catálogo de consulta. Pedí presupuesto sin registrarte.</p>
          <div class="form-grid">
            <label><span>Buscar</span><input type="search" id="catalogo-buscar" placeholder="Nombre o SKU" /></label>
          </div>
          <div class="actions mt-md">
            <button type="button" class="btn btn-primary" id="catalogo-pedir">Pedir presupuesto (<span id="catalogo-carrito-count">0</span>)</button>
          </div>
        </div>
      </header>
      <div id="catalogo-grilla" class="catalogo-grilla"></div>
    </div>`;

  root.querySelector('#catalogo-buscar')?.addEventListener('input', (e) => dibujar(e.target.value));
  dibujar('');

  root.querySelector('#catalogo-pedir')?.addEventListener('click', async () => {
    if (!carrito.size) { toast('Agregá al menos un producto al pedido.', true); return; }
    const vals = await showFormModal({
      title: 'Pedir presupuesto',
      submitLabel: 'Enviar pedido',
      fields: [
        { name: 'nombre', label: 'Nombre *', required: true, full: true },
        { name: 'email', label: 'Email' },
        { name: 'telefono', label: 'Teléfono' },
        { name: 'notas', label: 'Notas', type: 'textarea', full: true },
      ],
    });
    if (!vals) return;
    try {
      await api(`/api/public/catalogo/${encodeURIComponent(slug)}/presupuesto`, {
        method: 'POST',
        body: { nombre: vals.nombre, email: vals.email || '', telefono: vals.telefono || '', notas: vals.notas || '', items: [...carrito.values()] },
      });
      carrito.clear();
      const contador = root.querySelector('#catalogo-carrito-count');
      if (contador) contador.textContent = '0';
      createModal({ title: 'Pedido enviado', bodyHtml: '<p>Recibimos tu pedido de presupuesto. Te contactamos a la brevedad.</p>' });
    } catch (err) { toast(err.message, true); }
  });
}
