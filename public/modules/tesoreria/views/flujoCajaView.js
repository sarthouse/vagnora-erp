import { api, toast } from '../../../lib/api.js';
import { TIPOS_PLAN_CUENTA, TIPOS_FLUJO_CAJA, FRECUENCIAS_FLUJO } from '../../../lib/ssotConstants.js';
import { esc, fmtDate, fmtMoney, renderActionBtn } from '../../../lib/format.js';
import { copiarTablaComoImagen } from '../../../lib/copyTableImage.js';
import {
  mountPageView,
  renderMatrixTable,
  renderComboFlowChart,
  renderDataTable,
  showFormModal,
  showConfirmModal,
} from '../../../lib/engine/index.js';

export async function renderFlujoCajaView() {
  const root = document.getElementById('app-view');
  let granularidad = 'semana';
  let histPeriodos = 4;
  let proyPeriodos = 6;
  let filtroCuenta = '';

  const loadAndRender = async () => {
    const qs = new URLSearchParams({
      granularidad,
      hist: String(histPeriodos),
      proy: String(proyPeriodos),
    });
    if (filtroCuenta) qs.set('cuenta_id', filtroCuenta);

    const hoyInd = new Date();
    const desdeInd = new Date(hoyInd.getTime() - 89 * 86400000).toISOString().slice(0, 10);
    const hastaInd = hoyInd.toISOString().slice(0, 10);
    const [matriz, op, proyecciones, planCuentas, liberacionesMp, cronograma, indicadores] = await Promise.all([
      api(`/api/tesoreria/flujo-matriz?${qs.toString()}`),
      api('/api/tesoreria/flujo-operativo').catch(() => ({})),
      api('/api/tesoreria/proyecciones').catch(() => []),
      api('/api/tesoreria/plan-cuentas').catch(() => []),
      api('/api/mercadopago/flujo-liberaciones?dias=45').catch(() => ({ liberaciones: [] })),
      api('/api/tesoreria/flujo-proyectado?dias=90').catch(() => ({ eventos: [] })),
      api(`/api/tesoreria/indicadores?desde=${desdeInd}&hasta=${hastaInd}`).catch(() => null),
    ]);
    const fmtDiasInd = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : `${Math.round(Number(n))} días`);
    const fmtRotInd = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : `${Number(n).toFixed(2)}x`);
    const eventosCronograma = cronograma?.eventos || [];

    const cuentasResultado = planCuentas.filter(pc => pc.activo !== 0 && pc.imputable !== 0 && (pc.tipo === TIPOS_PLAN_CUENTA.EGRESO || pc.tipo === TIPOS_PLAN_CUENTA.INGRESO));
    const rowIngTotal = matriz.rows.find(r => r.id === 'ingresos_total');
    const rowEgrTotal = matriz.rows.find(r => r.id === 'egresos_total');
    const rowNeto = matriz.rows.find(r => r.id === 'flujo_neto');
    const rowSaldoFinal = matriz.rows.find(r => r.id === 'saldo_final');

    const chartSeries = (matriz.periods || []).map(p => ({
      key: p.key,
      label: p.label,
      sublabel: p.sublabel,
      kind: p.kind,
      isCurrent: p.isCurrent,
      entradas: Number(rowIngTotal?.values?.[p.key] || 0),
      salidas: Number(rowEgrTotal?.values?.[p.key] || 0),
      neto: Number(rowNeto?.values?.[p.key] || 0),
      saldo: Number(rowSaldoFinal?.values?.[p.key] || 0),
      minimo: 0,
    }));

    const openNuevaProyeccionModal = () => {
      const hoy = new Date().toISOString().slice(0, 10);
      showFormModal({
        title: 'Nuevo Gasto o Ingreso Recurrente / Estimado',
        submitText: '+ Agregar Proyección',
        initialState: {
          concepto: '',
          tipo: TIPOS_FLUJO_CAJA.EGRESO,
          plan_cuenta_id: '',
          frecuencia: FRECUENCIAS_FLUJO.MENSUAL,
          fecha_inicio: hoy,
          fecha_fin: '',
          monto: '',
        },
        fields: [
          { name: 'concepto', label: 'Concepto', type: 'text', required: true, placeholder: 'Ej: Alquiler Taller / Luz / Sueldos', full: true },
          {
            name: 'tipo',
            label: 'Tipo',
            type: 'select',
            searchable: false,
            options: [
              { value: 'egreso', label: 'Egreso (Gasto)' },
              { value: 'ingreso', label: 'Ingreso Estimado' },
            ],
          },
          {
            name: 'frecuencia',
            label: 'Frecuencia',
            type: 'select',
            searchable: false,
            options: [
              { value: 'mensual', label: 'Mensual' },
              { value: 'quincenal', label: 'Quincenal' },
              { value: 'semanal', label: 'Semanal' },
              { value: 'bimestral', label: 'Bimestral' },
              { value: 'trimestral', label: 'Trimestral' },
              { value: 'anual', label: 'Anual' },
              { value: 'unico', label: 'Único' },
            ],
          },
          {
            name: 'plan_cuenta_id',
            label: 'Cuenta Contable',
            type: 'select',
            options: [
              { value: '', label: '-- Sin cuenta asignada --' },
              ...cuentasResultado.map(pc => ({ value: String(pc.id), label: `${pc.codigo} — ${pc.nombre}` })),
            ],
          },
          { name: 'monto', label: 'Monto ($)', type: 'number', step: '0.01', min: '0.01', required: true, placeholder: '0.00' },
          { name: 'fecha_inicio', label: 'Fecha Inicio', type: 'date', required: true },
          { name: 'fecha_fin', label: 'Fecha Fin (Opcional)', type: 'date' },
        ],
        onSubmit: async (data) => {
          try {
            await api('/api/tesoreria/proyecciones', {
              method: 'POST',
              body: {
                concepto: data.concepto,
                tipo: data.tipo,
                plan_cuenta_id: data.plan_cuenta_id ? Number(data.plan_cuenta_id) : null,
                frecuencia: data.frecuencia,
                fecha_inicio: data.fecha_inicio,
                fecha_fin: data.fecha_fin || '',
                monto: Number(data.monto || 0),
              },
            });
            toast('Proyección recurrente agregada');
            await loadAndRender();
            return true;
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
      });
    };

    const matrizTabHtml = `
      <div class="card mb-md">
        <div id="fc-chart-container"></div>
      </div>
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Matriz de Flujo de Caja (${granularidad === 'semana' ? 'Semanal' : 'Mensual'})</h2>
            <span class="muted text-sm">Hacé clic en cualquier monto subrayado para ver el desglose de comprobantes y vencimientos de ese período.</span>
          </div>
          <div class="actions sx-f41bf6">
            <div class="pill-group">
              <button type="button" class="pill ${granularidad === 'semana' ? 'active' : ''}" data-fc-gran="semana">Por Semana</button>
              <button type="button" class="pill ${granularidad === 'mes' ? 'active' : ''}" data-fc-gran="mes">Por Mes</button>
            </div>
            <select id="fc-cuenta" class="w-auto">
              <option value="">Todas las cuentas</option>
              ${(matriz.cuentas || []).map(c => `<option value="${c.id}" ${String(c.id) === String(filtroCuenta) ? 'selected' : ''}>${esc(c.nombre)} (${fmtMoney(c.saldo_actual)})</option>`).join('')}
            </select>
            <select id="fc-hist-count" class="w-auto" title="Períodos históricos hacia atrás">
              ${[2, 4, 6, 8].map(n => `<option value="${n}" ${histPeriodos === n ? 'selected' : ''}>${n} ${granularidad === 'semana' ? 'sem.' : 'meses'} hist.</option>`).join('')}
            </select>
            <select id="fc-proy-count" class="w-auto" title="Períodos proyectados hacia adelante">
              ${[4, 6, 8, 12].map(n => `<option value="${n}" ${proyPeriodos === n ? 'selected' : ''}>+${n} ${granularidad === 'semana' ? 'sem.' : 'meses'} proy.</option>`).join('')}
            </select>
          </div>
        </div>
        <div id="fc-matrix-container"></div>
      </div>
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Liberaciones Mercado Pago próximas</h2>
            <span class="muted text-sm">Pagos aprobados con fecha de liberación cierta que todavía no tienen cobro registrado. Ya están sumadas en la matriz proyectada.</span>
          </div>
        </div>
        <div id="fc-mp-lib-table"></div>
      </div>
    `;

    const cronogramaTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Cronograma de caja</h2>
            <span class="muted text-sm">Movimientos proyectados por fecha con saldo acumulado. El saldo en rojo marca el momento en que la caja entra en negativo.</span>
          </div>
          <button type="button" class="btn btn-secondary" id="fc-crono-copiar">Copiar como imagen</button>
        </div>
        <div class="card-body">
          <div class="form-grid">
            <label><span>Estado</span>
              <select id="fc-crono-estado">
                <option value="todos">Todos los estados</option>
                <option value="Comprometido">Comprometidos</option>
                <option value="Estimado">Estimados</option>
                <option value="vencidos">Solo vencidos</option>
              </select>
            </label>
          </div>
        </div>
        <div id="fc-crono-table"></div>
      </div>
    `;

    const recurrentesTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Gastos e Ingresos Recurrentes / Estimados</h2>
            <span class="muted text-sm">Alquileres, sueldos, servicios fijos o ingresos estimados que alimentan las semanas proyectadas.</span>
          </div>
          <div class="flex-row-md">
            <button type="button" class="btn btn-sm" data-plantilla-proy="sueldos">Sueldos</button>
            <button type="button" class="btn btn-sm" data-plantilla-proy="iva">IVA</button>
            <button type="button" class="btn btn-sm" data-plantilla-proy="iibb">IIBB</button>
            <button type="button" class="btn btn-sm" data-plantilla-proy="servicios">Servicios</button>
            <button type="button" class="btn btn-sm" data-plantilla-proy="alquiler">Alquiler</button>
            <button type="button" id="btn-fc-new-proy" class="btn btn-sm">+ Nueva Proyección</button>
          </div>
        </div>
        <div id="fc-proy-table"></div>
      </div>
    `;

    mountPageView(root, {
      title: 'Flujo de Caja',
      subtitle: 'Evolución continua de saldos, cobros, pagos comprometidos, cheques en cartera y gastos recurrentes.',
      actions: [
        { label: '+ Nuevo Pago', href: '/tesoreria/pagos/nuevo' },
        { label: '+ Nuevo Cobro', href: '/tesoreria/cobros/nuevo', primary: true },
      ],
      kpis: [
        { label: 'Caja Disponible', value: fmtMoney(matriz.caja_actual ?? op.caja_disponible ?? 0), href: '/tesoreria/cuentas' },
        { label: 'Ingresos', value: fmtMoney(rowIngTotal?.total ?? 0), tone: 'ok' },
        { label: 'Egresos', value: fmtMoney(rowEgrTotal?.total ?? 0), tone: (rowEgrTotal?.total ?? 0) > 0 ? 'danger' : 'default' },
        {
          label: 'Saldo Proyectado',
          value: fmtMoney(matriz.saldo_final_proyectado ?? 0),
          tone: (matriz.saldo_final_proyectado ?? 0) >= 0 ? 'ok' : 'danger',
        },
        {
          label: 'Posición Neta',
          value: fmtMoney(op.posicion_neta_proyectada ?? 0),
          hint: `Por cobrar ${fmtMoney(op.cuentas_por_cobrar ?? 0)} · Por pagar ${fmtMoney(op.cuentas_por_pagar ?? 0)}`,
        },
        {
          label: 'Ciclo de caja (90 días)',
          value: fmtDiasInd(indicadores?.ciclo_conversion_caja_dias),
          tone: 'accent',
          hint: `Stock ${fmtDiasInd(indicadores?.inventario?.dias)} · Cobranza ${fmtDiasInd(indicadores?.cobranza?.dias)} · Pago ${fmtDiasInd(indicadores?.pago?.dias)}`,
        },
        {
          label: 'Cobranza (DSO)',
          value: fmtDiasInd(indicadores?.cobranza?.dias),
          hint: `Rotación ${fmtRotInd(indicadores?.cobranza?.rotaciones)} · Promedio ${fmtMoney(indicadores?.cobranza?.promedio ?? 0)}`,
        },
        {
          label: 'Pago (DPO)',
          value: fmtDiasInd(indicadores?.pago?.dias),
          hint: `Rotación ${fmtRotInd(indicadores?.pago?.rotaciones)} · Promedio ${fmtMoney(indicadores?.pago?.promedio ?? 0)}`,
        },
        {
          label: 'Stock (DIO)',
          value: fmtDiasInd(indicadores?.inventario?.dias),
          hint: `Rotación ${fmtRotInd(indicadores?.inventario?.rotaciones)} · Promedio ${fmtMoney(indicadores?.inventario?.promedio ?? 0)}`,
        },
      ],
      tabs: [
        {
          id: 'matriz',
          label: 'Matriz de Flujo',
          badge: matriz.periods.length,
          html: matrizTabHtml,
          onMount: (panelEl) => {
            renderComboFlowChart(panelEl.querySelector('#fc-chart-container'), {
              series: chartSeries,
              formatValue: (v) => fmtMoney(v),
              title: 'Evolución de Saldo de Caja e Ingresos / Egresos por Período',
              subtitle: 'Línea continua: Saldo Real · Línea punteada: Saldo Proyectado · Barras: Ingresos (+) y Egresos (-)',
              showMinLine: false,
            });
            renderMatrixTable(panelEl.querySelector('#fc-matrix-container'), {
              periods: matriz.periods,
              rows: matriz.rows,
              totalColLabel: 'Total / Cierre',
            });
            const libsMp = (liberacionesMp?.liberaciones || []).flatMap(g => (g.pagos || []).map(p => ({ ...p, fecha: g.fecha })));
            renderDataTable(panelEl.querySelector('#fc-mp-lib-table'), {
              rows: libsMp,
              emptyText: 'Sin liberaciones de Mercado Pago próximas.',
              exportFilename: 'liberaciones-mercadopago.csv',
              columns: [
                { label: 'Fecha', render: p => esc(p.fecha || '-') },
                { label: 'Pago', render: p => `<code>#${esc(p.payment_id || '-')}</code>` },
                { label: 'Venta', render: p => p.venta_id ? `<a href="/ventas/${p.venta_id}" data-link class="link-primary">${esc(p.venta_numero || `#${p.venta_id}`)}</a>` : '<span class="muted">Sin vincular</span>' },
                { label: 'Neto a liberar', align: 'right', render: p => `<strong>${fmtMoney(p.neto || 0)}</strong>` },
                { label: 'Cobro', render: p => p.cobro_id ? `<span class="badge badge-ok">Registrado</span>` : '<span class="badge badge-parcial">Pendiente</span>' },
              ],
            });
            panelEl.querySelectorAll('[data-fc-gran]').forEach(btn => btn.addEventListener('click', () => {
              granularidad = btn.dataset.fcGran;
              loadAndRender();
            }));
            panelEl.querySelector('#fc-cuenta')?.addEventListener('change', (e) => {
              filtroCuenta = e.target.value;
              loadAndRender();
            });
            panelEl.querySelector('#fc-hist-count')?.addEventListener('change', (e) => {
              histPeriodos = Number(e.target.value) || 4;
              loadAndRender();
            });
            panelEl.querySelector('#fc-proy-count')?.addEventListener('change', (e) => {
              proyPeriodos = Number(e.target.value) || 6;
              loadAndRender();
            });
          },
        },
        {
          id: 'cronograma',
          label: 'Cronograma de caja',
          badge: eventosCronograma.length,
          html: cronogramaTabHtml,
          onMount: (panelEl) => {
            const origenLabel = (o) => ({
              venta: 'Venta por cobrar', compra: 'Compra por pagar', mercadopago: 'Liberación Mercado Pago',
              cheque_tercero: 'Cheque de tercero', cheque_propio: 'Cheque propio',
              prestamo_cuota: 'Cuota de préstamo', recurrente: 'Recurrente / estimado',
            }[o] || o || '—');
            const dibujarCronograma = () => {
              const filtro = panelEl.querySelector('#fc-crono-estado')?.value || 'todos';
              const filas = eventosCronograma.filter((ev) => {
                if (filtro === 'vencidos') return ev.vencido;
                if (filtro === 'todos') return true;
                return String(ev.estado_flujo || '') === filtro;
              });
              renderDataTable(panelEl.querySelector('#fc-crono-table'), {
                rows: filas,
                emptyText: 'Sin movimientos proyectados para este filtro.',
                exportFilename: 'cronograma-caja.csv',
                columns: [
                  { label: 'Fecha', render: (r) => `${esc(fmtDate(r.fecha))}${r.vencido ? ' <span class="badge badge-danger">Vencido</span>' : ''}` },
                  { label: 'Contacto', render: (r) => esc(r.contraparte || '—') },
                  { label: 'Concepto', render: (r) => esc(r.concepto || '—') },
                  { label: 'Detalle', render: (r) => `<span class="badge badge-muted">${esc(origenLabel(r.origen))}</span> <span class="muted text-sm">${esc(r.estado_flujo || '')}</span>` },
                  { label: 'Ingreso', align: 'right', render: (r) => Number(r.monto || 0) > 0 ? fmtMoney(r.monto) : '<span class="muted">—</span>' },
                  { label: 'Egreso', align: 'right', render: (r) => Number(r.monto || 0) < 0 ? fmtMoney(Math.abs(r.monto)) : '<span class="muted">—</span>' },
                  { label: 'Saldo', align: 'right', render: (r) => Number(r.saldo_acumulado || 0) < 0 ? `<strong class="text-danger">${fmtMoney(r.saldo_acumulado || 0)}</strong>` : `<strong>${fmtMoney(r.saldo_acumulado || 0)}</strong>` },
                ],
              });
              return filas;
            };
            let filasActuales = dibujarCronograma();
            panelEl.querySelector('#fc-crono-estado')?.addEventListener('change', () => { filasActuales = dibujarCronograma(); });
            panelEl.querySelector('#fc-crono-copiar')?.addEventListener('click', async () => {
              if (!filasActuales.length) { toast('No hay filas del cronograma para copiar.'); return; }
              try {
                const res = await copiarTablaComoImagen({
                  titulo: 'Cronograma de caja',
                  subtitulo: `${cronograma?.desde || ''} a ${cronograma?.hasta || ''} · saldo inicial ${fmtMoney(cronograma?.caja_actual || 0)}`,
                  columnas: [
                    { key: 'fechaTxt', label: 'Fecha', ancho: 110 },
                    { key: 'contraparte', label: 'Contacto', ancho: 200 },
                    { key: 'concepto', label: 'Concepto', ancho: 320 },
                    { key: 'ingreso', label: 'Ingreso', ancho: 130, align: 'right', money: true },
                    { key: 'egreso', label: 'Egreso', ancho: 130, align: 'right', money: true },
                    { key: 'saldo_acumulado', label: 'Saldo', ancho: 150, align: 'right', money: true },
                  ],
                  filas: filasActuales.slice(0, 200).map((r) => ({
                    fechaTxt: fmtDate(r.fecha),
                    contraparte: r.contraparte || '—',
                    concepto: r.concepto || '—',
                    ingreso: Number(r.monto || 0) > 0 ? Number(r.monto) : 0,
                    egreso: Number(r.monto || 0) < 0 ? Math.abs(Number(r.monto)) : 0,
                    saldo_acumulado: Number(r.saldo_acumulado || 0),
                  })),
                  nombreArchivo: 'cronograma-caja.png',
                });
                toast(res === 'copiada' ? 'Imagen copiada al portapapeles' : 'Imagen descargada');
              } catch (err) { toast(err.message || 'No se pudo copiar la imagen', true); }
            });
          },
        },
        {
          id: 'recurrentes',
          label: 'Proyecciones Recurrentes',
          badge: proyecciones.length,
          html: recurrentesTabHtml,
          onMount: (panelEl) => {
            panelEl.querySelector('#btn-fc-new-proy')?.addEventListener('click', openNuevaProyeccionModal);
            panelEl.querySelectorAll('[data-plantilla-proy]').forEach(btn => btn.addEventListener('click', () => {
              const plantillaId = btn.dataset.plantillaProy;
              showFormModal({
                title: `Proyección recurrente · ${btn.textContent.trim()}`,
                submitText: 'Agregar proyección',
                initialState: {
                  monto: '',
                  fecha_inicio: new Date().toISOString().slice(0, 10),
                  fecha_fin: '',
                },
                fields: [
                  { name: 'monto', label: 'Monto ($)', type: 'number', step: '0.01', min: '0.01', required: true, placeholder: '0.00' },
                  { name: 'fecha_inicio', label: 'Fecha Inicio', type: 'date', required: true },
                  { name: 'fecha_fin', label: 'Fecha Fin (Opcional)', type: 'date' },
                ],
                onSubmit: async (data) => {
                  try {
                    await api('/api/tesoreria/proyecciones/plantilla', {
                      method: 'POST',
                      body: JSON.stringify({
                        plantilla_id: plantillaId,
                        monto: Number(data.monto || 0),
                        fecha_inicio: data.fecha_inicio,
                        fecha_fin: data.fecha_fin || '',
                      }),
                    });
                    toast('Proyección recurrente agregada');
                    await loadAndRender();
                    return true;
                  } catch (err) {
                    toast(err.message, true);
                    throw err;
                  }
                },
              });
            }));
            renderDataTable(panelEl.querySelector('#fc-proy-table'), {
              rows: proyecciones,
              emptyText: 'No hay gastos o ingresos recurrentes configurados.',
              exportFilename: 'proyecciones_recurrentes.csv',
              columns: [
                { label: 'Concepto', render: p => `${esc(p.concepto)}` },
                {
                  label: 'Tipo',
                  render: p => `<span class="badge ${p.tipo === TIPOS_FLUJO_CAJA.INGRESO ? 'badge-ok' : 'badge-warn'}">${p.tipo === TIPOS_FLUJO_CAJA.INGRESO ? 'Ingreso' : 'Egreso'}</span>`,
                },
                { label: 'Cuenta Contable', render: p => esc(p.plan_cuenta_nombre || p.categoria || '-') },
                { label: 'Frecuencia', render: p => esc(p.frecuencia) },
                { label: 'Vigencia', render: p => `${esc(p.fecha_inicio)}${p.fecha_fin ? ` → ${esc(p.fecha_fin)}` : ''}` },
                { label: 'Monto', align: 'right', render: p => `<strong>${fmtMoney(p.monto)}</strong>` },
                {
                  label: 'Estado',
                  render: p => `<span class="badge ${p.activo !== 0 ? 'badge-ok' : 'badge-muted'}">${p.activo !== 0 ? 'Activo' : 'Pausado'}</span>`,
                },
                {
                  label: 'Acciones',
                  render: p => `
                    <div class="actions">
                      ${renderActionBtn({
                        icon: p.activo !== 0 ? 'close' : 'confirm',
                        title: p.activo !== 0 ? 'Pausar proyección' : 'Activar proyección',
                        attrs: { 'data-toggle-proy': p.id, 'data-activo': p.activo !== 0 ? 1 : 0 },
                      })}
                      ${renderActionBtn({ icon: 'delete', title: 'Eliminar proyección', variant: 'danger', attrs: { 'data-del-proy': p.id } })}
                    </div>
                  `,
                },
              ],
            });

            panelEl.querySelectorAll('[data-toggle-proy]').forEach(btn => btn.addEventListener('click', async () => {
              try {
                const activo = btn.dataset.activo === '1' ? 0 : 1;
                await api(`/api/tesoreria/proyecciones/${btn.dataset.toggleProy}`, {
                  method: 'PUT',
                  body: { activo },
                });
                toast(activo ? 'Proyección activada' : 'Proyección pausada');
                await loadAndRender();
              } catch (err) { toast(err.message, true); }
            }));

            panelEl.querySelectorAll('[data-del-proy]').forEach(btn => btn.addEventListener('click', async () => {
              if (!(await showConfirmModal('¿Eliminar esta proyección recurrente?'))) return;
              try {
                await api(`/api/tesoreria/proyecciones/${btn.dataset.delProy}`, { method: 'DELETE' });
                toast('Proyección eliminada');
                await loadAndRender();
              } catch (err) { toast(err.message, true); }
            }));
          },
        },
      ],
    });
  };

  await loadAndRender();
}
