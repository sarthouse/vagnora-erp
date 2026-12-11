import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, fmtDateAr } from '../../../lib/format.js';
import { mountPageView, renderKpiStrip, renderDataTable, createModal } from '../../../lib/engine/index.js';
import { RUBROS_MP, SENTIDOS_MP, ESTADOS_PAGO_MP } from '../../../lib/ssotConstants.js';

function fmtSigned(n) {
  const v = Number(n || 0);
  return `${v >= 0 ? '+' : '-'}${fmtMoney(Math.abs(v))}`;
}

function fmtDeduccion(n) {
  const v = Number(n || 0);
  return v ? `-${fmtMoney(v)}` : '<span class="muted">$0</span>';
}

function pagoBadge(estado) {
  const s = String(estado || '').toLowerCase();
  if (s === ESTADOS_PAGO_MP.APROBADO) return `<span class="badge badge-ok">Aprobado</span>`;
  if (s === ESTADOS_PAGO_MP.PENDIENTE || s === ESTADOS_PAGO_MP.EN_REVISION) return `<span class="badge badge-parcial">${esc(estado)}</span>`;
  if (s === ESTADOS_PAGO_MP.RECHAZADO || s === ESTADOS_PAGO_MP.CANCELADO) return `<span class="badge badge-danger">${esc(estado)}</span>`;
  return `<span class="badge badge-muted">${esc(estado || '-')}</span>`;
}

function logBadge(estado) {
  const s = String(estado || '').toLowerCase();
  if (s === 'ok') return `<span class="badge badge-ok">Correcto</span>`;
  if (s === 'error') return `<span class="badge badge-danger">Error</span>`;
  if (s === 'warning') return `<span class="badge badge-parcial">Aviso</span>`;
  return `<span class="badge badge-muted">${esc(estado || '-')}</span>`;
}

async function conBloqueo(btn, fn) {
  if (!btn) return fn();
  const texto = btn.textContent;
  btn.disabled = true;
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.textContent = texto;
  }
}

export async function renderMpView() {
  const root = document.getElementById('app-view');
  let activeTab = 'extracto';
  let movCategoria = '';
  let movSentido = '';
  let movSearch = '';
  let pagoEstado = '';
  let pagoSearch = '';
  let selectedCuentaId = Number(localStorage.getItem('mp_cuenta_id') || 0) || null;

  const loadSafe = async (path, fallback) => {
    try {
      return await api(path);
    } catch (err) {
      toast(err.message, true);
      return fallback;
    }
  };

  const loadAll = async () => {
    const cuentasMp = await loadSafe('/api/mercadopago/cuentas', []);
    if (selectedCuentaId && !(cuentasMp || []).some(c => Number(c.id) === Number(selectedCuentaId))) {
      selectedCuentaId = null;
      localStorage.removeItem('mp_cuenta_id');
    }
    const qs = selectedCuentaId ? `?cuenta_id=${selectedCuentaId}` : '';
    const qsAmp = selectedCuentaId ? `&cuenta_id=${selectedCuentaId}` : '';
    const [config, movimientos, pagos, resumen, logs, cuentas, metodosPago] = await Promise.all([
      loadSafe(`/api/mercadopago/config${qs}`, {}),
      loadSafe(`/api/mercadopago/movimientos?limit=1000${qsAmp}`, []),
      loadSafe(`/api/mercadopago/pagos?limit=1000${qsAmp}`, []),
      loadSafe(`/api/mercadopago/resumen${qs}`, { extracto: {}, pagos: {} }),
      loadSafe(`/api/mercadopago/logs${qs}`, []),
      loadSafe('/api/tesoreria/cuentas', []),
      loadSafe('/api/metodos-pago', []),
    ]);
    return { config, movimientos, pagos, resumen, logs, cuentas, cuentasMp, metodosPago };
  };

  let state = await loadAll();

  const draw = () => {
    const { config, movimientos, pagos, resumen, logs, cuentas, cuentasMp, metodosPago } = state;
    const cuentaActivaId = selectedCuentaId || config?.id || null;
    const cuentaOptions = (cuentasMp || []).map(c => (
      `<option value="${c.id}" ${Number(cuentaActivaId) === Number(c.id) ? 'selected' : ''}>${esc(c.nombre_cuenta || `Cuenta #${c.id}`)}${Number(c.es_default) ? ' (principal)' : ''}</option>`
    )).join('');
    const ext = resumen?.extracto || {};

    const kpiHtml = renderKpiStrip([
      { label: 'Ingresos netos', value: fmtMoney(ext.ingresos_netos || 0), tone: 'ok' },
      { label: 'Egresos netos', value: fmtMoney(ext.egresos_netos || 0), tone: 'warn' },
      { label: 'Flujo neto', value: fmtSigned(ext.flujo_neto || 0), tone: 'info' },
      { label: 'Comisiones + impuestos', value: fmtMoney((ext.total_comisiones || 0) + (ext.total_impuestos || 0)), tone: 'muted' },
    ]);

    const rubroOptions = Object.values(RUBROS_MP).map(r => (
      `<option value="${esc(r)}" ${movCategoria === r ? 'selected' : ''}>${esc(r)}</option>`
    )).join('');

    const extractoTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Extracto de cuenta</h2>
            <span class="muted text-sm">Movimientos liquidados en Mercado Pago, ya clasificados por rubro. Descargarlos no crea ventas ni cobros: quedan guardados para revisar y conciliar.</span>
          </div>
          <div class="actions">
            <label>Cuenta
              <select id="mp-cuenta-select">
                ${cuentasMp && cuentasMp.length ? cuentaOptions : '<option value="">Cuenta principal</option>'}
              </select>
            </label>
            <button type="button" class="btn btn-secondary" id="mp-btn-nueva-cuenta">Agregar cuenta</button>
            <label>Período
              <select id="mp-dias">
                <option value="7">7 días</option>
                <option value="30" selected>30 días</option>
                <option value="60">60 días</option>
                <option value="90">90 días</option>
              </select>
            </label>
            <button type="button" class="btn btn-primary" id="mp-btn-extracto">Descargar extracto</button>
            <button type="button" class="btn btn-secondary" id="mp-btn-csv-extracto">Importar CSV del extracto</button>
            <input type="file" id="mp-file-extracto" accept=".csv,text/csv" hidden />
            <button type="button" class="btn btn-secondary" id="mp-btn-csv-mensual">Importar extracto mensual</button>
            <input type="file" id="mp-file-mensual" accept=".csv,text/csv" hidden />
          </div>
        </div>
        <div class="form-grid mb-md" data-tour="mp-extracto">
          <label>Buscar
            <input type="text" id="mp-mov-search" value="${esc(movSearch)}" placeholder="Ej: publicidad, transferencia, rendimientos..." />
          </label>
          <label>Rubro
            <select id="mp-mov-categoria">
              <option value="">Todos</option>
              ${rubroOptions}
            </select>
          </label>
          <label>Flujo
            <select id="mp-mov-sentido">
              <option value="">Todos</option>
              <option value="${SENTIDOS_MP.INGRESO}" ${movSentido === SENTIDOS_MP.INGRESO ? 'selected' : ''}>Ingresos</option>
              <option value="${SENTIDOS_MP.EGRESO}" ${movSentido === SENTIDOS_MP.EGRESO ? 'selected' : ''}>Egresos</option>
            </select>
          </label>
        </div>
        <div id="mp-movimientos-table"></div>
      </div>
    `;

    const pagosTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Pagos recibidos</h2>
            <span class="muted text-sm">Detalle pago por pago: monto bruto, comisión de Mercado Pago, costo de cuotas, impuestos, envío y neto acreditado.</span>
          </div>
          <div class="actions">
            <button type="button" class="btn btn-secondary" id="mp-btn-pagos">Importar pagos</button>
            <button type="button" class="btn" id="mp-btn-csv-pagos">Importar CSV de pagos</button>
            <input type="file" id="mp-file-pagos" accept=".csv,text/csv" hidden />
          </div>
        </div>
        <div class="form-grid mb-md" data-tour="mp-pagos">
          <label>Buscar
            <input type="text" id="mp-pago-search" value="${esc(pagoSearch)}" placeholder="Ej: producto, referencia externa..." />
          </label>
          <label>Estado
            <select id="mp-pago-estado">
              <option value="">Todos</option>
              <option value="${ESTADOS_PAGO_MP.APROBADO}" ${pagoEstado === ESTADOS_PAGO_MP.APROBADO ? 'selected' : ''}>Aprobado</option>
              <option value="${ESTADOS_PAGO_MP.PENDIENTE}" ${pagoEstado === ESTADOS_PAGO_MP.PENDIENTE ? 'selected' : ''}>Pendiente</option>
              <option value="${ESTADOS_PAGO_MP.EN_REVISION}" ${pagoEstado === ESTADOS_PAGO_MP.EN_REVISION ? 'selected' : ''}>En revisión</option>
              <option value="${ESTADOS_PAGO_MP.RECHAZADO}" ${pagoEstado === ESTADOS_PAGO_MP.RECHAZADO ? 'selected' : ''}>Rechazado</option>
              <option value="${ESTADOS_PAGO_MP.CANCELADO}" ${pagoEstado === ESTADOS_PAGO_MP.CANCELADO ? 'selected' : ''}>Cancelado</option>
              <option value="${ESTADOS_PAGO_MP.DEVUELTO}" ${pagoEstado === ESTADOS_PAGO_MP.DEVUELTO ? 'selected' : ''}>Devuelto</option>
            </select>
          </label>
        </div>
        <div id="mp-pagos-table"></div>
      </div>
    `;

    const logsTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Historial de descargas</h2>
            <span class="muted text-sm">Cada vez que se trae información de Mercado Pago queda registrado acá.</span>
          </div>
        </div>
        <div id="mp-logs-table"></div>
      </div>
    `;

    const configTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Conexión y configuración</h2>
            <span class="muted text-sm">Configurá el token de acceso de tu aplicación de Mercado Pago. Se muestra siempre enmascarado.</span>
          </div>
          <div class="actions">
            <button type="button" class="btn btn-secondary" id="mp-btn-test">Probar conexión</button>
          </div>
        </div>
        <form id="mp-config-form" class="form-grid" data-tour="mp-config">
          <input type="hidden" name="cuenta_id" value="${esc(String(config.id || cuentaActivaId || ''))}" />
          <label>Nombre de la cuenta
            <input type="text" name="nombre_cuenta" value="${esc(config.nombre_cuenta || 'Cuenta Principal')}" />
          </label>
          <label>Token de acceso
            <div class="ve-toolbar-actions">
              <input type="password" name="access_token" id="mp-access-token" value="${esc(config.access_token || '')}" placeholder="APP_USR-..." autocomplete="off" />
              <button type="button" class="btn btn-sm" id="mp-toggle-secret">Ver</button>
            </div>
          </label>
          <label>Cuenta de tesorería vinculada
            <select name="cuenta_tesoreria_id">
              <option value="">-- Sin vincular --</option>
              ${(cuentas || []).map(c => `<option value="${c.id}" ${Number(config.cuenta_tesoreria_id) === Number(c.id) ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}
            </select>
          </label>
          <label>Método de pago para cobros
            <select name="metodo_pago_id">
              <option value="">Mercado Pago</option>
              ${(metodosPago || []).map(m => `<option value="${m.id}" ${Number(config.metodo_pago_id) === Number(m.id) ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('')}
            </select>
          </label>
          <label>Fecha de corte histórico
            <input type="date" name="fecha_corte_historico" value="${esc(String(config.fecha_corte_historico || '').slice(0, 10))}" />
            <span class="muted text-sm">Los movimientos anteriores a esta fecha se marcan como históricos.</span>
          </label>
          <label class="checkbox-label"><input type="checkbox" name="activo" ${Number(config.activo) ? 'checked' : ''} /> Integración activa</label>
          <label class="checkbox-label"><input type="checkbox" name="auto_crear_cobros" ${Number(config.auto_crear_cobros) ? 'checked' : ''} /> Crear cobro automático al importar pagos con coincidencia exacta</label>
          <div class="full">
            <span class="muted text-sm">
              Última descarga del extracto: ${esc(config.ultimo_sync_at || 'sin descargas')} ·
              Última importación de pagos: ${esc(config.ultimo_sync_pagos_at || 'sin importaciones')}
            </span>
          </div>
          <div class="full modal-footer">
            <button type="submit" class="btn btn-primary">Guardar configuración</button>
          </div>
        </form>
      </div>
    `;

    mountPageView(root, {
      title: 'Mercado Pago',
      subtitle: 'Extracto de cuenta y pagos recibidos, con comisiones e impuestos ya clasificados por rubro.',
      kpiHtml,
      activeTab,
      onTabChange: (tabId) => { activeTab = tabId; },
      tabs: [
        { id: 'extracto', label: `Extracto (${movimientos.length})`, html: extractoTabHtml },
        { id: 'pagos', label: `Pagos (${pagos.length})`, html: pagosTabHtml },
        { id: 'historial', label: 'Historial', html: logsTabHtml },
        { id: 'config', label: 'Configuración', html: configTabHtml },
      ],
      onAfterMount: () => {
        const movHost = root.querySelector('#mp-movimientos-table');
        const renderMovimientos = () => {
          if (!movHost) return;
          const q = movSearch.trim().toLowerCase();
          const filtered = movimientos.filter((r) => {
            if (movCategoria && String(r.categoria || '') !== movCategoria) return false;
            if (movSentido && String(r.sentido || '') !== movSentido) return false;
            if (!q) return true;
            return `${r.detalle || ''} ${r.source_id || ''} ${r.referencia_externa || ''} ${r.categoria || ''}`.toLowerCase().includes(q);
          });
          renderDataTable(movHost, {
            rows: filtered,
            emptyText: movimientos.length ? 'No hay movimientos que coincidan con el filtro.' : 'Todavía no hay movimientos descargados. Tocá Descargar extracto para traerlos.',
            exportFilename: 'extracto-mercadopago.csv',
            columns: [
              {
                label: 'Fecha / Operación',
                render: r => `<div>${esc(fmtDateAr(r.fecha) || '-')}</div><code class="muted text-sm">${esc(r.source_id || '-')}</code>`,
              },
              {
                label: 'Detalle',
                render: r => `<div>${esc(r.detalle || '-')}</div><div class="muted text-sm">${esc(r.categoria || '')} · ${esc(r.referencia_externa || '')}</div>`,
              },
              {
                label: 'Medio',
                render: r => {
                  const medio = [r.unidad_negocio, r.sub_unidad, r.payment_method_type].filter(Boolean).join(' · ');
                  return esc(medio || '-');
                },
              },
              {
                label: 'Bruto',
                align: 'right',
                render: r => fmtMoney(r.monto_bruto || 0),
              },
              {
                label: 'Comisión + impuestos',
                align: 'right',
                render: r => `<span class="muted">-${fmtMoney(Math.abs(Number(r.comision || 0)) + Math.abs(Number(r.impuestos || 0)))}</span>`,
              },
              {
                label: 'Neto',
                align: 'right',
                render: r => `<strong>${esc(fmtSigned(r.monto_neto || 0))}</strong>${Number(r.es_historico) ? ' <span class="badge badge-muted">Histórico</span>' : ''}`,
              },
            ],
          });
        };

        const pagoHost = root.querySelector('#mp-pagos-table');
        const renderPagos = () => {
          if (!pagoHost) return;
          const q = pagoSearch.trim().toLowerCase();
          const filtered = pagos.filter((r) => {
            if (pagoEstado && String(r.estado || '') !== pagoEstado) return false;
            if (!q) return true;
            return `${r.descripcion || ''} ${r.payment_id || ''} ${r.external_reference || ''} ${r.medio_pago || ''}`.toLowerCase().includes(q);
          });
          renderDataTable(pagoHost, {
            rows: filtered,
            emptyText: pagos.length ? 'No hay pagos que coincidan con el filtro.' : 'Todavía no hay pagos importados. Tocá Importar pagos para traerlos.',
            exportFilename: 'pagos-mercadopago.csv',
            columns: [
              {
                label: 'Pago / Fecha',
                render: r => `<code>#${esc(r.payment_id || '-')}</code><div class="muted text-sm">${esc(fmtDateAr(r.fecha_creacion) || '-')}</div>`,
              },
              {
                label: 'Producto / Referencia',
                render: r => `<div>${esc(r.descripcion || '-')}</div><div class="muted text-sm">${esc(r.external_reference || '')}</div>`,
              },
              { label: 'Estado', render: r => pagoBadge(r.estado) },
              {
                label: 'Medio',
                render: r => {
                  const cuotas = Number(r.cuotas || 1);
                  return esc(`${r.medio_pago || '-'}${cuotas > 1 ? ` · ${cuotas} cuotas` : ''}`);
                },
              },
              {
                label: 'Bruto',
                align: 'right',
                render: r => fmtMoney(r.bruto || 0),
              },
              {
                label: 'Comisión MP',
                align: 'right',
                render: r => fmtDeduccion(r.comision_mp),
              },
              {
                label: 'Costo cuotas',
                align: 'right',
                render: r => fmtDeduccion(r.costo_cuotas),
              },
              {
                label: 'Impuestos',
                align: 'right',
                render: r => fmtDeduccion(r.impuestos),
              },
              {
                label: 'Envío',
                align: 'right',
                render: r => fmtDeduccion(r.costo_envio),
              },
              {
                label: 'Neto recibido',
                align: 'right',
                render: r => `<strong>${fmtMoney(r.neto_recibido || 0)}</strong>${Number(r.es_historico) ? ' <span class="badge badge-muted">Histórico</span>' : ''}`,
              },
              {
                label: 'Venta / Cobro',
                render: r => `${r.venta_id ? `<a href="/ventas/${r.venta_id}" data-link class="link-primary">${esc(r.venta_numero || `#${r.venta_id}`)}</a>` : '<span class="muted">Sin vincular</span>'}${r.cobro_numero ? `<div class="muted text-sm">Cobro ${esc(r.cobro_numero)}</div>` : ''}`,
              },
              {
                label: 'Acciones',
                render: r => r.cobro_id ? '<span class="badge badge-ok">Cobrado</span>' : `<button type="button" class="btn btn-sm" data-mp-cobro="${r.id}">Cobrar</button>`,
              },
            ],
          });
        };

        const logHost = root.querySelector('#mp-logs-table');
        if (logHost) {
          renderDataTable(logHost, {
            rows: logs,
            emptyText: 'Todavía no hay descargas registradas.',
            exportFilename: 'historial-mercadopago.csv',
            columns: [
              { label: 'Fecha', render: r => esc(fmtDateAr(r.created_at || r.fecha || '') || String(r.created_at || '-').slice(0, 19)) },
              { label: 'Concepto', render: r => esc(r.entidad === 'extracto' ? 'Extracto de cuenta' : r.entidad === 'pagos' ? 'Pagos recibidos' : (r.entidad || '-')) },
              { label: 'Resultado', render: r => logBadge(r.estado) },
              { label: 'Detalle', render: r => esc(r.mensaje || '-') },
            ],
          });
        }

        if (movHost) {
          renderMovimientos();
          root.querySelector('#mp-mov-search')?.addEventListener('input', (e) => { movSearch = e.target.value; renderMovimientos(); });
          root.querySelector('#mp-mov-categoria')?.addEventListener('change', (e) => { movCategoria = e.target.value; renderMovimientos(); });
          root.querySelector('#mp-mov-sentido')?.addEventListener('change', (e) => { movSentido = e.target.value; renderMovimientos(); });
        }

        if (pagoHost) {
          renderPagos();
          root.querySelector('#mp-pago-search')?.addEventListener('input', (e) => { pagoSearch = e.target.value; renderPagos(); });
          root.querySelector('#mp-pago-estado')?.addEventListener('change', (e) => { pagoEstado = e.target.value; renderPagos(); });
        }

        const refresh = async (mensaje) => {
          state = await loadAll();
          toast(mensaje);
          draw();
        };

        root.querySelector('#mp-btn-extracto')?.addEventListener('click', async (e) => {
          const dias = Number(root.querySelector('#mp-dias')?.value || 30);
          await conBloqueo(e.currentTarget, async () => {
            try {
              const res = await api('/api/mercadopago/sync/extracto', { method: 'POST', body: JSON.stringify({ dias, cuenta_id: cuentaActivaId || undefined }) });
              await refresh(`Extracto descargado: ${res.total} movimientos (${res.creados} nuevos)`);
            } catch (err) { toast(err.message, true); }
          });
        });

        root.querySelector('#mp-btn-pagos')?.addEventListener('click', async (e) => {
          const dias = Number(root.querySelector('#mp-dias')?.value || 30);
          await conBloqueo(e.currentTarget, async () => {
            try {
              const res = await api('/api/mercadopago/sync/pagos', { method: 'POST', body: JSON.stringify({ dias, cuenta_id: cuentaActivaId || undefined }) });
              await refresh(`Pagos importados: ${res.total} (${res.creados} nuevos)`);
            } catch (err) { toast(err.message, true); }
          });
        });

        const bindCsvImport = (btnId, fileId, endpoint, etiqueta) => {
          const btn = root.querySelector(btnId);
          const input = root.querySelector(fileId);
          if (!btn || !input) return;
          btn.addEventListener('click', () => input.click());
          input.addEventListener('change', async () => {
            const file = input.files?.[0];
            if (!file) return;
            await conBloqueo(btn, async () => {
              try {
                const csvText = await file.text();
                const res = await api(endpoint, { method: 'POST', body: JSON.stringify({ csvText, nombre_archivo: file.name, cuenta_id: cuentaActivaId || undefined }) });
                await refresh(`${etiqueta}: ${res.total} registros (${res.creados ?? res.imported ?? 0} nuevos${res.duplicados ? `, ${res.duplicados} duplicados` : ''})`);
              } catch (err) { toast(err.message, true); }
              input.value = '';
            });
          });
        };
        bindCsvImport('#mp-btn-csv-extracto', '#mp-file-extracto', '/api/mercadopago/extracto/importar-csv', 'Extracto CSV importado');
        bindCsvImport('#mp-btn-csv-mensual', '#mp-file-mensual', '/api/mercadopago/extracto-mensual/importar-csv', 'Extracto mensual importado a conciliación');

        const abrirModalCobro = async (mpPagoId) => {
          let data;
          try {
            data = await api(`/api/mercadopago/pagos/${mpPagoId}/sugerencias`);
          } catch (err) { toast(err.message, true); return; }
          const sugerencias = data.sugerencias || [];
          const motivoLabel = (m) => (m === 'orden_meli' ? 'Orden de Mercado Libre' : m === 'referencia_exacta' ? 'La referencia coincide con el número de venta' : 'Monto y fecha coinciden');
          const modal = createModal({
            title: 'Crear cobro de Mercado Pago',
            size: 'md',
            bodyHtml: `
              <div class="form-grid">
                <div>
                  <strong>Pago</strong> <code>#${esc(data.pago?.payment_id || mpPagoId)}</code>
                  <div class="muted text-sm">Bruto ${fmtMoney(data.pago?.bruto || 0)} · Neto ${fmtMoney(data.pago?.neto_recibido || 0)}</div>
                </div>
                <label>Venta a cobrar
                  <select id="mp-cobro-venta">
                    ${sugerencias.map(s => `<option value="${s.venta_id}">${esc(s.numero || `#${s.venta_id}`)} · ${esc(fmtDateAr(s.fecha) || '-')} · ${fmtMoney(s.total)} — ${esc(motivoLabel(s.motivo))}</option>`).join('')}
                  </select>
                  ${sugerencias.length ? '' : '<span class="muted text-sm">Sin sugerencias automáticas: cargá el ID de la venta abajo.</span>'}
                </label>
                <label>ID de venta (manual)
                  <input type="number" id="mp-cobro-venta-manual" placeholder="Opcional" />
                </label>
                <div class="full muted text-sm">El cobro entra neto a la cuenta de tesorería vinculada, las percepciones como retenciones sufridas y las comisiones quedan en la cuenta transitoria hasta cargar la factura mensual de Mercado Pago.</div>
              </div>
            `,
            footerHtml: `
              <button type="button" class="btn btn-secondary" data-modal-close>Cancelar</button>
              <button type="button" class="btn btn-primary" id="mp-cobro-confirm">Crear cobro</button>
            `,
            onMount: (el) => {
              el.querySelector('[data-modal-close]')?.addEventListener('click', () => modal.close());
              el.querySelector('#mp-cobro-confirm')?.addEventListener('click', async (ev) => {
                const manual = el.querySelector('#mp-cobro-venta-manual')?.value;
                const ventaId = manual ? Number(manual) : Number(el.querySelector('#mp-cobro-venta')?.value || 0);
                if (!ventaId) { toast('Elegí o cargá una venta para cobrar.', true); return; }
                await conBloqueo(ev.currentTarget, async () => {
                  try {
                    await api(`/api/mercadopago/pagos/${mpPagoId}/crear-cobro`, { method: 'POST', body: JSON.stringify({ venta_id: ventaId }) });
                    modal.close();
                    await refresh('Cobro de Mercado Pago creado');
                  } catch (err) { toast(err.message, true); }
                });
              });
            },
          });
        };

        if (pagoHost) {
          pagoHost.querySelectorAll('[data-mp-cobro]').forEach(btn => {
            btn.addEventListener('click', () => abrirModalCobro(btn.dataset.mpCobro));
          });
        }
        bindCsvImport('#mp-btn-csv-pagos', '#mp-file-pagos', '/api/mercadopago/pagos/importar-csv', 'Pagos CSV importados');

        root.querySelector('#mp-cuenta-select')?.addEventListener('change', async (e) => {
          selectedCuentaId = Number(e.target.value || 0) || null;
          if (selectedCuentaId) localStorage.setItem('mp_cuenta_id', String(selectedCuentaId));
          else localStorage.removeItem('mp_cuenta_id');
          state = await loadAll();
          draw();
        });

        root.querySelector('#mp-btn-nueva-cuenta')?.addEventListener('click', async () => {
          const modal = createModal({
            title: 'Agregar cuenta de Mercado Pago',
            size: 'sm',
            bodyHtml: `
              <form id="mp-nueva-cuenta-form" class="form-grid">
                <label>Nombre de la cuenta
                  <input type="text" name="nombre_cuenta" placeholder="Ej: Cuenta tienda online" required />
                </label>
                <label>Token de acceso
                  <input type="password" name="access_token" placeholder="APP_USR-..." autocomplete="off" />
                </label>
                <div class="full modal-footer">
                  <button type="button" class="btn btn-secondary" data-modal-close>Cancelar</button>
                  <button type="submit" class="btn btn-primary">Crear cuenta</button>
                </div>
              </form>
            `,
            onMount: (el) => {
              el.querySelector('[data-modal-close]')?.addEventListener('click', () => modal.close());
              el.querySelector('#mp-nueva-cuenta-form')?.addEventListener('submit', async (ev) => {
                ev.preventDefault();
                const fd = new FormData(ev.target);
                try {
                  const created = await api('/api/mercadopago/cuentas', {
                    method: 'POST',
                    body: JSON.stringify({
                      nombre_cuenta: fd.get('nombre_cuenta'),
                      access_token: fd.get('access_token') || '',
                      activo: 1,
                      es_default: 0,
                    }),
                  });
                  modal.close();
                  selectedCuentaId = created?.id ? Number(created.id) : null;
                  if (selectedCuentaId) localStorage.setItem('mp_cuenta_id', String(selectedCuentaId));
                  state = await loadAll();
                  toast('Cuenta de Mercado Pago creada');
                  draw();
                } catch (err) { toast(err.message, true); }
              });
            },
          });
        });

        root.querySelector('#mp-toggle-secret')?.addEventListener('click', (e) => {
          const inp = root.querySelector('#mp-access-token');
          if (!inp) return;
          const esPassword = inp.type === 'password';
          inp.type = esPassword ? 'text' : 'password';
          e.currentTarget.textContent = esPassword ? 'Ocultar' : 'Ver';
        });

        root.querySelector('#mp-btn-test')?.addEventListener('click', async (e) => {
          await conBloqueo(e.currentTarget, async () => {
            try {
              const res = await api('/api/mercadopago/config/test', { method: 'POST', body: JSON.stringify({ cuenta_id: cuentaActivaId || undefined }) });
              toast(`Conexión correcta: ${res.nickname || res.usuario_id || 'cuenta verificada'}`);
            } catch (err) { toast(err.message, true); }
          });
        });

        root.querySelector('#mp-config-form')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const form = e.target;
          const btn = form.querySelector('[type="submit"]');
          await conBloqueo(btn, async () => {
            try {
              await api('/api/mercadopago/config', {
                method: 'PUT',
                body: JSON.stringify({
                  cuenta_id: fd.get('cuenta_id') ? Number(fd.get('cuenta_id')) : undefined,
                  nombre_cuenta: fd.get('nombre_cuenta'),
                  access_token: fd.get('access_token'),
                  cuenta_tesoreria_id: fd.get('cuenta_tesoreria_id') ? Number(fd.get('cuenta_tesoreria_id')) : null,
                  metodo_pago_id: fd.get('metodo_pago_id') ? Number(fd.get('metodo_pago_id')) : null,
                  fecha_corte_historico: fd.get('fecha_corte_historico') || '',
                  activo: form.querySelector('[name="activo"]').checked ? 1 : 0,
                  auto_crear_cobros: form.querySelector('[name="auto_crear_cobros"]').checked ? 1 : 0,
                }),
              });
              await refresh('Configuración de Mercado Pago guardada');
            } catch (err) { toast(err.message, true); }
          });
        });
      },
    });
  };

  draw();
}
