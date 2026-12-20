import { api, toast } from '../../../lib/api.js';
import { esc, estadoBadge, cargarConFallback } from '../../../lib/format.js';
import { mountPageView, renderDataTable, showFormModal } from '../../../lib/engine/index.js';

export async function renderRutasStockView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const { valores: [rutas, ubicaciones, productos], fallos } = await cargarConFallback([
    () => api('/api/stock-rutas'),
    () => api('/api/ubicaciones'),
    () => api('/api/productos?limit=200'),
  ], [[], [], []]);
  if (fallos > 0) toast('No se pudo cargar toda la información de rutas de stock.', true);

  const opcionesUbicacion = [{ value: '', label: 'Elegí una ubicación…' }, ...(ubicaciones || []).filter((u) => Number(u.activa) !== 0).map((u) => ({ value: String(u.id), label: `${u.codigo || ''} ${u.nombre || ''}`.trim() }))];

  const nuevaRuta = async () => {
    const vals = await showFormModal({
      title: 'Nueva ruta de stock',
      submitLabel: 'Crear ruta',
      fields: [
        { name: 'nombre', label: 'Nombre *', required: true, full: true },
        { name: 'activa', label: 'Activa', type: 'checkbox', value: true },
      ],
    });
    if (!vals) return;
    try {
      await api('/api/stock-rutas', { method: 'POST', body: { nombre: vals.nombre, activa: vals.activa ? 1 : 0 } });
      toast('Ruta creada');
      await renderRutasStockView();
    } catch (err) { toast(err.message, true); }
  };

  const nuevaRegla = async (rutaId) => {
    const vals = await showFormModal({
      title: 'Nueva regla push/pull',
      submitLabel: 'Agregar regla',
      fields: [
        { name: 'tipo', label: 'Tipo', type: 'select', value: 'push', options: [{ value: 'push', label: 'Push (al confirmar empuja)' }, { value: 'pull', label: 'Pull (abastece hacia atrás)' }] },
        { name: 'secuencia', label: 'Secuencia', type: 'number', value: 1, min: 1 },
        { name: 'ubicacion_origen_id', label: 'Ubicación origen *', type: 'select', required: true, value: '', options: opcionesUbicacion },
        { name: 'ubicacion_destino_id', label: 'Ubicación destino *', type: 'select', required: true, value: '', options: opcionesUbicacion },
        { name: 'tipo_operacion', label: 'Tipo de operación', type: 'select', value: 'interno', options: [{ value: 'recepcion', label: 'Recepción' }, { value: 'interno', label: 'Interno (traslado)' }, { value: 'despacho', label: 'Despacho' }] },
        { name: 'auto_confirmar', label: 'Confirmar automáticamente', type: 'checkbox' },
        { name: 'requiere_qc', label: 'Requiere QC (no auto-confirmar)', type: 'checkbox' },
        { name: 'producto_id', label: 'Producto específico (vacío = todos)', type: 'select', value: '', options: [{ value: '', label: 'Todos los productos' }, ...(productos || []).map((p) => ({ value: String(p.id), label: p.nombre || `Producto #${p.id}` }))] },
        { name: 'stock_minimo', label: 'Stock mínimo (pull)', type: 'number', min: 0, step: 'any' },
        { name: 'cantidad_reposicion', label: 'Cantidad a reponer (pull)', type: 'number', min: 0, step: 'any' },
        { name: 'horario_push', label: 'Horario push desde (HH:MM)', placeholder: '08:00' },
      ],
    });
    if (!vals) return;
    try {
      await api(`/api/stock-rutas/${rutaId}/reglas`, {
        method: 'POST',
        body: {
          tipo: vals.tipo, secuencia: Number(vals.secuencia) || 1,
          ubicacion_origen_id: Number(vals.ubicacion_origen_id), ubicacion_destino_id: Number(vals.ubicacion_destino_id),
          tipo_operacion: vals.tipo_operacion, auto_confirmar: vals.auto_confirmar ? 1 : 0,
          requiere_qc: vals.requiere_qc ? 1 : 0,
          producto_id: vals.producto_id ? Number(vals.producto_id) : null,
          stock_minimo: vals.stock_minimo === '' || vals.stock_minimo === undefined ? null : Number(vals.stock_minimo),
          cantidad_reposicion: vals.cantidad_reposicion === '' || vals.cantidad_reposicion === undefined ? null : Number(vals.cantidad_reposicion),
          horario_push: vals.horario_push || '',
        },
      });
      toast('Regla agregada');
      await renderRutasStockView();
    } catch (err) { toast(err.message, true); }
  };

  const evaluarPull = async () => {
    const vals = await showFormModal({
      title: 'Evaluar pull de stock',
      submitLabel: 'Evaluar pull',
      fields: [
        { name: 'producto_id', label: 'Producto *', type: 'select', required: true, value: '', options: [{ value: '', label: 'Elegí un producto…' }, ...(productos || []).map((p) => ({ value: String(p.id), label: p.nombre || `Producto #${p.id}` }))] },
        { name: 'ubicacionDestinoId', label: 'Ubicación destino *', type: 'select', required: true, value: '', options: opcionesUbicacion },
        { name: 'cantidad', label: 'Cantidad', type: 'number', value: 1, min: 1 },
      ],
    });
    if (!vals) return;
    try {
      const res = await api('/api/stock-rutas/evaluar-pull', {
        method: 'POST',
        body: { productoId: Number(vals.producto_id), ubicacionDestinoId: Number(vals.ubicacionDestinoId), cantidad: Number(vals.cantidad) || 1 },
      });
      toast(`Pull evaluado: ${(res.generadas || []).length} operación(es) generada(s).`);
    } catch (err) { toast(err.message, true); }
  };

  mountPageView(root, {
    title: 'Rutas de stock',
    subtitle: 'Movimientos encadenados push (al confirmar) y pull (abastecimiento hacia atrás) entre ubicaciones.',
    actions: [
      { label: 'Evaluar pull', onClick: evaluarPull },
      { label: '+ Nueva ruta', primary: true, onClick: nuevaRuta },
    ],
    bodyHtml: `
      <div class="card mb-md">
        <div class="card-header"><div><h2>Tablero de flujo</h2></div><button type="button" class="btn btn-sm" id="rutas-tablero-refresh">Actualizar</button></div>
        <div class="card-body" id="rutas-tablero-body"><p class="muted">Cargando tablero…</p></div>
      </div>
      <div class="card"><div id="rutas-stock-table"></div></div>`,
    onAfterMount: async () => {
      const dibujarTablero = async () => {
        const host = root.querySelector('#rutas-tablero-body');
        if (!host) return;
        const tablero = await api('/api/stock-rutas/tablero-flujo').catch(() => null);
        if (!tablero) { host.innerHTML = '<p class="muted">No se pudo cargar el tablero de flujo.</p>'; return; }
        const porEstado = Object.entries(tablero.por_estado || {}).map(([estado, n]) => `${estado}: ${n}`).join(' · ') || 'sin operaciones encadenadas';
        host.innerHTML = `
          <p><span class="muted">Operaciones encadenadas:</span> <strong>${esc(tablero.operaciones_encadenadas)}</strong> (${esc(porEstado)}) · <span class="muted">Pendientes QC (borrador):</span> <strong>${esc(tablero.pendientes_qc)}</strong></p>
          <div id="rutas-tablero-table"></div>`;
        renderDataTable(host.querySelector('#rutas-tablero-table'), {
          rows: tablero.rutas || [],
          emptyText: 'Sin rutas configuradas.',
          columns: [
            { label: 'Ruta', render: (r) => `<strong>${esc(r.nombre || '—')}</strong>` },
            { label: 'Push', align: 'right', render: (r) => esc(r.reglas_push ?? 0) },
            { label: 'Pull', align: 'right', render: (r) => esc(r.reglas_pull ?? 0) },
            { label: 'Con QC', align: 'right', render: (r) => esc(r.reglas_qc ?? 0) },
            { label: 'Estado', render: (r) => estadoBadge(Number(r.activa) === 1 ? 'Activa' : 'Inactiva') },
          ],
        });
      };
      dibujarTablero();
      root.querySelector('#rutas-tablero-refresh')?.addEventListener('click', dibujarTablero);
      renderDataTable(root.querySelector('#rutas-stock-table'), {
        rows: rutas || [],
        emptyText: 'Sin rutas de stock configuradas.',
        columns: [
          { label: 'Nombre', render: (r) => `<strong>${esc(r.nombre || '—')}</strong>` },
          { label: 'Reglas', render: (r) => esc((r.reglas || []).length) },
          { label: 'Estado', render: (r) => estadoBadge(Number(r.activa) === 1 ? 'Activa' : 'Inactiva') },
          {
            label: 'Reglas push/pull', render: (r) => (r.reglas || []).length
              ? (r.reglas || []).map((g) => `${esc(g.secuencia)}. ${esc(g.tipo)}: ${esc(g.origen_nombre || g.ubicacion_origen_id)} → ${esc(g.destino_nombre || g.ubicacion_destino_id)}`).join('<br>')
              : '<span class="muted">—</span>',
          },
          { label: '', align: 'right', render: (r) => `<button type="button" class="btn btn-sm" data-ruta-regla="${r.id}">+ Regla</button>` },
        ],
      });
      root.querySelectorAll('[data-ruta-regla]').forEach((btn) => btn.addEventListener('click', () => nuevaRegla(Number(btn.dataset.rutaRegla))));
    },
  });
}
