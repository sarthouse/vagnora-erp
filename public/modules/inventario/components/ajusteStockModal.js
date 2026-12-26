import { api, toast } from '../../../lib/api.js';
import { esc, fmtNum } from '../../../lib/format.js';
import { createModal } from '../../../lib/engine/index.js';

/**
 * Asistente de ajuste de stock: conteo físico contra el stock en sistema de
 * la ubicación, o ingreso/egreso directo por cantidad. Todo va como
 * operación de stock tipo 'ajuste'.
 */
export async function openAjusteStockModal({ productoId = null, plantillaId = null, ubicacionId = null, onSaved = null } = {}) {
  const [productosAll, ubicacionesAll] = await Promise.all([
    api('/api/productos').then(r => (Array.isArray(r) ? r : (r?.items || []))).catch(() => []),
    api('/api/ubicaciones').catch(() => []),
  ]);

  const productos = (productosAll || []).filter(p => (
    p.tipo !== 'servicio'
    && Number(p.activo) !== 0
    && (!plantillaId || Number(p.plantilla_id) === Number(plantillaId))
  ));
  const ubicaciones = (ubicacionesAll || []).filter(u => (u.tipo === 'interna' || u.tipo === 'dedicada') && Number(u.activa) !== 0);

  const prodPorId = new Map(productos.map(p => [String(p.id), p]));
  const preseleccionado = productoId && prodPorId.has(String(productoId))
    ? String(productoId)
    : (productos.length === 1 ? String(productos[0].id) : '');

  // Variantes agrupadas por plantilla en el selector.
  const grupos = new Map();
  for (const p of productos) {
    const g = p.plantilla_nombre || 'Productos';
    if (!grupos.has(g)) grupos.set(g, []);
    grupos.get(g).push(p);
  }
  const opcionesHtml = [...grupos.entries()].map(([grupo, items]) => `
    <optgroup label="${esc(grupo)}">
      ${items.map(p => `<option value="${esc(p.id)}" ${String(p.id) === preseleccionado ? 'selected' : ''}>${esc(p.nombre)}${p.sku ? ` (${esc(p.sku)})` : ''}</option>`).join('')}
    </optgroup>`).join('');

  createModal({
    title: 'Ajuste de stock',
    size: 'md',
    bodyHtml: `
      <form id="form-ajuste-stock" class="form-grid">
        <label class="full">
          <span>Producto *</span>
          <select id="aju-prod" required>
            <option value="" ${preseleccionado ? '' : 'selected'}>Elegí un producto...</option>
            ${opcionesHtml}
          </select>
        </label>
        <label>
          <span>Ubicación *</span>
          <select name="ubicacion_id" id="aju-ubic" required>
            ${ubicaciones.map(u => `<option value="${u.id}" ${Number(ubicacionId || 0) === Number(u.id) || (!ubicacionId && u.es_default) ? 'selected' : ''}>${esc(u.codigo)} · ${esc(u.nombre)}</option>`).join('')}
          </select>
        </label>
        <label>
          <span>Qué querés hacer *</span>
          <select id="aju-accion">
            <option value="conteo">Ajustar por cantidad contada</option>
            <option value="ingreso">Ingresar una cantidad</option>
            <option value="egreso">Egresar una cantidad</option>
          </select>
        </label>
        <label>
          <span id="aju-qty-label">Cantidad contada *</span>
          <input type="number" name="cantidad" id="aju-qty" step="0.01" min="0" required placeholder="Ej: 18" />
        </label>
        <div id="aju-info" class="muted text-sm" hidden></div>
        <div id="aju-lote-wrap" class="full form-row-2 hidden">
          <label>
            <span>Lote *</span>
            <input type="text" name="lote" id="aju-lote" list="aju-lote-list" placeholder="Código de lote..." />
            <datalist id="aju-lote-list"></datalist>
          </label>
          <label>
            <span>Vencimiento del lote</span>
            <input type="date" name="fecha_vencimiento" id="aju-vto" />
          </label>
        </div>
        <label class="full">
          <span>Motivo *</span>
          <input type="text" name="motivo" id="aju-motivo" required placeholder="Ej: Conteo físico, Carga inicial, Merma..." />
        </label>
        <label class="switch-field full">
          <input type="checkbox" id="aju-borrador" /><span>Guardar como borrador para revisar después</span>
        </label>
      </form>
    `,
    footerHtml: `
      <button type="button" class="btn" data-ve-cancel>Cancelar</button>
      <button type="button" class="btn btn-primary" id="btn-aju-submit">Ajustar al conteo</button>
    `,
    onMount: async (modalEl, cleanup) => {
      const prodSel = modalEl.querySelector('#aju-prod');
      const ubicSel = modalEl.querySelector('#aju-ubic');
      const accionSel = modalEl.querySelector('#aju-accion');
      const qtyInput = modalEl.querySelector('#aju-qty');
      const qtyLabel = modalEl.querySelector('#aju-qty-label');
      const infoEl = modalEl.querySelector('#aju-info');
      const loteWrap = modalEl.querySelector('#aju-lote-wrap');
      const loteInp = modalEl.querySelector('#aju-lote');
      const loteList = modalEl.querySelector('#aju-lote-list');
      const borradorChk = modalEl.querySelector('#aju-borrador');
      const submitBtn = modalEl.querySelector('#btn-aju-submit');

      const productoElegido = () => prodPorId.get(String(prodSel.value || '')) || null;

      const fetchStockSistema = async () => {
        const prod = productoElegido();
        if (!prod?.id || !ubicSel?.value) return null;
        const quants = await api(`/api/stock-quants?producto_id=${prod.id}&ubicacion_id=${ubicSel.value}`).catch(() => []);
        const rows = Array.isArray(quants) ? quants : (quants?.items || []);
        const loteFiltro = String(loteInp?.value || '').trim();
        const filtrados = (Number(prod.requiere_lote) === 1 && loteFiltro)
          ? rows.filter(q => String(q.lote || '') === loteFiltro)
          : rows;
        return Number(filtrados.reduce((sum, q) => sum + Number(q.cantidad || 0), 0).toFixed(4));
      };

      const refreshInfo = async () => {
        if (!modalEl.isConnected) return;
        const prod = productoElegido();
        if (!prod) { infoEl.hidden = true; return; }
        infoEl.hidden = false;
        const sistema = await fetchStockSistema();
        if (!modalEl.isConnected) return;
        const udm = esc(prod.udm || 'unidades');
        let texto = `Stock en ${esc(ubicSel.options[ubicSel.selectedIndex]?.textContent || 'esta ubicación')}: ${fmtNum(sistema ?? 0)} ${udm}.`;
        if (accionSel.value === 'conteo' && sistema !== null && qtyInput.value !== '') {
          const diff = Number((Number(qtyInput.value || 0) - sistema).toFixed(4));
          if (diff === 0) texto += ' Lo contado coincide: no hay ajuste para registrar.';
          else if (diff > 0) texto += ` Sobran ${fmtNum(diff)}: se registra un ingreso por esa cantidad.`;
          else texto += ` Faltan ${fmtNum(Math.abs(diff))}: se registra un egreso por esa cantidad.`;
        }
        infoEl.innerHTML = esc(texto);
      };

      const syncLote = async () => {
        const prod = productoElegido();
        const req = Number(prod?.requiere_lote) === 1;
        loteWrap.classList.toggle('hidden', !req);
        loteInp.required = req;
        if (req && prod?.id) {
          const lotes = await api(`/api/lotes?producto_id=${prod.id}`).catch(() => []);
          if (!modalEl.isConnected) return;
          loteList.innerHTML = (lotes || []).map(l => `<option value="${esc(l.codigo)}"></option>`).join('');
        }
      };

      const syncAccion = () => {
        const accion = accionSel.value;
        qtyLabel.textContent = accion === 'conteo'
          ? 'Cantidad contada *'
          : (accion === 'ingreso' ? 'Cantidad que ingresa *' : 'Cantidad que egresa *');
        qtyInput.min = accion === 'conteo' ? '0' : '0.0001';
        qtyInput.placeholder = accion === 'conteo' ? 'Ej: 18 (lo que hay físicamente)' : 'Ej: 10';
        submitBtn.textContent = accion === 'conteo'
          ? 'Ajustar al conteo'
          : (accion === 'ingreso' ? 'Registrar ingreso' : 'Registrar egreso');
        void refreshInfo();
      };

      prodSel.addEventListener('change', async () => { await syncLote(); await refreshInfo(); });
      ubicSel.addEventListener('change', () => { void refreshInfo(); });
      accionSel.addEventListener('change', syncAccion);
      qtyInput.addEventListener('input', () => { void refreshInfo(); });
      loteInp.addEventListener('change', () => { void refreshInfo(); });
      modalEl.querySelector('[data-ve-cancel]')?.addEventListener('click', () => cleanup());

      await syncLote();
      syncAccion();
      prodSel.focus();

      submitBtn?.addEventListener('click', async () => {
        const form = modalEl.querySelector('#form-ajuste-stock');
        const prod = productoElegido();
        if (!prod?.id) { toast('Elegí un producto', true); return; }
        if (!form.reportValidity()) return;

        const accion = accionSel.value;
        let qty = Number(qtyInput.value || 0);
        let direccion = accion === 'ingreso' ? '+' : '-';
        const motivo = String(modalEl.querySelector('#aju-motivo').value || '').trim();
        const lote = String(loteInp.value || '').trim();
        const fechaVto = String(modalEl.querySelector('#aju-vto')?.value || '').trim();

        if (!motivo) { toast('El motivo es obligatorio', true); return; }
        if (Number(prod.requiere_lote) === 1 && !lote) {
          toast('Este producto requiere especificar un lote', true);
          return;
        }

        if (accion === 'conteo') {
          const sistema = await fetchStockSistema();
          if (sistema === null) {
            toast('Elegí un producto y una ubicación para calcular la diferencia', true);
            return;
          }
          const diferencia = Number((qty - sistema).toFixed(4));
          if (diferencia === 0) {
            toast('La cantidad contada coincide con el stock en sistema. No hay ajuste para registrar.');
            return;
          }
          direccion = diferencia > 0 ? '+' : '-';
          qty = Math.abs(diferencia);
        } else if (qty <= 0) {
          toast('La cantidad debe ser mayor a 0', true);
          return;
        }

        submitBtn.disabled = true;
        try {
          await api('/api/operaciones-stock', {
            method: 'POST',
            body: JSON.stringify({
              tipo: 'ajuste',
              ubicacion_id: Number(ubicSel.value),
              direccion,
              motivo,
              estado: borradorChk.checked ? 'Borrador' : 'Confirmado',
              lineas: [{
                producto_id: Number(prod.id),
                cantidad: qty,
                udm: prod.udm || 'unidades',
                lote,
                fecha_vencimiento: fechaVto,
              }],
            }),
          });
          toast('Ajuste de stock registrado');
          cleanup();
          if (typeof onSaved === 'function') await onSaved();
        } catch (err) {
          toast(err.message, true);
          submitBtn.disabled = false;
        }
      });
    },
  });
}
