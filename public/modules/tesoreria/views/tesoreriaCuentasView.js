import { api, toast } from '../../../lib/api.js';
import { TIPOS_PLAN_CUENTA, TIPOS_CUENTA_TESORERIA } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, renderActionBtn } from '../../../lib/format.js';
import { showConfirmModal, showFormModal, renderDataTable, renderSpreadsheetTable, createModal } from '../../../lib/engine/index.js';

export async function renderTesoreriaCuentasView() {
  const root = document.getElementById('app-view');

  const loadAndRender = async () => {
    const [cuentas, planCuentas, asientos] = await Promise.all([
      api('/api/tesoreria/cuentas'),
      api('/api/tesoreria/plan-cuentas').catch(() => []),
      api('/api/tesoreria/asientos?limit=50').catch(() => []),
    ]);

    const cuentasActivas = (cuentas || []).filter(c => c.activa !== 0);
    const planActivas = (planCuentas || []).filter(pc => pc.activo !== 0);
    const planActivoImputable = planActivas.filter(pc => pc.imputable !== 0 && pc.tipo === TIPOS_PLAN_CUENTA.ACTIVO);
    const tiposCuentaLabels = {
      efectivo: 'Efectivo', caja: 'Caja', banco: 'Banco', billetera: 'Billetera virtual',
      cheque: 'Cheque', digital: 'Digital', otro: 'Otra',
    };
    const movsInternos = (asientos || []).filter(a =>
      ['apertura_cuenta', 'ajuste_saldo', 'transferencia'].includes(a.tipo_origen)
    );
    const hoy = new Date().toISOString().slice(0, 10);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <div class="mb-xs"><a href="/tesoreria" data-link class="muted text-md">← Volver a Tesorería</a></div>
          <h1>Cuentas y Transferencias</h1>
        </div>
        <div class="actions">
          <button type="button" id="btn-nueva-transferencia" class="btn btn-primary">Transferencia entre Cuentas</button>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2>Cuentas de Tesorería</h2>
            <span class="muted text-sm">Los saldos iniciales generan un asiento de apertura; los arqueos o diferencias generan un asiento de ajuste sin alterar el historial.</span>
          </div>
        </div>
        <div class="card-body">
          <div id="tc-cuentas-sheet"></div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>Historial de Aperturas, Ajustes y Transferencias</h2>
        </div>
        <div id="tc-movs-table"></div>
      </div>
    `;

    const openMayorModal = (cta) => {
      if (!cta) return;
      const hoyLocal = new Date().toISOString().slice(0, 10);
      const desdeDef = `${hoyLocal.slice(0, 8)}01`;
      createModal({
        title: `Mayor de cuenta · ${cta.nombre}`,
        size: 'lg',
        bodyHtml: `
          <div class="form-grid mb-md">
            <label><span>Desde</span><input type="date" id="mayor-desde" value="${desdeDef}" /></label>
            <label><span>Hasta</span><input type="date" id="mayor-hasta" value="${hoyLocal}" /></label>
            <div class="self-end"><button type="button" class="btn btn-primary" id="mayor-consultar">Consultar</button></div>
          </div>
          <p class="muted text-sm" id="mayor-resumen"></p>
          <div id="mayor-table"></div>
        `,
        footerHtml: `<button type="button" class="btn" data-ve-cancel>Cerrar</button>`,
        onMount: (el, cleanup) => {
          el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
          const cargar = async () => {
            try {
              const desde = el.querySelector('#mayor-desde').value;
              const hasta = el.querySelector('#mayor-hasta').value;
              const res = await api(`/api/tesoreria/cuentas/${cta.id}/mayor?desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`);
              el.querySelector('#mayor-resumen').textContent = `Saldo inicial ${fmtMoney(res.saldo_inicial)} · Debe ${fmtMoney(res.total_debe)} · Haber ${fmtMoney(res.total_haber)} · Saldo final ${fmtMoney(res.saldo_final)}`;
              renderDataTable(el.querySelector('#mayor-table'), {
                rows: res.filas,
                emptyText: 'Sin movimientos en el período.',
                exportFilename: `mayor_cuenta_${cta.id}.csv`,
                columns: [
                  { label: 'Fecha', render: l => esc(l.fecha) },
                  { label: 'Asiento', render: l => `<a href="/contabilidad/asientos/${l.asiento_id}" data-link class="link-primary"><code>${esc(l.asiento_numero || '#' + l.asiento_id)}</code></a>` },
                  { label: 'Concepto', render: l => esc(l.asiento_concepto || l.cuenta_contable || '-') },
                  { label: 'Debe', align: 'right', render: l => fmtMoney(l.debe) },
                  { label: 'Haber', align: 'right', render: l => fmtMoney(l.haber) },
                  { label: 'Saldo', align: 'right', render: l => `<strong>${fmtMoney(l.saldo)}</strong>` },
                ],
              });
            } catch (err) { toast(err.message, true); }
          };
          el.querySelector('#mayor-consultar')?.addEventListener('click', cargar);
          cargar();
        },
      });
    };

    renderSpreadsheetTable(root.querySelector('#tc-cuentas-sheet'), {
      rows: cuentasActivas,
      compact: true,
      emptyText: 'No hay cuentas activas.',
      defaultNewRow: () => ({
        nombre: '',
        tipo: TIPOS_CUENTA_TESORERIA.EFECTIVO,
        moneda: 'ARS',
        cuenta_contable_id: '',
        saldo_inicial: 0,
        saldo_actual: 0,
      }),
      onCreateRow: async ({ row }) => {
        const nombre = String(row.nombre || '').trim();
        if (!nombre) return false;
        try {
          const res = await api('/api/tesoreria/cuentas', {
            method: 'POST',
            body: JSON.stringify({
              nombre,
              tipo: row.tipo || 'efectivo',
              moneda: row.moneda || 'ARS',
              cuenta_contable_id: row.cuenta_contable_id ? Number(row.cuenta_contable_id) : null,
              saldo_inicial: Number(row.saldo_inicial) || 0,
              fecha: hoy,
            }),
          });
          if (res?.id) row.id = res.id;
          toast('Cuenta creada');
          await loadAndRender();
          return true;
        } catch (err) {
          toast(err.message, true);
          throw err;
        }
      },
      onCellChange: async ({ row, key, value }) => {
        try {
          await api(`/api/tesoreria/cuentas/${row.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              nombre: key === 'nombre' ? value : row.nombre,
              tipo: key === 'tipo' ? value : row.tipo,
              moneda: key === 'moneda' ? value : row.moneda,
              cuenta_contable_id: key === 'cuenta_contable_id'
                ? (value ? Number(value) : null)
                : (key === 'tipo' && (!row.cuenta_contable_id || ['1.1.01', '1.1.02'].includes(row.plan_cuenta_codigo))
                  ? null
                  : (row.cuenta_contable_id ? Number(row.cuenta_contable_id) : null)),
            }),
          });
          toast('Cuenta actualizada');
        } catch (err) {
          toast(err.message, true);
          throw err;
        }
      },
      columns: [
        {
          key: 'nombre',
          label: 'Cuenta',
          type: 'text',
          parse: (v) => String(v || '').trim(),
          render: c => c.nombre ? `${esc(c.nombre)}` : '<span class="muted">Nueva cuenta...</span>',
        },
        {
          key: 'tipo',
          label: 'Tipo',
          type: 'select',
          options: Object.values(TIPOS_CUENTA_TESORERIA).map(t => ({ value: t, label: tiposCuentaLabels[t] || t })),
          render: c => `<span class="badge badge-muted">${esc(tiposCuentaLabels[c.tipo] || c.tipo || 'Efectivo')}</span>`,
        },
        {
          key: 'moneda',
          label: 'Moneda',
          type: 'select',
          options: [
            { value: 'ARS', label: 'ARS' },
            { value: 'USD', label: 'USD' },
            { value: 'EUR', label: 'EUR' },
          ],
          render: c => esc(c.moneda || 'ARS'),
        },
        {
          key: 'cuenta_contable_id',
          label: 'Cuenta Contable',
          type: 'select',
          options: [
            { value: '', label: 'Automática según tipo' },
            ...planActivoImputable.map(pc => ({ value: String(pc.id), label: `${pc.codigo} — ${pc.nombre}` })),
          ],
          getValue: c => (c.cuenta_contable_id ? String(c.cuenta_contable_id) : ''),
          parse: v => (v ? Number(v) : null),
          render: c => (c.plan_cuenta_codigo || c.plan_cuenta_codigo_efectivo)
            ? `<code>${esc(c.plan_cuenta_codigo || c.plan_cuenta_codigo_efectivo)}</code> ${esc(c.plan_cuenta_nombre || c.plan_cuenta_nombre_efectivo)}`
            : '<span class="muted">Automática</span>',
        },
        {
          key: 'saldo_inicial',
          label: 'Saldo Inicial',
          type: 'number',
          align: 'right',
          editable: c => Boolean(c.__isNew),
          parse: v => Number(v) || 0,
          render: c => fmtMoney(c.saldo_inicial),
        },
        {
          key: 'saldo_actual',
          label: 'Saldo Actual',
          align: 'right',
          editable: false,
          render: c => c.__isNew ? '<span class="muted">—</span>' : `<strong>${fmtMoney(c.saldo_actual)}</strong>`,
        },
      ],
      extraActions: (c) => `${renderActionBtn({ icon: 'pay', title: 'Ajustar saldo / arqueo', attrs: { 'data-adj-cta': c.id } })}${renderActionBtn({ icon: 'history', title: 'Ver mayor de la cuenta', attrs: { 'data-mayor-cta': c.id } })}`,
      onDeleteRow: async (c) => {
        if (!(await showConfirmModal('¿Eliminar esta cuenta?'))) return;
        try {
          await api(`/api/tesoreria/cuentas/${c.id}`, { method: 'DELETE' });
          toast('Cuenta eliminada');
          await loadAndRender();
        } catch (err) { toast(err.message, true); }
      },
    });

    root.querySelectorAll('[data-mayor-cta]').forEach(btn => btn.addEventListener('click', () => {
      openMayorModal(cuentasActivas.find(c => String(c.id) === String(btn.dataset.mayorCta)));
    }));

    renderDataTable(root.querySelector('#tc-movs-table'), {
      rows: movsInternos,
      selectable: false,
      paginate: false,
      emptyText: 'No hay movimientos registrados.',
      columns: [
        { label: 'Asiento', render: a => `<code>${esc(a.numero || '#' + a.id)}</code>` },
        { label: 'Fecha', render: a => esc(a.fecha) },
        {
          label: 'Tipo',
          render: a => {
            const badge = a.tipo_origen === 'apertura_cuenta' ? 'badge-ok' : a.tipo_origen === 'ajuste_saldo' ? 'badge-warn' : 'badge-muted';
            const label = a.tipo_origen === 'apertura_cuenta' ? 'Apertura' : a.tipo_origen === 'ajuste_saldo' ? 'Ajuste Saldo' : 'Transferencia';
            return `<span class="badge ${badge}">${label}</span>`;
          },
        },
        { label: 'Concepto', render: a => esc(a.concepto) },
        { label: 'Importe', align: 'right', render: a => `<strong>${fmtMoney((a.lineas || []).reduce((s, l) => s + (Number(l.debe) || 0), 0))}</strong>` },
      ],
    });

    root.querySelectorAll('[data-adj-cta]').forEach(btn => btn.addEventListener('click', () => {
      const cta = cuentasActivas.find(x => String(x.id) === String(btn.dataset.adjCta));
      if (!cta) return;
      showFormModal({
        title: `Ajustar Saldo / Arqueo — ${cta.nombre}`,
        submitText: 'Confirmar Ajuste Contable',
        initialState: {
          nuevo_saldo: Number(cta.saldo_actual || 0).toFixed(2),
          fecha: hoy,
          motivo: `Arqueo / Conciliación ${cta.nombre}`,
          plan_cuenta_contrapartida_id: '',
        },
        fields: [
          { name: 'nuevo_saldo', label: `Nuevo Saldo Real (actual: ${fmtMoney(cta.saldo_actual)})`, type: 'number', step: '0.01', required: true },
          { name: 'fecha', label: 'Fecha', type: 'date', required: true },
          { name: 'motivo', label: 'Motivo / Concepto', type: 'text', required: true },
          {
            name: 'plan_cuenta_contrapartida_id',
            label: 'Contrapartida Contable',
            type: 'select',
            options: [
              { value: '', label: 'Automática (Gastos Bancarios / Otros Gastos / Ingresos)' },
              ...planActivas.map(pc => ({ value: String(pc.id), label: `${pc.codigo} — ${pc.nombre} (${pc.tipo})` })),
            ],
          },
        ],
        onSubmit: async (data) => {
          try {
            const res = await api(`/api/tesoreria/cuentas/${cta.id}/ajuste`, {
              method: 'POST',
              body: JSON.stringify({
                nuevo_saldo: Number(data.nuevo_saldo),
                fecha: data.fecha,
                motivo: data.motivo,
                plan_cuenta_contrapartida_id: data.plan_cuenta_contrapartida_id ? Number(data.plan_cuenta_contrapartida_id) : null,
              }),
            });
            toast(`Saldo ajustado (${res.diferencia > 0 ? '+' : ''}${fmtMoney(res.diferencia)}) · Asiento #${res.asiento_id}`);
            await loadAndRender();
            return true;
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
      });
    }));

    root.querySelector('#btn-nueva-transferencia')?.addEventListener('click', () => {
      showFormModal({
        title: 'Transferencia entre Cuentas',
        submitText: 'Transferir',
        initialState: {
          fecha: hoy,
          cuenta_origen_id: '',
          cuenta_destino_id: '',
          monto: '',
          concepto: '',
        },
        fields: [
          { name: 'fecha', label: 'Fecha', type: 'date', required: true },
          {
            name: 'cuenta_origen_id',
            label: 'Cuenta Origen',
            type: 'select',
            required: true,
            options: [
              { value: '', label: 'Seleccionar origen...' },
              ...cuentasActivas.map(c => ({ value: String(c.id), label: `${c.nombre} (${fmtMoney(c.saldo_actual)})` })),
            ],
          },
          {
            name: 'cuenta_destino_id',
            label: 'Cuenta Destino',
            type: 'select',
            required: true,
            options: [
              { value: '', label: 'Seleccionar destino...' },
              ...cuentasActivas.map(c => ({ value: String(c.id), label: `${c.nombre} (${fmtMoney(c.saldo_actual)})` })),
            ],
          },
          { name: 'monto', label: 'Monto', type: 'number', step: '0.01', min: '0.01', required: true },
          { name: 'concepto', label: 'Concepto', type: 'text', placeholder: 'Ej: Depósito recaudación' },
        ],
        onSubmit: async (data) => {
          try {
            await api('/api/tesoreria/transferencias', {
              method: 'POST',
              body: JSON.stringify({
                fecha: data.fecha,
                cuenta_origen_id: Number(data.cuenta_origen_id),
                cuenta_destino_id: Number(data.cuenta_destino_id),
                monto: Number(data.monto),
                concepto: data.concepto,
              }),
            });
            toast('Transferencia registrada');
            await loadAndRender();
            return true;
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
      });
    });
  };

  await loadAndRender();
}
