import { api, toast } from '../../../lib/api.js';
import { exportRowsToCSV, esc, fmtMoney, fmtNum } from '../../../lib/format.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { compartirEnlacePortal } from '../../../lib/portalLink.js';
import { mountDetailView } from '../../../lib/engine/detailEngine.js';
import { renderDataTable, createModal } from '../../../lib/engine/index.js';
import { navigate } from '../../../router.js';

export async function renderPresupuestoDetalleView(container, params) {
  const p = await api(`/api/presupuestos/${params.id}`);

  const mainHtml = `
    <div class="card">
      <div class="card-header"><h2>Insumos</h2></div>
      <div id="presupuesto-insumos-table"></div>
      ${p.observaciones ? `<p class="muted sx-404273">Observaciones: ${esc(p.observaciones)}</p>` : ''}
    </div>
  `;

  mountDetailView(container, {
    breadcrumb: { label: 'Volver a Dashboard', href: '/' },
    title: `Presupuesto #${p.id} — ${p.titulo}`,
    subtitle: `Fecha: ${esc(p.fecha)}`,
    badge: { text: p.estado || 'Confirmado', className: 'badge-confirmado' },
    actions: [
      {
        label: 'Ver PDF',
        primary: true,
        onClick: async () => {
          try {
            await openPdfFromGetEndpoint(`/api/print/presupuesto/${p.id}/pdf`);
          } catch (err) {
            toast(err.message, true);
          }
        },
      },
      {
        label: 'Generar requerimientos',
        primary: true,
        onClick: async () => {
          try {
            const talleres = await api('/api/contactos?es_taller=1').catch(() => []);
            const fechaDef = p.fecha || new Date().toISOString().slice(0, 10);
            const fechaEstDef = (() => { const d = new Date(`${fechaDef}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 40); return d.toISOString().slice(0, 10); })();
            createModal({
              title: 'Generar requerimientos desde la curva',
              size: 'md',
              bodyHtml: `
                <div class="muted text-sm mb-sm">Se crea un requerimiento en borrador por cada modelo con cantidades en la curva, con su lista de insumos de la receta. Con un máximo por lote, cada modelo se parte en tandas de ese tamaño.</div>
                <div class="form-grid">
                  <label><span>Fecha del requerimiento *</span><input type="date" id="genreq-fecha" value="${esc(fechaDef)}" /></label>
                  <label><span>Fecha estimada de entrega</span><input type="date" id="genreq-fecha-est" value="${esc(fechaEstDef)}" /></label>
                  <label><span>Taller por defecto</span><select id="genreq-taller"><option value="">Sin taller por defecto</option>${(talleres || []).map((x) => `<option value="${x.id}">${esc(x.nombre)}</option>`).join('')}</select></label>
                  <label><span>Máximo por lote (pares, 0 = sin partir)</span><input type="number" min="0" step="1" id="genreq-max" value="0" /></label>
                </div>
                <div class="muted text-sm mt-sm" id="genreq-preview"></div>
              `,
              footerHtml: `
                <button type="button" class="btn" data-ve-cancel>Cancelar</button>
                <button type="button" class="btn btn-primary" data-ve-ok>Generar requerimientos</button>
              `,
              onMount: (el, cleanup) => {
                el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
                const previewLotes = () => {
                  const max = Math.max(0, Number(el.querySelector('#genreq-max')?.value) || 0);
                  const prev = el.querySelector('#genreq-preview');
                  if (!prev) return;
                  if (!(max > 0)) { prev.textContent = 'Sin máximo: un requerimiento por modelo.'; return; }
                  const filas = (p.items || p.curva || []).filter((r) => Number(r.cantidad) > 0);
                  const porModelo = new Map();
                  for (const r of filas) {
                    const k = r.plantilla_id ?? r.plantilla_nombre ?? 'modelo';
                    porModelo.set(k, (porModelo.get(k) || 0) + Number(r.cantidad || 0));
                  }
                  if (!porModelo.size) { prev.textContent = `Máximo ${max} por lote (la vista previa exacta se calcula al generar).`; return; }
                  let totalLotes = 0;
                  const detalle = [];
                  for (const tot of porModelo.values()) {
                    const n = Math.ceil(tot / max);
                    totalLotes += n;
                    detalle.push(`${fmtNum(tot)} → ${n} lote(s)`);
                  }
                  prev.textContent = `Vista previa con máximo ${max}: se crean ${totalLotes} lote(s) (${detalle.join(' · ')}). Cada lote genera sus documentos de compra, salvo insumos marcados como comprados.`;
                };
                el.querySelector('#genreq-max')?.addEventListener('input', previewLotes);
                previewLotes();
                el.querySelector('[data-ve-ok]')?.addEventListener('click', async () => {
                  const fecha = el.querySelector('#genreq-fecha')?.value || fechaDef;
                  const fechaEst = el.querySelector('#genreq-fecha-est')?.value || '';
                  const tallerId = el.querySelector('#genreq-taller')?.value || '';
                  const maxLote = Math.max(0, Number(el.querySelector('#genreq-max')?.value) || 0);
                  try {
                    const res = await api(`/api/presupuestos/${p.id}/to-requerimientos`, {
                      method: 'POST',
                      body: { fecha, ...(fechaEst ? { fecha_est: fechaEst } : {}), ...(tallerId ? { taller_id: Number(tallerId) } : {}), ...(maxLote > 0 ? { max_unidades_lote: maxLote } : {}) },
                    });
                    const creados = res?.created || [];
                    cleanup();
                    toast(`${creados.length} requerimiento(s) creado(s): ${creados.map((c) => c.codigo).join(', ')}`);
                    navigate('/requerimientos');
                  } catch (err) {
                    toast(err.message, true);
                  }
                });
              },
            });
          } catch (err) {
            toast(err.message, true);
          }
        },
      },
      {
        label: 'Descargar PDF',
        onClick: async () => {
          try {
            await openPdfFromGetEndpoint(`/api/print/presupuesto/${p.id}/pdf`);
          } catch (err) {
            toast(err.message, true);
          }
        },
      },
      {
        label: 'Enlace al cliente',
        onClick: async () => {
          await compartirEnlacePortal({
            entidad_tipo: 'presupuesto',
            entidad_id: p.id,
            titulo: `Presupuesto ${p.titulo || ''}`.trim(),
            contacto_id: Number(p.contacto_id || 0) || null,
          });
        },
      },
      {
        label: 'Exportar CSV',
        onClick: () => {
          exportRowsToCSV(
            ['Producto', 'Categoría', 'Proveedor', 'Precio Unitario', 'Requerido', 'Mínimo Compra', 'A Comprar', 'Unidad', 'Subtotal'],
            p.items.map(it => [
              it.nombre,
              it.categoria,
              it.proveedor_nombre || '',
              Number(it.precio_unitario || 0),
              Number(it.cantidad || 0),
              Number(it.minimo_compra || 0),
              Number(it.a_comprar ?? it.cantidad ?? 0),
              it.udm,
              Number(it.subtotal || 0),
            ]),
            `presupuesto_${p.id}.csv`
          );
        },
      },
    ],
    smartButtons: [
      { label: 'Insumos', count: (p.items || []).length },
    ],
    kpis: [],
    mainHtml,
    meta: {
      entidadTipo: 'presupuesto',
      entidadId: p.id,
      titulo: `Presupuesto #${p.id}`,
      record: p,
    },
    onAfterMount: (rootEl) => {
      renderDataTable(rootEl.querySelector('#presupuesto-insumos-table'), {
        rows: p.items || [],
        selectable: false,
        paginate: false,
        emptyText: 'Sin insumos en el presupuesto.',
        columns: [
          { label: 'Producto', render: it => `${esc(it.nombre)}`, sum: () => '<strong>Total</strong>' },
          { label: 'Categoría', render: it => esc(it.categoria) },
          { label: 'Proveedor', render: it => esc(it.proveedor_nombre || '-') },
          { label: 'Precio Unit.', align: 'right', render: it => fmtMoney(it.precio_unitario) },
          { label: 'Requerido', align: 'right', render: it => fmtNum(it.cantidad, 4) },
          { label: 'Mín. Compra', align: 'right', render: it => it.minimo_compra > 0 ? fmtNum(it.minimo_compra, 3) : '-' },
          { label: 'A Comprar', align: 'right', render: it => `<strong>${fmtNum(it.a_comprar ?? it.cantidad, 4)}</strong>` },
          { label: 'Unidad', render: it => esc(it.udm) },
          { label: 'Subtotal', align: 'right', render: it => `<strong>${fmtMoney(it.subtotal)}</strong>`, sum: () => `<strong>${fmtMoney(p.total_monto)}</strong>` },
        ],
      });
    },
  });
}
