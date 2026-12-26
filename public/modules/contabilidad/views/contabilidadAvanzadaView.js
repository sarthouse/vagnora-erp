import { api, toast, refreshKPIs } from '../../../lib/api.js';
import { TIPOS_CUENTA_TESORERIA, ESTADOS_CIERRE_EJERCICIO } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtDate, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, showConfirmModal, renderSpreadsheetTable, renderDataTable, createModal } from '../../../lib/engine/index.js';

function currentMonthRange() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
  return { desde: `${y}-${m}-01`, hasta: `${y}-${m}-${String(lastDay).padStart(2, '0')}` };
}

export async function renderPosicionIvaView() {
  const root = document.getElementById('app-view');
  const def = currentMonthRange();
  const state = { desde: def.desde, hasta: def.hasta, saldoTecAnt: 0, saldoLibAnt: 0 };

  async function render() {
    const qs = new URLSearchParams({
      desde: state.desde,
      hasta: state.hasta,
      saldo_tecnico_anterior: String(state.saldoTecAnt),
      saldo_libre_anterior: String(state.saldoLibAnt),
    });
    const d = await api(`/api/fiscal/posicion-iva?${qs.toString()}`);

    mountPageView(root, {
      title: 'Posición IVA',
      subtitle: 'Cruce automático de Débito Fiscal, Crédito Fiscal y Percepciones de IVA.',
      kpis: [
        { label: 'Débito Fiscal', value: fmtMoney(d.debito_fiscal) },
        { label: 'Crédito Fiscal', value: fmtMoney(d.credito_fiscal) },
        { label: 'Percepciones Sufridas', value: fmtMoney(d.percepciones_iva_sufridas) },
        {
          label: d.saldo_a_pagar > 0 ? 'IVA a Pagar' : 'Saldo a Favor',
          value: fmtMoney(d.saldo_a_pagar > 0 ? d.saldo_a_pagar : d.saldo_libre_a_favor),
          tone: d.saldo_a_pagar > 0 ? 'danger' : 'ok',
        },
      ],
      bodyHtml: `
        <div class="card">
          <form id="form-pos-iva" class="toolbar sx-94decf">
            <div><label class="block-label">Desde</label><input type="date" name="desde" value="${esc(state.desde)}" /></div>
            <div><label class="block-label">Hasta</label><input type="date" name="hasta" value="${esc(state.hasta)}" /></div>
            <div><label class="block-label">Saldo Téc. Ant.</label><input type="number" step="0.01" min="0" name="saldoTecAnt" value="${state.saldoTecAnt}" class="w-130" /></div>
            <div><label class="block-label">Saldo Libre Ant.</label><input type="number" step="0.01" min="0" name="saldoLibAnt" value="${state.saldoLibAnt}" class="w-130" /></div>
            <button type="submit" class="btn btn-primary">Calcular</button>
            <button type="button" class="btn sx-834563" id="btn-contabilizar-iva">Contabilizar Liquidación</button>
          </form>

          <div id="pos-iva-table"></div>
        </div>
      `,
    });

    const ivaRows = [
      { label: 'Neto Gravado Ventas', val: fmtMoney(d.ventas_neto) },
      { label: '<strong>IVA Débito Fiscal</strong>', val: `<strong>${fmtMoney(d.debito_fiscal)}</strong>` },
      { label: 'Neto Gravado Compras', val: fmtMoney(d.compras_neto) },
      { label: '(-) IVA Crédito Fiscal', val: fmtMoney(d.credito_fiscal) },
      { label: '(-) Saldo Técnico Período Anterior', val: fmtMoney(d.saldo_tecnico_anterior) },
      { label: '<strong>Saldo Técnico del Período</strong>', val: `<strong>${d.saldo_tecnico_a_pagar > 0 ? `${fmtMoney(d.saldo_tecnico_a_pagar)} (A Pagar)` : `${fmtMoney(d.saldo_tecnico_a_favor)} (A Favor)`}</strong>` },
      { label: '(-) Percepciones de IVA Sufridas', val: fmtMoney(d.percepciones_iva_sufridas) },
      { label: '(-) Saldo de Libre Disponibilidad Anterior', val: fmtMoney(d.saldo_libre_anterior) },
      { label: '<strong>Resultado Final F.2002</strong>', val: `<strong>${d.saldo_a_pagar > 0 ? `${fmtMoney(d.saldo_a_pagar)} A PAGAR` : `${fmtMoney(d.saldo_libre_a_favor)} LIBRE DISPONIBILIDAD`}</strong>` },
    ];
    renderDataTable(root.querySelector('#pos-iva-table'), {
      rows: ivaRows,
      selectable: false,
      sortable: false,
      paginate: false,
      columns: [
        { label: 'Concepto', render: r => r.label },
        { label: 'Importe', align: 'right', render: r => r.val },
      ],
    });

    root.querySelector('#form-pos-iva')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      state.desde = fd.get('desde') || '';
      state.hasta = fd.get('hasta') || '';
      state.saldoTecAnt = Number(fd.get('saldoTecAnt')) || 0;
      state.saldoLibAnt = Number(fd.get('saldoLibAnt')) || 0;
      render();
    });

    root.querySelector('#btn-contabilizar-iva')?.addEventListener('click', async () => {
      if (!(await showConfirmModal('¿Generar el asiento contable de liquidación mensual de IVA?'))) return;
      try {
        const res = await api('/api/fiscal/posicion-iva/contabilizar', {
          method: 'POST',
          body: JSON.stringify({
            fecha: state.hasta,
            desde: state.desde,
            hasta: state.hasta,
            saldo_tecnico_anterior: state.saldoTecAnt,
            saldo_libre_anterior: state.saldoLibAnt,
          }),
        });
        toast(`Asiento de liquidación #${res.asiento_id} generado`);
      } catch (err) { toast(err.message, true); }
    });
  }

  await render();
}

export async function renderConciliacionBancariaView() {
  const root = document.getElementById('app-view');
  const cuentas = (await api('/api/tesoreria/cuentas')).filter(c => c.tipo === TIPOS_CUENTA_TESORERIA.BANCO || c.tipo === TIPOS_CUENTA_TESORERIA.BILLETERA);
  const state = { cuentaId: cuentas[0]?.id || '', estado: '' };

  async function render() {
    const qs = new URLSearchParams();
    if (state.cuentaId) qs.set('cuenta_id', String(state.cuentaId));
    if (state.estado) qs.set('estado', state.estado);
    const [extractos, sisMovs] = await Promise.all([
      state.cuentaId ? api(`/api/tesoreria/conciliacion?${qs.toString()}`) : Promise.resolve([]),
      state.cuentaId ? api(`/api/tesoreria/conciliacion/sistema?cuenta_id=${state.cuentaId}`) : Promise.resolve([]),
    ]);

    mountPageView(root, {
      title: 'Conciliación',
      subtitle: 'Importá el extracto bancario y conciliá movimientos contra cobros, pagos y transferencias.',
      bodyHtml: `
      <div class="card mb-lg">
        <div class="toolbar sx-5f4e6a">
          <div>
            <label class="block-label">Cuenta Bancaria / Billetera</label>
            <select id="conc-cuenta" class="mw-220">
              ${cuentas.length ? cuentas.map(c => `<option value="${c.id}" ${Number(state.cuentaId) === c.id ? 'selected' : ''}>${esc(c.nombre)} (${fmtMoney(c.saldo_actual)})</option>`).join('') : '<option value="">Sin cuentas bancarias</option>'}
            </select>
          </div>
          <div>
            <label class="block-label">Estado</label>
            <select id="conc-estado" class="sx-957822">
              <option value="" ${state.estado === '' ? 'selected' : ''}>Todos</option>
              <option value="pendiente" ${state.estado === 'pendiente' ? 'selected' : ''}>Pendientes</option>
              <option value="conciliado" ${state.estado === 'conciliado' ? 'selected' : ''}>Conciliados</option>
              <option value="ignorado" ${state.estado === 'ignorado' ? 'selected' : ''}>Ignorados</option>
            </select>
          </div>
          <button type="button" class="btn btn-primary" id="btn-auto-conciliar">Auto-Conciliar (±3 días)</button>
        </div>

        <form id="form-import-extracto" class="sx-85dfb4">
          <label class="sx-525124">Importar Extracto (<code>fecha;descripcion;referencia;monto</code> o <code>fecha;descripcion;debito;credito</code>) · Los extractos mensuales de Mercado Pago se importan desde Canales Online &gt; Mercado Pago</label>
          <textarea name="contenido" rows="3" class="sx-6d5673" placeholder="2026-11-14;Transferencia Cliente A;TRF-001;50000&#10;2026-11-14;Comisión bancaria;COM;-1250"></textarea>
          <div class="sx-d43169"><button type="submit" class="btn">Importar Líneas de Extracto</button></div>
        </form>
      </div>

      <div class="card">
        <div class="card-header"><h2>Movimientos del Extracto (${extractos.length}) · Sin conciliar en sistema: ${sisMovs.length}</h2></div>
        <div id="conc-extractos-table"></div>
      </div>
    `,
    });

    renderDataTable(root.querySelector('#conc-extractos-table'), {
      rows: extractos,
      selectable: false,
      emptyText: 'Sin movimientos importados para esta cuenta.',
      columns: [
        { label: 'Fecha', render: e => fmtDate(e.fecha) },
        { label: 'Descripción Extracto', render: e => `${esc(e.descripcion)}` },
        { label: 'Ref.', render: e => `<code>${esc(e.referencia || '-')}</code>` },
        { label: 'Monto', align: 'right', render: e => `<strong>${fmtMoney(e.monto)}</strong>` },
        { label: 'Estado', render: e => `<span class="badge ${e.estado === 'conciliado' ? 'badge-ok' : e.estado === 'conciliado_parcial' ? 'badge-info' : e.estado === 'ignorado' ? 'badge-muted' : 'badge-warn'}">${esc(e.estado === 'conciliado_parcial' ? 'Conciliado parcial' : e.estado)}${e.estado === 'conciliado_parcial' ? ` · ${fmtMoney(e.monto_conciliado)}` : ''}</span>` },
        {
          label: 'Vinculado a',
          render: e => e.entidad_tipo ? `<code>${esc(e.entidad_tipo)} #${e.entidad_id || ''}</code>` : (e.estado === 'pendiente' && sisMovs.length ? `
            <select class="conc-pick-sis sx-ac5a41" data-id="${e.id}">
              <option value="">-- Vincular movimiento --</option>
              ${sisMovs.map(m => `<option value="${esc(m.entidad_tipo)}:${m.entidad_id}">${fmtDate(m.fecha)} · ${esc(m.numero || m.concepto)} (${fmtMoney(m.monto)})</option>`).join('')}
            </select>
          ` : '-'),
        },
        {
          label: 'Acciones',
          render: e => `
            <div class="actions">
              ${e.estado === 'pendiente'
                ? `${renderActionBtn({ icon: 'view', title: 'Ver sugerencias de conciliación', attrs: { 'data-sugerir': e.id } })}${renderActionBtn({ icon: 'close', title: 'Ignorar movimiento', attrs: { 'data-ignorar': e.id } })}`
                : renderActionBtn({ icon: 'history', title: 'Deshacer conciliación', attrs: { 'data-desconciliar': e.id } })}
            </div>
          `,
        },
      ],
    });

    root.querySelector('#conc-cuenta')?.addEventListener('change', (e) => { state.cuentaId = e.target.value; render(); });
    root.querySelector('#conc-estado')?.addEventListener('change', (e) => { state.estado = e.target.value; render(); });

    root.querySelector('#form-import-extracto')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api('/api/tesoreria/conciliacion/importar', {
          method: 'POST',
          body: JSON.stringify({ cuenta_id: Number(state.cuentaId), contenido: fd.get('contenido') }),
        });
        toast(`Importados ${res.imported || 0} movimientos`);
        render();
      } catch (err) { toast(err.message, true); }
    });

    root.querySelector('#btn-auto-conciliar')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/tesoreria/conciliacion/auto', {
          method: 'POST',
          body: JSON.stringify({ cuenta_id: Number(state.cuentaId) }),
        });
        toast(`Conciliados automáticamente: ${res.matched || 0}`);
        render();
      } catch (err) { toast(err.message, true); }
    });

    root.querySelectorAll('.conc-pick-sis').forEach(sel => sel.addEventListener('change', async () => {
      if (!sel.value) return;
      const [entidad_tipo, entidad_id] = sel.value.split(':');
      try {
        await api(`/api/tesoreria/conciliacion/${sel.dataset.id}/conciliar`, {
          method: 'POST',
          body: JSON.stringify({ entidad_tipo, entidad_id: Number(entidad_id) }),
        });
        toast('Movimiento conciliado');
        render();
      } catch (err) { toast(err.message, true); }
    }));

    root.querySelectorAll('[data-ignorar]').forEach(btn => btn.addEventListener('click', async () => {
      await api(`/api/tesoreria/conciliacion/${btn.dataset.ignorar}/ignorar`, { method: 'POST', body: '{}' });
      render();
    }));

    root.querySelectorAll('[data-desconciliar]').forEach(btn => btn.addEventListener('click', async () => {
      await api(`/api/tesoreria/conciliacion/${btn.dataset.desconciliar}/desconciliar`, { method: 'POST', body: '{}' });
      render();
    }));

    root.querySelectorAll('[data-sugerir]').forEach(btn => btn.addEventListener('click', async () => {
      const extractoId = btn.dataset.sugerir;
      const extRow = extractos.find(e => String(e.id) === String(extractoId));
      try {
        const sugerencias = await api(`/api/tesoreria/conciliacion/sugerencias/${extractoId}`);
        createModal({
          title: 'Sugerencias de conciliación',
          size: 'lg',
          bodyHtml: `
            <p class="muted text-sm">Movimiento del extracto: <strong>${esc(extRow?.descripcion || '')}</strong> · ${fmtMoney(extRow?.monto)} · ${fmtDate(extRow?.fecha)}</p>
            <div class="form-grid mb-md">
              <label><span>Monto a conciliar</span><input type="number" step="0.01" min="0" id="sug-monto-parcial" value="${extRow?.monto ?? ''}" /></label>
              <span class="muted text-sm self-end">Dejalo en el monto del extracto para conciliar completo, o bajalo para una conciliación parcial.</span>
            </div>
            <div id="sug-table"></div>`,
          footerHtml: `<button type="button" class="btn" data-ve-cancel>Cerrar</button>`,
          onMount: (el, cleanup) => {
            el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
            renderDataTable(el.querySelector('#sug-table'), {
              rows: sugerencias || [],
              selectable: false,
              paginate: false,
              emptyText: 'Sin sugerencias con coincidencia suficiente en los últimos 7 días.',
              columns: [
                { label: 'Puntaje', align: 'right', render: s => `<strong>${s.score}</strong>`, sortKey: 'score' },
                { label: 'Movimiento', render: s => `${esc(s.movimiento.entidad_tipo)} #${esc(s.movimiento.entidad_id)} · ${esc(s.movimiento.numero || s.movimiento.concepto || '')}` },
                { label: 'Fecha', render: s => fmtDate(s.movimiento.fecha) },
                { label: 'Monto', align: 'right', render: s => fmtMoney(s.movimiento.monto) },
                { label: 'Detalle', render: s => `<span class="muted text-xs">Monto ${s.monto_puntos} · Fecha ${s.fecha_puntos} · Texto ${s.texto_puntos} · ${s.dias_diferencia} día(s)</span>` },
                {
                  label: 'Acciones',
                  render: s => renderActionBtn({ icon: 'confirm', title: 'Conciliar con este movimiento', variant: 'primary', attrs: { 'data-conciliar-sug': `${s.movimiento.entidad_tipo}:${s.movimiento.entidad_id}` } }),
                },
              ],
            });
            el.querySelectorAll('[data-conciliar-sug]').forEach(b => b.addEventListener('click', async () => {
              const [entidad_tipo, entidad_id] = b.dataset.conciliarSug.split(':');
              try {
                const montoParcial = el.querySelector('#sug-monto-parcial').value;
                await api(`/api/tesoreria/conciliacion/${extractoId}/conciliar`, {
                  method: 'POST',
                  body: JSON.stringify({
                    entidad_tipo,
                    entidad_id: Number(entidad_id),
                    monto_parcial: montoParcial ? Number(montoParcial) : undefined,
                  }),
                });
                cleanup();
                toast('Movimiento conciliado');
                render();
              } catch (err) { toast(err.message, true); }
            }));
          },
        });
      } catch (err) { toast(err.message, true); }
    }));
  }

  await render();
}

export async function renderCierresYMonedasView() {
  const root = document.getElementById('app-view');
  const year = new Date().getFullYear();

  async function render() {
    const [cierres, cotizaciones, cuadre, cierresMensuales] = await Promise.all([
      api('/api/contabilidad/cierres'),
      api('/api/fiscal/cotizaciones'),
      api('/api/tesoreria/imputaciones/cuadre').catch(() => null),
      api('/api/contabilidad/cierres-mensuales').catch(() => []),
    ]);

    mountPageView(root, {
      title: 'Cierres',
      subtitle: 'Refundición de cuentas de resultado, bloqueo de períodos cerrados, cuadre de cuentas corrientes y cotizaciones.',
      bodyHtml: `
      ${cuadre ? `
        <div class="card mb-md">
          <div class="card-header"><h2>Cuadre Contable y Antigüedad de Saldos</h2></div>
          <div id="cierres-cuadre-table"></div>
        </div>
      ` : ''}

      <div class="sx-da7c1b">
        <div class="card">
          <div class="card-header"><h2>Cierre de Ejercicio</h2></div>
          <form id="form-cierre-ej" class="form-grid mb-md">
            <label><span>Desde *</span><input type="date" name="fecha_desde" required value="${year}-01-01" /></label>
            <label><span>Hasta *</span><input type="date" name="fecha_hasta" required value="${year}-12-31" /></label>
            <label class="full"><span>Descripción</span><input type="text" name="descripcion" placeholder="Ejercicio Fiscal ${year}" /></label>
            <div class="full sx-9c6869">
              <button type="button" class="btn" id="btn-preview-cierre">Previsualizar Resultado</button>
              <button type="submit" class="btn btn-primary">Cerrar Período y Refundir</button>
            </div>
          </form>
          <div id="cierre-preview-box" class="mb-md"></div>
          <div id="cierres-hist-table"></div>
        </div>

        <div class="card">
          <div class="card-header"><h2>Cierres Mensuales</h2></div>
          <form id="form-cierre-mes" class="form-grid mb-md">
            <label><span>Período *</span><input type="month" name="periodo" required value="${year}-${String(new Date().getMonth() + 1).padStart(2, '0')}" /></label>
            <label><span>Descripción</span><input type="text" name="descripcion" placeholder="Cierre mensual" /></label>
            <div class="self-end"><button type="submit" class="btn btn-primary">Cerrar mes</button></div>
          </form>
          <div id="cierres-mensuales-table"></div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2>Cotizaciones Multimoneda</h2>
              <span class="muted text-sm">Click en una celda para editar o completá la fila inferior para cargar una cotización.</span>
            </div>
          </div>
          <div id="cotiz-sheet-host"></div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2>Estados Contables (§26)</h2>
              <span class="muted text-sm">Flujo de efectivo (método directo, clasificado por contraparte) y cambios en el patrimonio, sobre el mayor del período.</span>
            </div>
          </div>
          <form id="form-eecc" class="form-grid mb-md">
            <label><span>Desde *</span><input type="date" name="desde" required value="${year}-01-01" /></label>
            <label><span>Hasta *</span><input type="date" name="hasta" required value="${year}-12-31" /></label>
            <div class="full sx-9c6869">
              <button type="button" class="btn" id="btn-eecc-flujo">Flujo de efectivo</button>
              <button type="button" class="btn" id="btn-eecc-patrimonio">Cambios en el patrimonio</button>
            </div>
          </form>
          <div id="eecc-resultado"></div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2>Calendario Fiscal (§32)</h2>
              <span class="muted text-sm">Vencimientos por terminación de CUIT, cargados por año (se renuevan cada año por RG). Los próximos 7 días aparecen como alerta en el estado operativo.</span>
            </div>
          </div>
          <form id="form-cal-fiscal" class="form-grid mb-md">
            <label><span>Año *</span><input type="number" name="anio" required min="2000" max="2100" value="${year}" /></label>
            <label><span>Impuesto *</span><input type="text" name="impuesto" required placeholder="Ej. IVA" /></label>
            <label><span>Terminación CUIT *</span><select name="terminacion_cuit" required>${[0,1,2,3,4,5,6,7,8,9].map((d) => `<option value="${d}">${d}</option>`).join('')}</select></label>
            <label><span>Día de vencimiento *</span><input type="number" name="dia_vencimiento" required min="1" max="31" /></label>
            <label><span>Descripción</span><input type="text" name="descripcion" placeholder="Ej. F.2002 mensual" /></label>
            <div class="self-end"><button type="submit" class="btn btn-primary">Guardar vencimiento</button></div>
          </form>
          <div id="calfisc-lista"></div>
        </div>
      </div>
    `,
    });

    if (cuadre) {
      renderDataTable(root.querySelector('#cierres-cuadre-table'), {
        rows: [
          { label: 'Clientes', d: cuadre.clientes },
          { label: 'Proveedores', d: cuadre.proveedores },
        ],
        selectable: false,
        sortable: false,
        paginate: false,
        columns: [
          { label: 'Rubro', render: ({ label }) => `<strong>${esc(label)}</strong>` },
          { label: 'Saldo Balance', align: 'right', render: ({ d }) => fmtMoney(d.saldo_contable) },
          { label: 'Pend. Facturas', align: 'right', render: ({ d }) => fmtMoney(d.pendiente_facturas) },
          { label: 'Anticipos', align: 'right', render: ({ d }) => fmtMoney(d.anticipos_sin_imputar) },
          { label: 'Saldo Operativo', align: 'right', render: ({ d }) => `<strong>${fmtMoney(d.saldo_operativo)}</strong>` },
          { label: 'Diferencia', align: 'right', render: ({ d }) => fmtMoney(d.diferencia) },
          { label: 'Estado', render: ({ d }) => `<span class="badge ${d.cuadrado ? 'badge-ok' : 'badge-warn'}">${d.cuadrado ? 'Cuadrado' : 'Desfasado'}</span>` },
          { label: 'A vencer', align: 'right', render: ({ d }) => fmtMoney(d.aging.corriente) },
          { label: '1-30d', align: 'right', render: ({ d }) => fmtMoney(d.aging.d1_30) },
          { label: '31-60d', align: 'right', render: ({ d }) => fmtMoney(d.aging.d31_60) },
          { label: '61-90d', align: 'right', render: ({ d }) => fmtMoney(d.aging.d61_90) },
          { label: '+90d', align: 'right', render: ({ d }) => fmtMoney(d.aging.mas_90) },
        ],
      });
    }

    renderDataTable(root.querySelector('#cierres-hist-table'), {
      rows: cierres,
      selectable: false,
      paginate: false,
      emptyText: 'Sin cierres registrados.',
      columns: [
        { label: 'Período', render: c => `${fmtDate(c.fecha_desde)} → ${fmtDate(c.fecha_hasta)}` },
        { label: 'Descripción', render: c => esc(c.descripcion) },
        { label: 'Resultado', align: 'right', render: c => `<strong>${fmtMoney(c.resultado_neto)}</strong>` },
        { label: 'Asiento', render: c => `<code>${esc(c.asiento_numero || '-')}</code>` },
        { label: 'Estado', render: c => `<span class="badge ${c.estado === ESTADOS_CIERRE_EJERCICIO.CERRADO ? 'badge-ok' : 'badge-muted'}">${esc(c.estado)}</span>` },
        { label: 'Acciones', render: c => c.estado === ESTADOS_CIERRE_EJERCICIO.CERRADO ? renderActionBtn({ icon: 'history', title: 'Reabrir período', attrs: { 'data-reabrir': c.id } }) : '-' },
      ],
    });

    renderDataTable(root.querySelector('#cierres-mensuales-table'), {
      rows: cierresMensuales,
      selectable: false,
      paginate: false,
      emptyText: 'Sin cierres mensuales registrados.',
      columns: [
        { label: 'Período', render: c => `<code>${esc(c.periodo)}</code>` },
        { label: 'Descripción', render: c => esc(c.descripcion || '-') },
        { label: 'Estado', render: c => `<span class="badge ${c.estado === ESTADOS_CIERRE_EJERCICIO.CERRADO ? 'badge-ok' : 'badge-muted'}">${esc(c.estado)}</span>` },
        { label: 'Acciones', render: c => c.estado === ESTADOS_CIERRE_EJERCICIO.CERRADO ? renderActionBtn({ icon: 'history', title: 'Reabrir mes', attrs: { 'data-reabrir-mes': c.id } }) : '-' },
      ],
    });
    const dibujarCalFiscal = async () => {
      const host = root.querySelector('#calfisc-lista');
      if (!host) return;
      const proximos = await api('/api/fiscal/vencimientos/proximos?dias=30').catch(() => []);
      renderDataTable(host, {
        rows: proximos || [],
        selectable: false,
        paginate: false,
        emptyText: 'Sin vencimientos próximos para el CUIT configurado (cargá la tabla anual y el CUIT de la empresa).',
        columns: [
          { label: 'Fecha', render: r => fmtDate(r.fecha) },
          { label: 'Impuesto', render: r => esc(r.impuesto) },
          { label: 'Detalle', render: r => esc(r.descripcion || '—') },
          { label: 'En', align: 'right', render: r => `${esc(String(r.dias))} día(s)` },
        ],
      });
    };
    dibujarCalFiscal();
    root.querySelector('#form-cal-fiscal')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('/api/fiscal/vencimientos', {
          method: 'POST',
          body: JSON.stringify({
            anio: Number(fd.get('anio')),
            impuesto: fd.get('impuesto'),
            terminacion_cuit: Number(fd.get('terminacion_cuit')),
            dia_vencimiento: Number(fd.get('dia_vencimiento')),
            descripcion: fd.get('descripcion') || '',
          }),
        });
        toast('Vencimiento fiscal guardado');
        e.target.reset();
        const anioInput = e.target.querySelector('[name="anio"]');
        if (anioInput) anioInput.value = year;
        await dibujarCalFiscal();
      } catch (err) { toast(err.message, true); }
    });

    const pintarEECC = (filas, columnas) => {
      renderDataTable(root.querySelector('#eecc-resultado'), {
        rows: filas,
        selectable: false,
        paginate: false,
        emptyText: 'Sin movimientos en el período.',
        columns,
      });
    };
    root.querySelector('#btn-eecc-flujo')?.addEventListener('click', async () => {
      const fd = new FormData(root.querySelector('#form-eecc'));
      try {
        const efe = await api(`/api/contabilidad/eecc/flujo-efectivo?desde=${fd.get('desde')}&hasta=${fd.get('hasta')}`);
        const fila = (label, importe) => ({ label, importe });
        pintarEECC([
          fila('Saldo inicial de efectivo', efe.saldo_inicial),
          fila('Operativo: entradas', efe.actividades.operativo.entradas),
          fila('Operativo: salidas', -efe.actividades.operativo.salidas),
          fila('Inversión: entradas', efe.actividades.inversion.entradas),
          fila('Inversión: salidas', -efe.actividades.inversion.salidas),
          fila('Financiación: entradas', efe.actividades.financiacion.entradas),
          fila('Financiación: salidas', -efe.actividades.financiacion.salidas),
          fila('Flujo neto del período', efe.flujo_neto),
          fila('Saldo final de efectivo', efe.saldo_final),
          fila(efe.cuadra ? 'Concilia con caja y bancos ✓' : 'No concilia con el mayor ✗', 0),
        ], [
          { label: 'Concepto', render: r => esc(r.label) },
          { label: 'Importe', align: 'right', render: r => `<strong>${fmtMoney(r.importe)}</strong>` },
        ]);
      } catch (err) { toast(err.message, true); }
    });
    root.querySelector('#btn-eecc-patrimonio')?.addEventListener('click', async () => {
      const fd = new FormData(root.querySelector('#form-eecc'));
      try {
        const ec = await api(`/api/contabilidad/eecc/cambios-patrimonio?desde=${fd.get('desde')}&hasta=${fd.get('hasta')}`);
        pintarEECC([
          ...(ec.cuentas || []).map((c) => ({
            label: `${c.codigo} ${c.nombre}`,
            inicial: c.saldo_inicial, aumentos: c.aumentos, disminuciones: c.disminuciones, final: c.saldo_final,
          })),
          { label: 'Resultado del período', inicial: '', aumentos: '', disminuciones: '', final: ec.resultado_periodo },
          { label: 'TOTALES', inicial: ec.totales.saldo_inicial, aumentos: ec.totales.aumentos, disminuciones: ec.totales.disminuciones, final: ec.totales.saldo_final },
        ], [
          { label: 'Cuenta patrimonial', render: r => esc(r.label) },
          { label: 'Saldo inicial', align: 'right', render: r => r.inicial === '' ? '—' : fmtMoney(r.inicial) },
          { label: 'Aumentos', align: 'right', render: r => r.aumentos === '' ? '—' : fmtMoney(r.aumentos) },
          { label: 'Disminuciones', align: 'right', render: r => r.disminuciones === '' ? '—' : fmtMoney(r.disminuciones) },
          { label: 'Saldo final', align: 'right', render: r => `<strong>${fmtMoney(r.final)}</strong>` },
        ]);
      } catch (err) { toast(err.message, true); }
    });

    root.querySelector('#form-cierre-mes')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api('/api/contabilidad/cierres-mensuales', {
          method: 'POST',
          body: JSON.stringify({ periodo: fd.get('periodo'), descripcion: fd.get('descripcion') }),
        });
        toast('Mes cerrado');
        render();
      } catch (err) { toast(err.message, true); }
    });
    root.querySelectorAll('[data-reabrir-mes]').forEach(btn => btn.addEventListener('click', async () => {
      if (!(await showConfirmModal('¿Reabrir este mes?'))) return;
      try {
        await api(`/api/contabilidad/cierres-mensuales/${btn.dataset.reabrirMes}/reabrir`, { method: 'POST', body: '{}' });
        toast('Mes reabierto');
        render();
      } catch (err) { toast(err.message, true); }
    }));

    root.querySelector('#btn-preview-cierre')?.addEventListener('click', async () => {
      const form = root.querySelector('#form-cierre-ej');
      const fd = new FormData(form);
      try {
        const prev = await api(`/api/contabilidad/cierres/preview?fecha_desde=${fd.get('fecha_desde')}&fecha_hasta=${fd.get('fecha_hasta')}`);
        root.querySelector('#cierre-preview-box').innerHTML = `
          <div class="kpis">
            <div class="kpi-card"><span class="kpi-label">Ingresos</span><strong class="kpi-value">${fmtMoney(prev.total_ingresos)}</strong></div>
            <div class="kpi-card"><span class="kpi-label">Egresos</span><strong class="kpi-value">${fmtMoney(prev.total_egresos)}</strong></div>
            <div class="kpi-card"><span class="kpi-label">Resultado Neto</span><strong class="kpi-value accent">${fmtMoney(prev.resultado_neto)}</strong></div>
          </div>
        `;
      } catch (err) { toast(err.message, true); }
    });

    root.querySelector('#form-cierre-ej')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!(await showConfirmModal('¿Cerrar el período y generar el asiento de refundición?'))) return;
      const fd = new FormData(e.target);
      try {
        await api('/api/contabilidad/cierres', {
          method: 'POST',
          body: JSON.stringify({
            fecha_desde: fd.get('fecha_desde'),
            fecha_hasta: fd.get('fecha_hasta'),
            descripcion: fd.get('descripcion'),
          }),
        });
        toast('Período cerrado y refundido');
        render();
      } catch (err) { toast(err.message, true); }
    });

    root.querySelectorAll('[data-reabrir]').forEach(btn => btn.addEventListener('click', async () => {
      if (!(await showConfirmModal('¿Reabrir este ejercicio y eliminar su asiento de refundición?'))) return;
      try {
        await api(`/api/contabilidad/cierres/${btn.dataset.reabrir}/reabrir`, { method: 'POST', body: '{}' });
        toast('Período reabierto');
        render();
      } catch (err) { toast(err.message, true); }
    }));

    renderSpreadsheetTable(root.querySelector('#cotiz-sheet-host'), {
      rows: cotizaciones,
      emptyText: 'Sin cotizaciones cargadas.',
      compact: true,
      defaultNewRow: () => ({
        fecha: new Date().toISOString().slice(0, 10),
        moneda: 'USD',
        cotizacion: '',
        fuente: 'manual',
      }),
      onCreateRow: async ({ row }) => {
        if (!row.fecha || !(Number(row.cotizacion) > 0)) return false;
        try {
          await api('/api/fiscal/cotizaciones', {
            method: 'POST',
            body: JSON.stringify({
              moneda: row.moneda || 'USD',
              fecha: row.fecha,
              cotizacion: Number(row.cotizacion),
            }),
          });
          toast('Cotización guardada');
          refreshKPIs();
          await render();
          return false;
        } catch (err) {
          toast(err.message, true);
          throw err;
        }
      },
      columns: [
        {
          key: 'fecha',
          label: 'Fecha',
          type: 'date',
          render: c => fmtDate(c.fecha),
        },
        {
          key: 'moneda',
          label: 'Moneda',
          type: 'select',
          options: [
            { value: 'USD', label: 'USD — Dólar' },
            { value: 'EUR', label: 'EUR — Euro' },
          ],
          render: c => `${esc(c.moneda || 'USD')}`,
        },
        {
          key: 'cotizacion',
          label: 'Cotización ARS',
          type: 'number',
          step: 0.01,
          min: 0.01,
          align: 'right',
          parse: v => Number(v) || 0,
          render: c => (Number(c.cotizacion) > 0 ? fmtMoney(c.cotizacion) : '<span class="muted">Ej: 1050.00</span>'),
        },
        {
          key: 'fuente',
          label: 'Fuente',
          editable: () => false,
          render: c => esc(c.fuente || 'manual'),
        },
      ],
      onCellChange: async ({ row, key, value }) => {
        try {
          await api('/api/fiscal/cotizaciones', {
            method: 'POST',
            body: JSON.stringify({
              moneda: key === 'moneda' ? value : row.moneda,
              fecha: key === 'fecha' ? value : row.fecha,
              cotizacion: key === 'cotizacion' ? Number(value) : Number(row.cotizacion),
            }),
          });
          toast('Cotización actualizada');
          refreshKPIs();
        } catch (err) {
          toast(err.message, true);
          throw err;
        }
      },
    });
  }

  await render();
}
