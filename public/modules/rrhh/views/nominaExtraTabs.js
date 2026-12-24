import { ESTADOS_ANTICIPO } from '../../../lib/ssotConstants.js';
import { api, toast } from '../../../lib/api.js';
import {
  TIPOS_AUSENCIA,
  TIPOS_FERIADO,
  TIPOS_ENTRADA_TRABAJO,
  ESTADOS_ENTRADA_TRABAJO,
} from '../../../lib/ssotConstants.js';
import { esc, fmtDate, fmtMoney, estadoBadge } from '../../../lib/format.js';
import { renderDataTable, showConfirmModal, showFormModal } from '../../../lib/engine/index.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { descargarDesdeApi } from '../../../lib/download.js';

const TIPO_ENTRADA_LABELS = {
  [TIPOS_ENTRADA_TRABAJO.HORAS_NORMALES]: 'Horas Normales',
  [TIPOS_ENTRADA_TRABAJO.HORAS_EXTRA_50]: 'Horas Extras 50%',
  [TIPOS_ENTRADA_TRABAJO.HORAS_EXTRA_100]: 'Horas Extras 100%',
  [TIPOS_ENTRADA_TRABAJO.FERIADO_TRABAJADO]: 'Feriado Trabajado',
  [TIPOS_ENTRADA_TRABAJO.AUSENCIA_INJUSTIFICADA]: 'Ausencia Injustificada',
  [TIPOS_ENTRADA_TRABAJO.PREMIO_ASISTENCIA]: 'Premio / Adicional',
};

export async function mountAusenciasExtraSection(hostEl, { empleados = [] } = {}) {
  if (!hostEl) return;
  let subTab = 'saldos';
  let calMes = new Date().toISOString().slice(0, 7);
  const activos = (empleados || []).filter((e) => Number(e.activo) !== 0);

  const render = async () => {
    hostEl.innerHTML = `
      <div class="card mt-md">
        <div class="card-header">
          <div>
            <h2>Saldos LCT, Calendario de Equipo y Feriados</h2>
            <span class="muted text-sm">Controlá días disponibles por antigüedad, superposiciones mensuales y feriados nacionales.</span>
          </div>
          <div class="flex gap-sm flex-wrap">
            <button type="button" class="btn btn-sm ${subTab === 'saldos' ? 'btn-primary' : ''}" data-aus-tab="saldos">Saldos LCT</button>
            <button type="button" class="btn btn-sm ${subTab === 'calendario' ? 'btn-primary' : ''}" data-aus-tab="calendario">Calendario Mensual</button>
            <button type="button" class="btn btn-sm ${subTab === 'feriados' ? 'btn-primary' : ''}" data-aus-tab="feriados">Feriados</button>
          </div>
        </div>
        <div class="card-body" id="aus-extra-body"></div>
      </div>
    `;

    hostEl.querySelectorAll('[data-aus-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        subTab = btn.dataset.ausTab;
        render();
      });
    });

    const body = hostEl.querySelector('#aus-extra-body');

    if (subTab === 'saldos') {
      const anioActual = new Date().getFullYear();
      const saldos = await api(`/api/nomina/asignaciones-licencia?anio=${anioActual}`).catch(() => []);
      body.innerHTML = `
        <div class="flex gap-sm flex-wrap mb-sm justify-end">
          <button type="button" class="btn btn-sm" id="btn-gen-vac-lct">Generar Vacaciones LCT ${anioActual}</button>
          <button type="button" class="btn btn-sm btn-primary" id="btn-new-asig">+ Asignar Saldo</button>
        </div>
        <div id="aus-saldos-table"></div>
      `;

      body.querySelector('#btn-gen-vac-lct')?.addEventListener('click', async () => {
        try {
          const out = await api('/api/nomina/asignaciones-licencia/generar-vacaciones', {
            method: 'POST',
            body: JSON.stringify({ anio: anioActual }),
          });
          toast(`Asignaciones ${out.anio}: ${out.generadas} generadas`);
          await render();
        } catch (err) {
          toast(err.message, true);
        }
      });

      body.querySelector('#btn-new-asig')?.addEventListener('click', async () => {
        if (!activos.length) {
          toast('No hay empleados activos', true);
          return;
        }
        const vals = await showFormModal({
          title: 'Asignar Saldo de Licencia',
          submitLabel: 'Guardar Asignación',
          fields: [
            {
              name: 'empleado_id',
              label: 'Empleado *',
              type: 'select',
              value: String(activos[0].id),
              options: activos.map((e) => ({ value: String(e.id), label: `${e.apellido || ''} ${e.nombre || ''}`.trim() })),
            },
            { name: 'anio', label: 'Año *', type: 'number', value: anioActual, min: 2000 },
            {
              name: 'tipo',
              label: 'Tipo *',
              type: 'select',
              value: TIPOS_AUSENCIA.VACACIONES,
              options: Object.values(TIPOS_AUSENCIA).map((t) => ({ value: t, label: t })),
            },
            { name: 'dias_asignados', label: 'Días Asignados', type: 'number', value: 14, min: 0 },
            { name: 'dias_arrastre', label: 'Días Arrastre Año Ant.', type: 'number', value: 0, min: 0 },
            { name: 'observaciones', label: 'Observaciones', type: 'text' },
          ],
        });
        if (!vals) return;
        try {
          await api('/api/nomina/asignaciones-licencia', {
            method: 'POST',
            body: JSON.stringify({ ...vals, empleado_id: Number(vals.empleado_id) }),
          });
          toast('Asignación guardada');
          await render();
        } catch (err) {
          toast(err.message, true);
        }
      });

      renderDataTable(body.querySelector('#aus-saldos-table'), {
        rows: saldos || [],
        emptyText: `No hay asignaciones cargadas para ${anioActual}. Podés generar automáticamente las vacaciones LCT.`,
        columns: [
          { key: 'empleado_nombre_completo', label: 'Empleado', render: (r) => `${esc(r.empleado_nombre_completo)}` },
          { key: 'anio', label: 'Año' },
          { key: 'tipo', label: 'Tipo' },
          { key: 'dias_asignados', label: 'Asignados', align: 'right' },
          { key: 'dias_arrastre', label: 'Arrastre', align: 'right' },
          { key: 'dias_tomados', label: 'Tomados', align: 'right' },
          {
            key: 'saldo_disponible',
            label: 'Saldo Disponible',
            align: 'right',
            render: (r) => `<span class="badge ${Number(r.saldo_disponible) > 0 ? 'badge-ok' : 'badge-muted'}">${r.saldo_disponible} días</span>`,
          },
        ],
      });
      return;
    }

    if (subTab === 'calendario') {
      const cal = await api(`/api/nomina/calendario-ausencias?mes=${encodeURIComponent(calMes)}`).catch(() => ({ mes: calMes, feriados: [], licencias: [] }));
      body.innerHTML = `
        <div class="flex gap-sm items-center justify-between flex-wrap mb-sm">
          <div class="flex gap-sm items-center">
            <label for="cal-mes-input" class="text-sm"><strong>Mes:</strong></label>
            <input type="month" id="cal-mes-input" class="input input-sm" value="${esc(calMes)}" />
          </div>
          <span class="muted text-sm">Feriados del mes: <strong>${(cal.feriados || []).length}</strong> · Ausencias activas: <strong>${(cal.licencias || []).length}</strong></span>
        </div>
        <div id="aus-cal-feriados" class="mb-md"></div>
        <div id="aus-cal-licencias"></div>
      `;

      body.querySelector('#cal-mes-input')?.addEventListener('change', (ev) => {
        calMes = ev.target.value || calMes;
        render();
      });

      renderDataTable(body.querySelector('#aus-cal-feriados'), {
        rows: cal.feriados || [],
        emptyText: 'Sin feriados registrados en este mes.',
        columns: [
          { key: 'fecha', label: 'Fecha Feriado', render: (r) => fmtDate(r.fecha) },
          { key: 'nombre', label: 'Descripción', render: (r) => `${esc(r.nombre)}` },
          { key: 'tipo', label: 'Tipo', render: (r) => `<span class="badge badge-muted">${esc(r.tipo)}</span>` },
        ],
      });

      renderDataTable(body.querySelector('#aus-cal-licencias'), {
        rows: cal.licencias || [],
        emptyText: 'No hay ausencias ni vacaciones superpuestas en este mes.',
        columns: [
          { key: 'empleado_nombre_completo', label: 'Empleado', render: (r) => `${esc(r.empleado_nombre_completo)}` },
          { key: 'sector', label: 'Sector' },
          { key: 'tipo', label: 'Tipo' },
          { key: 'fecha_desde', label: 'Desde', render: (r) => fmtDate(r.fecha_desde) },
          { key: 'fecha_hasta', label: 'Hasta', render: (r) => fmtDate(r.fecha_hasta || r.fecha_desde) },
          { key: 'dias', label: 'Días', align: 'right' },
          { key: 'estado', label: 'Estado', render: (r) => `<span class="badge badge-ok">${esc(r.estado)}</span>` },
        ],
      });
      return;
    }

    const feriados = await api('/api/nomina/feriados').catch(() => []);
    body.innerHTML = `
      <div class="flex justify-end mb-sm">
        <button type="button" class="btn btn-sm btn-primary" id="btn-new-feriado">+ Nuevo Feriado</button>
      </div>
      <div id="aus-feriados-table"></div>
    `;
    body.querySelector('#btn-new-feriado')?.addEventListener('click', async () => {
      const vals = await showFormModal({
        title: 'Nuevo Feriado Nacional / No Laborable',
        submitLabel: 'Guardar Feriado',
        fields: [
          { name: 'fecha', label: 'Fecha *', type: 'date', required: true, value: new Date().toISOString().slice(0, 10) },
          { name: 'nombre', label: 'Nombre *', required: true, placeholder: 'Ej. Día de la Independencia' },
          {
            name: 'tipo',
            label: 'Tipo',
            type: 'select',
            value: TIPOS_FERIADO.NACIONAL,
            options: Object.values(TIPOS_FERIADO).map((t) => ({ value: t, label: t })),
          },
        ],
      });
      if (!vals) return;
      try {
        await api('/api/nomina/feriados', { method: 'POST', body: JSON.stringify(vals) });
        toast('Feriado agregado');
        await render();
      } catch (err) {
        toast(err.message, true);
      }
    });

    renderDataTable(body.querySelector('#aus-feriados-table'), {
      rows: feriados || [],
      emptyText: 'No hay feriados cargados.',
      columns: [
        { key: 'fecha', label: 'Fecha', render: (r) => fmtDate(r.fecha) },
        { key: 'nombre', label: 'Nombre', render: (r) => `${esc(r.nombre)}` },
        { key: 'tipo', label: 'Tipo' },
      ],
      actions: [
        {
          label: 'Eliminar',
          className: 'btn btn-sm btn-danger',
          onClick: async (r) => {
            if (!(await showConfirmModal(`¿Eliminar el feriado "${r.nombre}"?`))) return;
            try {
              await api(`/api/nomina/feriados/${r.id}`, { method: 'DELETE' });
              toast('Feriado eliminado');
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

export async function mountEntradasTrabajoSection(hostEl, { empleados = [] } = {}) {
  if (!hostEl) return;
  const activos = (empleados || []).filter((e) => Number(e.activo) !== 0);

  const render = async () => {
    const entradas = await api('/api/nomina/entradas-trabajo').catch(() => []);
    hostEl.innerHTML = `
      <div class="card mt-md">
        <div class="card-header">
          <div>
            <h2>Entradas de Trabajo / Novedades del Período</h2>
            <span class="muted text-sm">Horas extras 50%/100%, feriados trabajados, premios y ausencias. Se liquidan automáticamente al generar el período.</span>
          </div>
          <button type="button" class="btn btn-sm btn-primary" id="btn-new-entrada">+ Cargar Novedad</button>
        </div>
        <div id="nomina-entradas-table"></div>
      </div>
    `;

    hostEl.querySelector('#btn-new-entrada')?.addEventListener('click', async () => {
      if (!activos.length) {
        toast('No hay empleados activos', true);
        return;
      }
      const hoy = new Date().toISOString().slice(0, 10);
      const vals = await showFormModal({
        title: 'Nueva Entrada de Trabajo / Novedad',
        submitLabel: 'Guardar Novedad',
        fields: [
          {
            name: 'empleado_id',
            label: 'Empleado *',
            type: 'select',
            value: String(activos[0].id),
            options: activos.map((e) => ({ value: String(e.id), label: `${e.apellido || ''} ${e.nombre || ''}`.trim() })),
          },
          { name: 'fecha', label: 'Fecha *', type: 'date', required: true, value: hoy },
          { name: 'periodo', label: 'Período *', type: 'month', required: true, value: hoy.slice(0, 7) },
          {
            name: 'tipo',
            label: 'Tipo *',
            type: 'select',
            value: TIPOS_ENTRADA_TRABAJO.HORAS_EXTRA_50,
            options: Object.values(TIPOS_ENTRADA_TRABAJO).map((t) => ({ value: t, label: TIPO_ENTRADA_LABELS[t] || t })),
          },
          { name: 'cantidad', label: 'Cantidad (Hs / Días)', type: 'number', value: 1, min: 0, step: 0.5 },
          { name: 'importe_override', label: 'Importe Manual ($ opcional)', type: 'number', value: 0, min: 0, step: 0.01 },
          { name: 'observaciones', label: 'Observaciones', type: 'text' },
        ],
      });
      if (!vals) return;
      try {
        await api('/api/nomina/entradas-trabajo', {
          method: 'POST',
          body: JSON.stringify({
            ...vals,
            empleado_id: Number(vals.empleado_id),
            estado: ESTADOS_ENTRADA_TRABAJO.CONFIRMADA,
          }),
        });
        toast('Novedad registrada');
        await render();
      } catch (err) {
        toast(err.message, true);
      }
    });

    renderDataTable(hostEl.querySelector('#nomina-entradas-table'), {
      rows: entradas || [],
      emptyText: 'No hay entradas de trabajo registradas.',
      columns: [
        { key: 'periodo', label: 'Período', render: (r) => `<code>${esc(r.periodo)}</code>` },
        { key: 'fecha', label: 'Fecha', render: (r) => fmtDate(r.fecha) },
        { key: 'empleado_nombre_completo', label: 'Empleado', render: (r) => `${esc(r.empleado_nombre_completo)}` },
        { key: 'tipo', label: 'Tipo', render: (r) => esc(TIPO_ENTRADA_LABELS[r.tipo] || r.tipo) },
        { key: 'cantidad', label: 'Cant.', align: 'right' },
        { key: 'importe_override', label: 'Importe Fijo', align: 'right', render: (r) => Number(r.importe_override) > 0 ? fmtMoney(r.importe_override) : '<span class="muted">Auto</span>' },
        { key: 'estado', label: 'Estado', render: (r) => `<span class="badge badge-ok">${esc(r.estado)}</span>` },
      ],
      actions: [
        {
          label: 'Eliminar',
          className: 'btn btn-sm btn-danger',
          show: (r) => r.estado !== ESTADOS_ENTRADA_TRABAJO.LIQUIDADA,
          onClick: async (r) => {
            if (!(await showConfirmModal('¿Eliminar esta entrada de trabajo?'))) return;
            try {
              await api(`/api/nomina/entradas-trabajo/${r.id}`, { method: 'DELETE' });
              toast('Entrada eliminada');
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

export async function mountAnticiposSection(hostEl, { empleados = [] } = {}) {
  if (!hostEl) return;
  const activos = (empleados || []).filter((e) => Number(e.activo) !== 0);
  const estadoBadge = (estado) => {
    const mapa = {
      Pendiente: '<span class="badge badge-warn">Pendiente</span>',
      Descontado: '<span class="badge badge-ok">Descontado</span>',
      Cancelado: '<span class="badge badge-muted">Cancelado</span>',
    };
    return mapa[estado] || esc(estado || '—');
  };

  const render = async () => {
    const anticipos = await api('/api/nomina/anticipos').catch(() => []);
    hostEl.innerHTML = `
      <div class="card mt-md">
        <div class="card-header">
          <div>
            <h2>Anticipos de Sueldo</h2>
            <span class="muted text-sm">Se descuentan automáticamente en la próxima liquidación del empleado.</span>
          </div>
          <button type="button" class="btn btn-sm btn-primary" id="btn-new-anticipo">+ Nuevo Anticipo</button>
        </div>
        <div id="nomina-anticipos-table"></div>
      </div>
    `;
    renderDataTable(hostEl.querySelector('#nomina-anticipos-table'), {
      rows: anticipos || [],
      emptyText: 'Sin anticipos registrados.',
      columns: [
        { label: 'Empleado', render: (r) => esc(r.empleado_nombre_completo || '—') },
        { label: 'Fecha', render: (r) => esc(fmtDate(r.fecha)) },
        { label: 'Monto', align: 'right', render: (r) => fmtMoney(r.monto) },
        { label: 'Motivo', render: (r) => esc(r.motivo || '—') },
        { label: 'Estado', render: (r) => estadoBadge(r.estado) },
        {
          label: 'Acciones', align: 'right',
          render: (r) => r.estado === ESTADOS_ANTICIPO.PENDIENTE
            ? `<button type="button" class="btn btn-sm" data-anticipo-cancelar="${r.id}">Cancelar</button>`
            : '—',
        },
      ],
    });
    hostEl.querySelector('#btn-new-anticipo')?.addEventListener('click', async () => {
      if (!activos.length) { toast('No hay empleados activos', true); return; }
      const hoy = new Date().toISOString().slice(0, 10);
      const vals = await showFormModal({
        title: 'Nuevo anticipo de sueldo',
        submitLabel: 'Registrar anticipo',
        fields: [
          { name: 'empleado_id', label: 'Empleado *', type: 'select', required: true, value: String(activos[0].id), options: activos.map((e) => ({ value: String(e.id), label: `${e.apellido || ''} ${e.nombre || ''}`.trim() })) },
          { name: 'fecha', label: 'Fecha *', type: 'date', required: true, value: hoy },
          { name: 'monto', label: 'Monto *', type: 'number', required: true, min: 0.01, step: 0.01 },
          { name: 'motivo', label: 'Motivo', type: 'text' },
        ],
      });
      if (!vals) return;
      try {
        await api('/api/nomina/anticipos', { method: 'POST', body: { empleado_id: Number(vals.empleado_id), fecha: vals.fecha, monto: Number(vals.monto), motivo: vals.motivo || '' } });
        toast('Anticipo registrado');
        await render();
      } catch (err) { toast(err.message, true); }
    });
    hostEl.querySelectorAll('[data-anticipo-cancelar]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!(await showConfirmModal('¿Cancelar este anticipo?'))) return;
      try {
        await api(`/api/nomina/anticipos/${btn.dataset.anticipoCancelar}`, { method: 'PUT', body: { estado: ESTADOS_ANTICIPO.CANCELADO } });
        toast('Anticipo cancelado');
        await render();
      } catch (err) { toast(err.message, true); }
    }));
  };
  await render();
}

export async function mountCostoLaboralSection(hostEl) {
  if (!hostEl) return;
  const periodoActual = new Date().toISOString().slice(0, 7);
  hostEl.innerHTML = `
    <div class="card mt-md">
      <div class="card-header">
        <div>
          <h2>Costo laboral y ausentismo</h2>
          <span class="muted text-sm">Bruto + contribuciones patronales + provisiones de SAC y vacaciones; y ausentismo del período.</span>
        </div>
      </div>
      <div class="card-body">
        <div class="flex-row-md mb-md">
          <label for="costo-lab-periodo" class="text-sm muted">Período</label>
          <input type="month" id="costo-lab-periodo" class="input w-auto" value="${periodoActual}">
          <button type="button" class="btn btn-secondary btn-sm" id="costo-lab-aplicar">Ver</button>
          <button type="button" class="btn btn-sm" id="costo-lab-pdf">Imprimir PDF</button>
          <button type="button" class="btn btn-sm" id="costo-lab-csv">Exportar CSV</button>
          <button type="button" class="btn btn-sm" id="ausentismo-pdf">Ausentismo PDF</button>
          <button type="button" class="btn btn-sm" id="ausentismo-csv">Ausentismo CSV</button>
        </div>
        <div id="costo-lab-kpis"></div>
        <div id="costo-lab-ausentismo" class="mb-0"></div>
      </div>
      <div id="costo-lab-table"></div>
    </div>
  `;
  const dibujar = async () => {
    const periodo = hostEl.querySelector('#costo-lab-periodo')?.value || periodoActual;
    const [costo, ausentismo] = await Promise.all([
      api(`/api/nomina/costo-laboral?periodo=${periodo}`).catch(() => null),
      api(`/api/nomina/ausentismo?periodo=${periodo}`).catch(() => null),
    ]);
    const kpisEl = hostEl.querySelector('#costo-lab-kpis');
    if (kpisEl && costo?.totales) {
      const t = costo.totales;
      kpisEl.innerHTML = `
        <div class="kv-grid mb-md">
          <div><span class="muted">Bruto total</span><strong>${fmtMoney(t.bruto || 0)}</strong></div>
          <div><span class="muted">Contribuciones (${esc(costo.contrib_pct ?? 24)}%)</span><strong>${fmtMoney(t.contribuciones_patronales || 0)}</strong></div>
          <div><span class="muted">Provisión SAC</span><strong>${fmtMoney(t.provision_sac || 0)}</strong></div>
          <div><span class="muted">Provisión vacaciones</span><strong>${fmtMoney(t.provision_vacaciones || 0)}</strong></div>
          <div><span class="muted">Costo laboral total</span><strong>${fmtMoney(t.costo_laboral_total || 0)}</strong></div>
          <div><span class="muted">Ausentismo</span><strong>${esc(ausentismo?.totales?.pct_ausentismo ?? 0)} %</strong> <span class="muted text-sm">(${esc(ausentismo?.dias_habiles ?? 0)} días hábiles)</span></div>
        </div>`;
    }
    const ausEl = hostEl.querySelector('#costo-lab-ausentismo');
    if (ausEl && ausentismo) {
      const t = ausentismo.totales || {};
      ausEl.innerHTML = `<p class="muted text-sm">Ausentismo ${esc(periodo)}: justificados ${esc(t.dias_justificados ?? 0)} días · sin goce ${esc(t.dias_sin_goce ?? 0)} · injustificados ${esc(t.dias_injustificados ?? 0)}.</p>`;
    }
    if (costo?.por_empleado) {
      renderDataTable(hostEl.querySelector('#costo-lab-table'), {
        rows: costo.por_empleado,
        emptyText: 'Sin empleados activos para el período.',
        columns: [
          { label: 'Empleado', render: (r) => esc(r.empleado_nombre || '—') },
          { label: 'Bruto', align: 'right', render: (r) => fmtMoney(r.bruto) },
          { label: 'Contribuciones', align: 'right', render: (r) => fmtMoney(r.contribuciones_patronales) },
          { label: 'Prov. SAC', align: 'right', render: (r) => fmtMoney(r.provision_sac) },
          { label: 'Prov. vacaciones', align: 'right', render: (r) => fmtMoney(r.provision_vacaciones) },
          { label: 'Costo total', align: 'right', render: (r) => `<strong>${fmtMoney(r.costo_laboral_total)}</strong>` },
        ],
      });
    }
  };
  hostEl.querySelector('#costo-lab-aplicar')?.addEventListener('click', dibujar);
  const periodoActualDe = () => hostEl.querySelector('#costo-lab-periodo')?.value || periodoActual;
  hostEl.querySelector('#costo-lab-pdf')?.addEventListener('click', () => openPdfFromGetEndpoint(`/api/print/costo-laboral/pdf?periodo=${encodeURIComponent(periodoActualDe())}`));
  hostEl.querySelector('#ausentismo-pdf')?.addEventListener('click', () => openPdfFromGetEndpoint(`/api/print/ausentismo/pdf?periodo=${encodeURIComponent(periodoActualDe())}`));
  hostEl.querySelector('#costo-lab-csv')?.addEventListener('click', async () => { try { await descargarDesdeApi(`/api/nomina/costo-laboral/csv?periodo=${encodeURIComponent(periodoActualDe())}`, 'costo-laboral.csv'); } catch (err) { toast(err.message, true); } });
  hostEl.querySelector('#ausentismo-csv')?.addEventListener('click', async () => { try { await descargarDesdeApi(`/api/nomina/ausentismo/csv?periodo=${encodeURIComponent(periodoActualDe())}`, 'ausentismo.csv'); } catch (err) { toast(err.message, true); } });
  await dibujar();
}

export async function mountAlertasAusentismoSection(hostEl) {
  if (!hostEl) return;
  hostEl.innerHTML = `
    <div class="card mt-md">
      <div class="card-header">
        <div>
          <h2>Alertas y vencimientos</h2>
          <span class="muted text-sm">Ausencias reiteradas, altas médicas y vencimientos de legajo próximos o vencidos.</span>
        </div>
        <button type="button" class="btn btn-sm" id="alertas-refresh">Actualizar</button>
      </div>
      <div id="alertas-ausentismo-table"><p class="muted">Cargando alertas…</p></div>
    </div>`;
  const dibujar = async () => {
    const data = await api('/api/nomina/alertas-ausentismo').catch(() => null);
    const host = hostEl.querySelector('#alertas-ausentismo-table');
    if (!host) return;
    if (!data) { host.innerHTML = '<p class="muted">No se pudieron cargar las alertas.</p>'; return; }
    renderDataTable(host, {
      rows: data.alertas || [],
      emptyText: 'Sin alertas de ausentismo ni vencimientos próximos.',
      columns: [
        { label: 'Empleado', render: (a) => esc(a.empleado_nombre || '—') },
        { label: 'Detalle', render: (a) => esc(a.detalle || '—') },
        { label: 'Fecha', render: (a) => (a.fecha ? fmtDate(a.fecha) : '-') },
        { label: 'Nivel', render: (a) => estadoBadge(a.nivel === 'danger' ? 'Vencido' : 'Próximo') },
      ],
    });
  };
  hostEl.querySelector('#alertas-refresh')?.addEventListener('click', dibujar);
  await dibujar();
}
