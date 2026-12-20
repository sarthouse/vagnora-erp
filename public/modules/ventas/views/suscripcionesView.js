import { api, toast } from '../../../lib/api.js';
import { esc, fmtDate, fmtMoney, renderActionBtn } from '../../../lib/format.js';
import {
  mountPageView,
  renderDataTable,
  createModal,
  showConfirmModal,
  showFormModal,
} from '../../../lib/engine/index.js';

const FRECUENCIAS = [
  { value: 'semanal', label: 'Semanal' },
  { value: 'quincenal', label: 'Quincenal' },
  { value: 'mensual', label: 'Mensual' },
  { value: 'bimestral', label: 'Bimestral' },
  { value: 'trimestral', label: 'Trimestral' },
  { value: 'anual', label: 'Anual' },
];
const frecuenciaLabel = (v) => FRECUENCIAS.find((f) => f.value === v)?.label || v || '—';
const modoLabel = (v) => ({ manual: 'Cobro manual', link_mp: 'Link de Mercado Pago', debito_mp: 'Débito de Mercado Pago' }[v] || v || '—');
const estadoBadge = (estado) => {
  const mapa = {
    activa: '<span class="badge badge-ok">Activa</span>',
    pausada: '<span class="badge badge-warn">Pausada</span>',
    morosa: '<span class="badge badge-danger">Morosa</span>',
    cancelada: '<span class="badge badge-muted">Cancelada</span>',
  };
  return mapa[estado] || esc(estado || '—');
};
const cicloBadge = (estado) => {
  const mapa = {
    generada: '<span class="badge badge-warn">Generada</span>',
    pagada: '<span class="badge badge-ok">Pagada</span>',
    fallida: '<span class="badge badge-danger">Fallida</span>',
  };
  return mapa[estado] || esc(estado || '—');
};

function dbActual() {
  return window.__currentDbName || new URLSearchParams(window.location.search).get('db') || '';
}

export async function renderSuscripcionesView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  let filtroEstado = '';

  const [clientes, productos] = await Promise.all([
    api('/api/contactos?es_cliente=1&limit=500').catch(() => []),
    api('/api/productos?se_vende=1').then((r) => (Array.isArray(r) ? r : (r?.items || []))).catch(() => []),
  ]);
  const clientePorId = new Map((clientes || []).map((c) => [Number(c.id), c.nombre || '']));

  const abrirModalItems = (el, state) => {
    const form = el.querySelector('form');
    if (!form) return;
    const host = document.createElement('div');
    host.className = 'mt-md';
    host.innerHTML = `
      <div class="mb-sm"><span>Ítems de la suscripción</span></div>
      <div class="susc-items"></div>
      <button type="button" class="btn btn-secondary btn-sm mt-sm">Agregar ítem</button>
    `;
    form.insertAdjacentElement('afterend', host);
    const lista = host.querySelector('.susc-items');
    const btnAgregar = host.querySelector('.btn');

    const opcionesProducto = (seleccionado) => (productos || []).map((p) => {
      const precio = Number(p.precio || 0);
      const etiqueta = `${p.nombre || `Producto #${p.id}`}${precio > 0 ? ` · ${fmtMoney(precio)}` : ''}`;
      return `<option value="${p.id}" ${Number(p.id) === Number(seleccionado) ? 'selected' : ''}>${esc(etiqueta)}</option>`;
    }).join('');

    const leerItems = () => [...lista.querySelectorAll('[data-susc-item]')].map((fila) => ({
      producto_id: Number(fila.querySelector('.susc-item-producto')?.value || 0),
      cantidad: Number(fila.querySelector('.susc-item-cantidad')?.value || 1),
      precio_unitario: Number(fila.querySelector('.susc-item-precio')?.value || 0),
    })).filter((item) => item.producto_id > 0 && item.cantidad > 0);

    const sincronizar = () => { state.items = leerItems(); };

    const agregarFila = (item = {}) => {
      const fila = document.createElement('div');
      fila.className = 'form-row mb-sm';
      fila.dataset.suscItem = '';
      fila.innerHTML = `
        <select class="input susc-item-producto" aria-label="Producto">${opcionesProducto(item.producto_id)}</select>
        <input type="number" class="input susc-item-cantidad" aria-label="Cantidad" min="0.01" step="any" value="${esc(item.cantidad ?? 1)}">
        <input type="number" class="input susc-item-precio" aria-label="Precio unitario" min="0" step="0.01" value="${esc(item.precio_unitario ?? 0)}">
        <button type="button" class="btn btn-sm susc-item-quitar">Quitar</button>
      `;
      fila.querySelector('.susc-item-quitar')?.addEventListener('click', () => {
        fila.remove();
        sincronizar();
      });
      lista.appendChild(fila);
      sincronizar();
    };

    host.addEventListener('input', sincronizar);
    host.addEventListener('change', sincronizar);
    btnAgregar?.addEventListener('click', () => agregarFila());
    const iniciales = Array.isArray(state.items) && state.items.length ? state.items : [{}];
    for (const item of iniciales) agregarFila(item);
    sincronizar();
  };

  const abrirModalSuscripcion = async (existente = null) => {
    const vals = await showFormModal({
      title: existente ? 'Editar suscripción' : 'Nueva suscripción',
      submitLabel: 'Guardar',
      size: 'md',
      fields: [
        {
          name: 'contacto_id', label: 'Cliente', type: 'select', required: true,
          value: existente ? String(existente.contacto_id) : '',
          options: [{ value: '', label: 'Seleccioná un cliente' }, ...(clientes || []).map((c) => ({ value: String(c.id), label: c.nombre || `Cliente #${c.id}` }))],
        },
        { name: 'descripcion', label: 'Descripción', required: true, value: existente?.descripcion || '', placeholder: 'Ej: Abono mensual de mantenimiento' },
        {
          name: 'frecuencia', label: 'Frecuencia', type: 'select', required: true,
          value: existente?.frecuencia || 'mensual',
          options: FRECUENCIAS,
        },
        { name: 'dia_emision', label: 'Día de emisión (1 a 28)', type: 'number', required: true, min: 1, max: 28, step: 1, value: existente?.dia_emision ?? 1 },
        { name: 'proximo_cobro_fecha', label: 'Próximo cobro', type: 'date', value: existente?.proximo_cobro_fecha || '' },
        {
          name: 'politica_precio', label: 'Política de precio', type: 'select', required: true,
          value: existente?.politica_precio || 'catalogo',
          options: [
            { value: 'catalogo', label: 'Precio vigente del producto' },
            { value: 'fijo', label: 'Precio fijo pactado en el ítem' },
          ],
        },
        {
          name: 'modo_cobro', label: 'Modo de cobro', type: 'select', required: true,
          value: existente?.modo_cobro || 'manual',
          options: [
            { value: 'manual', label: 'Cobro manual' },
            { value: 'link_mp', label: 'Link de pago de Mercado Pago' },
          ],
          help: 'Con link de Mercado Pago, cada ciclo genera su enlace de pago. El débito automático se suma en la próxima etapa.',
          helpVisible: true,
        },
        { name: 'auto_confirmar_venta', label: 'Confirmar la venta al generar el ciclo', type: 'checkbox', value: existente ? Number(existente.auto_confirmar_venta) === 1 : false, help: 'Apagado, cada venta nace en borrador para revisar antes de confirmar.', helpVisible: true },
        { name: 'notas', label: 'Notas', type: 'textarea', value: existente?.notas || '', full: true },
      ],
      initialState: { items: existente?.items?.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad, precio_unitario: i.precio_unitario })) || [] },
      onMount: (el, cleanup, state) => abrirModalItems(el, state),
    });
    if (!vals) return;
    const payload = {
      contacto_id: Number(vals.contacto_id),
      descripcion: vals.descripcion,
      frecuencia: vals.frecuencia,
      dia_emision: Number(vals.dia_emision),
      proximo_cobro_fecha: vals.proximo_cobro_fecha || undefined,
      politica_precio: vals.politica_precio,
      modo_cobro: vals.modo_cobro,
      auto_confirmar_venta: vals.auto_confirmar_venta ? 1 : 0,
      notas: vals.notas || '',
      items: vals.items || [],
    };
    try {
      if (existente) await api(`/api/ventas/suscripciones/${existente.id}`, { method: 'PUT', body: payload });
      else await api('/api/ventas/suscripciones', { method: 'POST', body: payload });
      toast('Suscripción guardada');
      await renderSuscripcionesView();
    } catch (err) {
      toast(err.message, true);
    }
  };

  const abrirDetalle = async (id) => {
    let detalle = null;
    try {
      detalle = await api(`/api/ventas/suscripciones/${id}`);
    } catch (err) {
      toast(err.message, true);
      return;
    }
    if (!detalle) return;
    createModal({
      title: `Suscripción · ${detalle.descripcion || ''}`,
      size: 'lg',
      bodyHtml: `
        <div class="mb-md">
          <p><span class="muted">Cliente:</span> ${esc(detalle.contacto_nombre || clientePorId.get(Number(detalle.contacto_id)) || '—')}</p>
          <p><span class="muted">Frecuencia:</span> ${esc(frecuenciaLabel(detalle.frecuencia))} · <span class="muted">Día de emisión:</span> ${esc(detalle.dia_emision)} · <span class="muted">Próximo cobro:</span> ${esc(fmtDate(detalle.proximo_cobro_fecha))}</p>
          <p><span class="muted">Precio:</span> ${esc(detalle.politica_precio === 'fijo' ? 'Fijo pactado' : 'Vigente del producto')} · <span class="muted">Modo de cobro:</span> ${esc(modoLabel(detalle.modo_cobro))} · <span class="muted">Estado:</span> ${estadoBadge(detalle.estado)}</p>
          ${detalle.notas ? `<p><span class="muted">Notas:</span> ${esc(detalle.notas)}</p>` : ''}
        </div>
        <div class="mb-md"><h3>Ítems</h3><div id="susc-items-table"></div></div>
        <div><h3>Ciclos generados</h3><div id="susc-ciclos-table"></div></div>
      `,
      onMount: (el, cleanup) => {
        renderDataTable(el.querySelector('#susc-items-table'), {
          rows: detalle.items || [],
          emptyText: 'Sin ítems.',
          columns: [
            { label: 'Producto', render: (r) => esc(r.producto_nombre || `Producto #${r.producto_id}`) },
            { label: 'Cantidad', align: 'right', render: (r) => esc(r.cantidad) },
            { label: 'Precio unitario', align: 'right', render: (r) => fmtMoney(r.precio_unitario) },
          ],
        });
        const db = dbActual();
        const ciclos = detalle.ciclos || [];
        renderDataTable(el.querySelector('#susc-ciclos-table'), {
          rows: ciclos,
          emptyText: 'Todavía no se generó ningún ciclo.',
          columns: [
            { label: 'Período', render: (r) => esc(r.periodo) },
            {
              label: 'Venta',
              render: (r) => r.venta_id
                ? `<a href="/ventas/${r.venta_id}${db ? `?db=${encodeURIComponent(db)}` : ''}" data-link>${esc(r.venta_numero || `Venta #${r.venta_id}`)}</a>`
                : '—',
            },
            { label: 'Total', align: 'right', render: (r) => r.venta_id ? fmtMoney(r.venta_total) : '—' },
            { label: 'Estado', render: (r) => cicloBadge(r.estado) },
            {
              label: 'Link de pago',
              render: (r) => {
                const partes = [];
                if (r.mp_init_point) {
                  partes.push(`<a href="${esc(r.mp_init_point)}" target="_blank" rel="noopener">Pagar</a>`);
                  partes.push(`<button type="button" class="btn btn-sm" data-susc-copiar="${ciclos.indexOf(r)}">Copiar enlace</button>`);
                }
                if (detalle.modo_cobro === 'link_mp' && r.venta_id && r.estado !== 'pagada') {
                  partes.push(`<button type="button" class="btn btn-sm" data-susc-linkmp="${r.id}">${r.mp_init_point ? 'Regenerar enlace' : 'Generar enlace'}</button>`);
                }
                return partes.join(' ') || '—';
              },
            },
            { label: 'Detalle del error', render: (r) => esc(r.error_detalle || '—') },
          ],
        });
        el.querySelectorAll('[data-susc-copiar]').forEach((b) => b.addEventListener('click', async () => {
          const ciclo = ciclos[Number(b.dataset.suscCopiar)];
          const link = ciclo?.mp_init_point || '';
          if (!link) return;
          try {
            await navigator.clipboard.writeText(link);
            toast('Enlace de pago copiado');
          } catch {
            toast(link);
          }
        }));
        el.querySelectorAll('[data-susc-linkmp]').forEach((b) => b.addEventListener('click', async () => {
          b.disabled = true;
          try {
            await api(`/api/ventas/suscripciones/${detalle.id}/ciclos/${b.dataset.suscLinkmp}/generar-link-mp`, { method: 'POST', body: {} });
            toast('Enlace de pago generado');
            cleanup();
            await abrirDetalle(detalle.id);
          } catch (err) {
            toast(err.message, true);
            b.disabled = false;
          }
        }));
      },
    });
  };

  const cambiarEstado = async (susc, estado) => {
    try {
      await api(`/api/ventas/suscripciones/${susc.id}/estado`, { method: 'POST', body: { estado } });
      toast('Suscripción actualizada');
      await renderSuscripcionesView();
    } catch (err) {
      toast(err.message, true);
    }
  };

  const generarCiclo = async (susc) => {
    try {
      const res = await api(`/api/ventas/suscripciones/${susc.id}/generar-ciclo`, { method: 'POST', body: {} });
      if (res?.estado === 'fallida') toast('No se pudo generar el ciclo. Revisá el historial de la suscripción.', true);
      else if (res?.idempotente) toast('El ciclo de este período ya estaba generado.');
      else toast('Ciclo generado correctamente.');
      await renderSuscripcionesView();
    } catch (err) {
      toast(err.message, true);
    }
  };

  const draw = async () => {
    const qs = new URLSearchParams();
    if (filtroEstado) qs.set('estado', filtroEstado);
    const suscripciones = await api(`/api/ventas/suscripciones${qs.toString() ? `?${qs}` : ''}`).catch(() => []);

    mountPageView(root, {
      title: 'Suscripciones de ventas',
      subtitle: 'Cobros recurrentes: cada ciclo genera su venta y el cobro la salda',
      actions: [
        { label: 'Nueva suscripción', primary: true, onClick: () => abrirModalSuscripcion() },
      ],
      kpis: [
        { label: 'Activas', value: String((suscripciones || []).filter((s) => s.estado === 'activa').length) },
        { label: 'Pausadas', value: String((suscripciones || []).filter((s) => s.estado === 'pausada').length) },
        { label: 'Morosas', value: String((suscripciones || []).filter((s) => s.estado === 'morosa').length) },
        { label: 'Ciclos generados', value: String((suscripciones || []).reduce((s, x) => s + Number(x.ciclos_count || 0), 0)) },
      ],
      tabs: [
        {
          id: 'suscripciones',
          label: 'Suscripciones',
          badge: (suscripciones || []).length,
          html: `
            <div class="card">
              <div class="mb-sm">
                <label for="susc-filtro-estado">Estado</label>
                <select id="susc-filtro-estado" class="input input-sm">
                  <option value="" ${filtroEstado === '' ? 'selected' : ''}>Todos</option>
                  <option value="activa" ${filtroEstado === 'activa' ? 'selected' : ''}>Activa</option>
                  <option value="pausada" ${filtroEstado === 'pausada' ? 'selected' : ''}>Pausada</option>
                  <option value="morosa" ${filtroEstado === 'morosa' ? 'selected' : ''}>Morosa</option>
                  <option value="cancelada" ${filtroEstado === 'cancelada' ? 'selected' : ''}>Cancelada</option>
                </select>
              </div>
              <div id="susc-table"></div>
            </div>
          `,
          onMount: (panel) => {
            panel.querySelector('#susc-filtro-estado')?.addEventListener('change', (ev) => {
              filtroEstado = ev.target.value || '';
              draw();
            });

            renderDataTable(panel.querySelector('#susc-table'), {
              rows: suscripciones || [],
              emptyText: 'No hay suscripciones para ese filtro. Creá la primera con «Nueva suscripción».',
              columns: [
                { label: 'Cliente', render: (r) => esc(r.contacto_nombre || clientePorId.get(Number(r.contacto_id)) || '—') },
                { label: 'Descripción', render: (r) => esc(r.descripcion || '—') },
                { label: 'Frecuencia', render: (r) => esc(frecuenciaLabel(r.frecuencia)) },
                { label: 'Modo de cobro', render: (r) => esc(modoLabel(r.modo_cobro)) },
                { label: 'Próximo cobro', render: (r) => esc(fmtDate(r.proximo_cobro_fecha)) },
                { label: 'Ciclos', align: 'right', render: (r) => esc(r.ciclos_count ?? 0) },
                { label: 'Estado', render: (r) => estadoBadge(r.estado) },
                {
                  label: 'Acciones', align: 'right',
                  render: (r) => [
                    renderActionBtn({ icon: 'view', title: 'Ver suscripción', attrs: { 'data-susc-ver': r.id } }),
                    renderActionBtn({ icon: 'edit', title: 'Editar suscripción', attrs: { 'data-susc-editar': r.id } }),
                    r.estado === 'activa'
                      ? renderActionBtn({ icon: 'cancel', title: 'Pausar suscripción', attrs: { 'data-susc-pausar': r.id } })
                      : '',
                    r.estado === 'pausada' || r.estado === 'morosa'
                      ? renderActionBtn({ icon: 'play', title: 'Reanudar suscripción', attrs: { 'data-susc-reanudar': r.id } })
                      : '',
                    r.estado !== 'cancelada'
                      ? renderActionBtn({ icon: 'collect', title: 'Generar ciclo ahora', attrs: { 'data-susc-generar': r.id } })
                      : '',
                  ].join(' '),
                },
              ],
            });

            panel.querySelectorAll('[data-susc-ver]').forEach((b) => b.addEventListener('click', () => abrirDetalle(Number(b.dataset.suscVer))));
            panel.querySelectorAll('[data-susc-editar]').forEach((b) => b.addEventListener('click', async () => {
              const detalle = await api(`/api/ventas/suscripciones/${b.dataset.suscEditar}`).catch(() => null);
              if (detalle) abrirModalSuscripcion(detalle);
            }));
            panel.querySelectorAll('[data-susc-pausar]').forEach((b) => b.addEventListener('click', async () => {
              const susc = (suscripciones || []).find((s) => Number(s.id) === Number(b.dataset.suscPausar));
              if (susc && await showConfirmModal(`¿Pausar la suscripción «${susc.descripcion}»? No va a generar ciclos hasta reanudarla.`, { title: 'Pausar suscripción', confirmText: 'Pausar' })) {
                await cambiarEstado(susc, 'pausada');
              }
            }));
            panel.querySelectorAll('[data-susc-reanudar]').forEach((b) => b.addEventListener('click', () => {
              const susc = (suscripciones || []).find((s) => Number(s.id) === Number(b.dataset.suscReanudar));
              if (susc) cambiarEstado(susc, 'activa');
            }));
            panel.querySelectorAll('[data-susc-generar]').forEach((b) => b.addEventListener('click', () => {
              const susc = (suscripciones || []).find((s) => Number(s.id) === Number(b.dataset.suscGenerar));
              if (susc) generarCiclo(susc);
            }));
          },
        },
      ],
    });
  };

  await draw();
}
