import { api, toast } from '../../../lib/api.js';
import { esc, fmtMoney, fmtDateAr, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderKpiStrip, renderDataTable, renderSpreadsheetTable, renderComboFlowChart, createModal } from '../../../lib/engine/index.js';
import { RUBROS_MP, SENTIDOS_MP, ESTADOS_PAGO_MP, TIPOS_IMPUESTO, TIPOS_CUENTA_TESORERIA } from '../../../lib/ssotConstants.js';
import { navigate } from '../../../router.js';
import { mountGlobalImpuestosSection, mountComprobanteContactoCombo, buildComprobanteCatalogMeta, syncComprobanteTotals } from '../../comercial/comprobanteFormHelper.js';
import { quickCreateProveedor } from '../../contactos/components/quickCreateContacto.js';
import { parseImpuestosIds } from '../../comercial/taxHelper.js';
import { JURISDICCIONES_AR } from '../../../lib/jurisdicciones.js';

function fmtSigned(n) {
  const v = Number(n || 0);
  return `${v >= 0 ? '+' : '-'}${fmtMoney(Math.abs(v))}`;
}

function fmtDeduccion(n) {
  const v = Number(n || 0);
  return v ? `-${fmtMoney(v)}` : '<span class="muted">$0</span>';
}

function pagoBadge(estado, estadoDetalle = '', montoReembolsado = 0) {
  const s = String(estado || '').toLowerCase();
  const detalle = String(estadoDetalle || '').toLowerCase();
  const reembolsoParcial = detalle.includes('partially_refunded') || detalle.includes('partially_bpp') || Number(montoReembolsado || 0) > 0;
  if (s === ESTADOS_PAGO_MP.APROBADO) {
    return reembolsoParcial
      ? `<span class="badge badge-parcial">Aprobado · reembolso parcial</span>`
      : `<span class="badge badge-ok">Aprobado</span>`;
  }
  if (s === ESTADOS_PAGO_MP.AUTORIZADO) return `<span class="badge badge-parcial">Autorizado</span>`;
  if (s === ESTADOS_PAGO_MP.PENDIENTE) return `<span class="badge badge-parcial">Pendiente</span>`;
  if (s === ESTADOS_PAGO_MP.EN_REVISION) return `<span class="badge badge-parcial">En revisión</span>`;
  if (s === ESTADOS_PAGO_MP.EN_MEDIACION) return `<span class="badge badge-warn">En mediación</span>`;
  if (s === ESTADOS_PAGO_MP.RECHAZADO) return `<span class="badge badge-danger">Rechazado</span>`;
  if (s === ESTADOS_PAGO_MP.CANCELADO) return `<span class="badge badge-danger">Cancelado</span>`;
  if (s === ESTADOS_PAGO_MP.DEVUELTO) return `<span class="badge badge-danger">Reembolsado</span>`;
  if (s === ESTADOS_PAGO_MP.CONTRA_CARGO) return `<span class="badge badge-danger">Contracargo</span>`;
  return `<span class="badge badge-muted">${esc(estado || '-')}</span>`;
}

function desgloseImpuestosPago(r) {
  let raw = {};
  try { raw = JSON.parse(r.raw_json || '{}'); } catch { return ''; }
  const charges = (Array.isArray(raw.charges_details) ? raw.charges_details : [])
    .filter(c => String(c?.type || '').toLowerCase() === 'tax');
  if (!charges.length) return '';
  const nombreJur = (sufijo) => {
    const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/_/g, ' ').trim();
    const buscado = norm(sufijo);
    if (!buscado) return '';
    const jur = JURISDICCIONES_AR.find(j => norm(j.nombre) === buscado || (j.aliases || []).some(a => norm(a) === buscado));
    return jur ? jur.nombre : sufijo.replace(/_/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());
  };
  const label = (c) => {
    const nombre = String(c?.name || '').toLowerCase();
    const sufijo = nombre.split('-').slice(1).join('-') || '';
    const jur = nombreJur(sufijo);
    if (nombre.startsWith('digital_services')) {
      return sufijo === 'null' ? 'IVA servicios digitales' : `Percepción IIBB servicios digitales${jur ? ` ${jur}` : ''}`;
    }
    if (nombre.includes('sirtac') && nombre.includes('sobretasa')) return `Percepción IIBB SIRTAC sobretasa${jur ? ` ${jur}` : ''}`;
    if (nombre.includes('sirtac')) return `Percepción IIBB SIRTAC${jur ? ` ${jur}` : ''}`;
    if (nombre.includes('iibb')) return `Percepción IIBB${jur ? ` ${jur}` : ''}`;
    if (nombre.includes('debitos')) return 'Percepción débitos y créditos';
    if (jur && nombre.startsWith('tax_withholding')) return `Percepción IIBB ${jur}`;
    return nombre || 'Impuesto';
  };
  return charges.map(c => {
    const monto = Math.max(0, Number(c?.amounts?.original ?? c?.amount ?? 0) - Number(c?.amounts?.refunded ?? 0));
    return `<div class="muted text-sm">${esc(label(c))} ${fmtMoney(monto)}</div>`;
  }).join('');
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
  let anaDesde = '';
  let anaHasta = '';
  let anaAgrupacion = ['dia', 'semana', 'mes'].includes(localStorage.getItem('mp_ana_agrupacion')) ? localStorage.getItem('mp_ana_agrupacion') : 'dia';
  let anaDiasPreset = (() => { const v = localStorage.getItem('mp_ana_dias'); return v === null ? '30' : (['7', '14', '30', '60', '90', ''].includes(v) ? v : '30'); })();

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
    const [config, movimientos, pagos, resumen, logs, cuentas, metodosPago, resumenesMensuales, analytics] = await Promise.all([
      loadSafe(`/api/mercadopago/config${qs}`, {}),
      loadSafe(`/api/mercadopago/movimientos?limit=1000${qsAmp}`, []),
      loadSafe(`/api/mercadopago/pagos?limit=1000${qsAmp}`, []),
      loadSafe(`/api/mercadopago/resumen${qs}`, { extracto: {}, pagos: {} }),
      loadSafe(`/api/mercadopago/logs${qs}`, []),
      loadSafe('/api/tesoreria/cuentas', []),
      loadSafe('/api/metodos-pago', []),
      loadSafe(`/api/mercadopago/resumenes${qs}`, []),
      loadSafe(`/api/mercadopago/analytics?agrupacion=${anaAgrupacion}${anaDiasPreset ? `&dias=${anaDiasPreset}` : ''}${qsAmp}`, {}),
    ]);
    return { config, movimientos, pagos, resumen, logs, cuentas, cuentasMp, metodosPago, resumenesMensuales, analytics };
  };

  let state = await loadAll();

  const draw = () => {
    const { config, movimientos, pagos, resumen, logs, cuentas, cuentasMp, metodosPago, resumenesMensuales, analytics } = state;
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

    const analiticaTabHtml = `
      <div id="mp-analytics-kpis" class="mb-3"></div>
      <div class="ana-toolbar ve-toolbar-actions mb-3">
        <label class="text-sm">Período
          <select id="mp-ana-dias" aria-label="Período rápido">
            <option value="7" ${anaDiasPreset === '7' ? 'selected' : ''}>Últimos 7 días</option>
            <option value="14" ${anaDiasPreset === '14' ? 'selected' : ''}>Últimos 14 días</option>
            <option value="30" ${anaDiasPreset === '30' ? 'selected' : ''}>Últimos 30 días</option>
            <option value="60" ${anaDiasPreset === '60' ? 'selected' : ''}>Últimos 60 días</option>
            <option value="90" ${anaDiasPreset === '90' ? 'selected' : ''}>Últimos 90 días</option>
            <option value="" ${anaDiasPreset === '' ? 'selected' : ''}>Personalizado</option>
          </select>
        </label>
        <label class="text-sm">Segmentar por
          <select id="mp-ana-agrupacion" aria-label="Segmentar evolución por">
            <option value="dia" ${anaAgrupacion === 'dia' ? 'selected' : ''}>Día</option>
            <option value="semana" ${anaAgrupacion === 'semana' ? 'selected' : ''}>Semana</option>
            <option value="mes" ${anaAgrupacion === 'mes' ? 'selected' : ''}>Mes</option>
          </select>
        </label>
        <label class="text-sm">Desde <input type="date" id="mp-ana-desde" value="${esc(anaDesde)}" aria-label="Fecha desde" /></label>
        <label class="text-sm">Hasta <input type="date" id="mp-ana-hasta" value="${esc(anaHasta)}" aria-label="Fecha hasta" /></label>
        <button type="button" class="btn btn-secondary" id="mp-ana-refresh">Actualizar analítica</button>
      </div>
      <div id="mp-ana-chart" class="mb-3"></div>
      <div class="card mb-3">
        <div class="card-header">
          <div>
            <h2>Alertas Operativas</h2>
            <span class="muted text-sm">Ingresos sin venta vinculada, con venta pero sin cobro, y gastos pagos desde la cuenta. Sin fechas se muestran los últimos 30 días con datos.</span>
          </div>
        </div>
        <div class="actions" id="mp-analytics-alerts">
          <span class="badge badge-warn">Sin vincular a una venta: ${analytics?.alertas?.sin_vincular_count || 0}</span>
          <span class="badge badge-warn">Con venta pero sin cobro: ${analytics?.alertas?.sin_cobro_count || 0}</span>
          <span class="badge">Gastos pagos (egresos): ${analytics?.alertas?.egresos_count || 0}</span>
        </div>
      </div>
      <div class="card mb-3">
        <div class="card-header">
          <div>
            <h3>Facturación mensual cargada</h3>
            <span class="muted text-sm">Comprobantes de Mercado Pago, Mercado Libre y Mercado Envíos cargados como compras. Se muestra como control de cierre; no se suma a los KPIs de pagos para no duplicar deducciones.</span>
          </div>
          <div class="actions">
            <button type="button" class="btn btn-secondary mp-btn-factura">Cargar factura mensual</button>
          </div>
        </div>
        <div id="mp-ana-facturacion-resumen" class="mb-3 text-sm"></div>
        <div id="mp-ana-facturacion-sheet"></div>
      </div>
      <div class="form-grid">
        <div class="card">
          <div class="card-header"><h3>Por Medio de Pago</h3></div>
          <div id="mp-ana-medios-sheet"></div>
        </div>
        <div class="card">
          <div class="card-header"><h3>Por Rubro del Extracto</h3></div>
          <div id="mp-ana-rubros-sheet" class="mb-3"></div>
          <div class="card-header"><h3 id="mp-ana-serie-title">Serie Diaria de Ingresos</h3></div>
          <div id="mp-ana-serie-sheet"></div>
        </div>
      </div>
    `;

    const extractoTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Extracto de cuenta</h2>
            <span class="muted text-sm">Movimientos liquidados en Mercado Pago, ya clasificados por rubro. Descargarlos no crea ventas ni cobros: quedan guardados para revisar y conciliar.</span>
          </div>
          <div class="actions">
            <label>Cuenta
              <select id="mp-cuenta-select" class="mp-cuenta-select">
                ${cuentasMp && cuentasMp.length ? cuentaOptions : '<option value="">Cuenta principal</option>'}
              </select>
            </label>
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
            <button type="button" class="btn btn-secondary" id="mp-btn-conciliar-agrupada">Conciliar liquidaciones</button>
            <button type="button" class="btn mp-btn-factura">Cargar factura mensual</button>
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
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Cierres mensuales</h2>
            <span class="muted text-sm">Saldo de la cuenta Mercado Pago por período contra el saldo contable de la cuenta vinculada al cierre.</span>
          </div>
        </div>
        <div id="mp-resumenes-table"></div>
      </div>
    `;

    const pagosTabHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Operaciones de Mercado Pago</h2>
            <span class="muted text-sm">Todas las operaciones de la cuenta: cobros recibidos (ventas) y gastos pagos desde la cuenta (ej. publicidad). Solo los ingresos pueden cobrarse contra una venta.</span>
          </div>
          <div class="actions">
            <button type="button" class="btn btn-secondary" id="mp-btn-pagos">Importar pagos</button>
            <button type="button" class="btn" id="mp-btn-csv-pagos">Importar CSV de pagos</button>
            <input type="file" id="mp-file-pagos" accept=".csv,text/csv" hidden />
            <button type="button" class="btn btn-secondary" id="mp-btn-xlsx-detalle">Importar detalle XLSX</button>
            <input type="file" id="mp-file-xlsx" accept=".xlsx" hidden />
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
              <option value="${ESTADOS_PAGO_MP.AUTORIZADO}" ${pagoEstado === ESTADOS_PAGO_MP.AUTORIZADO ? 'selected' : ''}>Autorizado</option>
              <option value="${ESTADOS_PAGO_MP.PENDIENTE}" ${pagoEstado === ESTADOS_PAGO_MP.PENDIENTE ? 'selected' : ''}>Pendiente</option>
              <option value="${ESTADOS_PAGO_MP.EN_REVISION}" ${pagoEstado === ESTADOS_PAGO_MP.EN_REVISION ? 'selected' : ''}>En revisión</option>
              <option value="${ESTADOS_PAGO_MP.EN_MEDIACION}" ${pagoEstado === ESTADOS_PAGO_MP.EN_MEDIACION ? 'selected' : ''}>En mediación</option>
              <option value="${ESTADOS_PAGO_MP.RECHAZADO}" ${pagoEstado === ESTADOS_PAGO_MP.RECHAZADO ? 'selected' : ''}>Rechazado</option>
              <option value="${ESTADOS_PAGO_MP.CANCELADO}" ${pagoEstado === ESTADOS_PAGO_MP.CANCELADO ? 'selected' : ''}>Cancelado</option>
              <option value="${ESTADOS_PAGO_MP.DEVUELTO}" ${pagoEstado === ESTADOS_PAGO_MP.DEVUELTO ? 'selected' : ''}>Reembolsado</option>
              <option value="${ESTADOS_PAGO_MP.CONTRA_CARGO}" ${pagoEstado === ESTADOS_PAGO_MP.CONTRA_CARGO ? 'selected' : ''}>Contracargo</option>
            </select>
          </label>
        </div>
        <div id="mp-pagos-table"></div>
      </div>
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Resultado del canal</h2>
            <span class="muted text-sm">Bruto de pagos aprobados menos comisiones, financiación, envíos e impuestos del período. Las percepciones son recuperables (no son gasto).</span>
          </div>
          <div class="actions">
            <label>Desde
              <input type="date" id="mp-pyl-desde" />
            </label>
            <label>Hasta
              <input type="date" id="mp-pyl-hasta" />
            </label>
            <button type="button" class="btn btn-secondary" id="mp-pyl-btn">Actualizar</button>
          </div>
        </div>
        <div id="mp-pyl-kpis" class="mb-md"></div>
        <div id="mp-pyl-table"></div>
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
            <span class="muted text-sm">Pegá el token de tu aplicación de Mercado Pago. Siempre se muestra oculto.</span>
          </div>
          <div class="actions">
            <label>Cuenta
              <select class="mp-cuenta-select">
                ${cuentasMp && cuentasMp.length ? cuentaOptions : '<option value="">Cuenta principal</option>'}
              </select>
            </label>
            <button type="button" class="btn btn-secondary" id="mp-btn-nueva-cuenta">Agregar cuenta</button>
            <button type="button" class="btn mp-btn-factura">Cargar factura de servicio</button>
            <button type="button" class="btn" id="mp-btn-constancias">Constancias SIRTAC</button>
            <button type="button" class="btn btn-secondary" id="mp-btn-test">Probar conexión</button>
          </div>
        </div>
        <form id="mp-config-form" class="form-grid" data-tour="mp-config">
          <input type="hidden" name="cuenta_id" value="${esc(String(config.id || cuentaActivaId || ''))}" />
          <div class="full"><h3 class="config-section-title">Conexión</h3></div>
          <label>Nombre de la cuenta
            <input type="text" name="nombre_cuenta" value="${esc(config.nombre_cuenta || 'Cuenta Principal')}" />
          </label>
          <label>Token de acceso
            <div class="ve-toolbar-actions">
              <input type="password" name="access_token" id="mp-access-token" data-no-toggle="1" value="${esc(config.access_token || '')}" placeholder="APP_USR-..." autocomplete="off" />
              <button type="button" class="btn btn-sm" id="mp-toggle-secret">Ver</button>
            </div>
          </label>
          <label>Cuenta de tesorería vinculada
            <select name="cuenta_tesoreria_id">
              <option value="">-- Sin vincular --</option>
              ${[...(cuentas || []).filter(c => c.tipo === TIPOS_CUENTA_TESORERIA.BILLETERA), ...(cuentas || []).filter(c => Number(c.id) === Number(config.cuenta_tesoreria_id) && c.tipo !== TIPOS_CUENTA_TESORERIA.BILLETERA)].map(c => `<option value="${c.id}" ${Number(config.cuenta_tesoreria_id) === Number(c.id) ? 'selected' : ''}>${esc(c.nombre)} · ${esc(c.tipo || '')}${(c.plan_cuenta_codigo || c.plan_cuenta_codigo_efectivo) ? ` · ${esc(c.plan_cuenta_codigo || c.plan_cuenta_codigo_efectivo)}` : ''}</option>`).join('')}
            </select>
          </label>
          <div><button type="button" class="btn btn-sm" id="mp-btn-nueva-billetera">+ Nueva billetera</button></div>
          <label>Método de pago para cobros
            <select name="metodo_pago_id">
              <option value="">-- Automático --</option>
              ${(metodosPago || []).map(m => `<option value="${m.id}" ${Number(config.metodo_pago_id) === Number(m.id) ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('')}
            </select>
            <span class="muted text-sm">Automático usa el método MercadoPago al crear cobros desde pagos importados.</span>
          </label>
          <label>Fecha de corte histórico
            <input type="date" name="fecha_corte_historico" value="${esc(String(config.fecha_corte_historico || '').slice(0, 10))}" />
            <span class="muted text-sm">Los movimientos anteriores a esta fecha se marcan como históricos.</span>
          </label>
          <label>URL de notificación de pagos online
            <input type="url" name="url_notificacion" value="${esc(config.url_notificacion || '')}" placeholder="https://tu-dominio.com/api/mercadopago/notificaciones" />
            <span class="muted text-sm">Dirección pública que recibe el aviso cuando un cliente paga con el link de cobro. Dejala vacía si no usás cobro online.</span>
          </label>
          <label>Secreto de firma del webhook
            <input type="password" name="firma_secreta" value="${esc(config.firma_secreta || '')}" placeholder="Secreto de firma de tu aplicación en Mercado Pago" autocomplete="off" />
            <span class="muted text-sm">Valida que los avisos vengan realmente de Mercado Pago. Cargalo si usás la URL de notificación.</span>
          </label>
          <div class="full"><h3 class="config-section-title">Automatizaciones</h3></div>
          <label class="checkbox-label"><input type="checkbox" name="activo" ${Number(config.activo) ? 'checked' : ''} /> Integración activa</label>
          <label class="checkbox-label"><input type="checkbox" name="auto_crear_cobros" ${Number(config.auto_crear_cobros) ? 'checked' : ''} /> Crear cobro automático al importar pagos con coincidencia exacta</label>
          ${config.advertencia_doble_cobro ? '<div class="full"><span class="badge badge-warn">Mercado Libre también tiene cobro automático activo: pueden duplicarse los cobros</span></div>' : ''}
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
      actions: [{
        label: 'Sincronizar todo', primary: true,
        onClick: async () => {
          try {
            toast('Sincronizando extracto y pagos…');
            const res = await api('/api/mercadopago/sync/todo', { method: 'POST', body: JSON.stringify({ cuenta_id: cuentaActivaId || undefined }) });
            const errores = Object.entries(res || {}).filter(([, v]) => v && v.error).map(([k]) => k);
            toast(errores.length ? `Sincronización con errores en: ${errores.join(', ')}` : 'Sincronización completa', !errores.length ? false : true, errores.length ? true : false);
            await renderMpView();
          } catch (err) { toast(err.message, true); }
        },
      }],
      title: 'Mercado Pago',
      subtitle: 'Extracto de cuenta y pagos recibidos, con comisiones e impuestos ya clasificados por rubro.',
      kpiHtml,
      activeTab,
      onTabChange: (tabId) => { activeTab = tabId; },
      tabs: [
        { id: 'analitica', label: 'Analítica', html: analiticaTabHtml },
        { id: 'extracto', label: 'Extracto', badge: movimientos.length, html: extractoTabHtml },
        { id: 'pagos', label: 'Operaciones', badge: pagos.length, html: pagosTabHtml },
        { id: 'historial', label: 'Historial', html: logsTabHtml },
        { id: 'config', label: 'Configuración', html: configTabHtml },
      ],
      onAfterMount: () => {
        const deltaSub = (ana) => {
          const pct = ana?.comparativo?.variacion_pct;
          if (pct === null || pct === undefined) return 'Sin datos del período anterior';
          const n = Number(pct);
          const ant = ana?.comparativo?.total_anterior;
        return `${n > 0 ? '+' : ''}${n.toFixed(1).replace('.', ',')}% vs período anterior${ant !== undefined ? ` · Ant: ${fmtMoney(ant)}` : ''}`;
        };

        const renderAnalyticsSection = (ana) => {
          const k = ana?.kpis || {};
          renderKpiStrip(root.querySelector('#mp-analytics-kpis'), [
            { label: 'Bruto MP', value: fmtMoney(k.bruto_total || 0), tone: 'primary', sub: deltaSub(ana) },
            { label: 'Neto recibido', value: fmtMoney(k.neto_total || 0), tone: 'ok', sub: `${fmtSigned(-(k.deducciones_total || 0))} deducciones` },
            { label: 'Ticket promedio', value: fmtMoney(k.ticket_promedio || 0) },
            { label: 'Gastos pagos', value: fmtMoney(k.gastos_egresos_total || 0), sub: `${k.operaciones_egreso || 0} egresos` },
          ]);
          const alertsHost = root.querySelector('#mp-analytics-alerts');
          if (alertsHost) {
            const a = ana?.alertas || {};
            alertsHost.innerHTML = `
              <span class="badge badge-warn">Sin vincular a una venta: ${a.sin_vincular_count || 0}</span>
              <span class="badge badge-warn">Con venta pero sin cobro: ${a.sin_cobro_count || 0}</span>
              <span class="badge">Gastos pagos (egresos): ${a.egresos_count || 0}</span>
              <span class="badge badge-warn">En mediación: ${a.en_mediacion_count || 0}</span>
              <span class="badge badge-danger">Reembolsados: ${a.reembolsados_count || 0}</span>
              ${a.contracargos_count ? `<span class="badge badge-danger">Contracargos: ${a.contracargos_count}</span>` : ''}
              ${a.con_cobro_en_revision_count ? `<span class="badge badge-danger">Con cobro en revisión: ${a.con_cobro_en_revision_count}</span>` : ''}`;
          }
          const fm = ana?.facturacion_mensual || {};
          const fmHost = root.querySelector('#mp-ana-facturacion-resumen');
          if (fmHost) {
            fmHost.innerHTML = `Facturas: <strong>${esc(String(fm.cantidad || 0))}</strong> · Neto: <strong>${fmtMoney(fm.neto || 0)}</strong> · IVA: <strong>${fmtMoney(fm.iva || 0)}</strong> · Percepciones: <strong>${fmtMoney(fm.percepciones || 0)}</strong> · Total: <strong>${fmtMoney(fm.total || 0)}</strong> · Saldo transitoria: <strong>${fmtMoney(fm.saldo_transitoria || 0)}</strong> · Percepciones ya en pagos: <strong>${fmtMoney(fm.percepciones_en_pagos || 0)}</strong> · Diferencia: <strong>${fmtSigned(fm.diferencia_percepciones || 0)}</strong>`;
          }
          renderSpreadsheetTable(root.querySelector('#mp-ana-facturacion-sheet'), {
            rows: fm.facturas || [],
            compact: true,
            readOnly: true,
            emptyText: 'Todavía no hay facturas mensuales cargadas en este período.',
            columns: [
              { key: 'fecha', label: 'Fecha', width: 95, render: r => esc(fmtDateAr(r.fecha) || r.fecha || '-') },
              { label: 'Proveedor', width: 190, render: r => `<div>${esc(r.proveedor || '-')}</div><div class="muted text-sm">${esc(r.proveedor_cuit || '')}</div>` },
              { label: 'Factura', width: 150, render: r => `${esc(r.tipo_comprobante || '')} ${esc(r.numero || '-')}`.trim() },
              { key: 'concepto', label: 'Concepto', width: 190 },
              { label: 'Neto', width: 110, align: 'right', render: r => fmtMoney(r.neto) },
              { label: 'IVA', width: 110, align: 'right', render: r => fmtMoney(r.iva) },
              { label: 'Percepciones', width: 120, align: 'right', render: r => fmtMoney(r.percepciones) },
              { label: 'Total', width: 120, align: 'right', render: r => `<strong>${fmtMoney(r.total)}</strong>` },
            ],
          });
          {
            const dEl = root.querySelector('#mp-ana-desde');
            const hEl = root.querySelector('#mp-ana-hasta');
            if (dEl && ana?.rango?.desde && document.activeElement !== dEl) dEl.value = ana.rango.desde;
            if (hEl && ana?.rango?.hasta && document.activeElement !== hEl) hEl.value = ana.rango.hasta;
          }
          const agrActiva = ana?.agrupacion || anaAgrupacion;
          const tituloPeriodo = agrActiva === 'mes' ? 'mensual' : agrActiva === 'semana' ? 'semanal' : 'diaria';
          const labelPeriodo = (r) => {
            const f = String(r.fecha || '');
            if (agrActiva === 'mes') return `${f.slice(5, 7)}/${f.slice(0, 4)}`;
            return fmtDateAr(r.fecha) || r.fecha;
          };
          const serieRows = ana?.serie || ana?.serie_diaria || [];
          const serieTitleEl = root.querySelector('#mp-ana-serie-title');
          if (serieTitleEl) serieTitleEl.textContent = agrActiva === 'dia' ? 'Serie Diaria de Ingresos' : `Serie ${tituloPeriodo} de Ingresos`;
          const chartSeries = serieRows.map(r => {
            const brutoDia = Number(r.bruto || 0);
            const netoDia = Number(r.neto || 0);
            return {
              label: labelPeriodo(r),
              entradas: brutoDia,
              salidas: Number((brutoDia - netoDia).toFixed(2)),
            };
          });
          renderComboFlowChart(root.querySelector('#mp-ana-chart'), {
            series: chartSeries,
            formatValue: (v) => fmtMoney(v),
            title: `Evolución ${tituloPeriodo} de ingresos`,
            subtitle: 'Barras por período: bruto (+) y deducciones (−).',
            legendEntradas: 'Bruto (+)',
            legendSalidas: 'Deducciones (−)',
            showSaldoLine: false,
            showProjectionLegend: false,
            showMinLine: false,
            emptyText: 'Sin datos en el período seleccionado.',
          });
          renderSpreadsheetTable(root.querySelector('#mp-ana-medios-sheet'), {
            rows: ana?.por_medio || [],
            compact: true,
            readOnly: true,
            columns: [
              { key: 'medio', label: 'Medio', width: 180 },
              { key: 'count', label: 'Operaciones', width: 70, align: 'right' },
              { label: 'Bruto', width: 120, align: 'right', render: r => fmtMoney(r.bruto) },
              { label: 'Neto', width: 120, align: 'right', render: r => fmtMoney(r.neto) },
            ],
          });
          renderSpreadsheetTable(root.querySelector('#mp-ana-rubros-sheet'), {
            rows: ana?.por_rubro || [],
            compact: true,
            readOnly: true,
            columns: [
              { key: 'categoria', label: 'Rubro', width: 220 },
              { key: 'cantidad', label: 'Movimientos', width: 70, align: 'right' },
              { label: 'Ingresos', width: 120, align: 'right', render: r => fmtMoney(r.ingresos) },
              { label: 'Egresos', width: 120, align: 'right', render: r => fmtMoney(r.egresos) },
            ],
          });
          renderDataTable(root.querySelector('#mp-ana-serie-sheet'), {
            rows: serieRows.slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))),
            selectable: false,
            paginate: true,
            pageSize: 15,
            emptyText: 'Sin datos en el período seleccionado.',
            exportFilename: `detalle-${agrActiva}-mp.csv`,
            columns: [
              { key: 'fecha', label: agrActiva === 'dia' ? 'Fecha' : 'Período', width: 115, render: r => esc(labelPeriodo(r)) },
              { key: 'count', label: 'Operaciones', width: 110, align: 'right' },
              { key: 'bruto', label: 'Bruto', width: 130, align: 'right', render: r => fmtMoney(r.bruto) },
              { key: 'neto', label: 'Neto', width: 130, align: 'right', render: r => fmtMoney(r.neto) },
            ],
          });
        };
        renderAnalyticsSection(analytics);
        const cargarAnaliticaMp = async () => {
          const params = new URLSearchParams();
          if (cuentaActivaId) params.set('cuenta_id', cuentaActivaId);
          params.set('agrupacion', anaAgrupacion);
          if (anaDiasPreset) params.set('dias', anaDiasPreset);
          if (anaDesde) params.set('desde', anaDesde);
          if (anaHasta) params.set('hasta', anaHasta);
          const qsStr = params.toString();
          const fresh = await loadSafe(`/api/mercadopago/analytics${qsStr ? `?${qsStr}` : ''}`, null);
          if (fresh) renderAnalyticsSection(fresh);
        };
        root.querySelector('#mp-ana-refresh')?.addEventListener('click', cargarAnaliticaMp);
        root.querySelector('#mp-ana-agrupacion')?.addEventListener('change', (e) => { anaAgrupacion = e.target.value; localStorage.setItem('mp_ana_agrupacion', anaAgrupacion); cargarAnaliticaMp(); });
        root.querySelector('#mp-ana-dias')?.addEventListener('change', (e) => {
          anaDiasPreset = e.target.value;
          localStorage.setItem('mp_ana_dias', anaDiasPreset);
          if (anaDiasPreset) {
            anaDesde = ''; anaHasta = '';
            const dEl = root.querySelector('#mp-ana-desde');
            const hEl = root.querySelector('#mp-ana-hasta');
            if (dEl) dEl.value = '';
            if (hEl) hEl.value = '';
          }
          cargarAnaliticaMp();
        });
        const limpiarPresetMp = () => {
          if (!anaDiasPreset) return;
          anaDiasPreset = '';
          localStorage.setItem('mp_ana_dias', '');
          const sEl = root.querySelector('#mp-ana-dias');
          if (sEl) sEl.value = '';
        };
        root.querySelector('#mp-ana-desde')?.addEventListener('change', (e) => { anaDesde = e.target.value; limpiarPresetMp(); cargarAnaliticaMp(); });
        root.querySelector('#mp-ana-hasta')?.addEventListener('change', (e) => { anaHasta = e.target.value; limpiarPresetMp(); cargarAnaliticaMp(); });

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
                label: 'Comisión',
                align: 'right',
                render: r => fmtDeduccion(Math.abs(Number(r.comision || 0))),
              },
              {
                label: 'Impuestos',
                align: 'right',
                render: r => fmtDeduccion(Math.abs(Number(r.impuestos || 0))),
              },
              {
                label: 'Neto',
                align: 'right',
                render: r => `${esc(fmtSigned(r.monto_neto || 0))}${Number(r.es_historico) ? ' <span class="badge badge-muted">Histórico</span>' : ''}`,
              },
            ],
          });
        };

        const resumenHost = root.querySelector('#mp-resumenes-table');
        if (resumenHost) {
          renderDataTable(resumenHost, {
            rows: resumenesMensuales || [],
            emptyText: 'Todavía no hay cierres mensuales importados.',
            exportFilename: 'cierres-mensuales-mercadopago.csv',
            columns: [
              { label: 'Período', render: r => esc(r.periodo || '-') },
              { label: 'Saldo inicial', align: 'right', render: r => fmtMoney(r.saldo_inicial || 0) },
              { label: 'Créditos', align: 'right', render: r => fmtMoney(r.creditos || 0) },
              { label: 'Débitos', align: 'right', render: r => `<span class="muted">${fmtSigned(r.debitos || 0)}</span>` },
              { label: 'Flujo neto', align: 'right', render: r => fmtSigned(r.flujo_neto || 0) },
              { label: 'Saldo final', align: 'right', render: r => `<strong>${fmtMoney(r.saldo_final || 0)}</strong>` },
              { label: 'Saldo contable al cierre', align: 'right', render: r => r.saldo_contable_cierre === null || r.saldo_contable_cierre === undefined ? '<span class="muted">-</span>' : fmtMoney(r.saldo_contable_cierre) },
              { label: 'Diferencia', align: 'right', render: r => r.diferencia === null || r.diferencia === undefined ? '<span class="muted">-</span>' : esc(fmtSigned(r.diferencia)) },
            ],
          });
        }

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
              { label: 'Estado', render: r => pagoBadge(r.estado, r.estado_detalle, r.monto_reembolsado) },
              {
                label: 'Sentido',
                render: r => r.sentido === 'egreso'
                  ? '<span class="badge badge-warn">Gasto</span>'
                  : '<span class="badge badge-ok">Ingreso</span>',
              },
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
                render: r => {
                  const ventaHtml = r.venta_id
                    ? `<a href="/ventas/${r.venta_id}" data-link class="link-primary">${esc(r.venta_numero || `#${r.venta_id}`)}</a>`
                    : '<span class="muted">Sin vincular</span>';
                  const cobroHtml = r.cobro_numero ? `<div class="muted text-sm">Cobro <a href="/tesoreria/cobros" data-link class="link-primary">${esc(r.cobro_numero)}</a></div>` : '';
                  const estadoPago = String(r.estado || '').toLowerCase();
                  const enRevision = [ESTADOS_PAGO_MP.EN_MEDIACION, ESTADOS_PAGO_MP.DEVUELTO, ESTADOS_PAGO_MP.CONTRA_CARGO].includes(estadoPago);
                  const accionHtml = r.cobro_id
                    ? (enRevision ? '<span class="badge badge-warn">Cobro en revisión</span>' : '<span class="badge badge-ok">Cobrado</span>')
                    : (r.sentido === 'egreso' && r.pago_gasto_id
                      ? '<span class="badge badge-ok">Gasto registrado</span>'
                      : '');
                  const gastoHtml = r.gasto_pago_numero ? `<div class="muted text-sm">Pago gasto ${esc(r.gasto_pago_numero)}</div>` : '';
                  return `<div class="actions">${ventaHtml}${accionHtml}</div>${cobroHtml}${gastoHtml}`;
                },
              },
              {
                label: 'Acciones',
                align: 'center',
                render: r => {
                  const verBtn = renderActionBtn({ icon: 'view', title: 'Ver detalle de la operación', attrs: { 'data-mp-detalle': r.id } });
                  if (r.cobro_id) return `<div class="actions">${verBtn}</div>`;
                  const estadoPago = String(r.estado || '').toLowerCase();
                  if (r.sentido === 'egreso') {
                    if (![ESTADOS_PAGO_MP.APROBADO, ESTADOS_PAGO_MP.AUTORIZADO].includes(estadoPago)) return `<div class="actions">${verBtn}<span class="muted">No registrable</span></div>`;
                    return r.pago_gasto_id
                      ? `<div class="actions">${verBtn}</div>`
                      : `<div class="actions">${verBtn}${renderActionBtn({ icon: 'pay', title: 'Cargar gasto desde la operación', attrs: { 'data-mp-gasto': r.id } })}</div>`;
                  }
                  if (estadoPago !== ESTADOS_PAGO_MP.APROBADO) return `<div class="actions">${verBtn}<span class="muted">No cobrable</span></div>`;
                  return `<div class="actions">${verBtn}${renderActionBtn({ icon: r.venta_id ? 'collect' : 'link', title: r.venta_id ? 'Crear cobro desde el pago' : 'Vincular a una venta', attrs: { 'data-mp-cobro': r.id } })}</div>`;
                },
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
              { label: 'Concepto', render: r => esc(r.entidad === 'extracto' ? 'Extracto de cuenta' : r.entidad === 'pagos' ? 'Operaciones' : (r.entidad || '-')) },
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

        const cargarPyl = async () => {
          const desdeEl = root.querySelector('#mp-pyl-desde');
          const hastaEl = root.querySelector('#mp-pyl-hasta');
          const kpiHost = root.querySelector('#mp-pyl-kpis');
          const tablaHost = root.querySelector('#mp-pyl-table');
          if (!desdeEl || !hastaEl || !kpiHost || !tablaHost) return;
          if (!desdeEl.value || !hastaEl.value) {
            const ahora = new Date();
            desdeEl.value = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-01`;
            hastaEl.value = ahora.toISOString().slice(0, 10);
          }
          try {
            const qsPyl = `?desde=${desdeEl.value}&hasta=${hastaEl.value}${cuentaActivaId ? `&cuenta_id=${cuentaActivaId}` : ''}`;
            const pyl = await api(`/api/mercadopago/resumen/pyl${qsPyl}`);
            renderKpiStrip(kpiHost, [
              { label: 'Pagos aprobados', value: String(pyl.cantidad || 0), tone: 'info' },
              { label: 'Bruto', value: fmtMoney(pyl.bruto || 0), tone: 'info' },
              { label: 'Deducciones MP', value: fmtMoney(pyl.deducciones_mp || 0), tone: 'warn' },
              { label: 'Neto recibido', value: fmtMoney(pyl.neto_recibido || 0), tone: 'ok' },
            ]);
            renderDataTable(tablaHost, {
              rows: [
                { concepto: 'Ventas brutas (pagos aprobados)', monto: pyl.bruto || 0, fuerte: true },
                ...(Number(pyl.monto_reembolsado || 0) > 0 ? [{ concepto: 'Reembolsos parciales', monto: -(pyl.monto_reembolsado || 0) }] : []),
                { concepto: 'Comisión de Mercado Pago', monto: -(pyl.comision_mp || 0) },
                { concepto: 'Costo de financiación (cuotas)', monto: -(pyl.costo_cuotas || 0) },
                { concepto: 'Costo de envío', monto: -(pyl.costo_envio || 0) },
                { concepto: 'Percepciones retenidas (recuperables)', monto: -(pyl.percepciones || 0) },
                { concepto: 'Impuestos sobre servicios digitales', monto: -(pyl.servicios_digitales || 0) },
                { concepto: 'Neto recibido', monto: pyl.neto_recibido || 0, fuerte: true },
              ],
              selectable: false,
              emptyText: 'Sin pagos aprobados en el período.',
              columns: [
                { label: 'Concepto', render: r => r.fuerte ? `${esc(r.concepto)}` : esc(r.concepto) },
                { label: 'Monto', align: 'right', render: r => r.fuerte ? `<strong>${fmtMoney(r.monto)}</strong>` : esc(fmtSigned(r.monto)) },
              ],
            });
          } catch (err) {
            toast(err.message, true);
          }
        };
        cargarPyl();
        root.querySelector('#mp-pyl-btn')?.addEventListener('click', () => cargarPyl());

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

        root.querySelector('#mp-btn-conciliar-agrupada')?.addEventListener('click', async (ev) => {
          await conBloqueo(ev.currentTarget, async () => {
            try {
              const res = await api('/api/mercadopago/conciliacion/agrupada', { method: 'POST', body: JSON.stringify({ cuenta_id: cuentaActivaId || undefined }) });
              await refresh(`Liquidaciones conciliadas: ${res.conciliados} (pendientes ${res.pendientes_liquidacion})`);
            } catch (err) { toast(err.message, true); }
          });
        });

        const btnXlsx = root.querySelector('#mp-btn-xlsx-detalle');
        const inputXlsx = root.querySelector('#mp-file-xlsx');
        btnXlsx?.addEventListener('click', () => inputXlsx?.click());
        inputXlsx?.addEventListener('change', async () => {
          const file = inputXlsx.files?.[0];
          if (!file) return;
          await conBloqueo(btnXlsx, async () => {
            try {
              const bytes = new Uint8Array(await file.arrayBuffer());
              let bin = '';
              for (let i = 0; i < bytes.length; i += 0x8000) {
                bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
              }
              const res = await api('/api/mercadopago/transacciones/importar-xlsx', {
                method: 'POST',
                body: JSON.stringify({ archivo_base64: btoa(bin), nombre_archivo: file.name, cuenta_id: cuentaActivaId || undefined }),
              });
              await refresh(`Detalle importado: ${res.total} operaciones (${res.creados} nuevas, ${res.actualizados} enriquecidas)`);
            } catch (err) { toast(err.message, true); }
            inputXlsx.value = '';
          });
        });

        const abrirModalDetalle = (mpPagoId) => {
          const pago = pagos.find(p => Number(p.id) === Number(mpPagoId));
          if (!pago) return;
          const cuotas = Number(pago.cuotas || 1);
          const montoRow = (label, html) => `
            <div class="mp-monto-row">
              <span class="muted">${esc(label)}</span>
              <span class="mp-monto-valor">${html}</span>
            </div>`;
          const modal = createModal({
            title: `Operación de Mercado Pago #${esc(pago.payment_id || pago.id)}`,
            size: 'md',
            bodyHtml: `
              <div class="form-grid mb-md">
                <div><div class="muted text-sm">Estado</div><div>${pagoBadge(pago.estado, pago.estado_detalle, pago.monto_reembolsado)}</div></div>
                <div><div class="muted text-sm">Sentido</div><div>${pago.sentido === 'egreso' ? '<span class="badge badge-warn">Gasto</span>' : '<span class="badge badge-ok">Ingreso</span>'}</div></div>
                <div><div class="muted text-sm">Fecha</div><div>${esc(fmtDateAr(pago.fecha_creacion) || pago.fecha_creacion || '-')}</div></div>
                <div><div class="muted text-sm">Liberación</div><div>${esc(fmtDateAr(pago.fecha_liberacion) || pago.fecha_liberacion || '-')}</div></div>
                <div><div class="muted text-sm">Medio de pago</div><div>${esc(pago.medio_pago || '-')}${cuotas > 1 ? ` · ${cuotas} cuotas` : ''}</div></div>
                <div><div class="muted text-sm">Referencia externa</div><div>${esc(pago.external_reference || '-')}</div></div>
                <div><div class="muted text-sm">Orden de Mercado Pago</div><div>${esc(pago.order_id || '-')}</div></div>
                <div><div class="muted text-sm">Histórico</div><div>${Number(pago.es_historico) ? 'Sí' : 'No'}</div></div>
                ${pago.descripcion ? `<div class="full"><div class="muted text-sm">Descripción</div><div>${esc(pago.descripcion)}</div></div>` : ''}
              </div>
              <h3 class="config-section-title">Montos</h3>
              <div class="mb-md">
                ${montoRow('Bruto', fmtMoney(pago.bruto || 0))}
                ${montoRow('Comisión de Mercado Pago', fmtDeduccion(pago.comision_mp))}
                ${montoRow('Costo de financiación', fmtDeduccion(pago.costo_cuotas))}
                ${montoRow('Impuestos', `${fmtDeduccion(pago.impuestos)}${desgloseImpuestosPago(pago)}`)}
                ${montoRow('Envío', fmtDeduccion(pago.costo_envio))}
                ${Number(pago.monto_reembolsado || 0) > 0 ? montoRow('Monto reembolsado', fmtMoney(pago.monto_reembolsado)) : ''}
                ${montoRow('Neto recibido', `<strong>${fmtMoney(pago.neto_recibido || 0)}</strong>`)}
              </div>
              <h3 class="config-section-title">Vinculación</h3>
              <div class="form-grid">
                <div><div class="muted text-sm">Venta</div><div>${pago.venta_id ? `<a href="/ventas/${pago.venta_id}" data-link class="link-primary">${esc(pago.venta_numero || `#${pago.venta_id}`)}</a>` : '<span class="muted">Sin vincular</span>'}</div></div>
                <div><div class="muted text-sm">Cobro</div><div>${pago.cobro_numero ? `<a href="/tesoreria/cobros" data-link class="link-primary">${esc(pago.cobro_numero)}</a>` : (pago.cobro_id ? `<a href="/tesoreria/cobros" data-link class="link-primary">#${pago.cobro_id}</a>` : '<span class="muted">Sin cobro</span>')}</div></div>
                <div><div class="muted text-sm">Pago de gasto</div><div>${pago.gasto_pago_numero ? esc(pago.gasto_pago_numero) : (pago.pago_gasto_id ? `#${pago.pago_gasto_id}` : '<span class="muted">Sin gasto</span>')}</div></div>
              </div>
            `,
            footerHtml: `
              <button type="button" class="btn btn-secondary" data-modal-close>Cerrar</button>
            `,
            onMount: (el) => {
              el.querySelector('[data-modal-close]')?.addEventListener('click', () => modal.close());
            },
          });
        };

        const abrirModalCobro = async (mpPagoId) => {
          let data;
          try {
            data = await api(`/api/mercadopago/pagos/${mpPagoId}/sugerencias`);
          } catch (err) { toast(err.message, true); return; }
          const sugerencias = data.sugerencias || [];
          const motivoLabel = (m) => (m === 'orden_meli' ? 'Orden de Mercado Libre' : m === 'referencia_exacta' ? 'La referencia coincide con el número de venta' : 'Monto y fecha coinciden');
          const modal = createModal({
            title: 'Vincular pago con una venta',
            size: 'md',
            bodyHtml: `
              <div class="form-grid">
                <div>
                  <strong>Pago</strong> <code>#${esc(data.pago?.payment_id || mpPagoId)}</code>
                  <div class="muted text-sm">Bruto ${fmtMoney(data.pago?.bruto || 0)} · Neto ${fmtMoney(data.pago?.neto_recibido || 0)}${Number(data.pago?.monto_reembolsado || 0) > 0 ? ` · Reembolso ${fmtMoney(data.pago.monto_reembolsado)}` : ''}</div>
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
                <label class="checkbox-label"><input type="checkbox" id="mp-cobro-solo-vincular" /> Solo vincular a la venta (no crear cobro)</label>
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
                    if (el.querySelector('#mp-cobro-solo-vincular')?.checked) {
                      await api(`/api/mercadopago/pagos/${mpPagoId}/vincular-venta`, { method: 'PUT', body: JSON.stringify({ venta_id: ventaId }) });
                      modal.close();
                      await refresh('Pago vinculado a la venta');
                    } else {
                      await api(`/api/mercadopago/pagos/${mpPagoId}/crear-cobro`, { method: 'POST', body: JSON.stringify({ venta_id: ventaId }) });
                      modal.close();
                      await refresh('Cobro de Mercado Pago creado');
                    }
                  } catch (err) { toast(err.message, true); }
                });
              });
            },
          });
        };

        const abrirModalGasto = async (mpPagoId) => {
          const pago = pagos.find(p => Number(p.id) === Number(mpPagoId));
          if (!pago) return;
          const desc = String(pago.descripcion || '');
          const proveedorSugerido = /facebk|facebook|meta/i.test(desc) ? 'Meta'
            : /google/i.test(desc) ? 'Google'
              : /tiktok/i.test(desc) ? 'TikTok' : '';
          const planSugerido = /facebk|facebook|meta|google|tiktok|publicidad|ads/i.test(desc) ? '5.2.10'
            : /dux|twilio|sendgrid|microsoft|software|suscrip/i.test(desc) ? '5.2.03'
              : /telecentro|edesur|metrogas|luz|gas|internet|telefon/i.test(desc) ? '5.2.01'
                : /arca|afip|impuesto/i.test(desc) ? '5.2.05' : '5.2.07';
          const opcionesPlan = [
            ['5.2.10', 'Publicidad y Marketing'],
            ['5.2.01', 'Servicios Públicos'],
            ['5.2.03', 'Honorarios y Servicios Profesionales'],
            ['5.2.05', 'Impuestos, Tasas y Contribuciones'],
            ['5.2.07', 'Otros Gastos Operativos'],
            ['5.1.02', 'Gastos de Producción y Taller'],
          ];
          const modal = createModal({
            title: 'Cargar gasto desde la operación',
            size: 'md',
            bodyHtml: `
              <form id="mp-gasto-form" class="form-grid">
                <div>
                  <strong>Operación</strong> <code>#${esc(pago.payment_id || mpPagoId)}</code>
                  <div class="muted text-sm">${esc(desc || 'Sin detalle')} · ${fmtMoney(Math.abs(Number(pago.neto_recibido || 0)) || Math.abs(Number(pago.bruto || 0)))}</div>
                </div>
                <label>Proveedor
                  <input type="text" name="proveedor_nombre" value="${esc(proveedorSugerido)}" placeholder="Ej: Meta" required />
                </label>
                <label>CUIT del proveedor
                  <input type="text" name="proveedor_cuit" placeholder="Opcional" />
                </label>
                <label>Categoría del gasto
                  <select name="plan_cuenta_codigo">
                    ${opcionesPlan.map(([cod, nombre]) => `<option value="${cod}" ${planSugerido === cod ? 'selected' : ''}>${cod} — ${nombre}</option>`).join('')}
                  </select>
                </label>
                <div class="full modal-footer">
                  <button type="button" class="btn btn-secondary" data-modal-close>Cancelar</button>
                  <button type="submit" class="btn btn-primary">Crear gasto</button>
                </div>
              </form>
            `,
            onMount: (el) => {
              el.querySelector('[data-modal-close]')?.addEventListener('click', () => modal.close());
              el.querySelector('#mp-gasto-form')?.addEventListener('submit', async (ev) => {
                ev.preventDefault();
                const fd = new FormData(ev.target);
                try {
                  await api(`/api/mercadopago/pagos/${mpPagoId}/crear-gasto`, {
                    method: 'POST',
                    body: JSON.stringify({
                      proveedor_nombre: fd.get('proveedor_nombre'),
                      proveedor_cuit: fd.get('proveedor_cuit') || undefined,
                      plan_cuenta_codigo: fd.get('plan_cuenta_codigo'),
                    }),
                  });
                  modal.close();
                  await refresh('Gasto registrado desde la operación');
                } catch (err) { toast(err.message, true); }
              });
            },
          });
        };

        if (pagoHost) {
          pagoHost.querySelectorAll('[data-mp-detalle]').forEach(btn => {
            btn.addEventListener('click', () => abrirModalDetalle(btn.dataset.mpDetalle));
          });
          pagoHost.querySelectorAll('[data-mp-gasto]').forEach(btn => {
            btn.addEventListener('click', () => abrirModalGasto(btn.dataset.mpGasto));
          });
          pagoHost.querySelectorAll('[data-mp-cobro]').forEach(btn => {
            btn.addEventListener('click', () => abrirModalCobro(btn.dataset.mpCobro));
          });
        }
        bindCsvImport('#mp-btn-csv-pagos', '#mp-file-pagos', '/api/mercadopago/pagos/importar-csv', 'Pagos CSV importados');

        root.querySelectorAll('.mp-cuenta-select').forEach((sel) => {
          sel.addEventListener('change', async (e) => {
            selectedCuentaId = Number(e.target.value || 0) || null;
            if (selectedCuentaId) localStorage.setItem('mp_cuenta_id', String(selectedCuentaId));
            else localStorage.removeItem('mp_cuenta_id');
            state = await loadAll();
            draw();
          });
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

        const openFacturaModal = () => {
          const modal = createModal({
            title: 'Cargar factura de servicio',
            size: 'lg',
            bodyHtml: `
              <form id="mp-factura-form" class="form-grid">
                <div class="full muted text-sm">Tal como figura en el PDF.</div>
                <label>Proveedor
                  <div id="mp-factura-proveedor"></div>
                </label>
                <label>Fecha de emisión
                  <input type="date" name="fecha" required />
                </label>
                <label>Número de factura
                  <input type="text" name="numero" placeholder="FA-A 0001-00000001" required />
                </label>
                <label>Período
                  <input type="month" name="periodo" />
                </label>
                <label>CAE
                  <input type="text" name="cae" placeholder="Opcional" />
                </label>
                <label>Vencimiento CAE
                  <input type="date" name="cae_vto" />
                </label>
                <label>Cancelar desde transitoria $
                  <input type="number" step="0.01" min="0" name="transitoria_monto" placeholder="Vacío = neto · 0 = cobro bruto" />
                </label>
                <div class="full">
                  <h4>Ítems</h4>
                  <div id="mp-items-sheet"></div>
                </div>
                <div class="full" id="mp-factura-imp-card"></div>
                <div class="full" id="mp-factura-totales"></div>
                <div class="full modal-footer">
                  <button type="button" class="btn btn-secondary" data-modal-close>Cancelar</button>
                  <button type="submit" class="btn btn-primary">Cargar factura</button>
                </div>
              </form>
            `,
            onMount: (el) => {
              let proveedorSel = null;
              const facturaItems = [{
                descripcion: '',
                precio_unitario: 0,
                impuestos_ids: [],
                alicuota_iva: 21,
                subtotal: 0,
              }];
              const facturaImpuestos = [];
              let impCatalogMapRef = new Map();
              let impCatalogOptionsRef = [];
              let defaultIvaImpRef = null;
              const actualizarTotales = () => {
                syncComprobanteTotals(el.querySelector('#mp-factura-totales'), facturaItems, impCatalogMapRef, { extraImpuestos: facturaImpuestos });
              };
              const renderItemsSheet = () => {
                renderSpreadsheetTable(el.querySelector('#mp-items-sheet'), {
                  rows: facturaItems,
                  compact: true,
                  showDirty: false,
                  emptyText: 'Sin ítems cargados.',
                  columns: [
                    {
                      key: 'descripcion',
                      label: 'Descripción',
                      type: 'text',
                      editable: () => true,
                      recomputeOnRowChange: true,
                    },
                    {
                      key: 'precio_unitario',
                      label: 'Precio',
                      type: 'number',
                      step: 0.01,
                      min: 0,
                      align: 'right',
                      editable: () => true,
                      recomputeOnRowChange: true,
                      parse: v => Math.max(0, Number(v) || 0),
                      render: l => fmtMoney(l.precio_unitario),
                    },
                    {
                      key: 'impuestos_ids',
                      label: 'Impuestos',
                      type: 'chips',
                      placeholder: 'Sin impuestos...',
                      editable: () => true,
                      recomputeOnRowChange: true,
                      options: impCatalogOptionsRef,
                      getValue: l => parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json).map(String),
                      render: l => {
                        const ids = parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json);
                        if (!ids.length) return '<span class="muted">-</span>';
                        return ids.map(iid => {
                          const imp = impCatalogMapRef.get(iid);
                          return `<span class="badge badge-muted sx-4aa43e">${esc(imp ? `${imp.nombre} ${imp.alicuota}%` : `#${iid}`)}</span>`;
                        }).join('');
                      },
                    },
                    {
                      key: 'subtotal',
                      label: 'Subtotal',
                      type: 'readonly',
                      align: 'right',
                      nowrap: true,
                      render: l => `<strong>${fmtMoney(l.subtotal || 0)}</strong>`,
                    },
                  ],
                  defaultNewRow: () => ({
                    descripcion: '',
                    precio_unitario: 0,
                    impuestos_ids: defaultIvaImpRef ? [String(defaultIvaImpRef.id)] : [],
                    alicuota_iva: Number(defaultIvaImpRef?.alicuota_defecto || 21),
                    subtotal: 0,
                  }),
                  onCreateRow: ({ row }) => {
                    if (!String(row.descripcion || '').trim()) return false;
                    const { __isNew, ...cleanRow } = row;
                    cleanRow.subtotal = Number(Number(cleanRow.precio_unitario || 0).toFixed(2));
                    facturaItems.push(cleanRow);
                    actualizarTotales();
                    renderItemsSheet();
                    return false;
                  },
                  onDeleteRow: (_row, idx) => {
                    facturaItems.splice(idx, 1);
                    renderItemsSheet();
                    actualizarTotales();
                  },
                  onCellChange: ({ rowIndex, key }) => {
                    const row = facturaItems[rowIndex];
                    if (row) {
                      if (key === 'impuestos_ids') {
                        const ids = parseImpuestosIds(row.impuestos_ids);
                        const ivaChip = ids.map(id => impCatalogMapRef.get(id)).find(i => i?.tipo === TIPOS_IMPUESTO.IVA);
                        row.alicuota_iva = ivaChip ? Number(ivaChip.alicuota ?? ivaChip.alicuota_defecto ?? 0) : 0;
                      }
                      row.subtotal = Number(Number(row.precio_unitario || 0).toFixed(2));
                    }
                    actualizarTotales();
                  },
                });
              };
              renderItemsSheet();
              loadSafe('/api/impuestos?solo_activos=1&aplica_a=compras', []).then(list => {
                const cfgList = Array.isArray(list) ? list : [];
                const meta = buildComprobanteCatalogMeta(cfgList, 21, { aplicaA: 'compras' });
                impCatalogMapRef = meta.impCatalogMap;
                impCatalogOptionsRef = meta.impCatalogOptions;
                defaultIvaImpRef = meta.defaultIvaImp;
                if (meta.defaultIvaImp) {
                  facturaItems.forEach(l => {
                    l.impuestos_ids = [String(meta.defaultIvaImp.id)];
                    l.alicuota_iva = Number(meta.defaultIvaImp.alicuota_defecto || 21);
                  });
                }
                renderItemsSheet();
                mountGlobalImpuestosSection(el.querySelector('#mp-factura-imp-card'), {
                  impuestos: facturaImpuestos,
                  otrosImpuestosConfig: cfgList,
                  editable: true,
                  aplicaA: 'compras',
                  getContactoId: () => proveedorSel?.id || null,
                  getLineas: () => facturaItems.map(l => ({
                    subtotal: Number(l.subtotal || 0),
                    alicuota_iva: Number(l.alicuota_iva || 0),
                  })),
                  getCaracter: () => 'fiscal',
                  getTipoComprobante: () => 'FA-A',
                  onTotalsChange: () => actualizarTotales(),
                });
                actualizarTotales();
              });
              loadSafe('/api/contactos?es_proveedor=1', []).then(list => {
                const provs = Array.isArray(list) ? list : [];
                const precargado = provs.find(c => ['30703088534', '30715686054'].includes(String(c.cuit || '').replace(/\D+/g, '')))
                  || provs.find(c => /mercado\s*pago/i.test(c.nombre || ''))
                  || null;
                if (precargado) proveedorSel = precargado;
                mountComprobanteContactoCombo(el.querySelector('#mp-factura-proveedor'), {
                  name: 'proveedor_id',
                  value: precargado ? String(precargado.id) : '',
                  placeholder: 'Buscar o crear proveedor...',
                  contactos: provs,
                  quickCreateFn: (q) => quickCreateProveedor(q, { es_taller: false }),
                  onCreated: (created) => { proveedorSel = created.raw || null; },
                  onSelect: (it) => { proveedorSel = it?.raw || null; },
                });
              });
              el.querySelector('[data-modal-close]')?.addEventListener('click', () => modal.close());
              el.querySelector('#mp-factura-form')?.addEventListener('submit', async (ev) => {
                ev.preventDefault();
                const fd = new FormData(ev.target);
                const items = facturaItems
                  .filter(it => Number(it.precio_unitario) > 0)
                  .map(it => ({
                    descripcion: String(it.descripcion || '').trim() || 'Ítem de factura',
                    cantidad: 1,
                    precio_unitario: Number(it.precio_unitario || 0),
                    alicuota_iva: Number(it.alicuota_iva || 0),
                  }));
                const cuitProv = String(proveedorSel?.cuit || '').replace(/\D+/g, '');
                const conceptoDerivado = cuitProv === '30703088534'
                  ? 'meli_comisiones'
                  : cuitProv === '30715686054'
                    ? 'meli_envios'
                    : 'mp_comisiones';
                const percepciones = facturaImpuestos
                  .filter(p => Number(p.monto || 0) > 0)
                  .map(p => ({
                    impuesto_id: p.impuesto_id ? Number(p.impuesto_id) : undefined,
                    nombre: p.nombre || 'Percepción',
                    tipo: p.tipo || TIPOS_IMPUESTO.PERCEPCION,
                    alicuota: Number(p.alicuota || 0),
                    monto: Number(p.monto || 0),
                  }));
                try {
                  const res = await api('/api/mercadopago/facturas/cargar', {
                    method: 'POST',
                    body: JSON.stringify({
                      concepto: conceptoDerivado,
                      proveedor_id: proveedorSel?.id || undefined,
                      proveedor_nombre: proveedorSel?.nombre || undefined,
                      proveedor_cuit: proveedorSel?.cuit || undefined,
                      fecha: fd.get('fecha'),
                      numero: fd.get('numero'),
                      periodo: fd.get('periodo') || undefined,
                      items,
                      cae: fd.get('cae') || undefined,
                      cae_vto: fd.get('cae_vto') || undefined,
                      percepciones,
                      transitoria_monto: fd.get('transitoria_monto') ? Number(fd.get('transitoria_monto')) : undefined,
                      cuenta_id: cuentaActivaId || undefined,
                    }),
                  });
                  modal.close();
                  toast(`Factura cargada como compra #${res.compra_id} por ${fmtMoney(res.total)}`);
                  navigate(`/compras/${res.compra_id}`);
                } catch (err) { toast(err.message, true); }
              });
            },
          });
        };
        root.querySelectorAll('.mp-btn-factura').forEach(btn => btn.addEventListener('click', openFacturaModal));

        root.querySelector('#mp-btn-constancias')?.addEventListener('click', async () => {
          const modal = createModal({
            title: 'Cargar constancias SIRTAC',
            size: 'sm',
            bodyHtml: `
              <form id="mp-constancias-form" class="form-grid">
                <label>Período
                  <input type="month" name="periodo" required />
                </label>
                <label>Código de jurisdicción
                  <input type="text" name="jurisdiccion_codigo" placeholder="Ej: 901 (CABA)" required />
                </label>
                <label>Número de constancia
                  <input type="text" name="numero_certificado" placeholder="Ej: 123456789012" required />
                </label>
                <div class="full modal-footer">
                  <button type="button" class="btn btn-secondary" data-modal-close>Cancelar</button>
                  <button type="submit" class="btn btn-primary">Aplicar</button>
                </div>
              </form>
            `,
            onMount: (el) => {
              el.querySelector('[data-modal-close]')?.addEventListener('click', () => modal.close());
              el.querySelector('#mp-constancias-form')?.addEventListener('submit', async (ev) => {
                ev.preventDefault();
                const fd = new FormData(ev.target);
                try {
                  const res = await api('/api/mercadopago/constancias/sirtac', {
                    method: 'POST',
                    body: JSON.stringify({
                      periodo: fd.get('periodo'),
                      constancias: [{
                        jurisdiccion_codigo: fd.get('jurisdiccion_codigo'),
                        numero_certificado: fd.get('numero_certificado'),
                      }],
                    }),
                  });
                  modal.close();
                  toast(`Constancias aplicadas: ${res.actualizadas}`);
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

        root.querySelector('#mp-btn-nueva-billetera')?.addEventListener('click', async () => {
          const planCuentas = await api('/api/tesoreria/plan-cuentas').catch(() => []);
          const imputables = (planCuentas || []).filter(pc => pc.activo !== 0 && pc.imputable !== 0);
          createModal({
            title: 'Nueva billetera de Mercado Pago',
            bodyHtml: `
              <div class="form-grid">
                <label><span>Nombre *</span><input type="text" id="mp-nueva-billetera-nombre" placeholder="Mercado Pago Principal" /></label>
                <label><span>Cuenta contable</span>
                  <select id="mp-nueva-billetera-plan">
                    <option value="">-- Automática según tipo --</option>
                    ${imputables.map(pc => `<option value="${pc.id}">${esc(pc.codigo)} — ${esc(pc.nombre)}</option>`).join('')}
                  </select>
                </label>
              </div>`,
            footerHtml: `
              <button type="button" class="btn" data-ve-cancel>Cancelar</button>
              <button type="button" class="btn btn-primary" data-ve-ok>Crear billetera</button>`,
            onMount: (el, cleanup) => {
              el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
              el.querySelector('[data-ve-ok]')?.addEventListener('click', async () => {
                try {
                  const nombre = String(el.querySelector('#mp-nueva-billetera-nombre').value || '').trim();
                  if (!nombre) { toast('Indicá el nombre de la billetera', true); return; }
                  const planId = el.querySelector('#mp-nueva-billetera-plan').value;
                  const res = await api('/api/tesoreria/cuentas', {
                    method: 'POST',
                    body: JSON.stringify({
                      nombre,
                      tipo: TIPOS_CUENTA_TESORERIA.BILLETERA,
                      cuenta_contable_id: planId ? Number(planId) : null,
                    }),
                  });
                  const sel = root.querySelector('#mp-config-form select[name="cuenta_tesoreria_id"]');
                  if (sel && res?.id) {
                    const opt = document.createElement('option');
                    opt.value = String(res.id);
                    opt.textContent = `${nombre} · ${TIPOS_CUENTA_TESORERIA.BILLETERA}`;
                    sel.appendChild(opt);
                    sel.value = String(res.id);
                  }
                  cleanup();
                  toast('Billetera creada. Guardá la configuración para vincularla.');
                } catch (err) { toast(err.message, true); }
              });
            },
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
                  url_notificacion: fd.get('url_notificacion') || '',
                  firma_secreta: fd.get('firma_secreta') || '',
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
