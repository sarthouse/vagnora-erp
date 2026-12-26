import { api, toast } from '../../../lib/api.js';
import { ESTADOS_COBRO, ESTADOS_PAGO, ORIGENES_CHEQUE, TIPOS_PLAN_CUENTA, TIPOS_CUENTA_TESORERIA } from '../../../lib/ssotConstants.js';
import { JURISDICCIONES_AR } from '../../../lib/jurisdicciones.js';

const TIPOS_CUENTA_TESORERIA_LABELS = {
  [TIPOS_CUENTA_TESORERIA.EFECTIVO]: 'Efectivo',
  [TIPOS_CUENTA_TESORERIA.CAJA]: 'Caja',
  [TIPOS_CUENTA_TESORERIA.BANCO]: 'Banco',
  [TIPOS_CUENTA_TESORERIA.BILLETERA]: 'Billetera virtual',
  [TIPOS_CUENTA_TESORERIA.CHEQUE]: 'Cheque',
  [TIPOS_CUENTA_TESORERIA.DIGITAL]: 'Digital',
  [TIPOS_CUENTA_TESORERIA.OTRO]: 'Otra',
};
import { esc, fmtMoney, fmtDate, badgeForEstado, renderPuntoVentaOptions, bindPuntoVentaSeq, bindNumeroPadding, getMetodosForCuenta, filterVisibleDocs, renderDocEstadoBadges, buildArchivarBulkActions, renderActionBtn } from '../../../lib/format.js';
import { renderMetaPanel } from '../../../lib/metaPanel.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { navigate } from '../../../router.js';
import {
  mountDetailView,
  mountPageView,
  renderDataTable,
  renderSpreadsheetTable,
  showConfirmModal,
  createModal,
} from '../../../lib/engine/index.js';

function renderTesoreriaEstadoAsientoCell(doc) {
  const est = doc.estado || 'Confirmado';
  const cls = est === 'Anulado' ? 'badge-cancelado' : est === 'Borrador' ? 'badge-warn' : 'badge-ok';
  return `
    <span class="badge ${cls}">${esc(est)}</span>
    ${doc.asiento_id
      ? `<a href="/contabilidad/asientos/${doc.asiento_id}" data-link class="badge badge-muted" title="Ver asiento">Asiento ${esc(doc.asiento_numero || '')}${est === 'Anulado' ? ' (Rev.)' : ''}</a>`
      : ''}
  `;
}

function renderTesoreriaRowActions(doc, tipo) {
  const est = doc.estado || 'Confirmado';
  const isPago = tipo === 'pago';
  const printAttr = isPago ? 'data-print-pago' : 'data-print-cobro';
  const metaAttr = isPago ? 'data-meta-pago' : 'data-meta-cobro';
  const confAttr = isPago ? 'data-conf-pago' : 'data-conf-cobro';
  const anulAttr = isPago ? 'data-anul-pago' : 'data-anul-cobro';
  const delAttr = isPago ? 'data-del-pago' : 'data-del-cobro';
  return `
    <div class="actions">
      ${renderActionBtn({ icon: 'pdf', title: 'Imprimir comprobante PDF', attrs: { [printAttr]: doc.id } })}
      ${renderActionBtn({ icon: 'history', title: 'Notas y adjuntos', attrs: { [metaAttr]: doc.id } })}
      ${est === 'Borrador' ? renderActionBtn({ icon: 'confirm', title: 'Confirmar', variant: 'primary', attrs: { [confAttr]: doc.id } }) : ''}
      ${est === 'Confirmado' ? renderActionBtn({ icon: 'cancel', title: 'Anular', attrs: { [anulAttr]: doc.id } }) : ''}
      ${est === 'Borrador' ? renderActionBtn({ icon: 'delete', title: 'Eliminar', variant: 'danger', attrs: { [delAttr]: doc.id } }) : ''}
    </div>
  `;
}

export async function renderTesoreriaView() {
  const root = document.getElementById('app-view');

  const loadAndRender = async () => {
    const [op, cuentas, cobros, pagos, cheques, asientos] = await Promise.all([
      api('/api/tesoreria/flujo-operativo').catch(() => ({})),
      api('/api/tesoreria/cuentas').catch(() => []),
      api('/api/tesoreria/cobros').catch(() => []),
      api('/api/tesoreria/pagos').catch(() => []),
      api('/api/tesoreria/cheques').catch(() => []),
      api('/api/tesoreria/asientos?limit=100').catch(() => []),
    ]);

    const movsInternos = (asientos || []).filter(a => ['apertura_cuenta', 'ajuste_saldo', 'transferencia'].includes(a.tipo_origen));
    const enCartera = cheques.filter(c => c.origen === ORIGENES_CHEQUE.TERCEROS && c.estado === 'En Cartera');

    const cuentasTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Cuentas de Tesorería</h2>
            <span class="muted text-sm">Saldos actuales conciliados por partida doble.</span>
          </div>
          <a href="/tesoreria/cuentas" data-link class="btn btn-sm">Administrar Cuentas</a>
        </div>
        <div id="tes-cuentas-table"></div>
      </div>
    `;

    const cobrosTabHtml = `
      <div class="ve-detail-grid" id="tes-cobro-grid">
        <div class="card ve-detail-main">
          <div class="card-header">
            <div>
              <h2>Cobros</h2>
              <span class="muted text-sm">Recibos de cobro a clientes e ingresos de tesorería.</span>
            </div>
            <a href="/tesoreria/cobros/nuevo" data-link class="btn btn-sm btn-primary">+ Nuevo Cobro</a>
          </div>
          <div id="tes-cobros-table"></div>
        </div>
        <aside class="ve-detail-sidebar" id="tes-cobro-meta" hidden></aside>
      </div>
    `;

    const pagosTabHtml = `
      <div class="ve-detail-grid" id="tes-pago-grid">
        <div class="card ve-detail-main">
          <div class="card-header">
            <div>
              <h2>Pagos</h2>
              <span class="muted text-sm">Órdenes de pago a proveedores, talleres y gastos operativos.</span>
            </div>
            <a href="/tesoreria/pagos/nuevo" data-link class="btn btn-sm btn-primary">+ Nuevo Pago</a>
          </div>
          <div id="tes-pagos-table"></div>
        </div>
        <aside class="ve-detail-sidebar" id="tes-pago-meta" hidden></aside>
      </div>
    `;

    mountPageView(root, {
      title: 'Tesorería',
      subtitle: 'Cuentas, recibos de cobro y órdenes de pago.',
      actions: [
        { label: '+ Nuevo Pago', href: '/tesoreria/pagos/nuevo' },
        { label: '+ Nuevo Cobro', href: '/tesoreria/cobros/nuevo', primary: true },
      ],
      kpis: [
        { label: 'Caja Disponible', value: fmtMoney(op.caja_disponible ?? 0), tone: 'ok', href: '/tesoreria/cuentas' },
        { label: 'Por Cobrar', value: fmtMoney(op.cuentas_por_cobrar ?? 0), href: '/ventas' },
        { label: 'Por Pagar', value: fmtMoney(op.cuentas_por_pagar ?? 0), tone: (op.cuentas_por_pagar ?? 0) > 0 ? 'danger' : 'default', href: '/compras' },
        { label: 'Posición Neta', value: fmtMoney(op.posicion_neta_proyectada ?? 0), href: '/tesoreria/flujo-caja' },
        { label: 'Cheques en Cartera', value: fmtMoney(enCartera.reduce((s, c) => s + Number(c.monto || 0), 0)), hint: `${enCartera.length} cheque(s)`, href: '/tesoreria/cheques' },
      ],
      tabs: [
        {
          id: 'cuentas',
          label: 'Cuentas',
          badge: cuentas.length,
          html: cuentasTabHtml,
          onMount: (panelEl) => {
            renderDataTable(panelEl.querySelector('#tes-cuentas-table'), {
              rows: cuentas,
              selectable: false,
              emptyText: 'No hay cuentas de tesorería configuradas.',
              columns: [
                { label: 'Cuenta', render: c => `${esc(c.nombre)}` },
                { label: 'Tipo', render: c => `<span class="badge badge-muted">${esc(TIPOS_CUENTA_TESORERIA_LABELS[c.tipo] || c.tipo)}</span>` },
                { label: 'Moneda', render: c => esc(c.moneda || 'ARS') },
                { label: 'Cuenta Contable', render: c => {
                  const cod = c.plan_cuenta_codigo || c.plan_cuenta_codigo_efectivo || '';
                  const nom = c.plan_cuenta_nombre || c.plan_cuenta_nombre_efectivo || '';
                  return cod ? `<code>${esc(cod)}</code> ${esc(nom)}` : '-';
                } },
                {
                  label: 'Saldo Actual',
                  align: 'right',
                  render: c => `<strong class="${Number(c.saldo_actual) >= 0 ? 'text-primary' : 'text-accent'}">${fmtMoney(c.saldo_actual)}</strong>`,
                  sum: rows => `<strong>${fmtMoney(rows.reduce((s, r) => s + (Number(r.saldo_actual) || 0), 0))}</strong>`,
                },
                {
                  label: 'Estado',
                  render: c => `<span class="badge ${c.activa !== 0 ? 'badge-ok' : 'badge-muted'}">${c.activa !== 0 ? 'Activa' : 'Inactiva'}</span>`,
                },
              ],
            });
          },
        },
        {
          id: 'cobros',
          label: 'Cobros',
          badge: cobros.length,
          html: cobrosTabHtml,
          onMount: (panelEl) => {
            renderDataTable(panelEl.querySelector('#tes-cobros-table'), {
              rows: cobros,
              emptyText: 'Sin cobros registrados.',
              exportFilename: `cobros_${new Date().toISOString().slice(0, 10)}.csv`,
              columns: [
                { label: 'Fecha', render: c => esc(c.fecha) },
                { label: 'Comprobante', render: c => `${esc(c.numero || '#' + c.id)}` },
                { label: 'Cuenta', render: c => esc(c.cuenta_nombre || '-') },
                {
                  label: 'Cliente / Contraparte',
                  render: c => (c.cliente_id || c.contacto_id)
                    ? `<a href="/contactos/${c.cliente_id || c.contacto_id}" data-link class="link-primary">${esc(c.cliente_nombre || c.contacto_nombre || '-')}</a>`
                    : esc(c.proveedor_nombre || '-'),
                },
                {
                  label: 'Concepto',
                  render: c => {
                    const textoMp = `${c.concepto || ''} ${c.observaciones || ''}`;
                    const refMp = /Mercado Pago|Pago MP/i.test(textoMp);
                    return `${esc(c.concepto || '-')}${refMp ? ` · <a href="/mercadopago" data-link class="link-primary">Mercado Pago</a>` : ''}`;
                  },
                },
                { label: 'Método', render: c => esc(c.metodo) },
                { label: 'Estado / Asiento', render: c => renderTesoreriaEstadoAsientoCell(c) },
                {
                  label: 'Monto',
                  align: 'right',
                  render: c => `<strong class="text-success">${fmtMoney(c.monto)}</strong>`,
                  sum: rows => `<strong>${fmtMoney(rows.reduce((s, r) => s + (Number(r.monto) || 0), 0))}</strong>`,
                },
                {
                  label: 'Acciones',
                  render: c => renderTesoreriaRowActions(c, 'cobro'),
                },
              ],
            });

            panelEl.querySelectorAll('[data-print-cobro]').forEach(btn => btn.addEventListener('click', async () => {
              try {
                const data = await api(`/api/tesoreria/cobros/${btn.dataset.printCobro}`);
                await openPdfFromGetEndpoint(`/api/print/cobro/${btn.dataset.printCobro}/pdf`);
              } catch (err) { toast(err.message, true); }
            }));

            panelEl.querySelectorAll('[data-meta-cobro]').forEach(btn => btn.addEventListener('click', () => {
              const c = cobros.find(x => String(x.id) === String(btn.dataset.metaCobro));
              const grid = panelEl.querySelector('#tes-cobro-grid');
              const metaEl = panelEl.querySelector('#tes-cobro-meta');
              grid?.classList.add('has-sidebar');
              if (metaEl) metaEl.hidden = false;
              renderMetaPanel(metaEl, {
                entidadTipo: 'cobro',
                entidadId: btn.dataset.metaCobro,
                titulo: `Cobro ${c?.numero || '#' + btn.dataset.metaCobro}`,
                record: c || null,
                compacto: true,
                onClose: () => {
                  grid?.classList.remove('has-sidebar');
                  if (metaEl) metaEl.hidden = true;
                },
              });
            }));

            panelEl.querySelectorAll('[data-conf-cobro]').forEach(btn => btn.addEventListener('click', async () => {
              if (!(await showConfirmModal('¿Confirmar este cobro? Se generará el asiento contable y se actualizarán los saldos.'))) return;
              try {
                await api(`/api/tesoreria/cobros/${btn.dataset.confCobro}/confirmar`, { method: 'POST' });
                toast('Cobro confirmado');
                await loadAndRender();
              } catch (err) { toast(err.message, true); }
            }));

            panelEl.querySelectorAll('[data-anul-cobro]').forEach(btn => btn.addEventListener('click', async () => {
              if (!(await showConfirmModal('¿Anular este cobro? Se revertirán su asiento contable e imputaciones y se recalculará el saldo de la cuenta.'))) return;
              try {
                await api(`/api/tesoreria/cobros/${btn.dataset.anulCobro}/anular`, { method: 'POST' });
                toast('Cobro anulado');
                await loadAndRender();
              } catch (err) { toast(err.message, true); }
            }));

            panelEl.querySelectorAll('[data-del-cobro]').forEach(btn => btn.addEventListener('click', async () => {
              if (!(await showConfirmModal('¿Eliminar este cobro en borrador?'))) return;
              try {
                await api(`/api/tesoreria/cobros/${btn.dataset.delCobro}`, { method: 'DELETE' });
                toast('Cobro eliminado');
                await loadAndRender();
              } catch (err) { toast(err.message, true); }
            }));
          },
        },
        {
          id: 'pagos',
          label: 'Órdenes de Pago',
          badge: pagos.length,
          html: pagosTabHtml,
          onMount: (panelEl) => {
            renderDataTable(panelEl.querySelector('#tes-pagos-table'), {
              rows: pagos,
              emptyText: 'Sin pagos registrados.',
              exportFilename: `pagos_${new Date().toISOString().slice(0, 10)}.csv`,
              columns: [
                { label: 'Fecha', render: p => esc(p.fecha) },
                { label: 'Comprobante', render: p => `${esc(p.numero || '#' + p.id)}` },
                { label: 'Cuenta', render: p => esc(p.cuenta_nombre || '-') },
                {
                  label: 'Proveedor / Categoría',
                  render: p => (p.proveedor_id || p.contacto_id)
                    ? `<a href="/contactos/${p.proveedor_id || p.contacto_id}" data-link class="link-primary">${esc(p.proveedor_nombre || p.contacto_nombre || '-')}</a>`
                    : esc(p.categoria_gasto || '-'),
                },
                { label: 'Concepto', render: p => esc(p.concepto || '-') },
                { label: 'Método', render: p => esc(p.metodo) },
                { label: 'Estado / Asiento', render: p => renderTesoreriaEstadoAsientoCell(p) },
                {
                  label: 'Monto',
                  align: 'right',
                  render: p => `<strong class="text-accent">${fmtMoney(p.monto)}</strong>`,
                  sum: rows => `<strong>${fmtMoney(rows.reduce((s, r) => s + (Number(r.monto) || 0), 0))}</strong>`,
                },
                {
                  label: 'Acciones',
                  render: p => renderTesoreriaRowActions(p, 'pago'),
                },
              ],
            });

            panelEl.querySelectorAll('[data-print-pago]').forEach(btn => btn.addEventListener('click', async () => {
              try {
                const data = await api(`/api/tesoreria/pagos/${btn.dataset.printPago}`);
                await openPdfFromGetEndpoint(`/api/print/pago/${btn.dataset.printPago}/pdf`);
              } catch (err) { toast(err.message, true); }
            }));

            panelEl.querySelectorAll('[data-meta-pago]').forEach(btn => btn.addEventListener('click', () => {
              const p = pagos.find(x => String(x.id) === String(btn.dataset.metaPago));
              const grid = panelEl.querySelector('#tes-pago-grid');
              const metaEl = panelEl.querySelector('#tes-pago-meta');
              grid?.classList.add('has-sidebar');
              if (metaEl) metaEl.hidden = false;
              renderMetaPanel(metaEl, {
                entidadTipo: 'pago',
                entidadId: btn.dataset.metaPago,
                titulo: `Pago ${p?.numero || '#' + btn.dataset.metaPago}`,
                record: p || null,
                compacto: true,
                onClose: () => {
                  grid?.classList.remove('has-sidebar');
                  if (metaEl) metaEl.hidden = true;
                },
              });
            }));

            panelEl.querySelectorAll('[data-conf-pago]').forEach(btn => btn.addEventListener('click', async () => {
              if (!(await showConfirmModal('¿Confirmar este pago? Se generará el asiento contable y se actualizarán los saldos.'))) return;
              try {
                await api(`/api/tesoreria/pagos/${btn.dataset.confPago}/confirmar`, { method: 'POST' });
                toast('Pago confirmado');
                await loadAndRender();
              } catch (err) { toast(err.message, true); }
            }));

            panelEl.querySelectorAll('[data-anul-pago]').forEach(btn => btn.addEventListener('click', async () => {
              if (!(await showConfirmModal('¿Anular este pago? Se revertirán su asiento contable e imputaciones y se recalculará el saldo de la cuenta.'))) return;
              try {
                await api(`/api/tesoreria/pagos/${btn.dataset.anulPago}/anular`, { method: 'POST' });
                toast('Pago anulado');
                await loadAndRender();
              } catch (err) { toast(err.message, true); }
            }));

            panelEl.querySelectorAll('[data-del-pago]').forEach(btn => btn.addEventListener('click', async () => {
              if (!(await showConfirmModal('¿Eliminar este pago en borrador?'))) return;
              try {
                await api(`/api/tesoreria/pagos/${btn.dataset.delPago}`, { method: 'DELETE' });
                toast('Pago eliminado');
                await loadAndRender();
              } catch (err) { toast(err.message, true); }
            }));
          },
        },
        {
          id: 'cartera',
          label: 'Cartera',
          html: `
            <div class="card">
              <div class="card-header">
                <div>
                  <h2>Cartera y cobranza</h2>
                  <span class="muted text-sm">Saldos por contacto con antigüedad de facturas pendientes y promesas de pago.</span>
                </div>
                <div class="pill-group">
                  <button type="button" class="pill active" data-cartera-dom="ventas">Clientes</button>
                  <button type="button" class="pill" data-cartera-dom="compras">Proveedores</button>
                </div>
              </div>
              <div id="tes-cartera-table"></div>
            </div>
            <div class="card mt-md">
              <div class="card-header">
                <div>
                  <h2>Cobranza automática</h2>
                  <span class="muted text-sm">Recordatorios a clientes con deuda vencida (SMS/email según canales habilitados en Proveedores transaccionales), escalonados por mora. Una promesa de pago vigente pausa los avisos.</span>
                </div>
                <div class="actions"><button type="button" class="btn btn-sm btn-primary" id="tes-cobranza-procesar">Enviar recordatorios ahora</button></div>
              </div>
              <div id="tes-cobranza-vencida"></div>
              <h3 class="mt-md">Gestiones recientes</h3>
              <div id="tes-cobranza-gestiones"></div>
            </div>
          `,
          onMount: (panelEl) => {
            let dominioCartera = 'ventas';
            const cargarCartera = async () => {
              try {
                const filas = await api(`/api/tesoreria/cartera?dominio=${dominioCartera}`);
                panelEl.querySelectorAll('[data-cartera-dom]').forEach(b => b.classList.toggle('active', b.dataset.carteraDom === dominioCartera));
                renderDataTable(panelEl.querySelector('#tes-cartera-table'), {
                  rows: filas,
                  emptyText: 'Sin saldos pendientes.',
                  exportFilename: `cartera_${dominioCartera}.csv`,
                  columns: [
                    { label: 'Contacto', render: r => `<a href="/contactos/${r.contacto_id}" data-link class="link-primary">${esc(r.contacto_nombre || '-')}</a>` },
                    { label: 'Saldo', align: 'right', render: r => `<strong>${fmtMoney(r.saldo)}</strong>`, sum: rows => `<strong>${fmtMoney(rows.reduce((s, x) => s + Number(x.saldo || 0), 0))}</strong>` },
                    { label: 'Corriente', align: 'right', render: r => fmtMoney(r.corriente) },
                    { label: '1 a 30 días', align: 'right', render: r => fmtMoney(r.d1_30) },
                    { label: '31 a 60 días', align: 'right', render: r => fmtMoney(r.d31_60) },
                    { label: '61 a 90 días', align: 'right', render: r => fmtMoney(r.d61_90) },
                    { label: 'Más de 90', align: 'right', render: r => fmtMoney(r.mas_90) },
                    { label: 'Mora máx.', align: 'right', render: r => Number(r.dias_mora_max) > 30 ? `<strong class="text-accent">${r.dias_mora_max} días</strong>` : `${r.dias_mora_max} días` },
                    { label: 'Promesa de pago', render: r => r.promesa ? `${esc(r.promesa.fecha_promesa)} · ${fmtMoney(r.promesa.monto)}${r.promesa.nota ? ` · ${esc(r.promesa.nota)}` : ''}` : '<span class="muted">Sin promesa</span>' },
                    {
                      label: 'Acciones',
                      render: r => `<div class="actions">${renderActionBtn({ icon: 'pay', title: dominioCartera === 'ventas' ? 'Registrar cobro' : 'Registrar pago', attrs: { 'data-cartera-accion': r.contacto_id } })}${renderActionBtn({ icon: 'history', title: 'Cargar promesa de pago', attrs: { 'data-cartera-promesa': r.contacto_id } })}</div>`,
                    },
                  ],
                });
                panelEl.querySelectorAll('[data-cartera-accion]').forEach(btn => btn.addEventListener('click', () => {
                  const cid = btn.dataset.carteraAccion;
                  navigate(dominioCartera === 'ventas' ? `/tesoreria/cobros/nuevo?cliente_id=${cid}` : `/tesoreria/pagos/nuevo?proveedor_id=${cid}`);
                }));
                panelEl.querySelectorAll('[data-cartera-promesa]').forEach(btn => btn.addEventListener('click', () => {
                  const cid = btn.dataset.carteraPromesa;
                  createModal({
                    title: 'Promesa de pago',
                    bodyHtml: `
                      <div class="form-grid">
                        <label><span>Fecha prometida *</span><input type="date" id="prom-fecha" value="${new Date().toISOString().slice(0, 10)}" /></label>
                        <label><span>Monto prometido</span><input type="number" step="0.01" min="0" id="prom-monto" /></label>
                        <label class="full"><span>Nota</span><input type="text" id="prom-nota" placeholder="Detalle acordado..." /></label>
                      </div>`,
                    footerHtml: `
                      <button type="button" class="btn" data-ve-cancel>Cancelar</button>
                      <button type="button" class="btn btn-primary" data-ve-ok>Guardar promesa</button>`,
                    onMount: (el, cleanup) => {
                      el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
                      el.querySelector('[data-ve-ok]')?.addEventListener('click', async () => {
                        try {
                          await api('/api/tesoreria/cartera/promesa', {
                            method: 'POST',
                            body: JSON.stringify({
                              contacto_id: Number(cid),
                              dominio: dominioCartera,
                              fecha_promesa: el.querySelector('#prom-fecha').value,
                              monto: Number(el.querySelector('#prom-monto').value || 0),
                              nota: el.querySelector('#prom-nota').value,
                            }),
                          });
                          cleanup();
                          toast('Promesa de pago registrada');
                          await cargarCartera();
                        } catch (err) { toast(err.message, true); }
                      });
                    },
                  });
                }));
              } catch (err) { toast(err.message, true); }
            };
            panelEl.querySelectorAll('[data-cartera-dom]').forEach(b => b.addEventListener('click', () => {
              dominioCartera = b.dataset.carteraDom;
              cargarCartera();
            }));
            cargarCartera();

            const cargarCobranza = async () => {
              const [vencida, gestiones] = await Promise.all([
                api('/api/tesoreria/cobranza/cartera').catch(() => []),
                api('/api/tesoreria/cobranza/gestiones?limit=20').catch(() => []),
              ]);
              renderDataTable(panelEl.querySelector('#tes-cobranza-vencida'), {
                rows: vencida || [],
                selectable: false,
                paginate: false,
                emptyText: 'Sin clientes con deuda vencida.',
                columns: [
                  { label: 'Cliente', render: r => esc(r.contacto_nombre || '-') },
                  { label: 'Vencido', align: 'right', render: r => `<strong>${fmtMoney(r.vencido)}</strong>` },
                  { label: 'Facturas', align: 'right', render: r => esc(String(r.cantidad_facturas ?? '')) },
                  { label: 'Mora máx.', align: 'right', render: r => `${esc(String(r.dias_mora_max ?? 0))} días` },
                  { label: 'Escalón', render: r => esc(r.escalon || '—') },
                  { label: 'Promesa vigente', render: r => r.promesa_vigente ? '<span class="badge badge-ok">Sí</span>' : '<span class="muted">—</span>' },
                ],
              });
              renderDataTable(panelEl.querySelector('#tes-cobranza-gestiones'), {
                rows: gestiones || [],
                selectable: false,
                paginate: false,
                emptyText: 'Todavía no se enviaron recordatorios.',
                columns: [
                  { label: 'Fecha', render: r => esc(r.fecha || '') },
                  { label: 'Canal', render: r => esc(r.canal === 'sms' ? 'SMS' : 'Email') },
                  { label: 'Escalón', render: r => esc(r.escalon || '') },
                  { label: 'Resultado', render: r => `<span class="badge ${r.resultado === 'enviado' ? 'badge-ok' : 'badge-danger'}">${esc(r.resultado || '')}</span>` },
                  { label: 'Detalle', render: r => esc(r.detalle || '') },
                ],
              });
            };
            cargarCobranza();
            panelEl.querySelector('#tes-cobranza-procesar')?.addEventListener('click', async (e) => {
              const btn = e.currentTarget;
              btn.disabled = true;
              try {
                const res = await api('/api/tesoreria/cobranza/procesar', { method: 'POST', body: JSON.stringify({}) });
                toast(`Cobranza: ${res.enviados} recordatorio(s) enviado(s), ${res.omitidos} omitido(s), ${res.fallidos} fallido(s)`);
                await cargarCobranza();
                await cargarCartera();
              } catch (err) { toast(err.message, true); }
              finally { btn.disabled = false; }
            });
          },
        },
        {
          id: 'movimientos_internos',
          label: 'Transferencias y Ajustes',
          badge: movsInternos.length,
          html: `
            <div class="card">
              <div class="card-header">
                <div>
                  <h2>Transferencias entre Cuentas y Ajustes de Saldo</h2>
                  <span class="muted text-sm">Aperturas de cuenta, arqueos/ajustes de saldo y movimientos internos entre cajas o bancos.</span>
                </div>
                <a href="/tesoreria/cuentas" data-link class="btn btn-sm btn-primary">Transferir / Ajustar</a>
              </div>
              <div id="tes-movs-internos-table"></div>
            </div>
          `,
          onMount: (panelEl) => {
            const TIPO_ORIGEN_LBL = {
              apertura_cuenta: '<span class="badge badge-info">Apertura</span>',
              ajuste_saldo: '<span class="badge badge-warn">Ajuste de Saldo</span>',
              transferencia: '<span class="badge badge-ok">Transferencia</span>',
            };
            renderDataTable(panelEl.querySelector('#tes-movs-internos-table'), {
              rows: movsInternos,
              selectable: false,
              emptyText: 'No hay transferencias ni ajustes de saldo registrados.',
              columns: [
                { label: 'Fecha', render: a => esc(a.fecha || '-') },
                { label: 'Asiento', render: a => `<strong>${esc(a.numero || `#${a.id}`)}</strong>` },
                { label: 'Tipo', render: a => TIPO_ORIGEN_LBL[a.tipo_origen] || `<span class="badge badge-muted">${esc(a.tipo_origen)}</span>` },
                { label: 'Concepto', render: a => esc(a.concepto || '-') },
                {
                  label: 'Monto',
                  align: 'right',
                  render: a => `<strong>${fmtMoney(a.total_debe ?? 0)}</strong>`,
                },
                {
                  label: 'Estado',
                  render: a => `<span class="badge ${a.estado === ESTADOS_COBRO.CONFIRMADO ? 'badge-ok' : 'badge-muted'}">${esc(a.estado || 'Confirmado')}</span>`,
                },
              ],
            });
          },
        },
      ],
    });
  };

  await loadAndRender();
}

function mountMediosLines(container, cuentas, initialLines, { mode = 'cobro', chequesEnCartera = [] } = {}) {
  const firstCta = cuentas[0];
  const firstMetodo = getMetodosForCuenta(firstCta)[0];
  const hoy = new Date().toISOString().slice(0, 10);
  const newDefaultLine = () => ({
    cuenta_id: firstCta?.id ? String(firstCta.id) : '',
    metodo: firstMetodo,
    referencia: '',
    monto: '',
    cheque_id: '',
    ch_numero: '',
    ch_banco: '',
    ch_modalidad: 'diferido',
    ch_fecha_pago: hoy,
    ch_librador: '',
    ch_cuit: '',
    ch_echeq: false,
    ch_cruzado: false,
    ch_no_orden: false,
  });

  let lineas = initialLines && initialLines.length
    ? initialLines.map(l => ({ ...newDefaultLine(), ...l }))
    : [];

  const getCuentaOpts = () => [
    ...cuentas.map(c => ({ value: String(c.id), label: `${c.nombre} (${fmtMoney(c.saldo_actual)})` })),
    ...(mode === 'cobro' ? [{ value: '__CARTERA__', label: 'Cartera de Cheques (Terceros)' }] : []),
    ...(mode === 'pago' && chequesEnCartera.length > 0 ? [{ value: '__ENDOSO__', label: `Endosar Cheque de Tercero (${chequesEnCartera.length})` }] : []),
  ];

  const getMetodosForRow = (l) => {
    const isCartera = mode === 'cobro' && l.cuenta_id === '__CARTERA__';
    const isEndoso = mode === 'pago' && l.cuenta_id === '__ENDOSO__';
    const ctaObj = (!isCartera && !isEndoso) ? cuentas.find(c => String(c.id) === String(l.cuenta_id)) : null;
    const allowed = isCartera ? ['Cheque'] : isEndoso ? ['Endoso Cheque'] : getMetodosForCuenta(ctaObj);
    if (!allowed.includes(l.metodo)) l.metodo = allowed[0];
    return allowed;
  };

  const drawMedios = () => {
    lineas.forEach(l => getMetodosForRow(l));
    const total = lineas.reduce((s, l) => s + (Number(l.monto) || 0), 0);

    const chequePanelsHtml = lineas.map((l, idx) => {
      const isEndoso = mode === 'pago' && l.cuenta_id === '__ENDOSO__';
      const showChequeForm = l.metodo === 'Cheque';
      if (!showChequeForm && !isEndoso) return '';
      if (showChequeForm) {
        return `
          <div class="sx-2b6e94 mt-sm cheque-subpanel">
            <div class="text-xs muted mb-xs">Datos del Cheque (Medio #${idx + 1})</div>
            <div class="sx-372cd4">
              <input type="text" class="ml-ch-num w-130" data-idx="${idx}" value="${esc(l.ch_numero || '')}" placeholder="N° Cheque *" required />
              ${mode === 'cobro' ? `<input type="text" class="ml-ch-banco w-140" data-idx="${idx}" value="${esc(l.ch_banco || '')}" placeholder="Banco emisor" />` : ''}
              <select class="ml-ch-mod w-120" data-idx="${idx}">
                <option value="diferido" ${l.ch_modalidad === 'diferido' ? 'selected' : ''}>Diferido</option>
                <option value="comun" ${l.ch_modalidad === 'comun' ? 'selected' : ''}>Común</option>
              </select>
              <label class="sx-8be09d">
                <span>Vto:</span>
                <input type="date" class="ml-ch-fpago" data-idx="${idx}" value="${esc(l.ch_fecha_pago || hoy)}" required />
              </label>
              ${mode === 'cobro' ? `
                <input type="text" class="ml-ch-lib w-140" data-idx="${idx}" value="${esc(l.ch_librador || '')}" placeholder="Librador" />
                <input type="text" class="ml-ch-cuit w-120" data-idx="${idx}" value="${esc(l.ch_cuit || '')}" placeholder="CUIT librador" />
              ` : ''}
              <label class="sx-487100">
                <input type="checkbox" class="ml-ch-echeq" data-idx="${idx}" ${l.ch_echeq ? 'checked' : ''} />
                <span>E-Cheq</span>
              </label>
              <label class="sx-487100">
                <input type="checkbox" class="ml-ch-cruzado" data-idx="${idx}" ${l.ch_cruzado ? 'checked' : ''} />
                <span>Cruzado</span>
              </label>
              <label class="sx-487100">
                <input type="checkbox" class="ml-ch-noorden" data-idx="${idx}" ${l.ch_no_orden ? 'checked' : ''} />
                <span>No a la orden</span>
              </label>
            </div>
          </div>
        `;
      }
      return `
        <div class="sx-2b6e94 mt-sm cheque-subpanel">
          <div class="sx-889c82">
            <span class="sx-e792ed">Cheque a endosar (Medio #${idx + 1}):</span>
            <select class="ml-ch-endoso sx-da5cd6" data-idx="${idx}" required>
              <option value="">-- Seleccionar cheque en cartera --</option>
              ${chequesEnCartera.map(ch => `<option value="${ch.id}" ${String(l.cheque_id) === String(ch.id) ? 'selected' : ''}>N° ${esc(ch.numero)} · ${esc(ch.banco || 'Sin banco')} · Vto ${esc(ch.fecha_pago)} · ${fmtMoney(ch.monto)}</option>`).join('')}
            </select>
          </div>
        </div>
      `;
    }).join('');

    container.innerHTML = `
      <div id="ml-sheet-host"></div>
      ${chequePanelsHtml}
    `;

    const sheetHost = container.querySelector('#ml-sheet-host');
    renderSpreadsheetTable(sheetHost, {
      rows: lineas,
      compact: true,
      showDirty: false,
      tfootHtml: `<tr><td colspan="3"><strong>Total medios</strong></td><td class="num"><strong class="ml-total">${fmtMoney(total)}</strong></td><td></td></tr>`,
      columns: [
        {
          key: 'cuenta_id',
          label: 'Cuenta / Origen *',
          type: 'select',
          options: getCuentaOpts,
        },
        {
          key: 'metodo',
          label: 'Método',
          type: 'select',
          options: (l) => getMetodosForRow(l).map(m => ({ value: m, label: m })),
        },
        {
          key: 'referencia',
          label: 'Referencia',
          type: 'text',
          render: (l) => l.referencia ? esc(l.referencia) : '<span class="muted">Nro cheque / ref...</span>',
        },
        {
          key: 'monto',
          label: 'Monto *',
          type: 'number',
          step: 0.01,
          min: 0.01,
          align: 'right',
          editable: (l) => !(mode === 'pago' && l.cuenta_id === '__ENDOSO__'),
          render: (l) => l.monto ? fmtMoney(l.monto) : '<span class="muted">$0,00</span>',
        },
      ],
      defaultNewRow: newDefaultLine,
      onCreateRow: ({ row }) => {
        if (!row.cuenta_id || !(Number(row.monto) > 0)) return false;
        const { __isNew, ...cleanRow } = row;
        lineas.push(cleanRow);
        drawMedios();
        return false;
      },
      onDeleteRow: (_row, idx) => {
        lineas.splice(idx, 1);
        drawMedios();
      },
      onCellChange: ({ row, key, value }) => {
        if (key === 'cuenta_id') {
          if (value === '__CARTERA__') row.metodo = 'Cheque';
          else if (value === '__ENDOSO__') row.metodo = 'Endoso Cheque';
          else getMetodosForRow(row);
          drawMedios();
          return;
        }
        if (key === 'metodo') {
          drawMedios();
          return;
        }
        if (key === 'monto') {
          const t = lineas.reduce((s, l) => s + (Number(l.monto) || 0), 0);
          const tEl = container.querySelector('.ml-total');
          if (tEl) tEl.textContent = fmtMoney(t);
        }
      },
    });

    container.querySelectorAll('.ml-ch-num').forEach(el => el.addEventListener('input', () => { lineas[Number(el.dataset.idx)].ch_numero = el.value; }));
    container.querySelectorAll('.ml-ch-banco').forEach(el => el.addEventListener('input', () => { lineas[Number(el.dataset.idx)].ch_banco = el.value; }));
    container.querySelectorAll('.ml-ch-mod').forEach(el => el.addEventListener('change', () => { lineas[Number(el.dataset.idx)].ch_modalidad = el.value; }));
    container.querySelectorAll('.ml-ch-fpago').forEach(el => el.addEventListener('change', () => { lineas[Number(el.dataset.idx)].ch_fecha_pago = el.value; }));
    container.querySelectorAll('.ml-ch-lib').forEach(el => el.addEventListener('input', () => { lineas[Number(el.dataset.idx)].ch_librador = el.value; }));
    container.querySelectorAll('.ml-ch-cuit').forEach(el => el.addEventListener('input', () => { lineas[Number(el.dataset.idx)].ch_cuit = el.value; }));
    container.querySelectorAll('.ml-ch-echeq').forEach(el => el.addEventListener('change', () => { lineas[Number(el.dataset.idx)].ch_echeq = el.checked; }));
    container.querySelectorAll('.ml-ch-cruzado').forEach(el => el.addEventListener('change', () => { lineas[Number(el.dataset.idx)].ch_cruzado = el.checked; }));
    container.querySelectorAll('.ml-ch-noorden').forEach(el => el.addEventListener('change', () => { lineas[Number(el.dataset.idx)].ch_no_orden = el.checked; }));
    container.querySelectorAll('.ml-ch-endoso').forEach(el => el.addEventListener('change', () => {
      const idx = Number(el.dataset.idx);
      const ch = chequesEnCartera.find(x => String(x.id) === String(el.value));
      lineas[idx].cheque_id = el.value;
      if (ch) {
        lineas[idx].monto = String(ch.monto);
        lineas[idx].referencia = `Endoso Ch. ${ch.numero}`;
      } else {
        lineas[idx].monto = '';
      }
      drawMedios();
    }));
  };
  drawMedios();
  return () => lineas.map(l => {
    const isEndoso = mode === 'pago' && l.cuenta_id === '__ENDOSO__';
    const isCartera = mode === 'cobro' && l.cuenta_id === '__CARTERA__';
    const base = {
      cuenta_id: (isEndoso || isCartera || !l.cuenta_id) ? null : Number(l.cuenta_id),
      metodo: isEndoso ? 'Endoso Cheque' : l.metodo,
      referencia: l.referencia,
      monto: Number(l.monto) || 0,
    };
    if (isEndoso && l.cheque_id) {
      base.cheque_id = Number(l.cheque_id);
    } else if (l.metodo === 'Cheque' && l.ch_numero) {
      base.cheque = {
        numero: l.ch_numero.trim(),
        banco: (l.ch_banco || '').trim(),
        modalidad: l.ch_modalidad || 'diferido',
        fecha_pago: l.ch_fecha_pago || hoy,
        librador_nombre: (l.ch_librador || '').trim(),
        cuit_librador: (l.ch_cuit || '').trim(),
        echeq: !!l.ch_echeq,
        cruzado: !!l.ch_cruzado,
        no_a_la_orden: !!l.ch_no_orden,
      };
    }
    return base;
  }).filter(l => l.monto > 0);
}

let pagosShowHidden = false;
let cobrosShowHidden = false;

export async function renderPagosView() {
  const root = document.getElementById('app-view');
  const pagosAll = await api('/api/tesoreria/pagos');
  const pagos = filterVisibleDocs(pagosAll, pagosShowHidden);

  mountPageView(root, {
    breadcrumb: { label: 'Tesorería', href: '/tesoreria' },
    title: 'Órdenes de Pago',
    subtitle: 'Historial de pagos a proveedores, talleres y gastos operativos.',
    actions: [
      {
        label: pagosShowHidden ? 'Ocultar anulados / archivados' : 'Mostrar anulados / archivados',
        primary: pagosShowHidden,
        onClick: () => { pagosShowHidden = !pagosShowHidden; renderPagosView(); },
      },
      { label: '+ Nuevo Pago', href: '/tesoreria/pagos/nuevo', primary: true },
    ],
    bodyHtml: `
      <div class="ve-detail-grid" id="pago-meta-grid">
        <div class="card ve-detail-main">
          <div class="card-header"><h2>Historial de Pagos</h2></div>
          <div id="pagos-table-wrap"></div>
        </div>
        <aside class="ve-detail-sidebar" id="pago-meta-panel" hidden></aside>
      </div>
    `,
    onAfterMount: () => {
      renderDataTable(root.querySelector('#pagos-table-wrap'), {
        rows: pagos,
        emptyText: 'Sin pagos registrados.',
        exportFilename: `pagos_${new Date().toISOString().slice(0, 10)}.csv`,
        bulkActions: [
          {
            id: 'anular',
            label: 'Anular seleccionados',
            confirm: (sel) => {
              const n = sel.filter(p => (p.estado || 'Confirmado') !== 'Anulado').length;
              return n ? `¿Anular ${n} pago(s) y revertir sus asientos/imputaciones?` : null;
            },
            onClick: async (sel) => {
              const targets = sel.filter(p => (p.estado || 'Confirmado') !== 'Anulado');
              if (!targets.length) { toast('No hay pagos anulables en la selección', true); return; }
              let ok = 0; let errs = 0;
              for (const p of targets) {
                try { await api(`/api/tesoreria/pagos/${p.id}/anular`, { method: 'POST' }); ok++; }
                catch { errs++; }
              }
              toast(`${ok} anulado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
              await renderPagosView();
            },
          },
          ...buildArchivarBulkActions({
            api,
            toast,
            endpointPrefix: '/api/tesoreria/pagos',
            showHidden: pagosShowHidden,
            onDone: () => renderPagosView(),
          }),
        ],
        columns: [
          { label: 'Fecha', render: p => esc(p.fecha) },
          { label: 'Comprobante', render: p => `${esc(p.numero || '#' + p.id)}` },
          { label: 'Estado', render: p => renderDocEstadoBadges(p) },
          { label: 'Cuenta', render: p => esc(p.cuenta_nombre || '-') },
          { label: 'Proveedor / Categoría', render: p => (p.proveedor_id || p.contacto_id) ? `<a href="/contactos/${p.proveedor_id || p.contacto_id}" data-link class="link-primary">${esc(p.proveedor_nombre || p.contacto_nombre || '-')}</a>` : esc(p.categoria_gasto || '-') },
          { label: 'Método', render: p => esc(p.metodo) },
          { label: 'Estado / Asiento', render: p => renderTesoreriaEstadoAsientoCell(p) },
          { label: 'Monto', align: 'right', render: p => `<strong>${fmtMoney(p.monto)}</strong>` },
          {
            label: 'Acciones',
            render: p => renderTesoreriaRowActions(p, 'pago'),
          },
        ],
      });

      root.querySelectorAll('[data-print-pago]').forEach(btn => btn.addEventListener('click', async () => {
        try {
          const data = await api(`/api/tesoreria/pagos/${btn.dataset.printPago}`);
          await openPdfFromGetEndpoint(`/api/print/pago/${btn.dataset.printPago}/pdf`);
        } catch (err) { toast(err.message, true); }
      }));

      root.querySelectorAll('[data-meta-pago]').forEach(btn => btn.addEventListener('click', () => {
        const p = pagos.find(x => String(x.id) === String(btn.dataset.metaPago));
        const grid = root.querySelector('#pago-meta-grid');
        const panel = root.querySelector('#pago-meta-panel');
        grid?.classList.add('has-sidebar');
        if (panel) panel.hidden = false;
        renderMetaPanel(panel, {
          entidadTipo: 'pago',
          entidadId: btn.dataset.metaPago,
          titulo: `Pago ${p?.numero || '#' + btn.dataset.metaPago}`,
          record: p || null,
          compacto: true,
          onClose: () => {
            grid?.classList.remove('has-sidebar');
            if (panel) panel.hidden = true;
          },
        });
      }));

      root.querySelectorAll('[data-conf-pago]').forEach(btn => btn.addEventListener('click', async () => {
        if (!(await showConfirmModal('¿Confirmar este pago? Se generará el asiento contable y se actualizarán los saldos.'))) return;
        try {
          await api(`/api/tesoreria/pagos/${btn.dataset.confPago}/confirmar`, { method: 'POST' });
          toast('Pago confirmado');
          await renderPagosView();
        } catch (err) { toast(err.message, true); }
      }));

      root.querySelectorAll('[data-anul-pago]').forEach(btn => btn.addEventListener('click', async () => {
        if (!(await showConfirmModal('¿Anular este pago? Se revertirán su asiento contable e imputaciones y se recalculará el saldo de la cuenta.'))) return;
        try {
          await api(`/api/tesoreria/pagos/${btn.dataset.anulPago}/anular`, { method: 'POST' });
          toast('Pago anulado');
          await renderPagosView();
        } catch (err) { toast(err.message, true); }
      }));

      root.querySelectorAll('[data-del-pago]').forEach(btn => btn.addEventListener('click', async () => {
        if (!(await showConfirmModal('¿Eliminar este pago?'))) return;
        try {
          await api(`/api/tesoreria/pagos/${btn.dataset.delPago}`, { method: 'DELETE' });
          toast('Pago eliminado');
          await renderPagosView();
        } catch (err) { toast(err.message, true); }
      }));
    },
  });
}

export async function renderPagoFormView() {
  const root = document.getElementById('app-view');
  const proveedorPresetId = new URLSearchParams(window.location.search).get('proveedor_id');
  const [cuentas, proveedores, puntosVenta, nextPagoSeq, planCuentas, chequesEnCartera, retencionesConfig, centrosFilas] = await Promise.all([
    api('/api/tesoreria/cuentas'),
    api('/api/contactos?es_proveedor=1'),
    api('/api/puntos-venta'),
    api('/api/secuencias/siguiente?tipo=pago'),
    api('/api/tesoreria/plan-cuentas').catch(() => []),
    api('/api/tesoreria/cheques?origen=terceros&estado=En+Cartera').catch(() => []),
    api('/api/impuestos?tipo=retencion').catch(() => []),
    api('/api/tesoreria/mayor-dimension?dimension=centro_costo&desde=2020-01-01&hasta=2999-12-31').catch(() => []),
  ]);
  const centrosExistentes = [...new Set((centrosFilas || []).map((f) => String(f.dimension || '').trim()).filter((x) => x && x !== 'Sin asignar'))];
  const cuentasEgreso = planCuentas.filter(pc => pc.activo !== 0 && pc.imputable !== 0 && (pc.tipo === TIPOS_PLAN_CUENTA.EGRESO || pc.tipo === TIPOS_PLAN_CUENTA.PASIVO));

  mountDetailView(root, {
    breadcrumb: { label: 'Volver a Pagos', href: '/tesoreria/pagos' },
    title: 'Nuevo Pago',
    subtitle: 'Registrar orden de pago a proveedor o gasto operativo.',
    badge: { text: 'Borrador', className: 'badge-muted' },
    steps: [
      { key: 'Borrador', label: 'Borrador' },
      { key: 'Confirmado', label: 'Confirmado' },
    ],
    currentStep: 'Borrador',
    kpis: [],
    mainHtml: `
      <form id="form-nuevo-pago" class="ve-doc-sheet">
        <div class="ve-doc-sheet-title">Nueva Orden de Pago</div>
        <div class="ve-doc-fields-grid">
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Fecha *</label>
            <div class="ve-doc-field-ctrl"><input type="date" name="fecha" required value="${new Date().toISOString().slice(0, 10)}" /></div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Proveedor / Taller</label>
            <div class="ve-doc-field-ctrl">
              <select name="proveedor_id">
                <option value="">-- Gasto operativo / Sin proveedor --</option>
                ${proveedores.map(p => `<option value="${p.id}" ${String(p.id) === String(proveedorPresetId || '') ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Categoría</label>
            <div class="ve-doc-field-ctrl"><input type="text" name="categoria_gasto" value="Proveedores" /></div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Centro de costo</label>
            <div class="ve-doc-field-ctrl">
              <input type="text" name="centro_costo" list="pag-centros" placeholder="Ej.: Administración" />
              <datalist id="pag-centros">${centrosExistentes.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
            </div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Cuenta contable (gasto o a cancelar)</label>
            <div class="ve-doc-field-ctrl">
              <select name="plan_cuenta_id" id="pag-plan-cuenta">
                <option value="">-- Automática --</option>
                ${cuentasEgreso.map(pc => `<option value="${pc.id}">${esc(pc.codigo)} — ${esc(pc.nombre)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Punto de Venta</label>
            <div class="ve-doc-field-ctrl"><select name="punto_venta" id="pag-pv">${renderPuntoVentaOptions(puntosVenta, nextPagoSeq?.punto_venta)}</select></div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Comprobante<span class="field-help-icon" data-help="Número sugerido. El definitivo se asigna recién al guardar." tabindex="0" role="note" aria-label="Ayuda">?</span></label>
            <div class="ve-doc-field-ctrl"><input type="text" name="numero" id="pag-num" value="${esc(nextPagoSeq?.numero || '')}" /></div>
          </div>
          <div class="ve-doc-field ve-doc-field-full">
            <label class="ve-doc-field-label">Concepto</label>
            <div class="ve-doc-field-ctrl"><input type="text" name="concepto" placeholder="Detalle del pago..." /></div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">N.º de VEP (si es impuesto)</label>
            <div class="ve-doc-field-ctrl"><input type="text" name="numero_vep" placeholder="Volante de pago electrónico" /></div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Período del impuesto</label>
            <div class="ve-doc-field-ctrl"><input type="month" name="periodo_impuesto" /></div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Jurisdicción (IIBB / tasas)</label>
            <div class="ve-doc-field-ctrl">
              <select name="jurisdiccion_codigo">
                <option value="">— Sin jurisdicción —</option>
                ${JURISDICCIONES_AR.map(j => `<option value="${esc(j.codigo)}">${esc(j.codigo)} — ${esc(j.nombre)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Monotributo: impuesto integrado</label>
            <div class="ve-doc-field-ctrl"><input type="number" step="0.01" min="0" name="monto_impuesto_integrado" placeholder="0,00" /></div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Monotributo: jubilación</label>
            <div class="ve-doc-field-ctrl"><input type="number" step="0.01" min="0" name="monto_jubilacion" placeholder="0,00" /></div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Monotributo: obra social</label>
            <div class="ve-doc-field-ctrl"><input type="number" step="0.01" min="0" name="monto_obra_social" placeholder="0,00" /></div>
          </div>
          <div class="ve-doc-field ve-doc-field-full">
            <span class="muted text-sm">Completá la sección VEP solo si el pago es un impuesto (convenio multilateral, IIBB provincial/municipal, monotributo, retenciones a depositar). Los componentes del monotributo, si se cargan, deben sumar el total del pago.</span>
          </div>
        </div>
        <div class="mt-md" id="pag-medios-box"></div>
        <div class="mt-md" id="pag-imputar-box"></div>
        <div class="card mt-md sx-12d3a3">
          <div class="sx-fbf92c">
            <strong>Retenciones Practicadas (Opcional)</strong>
            <button type="button" class="btn btn-sm" id="btn-add-retencion">+ Agregar Retención</button>
          </div>
          <div id="pag-retenciones-list" class="sx-685cf0"></div>
        </div>
        <div class="ve-doc-sheet-actions">
          <a href="/tesoreria/pagos" data-link class="btn">Cancelar</a>
          <button type="submit" class="btn btn-primary">Registrar Pago</button>
        </div>
      </form>
    `,
    onAfterMount: () => {
      const getPagoLineas = mountMediosLines(root.querySelector('#pag-medios-box'), cuentas, null, { mode: 'pago', chequesEnCartera });
      bindPuntoVentaSeq(root.querySelector('#pag-pv'), root.querySelector('#pag-num'), 'pago', api);
      // La categoría sigue a la cuenta elegida: evita texto libre divergente
      // del plan (lo que después se presupuesta y se compara por centro/cuenta).
      root.querySelector('#pag-plan-cuenta')?.addEventListener('change', (e) => {
        const plan = (planCuentas || []).find((pc) => String(pc.id) === String(e.target.value));
        const cat = root.querySelector('#form-nuevo-pago [name="categoria_gasto"]');
        if (plan && cat) cat.value = plan.nombre;
      });
      bindNumeroPadding(root.querySelector('#pag-num'), () => ({
        pvDefault: root.querySelector('#pag-pv')?.value || 1,
        prefijo: nextPagoSeq?.prefijo || '',
        sufijo: nextPagoSeq?.sufijo || '',
        padding: nextPagoSeq?.padding || 8,
      }));
      const getPagoImputaciones = mountFacturasImputarBox(
        root.querySelector('#pag-imputar-box'),
        root.querySelector('#form-nuevo-pago select[name="proveedor_id"]'),
        'compras',
      );

      const retListEl = root.querySelector('#pag-retenciones-list');
      const activeRets = (retencionesConfig || []).filter(r => r.activo !== 0);
      root.querySelector('#btn-add-retencion')?.addEventListener('click', () => {
        const row = document.createElement('div');
        row.className = 'ret-row tes-budget-row';
        row.innerHTML = `
          <select class="ret-imp">
            <option value="">-- Retención --</option>
            ${activeRets.map(r => `<option value="${r.id}" data-alic="${Number(r.alicuota_defecto || 0)}" data-nombre="${esc(r.nombre)}">${esc(r.nombre)} (${Number(r.alicuota_defecto || 0)}%)</option>`).join('')}
          </select>
          <input type="number" step="0.01" min="0" class="ret-base" placeholder="Base Imp." />
          <input type="number" step="0.01" min="0" class="ret-alic" placeholder="Alíc %" />
          <input type="number" step="0.01" min="0" class="ret-monto" placeholder="Monto Ret." />
          <button type="button" class="btn btn-sm btn-danger ret-del">✕</button>
        `;
        const sel = row.querySelector('.ret-imp');
        const baseIn = row.querySelector('.ret-base');
        const alicIn = row.querySelector('.ret-alic');
        const montoIn = row.querySelector('.ret-monto');
        const recalc = () => {
          const b = Number(baseIn.value) || 0;
          const a = Number(alicIn.value) || 0;
          if (b > 0 && a > 0) montoIn.value = ((b * a) / 100).toFixed(2);
        };
        sel.addEventListener('change', () => {
          const opt = sel.selectedOptions[0];
          if (opt?.dataset?.alic) alicIn.value = opt.dataset.alic;
          recalc();
        });
        baseIn.addEventListener('input', recalc);
        alicIn.addEventListener('input', recalc);
        row.querySelector('.ret-del').addEventListener('click', () => row.remove());
        retListEl.appendChild(row);
      });

      root.querySelector('#form-nuevo-pago').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const lineas = getPagoLineas();
        if (!lineas.length) { toast('Ingresá al menos un medio de pago válido', true); return; }
        const retenciones = Array.from(retListEl.querySelectorAll('.ret-row')).map(row => {
          const sel = row.querySelector('.ret-imp');
          const opt = sel.selectedOptions[0];
          return {
            impuesto_id: sel.value ? Number(sel.value) : null,
            nombre: opt?.dataset?.nombre || 'Retención',
            base_imponible: Number(row.querySelector('.ret-base').value) || 0,
            alicuota: Number(row.querySelector('.ret-alic').value) || 0,
            monto: Number(row.querySelector('.ret-monto').value) || 0,
          };
        }).filter(r => r.monto > 0);
        try {
          await api('/api/tesoreria/pagos', {
            method: 'POST',
            body: {
              fecha: fd.get('fecha'),
              proveedor_id: fd.get('proveedor_id') ? Number(fd.get('proveedor_id')) : null,
              plan_cuenta_id: fd.get('plan_cuenta_id') ? Number(fd.get('plan_cuenta_id')) : null,
              categoria_gasto: fd.get('categoria_gasto'),
              centro_costo: fd.get('centro_costo') || '',
              numero: fd.get('numero'),
              concepto: fd.get('concepto'),
              numero_vep: fd.get('numero_vep') || '',
              periodo_impuesto: fd.get('periodo_impuesto') || '',
              jurisdiccion_codigo: fd.get('jurisdiccion_codigo') || '',
              monto_impuesto_integrado: Number(fd.get('monto_impuesto_integrado')) || 0,
              monto_jubilacion: Number(fd.get('monto_jubilacion')) || 0,
              monto_obra_social: Number(fd.get('monto_obra_social')) || 0,
              lineas,
              retenciones,
              imputaciones: getPagoImputaciones(),
            },
          });
          toast('Pago registrado');
          navigate('/tesoreria');
        } catch (err) { toast(err.message, true); }
      });
    },
  });
}

export async function renderCobrosView() {
  const root = document.getElementById('app-view');
  const cobrosAll = await api('/api/tesoreria/cobros');
  const cobros = filterVisibleDocs(cobrosAll, cobrosShowHidden);

  mountPageView(root, {
    breadcrumb: { label: 'Tesorería', href: '/tesoreria' },
    title: 'Recibos de Cobro',
    subtitle: 'Historial de cobros a clientes e ingresos de tesorería.',
    actions: [
      {
        label: cobrosShowHidden ? 'Ocultar anulados / archivados' : 'Mostrar anulados / archivados',
        primary: cobrosShowHidden,
        onClick: () => { cobrosShowHidden = !cobrosShowHidden; renderCobrosView(); },
      },
      { label: '+ Nuevo Cobro', href: '/tesoreria/cobros/nuevo', primary: true },
    ],
    bodyHtml: `
      <div class="ve-detail-grid" id="cobro-meta-grid">
        <div class="card ve-detail-main">
          <div class="card-header"><h2>Historial de Cobros</h2></div>
          <div id="cobros-table-wrap"></div>
        </div>
        <aside class="ve-detail-sidebar" id="cobro-meta-panel" hidden></aside>
      </div>
    `,
    onAfterMount: () => {
      renderDataTable(root.querySelector('#cobros-table-wrap'), {
        rows: cobros,
        emptyText: 'Sin cobros registrados.',
        exportFilename: `cobros_${new Date().toISOString().slice(0, 10)}.csv`,
        bulkActions: [
          {
            id: 'anular',
            label: 'Anular seleccionados',
            confirm: (sel) => {
              const n = sel.filter(c => (c.estado || 'Confirmado') !== 'Anulado').length;
              return n ? `¿Anular ${n} cobro(s) y revertir sus asientos/imputaciones?` : null;
            },
            onClick: async (sel) => {
              const targets = sel.filter(c => (c.estado || 'Confirmado') !== 'Anulado');
              if (!targets.length) { toast('No hay cobros anulables en la selección', true); return; }
              let ok = 0; let errs = 0;
              for (const c of targets) {
                try { await api(`/api/tesoreria/cobros/${c.id}/anular`, { method: 'POST' }); ok++; }
                catch { errs++; }
              }
              toast(`${ok} anulado(s)${errs ? `, ${errs} con error` : ''}`, errs > 0 && ok === 0);
              await renderCobrosView();
            },
          },
          ...buildArchivarBulkActions({
            api,
            toast,
            endpointPrefix: '/api/tesoreria/cobros',
            showHidden: cobrosShowHidden,
            onDone: () => renderCobrosView(),
          }),
        ],
        columns: [
          { label: 'Fecha', render: c => esc(c.fecha) },
          { label: 'Comprobante', render: c => `${esc(c.numero || '#' + c.id)}` },
          { label: 'Estado', render: c => renderDocEstadoBadges(c) },
          { label: 'Cuenta', render: c => esc(c.cuenta_nombre || '-') },
          { label: 'Cliente / Contraparte', render: c => (c.cliente_id || c.contacto_id) ? `<a href="/contactos/${c.cliente_id || c.contacto_id}" data-link class="link-primary">${esc(c.cliente_nombre || c.contacto_nombre || '-')}</a>` : esc(c.proveedor_nombre || '-') },
          { label: 'Método', render: c => esc(c.metodo) },
          { label: 'Estado / Asiento', render: c => renderTesoreriaEstadoAsientoCell(c) },
          { label: 'Monto', align: 'right', render: c => `<strong>${fmtMoney(c.monto)}</strong>` },
          {
            label: 'Acciones',
            render: c => renderTesoreriaRowActions(c, 'cobro'),
          },
        ],
      });

      root.querySelectorAll('[data-print-cobro]').forEach(btn => btn.addEventListener('click', async () => {
        try {
          const data = await api(`/api/tesoreria/cobros/${btn.dataset.printCobro}`);
          await openPdfFromGetEndpoint(`/api/print/cobro/${btn.dataset.printCobro}/pdf`);
        } catch (err) { toast(err.message, true); }
      }));

      root.querySelectorAll('[data-meta-cobro]').forEach(btn => btn.addEventListener('click', () => {
        const c = cobros.find(x => String(x.id) === String(btn.dataset.metaCobro));
        const grid = root.querySelector('#cobro-meta-grid');
        const panel = root.querySelector('#cobro-meta-panel');
        grid?.classList.add('has-sidebar');
        if (panel) panel.hidden = false;
        renderMetaPanel(panel, {
          entidadTipo: 'cobro',
          entidadId: btn.dataset.metaCobro,
          titulo: `Cobro ${c?.numero || '#' + btn.dataset.metaCobro}`,
          record: c || null,
          compacto: true,
          onClose: () => {
            grid?.classList.remove('has-sidebar');
            if (panel) panel.hidden = true;
          },
        });
      }));

      root.querySelectorAll('[data-conf-cobro]').forEach(btn => btn.addEventListener('click', async () => {
        if (!(await showConfirmModal('¿Confirmar este cobro? Se generará el asiento contable y se actualizarán los saldos.'))) return;
        try {
          await api(`/api/tesoreria/cobros/${btn.dataset.confCobro}/confirmar`, { method: 'POST' });
          toast('Cobro confirmado');
          await renderCobrosView();
        } catch (err) { toast(err.message, true); }
      }));

      root.querySelectorAll('[data-anul-cobro]').forEach(btn => btn.addEventListener('click', async () => {
        if (!(await showConfirmModal('¿Anular este cobro? Se revertirán su asiento contable e imputaciones y se recalculará el saldo de la cuenta.'))) return;
        try {
          await api(`/api/tesoreria/cobros/${btn.dataset.anulCobro}/anular`, { method: 'POST' });
          toast('Cobro anulado');
          await renderCobrosView();
        } catch (err) { toast(err.message, true); }
      }));

      root.querySelectorAll('[data-del-cobro]').forEach(btn => btn.addEventListener('click', async () => {
        if (!(await showConfirmModal('¿Eliminar este cobro?'))) return;
        try {
          await api(`/api/tesoreria/cobros/${btn.dataset.delCobro}`, { method: 'DELETE' });
          toast('Cobro eliminado');
          await renderCobrosView();
        } catch (err) { toast(err.message, true); }
      }));
    },
  });
}

export async function renderCobroFormView() {
  const root = document.getElementById('app-view');
  const clientePresetId = new URLSearchParams(window.location.search).get('cliente_id');
  const [cuentas, clientes, puntosVenta, nextCobroSeq, planCuentas] = await Promise.all([
    api('/api/tesoreria/cuentas'),
    api('/api/contactos?es_cliente=1'),
    api('/api/puntos-venta'),
    api('/api/secuencias/siguiente?tipo=cobro'),
    api('/api/tesoreria/plan-cuentas').catch(() => []),
  ]);
  const cuentasIngreso = (planCuentas || []).filter(pc => pc.activo !== 0 && pc.imputable !== 0 && pc.tipo === TIPOS_PLAN_CUENTA.INGRESO);

  mountDetailView(root, {
    breadcrumb: { label: 'Volver a Cobros', href: '/tesoreria/cobros' },
    title: 'Nuevo Cobro',
    subtitle: 'Registrar recibo de cobro a cliente u otro ingreso.',
    badge: { text: 'Borrador', className: 'badge-muted' },
    steps: [
      { key: 'Borrador', label: 'Borrador' },
      { key: 'Confirmado', label: 'Confirmado' },
    ],
    currentStep: 'Borrador',
    kpis: [],
    mainHtml: `
      <form id="form-nuevo-cobro" class="ve-doc-sheet">
        <div class="ve-doc-sheet-title">Nuevo Recibo de Cobro</div>
        <div class="ve-doc-fields-grid">
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Fecha *</label>
            <div class="ve-doc-field-ctrl"><input type="date" name="fecha" required value="${new Date().toISOString().slice(0, 10)}" /></div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Cliente</label>
            <div class="ve-doc-field-ctrl">
              <select name="cliente_id">
                <option value="">-- Otro ingreso / Sin cliente --</option>
                ${clientes.map(c => `<option value="${c.id}" ${String(c.id) === String(clientePresetId || '') ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Cuenta de ingreso</label>
            <div class="ve-doc-field-ctrl">
              <select name="plan_cuenta_id">
                <option value="">-- Automática --</option>
                ${cuentasIngreso.map(pc => `<option value="${pc.id}">${esc(pc.codigo)} — ${esc(pc.nombre)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Punto de Venta</label>
            <div class="ve-doc-field-ctrl"><select name="punto_venta" id="cob-pv">${renderPuntoVentaOptions(puntosVenta, nextCobroSeq?.punto_venta)}</select></div>
          </div>
          <div class="ve-doc-field">
            <label class="ve-doc-field-label">Comprobante<span class="field-help-icon" data-help="Número sugerido. El definitivo se asigna recién al guardar." tabindex="0" role="note" aria-label="Ayuda">?</span></label>
            <div class="ve-doc-field-ctrl"><input type="text" name="numero" id="cob-num" value="${esc(nextCobroSeq?.numero || '')}" /></div>
          </div>
          <div class="ve-doc-field ve-doc-field-full">
            <label class="ve-doc-field-label">Concepto</label>
            <div class="ve-doc-field-ctrl"><input type="text" name="concepto" placeholder="Detalle del cobro..." /></div>
          </div>
        </div>
        <div class="mt-md" id="cob-medios-box"></div>
        <div class="mt-md" id="cob-imputar-box"></div>
        <div class="ve-doc-sheet-actions">
          <a href="/tesoreria/cobros" data-link class="btn">Cancelar</a>
          <button type="submit" class="btn btn-primary">Registrar Cobro</button>
        </div>
      </form>
    `,
    onAfterMount: () => {
      const getCobroLineas = mountMediosLines(root.querySelector('#cob-medios-box'), cuentas, null, { mode: 'cobro' });
      bindPuntoVentaSeq(root.querySelector('#cob-pv'), root.querySelector('#cob-num'), 'cobro', api);
      bindNumeroPadding(root.querySelector('#cob-num'), () => ({
        pvDefault: root.querySelector('#cob-pv')?.value || 1,
        prefijo: nextCobroSeq?.prefijo || '',
        sufijo: nextCobroSeq?.sufijo || '',
        padding: nextCobroSeq?.padding || 8,
      }));
      const getCobroImputaciones = mountFacturasImputarBox(
        root.querySelector('#cob-imputar-box'),
        root.querySelector('#form-nuevo-cobro select[name="cliente_id"]'),
        'ventas',
      );
      root.querySelector('#form-nuevo-cobro').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const lineas = getCobroLineas();
        if (!lineas.length) { toast('Ingresá al menos un medio de cobro válido', true); return; }
        try {
          await api('/api/tesoreria/cobros', {
            method: 'POST',
            body: {
              fecha: fd.get('fecha'),
              cliente_id: fd.get('cliente_id') ? Number(fd.get('cliente_id')) : null,
              plan_cuenta_id: fd.get('plan_cuenta_id') ? Number(fd.get('plan_cuenta_id')) : null,
              numero: fd.get('numero'),
              concepto: fd.get('concepto'),
              lineas,
              imputaciones: getCobroImputaciones(),
            },
          });
          toast('Cobro registrado');
          navigate('/tesoreria');
        } catch (err) { toast(err.message, true); }
      });
    },
  });
}

function mountFacturasImputarBox(box, selectEl, dominio) {
  let facturas = [];
  const load = async () => {
    const cId = selectEl?.value;
    if (!cId) {
      facturas = [];
      box.innerHTML = '';
      return;
    }
    try {
      const est = await api(`/api/tesoreria/imputaciones/estado-cuenta?contacto_id=${cId}&dominio=${dominio}`);
      facturas = (est.facturas || []).filter(f => f.pendiente > 0.01);
      if (!facturas.length) {
        box.innerHTML = '<div class="muted sx-9804ae">Este contacto no tiene facturas pendientes (el comprobante quedará a cuenta).</div>';
        return;
      }
      box.innerHTML = `
        <div class="card sx-12d3a3">
          <strong class="sx-292f4a">Imputar a Facturas Pendientes (Opcional)</strong>
          <div id="imp-facturas-table"></div>
        </div>
      `;
      renderDataTable(box.querySelector('#imp-facturas-table'), {
        rows: facturas,
        selectable: false,
        sortable: false,
        paginate: false,
        emptyText: 'Sin facturas pendientes.',
        columns: [
          { label: 'Imputar', render: f => `<input type="checkbox" class="imp-chk" data-fid="${esc(f.id)}" />` },
          { label: 'Fecha', render: f => fmtDate(f.fecha) },
          { label: 'Número', render: f => `${esc(f.numero || `#${f.id}`)}` },
          { label: 'Total', align: 'right', render: f => fmtMoney(f.total) },
          { label: 'Pendiente', align: 'right', render: f => fmtMoney(f.pendiente) },
          { label: 'Monto a Imputar', align: 'right', render: f => `<input type="number" step="0.01" min="0" max="${esc(f.pendiente)}" class="imp-monto sx-b00f41" data-fid="${esc(f.id)}" value="${Number(f.pendiente).toFixed(2)}" disabled />` },
        ],
      });
      box.querySelectorAll('.imp-chk').forEach(chk => {
        chk.addEventListener('change', () => {
          const mIn = box.querySelector(`.imp-monto[data-fid="${CSS.escape(chk.dataset.fid)}"]`);
          if (mIn) mIn.disabled = !chk.checked;
        });
      });
    } catch (_) {
      box.innerHTML = '';
    }
  };
  selectEl?.addEventListener('change', load);
  return () => {
    const out = [];
    box.querySelectorAll('.imp-chk:checked').forEach(chk => {
      const mIn = box.querySelector(`.imp-monto[data-fid="${CSS.escape(chk.dataset.fid)}"]`);
      const m = Number(mIn?.value || 0);
      if (m > 0) out.push({ factura_id: Number(chk.dataset.fid), monto_imputado: m });
    });
    return out;
  };
}
