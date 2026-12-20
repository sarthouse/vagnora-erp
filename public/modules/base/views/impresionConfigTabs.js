import { api, apiBlob, toast } from '../../../lib/api.js';
import {
  DRIVERS_IMPRESORA,
  ROLES_IMPRESORA,
  LENGUAJES_IMPRESION,
  ESTADOS_PRINT_JOB,
} from '../../../lib/ssotConstants.js';
import { esc, fmtDate, cargarConFallback } from '../../../lib/format.js';
import { renderDataTable, showConfirmModal, showFormModal } from '../../../lib/engine/index.js';

const ENTIDAD_ETIQUETA_OPTS = [
  { value: 'producto', label: 'Producto / Variante' },
  { value: 'lote', label: 'Lote' },
  { value: 'operacion_stock', label: 'Operación de Stock' },
  { value: 'ubicacion', label: 'Ubicación de Depósito' },
  { value: 'stock_quant', label: 'Stock Quant (Ubic + Lote)' },
  { value: 'venta', label: 'Bulto / Despacho de Venta' },
  { value: 'activo_fijo', label: 'Activo Fijo (Patrimonial)' },
];

function enumOptions(obj, labelMap = {}) {
  return Object.values(obj).map((v) => ({
    value: v,
    label: labelMap[v] || String(v).toUpperCase(),
  }));
}

export async function mountImpresorasTab(panelEl) {
  const render = async () => {
    const { valores: [impresoras], fallos: fallosImp } = await cargarConFallback([
      () => api('/api/spool/impresoras?incluir_inactivas=1'),
    ], [[]]);
    if (fallosImp > 0) toast('No se pudieron cargar las impresoras configuradas.', true);
    panelEl.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Impresoras Configuradas</h2>
            <span class="muted text-sm">Ticketeras térmicas, etiquetadoras ZPL/TSPL y salidas PDF por navegador.</span>
          </div>
          <div class="flex gap-sm flex-wrap">
            <button type="button" class="btn btn-sm" id="btn-detect-printers">Detectar del Sistema</button>
            <button type="button" class="btn btn-sm btn-primary" id="btn-new-printer">+ Nueva Impresora</button>
          </div>
        </div>
        <div id="cfg-printers-table"></div>
      </div>
    `;

    const openPrinterModal = async (existing = null, prefill = {}) => {
      const src = existing || prefill || {};
      const vals = await showFormModal({
        title: existing ? `Editar Impresora: ${existing.nombre}` : 'Nueva Impresora',
        submitLabel: existing ? 'Guardar Cambios' : 'Crear Impresora',
        fields: [
          { name: 'nombre', label: 'Nombre *', required: true, value: src.nombre || '', placeholder: 'Ej. Zebra Depósito / Ticketera Caja 1' },
          {
            name: 'rol',
            label: 'Rol *',
            type: 'select',
            value: src.rol || ROLES_IMPRESORA.ETIQUETA,
            options: enumOptions(ROLES_IMPRESORA, {
              [ROLES_IMPRESORA.ETIQUETA]: 'Etiqueta',
              [ROLES_IMPRESORA.TICKET]: 'Ticket POS',
              [ROLES_IMPRESORA.DOCUMENTO]: 'Documento A4',
            }),
          },
          {
            name: 'driver',
            label: 'Driver / Transporte *',
            type: 'select',
            value: src.driver || DRIVERS_IMPRESORA.WINDOWS_RAW,
            options: enumOptions(DRIVERS_IMPRESORA, {
              [DRIVERS_IMPRESORA.WINDOWS_RAW]: 'Windows RAW (Cola local)',
              [DRIVERS_IMPRESORA.TCP_IP]: 'TCP/IP Directo (Puerto 9100)',
              [DRIVERS_IMPRESORA.BROWSER]: 'Navegador (PDF)',
            }),
          },
          {
            name: 'lenguaje',
            label: 'Lenguaje *',
            type: 'select',
            value: src.lenguaje || LENGUAJES_IMPRESION.ZPL,
            options: enumOptions(LENGUAJES_IMPRESION),
          },
          { name: 'destino', label: 'Cola Windows o IP', value: src.destino || '', placeholder: 'Ej. Zebra_ZD220 o 192.168.1.50' },
          { name: 'puerto', label: 'Puerto TCP', type: 'number', value: Number(src.puerto || 9100), min: 1, max: 65535 },
          { name: 'ancho_mm', label: 'Ancho (mm)', type: 'number', value: Number(src.ancho_mm || 40), min: 10 },
          { name: 'alto_mm', label: 'Alto (mm)', type: 'number', value: Number(src.alto_mm || 24), min: 10 },
          { name: 'dpi', label: 'DPI', type: 'number', value: Number(src.dpi || 203), min: 150 },
          { name: 'es_default', label: 'Impresora por defecto para este rol', type: 'checkbox', value: Number(src.es_default || 0) === 1 },
          { name: 'activa', label: 'Activa', type: 'checkbox', value: src.activa === undefined ? true : Number(src.activa) === 1 },
        ],
      });
      if (!vals) return;
      try {
        if (existing) {
          await api(`/api/spool/impresoras/${existing.id}`, { method: 'PUT', body: JSON.stringify(vals) });
          toast('Impresora actualizada');
        } else {
          await api('/api/spool/impresoras', { method: 'POST', body: JSON.stringify(vals) });
          toast('Impresora creada');
        }
        await render();
      } catch (err) {
        toast(err.message, true);
      }
    };

    panelEl.querySelector('#btn-new-printer')?.addEventListener('click', () => openPrinterModal(null));
    panelEl.querySelector('#btn-detect-printers')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/spool/impresoras/sistema');
        const detected = res?.impresoras || [];
        if (!detected.length) {
          toast('No se detectaron impresoras instaladas en el sistema', true);
          return;
        }
        const pick = await showFormModal({
          title: 'Impresoras detectadas en el sistema',
          submitLabel: 'Usar seleccionada',
          fields: [
            {
              name: 'cola',
              label: 'Seleccionar impresora del SO',
              type: 'select',
              value: detected[0]?.name || '',
              options: detected.map((d) => ({
                value: d.name,
                label: `${d.name}${d.portName ? ` (${d.portName})` : ''}`,
              })),
            },
          ],
        });
        if (!pick?.cola) return;
        await openPrinterModal(null, {
          nombre: pick.cola,
          destino: pick.cola,
          driver: DRIVERS_IMPRESORA.WINDOWS_RAW,
        });
      } catch (err) {
        toast(err.message, true);
      }
    });

    renderDataTable(panelEl.querySelector('#cfg-printers-table'), {
      rows: impresoras || [],
      emptyText: 'No hay impresoras configuradas.',
      columns: [
        { key: 'nombre', label: 'Nombre', render: (r) => `${esc(r.nombre)}${Number(r.es_default) ? ' <span class="badge badge-success">Default</span>' : ''}` },
        { key: 'rol', label: 'Rol' },
        { key: 'driver', label: 'Driver' },
        { key: 'lenguaje', label: 'Lenguaje', render: (r) => `<code>${esc(r.lenguaje)}</code>` },
        { key: 'destino', label: 'Cola / Destino', render: (r) => r.destino ? `<code>${esc(r.destino)}${r.driver === DRIVERS_IMPRESORA.TCP_IP ? `:${r.puerto || 9100}` : ''}</code>` : '<span class="muted">-</span>' },
        { key: 'tamano', label: 'Etiqueta / DPI', render: (r) => `${Number(r.ancho_mm || 40)}x${Number(r.alto_mm || 24)}mm · ${Number(r.dpi || 203)}dpi` },
        { key: 'activa', label: 'Estado', render: (r) => Number(r.activa) ? '<span class="badge badge-success">Activa</span>' : '<span class="badge badge-muted">Inactiva</span>' },
      ],
      actions: [
        {
          label: 'Probar',
          className: 'btn btn-sm',
          onClick: async (r) => {
            try {
              const out = await api(`/api/spool/impresoras/${r.id}/test`, { method: 'POST', body: '{}' });
              toast(out?.estado === ESTADOS_PRINT_JOB.COMPLETADO ? `Prueba enviada a ${r.nombre}` : `Trabajo #${out?.id || ''} en estado ${out?.estado || ''}`);
            } catch (err) {
              toast(err.message, true);
            }
          },
        },
        {
          label: 'Editar',
          className: 'btn btn-sm',
          onClick: (r) => openPrinterModal(r),
        },
        {
          label: 'Eliminar',
          className: 'btn btn-sm btn-danger',
          onClick: async (r) => {
            if (!(await showConfirmModal(`¿Eliminar la impresora "${r.nombre}"?`))) return;
            try {
              await api(`/api/spool/impresoras/${r.id}`, { method: 'DELETE' });
              toast('Impresora eliminada');
              await render();
            } catch (err) {
              toast(err.message, true);
            }
          },
        },
      ],
    });
  };

  await render();
}

export async function mountEtiquetasTab(panelEl) {
  const render = async () => {
    const { valores: [data], fallos: fallosTpl } = await cargarConFallback([
      () => api('/api/etiquetas/plantillas?incluir_inactivas=1'),
    ], [{ plantillas: [], default_btw: null, presets: [] }]);
    if (fallosTpl > 0) toast('No se pudieron cargar las plantillas de etiquetas.', true);
    const plantillas = data?.plantillas || [];
    const defaultBtw = data?.default_btw || {};
    const presets = data?.presets || [];

    panelEl.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Plantillas de Etiquetas</h2>
            <span class="muted text-sm">Formatos multi-columna para ZPL, TSPL y PDF compatibles con etiquetas térmicas.</span>
          </div>
          <div class="flex gap-sm flex-wrap">
            ${presets.length ? `<button type="button" class="btn btn-sm" id="btn-new-label-preset">+ Desde Preset</button>` : ''}
            <button type="button" class="btn btn-sm btn-primary" id="btn-new-label-tpl">+ Nueva Plantilla</button>
          </div>
        </div>
        <div id="cfg-labels-table"></div>
      </div>
    `;

    const openTplModal = async (existing = null, preset = null) => {
      const src = existing || preset || defaultBtw || {};
      const elementosText = typeof src.elementos_json === 'string' && src.elementos_json
        ? src.elementos_json
        : JSON.stringify(src.elementos || [], null, 2);

      const vals = await showFormModal({
        title: existing ? `Editar Plantilla: ${existing.nombre}` : 'Nueva Plantilla de Etiqueta',
        submitLabel: existing ? 'Guardar Cambios' : 'Crear Plantilla',
        fields: [
          { name: 'nombre', label: 'Nombre *', required: true, value: existing ? existing.nombre : (src.nombre || 'Nueva Plantilla') },
          { name: 'entidad', label: 'Entidad *', type: 'select', value: src.entidad || 'producto', options: ENTIDAD_ETIQUETA_OPTS },
          { name: 'ancho_mm', label: 'Ancho (mm)', type: 'number', value: Number(src.ancho_mm || 40), min: 10 },
          { name: 'alto_mm', label: 'Alto (mm)', type: 'number', value: Number(src.alto_mm || 24), min: 10 },
          { name: 'columnas', label: 'Columnas', type: 'number', value: Number(src.columnas || 2), min: 1, max: 6 },
          { name: 'gap_col_mm', label: 'Gap Columna (mm)', type: 'number', value: Number(src.gap_col_mm ?? 3), min: 0 },
          { name: 'gap_fila_mm', label: 'Gap Fila (mm)', type: 'number', value: Number(src.gap_fila_mm ?? 3), min: 0 },
          { name: 'dpi', label: 'DPI', type: 'number', value: Number(src.dpi || 203), min: 150 },
          { name: 'elementos_json', label: 'Elementos JSON — campos: modelo, nombre, sku, codigo, codigo_barras, precio_fmt, lote, fecha_vencimiento, ubicacion, cliente, comprobante, domicilio (según entidad; tipo: text, barcode o qrcode; field "fijo" para texto literal)', type: 'textarea', rows: 6, full: true, value: elementosText },
          { name: 'es_default', label: 'Plantilla por defecto para esta entidad', type: 'checkbox', value: Number(existing?.es_default || 0) === 1 },
          { name: 'activa', label: 'Activa', type: 'checkbox', value: existing ? Number(existing.activa) === 1 : true },
        ],
      });
      if (!vals) return;
      try {
        if (existing) {
          await api(`/api/etiquetas/plantillas/${existing.id}`, { method: 'PUT', body: JSON.stringify(vals) });
          toast('Plantilla actualizada');
        } else {
          await api('/api/etiquetas/plantillas', { method: 'POST', body: JSON.stringify(vals) });
          toast('Plantilla creada');
        }
        await render();
      } catch (err) {
        toast(err.message, true);
      }
    };

    panelEl.querySelector('#btn-new-label-tpl')?.addEventListener('click', () => openTplModal(null, null));
    panelEl.querySelector('#btn-new-label-preset')?.addEventListener('click', async () => {
      const pick = await showFormModal({
        title: 'Elegir Preset de Etiqueta',
        submitLabel: 'Continuar',
        fields: [
          {
            name: 'key',
            label: 'Formato preconfigurado',
            type: 'select',
            value: presets[0]?.key || '',
            options: presets.map((p) => ({ value: p.key, label: `${p.nombre} (${p.ancho_mm}x${p.alto_mm}mm)` })),
          },
        ],
      });
      if (!pick?.key) return;
      const chosen = presets.find((p) => p.key === pick.key);
      await openTplModal(null, chosen || null);
    });

    renderDataTable(panelEl.querySelector('#cfg-labels-table'), {
      rows: plantillas,
      emptyText: 'No hay plantillas personalizadas. Se usa el formato estándar 40x24mm 2 col.',
      columns: [
        { key: 'nombre', label: 'Nombre', render: (r) => `${esc(r.nombre)}${Number(r.es_default) ? ' <span class="badge badge-success">Default</span>' : ''}` },
        { key: 'entidad', label: 'Entidad' },
        { key: 'medidas', label: 'Medidas', render: (r) => `${Number(r.ancho_mm)}x${Number(r.alto_mm)}mm · ${Number(r.columnas)} col` },
        { key: 'dpi', label: 'DPI' },
        { key: 'activa', label: 'Estado', render: (r) => Number(r.activa) ? '<span class="badge badge-success">Activa</span>' : '<span class="badge badge-muted">Inactiva</span>' },
      ],
      actions: [
        {
          label: 'Vista Previa PDF',
          className: 'btn btn-sm',
          onClick: async (r) => {
            try {
              const blob = await apiBlob('/api/etiquetas/generar', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  plantilla_id: r.id,
                  lenguaje: LENGUAJES_IMPRESION.PDF,
                  items: [
                    {
                      modelo: 'PRODUCTO EJEMPLO',
                      nombre: 'Producto Ejemplo',
                      sku: 'SKU-DEMO-01',
                      codigo_barras: '7790000000018',
                      precio: 12500,
                      lote: 'L-2026-01',
                      entrega: 'OC-101',
                      copias: 2,
                    },
                  ],
                }),
              });
              const url = URL.createObjectURL(blob);
              window.open(url, '_blank', 'noopener');
              setTimeout(() => URL.revokeObjectURL(url), 60_000);
            } catch (err) {
              toast(err.message, true);
            }
          },
        },
        {
          label: 'Editar',
          className: 'btn btn-sm',
          onClick: (r) => openTplModal(r),
        },
        {
          label: 'Eliminar',
          className: 'btn btn-sm btn-danger',
          onClick: async (r) => {
            if (!(await showConfirmModal(`¿Eliminar la plantilla "${r.nombre}"?`))) return;
            try {
              await api(`/api/etiquetas/plantillas/${r.id}`, { method: 'DELETE' });
              toast('Plantilla eliminada');
              await render();
            } catch (err) {
              toast(err.message, true);
            }
          },
        },
      ],
    });
  };

  await render();
}

export async function mountSpoolTab(panelEl) {
  let filtroEstado = '';

  const render = async () => {
    const qs = new URLSearchParams({ limit: '80' });
    if (filtroEstado) qs.set('estado', filtroEstado);
    const { valores: [jobs, impresoras], fallos: fallosSpool } = await cargarConFallback([
      () => api(`/api/spool/jobs?${qs.toString()}`),
      () => api('/api/spool/impresoras?incluir_inactivas=1'),
    ], [[], []]);
    if (fallosSpool > 0) toast('No se pudo cargar toda la información de la cola de impresión.', true);
    const impById = new Map((impresoras || []).map((i) => [Number(i.id), i.nombre]));

    panelEl.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Monitor de Cola de Impresión (Spool)</h2>
            <span class="muted text-sm">Trabajos enviados a impresoras térmicas, tickets POS y etiquetas.</span>
          </div>
          <div class="flex gap-sm flex-wrap items-center">
            <select id="cfg-spool-estado" class="input input-sm">
              <option value="">Todos los estados</option>
              ${Object.values(ESTADOS_PRINT_JOB).map((e) => `<option value="${esc(e)}" ${filtroEstado === e ? 'selected' : ''}>${esc(e)}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-sm" id="btn-refresh-spool">Actualizar</button>
          </div>
        </div>
        <div id="cfg-spool-table"></div>
      </div>
    `;

    panelEl.querySelector('#cfg-spool-estado')?.addEventListener('change', (ev) => {
      filtroEstado = ev.target.value || '';
      render();
    });
    panelEl.querySelector('#btn-refresh-spool')?.addEventListener('click', () => render());

    renderDataTable(panelEl.querySelector('#cfg-spool-table'), {
      rows: jobs || [],
      emptyText: 'No hay trabajos de impresión registrados.',
      columns: [
        { key: 'id', label: '#', render: (r) => `<code>#${r.id}</code>` },
        { key: 'created_at', label: 'Fecha', render: (r) => fmtDate(r.created_at) },
        { key: 'impresora_id', label: 'Impresora', render: (r) => esc(impById.get(Number(r.impresora_id)) || (r.impresora_id ? `ID ${r.impresora_id}` : 'Navegador')) },
        { key: 'tipo_documento', label: 'Documento', render: (r) => `${esc(r.tipo_documento)}${r.referencia_id ? ` (#${r.referencia_id})` : ''}` },
        { key: 'lenguaje', label: 'Lenguaje', render: (r) => `<code>${esc(r.lenguaje)}</code>` },
        { key: 'copias', label: 'Copias', align: 'right' },
        {
          key: 'estado',
          label: 'Estado',
          render: (r) => {
            const cls = r.estado === ESTADOS_PRINT_JOB.COMPLETADO
              ? 'badge-success'
              : (r.estado === ESTADOS_PRINT_JOB.ERROR ? 'badge-danger' : 'badge-muted');
            return `<span class="badge ${cls}">${esc(r.estado)}</span>`;
          },
        },
        { key: 'error_msg', label: 'Detalle / Error', render: (r) => r.error_msg ? `<span class="text-danger text-sm">${esc(r.error_msg)}</span>` : '<span class="muted">-</span>' },
      ],
      actions: [
        {
          label: 'Reintentar',
          className: 'btn btn-sm',
          show: (r) => r.estado === ESTADOS_PRINT_JOB.ERROR || r.estado === ESTADOS_PRINT_JOB.PENDIENTE,
          onClick: async (r) => {
            try {
              await api(`/api/spool/jobs/${r.id}/reintentar`, { method: 'POST', body: '{}' });
              toast(`Trabajo #${r.id} reenviado`);
              await render();
            } catch (err) {
              toast(err.message, true);
            }
          },
        },
        {
          label: 'Cancelar',
          className: 'btn btn-sm btn-danger',
          show: (r) => r.estado === ESTADOS_PRINT_JOB.PENDIENTE || r.estado === ESTADOS_PRINT_JOB.ERROR,
          onClick: async (r) => {
            try {
              await api(`/api/spool/jobs/${r.id}/cancelar`, { method: 'POST', body: '{}' });
              toast(`Trabajo #${r.id} cancelado`);
              await render();
            } catch (err) {
              toast(err.message, true);
            }
          },
        },
      ],
    });
  };

  await render();
}
