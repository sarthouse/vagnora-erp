import { api, toast, refreshKPIs } from '../../../lib/api.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { esc, fmtMoney, fmtNum, badgeForEstado, badgeForTipo, downloadCSV } from '../../../lib/format.js';
import { mountViewSchema, renderSpreadsheetTable, showConfirmModal, createModal } from '../../../lib/engine/index.js';
import { copiarFilasComoImagen } from '../../../lib/engine/sheetExport.js';
import { navigate } from '../../../router.js';
import { ESTADOS_REQUERIMIENTO, TIPOS_PRODUCTO } from '../../../lib/ssotConstants.js';

export async function renderRequerimientoDetalleView({ id }) {
  const root = document.getElementById('app-view');
  const detail = await api(`/api/requerimientos/${id}`);
  const { requerimiento, lineas, snapshot, pendiente, ordenes = [] } = detail;

  const totalCosto = snapshot.reduce((acc, s) => acc + Number(s.subtotal || 0), 0);
  const pendTotal = Number(pendiente?.total ?? 0);
  const pendMap = new Map((pendiente?.lineas || []).map(l => [Number(l.producto_id), l]));

  const detalleHtml = `
    <div class="card">
      <div class="card-header"><h2>Detalle del requerimiento vs. pendiente</h2></div>
      <div id="requerimiento-detalle-sheet"></div>
      ${requerimiento.observaciones ? `<p class="muted sx-404273">Observaciones: ${esc(requerimiento.observaciones)}</p>` : ''}
    </div>
  `;

  const snapshotHtml = `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Insumos a Comprar</h2>
          <p class="muted">La lista de insumos se guarda al registrar el requerimiento, con proveedor, mínimo de compra y estado.</p>
        </div>
      </div>
      <div id="requerimiento-snapshot-sheet"></div>
    </div>
  `;

  const isBorrador = requerimiento.estado === ESTADOS_REQUERIMIENTO.BORRADOR;
  const estadoBadgeClass = requerimiento.estado === ESTADOS_REQUERIMIENTO.ENTREGADO ? 'badge-ok' : (requerimiento.estado === ESTADOS_REQUERIMIENTO.ENTREGA_PARCIAL || requerimiento.estado === 'Parcial') ? 'badge-warn' : requerimiento.estado === ESTADOS_REQUERIMIENTO.CONFIRMADO ? 'badge-confirmado' : 'badge-muted';

  const clienteHtml = requerimiento.contacto_nombre
    ? (requerimiento.contacto_id
      ? `Cliente: <a href="/contactos/${requerimiento.contacto_id}" data-link class="link-primary"><strong>${esc(requerimiento.contacto_nombre)}</strong></a> · `
      : `Cliente: <strong>${esc(requerimiento.contacto_nombre)}</strong> · `)
    : '';

  const vinculadosHtml = ordenes.length > 0 ? `
    <div class="card mb-md">
      <div class="card-header"><h3>Documentos Vinculados</h3></div>
      <div class="actions">
        ${ordenes.map(o => `<a href="/ordenes/${o.id}" data-link class="btn">Orden: ${esc(o.codigo)} (${esc(o.estado)})</a>`).join('')}
      </div>
    </div>
  ` : '';

  const abrirModalReparto = async () => {
    const pendientes = (pendiente?.lineas || []).filter((l) => Number(l.pendiente) > 0);
    if (!pendientes.length) { toast('No queda pendiente para repartir en este requerimiento', true); return; }
    const [talleres, centros] = await Promise.all([
      api('/api/contactos?es_taller=1').catch(() => []),
      api('/api/centros-trabajo').catch(() => []),
    ]);
    const codigoBase = requerimiento.codigo || `REQ-${String(requerimiento.requerimiento || 0).padStart(6, '0')}`;
    const tallerDefault = requerimiento.taller_id ? String(requerimiento.taller_id) : '';
    const loteSugerido = () => '';
    let tareas = [{
      lote: loteSugerido(0),
      taller_id: tallerDefault,
      cells: new Map(pendientes.map((l) => [Number(l.producto_id), Number(l.pendiente)])),
    }];

    const totalTarea = (t) => [...t.cells.values()].reduce((s, v) => s + (Number(v) || 0), 0);
    const capacidadDe = (t) => {
      const expl = t.centro_trabajo_id ? (centros || []).find((x) => Number(x.id) === Number(t.centro_trabajo_id)) : null;
      if (expl) return Number(expl.capacidad_unidades_dia || 0);
      if (!t.taller_id) return null;
      const c = (centros || []).find((x) => Number(x.contacto_id) === Number(t.taller_id));
      return c ? Number(c.capacidad_unidades_dia || 0) : null;
    };
    // Devuelve un fragmento HTML (incluye un <a> interno): solo literales y
    // valores fmtNum/Math.ceil, ningún dato de usuario sin escapar.
    const renderCapacidadTxt = (t) => {
      const cap = capacidadDe(t);
      if (t.centro_trabajo_id) return cap > 0 ? `Capacidad: ${fmtNum(cap)} u/día · ≈${Math.ceil(totalTarea(t) / cap)} días` : 'Sin límite de capacidad';
      if (!t.taller_id) return 'Sin taller';
      return cap === null ? '<a href="/produccion/seguimiento" data-link>Sin centro cargado</a>' : (cap > 0 ? `Capacidad: ${fmtNum(cap)} u/día · ≈${Math.ceil(totalTarea(t) / cap)} días` : 'Sin límite de capacidad');
    };

    const sugerir = () => {
      const max = Math.max(0, Number(document.querySelector('#rep-max')?.value) || 0);
      const totalPend = pendientes.reduce((s, l) => s + Number(l.pendiente), 0);
      const n = max > 0 ? Math.max(1, Math.ceil(totalPend / max)) : 1;
      const nuevas = Array.from({ length: n }, (_, i) => ({ lote: loteSugerido(i), taller_id: tallerDefault, cells: new Map() }));
      const todasEnteras = pendientes.every((l) => Number.isInteger(Number(l.pendiente)));
      if (!todasEnteras) {
        // Secuencial: llena cada tarea hasta el máximo en el orden de la curva.
        let ti = 0;
        for (const l of pendientes) {
          let resto = Number(l.pendiente);
          while (resto > 0 && ti < n) {
            const libre = max > 0 ? max - totalTarea(nuevas[ti]) : resto;
            if (libre <= 0) { ti++; continue; }
            const tomar = Math.min(resto, libre);
            nuevas[ti].cells.set(Number(l.producto_id), (nuevas[ti].cells.get(Number(l.producto_id)) || 0) + tomar);
            resto = Number((resto - tomar).toFixed(4));
            if (resto > 0) ti++;
          }
        }
      } else {
        // Proporcional por variante (reparto equitativo, resto a las primeras tareas)
        // y reparación si alguna tarea supera el máximo por redondeo.
        for (const l of pendientes) {
          const q = Number(l.pendiente);
          const base = Math.floor(q / n);
          const rem = q - base * n;
          nuevas.forEach((t, i) => t.cells.set(Number(l.producto_id), base + (i < rem ? 1 : 0)));
        }
        if (max > 0) {
          for (let guard = 0; guard < 10000; guard++) {
            const sobreIdx = nuevas.findIndex((t) => totalTarea(t) > max);
            if (sobreIdx < 0) break;
            const destinoIdx = nuevas.reduce((best, t, i) => (totalTarea(t) < totalTarea(nuevas[best]) ? i : best), 0);
            if (destinoIdx === sobreIdx) break;
            const pid = [...nuevas[sobreIdx].cells.entries()].find(([, v]) => Number(v) > 0)?.[0];
            if (!pid) break;
            nuevas[sobreIdx].cells.set(pid, nuevas[sobreIdx].cells.get(pid) - 1);
            nuevas[destinoIdx].cells.set(pid, (nuevas[destinoIdx].cells.get(pid) || 0) + 1);
          }
        }
      }
      tareas = nuevas;
    };

    createModal({
      title: `Repartir pendiente en órdenes — ${codigoBase}`,
      size: 'lg',
      bodyHtml: `
        <div class="muted text-sm mb-sm">Cada tarea es una orden de producción chica con su lote. La suma por variante debe dar exactamente el pendiente; el máximo por tarea es solo una sugerencia. Si dejás el lote vacío, el stock ingresa con el código de la orden.</div>
        <div class="form-grid mb-sm">
          <label><span>Máximo sugerido por tarea</span><input type="number" id="rep-max" min="0" step="1" value="25" /></label>
          <label><span>&nbsp;</span><button type="button" class="btn btn-secondary" id="rep-sugerir">Sugerir reparto</button></label>
        </div>
        <div id="rep-tareas-bar"></div>
        <div id="rep-grid"></div>
        <div class="actions mt-md"><button type="button" class="btn" id="rep-add">+ Agregar tarea</button></div>
        <div id="rep-avisos" class="muted text-sm mt-md"></div>
      `,
      footerHtml: `
        <button type="button" class="btn" data-ve-cancel>Cancelar</button>
        <button type="button" class="btn btn-primary" data-ve-ok>Crear órdenes</button>
      `,
      onMount: (el, cleanup) => {
        const gridHost = el.querySelector('#rep-grid');
        const avisosHost = el.querySelector('#rep-avisos');
        const okBtn = el.querySelector('[data-ve-ok]');

        const renderGrid = () => {
          const bar = el.querySelector('#rep-tareas-bar');
          if (bar) {
            bar.innerHTML = tareas.map((t, i) => {
              const tot = totalTarea(t);
              const capTxt = renderCapacidadTxt(t);
              return `<div class="form-grid mb-sm">
                <label><span>Tarea ${String.fromCharCode(65 + i)} — Lote</span><input type="text" class="rep-lote" data-i="${i}" value="${esc(t.lote)}" placeholder="Código de la orden" /></label>
                <label><span>Taller</span><select class="rep-taller" data-i="${i}"><option value="">Sin taller por defecto</option>${(talleres || []).map((x) => `<option value="${x.id}" ${String(t.taller_id) === String(x.id) ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select></label>
                <label><span>Centro de trabajo</span><select class="rep-centro" data-i="${i}"><option value="">Según etapa/taller</option>${(centros || []).map((x) => `<option value="${x.id}" ${String(t.centro_trabajo_id || '') === String(x.id) ? 'selected' : ''}>${esc(x.nombre)}${x.tipo === 'taller' ? ' (taller)' : ''}</option>`).join('')}</select></label>
                <div class="muted text-sm rep-cap" data-i="${i}">${capTxt} · Total: <strong>${fmtNum(tot)}</strong></div>
                ${tareas.length > 1 ? `<div><button type="button" class="btn rep-quitar" data-i="${i}">Quitar tarea</button></div>` : ''}
              </div>`;
            }).join('');
            bar.querySelectorAll('.rep-lote').forEach((inp) => inp.addEventListener('input', () => { tareas[Number(inp.dataset.i)].lote = inp.value; refreshAvisos(false); }));
            bar.querySelectorAll('.rep-taller').forEach((sel) => sel.addEventListener('change', () => { tareas[Number(sel.dataset.i)].taller_id = sel.value; refreshAvisos(false); }));
            bar.querySelectorAll('.rep-centro').forEach((sel) => sel.addEventListener('change', () => { tareas[Number(sel.dataset.i)].centro_trabajo_id = sel.value; refreshAvisos(false); }));
            bar.querySelectorAll('.rep-quitar').forEach((btn) => btn.addEventListener('click', () => { tareas.splice(Number(btn.dataset.i), 1); renderGrid(); }));
          }
          renderSpreadsheetTable(gridHost, {
            rows: tareas.map((t, i) => ({ tarea_idx: i })),
            compact: true,
            pasteEnabled: false,
            showDirty: false,
            columns: [
              { key: 'tarea', label: 'Tarea', type: 'readonly', render: (row) => `<strong>${String.fromCharCode(65 + row.tarea_idx)}</strong>` },
              ...pendientes.map((l) => {
                const pid = Number(l.producto_id);
                return {
                  key: `p${pid}`,
                  label: esc(l.combinacion || l.sku || l.producto_nombre || `#${pid}`),
                  type: 'number',
                  min: 0,
                  step: 'any',
                  align: 'right',
                  editable: true,
                  parse: (val) => Math.max(0, Number(val) || 0),
                  render: (row) => fmtNum(tareas[row.tarea_idx].cells.get(pid) || 0),
                };
              }),
              {
                key: 'total_tarea',
                label: 'Total',
                type: 'readonly',
                align: 'right',
                render: (row) => `<strong>${fmtNum(totalTarea(tareas[row.tarea_idx]))}</strong>`,
              },
            ],
            tfootHtml: `<tr><td><strong>Totales por variante</strong></td>${pendientes.map((l) => `<td class="num"><span id="rep-ft-${Number(l.producto_id)}">0</span></td>`).join('')}<td class="num"><strong><span id="rep-ft-total">0</span></strong></td></tr>`,
            onCellChange: ({ row, key, value }) => {
              if (!String(key).startsWith('p')) return;
              const pid = Number(String(key).slice(1));
              const i = Number(row.tarea_idx);
              if (!Number.isInteger(pid) || !tareas[i]) return;
              tareas[i].cells.set(pid, Number(value) || 0);
              refreshAvisos(false);
            },
          });
          refreshAvisos(true);
        };

        const refreshAvisos = () => {
          const max = Math.max(0, Number(el.querySelector('#rep-max')?.value) || 0);
          const problemas = [];
          const asignadoPorPid = new Map();
          for (const l of pendientes) {
            const pid = Number(l.producto_id);
            const asignado = tareas.reduce((s, t) => s + (Number(t.cells.get(pid)) || 0), 0);
            asignadoPorPid.set(pid, asignado);
            if (Number(asignado.toFixed(4)) !== Number(l.pendiente)) {
              problemas.push(`${l.producto_nombre || l.sku || `#${pid}`}: asignado ${fmtNum(asignado)} de ${fmtNum(l.pendiente)} pendiente`);
            }
          }
          const lotesVistos = new Set();
          tareas.forEach((t, i) => {
            const tot = totalTarea(t);
            if (!(tot > 0)) problemas.push(`La tarea ${String.fromCharCode(65 + i)} quedó en 0: agregarle cantidades o quitarla.`);
            if (max > 0 && tot > max) problemas.push(`La tarea ${String.fromCharCode(65 + i)} (${fmtNum(tot)}) supera el máximo sugerido (${fmtNum(max)}): es solo una advertencia si querés mantenerla.`);
            const k = String(t.lote || '').trim().toLowerCase();
            if (k && lotesVistos.has(k)) problemas.push(`El lote «${t.lote}» está repetido.`);
            lotesVistos.add(k);
          });
          const bloqueantes = problemas.filter((p) => !/supera el máximo sugerido/.test(p));
          avisosHost.innerHTML = problemas.length
            ? `<div class="badge badge-warn">Revisá: ${problemas.map((p) => esc(p)).join(' · ')}</div>`
            : '<span class="badge badge-ok">Reparto completo: cada variante suma su pendiente.</span>';
          if (okBtn) okBtn.disabled = bloqueantes.length > 0;
          // Footer de totales por variante + total final (sin re-renderizar la grilla)
          for (const l of pendientes) {
            const pid = Number(l.producto_id);
            const span = el.querySelector(`#rep-ft-${pid}`);
            if (!span) continue;
            const asignado = asignadoPorPid.get(pid) || 0;
            span.textContent = fmtNum(asignado);
            span.className = Number(asignado.toFixed(4)) === Number(l.pendiente) ? 'text-success' : 'text-warn';
          }
          const ftTotal = el.querySelector('#rep-ft-total');
          if (ftTotal) {
            const totalAsignado = [...asignadoPorPid.values()].reduce((s, v) => s + Number(v || 0), 0);
            const totalPend = pendientes.reduce((s, l) => s + Number(l.pendiente), 0);
            ftTotal.textContent = `${fmtNum(totalAsignado)} / ${fmtNum(totalPend)}`;
          }
          // Totales y capacidad por tarea visibles sin re-renderizar (mantiene foco)
          el.querySelectorAll('.rep-cap').forEach((div, i) => {
            if (!tareas[i]) return;
            div.innerHTML = `${renderCapacidadTxt(tareas[i])} · Total: <strong>${fmtNum(totalTarea(tareas[i]))}</strong>`;
          });
        };

        el.querySelector('#rep-sugerir')?.addEventListener('click', () => { sugerir(); renderGrid(); });
        el.querySelector('#rep-max')?.addEventListener('input', () => refreshAvisos(false));
        el.querySelector('#rep-add')?.addEventListener('click', () => {
          tareas.push({ lote: loteSugerido(tareas.length), taller_id: tallerDefault, cells: new Map() });
          renderGrid();
        });
        el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
        el.querySelector('[data-ve-ok]')?.addEventListener('click', async () => {
          const payloadTareas = tareas
            .map((t) => ({
              lote_personalizado: String(t.lote || '').trim(),
              ...(t.taller_id ? { taller_id: Number(t.taller_id) } : {}),
              ...(t.centro_trabajo_id ? { centro_trabajo_id: Number(t.centro_trabajo_id) } : {}),
              lineas: [...t.cells.entries()].filter(([, v]) => Number(v) > 0).map(([producto_id, cantidad]) => ({ producto_id, cantidad: Number(cantidad) })),
            }))
            .filter((t) => t.lineas.length);
          if (!payloadTareas.length) { toast('No hay cantidades para repartir', true); return; }
          try {
            const res = await api(`/api/requerimientos/${requerimiento.id}/ordenes`, {
              method: 'POST',
              body: { tareas: payloadTareas },
            });
            const creadas = res?.created || [];
            cleanup();
            await refreshKPIs();
            toast(`${creadas.length} orden(es) creada(s): ${creadas.map((c) => c.codigo).join(', ')}`);
            await renderRequerimientoDetalleView({ id });
          } catch (err) {
            toast(err.message, true);
          }
        });
        renderGrid();
      },
    });
  };

  mountViewSchema(root, {
    entity: 'requerimientos',
    breadcrumb: { label: 'Volver a requerimientos', href: '/requerimientos' },
    title: `Requerimiento ${requerimiento.codigo || `#${requerimiento.requerimiento}`} — ${requerimiento.plantilla_nombre}`,
    subtitle: `${clienteHtml}Fecha del requerimiento: ${esc(requerimiento.fecha || '-')} · Entrega estimada: ${esc(requerimiento.fecha_est || '-')}`,
    badge: { text: requerimiento.estado || ESTADOS_REQUERIMIENTO.BORRADOR, className: estadoBadgeClass },
    statusbar: {
      actions: [
      { label: '+ Nuevo requerimiento', href: '/requerimientos/nuevo' },
      ...(isBorrador ? [{
        label: 'Confirmar requerimiento',
        primary: true,
        onClick: async () => {
          try {
            await api(`/api/requerimientos/${requerimiento.id}`, {
              method: 'PUT',
              body: JSON.stringify({ estado: ESTADOS_REQUERIMIENTO.CONFIRMADO }),
            });
            await refreshKPIs();
            toast('Requerimiento confirmado');
            await renderRequerimientoDetalleView({ id });
          } catch (err) {
            toast(err.message, true);
          }
        },
      }] : []),
      ...(requerimiento.estado !== ESTADOS_REQUERIMIENTO.CANCELADO ? [{ label: '+ Crear Venta', href: `/ventas/nueva?requerimiento_id=${requerimiento.id}` }] : []),
      { label: 'Imprimir requerimiento', onClick: async () => { await openPdfFromGetEndpoint(`/api/print/requerimiento/${requerimiento.id}/pdf`); } },
      ...(isBorrador ? [{ label: 'Editar requerimiento', href: `/requerimientos/${requerimiento.id}/editar` }] : []),
      ...(!isBorrador && requerimiento.plantilla_id && ![ESTADOS_REQUERIMIENTO.CANCELADO, ESTADOS_REQUERIMIENTO.ENTREGADO].includes(requerimiento.estado) && pendTotal > 0 ? [{
        label: 'Repartir en órdenes',
        primary: true,
        onClick: () => abrirModalReparto(),
      }] : []),
      ...(![ESTADOS_REQUERIMIENTO.ENTREGADO, ESTADOS_REQUERIMIENTO.CANCELADO].includes(requerimiento.estado) ? [{
        label: 'Cancelar requerimiento',
        className: 'btn btn-danger',
        onClick: async () => {
          if (!(await showConfirmModal('¿Cancelar este requerimiento?'))) return;
          try {
            await api(`/api/requerimientos/${requerimiento.id}/cancelar`, { method: 'POST' });
            await refreshKPIs();
            toast('Requerimiento cancelado');
            await renderRequerimientoDetalleView({ id });
          } catch (err) {
            toast(err.message, true);
          }
        },
      }] : []),
    ],
    steps: [
      { key: ESTADOS_REQUERIMIENTO.BORRADOR, label: ESTADOS_REQUERIMIENTO.BORRADOR },
      { key: ESTADOS_REQUERIMIENTO.CONFIRMADO, label: ESTADOS_REQUERIMIENTO.CONFIRMADO },
      { key: ESTADOS_REQUERIMIENTO.EN_PRODUCCION, label: ESTADOS_REQUERIMIENTO.EN_PRODUCCION },
      { key: ESTADOS_REQUERIMIENTO.ENTREGA_PARCIAL, label: 'Parcial' },
      { key: ESTADOS_REQUERIMIENTO.ENTREGADO, label: ESTADOS_REQUERIMIENTO.ENTREGADO },
    ],
    currentStep: requerimiento.estado,
    },
    smartButtons: [
      ...(ordenes.length > 0 ? [{ label: 'Órdenes', count: ordenes.length, href: ordenes.length === 1 ? `/ordenes/${ordenes[0].id}` : '/ordenes' }] : []),
      { label: 'Insumos', count: snapshot.length },
    ],
    kpis: [],
    record: requerimiento,
    sheet: {
      footerHtml: `
        <div class="ve-doc-sheet mb-md">
          <div class="ve-doc-sheet-title">Requerimiento ${esc(requerimiento.codigo || `#${requerimiento.requerimiento}`)} — ${esc(requerimiento.plantilla_nombre)}</div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Producto</span>
              <div class="ve-doc-field-ctrl">${requerimiento.plantilla_id ? `<a href="/plantillas/${requerimiento.plantilla_id}" data-link class="link-primary"><strong>${esc(requerimiento.plantilla_nombre)}</strong></a>` : esc(requerimiento.plantilla_nombre || '-')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Venta vinculada</span>
              <div class="ve-doc-field-ctrl">${requerimiento.venta_id ? `<a href="/ventas/${requerimiento.venta_id}" data-link class="link-primary"><strong>${esc(requerimiento.venta_numero || `Venta #${requerimiento.venta_id}`)}</strong></a>` : '<span class="muted">Sin vincular</span>'}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Cliente</span>
              <div class="ve-doc-field-ctrl">${requerimiento.contacto_nombre ? (requerimiento.contacto_id ? `<a href="/contactos/${requerimiento.contacto_id}" data-link class="link-primary"><strong>${esc(requerimiento.contacto_nombre)}</strong></a>` : `<strong>${esc(requerimiento.contacto_nombre)}</strong>`) : '<span class="muted">Sin cliente</span>'}</div>
            </div>
          </div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Fecha del requerimiento</span>
              <div class="ve-doc-field-ctrl">${esc(requerimiento.fecha || '-')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Entrega Estimada</span>
              <div class="ve-doc-field-ctrl">${esc(requerimiento.fecha_est || '-')}</div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Total / Pendiente</span>
              <div class="ve-doc-field-ctrl"><strong>${requerimiento.cantidad} u.</strong> <span class="${pendTotal > 0 ? 'text-warn' : 'text-success'}">(Pendiente: ${pendTotal} u.)</span></div>
            </div>
            <div class="ve-doc-field">
              <span class="ve-doc-field-label">Órdenes vinculadas</span>
              <div class="ve-doc-field-ctrl">${ordenes.length}</div>
            </div>
            ${requerimiento.observaciones ? `
            <div class="ve-doc-field ve-doc-field-full">
              <span class="ve-doc-field-label">Observaciones</span>
              <div class="ve-doc-field-ctrl">${esc(requerimiento.observaciones)}</div>
            </div>` : ''}
          </div>
          <div class="ve-doc-totals-wrap">
            <div class="ve-doc-totals">
              <div class="ve-doc-totals-row ve-doc-totals-total"><span>Costo total de insumos:</span><strong>${fmtMoney(totalCosto)}</strong></div>
            </div>
          </div>
        </div>
        ${vinculadosHtml}
      `,
      tabs: [
        { id: 'detalle', label: 'Detalle vs Pendiente', badge: (lineas || []).length, html: detalleHtml },
        { id: 'insumos', label: 'Insumos a Comprar', badge: snapshot.length, html: snapshotHtml },
      ],
    },
    defaultTab: 'detalle',
    meta: {
      entidadTipo: 'requerimiento',
      entidadId: id,
      titulo: `Requerimiento ${requerimiento.codigo || `#${requerimiento.requerimiento}`}`,
      record: requerimiento,
    },
    onAfterMount: (container) => {
      const detalleRows = (lineas || []).map(l => {
        const p = pendMap.get(Number(l.producto_id));
        return {
          ...l,
          pendiente: p ? p.pendiente : l.cantidad,
        };
      });
      renderSpreadsheetTable(container.querySelector('#requerimiento-detalle-sheet'), {
        rows: detalleRows,
        emptyText: 'Este requerimiento no tiene líneas.',
        compact: true,
        pasteEnabled: false,
        showDirty: false,
        copyActions: {
          image: true,
          text: true,
          title: `Requerimiento #${requerimiento.requerimiento} — ${requerimiento.plantilla_nombre || ''}`,
          subtitle: `Fecha: ${requerimiento.fecha || '-'} · Entrega estimada: ${requerimiento.fecha_est || '-'} · Cliente: ${requerimiento.contacto_nombre || '-'} · Estado: ${requerimiento.estado || '-'} · Total: ${requerimiento.cantidad} u. · Pendiente: ${pendTotal} u.`,
        },
        exportFilename: `requerimiento_${requerimiento.requerimiento}_detalle.csv`,
        columns: [
          {
            key: 'sku',
            label: 'Código',
            type: 'readonly',
            nowrap: true,
            width: 110,
            render: (l) => l.sku ? `<code>${esc(l.sku)}</code>` : '<span class="muted">—</span>',
          },
          {
            key: 'producto_nombre',
            label: 'Producto',
            type: 'readonly',
            render: (l) => {
              const nombre = l.producto_nombre || l.combinacion || '-';
              const detalle = l.combinacion && l.combinacion !== nombre ? l.combinacion : '';
              return `<strong>${esc(nombre)}</strong>${detalle ? `<div class="muted text-sm">${esc(detalle)}</div>` : ''}`;
            },
          },
          {
            key: 'cantidad',
            label: 'Requerimiento original',
            type: 'readonly',
            align: 'right',
            nowrap: true,
            render: (l) => fmtNum(l.cantidad),
          },
          {
            key: 'pendiente',
            label: 'Pendiente',
            type: 'readonly',
            align: 'right',
            nowrap: true,
            render: (l) => fmtNum(l.pendiente),
          },
        ],
        tfootHtml: `
          <tr>
            <td></td>
            <td><strong>Total</strong></td>
            <td class="num"><strong>${fmtNum(requerimiento.cantidad)}</strong></td>
            <td class="num"><strong>${fmtNum(pendTotal)}</strong></td>
          </tr>
        `,
      });

      const filasCopiarSel = (sel) => sel.map((s) => [
        String(s.nombre || '').replace(/[\t\r\n]+/g, ' '),
        `${fmtNum(s.cantidad_requerida)} ${s.udm || ''}`.trim().replace(/[\t\r\n]+/g, ' '),
        fmtMoney(s.precio_unitario),
        fmtMoney(s.subtotal),
      ]);

      renderSpreadsheetTable(container.querySelector('#requerimiento-snapshot-sheet'), {
        rows: snapshot,
        emptyText: 'Este requerimiento no tiene insumos cargados.',
        compact: true,
        pasteEnabled: false,
        showDirty: false,
        selectable: true,
        columnVisibility: true,
        copyActions: { text: true, image: true, title: `Requerimiento ${requerimiento.codigo || `#${requerimiento.requerimiento}`}` },
        exportFilename: `requerimiento_${requerimiento.requerimiento}_insumos.csv`,
        bulkActions: [{
          id: 'copiar-seleccion',
          label: 'Copiar selección',
          onClick: async (sel) => {
            if (!sel.length) return;
            const texto = [
              'Producto / Insumo\tRequerido\tPrecio Unit.\tSubtotal',
              ...filasCopiarSel(sel).map((r) => r.join('\t')),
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
              headers: ['Producto / Insumo', 'Requerido', 'Precio Unit.', 'Subtotal'],
              rows: filasCopiarSel(sel),
              aligns: ['left', 'right', 'right', 'right'],
              colWidths: [360, 150, 140, 160],
              title: `Requerimiento ${requerimiento.codigo || `#${requerimiento.requerimiento}`}`,
              subtitle: `${sel.length} línea(s) seleccionada(s)`,
              filename: `requerimiento_${requerimiento.requerimiento}_insumos.png`,
            });
            toast(copiado ? `${sel.length} línea(s) copiada(s) como imagen` : 'Imagen descargada (el portapapeles no aceptó la copia)', !copiado);
          },
        }],
        columns: [
          {
            key: 'comprado',
            label: 'Comprado',
            lock: true,
            type: 'checkbox',
            align: 'center',
            editable: () => ![ESTADOS_REQUERIMIENTO.ENTREGADO, ESTADOS_REQUERIMIENTO.CANCELADO].includes(requerimiento.estado),
            render: (item) => Number(item.comprado) === 1
              ? '<span class="badge badge-ok">Sí</span>'
              : '<span class="muted">No</span>',
          },
          { key: 'etapa_nombre', label: 'Etapa', type: 'readonly', render: (item) => esc(item.etapa_nombre || 'Sin etapa') },
          { key: 'nombre', label: 'Producto / Insumo', type: 'readonly', render: (item) => `${esc(item.nombre)}` },
          { key: 'tipo', label: 'Tipo', type: 'readonly', defaultHidden: true, render: (item) => badgeForTipo(item.tipo) },
          { key: 'categoria', label: 'Categoría', type: 'readonly', render: (item) => `<span class="badge badge-muted">${esc(item.categoria)}</span>` },
          { key: 'proveedor_nombre', label: 'Proveedor', type: 'readonly', render: (item) => (!item.proveedor_nombre && Number(item.faltante) > 0 && item.tipo !== TIPOS_PRODUCTO.SERVICIO) ? '<span class="badge badge-warn">Sin proveedor</span>' : esc(item.proveedor_nombre || '-') },
          { key: 'cantidad_requerida', label: 'Req. Exacto', type: 'readonly', align: 'right', nowrap: true, render: (item) => fmtNum(item.cantidad_requerida) },
          { key: 'stock_disponible', label: 'Stock disponible', type: 'readonly', align: 'right', nowrap: true, render: (item) => item.tipo === TIPOS_PRODUCTO.SERVICIO ? '-' : fmtNum(item.stock_disponible) },
          { key: 'faltante', label: 'Falta', type: 'readonly', align: 'right', nowrap: true, render: (item) => item.tipo === TIPOS_PRODUCTO.SERVICIO ? '-' : (Number(item.faltante) > 0 ? `<strong>${fmtNum(item.faltante)}</strong>` : '<span class="muted">0</span>') },
          { key: 'minimo_compra', label: 'Mín. Compra', type: 'readonly', align: 'right', nowrap: true, render: (item) => item.tipo === TIPOS_PRODUCTO.SERVICIO ? '-' : fmtNum(item.minimo_compra) },
          { key: 'cantidad_a_comprar', label: 'Lote de compra', type: 'readonly', align: 'right', nowrap: true, render: (item) => `<strong>${fmtNum(item.cantidad_a_comprar)}</strong>` },
          { key: 'udm', label: 'UdM', type: 'readonly', nowrap: true },
          { key: 'precio_unitario', label: 'Precio Unit.', type: 'readonly', align: 'right', nowrap: true, render: (item) => fmtMoney(item.precio_unitario) },
          { key: 'subtotal', label: 'Subtotal', type: 'readonly', align: 'right', nowrap: true, render: (item) => `<strong>${fmtMoney(item.subtotal)}</strong>` },
        ],
        tfootHtml: snapshot.length > 0 ? `
          <tr>
            <td colspan="13"><strong>Total de materiales y servicios</strong></td>
            <td class="num"><strong>${fmtMoney(totalCosto)}</strong></td>
          </tr>
        ` : '',
        onCellChange: async ({ row, key, value }) => {
          if (key !== 'comprado') return;
          try {
            await api(`/api/requerimiento-insumos/${row.id}`, {
              method: 'PUT',
              body: JSON.stringify({ comprado: Boolean(Number(value)) }),
            });
            toast(Number(value) ? 'Marcado como comprado' : 'Desmarcado');
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
      });

      container.querySelector('#btn-export-snapshot')?.addEventListener('click', () => {
        const header = ['Etapa', 'Producto', 'Categoria', 'Proveedor', 'Requerido', 'StockDisponible', 'Falta', 'MinimoCompra', 'LoteCompra', 'UdM', 'PrecioUnitario', 'Subtotal', 'Comprado'];
        const lines = [header.join(',')];
        for (const s of snapshot) {
          lines.push([
            `"${(s.etapa_nombre || 'Sin etapa').replace(/"/g, '""')}"`,
            `"${(s.nombre || '').replace(/"/g, '""')}"`,
            `"${(s.categoria || '').replace(/"/g, '""')}"`,
            `"${(s.proveedor_nombre || '').replace(/"/g, '""')}"`,
            s.cantidad_requerida,
            s.stock_disponible ?? '',
            s.faltante ?? '',
            s.minimo_compra,
            s.cantidad_a_comprar,
            `"${s.udm}"`,
            s.precio_unitario,
            s.subtotal,
            s.comprado ? 'SI' : 'NO',
          ].join(','));
        }
        downloadCSV(lines.join('\n'), `requerimiento_${requerimiento.requerimiento}_insumos.csv`);
      });
    },
  });
}
