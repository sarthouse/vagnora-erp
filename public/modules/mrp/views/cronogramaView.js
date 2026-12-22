import { api, toast } from '../../../lib/api.js';
import { esc, fmtNum } from '../../../lib/format.js';
import { renderDataTable, renderKpiStrip, mountPageView, renderSpreadsheetTable } from '../../../lib/engine/index.js';

export async function renderCronogramaView() {
  const root = document.getElementById('app-view');
  const hoy = new Date().toISOString().slice(0, 10);
  const hasta = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const [data, centros, capacidad, rendimiento, talleresCap, scorecard, flujoAnalitico, prodMensual] = await Promise.all([
    api('/api/cronograma-compras'),
    api('/api/centros-trabajo').catch(() => []),
    api(`/api/produccion/capacidad?desde=${hoy}&hasta=${hasta}`).catch(() => ({ dias: [] })),
    api('/api/produccion/rendimiento').catch(() => ({ items: [] })),
    api('/api/contactos?es_taller=1').catch(() => []),
    api('/api/produccion/scorecard-talleres?dias=180').catch(() => ({ talleres: [], pareto_garantias: [] })),
    api('/api/produccion/flujo-analitico?dias=180').catch(() => ({ wip: [], bloqueadas: [], lead_por_proveedor: [] })),
    api('/api/produccion/mensual-talleres?meses=6').catch(() => []),
  ]);

  const urgBadge = (u) => {
    if (u === 'Comprar Hoy') return '<span class="badge badge-cancelado">Comprar Hoy</span>';
    if (u === 'Próximo') return '<span class="badge badge-warn">Próximo</span>';
    return '<span class="badge badge-ok">En Fecha</span>';
  };

  mountPageView(root, {
    title: 'Abastecimiento',
    subtitle: 'Fechas recomendadas de compra según etapas de órdenes activas, plazos de entrega y stock mínimo.',
    actions: [
      { label: '+ Nueva Compra', href: '/compras', primary: true },
    ],
    bodyHtml: `
    <div id="mrp-kpis"></div>

    <div class="card">
      <div class="card-header">
        <h2>Requerimientos Consolidados</h2>
      </div>
      <div id="mrp-consolidado-table"></div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2>Requerimientos por Etapa</h2>
      </div>
      <div id="mrp-req-table"></div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2>Reposición por Stock Mínimo</h2>
      </div>
      <div id="mrp-min-table"></div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2>Centros de Trabajo y Capacidad</h2>
          <span class="muted text-sm">Capacidad diaria en unidades por centro (taller externo o planta interna). 0 = sin límite.</span>
        </div>
      </div>
      <div id="mrp-centros-table"></div>
      <div class="card-body">
        <h2 class="mb-sm">Carga diaria contra capacidad</h2>
        <div id="mrp-capacidad-table"></div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2>Fábricas: cumplimiento y calidad</h2>
          <span class="muted text-sm">Entregas a tiempo y completas sobre etapas cerradas en 180 días, rendimiento de primera pasada y fallas más frecuentes.</span>
        </div>
      </div>
      <div id="mrp-scorecard-table"></div>
      <div class="card-body">
        <p class="muted text-sm" id="mrp-scorecard-pareto"></p>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2>Flujo de producción y capacidad por proveedor</h2>
          <span class="muted text-sm">Trabajo en curso por etapa, etapas bloqueadas y lead time mediano/P80 por fábrica.</span>
        </div>
      </div>
      <div class="card-body">
        <h3 class="mb-sm">Etapas bloqueadas</h3>
        <div id="mrp-flujo-bloqueadas"></div>
        <h3 class="mb-sm mt-md">Trabajo en curso por etapa</h3>
        <div id="mrp-flujo-wip"></div>
        <h3 class="mb-sm mt-md">Lead time por proveedor</h3>
        <div id="mrp-flujo-lead"></div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2>Producción mensual por fábrica</h2>
          <span class="muted text-sm">Últimos 6 meses: unidades aceptadas, rechazos, merma y mano de obra imputada.</span>
        </div>
      </div>
      <div id="mrp-prod-mensual"></div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2>Rendimiento del personal</h2>
          <span class="muted text-sm">Horas estándar de cada etapa contra horas trabajadas cargadas en la orden.</span>
        </div>
      </div>
      <div id="mrp-rendimiento-table"></div>
    </div>
  `,
  });

  renderKpiStrip(root.querySelector('#mrp-kpis'), [
    { label: 'Lead Time Promedio Histórico', value: `${data.lead_time_global_dias} días` },
    { label: 'Requerimientos', value: data.requerimientos.length },
    { label: 'Alertas Stock Mínimo', value: data.alertas_stock_minimo.length, tone: data.alertas_stock_minimo.length > 0 ? 'accent' : 'default' },
  ]);

  renderDataTable(root.querySelector('#mrp-consolidado-table'), {
    rows: data.consolidado || [],
    emptyText: 'No hay requerimientos consolidados pendientes.',
    columns: [
      { label: 'Urgencia', render: c => urgBadge(c.urgencia) },
      { label: 'Fecha Compra Óptima', render: c => `<strong>${esc(c.fecha_compra_optima)}</strong>` },
      { label: 'Lead Time', render: c => `${c.lead_time_dias} días` },
      { label: 'Producto', render: c => `${esc(c.producto_nombre)}` },
      { label: 'Proveedor', render: c => esc(c.proveedor_nombre || '-') },
      { label: 'Orígenes', render: c => (c.origenes || []).map(o => `<span class="badge badge-muted sx-4aa43e">${esc(o)}</span>`).join('') },
      { label: 'Demanda OPs', align: 'right', render: c => `${fmtNum(c.demanda_ordenes)} ${esc(c.udm)}` },
      { label: 'Disponible', align: 'right', render: c => fmtNum(c.stock_disponible) },
      { label: 'Stock Mín.', align: 'right', render: c => fmtNum(c.stock_minimo) },
      { label: 'A Comprar', align: 'right', render: c => `<strong>${c.a_comprar > 0 ? `${fmtNum(c.a_comprar)} ${esc(c.udm)}` : '-'}</strong>` },
    ],
  });

  renderDataTable(root.querySelector('#mrp-req-table'), {
    rows: data.requerimientos || [],
    emptyText: 'No hay requerimientos pendientes en órdenes de producción activas.',
    columns: [
      { label: 'Urgencia', render: r => urgBadge(r.urgencia) },
      { label: 'Fecha Compra Óptima', render: r => `<strong>${esc(r.fecha_compra_optima)}</strong>` },
      { label: 'Fecha Etapa', key: 'fecha_necesaria' },
      { label: 'Lead Time', render: r => `${r.lead_time_dias} días` },
      {
        label: 'Orden / Etapa',
        render: r => `
          ${r.orden_id
            ? `<a href="/ordenes/${r.orden_id}" data-link class="link-primary"><strong>${esc(r.origen)}</strong></a>`
            : `<span class="badge badge-warn">${esc(r.origen)}</span>`}
          <div class="muted sx-978ebc">${esc(r.etapa)}</div>
        `,
      },
      { label: 'Producto', render: r => `${esc(r.producto_nombre)}` },
      { label: 'Proveedor', render: r => esc(r.proveedor_nombre || '-') },
      { label: 'Req.', align: 'right', render: r => `${fmtNum(r.cantidad_necesaria)} ${esc(r.udm)}` },
      { label: 'Disponible', align: 'right', render: r => fmtNum(r.stock_disponible) },
      { label: 'A Comprar', align: 'right', render: r => `<strong>${r.a_comprar > 0 ? `${fmtNum(r.a_comprar)} ${esc(r.udm)}` : '-'}</strong>` },
    ],
  });

  const centrosRows = (centros || []).map(c => ({ ...c }));
  const tallerOptsCap = [{ value: '', label: '-- Interno / Sin taller --' }, ...(talleresCap || []).map(t => ({ value: String(t.id), label: t.nombre }))];
  renderSpreadsheetTable(root.querySelector('#mrp-centros-table'), {
    rows: centrosRows,
    compact: true,
    emptyText: 'Sin centros de trabajo cargados.',
    defaultNewRow: () => ({ nombre: '', tipo: 'interno', contacto_id: null, capacidad_unidades_dia: 0, activo: 1 }),
    onCreateRow: async ({ row }) => {
      if (!String(row.nombre || '').trim()) return false;
      const res = await api('/api/centros-trabajo', {
        method: 'POST',
        body: {
          nombre: String(row.nombre).trim(),
          tipo: row.tipo === 'taller' ? 'taller' : 'interno',
          contacto_id: row.tipo === 'taller' && row.contacto_id ? Number(row.contacto_id) : null,
          capacidad_unidades_dia: Math.max(0, Number(row.capacidad_unidades_dia) || 0),
        },
      });
      if (res?.id) row.id = res.id;
      toast('Centro de trabajo guardado');
      return true;
    },
    columns: [
      { key: 'nombre', label: 'Centro', type: 'text', render: (c) => esc(c.nombre || '-') },
      {
        key: 'tipo', label: 'Tipo', type: 'select', nowrap: true,
        options: [{ value: 'interno', label: 'Interno (planta)' }, { value: 'taller', label: 'Taller externo' }],
        getValue: (c) => c.tipo || 'interno',
        parse: (v) => v,
        render: (c) => c.tipo === 'taller' ? '<span class="badge badge-info">Taller</span>' : '<span class="badge badge-muted">Interno</span>',
      },
      {
        key: 'contacto_id', label: 'Taller', type: 'select', nowrap: true,
        options: tallerOptsCap,
        getValue: (c) => (c.contacto_id ? String(c.contacto_id) : ''),
        parse: (v) => (v ? Number(v) : null),
        render: (c) => esc(c.contacto_nombre || '-'),
      },
      { key: 'capacidad_unidades_dia', label: 'Capacidad / día', type: 'number', min: 0, step: 0.01, align: 'right', nowrap: true, parse: (v) => Math.max(0, Number(v) || 0), render: (c) => Number(c.capacidad_unidades_dia) > 0 ? `${fmtNum(c.capacidad_unidades_dia)} u.` : '<span class="muted">Sin límite</span>' },
      { key: 'activo', label: 'Activo', type: 'checkbox', align: 'center', getValue: (c) => (Number(c.activo) !== 0 ? 1 : 0), parse: (v) => (v ? 1 : 0) },
    ],
    onDeleteRow: async (c, idx) => {
      if (c.id) await api(`/api/centros-trabajo/${c.id}`, { method: 'DELETE' });
      centrosRows.splice(idx, 1);
      toast('Centro de trabajo quitado');
      await renderCronogramaView();
    },
    onCellChange: async ({ row }) => {
      if (!row.id) return;
      await api(`/api/centros-trabajo/${row.id}`, {
        method: 'PUT',
        body: {
          nombre: String(row.nombre || '').trim(),
          tipo: row.tipo === 'taller' ? 'taller' : 'interno',
          contacto_id: row.tipo === 'taller' && row.contacto_id ? Number(row.contacto_id) : null,
          capacidad_unidades_dia: Math.max(0, Number(row.capacidad_unidades_dia) || 0),
          activo: Number(row.activo) ? 1 : 0,
        },
      });
      toast('Centro de trabajo guardado');
    },
  });

  renderDataTable(root.querySelector('#mrp-capacidad-table'), {
    rows: (capacidad?.dias || []).filter(d => Number(d.carga_unidades) > 0),
    emptyText: 'Sin carga programada en los próximos 30 días.',
    columns: [
      { label: 'Fecha', key: 'fecha', nowrap: true },
      { label: 'Centro', render: d => esc(d.centro_nombre) },
      { label: 'Capacidad / día', align: 'right', render: d => d.sin_limite ? '<span class="muted">Sin límite</span>' : `${fmtNum(d.capacidad_diaria)} u.` },
      { label: 'Carga', align: 'right', render: d => `<strong>${fmtNum(d.carga_unidades)} u.</strong>` },
      { label: 'Uso', align: 'right', render: d => d.sin_limite ? '-' : `${fmtNum(d.porcentaje)}%` },
      { label: 'Estado', render: d => d.excedido ? '<span class="badge badge-cancelado">Excedido</span>' : (d.sin_limite ? '<span class="badge badge-muted">Sin límite</span>' : '<span class="badge badge-ok">En capacidad</span>') },
    ],
  });

  renderDataTable(root.querySelector('#mrp-rendimiento-table'), {
    rows: rendimiento?.items || [],
    emptyText: 'Todavía no hay horas trabajadas cargadas en etapas.',
    columns: [
      { label: 'Responsable', render: r => esc(r.empleado_nombre || r.taller_nombre || 'Sin asignar') },
      { label: 'Etapas', align: 'right', render: r => fmtNum(r.etapas) },
      { label: 'Horas trabajadas', align: 'right', render: r => fmtNum(r.horas_trabajadas) },
      { label: 'Horas estándar', align: 'right', render: r => fmtNum(r.horas_estandar) },
      { label: 'Cantidad producida', align: 'right', render: r => fmtNum(r.cantidad_producida) },
      { label: 'Rendimiento', align: 'right', render: r => r.rendimiento_pct === null || r.rendimiento_pct === undefined ? '<span class="muted">-</span>' : `<strong>${fmtNum(r.rendimiento_pct)}%</strong>` },
    ],
  });

  const pctCell = (v) => (v === null || v === undefined ? '<span class="muted">Sin datos</span>' : `${fmtNum(v)}%`);
  renderDataTable(root.querySelector('#mrp-scorecard-table'), {
    rows: scorecard?.talleres || [],
    emptyText: 'Todavía no hay etapas completadas de talleres en los últimos 180 días.',
    columns: [
      { label: 'Fábrica', render: r => esc(r.nombre) },
      { label: 'Etapas', align: 'right', render: r => fmtNum(r.completadas) },
      { label: 'A tiempo', align: 'right', render: r => pctCell(r.on_time_pct) },
      { label: 'Completa', align: 'right', render: r => pctCell(r.in_full_pct) },
      { label: 'Primera pasada', align: 'right', render: r => pctCell(r.fpy_pct) },
      { label: 'Promedio (días)', align: 'right', render: r => r.promedio_dias === null || r.promedio_dias === undefined ? '<span class="muted">Sin datos</span>' : fmtNum(r.promedio_dias) },
      { label: 'Desvíos frecuentes', render: r => (r.pareto_desvios || []).length ? (r.pareto_desvios.map((d) => `${esc(d.motivo)} (${fmtNum(d.cantidad)})`).join(' · ')) : '<span class="muted">Sin desvíos</span>' },
    ],
  });
  renderDataTable(root.querySelector('#mrp-flujo-bloqueadas'), {
    rows: flujoAnalitico?.bloqueadas || [],
    emptyText: 'Sin etapas bloqueadas ni vencidas.',
    selectable: false,
    columns: [
      { label: 'Orden', render: r => esc(r.orden_codigo || '—') },
      { label: 'Etapa', render: r => esc(r.etapa || '—') },
      { label: 'Fábrica', render: r => esc(r.taller_nombre || '—') },
      { label: 'Motivo', render: r => esc(r.motivo || '—') },
      { label: 'Antigüedad (días)', align: 'right', render: r => r.antiguedad_dias === null || r.antiguedad_dias === undefined ? '<span class="muted">-</span>' : fmtNum(r.antiguedad_dias) },
    ],
  });
  renderDataTable(root.querySelector('#mrp-flujo-wip'), {
    rows: flujoAnalitico?.wip || [],
    emptyText: 'Sin trabajo en curso.',
    selectable: false,
    columns: [
      { label: 'Etapa', render: r => esc(r.etapa || '—') },
      { label: 'Etapas activas', align: 'right', render: r => fmtNum(r.cantidad) },
      { label: 'Objetivo total', align: 'right', render: r => fmtNum(r.objetivo_total || 0) },
      { label: 'Antigüedad promedio (días)', align: 'right', render: r => r.antiguedad_promedio_dias === null || r.antiguedad_promedio_dias === undefined ? '<span class="muted">-</span>' : fmtNum(r.antiguedad_promedio_dias) },
      { label: 'Máxima (días)', align: 'right', render: r => r.antiguedad_max_dias === null || r.antiguedad_max_dias === undefined ? '<span class="muted">-</span>' : fmtNum(r.antiguedad_max_dias) },
    ],
  });
  renderDataTable(root.querySelector('#mrp-flujo-lead'), {
    rows: flujoAnalitico?.lead_por_proveedor || [],
    emptyText: 'Sin proveedores con 3 o más etapas cerradas en 180 días.',
    selectable: false,
    columns: [
      { label: 'Proveedor', render: r => esc(r.nombre || '—') },
      { label: 'Mediana (días)', align: 'right', render: r => r.mediana_dias === null || r.mediana_dias === undefined ? '<span class="muted">-</span>' : fmtNum(r.mediana_dias) },
      { label: 'P80 (días)', align: 'right', render: r => r.p80_dias === null || r.p80_dias === undefined ? '<span class="muted">-</span>' : fmtNum(r.p80_dias) },
      { label: 'Promedio (días)', align: 'right', render: r => r.promedio_dias === null || r.promedio_dias === undefined ? '<span class="muted">-</span>' : fmtNum(r.promedio_dias) },
      { label: 'Delta mediana vs. global', align: 'right', render: r => r.delta_mediana_vs_global === null || r.delta_mediana_vs_global === undefined ? '<span class="muted">-</span>' : `${r.delta_mediana_vs_global > 0 ? '+' : ''}${fmtNum(r.delta_mediana_vs_global)} d` },
      { label: 'Muestras', align: 'right', render: r => fmtNum(r.muestras) },
    ],
  });
  renderDataTable(root.querySelector('#mrp-prod-mensual'), {
    rows: Array.isArray(prodMensual) ? prodMensual : [],
    emptyText: 'Sin producción cerrada en los últimos 6 meses.',
    selectable: false,
    columns: [
      { label: 'Mes', render: r => esc(r.mes || '—') },
      { label: 'Fábrica', render: r => esc(r.nombre || '—') },
      { label: 'Etapas', align: 'right', render: r => fmtNum(r.etapas) },
      { label: 'Aceptada', align: 'right', render: r => fmtNum(r.aceptada || 0) },
      { label: 'Rechazada', align: 'right', render: r => fmtNum(r.rechazada || 0) },
      { label: 'Merma', align: 'right', render: r => fmtNum(r.merma || 0) },
      { label: 'Mano de obra', align: 'right', render: r => fmtNum(r.mano_obra || 0) },
    ],
  });
  const paretoHost = root.querySelector('#mrp-scorecard-pareto');
  if (paretoHost) {
    const pareto = (scorecard?.pareto_garantias || []).filter((x) => x.motivo && x.motivo !== 'sin_motivo');
    paretoHost.textContent = pareto.length
      ? `Motivos de garantía más frecuentes: ${pareto.map((x) => `${x.motivo} (${fmtNum(x.cantidad)})`).join(' · ')}`
      : 'Sin casos de garantía con motivo cargado.';
  }

  renderDataTable(root.querySelector('#mrp-min-table'), {
    rows: data.alertas_stock_minimo || [],
    emptyText: 'Todos los componentes están por encima de su stock mínimo.',
    columns: [
      { label: 'Componente', render: a => `<strong>${esc(a.nombre)}</strong>` },
      { label: 'Proveedor', render: a => esc(a.proveedor_nombre || '-') },
      { label: 'Disponible', align: 'right', render: a => `<strong class="text-accent">${fmtNum(a.disponible)} ${esc(a.udm)}</strong>` },
      { label: 'Stock Mínimo', align: 'right', render: a => fmtNum(a.stock_minimo) },
      { label: 'A Comprar', align: 'right', render: a => `<strong>${fmtNum(a.a_comprar)} ${esc(a.udm)}</strong>` },
    ],
  });
}
