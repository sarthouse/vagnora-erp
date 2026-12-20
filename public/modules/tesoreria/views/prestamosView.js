import { api, toast } from '../../../lib/api.js';
import { ESTADOS_PRESTAMO, ESTADOS_CUOTA_PRESTAMO, ESTADOS_CARPETA_CREDITO_ITEM } from '../../../lib/ssotConstants.js';
import { cargarConFallback, esc, estadoBadge, fmtDate, fmtMoney, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showFormModal, createModal } from '../../../lib/engine/index.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';

export async function renderPrestamosView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  const draw = async () => {
    const { valores: [prestamos, carpetas], fallos } = await cargarConFallback([
      () => api('/api/tesoreria/prestamos'),
      () => api('/api/tesoreria/carpetas-credito'),
    ], [[], []]);
    const listaPrestamos = Array.isArray(prestamos) ? prestamos : [];
    const listaCarpetas = Array.isArray(carpetas) ? carpetas : [];

    const abrirCuotas = async (prestamoId) => {
      const detalle = await api(`/api/tesoreria/prestamos/${prestamoId}`).catch((e) => { toast(e.message, true); return null; });
      if (!detalle) return;
      createModal({
        title: `Cuotas · ${detalle.acreedor || ''}`,
        size: 'lg',
        bodyHtml: `<div id="prestamo-cuotas-table"></div>`,
        onMount: (panel) => {
          renderDataTable(panel.querySelector('#prestamo-cuotas-table'), {
            rows: detalle.cuotas || [],
            emptyText: 'Sin cuotas generadas.',
            columns: [
              { label: 'Cuota', render: (c) => `${c.numero_cuota}/${detalle.cantidad_cuotas}` },
              { label: 'Vencimiento', render: (c) => fmtDate(c.fecha_vencimiento) },
              { label: 'Monto', align: 'right', render: (c) => fmtMoney(c.monto) },
              { label: 'Estado', render: (c) => estadoBadge(c.estado) },
              {
                label: '',
                render: (c) => c.estado === ESTADOS_CUOTA_PRESTAMO.PAGADA ? '' : `<div class="actions">${renderActionBtn({ icon: 'confirm', title: 'Marcar cuota pagada', attrs: { 'data-prestamo-pagar-cuota': c.id } })}</div>`,
              },
            ],
          });
          panel.querySelectorAll('[data-prestamo-pagar-cuota]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              try {
                await api(`/api/tesoreria/prestamos/cuotas/${btn.dataset.prestamoPagarCuota}/pagar`, { method: 'POST', body: {} });
                toast('Cuota marcada como pagada');
                await draw();
                await abrirCuotas(prestamoId);
              } catch (err) { toast(err.message, true); }
            });
          });
        },
      });
    };

    const nuevoPrestamo = async () => {
      const hoy = new Date().toISOString().slice(0, 10);
      const vals = await showFormModal({
        title: 'Nuevo préstamo tomado',
        submitLabel: 'Crear préstamo',
        fields: [
          { name: 'acreedor', label: 'Banco o acreedor *', required: true, full: true },
          { name: 'capital', label: 'Capital *', type: 'number', step: '0.01', min: '0.01', required: true },
          { name: 'tasa_pct', label: 'Interés total (%)', type: 'number', step: '0.01', min: '0', value: '0' },
          { name: 'cantidad_cuotas', label: 'Cantidad de cuotas *', type: 'number', min: '1', required: true, value: '1' },
          { name: 'fecha_primera_cuota', label: 'Primera cuota *', type: 'date', required: true, value: hoy },
          { name: 'fecha_otorgamiento', label: 'Fecha de otorgamiento', type: 'date', value: hoy },
          { name: 'observaciones', label: 'Observaciones', type: 'textarea', full: true },
        ],
      });
      if (!vals) return;
      try {
        await api('/api/tesoreria/prestamos', {
          method: 'POST',
          body: {
            acreedor: vals.acreedor,
            capital: Number(vals.capital || 0),
            tasa_pct: Number(vals.tasa_pct || 0),
            cantidad_cuotas: Number(vals.cantidad_cuotas || 1),
            fecha_primera_cuota: vals.fecha_primera_cuota,
            fecha_otorgamiento: vals.fecha_otorgamiento || '',
            observaciones: vals.observaciones || '',
          },
        });
        toast('Préstamo creado con sus cuotas mensuales');
        await draw();
      } catch (err) { toast(err.message, true); }
    };

    mountPageView(root, {
      title: 'Préstamos y carpetas de crédito',
      subtitle: fallos ? 'Algunos datos no pudieron cargarse. Revisá la conexión y recargá la pantalla.' : 'Préstamos tomados con cronograma de cuotas y checklist bancario por expediente.',
      kpis: [
        { label: 'Préstamos activos', value: String(listaPrestamos.filter((p) => p.estado !== ESTADOS_PRESTAMO.CANCELADO).length) },
        { label: 'Saldo pendiente', value: fmtMoney(listaPrestamos.reduce((s, p) => s + Number(p.saldo_pendiente || 0), 0)) },
        { label: 'Carpetas', value: String(listaCarpetas.length) },
      ],
      tabs: [
        {
          id: 'prestamos',
          label: 'Préstamos',
          html: `
            <div class="card">
              <div class="card-header">
                <div><h2>Préstamos tomados</h2><span class="muted text-sm">Al crear se generan las cuotas mensuales automáticamente.</span></div>
                <button type="button" class="btn btn-sm btn-primary" id="btn-nuevo-prestamo">+ Nuevo préstamo</button>
              </div>
              <div id="prestamos-table"></div>
            </div>`,
          onMount: (panel) => {
            panel.querySelector('#btn-nuevo-prestamo')?.addEventListener('click', nuevoPrestamo);
            renderDataTable(panel.querySelector('#prestamos-table'), {
              rows: listaPrestamos,
              emptyText: 'Sin préstamos cargados.',
              columns: [
                { label: 'Acreedor', render: (p) => esc(p.acreedor) },
                { label: 'Capital', align: 'right', render: (p) => fmtMoney(p.capital) },
                { label: 'Cuota', align: 'right', render: (p) => fmtMoney(p.cuota_monto) },
                { label: 'Cuotas pagadas', render: (p) => `${p.cuotas_pagadas || 0}/${p.cuotas_total || p.cantidad_cuotas || 0}` },
                { label: 'Saldo pendiente', align: 'right', render: (p) => fmtMoney(p.saldo_pendiente) },
                { label: 'Estado', render: (p) => estadoBadge(p.estado) },
                { label: '', render: (p) => `<div class="actions">${renderActionBtn({ icon: 'eye', title: 'Ver cuotas', attrs: { 'data-prestamo-cuotas': p.id } })}</div>` },
              ],
            });
            panel.querySelectorAll('[data-prestamo-cuotas]').forEach((btn) => {
              btn.addEventListener('click', () => abrirCuotas(Number(btn.dataset.prestamoCuotas)));
            });
          },
        },
        {
          id: 'carpetas-credito',
          label: 'Carpetas de crédito',
          html: `
            <div class="card">
              <div class="card-header">
                <div><h2>Expedientes para crédito</h2><span class="muted text-sm">Checklist bancario: balance, estado de resultados, libro IVA, flujo de caja, estatuto y constancias.</span></div>
              </div>
              <div id="carpetas-credito-table"></div>
            </div>`,
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#carpetas-credito-table'), {
              rows: listaCarpetas,
              emptyText: 'Sin expedientes. Creá uno desde Proyectos y operaciones, sección Expedientes.',
              columns: [
                { label: 'Carpeta', render: (c) => esc(c.nombre) },
                { label: 'Código', render: (c) => esc(c.codigo || '-') },
                { label: 'Ítems listos', render: (c) => `${(c.items || []).filter((i) => i.estado === ESTADOS_CARPETA_CREDITO_ITEM.LISTO).length}/${(c.items || []).length}` },
                { label: 'Estado', render: (c) => estadoBadge(c.estado) },
                {
                  label: '',
                  render: (c) => `<div class="actions">${renderActionBtn({ icon: 'plus', title: 'Generar checklist bancario', attrs: { 'data-carpeta-checklist': c.id } })}${renderActionBtn({ icon: 'pdf', title: 'Imprimir carpeta de crédito', attrs: { 'data-carpeta-pdf': c.id } })}</div>`,
                },
              ],
            });
            panel.querySelectorAll('[data-carpeta-checklist]').forEach((btn) => {
              btn.addEventListener('click', async () => {
                try {
                  await api(`/api/tesoreria/carpetas-credito/${btn.dataset.carpetaChecklist}/checklist`, { method: 'POST', body: {} });
                  toast('Checklist bancario generado');
                  await draw();
                } catch (err) { toast(err.message, true); }
              });
            });
            panel.querySelectorAll('[data-carpeta-pdf]').forEach((btn) => {
              btn.addEventListener('click', () => openPdfFromGetEndpoint(`/api/print/carpeta-credito/${btn.dataset.carpetaPdf}/pdf`));
            });
          },
        },
      ],
    });
  };

  await draw();
}
