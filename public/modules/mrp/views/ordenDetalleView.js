import { api, toast } from '../../../lib/api.js';
import { ESTADOS_ORDEN, ESTADOS_ETAPA, TIPOS_PLAN_CUENTA } from '../../../lib/ssotConstants.js';
import { esc, fmtNum, fmtMoney, badgeForTipo, renderActionBtn } from '../../../lib/format.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { compartirEnlacePortal } from '../../../lib/portalLink.js';
import { mountViewSchema, createModal, renderGanttChart, showConfirmModal, showFormModal, renderSpreadsheetTable, renderDataTable } from '../../../lib/engine/index.js';
import { fetchCustomFieldDefs } from '../../../lib/customFieldsHelper.js';
import { copiarFilasComoImagen } from '../../../lib/engine/sheetExport.js';
import { opcionesPublicKeyDesdeServidor, credencialAJson } from '../../../lib/webauthnClient.js';

export async function renderOrdenDetalleView({ id }) {
  const root = document.getElementById('app-view');
  const [detail, talleresResp, operaciones, compras, planCuentas, ordenCfDefs, empleados, selloOrden, centrosTrabajo, waCredenciales] = await Promise.all([
    api(`/api/ordenes/${id}`),
    api('/api/contactos?es_taller=1').catch(() => []),
    api('/api/operaciones-stock').catch(() => []),
    api('/api/compras').catch(() => []),
    api('/api/tesoreria/plan-cuentas').catch(() => []),
    fetchCustomFieldDefs('ordenes_produccion'),
    api('/api/nomina/empleados').catch(() => []),
    api(`/api/mrp/ordenes/${id}/sello`).catch(() => null),
    api('/api/centros-trabajo').catch(() => []),
    api('/api/auth/webauthn/credentials').catch(() => []),
  ]);
  const talleres = Array.isArray(talleresResp) ? talleresResp : (talleresResp?.items || talleresResp?.rows || []);

  const { orden, lineas, etapas, insumos, movimientos } = detail;
  const opsOrden = (operaciones || []).filter(o => o.referencia_tipo === 'orden' && Number(o.referencia_id) === Number(id));
  const comprasOrden = (compras || []).filter(c => Number(c.orden_id) === Number(id));
  const cuentasEgreso = (planCuentas || []).filter(c => Number(c.activo) !== 0 && Number(c.imputable) !== 0 && (c.tipo === TIPOS_PLAN_CUENTA.EGRESO || c.tipo === TIPOS_PLAN_CUENTA.ACTIVO));

  const costoEst = Number(orden.costo_procesos_est || 0);
  const costoReal = Number(orden.costo_procesos_real || 0);
  const desvio = costoReal - costoEst;

  const cantidadesHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Cantidades de la Orden</h2>
          <span class="muted text-sm">Podés registrar ingresos parciales de producto terminado a medida que salen del taller o completar todo al cierre.</span>
        </div>
      </div>
      <div id="orden-cantidades-table"></div>
    </div>
  `;

  const etapasHtml = `
    <div class="card">
      <div class="card-header">
        <h2>Etapas de Producción</h2>
        <button type="button" class="btn btn-sm" id="orden-asignar-taller-btn">Asignar taller a etapas sin taller</button>
      </div>
      <div id="orden-etapas-sheet"></div>
    </div>
    <div class="card sx-553a64">
      <div class="card-header">
        <div>
          <h2>Cronograma Gantt de Etapas</h2>
          <span class="muted text-sm">Secuencia temporal estimada y real por etapa y taller asignado.</span>
        </div>
      </div>
      <div id="orden-det-gantt"></div>
    </div>
  `;

  const insumosHtml = `
    <div class="card">
      <div class="card-header"><h2>Materiales y Servicios por Etapa</h2></div>
      <div id="orden-insumos-table"></div>
    </div>
  `;

  const movimientosHtml = `
    <div class="card">
      <div class="card-header"><h2>Movimientos de Stock Generados</h2></div>
      <div id="orden-movimientos-table"></div>
    </div>
  `;

  const vinculadosHtml = (opsOrden.length || comprasOrden.length) ? `
    <div class="card">
      <div class="card-header"><h2>Documentos Vinculados</h2></div>
      <div class="actions sx-30973c">
        ${opsOrden.map(o => `<a href="/operaciones-stock/${o.id}" data-link class="btn">${esc(o.tipo || 'Operación')}: ${esc(o.numero)} (${esc(o.estado)})</a>`).join('')}
        ${comprasOrden.map(c => `<a href="/compras/${c.id}" data-link class="btn">Compra: ${esc(c.numero || '#' + c.id)} — ${esc(c.proveedor_nombre)} (${esc(c.estado)})</a>${c.asiento_id ? `<a href="/contabilidad" data-link class="badge badge-muted" title="Ver asiento contable de la compra">Asiento #${c.asiento_id}</a>` : ''}`).join('')}
      </div>
    </div>
  ` : '';

  const firmarOrdenConPasskey = async () => {
    if (!window.PublicKeyCredential) { toast('Este navegador no soporta llaves de seguridad (WebAuthn).', true); return; }
    try {
      const { challengeId, options } = await api('/api/mrp/sellos/firmar/options', {
        method: 'POST',
        body: JSON.stringify({ entidad_tipo: 'orden_produccion', entidad_id: Number(id) }),
      });
      const cred = await navigator.credentials.get({ publicKey: opcionesPublicKeyDesdeServidor(options) });
      if (!cred) return;
      await api('/api/mrp/sellos/firmar/verify', {
        method: 'POST',
        body: JSON.stringify({ entidad_tipo: 'orden_produccion', entidad_id: Number(id), challengeId, assertion: credencialAJson(cred) }),
      });
      toast('Orden firmada con tu llave de seguridad');
      await renderOrdenDetalleView({ id });
    } catch (err) { toast(err.message || 'No se pudo firmar con la llave', true); }
  };

  mountViewSchema(root, {
    entity: 'ordenes_produccion',
    breadcrumb: { label: 'Volver a Órdenes', href: '/ordenes' },
    title: `${orden.codigo} — ${orden.plantilla_nombre}`,
    subtitle: `Receta: ${esc(orden.receta_nombre || 'Activa')} · Inicio: ${esc(orden.fecha_inicio)} · Objetivo: ${esc(orden.fecha_objetivo || '-')}${orden.lote_personalizado ? ` · Lote ${esc(orden.lote_personalizado)}` : ''}${selloOrden ? ` · Sello ${selloOrden.vigente ? 'vigente' : 'modificado tras sellar'} (${esc(String(selloOrden.payload_hash || '').slice(0, 8))})${selloOrden.credencial_webauthn_id ? ` · Firmado con llave ${selloOrden.firma_webauthn_valida === false ? 'inválida' : 'válida'}` : ''}` : ''}`,
    badge: {
      text: orden.estado,
      className: orden.estado === ESTADOS_ORDEN.COMPLETADA ? 'badge-ok' : orden.estado === ESTADOS_ORDEN.EN_PROCESO ? 'badge-warn' : orden.estado === ESTADOS_ORDEN.CANCELADA ? 'badge-cancelado' : 'badge-confirmado',
    },
    statusbar: {
      actions: [
      {
        label: 'Ver PDF',
        onClick: async () => {
          try {
            await openPdfFromGetEndpoint(`/api/print/orden-produccion/${id}/pdf`);
          } catch (err) {
            toast(err.message, true);
          }
        },
      },
      {
        label: 'Descargar PDF',
        onClick: async () => {
          try {
            await openPdfFromGetEndpoint(`/api/print/orden-produccion/${id}/pdf`);
          } catch (err) {
            toast(err.message, true);
          }
        },
      },
      ...(Array.isArray(waCredenciales) && waCredenciales.length ? [{
        label: 'Firmar con llave',
        onClick: () => firmarOrdenConPasskey(),
      }] : []),
      ...(Number(orden.cantidad_pendiente ?? orden.cantidad) > 0 ? [{
        label: '+ Ingresar Terminado',
        onClick: () => {
          const hoy = new Date().toISOString().slice(0, 10);
          createModal({
            title: `Ingreso de Producto Terminado — ${orden.codigo}`,
            size: 'md',
            bodyHtml: `
              <div class="form-grid">
                <label><span>Fecha *</span><input type="date" id="mod-ing-fecha" value="${hoy}" /></label>
                <label><span>Lote</span><input type="text" id="mod-ing-lote" value="${esc(orden.lote_personalizado || orden.codigo)}" /></label>
                <label class="full"><span>Observación</span><input type="text" id="mod-ing-nota" placeholder="Ej: 1ra tanda recibida de taller..." /></label>
              </div>
              <div id="mod-ing-table" class="sx-5371db"></div>
            `,
            footerHtml: `
              <button type="button" class="btn" data-ve-cancel>Cancelar</button>
              <button type="button" class="btn btn-primary" data-ve-ok>Confirmar Ingreso</button>
            `,
            onMount: (el, cleanup) => {
              renderDataTable(el.querySelector('#mod-ing-table'), {
                rows: lineas || [],
                selectable: false,
                sortable: false,
                paginate: false,
                emptyText: 'Sin líneas.',
                columns: [
                  { label: 'Producto', render: l => `${esc(l.producto_nombre || l.combinacion || l.sku)}` },
                  { label: 'Planificado', align: 'right', render: l => `<span class="muted">${fmtNum(l.cantidad)}</span>` },
                  { label: 'Ingresado', align: 'right', render: l => `<span class="muted">${fmtNum(l.cantidad_ingresada || 0)}</span>` },
                  { label: 'Pendiente', align: 'right', render: l => `<strong>${fmtNum(l.cantidad_pendiente ?? l.cantidad)}</strong>` },
                  { label: 'A Ingresar', align: 'right', render: l => `<input type="number" step="1" min="0" max="${l.cantidad_pendiente ?? l.cantidad}" class="mod-ing-qty num sx-3e7d9e" data-pid="${l.producto_id}" value="${l.cantidad_pendiente ?? l.cantidad}" />` },
                ],
              });
              el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
              el.querySelector('[data-ve-ok]')?.addEventListener('click', async () => {
                try {
                  const reqLineas = Array.from(el.querySelectorAll('.mod-ing-qty')).map(inp => ({
                    producto_id: Number(inp.dataset.pid),
                    cantidad: Number(inp.value) || 0,
                  })).filter(x => x.cantidad > 0);
                  await api(`/api/ordenes/${id}/ingresar`, {
                    method: 'POST',
                    body: {
                      fecha: el.querySelector('#mod-ing-fecha')?.value || hoy,
                      lote: el.querySelector('#mod-ing-lote')?.value || orden.codigo,
                      nota: el.querySelector('#mod-ing-nota')?.value || '',
                      lineas: reqLineas,
                    },
                  });
                  cleanup();
                  toast('Producto terminado ingresado a stock');
                  await renderOrdenDetalleView({ id });
                } catch (err) { toast(err.message, true); }
              });
            },
          });
        },
      }] : []),
      { label: '+ Nueva Orden', href: '/ordenes/nueva' },
      { label: '+ Nuevo Traslado', href: '/operaciones-stock/nueva', primary: true },
      ...(![ESTADOS_ORDEN.COMPLETADA, ESTADOS_ORDEN.CANCELADA].includes(orden.estado) ? [{
        label: 'Cancelar Orden',
        className: 'btn btn-danger',
        onClick: async () => {
          if (!(await showConfirmModal('¿Cancelar esta orden de producción? Se revertirán los movimientos de stock asociados si existieran.'))) return;
          try {
            await api(`/api/ordenes/${orden.id}/cancelar`, { method: 'POST' });
            toast('Orden cancelada');
            await renderOrdenDetalleView({ id });
          } catch (err) {
            toast(err.message, true);
          }
        },
      }] : []),
    ],
    steps: [
      { key: 'Planificada', label: 'Planificada' },
      { key: 'En Proceso', label: 'En Proceso' },
      { key: 'Completada', label: 'Completada' },
    ],
    currentStep: orden.estado,
    },
    smartButtons: [
      { label: 'Operaciones', count: opsOrden.length, href: '/operaciones-stock' },
      { label: 'Compras', count: comprasOrden.length, href: '/compras' },
    ],
    kpis: [],
    record: orden,
    sheet: {
      footerHtml: `
        <div class="ve-doc-sheet mb-md">
          <div class="ve-doc-sheet-title">${esc(orden.codigo)} — ${esc(orden.plantilla_nombre)}</div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Producto</span>
              <div class="ve-doc-field-ctrl">${orden.plantilla_id ? `<a href="/plantillas/${orden.plantilla_id}" data-link class="link-primary"><strong>${esc(orden.plantilla_nombre)}</strong></a>` : esc(orden.plantilla_nombre || '-')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Receta Técnica</span>
              <div class="ve-doc-field-ctrl">${orden.receta_id ? `<a href="/recetas/${orden.receta_id}" data-link class="link-primary">${esc(orden.receta_nombre || 'Activa')}</a>` : esc(orden.receta_nombre || 'Activa')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Fecha de Inicio</span>
              <div class="ve-doc-field-ctrl">${esc(orden.fecha_inicio || '-')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Fecha Objetivo</span>
              <div class="ve-doc-field-ctrl">${esc(orden.fecha_objetivo || '-')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Planificado / Ingresado</span>
              <div class="ve-doc-field-ctrl"><strong>${fmtNum(orden.cantidad || 0)}</strong> / <span class="text-success">${fmtNum(orden.cantidad_ingresada || 0)}</span> <span class="muted">(Pendiente: ${fmtNum(orden.cantidad_pendiente ?? orden.cantidad ?? 0)})</span></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Pedido Vinculado</span>
              <div class="ve-doc-field-ctrl">${orden.pedido_id ? `<a href="/requerimientos/${orden.pedido_id}" data-link class="link-primary">Requerimiento ${esc(orden.pedido_codigo || `#${orden.pedido_numero || orden.pedido_id}`)}</a>` : '<span class="muted">Sin requerimiento vinculado</span>'}</div>
            </div>
            ${orden.notas ? `
            <div class="ve-doc-field ve-doc-field-full">
              <span class="ve-doc-field-label">Notas</span>
              <div class="ve-doc-field-ctrl">${esc(orden.notas)}</div>
            </div>` : ''}
          </div>
          <div class="ve-doc-totals-wrap">
            <div class="ve-doc-totals">
              <div class="ve-doc-totals-row"><span>Costo Estimado:</span><span>${fmtMoney(costoEst)}</span></div>
              <div class="ve-doc-totals-row"><span>Costo Real:</span><strong>${fmtMoney(costoReal)}</strong></div>
              <div class="ve-doc-totals-row ve-doc-totals-total"><span>Desvío:</span><strong class="${desvio > 0.01 ? 'text-danger' : desvio < -0.01 ? 'text-success' : ''}">${fmtMoney(desvio)}</strong></div>
            </div>
          </div>
        </div>
        ${vinculadosHtml}
      `,
      tabs: [
        { id: 'etapas', label: 'Etapas', badge: etapas.length, html: etapasHtml },
        { id: 'cantidades', label: 'Cantidades', badge: (lineas || []).length, html: cantidadesHtml },
        { id: 'insumos', label: 'Insumos', badge: (insumos || []).length, html: insumosHtml },
        { id: 'movimientos', label: 'Movimientos', badge: movimientos.length, html: movimientosHtml },
        ...(ordenCfDefs.length ? [{
          id: 'custom_fields',
          label: 'Campos Adicionales',
          badge: ordenCfDefs.length,
          html: `
            <div class="card">
              <div class="card-header"><h2>Campos Personalizados</h2></div>
              <div class="card-body">
                <div class="form-grid">
                  ${ordenCfDefs.map(d => {
                    const val = (orden.custom_fields || {})[d.nombre_tecnico];
                    const disp = d.tipo === 'boolean' ? (val ? 'Sí' : 'No') : (val ?? '-');
                    return `<div class="field"><span class="field-title">${esc(d.etiqueta)}</span><div class="muted">${esc(String(disp))}</div></div>`;
                  }).join('')}
                </div>
              </div>
            </div>
          `,
        }] : []),
      ],
    },
    defaultTab: 'etapas',
    meta: {
      entidadTipo: 'orden',
      entidadId: id,
      titulo: `Orden ${orden.codigo}`,
      record: orden,
    },
    onAfterMount: (container) => {
      const ganttEl = container.querySelector('#orden-det-gantt');
      if (ganttEl) {
        const completadas = etapas.filter(e => e.estado === ESTADOS_ETAPA.COMPLETADA).length;
        renderGanttChart(ganttEl, {
          rows: [{
            ...orden,
            etapas_total: etapas.length,
            etapas_completadas: completadas,
            etapas,
          }],
          labelRender: (op) => `
            <div><strong>${esc(op.codigo)}</strong> · ${esc(op.plantilla_nombre)}</div>
            <div class="muted text-2xs">${esc(op.fecha_inicio)} → ${esc(op.fecha_objetivo || '-')} · ${op.cantidad || 0} u.</div>
          `,
        });
      }

      const cantCols = [
        { label: 'Concepto', render: r => `${esc(r.concepto)}` },
        ...(lineas || []).map((l, idx) => ({
          label: l.combinacion || l.sku || l.producto_nombre,
          align: 'right',
          render: r => r.cells[idx],
        })),
        { label: 'Total', align: 'right', render: r => r.total },
      ];
      const cantRows = [
        {
          concepto: 'Planificado',
          cells: (lineas || []).map(l => fmtNum(l.cantidad)),
          total: `<strong>${fmtNum(orden.cantidad)}</strong>`,
        },
        {
          concepto: 'Ingresado',
          cells: (lineas || []).map(l => `<span class="text-success">${fmtNum(l.cantidad_ingresada || 0)}</span>`),
          total: `<strong class="text-success">${fmtNum(orden.cantidad_ingresada || 0)}</strong>`,
        },
        {
          concepto: 'Pendiente',
          cells: (lineas || []).map(l => `<span class="${Number(l.cantidad_pendiente) > 0 ? 'text-accent' : 'text-muted'}">${fmtNum(l.cantidad_pendiente ?? l.cantidad)}</span>`),
          total: `<strong class="${Number(orden.cantidad_pendiente) > 0 ? 'text-accent' : 'text-muted'}">${fmtNum(orden.cantidad_pendiente ?? orden.cantidad)}</strong>`,
        },
      ];
      renderDataTable(container.querySelector('#orden-cantidades-table'), {
        rows: cantRows,
        selectable: false,
        sortable: false,
        paginate: false,
        columns: cantCols,
      });

      const filasCopiarInsumos = (sel) => sel.map((c) => [
        String(c.producto_nombre || '').replace(/[\t\r\n]+/g, ' '),
        `${fmtNum(c.cantidad_requerida)} ${c.udm || ''}`.trim().replace(/[\t\r\n]+/g, ' '),
        String(c.proveedor_nombre || '-').replace(/[\t\r\n]+/g, ' '),
        c.producto_tipo === 'servicio' ? '-' : `${fmtNum(c.stock_actual)} ${c.udm || ''}`.trim(),
      ]);

      renderDataTable(container.querySelector('#orden-insumos-table'), {
        rows: insumos || [],
        selectable: true,
        copyActions: { text: true, image: true, title: `Orden ${orden.codigo || `#${id}`} — Insumos` },
        exportFilename: `orden_${orden.codigo || id}_insumos.csv`,
        bulkActions: [{
          id: 'copiar-seleccion',
          label: 'Copiar selección',
          onClick: async (sel) => {
            if (!sel.length) return;
            const texto = [
              'Producto / Insumo\tRequerido\tProveedor\tStock actual',
              ...filasCopiarInsumos(sel).map((r) => r.join('\t')),
            ].join('\n');
            let copiado = false;
            try {
              await navigator.clipboard.writeText(texto);
              copiado = true;
            } catch {
              const ta = document.createElement('textarea');
              ta.value = texto;
              document.body.appendChild(ta);
              ta.select();
              copiado = Boolean(document.execCommand?.('copy'));
              ta.remove();
            }
            toast(copiado ? `${sel.length} línea(s) copiada(s)` : 'No se pudo copiar al portapapeles', !copiado);
          },
        }, {
          id: 'copiar-seleccion-imagen',
          label: 'Copiar imagen',
          onClick: async (sel) => {
            if (!sel.length) return;
            const copiado = await copiarFilasComoImagen({
              headers: ['Producto / Insumo', 'Requerido', 'Proveedor', 'Stock actual'],
              rows: filasCopiarInsumos(sel),
              aligns: ['left', 'right', 'left', 'right'],
              colWidths: [360, 150, 190, 150],
              title: `Orden ${orden.codigo || `#${id}`} — Insumos`,
              subtitle: `${sel.length} línea(s) seleccionada(s)`,
              filename: `orden_${orden.codigo || id}_insumos.png`,
            });
            toast(copiado ? `${sel.length} línea(s) copiada(s) como imagen` : 'Imagen descargada (el portapapeles no aceptó la copia)', !copiado);
          },
        }],
        paginate: false,
        emptyText: 'No hay insumos asociados a la receta de esta orden.',
        columns: [
          { label: 'Etapa', render: c => `<span class="badge badge-muted">${esc(c.etapa_nombre)}</span>` },
          { label: 'Producto / Insumo', render: c => `${esc(c.producto_nombre)}` },
          { label: 'Tipo', render: c => badgeForTipo(c.producto_tipo) },
          { label: 'Proveedor', render: c => esc(c.proveedor_nombre || '-') },
          { label: 'Requerido', align: 'right', render: c => `<strong>${fmtNum(c.cantidad_requerida)} ${esc(c.udm)}</strong>` },
          { label: 'Stock Actual', align: 'right', render: c => c.producto_tipo === 'servicio' ? '-' : `${fmtNum(c.stock_actual)} ${esc(c.udm)}` },
        ],
      });

      renderDataTable(container.querySelector('#orden-movimientos-table'), {
        rows: movimientos || [],
        selectable: false,
        paginate: false,
        emptyText: 'Todavía no se generaron movimientos de stock para esta orden.',
        columns: [
          { label: 'Fecha', render: m => esc(m.fecha) },
          { label: 'Producto', render: m => `${esc(m.producto_nombre)}` },
          { label: 'Cantidad', align: 'right', render: m => `${fmtNum(m.cantidad)} ${esc(m.udm)}` },
          { label: 'Stock Resultante', align: 'right', render: m => `${fmtNum(m.stock_resultante)} ${esc(m.udm)}` },
          { label: 'Nota', render: m => `<span class="muted">${esc(m.nota || '-')}</span>` },
        ],
      });

      const buildEtapaPayload = (e) => ({
        taller_id: e.taller_id || null,
        centro_trabajo_id: e.centro_trabajo_id || null,
        empleado_id: e.empleado_id || null,
        horas_trabajadas: Number(e.horas_trabajadas) || 0,
        plan_cuenta_id: e.plan_cuenta_id || null,
        fecha_inicio_est: e.fecha_inicio_est || null,
        fecha_fin_est: e.fecha_fin_est || null,
        cantidad_producida: Number(e.cantidad_producida) || 0,
        cantidad_merma: Number(e.cantidad_merma) || 0,
        costo_real: Number(e.costo_real ?? e.costo_estimado ?? 0),
      });

      renderSpreadsheetTable(container.querySelector('#orden-etapas-sheet'), {
        rows: etapas,
        emptyText: 'Sin etapas configuradas.',
        compact: true,
        pasteEnabled: false,
        columns: [
          {
            key: 'nombre',
            label: 'Etapa',
            type: 'readonly',
            render: (e) => `
              <strong>${e.orden_num}. ${esc(e.nombre)}</strong>
              ${e.depende_de_nombre ? `<div class="muted text-2xs">Depende de: ${esc(e.depende_de_nombre)}</div>` : ''}
            `,
          },
          {
            key: 'taller_id',
            label: 'Taller',
            type: 'select',
            options: [{ value: '', label: '-- Sin taller --' }, ...talleres.map(t => ({ value: String(t.id), label: t.nombre }))],
            getValue: (e) => (e.taller_id ? String(e.taller_id) : ''),
            parse: (v) => (v ? Number(v) : null),
          },
          {
            key: 'centro_trabajo_id',
            label: 'Centro',
            type: 'select',
            options: [{ value: '', label: '-- Sin centro --' }, ...(centrosTrabajo || []).map(c => ({ value: String(c.id), label: `${c.nombre}${c.tipo === 'taller' ? ' (taller)' : ''}` }))],
            getValue: (e) => (e.centro_trabajo_id ? String(e.centro_trabajo_id) : ''),
            parse: (v) => (v ? Number(v) : null),
            render: (e) => e.centro_nombre ? esc(e.centro_nombre) : '<span class="muted">Sin centro</span>',
          },
          {
            key: 'empleado_id',
            label: 'Empleado',
            type: 'select',
            options: [{ value: '', label: '-- Sin asignar --' }, ...(empleados || []).map(emp => ({ value: String(emp.id), label: `${emp.apellido || ''} ${emp.nombre || ''}`.trim() || `#${emp.id}` }))],
            getValue: (e) => (e.empleado_id ? String(e.empleado_id) : ''),
            parse: (v) => (v ? Number(v) : null),
            render: (e) => e.empleado_nombre ? esc(e.empleado_nombre) : '<span class="muted">Sin asignar</span>',
          },
          {
            key: 'plan_cuenta_id',
            label: 'Cuenta Contable',
            type: 'select',
            options: [{ value: '', label: '-- Cuenta por defecto --' }, ...cuentasEgreso.map(c => ({ value: String(c.id), label: `${c.codigo} · ${c.nombre}` }))],
            getValue: (e) => (e.plan_cuenta_id ? String(e.plan_cuenta_id) : ''),
            parse: (v) => (v ? Number(v) : null),
          },
          { key: 'fecha_inicio_est', label: 'Inicio Est.', type: 'date', nowrap: true },
          { key: 'fecha_fin_est', label: 'Fin Est.', type: 'date', nowrap: true },
          {
            key: 'cantidad_producida',
            label: 'Avance',
            type: 'number',
            min: 0,
            step: 1,
            align: 'right',
            nowrap: true,
            parse: (v) => Math.max(0, Number(v) || 0),
            render: (e) => `${fmtNum(e.cantidad_producida || 0)} / ${fmtNum(e.cantidad_objetivo || orden.cantidad || 0)}`,
          },
          {
            key: 'cantidad_merma',
            label: 'Merma',
            type: 'number',
            min: 0,
            step: 1,
            align: 'right',
            nowrap: true,
            parse: (v) => Math.max(0, Number(v) || 0),
          },
          {
            key: 'horas_trabajadas',
            label: 'Horas trab.',
            type: 'number',
            min: 0,
            step: 0.25,
            align: 'right',
            nowrap: true,
            parse: (v) => Math.max(0, Number(v) || 0),
            render: (e) => fmtNum(e.horas_trabajadas || 0),
          },
          {
            key: 'rendimiento_pct',
            label: 'Rendimiento',
            type: 'readonly',
            align: 'right',
            nowrap: true,
            render: (e) => {
              const est = Number(e.horas_estandar || 0);
              const trab = Number(e.horas_trabajadas || 0);
              if (!(est > 0) || !(trab > 0)) return '<span class="muted">-</span>';
              const pct = Number(((est / trab) * 100).toFixed(1));
              return `<strong>${pct}%</strong> <span class="muted text-sm">(${fmtNum(est)} h estándar)</span>`;
            },
          },
          {
            key: 'costo_real',
            label: 'Costo Real',
            type: 'number',
            min: 0,
            step: 0.01,
            align: 'right',
            nowrap: true,
            getValue: (e) => Number(e.costo_real ?? e.costo_estimado ?? 0),
            parse: (v) => Math.max(0, Number(v) || 0),
            render: (e) => fmtMoney(e.costo_real ?? e.costo_estimado ?? 0),
          },
          {
            key: 'estado',
            label: 'Estado',
            type: 'readonly',
            render: (e) => {
              const bloqueada = Boolean(e.depende_de_orden_etapa_id && e.depende_de_estado !== 'Completada');
              return bloqueada
                ? `<span class="badge badge-muted" title="Esperando ${esc(e.depende_de_nombre)}">Bloqueada</span>`
                : `<span class="badge ${e.estado === ESTADOS_ETAPA.COMPLETADA ? 'badge-ok' : e.estado === ESTADOS_ETAPA.TERMINADA ? 'badge-info' : e.estado === ESTADOS_ETAPA.EN_PROCESO ? 'badge-warn' : 'badge-muted'}">${esc(e.estado)}</span>`;
            },
          },
          {
            key: 'stock_consumido',
            label: 'Stock',
            type: 'readonly',
            render: (e) => e.stock_consumido
              ? '<span class="badge badge-ok" title="El stock de esta etapa ya fue descontado; no se puede reabrir sin revertir movimientos">Descontado (fijo)</span>'
              : '<span class="muted">Pendiente</span>',
          },
        ],
        extraActions: (e) => {
          const bloqueada = Boolean(e.depende_de_orden_etapa_id && e.depende_de_estado !== 'Completada');
          const esTaller = Number(e.taller_id) > 0;
          const saldoTallerPositivo = (e.saldo_en_taller || []).some(s => Number(s.saldo) > 0);
          return `
            ${e.compra_id ? `<a href="/compras/${e.compra_id}" data-link class="badge badge-ok" title="Compra ${esc(e.compra_numero || '#' + e.compra_id)}">${esc(e.compra_numero || '#' + e.compra_id)}</a>` : ''}
            ${e.estado === ESTADOS_ETAPA.PENDIENTE ? renderActionBtn({ icon: 'play', title: 'Iniciar etapa', attrs: { class: 'btn btn-icon btn-estado-etapa', 'data-etapa-id': e.id, 'data-estado': 'En Proceso' }, disabled: bloqueada }) : ''}
            ${esTaller && e.estado !== ESTADOS_ETAPA.COMPLETADA ? renderActionBtn({ icon: 'send', title: 'Enviar insumos al taller', attrs: { class: 'btn btn-icon btn-etapa-enviar', 'data-etapa-id': e.id } }) : ''}
            ${esTaller && e.estado !== ESTADOS_ETAPA.COMPLETADA && e.estado !== ESTADOS_ETAPA.TERMINADA ? renderActionBtn({ icon: 'link', title: 'Enlace externo para el taller (sin usuario)', attrs: { class: 'btn btn-icon btn-etapa-link', 'data-etapa-id': e.id, 'data-taller-id': e.taller_id || '' } }) : ''}
            ${esTaller && e.estado === ESTADOS_ETAPA.TERMINADA ? renderActionBtn({ icon: 'receive', title: 'Recepcionar etapa terminada', variant: 'success', attrs: { class: 'btn btn-icon btn-etapa-recepcionar', 'data-etapa-id': e.id } }) : ''}
            ${esTaller && saldoTallerPositivo ? renderActionBtn({ icon: 'history', title: 'Devolver remanente del taller', attrs: { class: 'btn btn-icon btn-etapa-devolver', 'data-etapa-id': e.id } }) : ''}
            ${e.estado !== ESTADOS_ETAPA.COMPLETADA && e.estado !== ESTADOS_ETAPA.TERMINADA ? renderActionBtn({ icon: 'check', title: 'Completar etapa', variant: 'primary', attrs: { class: 'btn btn-icon btn-icon-primary btn-estado-etapa', 'data-etapa-id': e.id, 'data-estado': 'Completada' }, disabled: bloqueada }) : ''}
          `;
        },
        onCellChange: async ({ row }) => {
          try {
            await api(`/api/orden-etapas/${row.id}`, {
              method: 'PUT',
              body: JSON.stringify(buildEtapaPayload(row)),
            });
            toast('Etapa actualizada');
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
      });

      container.querySelector('#orden-asignar-taller-btn')?.addEventListener('click', async () => {
        const sinTaller = etapas.filter((e) => !e.taller_id && e.estado !== ESTADOS_ETAPA.COMPLETADA);
        if (!sinTaller.length) { toast('Todas las etapas ya tienen taller asignado.'); return; }
        const elegido = await showFormModal({
          title: 'Asignar taller a etapas sin taller',
          submitText: 'Asignar',
          fields: [
            { name: 'taller_id', label: `Taller para ${sinTaller.length} etapa(s) sin taller`, type: 'select', required: true, options: (talleres || []).map((t) => ({ value: String(t.id), label: t.nombre })) },
          ],
          onSubmit: async (data) => {
            const tallerId = Number(data.taller_id);
            if (!tallerId) throw new Error('Elegí un taller.');
            let ok = 0;
            for (const e of sinTaller) {
              try {
                await api(`/api/orden-etapas/${e.id}`, { method: 'PUT', body: JSON.stringify({ ...buildEtapaPayload(e), taller_id: tallerId }) });
                ok += 1;
              } catch (err) { toast(err.message, true); }
            }
            toast(`Taller asignado a ${ok} etapa(s)`);
            await renderOrdenDetalleView({ id });
            return true;
          },
        });
        void elegido;
      });

      container.querySelectorAll('.btn-estado-etapa').forEach(btn => {
        btn.addEventListener('click', async () => {
          const eid = btn.dataset.etapaId;
          const estado = btn.dataset.estado;
          const etapaRow = etapas.find(x => String(x.id) === String(eid));
          try {
            await api(`/api/orden-etapas/${eid}`, {
              method: 'PUT',
              body: JSON.stringify({ ...buildEtapaPayload(etapaRow || {}), estado }),
            });
            toast(estado === 'Completada' ? 'Etapa completada y stock actualizado' : 'Etapa iniciada');
            await renderOrdenDetalleView({ id });
          } catch (err) {
            toast(err.message, true);
          }
        });
      });

      container.querySelectorAll('.btn-etapa-enviar').forEach(btn => {
        btn.addEventListener('click', async () => {
          const eid = btn.dataset.etapaId;
          const etapaRow = etapas.find(x => String(x.id) === String(eid));
          if (!(await showConfirmModal(`¿Enviar los insumos de la etapa "${etapaRow?.nombre || ''}" al taller? El stock sale de Depósito Central.`))) return;
          try {
            const res = await api(`/api/orden-etapas/${eid}/enviar-insumos`, { method: 'POST', body: JSON.stringify({}) });
            toast(res.ya_confirmada ? 'Los insumos de esta etapa ya estaban enviados' : 'Insumos enviados al taller');
            await renderOrdenDetalleView({ id });
          } catch (err) {
            toast(err.message, true);
          }
        });
      });

      container.querySelectorAll('.btn-etapa-link').forEach(btn => {
        btn.addEventListener('click', async () => {
          const eid = btn.dataset.etapaId;
          const etapaRow = etapas.find(x => String(x.id) === String(eid));
          await compartirEnlacePortal({
            entidad_tipo: 'taller_etapa',
            entidad_id: Number(eid),
            titulo: `${orden.codigo || 'Orden'} · Etapa ${etapaRow?.nombre || ''}`,
            contacto_id: btn.dataset.tallerId ? Number(btn.dataset.tallerId) : null,
          });
        });
      });

      container.querySelectorAll('.btn-etapa-recepcionar').forEach(btn => {
        btn.addEventListener('click', () => {
          const eid = btn.dataset.etapaId;
          const etapaRow = etapas.find(x => String(x.id) === String(eid));
          if (!etapaRow) return;
          const producidaSugerida = Math.max(0, Number(etapaRow.cantidad_presentada || 0) - Number(etapaRow.cantidad_merma || 0) - Number(etapaRow.cantidad_rechazada || 0));
          createModal({
            title: `Recepcionar etapa · ${etapaRow.nombre}`,
            size: 'sm',
            bodyHtml: `
              <form id="form-recepcion-etapa" class="form-grid">
                <label><span>Cantidad aceptada</span><input type="number" name="cantidad_producida" min="0" step="1" value="${esc(producidaSugerida)}" /></label>
                <label><span>Cantidad rechazada</span><input type="number" name="cantidad_rechazada" min="0" step="1" value="${esc(etapaRow.cantidad_rechazada || 0)}" /></label>
                <label><span>Merma</span><input type="number" name="cantidad_merma" min="0" step="1" value="${esc(etapaRow.cantidad_merma || 0)}" /></label>
                <label><span>Motivo del rechazo</span><select name="motivo_desvio"><option value="">Sin clasificar</option><option value="costura">Costura</option><option value="material">Material</option><option value="talle">Talle</option><option value="terminacion">Terminación</option><option value="otros">Otros</option></select></label>
                <label class="full"><span>Observaciones</span><textarea name="notas" rows="2">${esc(etapaRow.notas || '')}</textarea></label>
                <label class="switch-field full"><input type="checkbox" name="parcial" /><span>Recepción parcial: la etapa sigue abierta y las cantidades de esta entrega se suman a lo ya recepcionado</span></label>
              </form>
            `,
            footerHtml: `
              <div class="actions">
                <button type="button" class="btn" data-ve-cancel>Cancelar</button>
                <button type="submit" form="form-recepcion-etapa" class="btn btn-primary">Confirmar recepción</button>
              </div>
            `,
            onMount: (el, cleanup) => {
              el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
              el.querySelector('#form-recepcion-etapa')?.addEventListener('submit', async (ev) => {
                ev.preventDefault();
                const fd = new FormData(ev.target);
                try {
                  const esParcial = fd.get('parcial') === 'on';
                  await api(`/api/orden-etapas/${eid}/recepcionar`, {
                    method: 'POST',
                    body: JSON.stringify({
                      parcial: esParcial,
                      cantidad_producida: Number(fd.get('cantidad_producida') || 0),
                      cantidad_rechazada: Number(fd.get('cantidad_rechazada') || 0),
                      cantidad_merma: Number(fd.get('cantidad_merma') || 0),
                      motivo_desvio: String(fd.get('motivo_desvio') || ''),
                      notas: String(fd.get('notas') || ''),
                    }),
                  });
                  toast(esParcial ? 'Recepción parcial registrada' : 'Etapa recepcionada y completada');
                  cleanup();
                  await renderOrdenDetalleView({ id });
                } catch (err) {
                  toast(err.message, true);
                }
              });
            },
          });
        });
      });

      container.querySelectorAll('.btn-etapa-devolver').forEach(btn => {
        btn.addEventListener('click', () => {
          const eid = btn.dataset.etapaId;
          const etapaRow = etapas.find(x => String(x.id) === String(eid));
          const saldos = (etapaRow?.saldo_en_taller || []).filter(s => Number(s.saldo) > 0);
          if (!etapaRow || !saldos.length) return;
          createModal({
            title: `Devolver remanente · ${etapaRow.nombre}`,
            size: 'md',
            bodyHtml: `
              <form id="form-devolver-etapa" class="form-grid">
                ${saldos.map((s, idx) => `
                  <input type="hidden" name="producto_${idx}" value="${esc(s.producto_id)}" />
                  <label class="full">
                    <span>${esc(s.producto_nombre || `Producto #${s.producto_id}`)} (en taller: ${fmtNum(s.saldo)})</span>
                    <input type="number" name="cantidad_${idx}" min="0" step="0.0001" value="${esc(s.saldo)}" />
                  </label>
                `).join('')}
              </form>
            `,
            footerHtml: `
              <div class="actions">
                <button type="button" class="btn" data-ve-cancel>Cancelar</button>
                <button type="submit" form="form-devolver-etapa" class="btn btn-primary">Confirmar devolución</button>
              </div>
            `,
            onMount: (el, cleanup) => {
              el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
              el.querySelector('#form-devolver-etapa')?.addEventListener('submit', async (ev) => {
                ev.preventDefault();
                const fd = new FormData(ev.target);
                const lineas = saldos.map((s, idx) => ({
                  producto_id: Number(s.producto_id),
                  cantidad: Number(fd.get(`cantidad_${idx}`) || 0),
                  udm: 'unidades',
                })).filter(l => l.cantidad > 0);
                try {
                  await api(`/api/orden-etapas/${eid}/devolver-remanente`, { method: 'POST', body: JSON.stringify({ lineas }) });
                  toast('Remanente devuelto a Depósito Central');
                  cleanup();
                  await renderOrdenDetalleView({ id });
                } catch (err) {
                  toast(err.message, true);
                }
              });
            },
          });
        });
      });
    },
  });
}
