import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, renderActionBtn } from '../../../lib/format.js';
import {
  mountPageView,
  renderDataTable,
  createModal,
  showFormModal,
  showConfirmModal,
} from '../../../lib/engine/index.js';

function periodoActual() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function r2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Planificación contable (§29): plantillas de asientos recurrentes
 * (generan borradores revisables cada mes) y presupuestos por centro de
 * costo con su comparativo contra el real de los asientos.
 */
export async function renderPlanificacionView() {
  const root = document.getElementById('app-view');
  const state = { periodo: periodoActual(), planCuentas: [] };

  try {
    const todas = await api('/api/tesoreria/plan-cuentas').catch(() => []);
    state.planCuentas = (todas || []).filter((c) => Number(c.imputable) !== 0 && Number(c.activo) !== 0);
  } catch { state.planCuentas = []; }

  const etiquetaCuenta = (c) => `${c.codigo} ${c.nombre}`;
  const cuentaPorCodigo = (codigo) => state.planCuentas.find((c) => String(c.codigo) === String(codigo || '')) || null;
  const opcionesCuentas = (incluirTodas = false) => [
    ...(incluirTodas ? [{ value: '', label: 'Todas las cuentas' }] : []),
    ...state.planCuentas.map((c) => ({ value: c.codigo, label: etiquetaCuenta(c) })),
  ];

  const openRecurrenteForm = async (existente = null) => {
    const cuentasTesoreria = await api('/api/tesoreria/cuentas').catch(() => []);
    let lineas = (existente?.lineas || []).map((l) => ({
      cuenta: l.plan_cuenta_codigo || state.planCuentas.find((c) => Number(c.id) === Number(l.plan_cuenta_id))?.codigo || '',
      centro_costo: l.centro_costo || '',
      debe: l.debe ? String(l.debe) : '',
      haber: l.haber ? String(l.haber) : '',
    }));
    if (lineas.length < 2) {
      while (lineas.length < 2) lineas.push({ cuenta: '', centro_costo: '', debe: '', haber: '' });
    }

    const opcionesHtml = (sel) => `
      <option value="">Elegir cuenta…</option>
      ${state.planCuentas.map((c) => `<option value="${esc(c.codigo)}" ${String(c.codigo) === String(sel || '') ? 'selected' : ''}>${esc(etiquetaCuenta(c))}</option>`).join('')}`;

    createModal({
      title: existente ? 'Editar plantilla recurrente' : 'Nueva plantilla recurrente',
      size: 'lg',
      bodyHtml: `
        <div class="form-grid mb-md">
          <label><span>Nombre *</span><input type="text" id="rec-nombre" value="${esc(existente?.nombre || '')}" placeholder="Ej.: Alquiler oficina" /></label>
          <label><span>Día del mes *</span><input type="number" min="1" max="31" step="1" id="rec-dia" value="${esc(existente?.dia_mes ?? 1)}" /></label>
          <label class="full"><span>Concepto del asiento</span><input type="text" id="rec-concepto" value="${esc(existente?.concepto || '')}" placeholder="Si queda vacío se usa el nombre" /></label>
          <label class="switch-field"><input type="checkbox" id="rec-activo" ${existente && Number(existente.activo) === 0 ? '' : 'checked'} /><span>Plantilla activa</span></label>
          <label class="switch-field"><input type="checkbox" id="rec-paga-auto" ${existente && Number(existente.paga_automaticamente) === 1 ? 'checked' : ''} /><span>Al confirmar el borrador, crear el pago solo</span></label>
          <label><span>Cuenta de tesorería de origen</span><select id="rec-cuenta-tes" ${existente && Number(existente.paga_automaticamente) === 1 ? '' : 'disabled'}><option value="">Elegir cuenta…</option>${cuentasTesoreria.map((c) => `<option value="${esc(c.id)}" ${Number(existente?.cuenta_tesoreria_id) === Number(c.id) ? 'selected' : ''}>${esc(c.nombre || '')} (${esc(c.tipo || '')})</option>`).join('')}</select></label>
          <label><span>Método de pago</span><select id="rec-metodo-pago" ${existente && Number(existente.paga_automaticamente) === 1 ? '' : 'disabled'}>${['Transferencia', 'Efectivo', 'Otro'].map((m) => `<option value="${m}" ${String(existente?.metodo_pago || 'Transferencia') === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
        </div>
        <p class="muted text-sm">Con pago automático, las líneas deben acreditar la cuenta por pagar a cancelar: al confirmar, el pago la debita desde la cuenta de tesorería elegida.</p>
        <p class="muted text-sm">Líneas del asiento (Debe = Haber). Cada mes vencido se genera un borrador revisable en Contabilidad.</p>
        <div id="rec-lineas"></div>
        <div class="actions mt-sm">
          ${renderActionBtn({ icon: 'plus', title: 'Agregar línea', attrs: { id: 'rec-add-linea' } })}
          <span class="muted text-sm">Debe <strong id="rec-tot-debe">$ 0,00</strong> · Haber <strong id="rec-tot-haber">$ 0,00</strong> <span id="rec-balance"></span></span>
        </div>`,
      footerHtml: `
        <button type="button" class="btn" data-ve-cancel>Cancelar</button>
        <button type="button" class="btn btn-primary" id="rec-guardar">${existente ? 'Guardar cambios' : 'Crear plantilla'}</button>`,
      onMount: (el, cleanup) => {
        el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
        const chkPaga = el.querySelector('#rec-paga-auto');
        const syncPagoAuto = () => {
          const on = Boolean(chkPaga?.checked);
          const selCta = el.querySelector('#rec-cuenta-tes');
          const selMet = el.querySelector('#rec-metodo-pago');
          if (selCta) selCta.disabled = !on;
          if (selMet) selMet.disabled = !on;
        };
        chkPaga?.addEventListener('change', syncPagoAuto);
        syncPagoAuto();
        const host = el.querySelector('#rec-lineas');

        const totales = () => {
          let debe = 0;
          let haber = 0;
          for (const l of lineas) { debe += Number(l.debe) || 0; haber += Number(l.haber) || 0; }
          return { debe: r2(debe), haber: r2(haber) };
        };
        const pintarTotales = () => {
          const t = totales();
          el.querySelector('#rec-tot-debe').textContent = fmtMoney(t.debe);
          el.querySelector('#rec-tot-haber').textContent = fmtMoney(t.haber);
          const ok = Math.abs(t.debe - t.haber) < 0.005 && t.debe > 0;
          el.querySelector('#rec-balance').innerHTML = ok
            ? '<span class="badge badge-ok">Cuadra</span>'
            : '<span class="badge badge-warn">No cuadra</span>';
        };
        const pintarLineas = () => {
          host.innerHTML = lineas.map((l, i) => `
            <div class="form-grid mb-sm">
              <label><span>Cuenta</span><select data-linea-cuenta="${i}">${opcionesHtml(l.cuenta)}</select></label>
              <label><span>Centro de costo</span><input type="text" data-linea-cc="${i}" value="${esc(l.centro_costo)}" placeholder="Opcional" /></label>
              <label><span>Debe</span><input type="number" step="0.01" min="0" data-linea-debe="${i}" value="${esc(l.debe)}" /></label>
              <label><span>Haber</span><input type="number" step="0.01" min="0" data-linea-haber="${i}" value="${esc(l.haber)}" /></label>
              <button type="button" class="btn btn-sm self-end" data-linea-quitar="${i}" title="Quitar línea">✕</button>
            </div>`).join('');
          pintarTotales();
        };
        host.addEventListener('input', (e) => {
          const t = e.target;
          const i = Number(t.dataset.lineaCuenta ?? t.dataset.lineaCc ?? t.dataset.lineaDebe ?? t.dataset.lineaHaber);
          if (!Number.isInteger(i) || !lineas[i]) return;
          if (t.dataset.lineaCuenta !== undefined) lineas[i].cuenta = t.value;
          else if (t.dataset.lineaCc !== undefined) lineas[i].centro_costo = t.value;
          else if (t.dataset.lineaDebe !== undefined) lineas[i].debe = t.value;
          else if (t.dataset.lineaHaber !== undefined) lineas[i].haber = t.value;
          pintarTotales();
        });
        host.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-linea-quitar]');
          if (!btn) return;
          lineas.splice(Number(btn.dataset.lineaQuitar), 1);
          pintarLineas();
        });
        el.querySelector('#rec-add-linea')?.addEventListener('click', () => {
          lineas.push({ cuenta: '', centro_costo: '', debe: '', haber: '' });
          pintarLineas();
        });
        pintarLineas();

        el.querySelector('#rec-guardar')?.addEventListener('click', async () => {
          const nombre = el.querySelector('#rec-nombre')?.value.trim() || '';
          if (!nombre) { toast('La plantilla necesita un nombre.', true); return; }
          const diaMes = Math.min(31, Math.max(1, Math.trunc(Number(el.querySelector('#rec-dia')?.value) || 1)));
          const concepto = el.querySelector('#rec-concepto')?.value.trim() || nombre;
          const activo = el.querySelector('#rec-activo')?.checked ? 1 : 0;
          const lineasPayload = [];
          let error = '';
          for (const l of lineas) {
            const debe = r2(l.debe);
            const haber = r2(l.haber);
            if (!debe && !haber) continue;
            if (debe > 0 && haber > 0) { error = 'Una línea no puede tener Debe y Haber a la vez.'; break; }
            const plan = cuentaPorCodigo(l.cuenta);
            if (!plan) { error = 'Elegí la cuenta de cada línea con importe.'; break; }
            lineasPayload.push({
              plan_cuenta_codigo: plan.codigo,
              cuenta_contable: etiquetaCuenta(plan),
              centro_costo: String(l.centro_costo || '').trim(),
              debe,
              haber,
            });
          }
          if (!error && lineasPayload.length < 2) error = 'La plantilla necesita al menos 2 líneas con importe.';
          if (!error) {
            const t = totales();
            if (Math.abs(t.debe - t.haber) >= 0.005) error = `El asiento no cuadra: Debe ${fmtMoney(t.debe)} ≠ Haber ${fmtMoney(t.haber)}.`;
          }
          if (error) { toast(error, true); return; }
          const pagaAuto = el.querySelector('#rec-paga-auto')?.checked ? 1 : 0;
          const cuentaTesId = el.querySelector('#rec-cuenta-tes')?.value || '';
          if (pagaAuto && !cuentaTesId) { toast('Con pago automático elegí la cuenta de tesorería de origen.', true); return; }
          const body = {
            nombre, dia_mes: diaMes, concepto, activo, lineas: lineasPayload,
            paga_automaticamente: pagaAuto,
            cuenta_tesoreria_id: cuentaTesId ? Number(cuentaTesId) : null,
            metodo_pago: el.querySelector('#rec-metodo-pago')?.value || 'Transferencia',
          };
          try {
            if (existente?.id) {
              await api(`/api/tesoreria/asientos-recurrentes/${existente.id}`, { method: 'PUT', body: JSON.stringify(body) });
              toast('Plantilla recurrente actualizada');
            } else {
              await api('/api/tesoreria/asientos-recurrentes', { method: 'POST', body: JSON.stringify(body) });
              toast('Plantilla recurrente creada');
            }
            cleanup();
            await draw();
          } catch (err) { toast(err.message, true); }
        });
      },
    });
  };

  const centrosExistentes = async () => {
    const [porAsientos, presupuestosPrevios] = await Promise.all([
      api('/api/tesoreria/mayor-dimension?dimension=centro_costo&desde=2020-01-01&hasta=2999-12-31').catch(() => []),
      api('/api/tesoreria/presupuestos-cc').catch(() => []),
    ]);
    const set = new Set();
    for (const f of (porAsientos || [])) {
      const v = String(f.dimension || '').trim();
      if (v && v !== 'Sin asignar') set.add(v);
    }
    for (const p of (presupuestosPrevios || [])) {
      const v = String(p.centro_costo || '').trim();
      if (v) set.add(v);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  };

  const openPresupuestoForm = async () => {
    const centros = await centrosExistentes().catch(() => []);
    showFormModal({
      title: 'Nuevo presupuesto por centro de costo',
      submitText: 'Guardar presupuesto',
      initialState: { periodo: state.periodo, centro_costo: '', cuenta_codigo: '', monto_presupuestado: '', umbral_desvio_pct: '', nota: '' },
      fields: [
        { name: 'periodo', label: 'Período *', type: 'month', required: true },
        {
          name: 'centro_costo', label: 'Centro de costo *', type: 'combobox', required: true, allowFreeText: true,
          placeholder: 'Buscar o escribir centro…',
          help: 'Elegí uno existente o escribí uno nuevo: tiene que coincidir con el que usan los asientos, si no el real da 0.',
          items: centros.map((c) => ({ value: c, label: c })),
        },
        { name: 'cuenta_codigo', label: 'Cuenta (opcional)', type: 'select', options: opcionesCuentas(true) },
        { name: 'monto_presupuestado', label: 'Monto presupuestado *', type: 'number', required: true },
        { name: 'umbral_desvio_pct', label: 'Alerta si el desvío supera (%)', type: 'number', placeholder: 'Ej: 20 (0 = sin alerta)', help: 'Si el real se desvía de lo presupuestado más que este porcentaje, aparece una alerta en el estado operativo.' },
        { name: 'nota', label: 'Nota', type: 'text' },
      ],
      onSubmit: async (data) => {
        try {
          await api('/api/tesoreria/presupuestos-cc', {
            method: 'POST',
            body: JSON.stringify({
              periodo: data.periodo,
              centro_costo: data.centro_costo,
              cuenta_codigo: data.cuenta_codigo || '',
              monto_presupuestado: Number(data.monto_presupuestado),
              umbral_desvio_pct: Number(data.umbral_desvio_pct || 0),
              nota: data.nota || '',
            }),
          });
          state.periodo = data.periodo;
          toast('Presupuesto guardado');
          await draw();
          return true;
        } catch (err) {
          toast(err.message, true);
          throw err;
        }
      },
    });
  };

  const draw = async () => {
    const [recurrentes, presupuestos, comparativa, analitico] = await Promise.all([
      api('/api/tesoreria/asientos-recurrentes').catch(() => []),
      api(`/api/tesoreria/presupuestos-cc?periodo=${encodeURIComponent(state.periodo)}`).catch(() => []),
      api(`/api/tesoreria/presupuestos-cc/comparar?periodo=${encodeURIComponent(state.periodo)}`).catch(() => []),
      api(`/api/fiscal/retenciones-sufridas?desde=${state.periodo}-01&hasta=${state.periodo}-31`).catch(() => null),
    ]);
    const activas = recurrentes.filter((r) => Number(r.activo) !== 0);
    const totalPres = comparativa.reduce((s, c) => s + Number(c.presupuestado || 0), 0);
    const totalReal = comparativa.reduce((s, c) => s + Number(c.real || 0), 0);
    const idPorClave = new Map((presupuestos || []).map((p) => [`${p.centro_costo}|${p.cuenta_codigo || ''}`, p.id]));

    mountPageView(root, {
      title: 'Recurrentes y Presupuestos',
      subtitle: 'Plantillas de asientos que se generan solas cada mes (en borrador revisable) y presupuesto por centro de costo comparado contra el real.',
      actions: [
        { label: 'Nueva plantilla recurrente', primary: true, onClick: () => openRecurrenteForm() },
        { label: 'Nuevo presupuesto', onClick: () => openPresupuestoForm() },
      ],
      kpis: [
        { label: 'Plantillas activas', value: String(activas.length), tone: 'success' },
        { label: `Presupuestado ${state.periodo}`, value: fmtMoney(totalPres) },
        { label: 'Real del período', value: fmtMoney(totalReal), tone: 'accent' },
        { label: 'Desviación', value: fmtMoney(r2(totalReal - totalPres)), tone: Math.abs(totalReal - totalPres) < 0.005 ? 'ok' : 'warn' },
      ],
      tabs: [
        {
          id: 'recurrentes',
          label: 'Asientos recurrentes',
          badge: recurrentes.length,
          html: `
            <div class="card">
              <div class="card-header">
                <div>
                  <h2>Plantillas recurrentes</h2>
                  <span class="muted text-sm">El día indicado de cada mes se genera un borrador en el Libro Diario para revisar y confirmar.</span>
                </div>
                <button type="button" class="btn btn-sm" id="btn-generar-recurrentes">Generar vencidos ahora</button>
              </div>
              <div id="rec-table"></div>
            </div>`,
        },
        {
          id: 'presupuestos',
          label: 'Presupuestos por centro de costo',
          badge: comparativa.length,
          html: `
            <div class="card">
              <div class="card-header">
                <div>
                  <h2>Presupuesto vs. real</h2>
                  <span class="muted text-sm">Comparativo del período contra los asientos confirmados.</span>
                </div>
                <div class="actions">
                  <input type="month" id="pres-periodo" value="${esc(state.periodo)}" aria-label="Período" />
                  ${renderActionBtn({ icon: 'search', title: 'Aplicar', attrs: { id: 'btn-pres-aplicar' } })}
                </div>
              </div>
              <div id="pres-table"></div>
            </div>`,
        },
        {
          id: 'retenciones',
          label: 'Retenciones sufridas',
          badge: analitico?.filas?.length || 0,
          html: `
            <div class="card">
              <div class="card-header">
                <div>
                  <h2>Retenciones y percepciones sufridas</h2>
                  <span class="muted text-sm">Créditos computables por impuesto (compras = percepciones sufridas; ventas = retenciones sufridas). Insumo para la liquidación de Ganancias/IIBB.</span>
                </div>
              </div>
              <div id="ret-table"></div>
            </div>`,
        },
      ],
      onAfterMount: () => {
        renderDataTable(root.querySelector('#rec-table'), {
          rows: recurrentes,
          selectable: false,
          paginate: false,
          emptyText: 'Todavía no hay plantillas recurrentes. Creá la primera (ej.: alquiler, sueldos, servicios).',
          columns: [
            {
              label: 'Plantilla',
              render: (r) => `<strong>${esc(r.nombre)}</strong><div class="muted text-sm">${esc(r.concepto || '')}</div>`,
            },
            { label: 'Día', align: 'center', render: (r) => esc(String(r.dia_mes ?? 1)) },
            {
              label: 'Líneas',
              render: (r) => {
                const ls = r.lineas || [];
                const tot = ls.reduce((s, l) => s + Number(l.debe || 0), 0);
                return `${ls.length} · Debe ${fmtMoney(tot)}`;
              },
            },
            { label: 'Último período', render: (r) => esc(r.ultimo_periodo || '—') },
            {
              label: 'Estado',
              render: (r) => Number(r.activo) === 0
                ? '<span class="badge badge-muted">Inactiva</span>'
                : '<span class="badge badge-ok">Activa</span>',
            },
            {
              label: 'Acciones',
              render: (r) => `
                <button type="button" class="btn btn-sm" data-rec-editar="${r.id}">Editar</button>
                <button type="button" class="btn btn-sm" data-rec-toggle="${r.id}">${Number(r.activo) === 0 ? 'Activar' : 'Desactivar'}</button>`,
            },
          ],
        });

        renderDataTable(root.querySelector('#pres-table'), {
          rows: comparativa,
          selectable: false,
          paginate: false,
          emptyText: 'Sin presupuestos para este período. Creá uno con “Nuevo presupuesto”.',
          columns: [
            { label: 'Centro de costo', render: (r) => esc(r.centro_costo) },
            { label: 'Cuenta', render: (r) => esc(r.cuenta_codigo || 'Todas') },
            { label: 'Presupuestado', align: 'right', render: (r) => fmtMoney(r.presupuestado) },
            { label: 'Real', align: 'right', render: (r) => fmtMoney(r.real) },
            {
              label: 'Desviación',
              align: 'right',
              render: (r) => Math.abs(Number(r.desviacion || 0)) < 0.005
                ? fmtMoney(r.desviacion)
                : `<span class="badge badge-warn">${fmtMoney(r.desviacion)}</span>`,
            },
            { label: 'Desviación %', align: 'right', render: (r) => {
              const pct = Number(r.desviacion_pct ?? 0);
              const umbral = Number(r.umbral_desvio_pct || 0);
              const alerta = umbral > 0 && Number(r.presupuestado || 0) !== 0 && Math.abs(pct) >= umbral;
              return alerta
                ? `<span class="badge badge-danger">${esc(String(pct))}% · alerta (>${esc(String(umbral))}%)</span>`
                : `${esc(String(pct))}%`;
            } },
            {
              label: 'Acciones',
              render: (r) => {
                const id = idPorClave.get(`${r.centro_costo}|${r.cuenta_codigo || ''}`);
                return id ? `<button type="button" class="btn btn-sm" data-pres-del="${id}">Eliminar</button>` : '';
              },
            },
          ],
        });

        renderDataTable(root.querySelector('#ret-table'), {
          rows: analitico?.filas || [],
          selectable: false,
          paginate: false,
          emptyText: 'Sin retenciones ni percepciones sufridas en este período.',
          columns: [
            {
              label: 'Impuesto',
              render: (r) => `<strong>${esc(r.nombre)}</strong>${r.codigo_regimen ? `<div class="muted text-sm">Régimen ${esc(r.codigo_regimen)}${r.jurisdiccion_codigo ? ` · Jur. ${esc(r.jurisdiccion_codigo)}` : ''}</div>` : ''}`,
            },
            { label: 'Percepciones sufridas (compras)', align: 'right', render: (r) => fmtMoney(r.compras) },
            { label: 'Retenciones sufridas (ventas)', align: 'right', render: (r) => fmtMoney(r.ventas) },
            { label: 'Total computable', align: 'right', render: (r) => `<strong>${fmtMoney(r.total)}</strong>` },
          ],
        });

        root.querySelector('#btn-generar-recurrentes')?.addEventListener('click', async () => {
          try {
            const res = await api('/api/tesoreria/asientos-recurrentes/generar', { method: 'POST', body: JSON.stringify({}) });
            const n = (res.generados || []).length;
            const errs = (res.errores || []).length;
            toast(errs ? `Se generaron ${n} borrador(es); ${errs} plantilla(s) con error` : `Se generaron ${n} borrador(es) revisable(s)`, errs > 0);
            await draw();
          } catch (err) { toast(err.message, true); }
        });

        root.querySelectorAll('[data-rec-editar]').forEach((btn) => btn.addEventListener('click', () => {
          const encontrada = recurrentes.find((r) => Number(r.id) === Number(btn.dataset.recEditar));
          if (encontrada) openRecurrenteForm(encontrada);
        }));
        root.querySelectorAll('[data-rec-toggle]').forEach((btn) => btn.addEventListener('click', async () => {
          const encontrada = recurrentes.find((r) => Number(r.id) === Number(btn.dataset.recToggle));
          if (!encontrada) return;
          const activar = Number(encontrada.activo) === 0;
          try {
            await api(`/api/tesoreria/asientos-recurrentes/${encontrada.id}`, {
              method: 'PUT',
              body: JSON.stringify({ activo: activar ? 1 : 0 }),
            });
            toast(activar ? 'Plantilla activada' : 'Plantilla desactivada');
            await draw();
          } catch (err) { toast(err.message, true); }
        }));

        root.querySelector('#btn-pres-aplicar')?.addEventListener('click', async () => {
          const v = root.querySelector('#pres-periodo')?.value || '';
          if (!/^\d{4}-\d{2}$/.test(v)) { toast('Elegí un período válido (AAAA-MM).', true); return; }
          state.periodo = v;
          await draw();
        });
        root.querySelectorAll('[data-pres-del]').forEach((btn) => btn.addEventListener('click', async () => {
          if (!(await showConfirmModal('¿Eliminar este presupuesto? El comparativo dejará de mostrarlo.'))) return;
          try {
            await api(`/api/tesoreria/presupuestos-cc/${btn.dataset.presDel}`, { method: 'DELETE' });
            toast('Presupuesto eliminado');
            await draw();
          } catch (err) { toast(err.message, true); }
        }));
      },
    });
  };

  await draw();
}
