import { api, toast } from '../../../lib/api.js';
import { esc, fmtDate, fmtDateTimeAr, fmtMoney, fmtNum, renderActionBtn, linkSeguimientoEnvio, estadoBadge, cargarConFallback } from '../../../lib/format.js';
import { mountPageView, renderDataTable, mountViewSchema, mountFormFields, mountRichEditor, showConfirmModal, showPromptModal } from '../../../lib/engine/index.js';
import { buildContactoFormConfig } from '../../contactos/views/contactosView.js';
import { ESTADOS_TAREA, TIPOS_AUSENCIA, sincronizarFechasLicencia, ESTADOS_COMUNICACION_OFICIAL } from '../../../lib/ssotConstants.js';
import { navigate } from '../../../router.js';

/**
 * Portal autenticado del contacto: con tu usuario vinculado a un contacto
 * ves tus documentos, tus datos, tus proyectos y tus tareas asignadas.
 * Todo sale acotado al contacto de tu sesión, nunca a otro.
 */
export async function renderMiPortalView() {
  const root = document.getElementById('app-view');
  if (!root) return;

  const resumen = await api('/api/portal-auth/resumen').catch(() => null);
  if (!resumen?.vinculado) {
    mountPageView(root, {
      title: 'Mi portal',
      subtitle: 'Tu espacio como cliente, proveedor o taller.',
      bodyHtml: `
        <div class="card">
          <div class="card-body text-center">
            <h2>Tu usuario todavía no está vinculado a un contacto</h2>
            <p class="muted">Si sos empleado, verificá con RRHH que tu legajo tenga tu contacto cargado. Si no, pedile al administrador que vincule tu usuario con tu ficha de contacto.</p>
          </div>
        </div>
      `,
    });
    return;
  }

  const contacto = resumen.contacto || {};
  const tipoLabel = (t) => ({ venta: 'Venta', compra: 'Compra', orden_compra: 'Orden de compra' }[t] || t);

  const documentosHtml = `
    ${resumen.ventas ? `
      <div class="card mb-md">
        <div class="card-header"><h2>Mis ventas</h2></div>
        <div id="miportal-ventas-table"></div>
      </div>` : ''}
    ${resumen.compras ? `
      <div class="card mb-md">
        <div class="card-header"><h2>Mis compras y órdenes</h2></div>
        <div id="miportal-compras-table"></div>
      </div>` : ''}
    ${resumen.trabajos ? `
      <div class="card mb-md">
        <div class="card-header"><h2>Mis trabajos en producción</h2></div>
        <div id="miportal-trabajos-table"></div>
      </div>` : ''}
    <div class="card mb-md">
      <div class="card-header"><h2>Mis cobros</h2></div>
      <div id="miportal-cobros-table"></div>
    </div>
    <div class="card mb-md">
      <div class="card-header"><h2>Mis pagos</h2></div>
      <div id="miportal-pagos-table"></div>
    </div>
    <div class="card mb-md">
      <div class="card-header"><h2>Mis operaciones de stock</h2></div>
      <div id="miportal-ops-table"></div>
    </div>
    ${!resumen.ventas && !resumen.compras && !resumen.trabajos ? '<div class="card"><div class="card-body"><p class="muted">Tu contacto no está marcado como cliente, proveedor ni taller, así que no hay documentos comerciales para mostrar. Igual podés ver tus cobros, pagos y operaciones de stock acá abajo si existen.</p></div></div>' : ''}
  `;

const docColumns = [
    { label: 'Tipo', render: d => esc(tipoLabel(d.tipo)) },
    { label: 'Número', render: d => esc(d.numero || `#${d.id}`) },
    { label: 'Fecha', render: d => (d.fecha ? fmtDate(d.fecha) : '-') },
    { label: 'Estado', render: d => esc(d.estado || '-') },
    { label: 'Total', align: 'right', render: d => fmtMoney(d.total) },
  ];

  const renderDocsConPdf = (panel, selector, rows, emptyText) => {
    renderDataTable(panel.querySelector(selector), {
      rows: rows || [],
      selectable: false,
      paginate: false,
      emptyText,
      columns: [
        { label: 'Número', render: d => esc(d.numero || `#${d.id}`) },
        { label: 'Fecha', render: d => (d.fecha ? fmtDate(d.fecha) : '-') },
        { label: 'Concepto', render: d => esc(d.concepto || '—') },
        { label: 'Estado', render: d => esc(d.estado || '-') },
        { label: 'Monto', align: 'right', render: d => fmtMoney(d.monto) },
        {
          label: 'PDF', align: 'right',
          render: d => d.pdf_url ? `<div class="actions">${renderActionBtn({ icon: 'pdf', title: 'Descargar PDF', href: d.pdf_url })}</div>` : '',
        },
      ],
    });
  };

  mountPageView(root, {
    title: 'Mi portal',
    defaultTab: new URLSearchParams(window.location.search).get('tab') || undefined,
    actions: [
      { label: 'Editar mis datos', href: '/mi-portal/datos' },
    ],
    subtitle: `${esc(contacto.nombre || contacto.razon_social || '')}${contacto.cuit ? ` · CUIT ${esc(contacto.cuit)}` : ''}`,
    tabs: [
      {
        id: 'documentos',
        label: 'Mis documentos',
        html: documentosHtml,
        onMount: (panel) => {
          if (resumen.ventas) {
            renderDataTable(panel.querySelector('#miportal-ventas-table'), {
              rows: resumen.ventas,
              selectable: false,
              paginate: false,
              emptyText: 'Todavía no tenés ventas registradas.',
              columns: [...docColumns, {
                label: 'PDF', align: 'right',
                render: d => d.pdf_url ? `<div class="actions">${renderActionBtn({ icon: 'pdf', title: 'Descargar PDF', href: d.pdf_url })}</div>` : '',
              }],
            });
          }
          if (resumen.compras) {
            renderDataTable(panel.querySelector('#miportal-compras-table'), {
              rows: resumen.compras,
              selectable: false,
              paginate: false,
              emptyText: 'Todavía no tenés compras ni órdenes registradas.',
              columns: [...docColumns, {
                label: 'PDF', align: 'right',
                render: d => d.pdf_url ? `<div class="actions">${renderActionBtn({ icon: 'pdf', title: 'Descargar PDF', href: d.pdf_url })}</div>` : '',
              }],
            });
          }
          renderDocsConPdf(panel, '#miportal-cobros-table', resumen.cobros, 'No tenés cobros registrados.');
          renderDocsConPdf(panel, '#miportal-pagos-table', resumen.pagos, 'No tenés pagos registrados.');
          renderDataTable(panel.querySelector('#miportal-ops-table'), {
            rows: resumen.operaciones_stock || [],
            selectable: false,
            paginate: false,
            emptyText: 'No tenés operaciones de stock registradas.',
            columns: [
              { label: 'Número', render: o => esc(o.numero || `#${o.id}`) },
              { label: 'Tipo', render: o => esc(o.tipo || '') },
              { label: 'Fecha', render: o => (o.fecha ? fmtDate(o.fecha) : '-') },
              { label: 'Origen → Destino', render: o => `${esc(o.origen_nombre || '-')} → ${esc(o.destino_nombre || '-')}` },
              { label: 'Estado', render: o => esc(o.estado || '') },
              {
                label: 'PDF', align: 'right',
                render: o => o.pdf_url ? `<div class="actions">${renderActionBtn({ icon: 'pdf', title: 'Descargar PDF', href: o.pdf_url })}</div>` : '',
              },
            ],
          });
          if (resumen.trabajos) {
            renderDataTable(panel.querySelector('#miportal-trabajos-table'), {
              rows: resumen.trabajos,
              selectable: false,
              paginate: false,
              emptyText: 'No tenés trabajos asignados por el momento.',
              columns: [
                { label: 'Orden', render: e => esc(e.orden_codigo || `#${e.orden_id}`) },
                { label: 'Etapa', render: e => esc(e.nombre || '') },
                { label: 'Estado', render: e => esc(e.estado || '') },
                { label: 'Objetivo', align: 'right', render: e => fmtNum(e.cantidad_objetivo || 0) },
                { label: 'Presentada', align: 'right', render: e => fmtNum(e.cantidad_presentada || e.cantidad_producida || 0) },
                {
                  label: 'Insumos en mi poder',
                  render: e => (e.saldo_en_taller || []).length
                    ? e.saldo_en_taller.map(s => `<div>${esc(s.producto_nombre || `#${s.producto_id}`)}: ${fmtNum(s.saldo || 0)} ${esc(s.udm || '')}</div>`).join('')
                    : '<span class="muted">Sin insumos en mi poder</span>',
                },
              ],
            });
          }
        },
      },
      {
        id: 'pedidos',
        label: 'Mis pedidos',
        html: `
          <div class="card mb-md">
            <div class="card-header"><h2>Nuevo pedido</h2></div>
            <form id="miportal-nuevo-pedido" class="form-grid">
              <label>
                <span>Modelo</span>
                <select name="plantilla_id" id="miportal-pedido-plantilla" required>
                  <option value="">Elegí un modelo…</option>
                </select>
              </label>
              <label>
                <span>Fecha deseada</span>
                <input type="date" name="fecha_est" />
              </label>
              <div class="full" id="miportal-pedido-variantes"><span class="muted text-sm">Elegí un modelo para cargar las cantidades por variante.</span></div>
              <label class="full">
                <span>Observaciones</span>
                <textarea name="observaciones" rows="2" placeholder="Opcional"></textarea>
              </label>
              <div class="full actions">
                <button type="submit" class="btn btn-primary">Enviar pedido</button>
              </div>
            </form>
          </div>
          <div class="card mb-md">
            <div class="card-header"><h2>Mis pedidos</h2></div>
            <div id="miportal-pedidos-table"></div>
          </div>
          <div class="card mb-md">
            <div class="card-header"><h2>Mis remitos</h2></div>
            <div id="miportal-remitos-table"></div>
          </div>
        `,
        onMount: async (panel) => {
          const pedidos = await api('/api/portal-auth/mis-pedidos').catch(() => []);
          renderDataTable(panel.querySelector('#miportal-pedidos-table'), {
            rows: pedidos || [],
            selectable: false,
            paginate: false,
            emptyText: 'Todavía no hiciste pedidos.',
            columns: [
              { label: 'Número', render: (r) => esc(r.numero || `#${r.id}`) },
              { label: 'Modelo', render: (r) => esc(r.plantilla_nombre || '—') },
              { label: 'Fecha', render: (r) => (r.fecha ? fmtDate(r.fecha) : '-') },
              { label: 'Fecha deseada', render: (r) => (r.fecha_est ? fmtDate(r.fecha_est) : '-') },
              { label: 'Estado', render: (r) => esc(r.estado_cliente || r.estado || '-') },
              { label: 'Ítems', align: 'right', render: (r) => `${esc(r.items_count ?? 0)} · ${esc(fmtNum(r.cantidad_total || 0))}` },
            ],
          });
          const remitos = await api('/api/portal-auth/mis-remitos').catch(() => []);
          renderDataTable(panel.querySelector('#miportal-remitos-table'), {
            rows: remitos || [],
            selectable: false,
            paginate: false,
            emptyText: 'Todavía no hay remitos para mostrar.',
            columns: [
              { label: 'Número', render: (r) => esc(r.numero || `#${r.id}`) },
              { label: 'Tipo', render: (r) => esc(r.etiqueta || r.tipo || '') },
              { label: 'Fecha', render: (r) => (r.fecha ? fmtDate(r.fecha) : '-') },
              { label: 'Origen → Destino', render: (r) => `${esc(r.origen_nombre || '-')} → ${esc(r.destino_nombre || '-')}` },
              { label: 'Estado', render: (r) => esc(r.estado || '') },
              {
                label: 'Seguimiento', align: 'right',
                render: (r) => { const s2 = linkSeguimientoEnvio({ codigo_seguimiento: r.codigo_seguimiento, proveedor_envio: r.metodo_envio_nombre || r.envio }); return s2.url ? `<a class="btn btn-sm" href="${esc(s2.url)}" target="_blank" rel="noopener">Seguir envío</a>` : (s2.codigo ? `<span class="muted">${esc(s2.codigo)}</span>` : ''); },
              },
              {
                label: 'PDF', align: 'right',
                render: (r) => r.pdf_url ? `<div class="actions">${renderActionBtn({ icon: 'pdf', title: 'Descargar PDF', href: r.pdf_url })}</div>` : '',
              },
            ],
          });

          const selectPlantilla = panel.querySelector('#miportal-pedido-plantilla');
          const hostVariantes = panel.querySelector('#miportal-pedido-variantes');
          const plantillas = await api('/api/plantillas?se_fabrica=1&pageSize=100').catch(() => []);
          const listaPlantillas = Array.isArray(plantillas) ? plantillas : (plantillas?.items || []);
          for (const pl of listaPlantillas) {
            const opt = document.createElement('option');
            opt.value = String(pl.id);
            opt.textContent = pl.nombre || pl.codigo || `Modelo #${pl.id}`;
            selectPlantilla.appendChild(opt);
          }
          selectPlantilla.addEventListener('change', async () => {
            const plantillaId = selectPlantilla.value;
            if (!plantillaId) {
              hostVariantes.innerHTML = '<span class="muted text-sm">Elegí un modelo para cargar las cantidades por variante.</span>';
              return;
            }
            const productosRes = await api(`/api/productos?plantilla_id=${encodeURIComponent(plantillaId)}&pageSize=100`).catch(() => []);
            const variantes = Array.isArray(productosRes) ? productosRes : (productosRes?.items || []);
            hostVariantes.innerHTML = variantes.length
              ? variantes.map((prod) => `
                  <label>
                    <span>${esc(prod.nombre || prod.sku || `Producto #${prod.id}`)}</span>
                    <input type="number" min="0" step="1" name="cant_${prod.id}" placeholder="0" />
                  </label>`).join('')
              : '<span class="muted text-sm">Este modelo no tiene variantes cargadas.</span>';
          });
          panel.querySelector('#miportal-nuevo-pedido')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const fd = new FormData(ev.currentTarget);
            const lineas = [];
            for (const [name, value] of fd.entries()) {
              if (!name.startsWith('cant_')) continue;
              const cantidad = Number(value || 0);
              if (cantidad > 0) lineas.push({ producto_id: Number(name.replace('cant_', '')), cantidad });
            }
            try {
              await api('/api/portal-auth/mis-pedidos', {
                method: 'POST',
                body: {
                  plantilla_id: Number(fd.get('plantilla_id') || 0),
                  fecha_est: String(fd.get('fecha_est') || '').trim() || undefined,
                  observaciones: String(fd.get('observaciones') || '').trim(),
                  lineas,
                },
              });
              toast('Pedido enviado. Lo va a revisar el equipo.');
              await renderMiPortalView();
            } catch (err) {
              toast(err.message || 'No se pudo enviar el pedido', true);
            }
          });
        },
      },
      {
        id: 'casos',
        label: 'Mis casos',
        html: `
          <div class="card mb-md">
            <div class="card-header"><h2>Nuevo reclamo o caso</h2></div>
            <form id="miportal-caso-form" class="form-grid">
              <label><span>Título *</span><input type="text" name="titulo" required placeholder="Ej: Falla en el producto recibido" /></label>
              <label><span>Prioridad</span>
                <select name="prioridad">
                  <option value="baja">Baja</option>
                  <option value="media" selected>Media</option>
                  <option value="alta">Alta</option>
                </select>
              </label>
              <label class="full"><span>Descripción *</span><textarea name="descripcion" required rows="3" placeholder="Contanos qué pasó"></textarea></label>
              <div class="full actions"><button type="submit" class="btn btn-primary">Enviar caso</button></div>
            </form>
          </div>
          <div class="card"><div id="miportal-casos-table"></div></div>
        `,
        onMount: async (panel) => {
          const dibujarCasos = async () => {
            const rows = await api('/api/portal-auth/mis-casos').catch(() => []);
            renderDataTable(panel.querySelector('#miportal-casos-table'), {
              rows: rows || [],
              selectable: false,
              paginate: false,
              emptyText: 'No tenés casos abiertos.',
              columns: [
                { label: 'Número', render: r => esc(r.numero || `#${r.id}`) },
                { label: 'Título', render: r => esc(r.titulo || '—') },
                { label: 'Estado', render: r => estadoBadge(r.estado) },
                { label: 'Comentarios', render: r => (r.comentarios || []).length ? (r.comentarios || []).map(c2 => esc(c2.contenido)).join('<br>') : '<span class="muted">—</span>' },
                { label: 'Resolución', render: r => esc(r.resolucion || '—') },
                { label: '', align: 'right', render: r => `<button type="button" class="btn btn-sm" data-caso-comentar="${r.id}">Comentar</button>` },
              ],
            });
            panel.querySelectorAll('[data-caso-comentar]').forEach(btn => btn.addEventListener('click', async () => {
              const texto = await showPromptModal('Comentario para el equipo', { title: 'Agregar comentario al caso', placeholder: 'Escribí tu mensaje…' });
              if (!texto) return;
              try {
                await api(`/api/portal-auth/mis-casos/${btn.dataset.casoComentar}/comentarios`, { method: 'POST', body: { contenido: texto } });
                toast('Comentario agregado');
                await dibujarCasos();
              } catch (err) { toast(err.message, true); }
            }));
          };
          panel.querySelector('#miportal-caso-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            try {
              await api('/api/portal-auth/mis-casos', { method: 'POST', body: { titulo: fd.get('titulo'), descripcion: fd.get('descripcion'), prioridad: fd.get('prioridad') } });
              toast('Caso enviado');
              e.currentTarget.reset();
              await dibujarCasos();
            } catch (err) { toast(err.message, true); }
          });
          await dibujarCasos();
        },
      },
      {
        id: 'cuenta-corriente',
        label: 'Cuenta corriente',
        html: `
          <div class="card mb-md">
            <div class="card-header">
              <h2>Como cliente</h2>
              <a href="/api/portal-auth/pdf/cuenta-corriente" target="_blank" rel="noopener" class="btn btn-sm">Descargar PDF</a>
            </div>
            <div id="miportal-cc-cliente-table"></div>
          </div>
          <div class="card mb-md">
            <div class="card-header"><h2>Como proveedor</h2></div>
            <div id="miportal-cc-proveedor-table"></div>
          </div>
        `,
        onMount: async (panel) => {
          const cc = await api('/api/portal-auth/mi-cuenta-corriente').catch(() => null);
          const colsCc = [
            { label: 'Fecha y hora', render: m => (m.fechaHora ? esc(m.fechaHora) : (m.fecha ? fmtDate(m.fecha) : '-')) },
            { label: 'Comprobante', render: m => `<strong>${esc(m.tipo || '')}</strong> <span class="muted">${esc(m.numero || '')}</span>` },
            { label: 'Debe', align: 'right', render: m => Number(m.debe) > 0 ? fmtMoney(m.debe) : '<span class="muted">-</span>' },
            { label: 'Haber', align: 'right', render: m => Number(m.haber) > 0 ? fmtMoney(m.haber) : '<span class="muted">-</span>' },
            { label: 'Saldo', align: 'right', render: m => `<strong>${fmtMoney(m.saldo || 0)}</strong>` },
          ];
          renderDataTable(panel.querySelector('#miportal-cc-cliente-table'), {
            rows: cc?.movsCliente || [],
            selectable: false,
            paginate: false,
            emptyText: 'Sin movimientos como cliente.',
            columns: colsCc,
          });
          renderDataTable(panel.querySelector('#miportal-cc-proveedor-table'), {
            rows: cc?.movsProveedor || [],
            selectable: false,
            paginate: false,
            emptyText: 'Sin movimientos como proveedor.',
            columns: colsCc,
          });
        },
      },
      {
        id: 'archivos',
        label: 'Mis archivos',
        html: `
          <div class="card">
            <div class="card-header">
              <h2>Mis archivos</h2>
              <label class="btn btn-sm btn-primary" for="miportal-upload">Subir archivo</label>
              <input type="file" id="miportal-upload" class="hidden" multiple />
            </div>
            <div id="miportal-archivos-table"></div>
          </div>
        `,
        onMount: async (panel) => {
          const rows = await api('/api/portal-auth/mis-archivos').catch(() => []);
          const fmtTam = (bytes) => {
            const n = Number(bytes || 0);
            if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
            if (n >= 1024) return `${Math.round(n / 1024)} KB`;
            return `${n} B`;
          };
          renderDataTable(panel.querySelector('#miportal-archivos-table'), {
            rows: rows || [],
            selectable: false,
            paginate: false,
            emptyText: 'No tenés archivos cargados en tu ficha, tus carpetas o tus proyectos.',
            columns: [
              { label: 'Archivo', render: a => `<strong>${esc(a.nombre)}</strong><div class="muted text-sm">${esc(a.origen || '')}</div>` },
              { label: 'Tipo', render: a => `<span class="muted">${esc(a.mime_type || '—')}</span>` },
              { label: 'Tamaño', align: 'right', render: a => fmtTam(a.tamano) },
              { label: 'Subido', render: a => (a.created_at ? fmtDate(a.created_at) : '-') },
              {
                label: 'Acciones', align: 'right',
                render: a => `
                  <div class="actions">
                    ${renderActionBtn({ icon: 'view', title: 'Descargar archivo', href: `/api/portal-auth/archivos/${a.id}/download` })}
                    ${renderActionBtn({ icon: 'edit', title: 'Renombrar archivo', attrs: { 'data-mia-renombrar': a.id, 'data-mia-nombre': a.nombre } })}
                    ${renderActionBtn({ icon: 'delete', title: 'Eliminar archivo', variant: 'danger', attrs: { 'data-mia-eliminar': a.id } })}
                  </div>`,
              },
            ],
          });
          panel.querySelectorAll('[data-mia-renombrar]').forEach(btn => btn.addEventListener('click', async () => {
            const nuevo = await showPromptModal('Nuevo nombre del archivo', { title: 'Renombrar archivo', defaultValue: btn.dataset.miaNombre || '', required: true });
            if (!nuevo || !String(nuevo).trim()) return;
            try {
              await api(`/api/portal-auth/mis-archivos/${btn.dataset.miaRenombrar}`, { method: 'PUT', body: JSON.stringify({ nombre: String(nuevo).trim() }) });
              toast('Archivo renombrado');
              await renderMiPortalView();
            } catch (err) { toast(err.message, true); }
          }));
          panel.querySelectorAll('[data-mia-eliminar]').forEach(btn => btn.addEventListener('click', async () => {
            if (!(await showConfirmModal('¿Eliminar este archivo? Esta acción no se puede deshacer.'))) return;
            try {
              await api(`/api/portal-auth/mis-archivos/${btn.dataset.miaEliminar}`, { method: 'DELETE' });
              toast('Archivo eliminado');
              await renderMiPortalView();
            } catch (err) { toast(err.message, true); }
          }));
          panel.querySelector('#miportal-upload')?.addEventListener('change', async (ev) => {
            const files = [...(ev.target.files || [])];
            ev.target.value = '';
            for (const file of files) {
              if (file.size > 10 * 1024 * 1024) {
                toast(`"${file.name}" supera el máximo de 10 MB por archivo.`, true);
                continue;
              }
              try {
                const dataBase64 = await new Promise((resolve, reject) => {
                  const r = new FileReader();
                  r.onload = () => resolve(String(r.result || ''));
                  r.onerror = () => reject(new Error('No se pudo leer el archivo'));
                  r.readAsDataURL(file);
                });
                await api('/api/portal-auth/mis-archivos', {
                  method: 'POST',
                  body: JSON.stringify({ nombre: file.name, mime_type: file.type || 'application/octet-stream', data_base64: dataBase64 }),
                });
              } catch (err) { toast(err.message, true); }
            }
            toast(files.length ? 'Archivo(s) subido(s) a tu ficha' : 'Sin archivos para subir');
            await renderMiPortalView();
          });
        },
      },
      {
        id: 'proyectos',
        label: 'Mis proyectos',
        html: '<div class="card"><div id="miportal-proyectos-table"></div></div>',
        onMount: async (panel) => {
          const rows = await api('/api/portal-auth/mis-proyectos').catch(() => []);
          renderDataTable(panel.querySelector('#miportal-proyectos-table'), {
            rows: rows || [],
            selectable: false,
            paginate: false,
            emptyText: 'No tenés proyectos asignados.',
            columns: [
              { label: 'Código', render: p => esc(p.codigo || '') },
              { label: 'Proyecto', render: p => esc(p.nombre || '') },
              { label: 'Tipo', render: p => esc(p.tipo || '') },
              { label: 'Estado', render: p => esc(p.estado || '') },
              { label: 'Inicio', render: p => (p.fecha_inicio ? fmtDate(p.fecha_inicio) : '-') },
              { label: 'Fin estimado', render: p => (p.fecha_fin_estimada ? fmtDate(p.fecha_fin_estimada) : '-') },
            ],
          });
        },
      },
      ...(resumen.es_empleado ? [{
        id: 'legajo',
        label: 'Mi legajo',
        html: '<div class="card"><div class="card-body" id="miportal-legajo-body"><p class="muted">Cargando tu legajo…</p></div></div>',
        onMount: async (panel) => {
          const host = panel.querySelector('#miportal-legajo-body');
          const leg = await api('/api/portal-auth/mi-legajo').catch(() => null);
          if (!leg?.empleado) { host.innerHTML = '<p class="muted">No pudimos cargar tu legajo.</p>'; return; }
          const e = leg.empleado;
          const nombreCompleto = `${e.apellido || ''} ${e.nombre || ''}`.trim();
          host.innerHTML = `
            <div class="kv-grid mb-md">
              <div><span class="muted">Empleado</span><strong>${esc(nombreCompleto)}</strong></div>
              <div><span class="muted">Legajo</span><strong>${esc(e.legajo || `#${e.id}`)}</strong></div>
              <div><span class="muted">CUIL</span><strong>${esc(e.cuil || '-')}</strong></div>
              <div><span class="muted">Puesto</span><strong>${esc(e.puesto || '-')}</strong></div>
              <div><span class="muted">Sector</span><strong>${esc(e.sector || '-')}</strong></div>
              <div><span class="muted">Ingreso</span><strong>${e.fecha_ingreso ? fmtDate(e.fecha_ingreso) : '-'}</strong></div>
              <div><span class="muted">Convenio CCT</span><strong>${esc(leg.cct?.convenio || '-')}</strong></div>
              <div><span class="muted">Categoría CCT</span><strong>${esc(leg.cct?.categoria || '-')}</strong></div>
              <div><span class="muted">Sueldo básico</span><strong>${fmtMoney(e.sueldo_basico || 0)}</strong></div>
              <div><span class="muted">CBU</span><strong>${esc(e.cbu || '-')}</strong></div>
            </div>
            <h2 class="mb-sm">Contratos</h2>
            <div id="miportal-contratos-table"></div>
            <h2 class="mb-sm mt-md">Saldo de licencias</h2>
            <div id="miportal-asignaciones-table"></div>
          `;
          renderDataTable(host.querySelector('#miportal-contratos-table'), {
            rows: leg.contratos || [],
            selectable: false,
            paginate: false,
            emptyText: 'Sin contratos registrados.',
            columns: [
              { label: 'Tipo', render: c => esc(c.tipo_contrato || '') },
              { label: 'Inicio', render: c => (c.fecha_inicio ? fmtDate(c.fecha_inicio) : '-') },
              { label: 'Fin', render: c => (c.fecha_fin ? fmtDate(c.fecha_fin) : '-') },
              { label: 'Estado', render: c => esc(c.estado || '') },
              { label: 'Puesto', render: c => esc(c.puesto || '—') },
            ],
          });
          renderDataTable(host.querySelector('#miportal-asignaciones-table'), {
            rows: leg.asignaciones_licencia || [],
            selectable: false,
            paginate: false,
            emptyText: 'Sin asignaciones de licencia para este año.',
            columns: [
              { label: 'Año', render: a => esc(a.anio || '') },
              { label: 'Tipo', render: a => esc(a.tipo || '') },
              { label: 'Asignados', align: 'right', render: a => fmtNum(a.dias_asignados || 0) },
              { label: 'Disponibles', align: 'right', render: a => fmtNum(a.saldo_disponible || 0) },
            ],
          });
        },
      },
      {
        id: 'liquidaciones',
        label: 'Liquidaciones',
        html: '<div class="card mb-md"><div id="miportal-liquidaciones-table"></div></div><div class="card"><div class="card-header"><h2>Mis anticipos</h2></div><div id="miportal-anticipos-table"></div></div>',
        onMount: async (panel) => {
          const { valores: [rows, anticipos], fallos } = await cargarConFallback([
            () => api('/api/portal-auth/mis-liquidaciones'),
            () => api('/api/portal-auth/mis-anticipos'),
          ], [[], []]);
          if (fallos > 0) toast('No se pudo cargar toda tu información de liquidaciones.', true);
          renderDataTable(panel.querySelector('#miportal-anticipos-table'), {
            rows: anticipos || [],
            selectable: false,
            paginate: false,
            emptyText: 'No tenés anticipos registrados.',
            columns: [
              { label: 'Fecha', render: r => (r.fecha ? fmtDate(r.fecha) : '-') },
              { label: 'Monto', align: 'right', render: r => fmtMoney(r.monto) },
              { label: 'Estado', render: r => estadoBadge(r.estado) },
              { label: 'Observaciones', render: r => esc(r.observaciones || '—') },
            ],
          });
          renderDataTable(panel.querySelector('#miportal-liquidaciones-table'), {
            rows: rows || [],
            selectable: false,
            paginate: false,
            emptyText: 'Todavía no tenés liquidaciones.',
            columns: [
              { label: 'Período', render: r => esc(r.periodo || '') },
              { label: 'Tipo', render: r => esc(r.tipo_liquidacion || '') },
              { label: 'Fecha de pago', render: r => (r.fecha_pago ? fmtDate(r.fecha_pago) : '-') },
              { label: 'Forma de pago', render: r => esc(r.forma_pago || '') },
              { label: 'Firma', render: r => estadoBadge(r.firma_estado || 'Pendiente', 'firma_recibo') },
              { label: 'Neto a cobrar', align: 'right', render: r => fmtMoney(r.neto_a_pagar || 0) },
              {
                label: 'Recibo', align: 'right',
                render: r => `<div class="actions">${renderActionBtn({ icon: 'pdf', title: 'Descargar recibo', href: `/api/portal-auth/pdf/recibo/${r.id}` })}</div>`,
              },
            ],
          });
        },
      },
      {
        id: 'licencias',
        label: 'Licencias',
        html: `
          <div class="card mb-md">
            <div class="card-header"><h2>Solicitar vacaciones, licencia o justificar una ausencia</h2></div>
            <div class="card-body">
              <form id="miportal-licencia-form" class="form-grid">
                <label><span>Tipo de solicitud *</span>
                  <select name="tipo" required>
                    ${Object.values(TIPOS_AUSENCIA)
                      .filter(t => ![TIPOS_AUSENCIA.AUSENCIA_INJUSTIFICADA, TIPOS_AUSENCIA.ACCIDENTE_TRABAJO, TIPOS_AUSENCIA.ENFERMEDAD_PROFESIONAL].includes(t))
                      .map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}
                  </select>
                </label>
                <label><span>Desde *</span><input type="date" name="fecha_desde" required /></label>
                <label><span>Hasta *</span><input type="date" name="fecha_hasta" required /></label>
                <p class="muted text-sm full" id="miportal-lic-dias-estimados">Días estimados: —</p>
                <label class="full"><span>Motivo</span><textarea name="motivo" rows="2" placeholder="Contanos el motivo de la solicitud"></textarea></label>
                <p class="muted text-sm full">Tu solicitud queda pendiente de aprobación. El responsable la aprueba o rechaza desde Nómina.</p>
                <div class="actions full"><button type="submit" class="btn btn-primary">Enviar solicitud</button></div>
              </form>
            </div>
          </div>
          <div class="card"><div id="miportal-licencias-table"></div></div>
        `,
        onMount: async (panel) => {
          const dibujarLicencias = async () => {
            const rows = await api('/api/portal-auth/mis-licencias').catch(() => []);
            renderDataTable(panel.querySelector('#miportal-licencias-table'), {
              rows: rows || [],
              selectable: false,
              paginate: false,
              emptyText: 'No tenés solicitudes registradas.',
              columns: [
                { label: 'Tipo', render: l => esc(l.tipo || '') },
                { label: 'Desde', render: l => (l.fecha_desde ? fmtDate(l.fecha_desde) : '-') },
                { label: 'Hasta', render: l => (l.fecha_hasta ? fmtDate(l.fecha_hasta) : '-') },
                { label: 'Días', align: 'right', render: l => fmtNum(l.dias || 0) },
                { label: 'Estado', render: l => estadoBadge(l.estado) },
                { label: 'Motivo', render: l => esc(l.observaciones || '—') },
              ],
            });
          };
          await dibujarLicencias();
          const actualizarDiasEstimados = () => {
            const form = panel.querySelector('#miportal-licencia-form');
            const out = panel.querySelector('#miportal-lic-dias-estimados');
            if (!form || !out) return;
            const desde = String(form.querySelector('[name="fecha_desde"]')?.value || '');
            const hasta = String(form.querySelector('[name="fecha_hasta"]')?.value || '');
            if (!desde || !hasta) { out.textContent = 'Días estimados: —'; return; }
            const calc = sincronizarFechasLicencia({ tipo: String(form.querySelector('[name="tipo"]')?.value || 'Vacaciones'), fecha_desde: desde, fecha_hasta: hasta }, 'fecha_hasta');
            out.textContent = `Días estimados: ${calc.dias}`;
          };
          panel.querySelector('#miportal-licencia-form')?.addEventListener('change', actualizarDiasEstimados);
          panel.querySelector('#miportal-licencia-form')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const fd = new FormData(ev.target);
            try {
              await api('/api/portal-auth/solicitar-licencia', {
                method: 'POST',
                body: JSON.stringify({
                  tipo: String(fd.get('tipo') || 'Vacaciones'),
                  fecha_desde: String(fd.get('fecha_desde') || ''),
                  fecha_hasta: String(fd.get('fecha_hasta') || ''),
                  motivo: String(fd.get('motivo') || '').trim(),
                }),
              });
              toast('Solicitud enviada. Queda pendiente de aprobación.');
              ev.target.reset();
              await dibujarLicencias();
            } catch (err) { toast(err.message, true); }
          });
        },
      }] : []),
      {
        id: 'presupuestos',
        label: 'Presupuestos pedidos',
        html: `
          <div class="card mb-md">
            <div class="card-header"><h2>Pedir presupuesto</h2></div>
            <form id="miportal-presupuesto-form" class="form-grid">
              <label><span>Descripción de lo que necesitás</span><textarea name="notas" rows="2" placeholder="Contanos modelo, cantidades y plazos estimados"></textarea></label>
              <p class="muted text-sm full">Tu solicitud queda como presupuesto en borrador a tu nombre; el equipo lo completa con precios de tu lista y te lo envía para aprobar.</p>
              <div class="full actions"><button type="submit" class="btn btn-primary">Enviar solicitud</button></div>
            </form>
          </div>
          <div class="card"><div id="miportal-presupuestos-table"></div></div>
        `,
        onMount: async (panel) => {
          const dibujarPresupuestos = async () => {
            const rows = await api('/api/portal-auth/mis-presupuestos').catch(() => []);
            renderDataTable(panel.querySelector('#miportal-presupuestos-table'), {
              rows: rows || [],
              selectable: false,
              paginate: false,
              emptyText: 'Todavía no pediste presupuestos.',
              columns: [
                { label: 'Número', render: (r) => esc(r.numero || `#${r.id}`) },
                { label: 'Fecha', render: (r) => (r.fecha ? fmtDate(r.fecha) : '-') },
                { label: 'Estado', render: (r) => estadoBadge(r.estado) },
                { label: 'Total', align: 'right', render: (r) => fmtMoney(r.total) },
                { label: 'Observaciones', render: (r) => esc(r.observaciones || '—') },
              ],
            });
          };
          panel.querySelector('#miportal-presupuesto-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const notas = String(fd.get('notas') || '').trim();
            if (!notas) { toast('Describí lo que necesitás cotizar.', true); return; }
            try {
              await api('/api/portal-auth/mis-presupuestos', { method: 'POST', body: { notas, items: [] } });
              toast('Solicitud enviada');
              e.currentTarget.reset();
              await dibujarPresupuestos();
            } catch (err) { toast(err.message, true); }
          });
          await dibujarPresupuestos();
        },
      },
      ...(contacto.es_taller ? [{
        id: 'taller',
        label: 'Mi taller',
        html: `
          <div class="card mb-md">
            <div class="card-header">
              <div><h2>Mis comunicaciones oficiales</h2><span class="muted text-sm">Notas selladas de la empresa: al acusar recibo queda registrado quién y cuándo.</span></div>
            </div>
            <div id="miportal-com-table"></div>
          </div>
          <div class="card">
            <div class="card-header">
              <div><h2>Mi diligencia</h2><span class="muted text-sm">Documentación que la empresa espera de tu taller, con sus vencimientos.</span></div>
            </div>
            <div id="miportal-dil-table"></div>
          </div>
        `,
        onMount: async (panel) => {
          const dibujarTaller = async () => {
            const [comunicaciones, diligencia] = await Promise.all([
              api('/api/portal-auth/mis-comunicaciones').catch(() => []),
              api('/api/portal-auth/mi-diligencia').catch(() => null),
            ]);
            renderDataTable(panel.querySelector('#miportal-com-table'), {
              rows: Array.isArray(comunicaciones) ? comunicaciones : [],
              selectable: false,
              paginate: false,
              emptyText: 'No tenés comunicaciones oficiales pendientes.',
              columns: [
                { label: 'Asunto', render: (c) => esc(c.asunto) },
                { label: 'Enviada', render: (c) => (c.enviada_en ? fmtDateTimeAr(c.enviada_en) : '-') },
                { label: 'Estado', render: (c) => estadoBadge(c.estado) },
                { label: '', render: (c) => c.estado === ESTADOS_COMUNICACION_OFICIAL.ENVIADA ? `<div class="actions">${renderActionBtn({ icon: 'confirm', title: 'Acusar recibo', attrs: { 'data-miportal-acusar': c.id } })}</div>` : '' },
              ],
            });
            panel.querySelectorAll('[data-miportal-acusar]').forEach((btn) => {
              btn.addEventListener('click', async () => {
                try {
                  await api(`/api/portal-auth/comunicaciones/${btn.dataset.miportalAcusar}/acusar`, { method: 'POST', body: {} });
                  toast('Acuse registrado');
                  await dibujarTaller();
                } catch (err) { toast(err.message, true); }
              });
            });
            renderDataTable(panel.querySelector('#miportal-dil-table'), {
              rows: diligencia?.items || [],
              selectable: false,
              paginate: false,
              emptyText: 'Todavía no hay una verificación de diligencia para tu taller.',
              columns: [
                { label: 'Ítem', render: (it) => esc(it.descripcion || it.tipo) },
                { label: 'Vencimiento', render: (it) => (it.vencimiento ? fmtDate(it.vencimiento) : '-') },
                { label: 'Documento', render: (it) => esc(it.legal_documento_titulo || it.documento_ref || '-') },
                { label: 'Estado', render: (it) => estadoBadge(it.estado) },
              ],
            });
          };
          await dibujarTaller();
        },
      }] : []),
      {
        id: 'fichajes',
        label: 'Mis fichajes',
        html: `
          <div class="card mb-md">
            <div class="card-header"><h2>Fichar entrada / salida</h2></div>
            <div class="card-body">
              <div class="actions">
                ${renderActionBtn({ icon: 'receive', title: 'Fichar entrada', className: 'btn-sm btn-primary', attrs: { 'data-fichar': 'entrada' } })}
                ${renderActionBtn({ icon: 'send', title: 'Fichar salida', className: 'btn-sm', attrs: { 'data-fichar': 'salida' } })}
                ${renderActionBtn({ icon: 'play', title: 'Iniciar pausa', className: 'btn-sm', attrs: { 'data-fichar': 'pausa_inicio' } })}
                ${renderActionBtn({ icon: 'check', title: 'Fin de pausa', className: 'btn-sm', attrs: { 'data-fichar': 'pausa_fin' } })}
              </div>
              <p class="muted text-sm mt-md" id="miportal-fichajes-resumen"></p>
            </div>
          </div>
          <div class="card"><div id="miportal-fichajes-table"></div></div>
        `,
        onMount: async (panel) => {
          if (resumen.fichajes_habilitados === false) {
            panel.innerHTML = `<div class="card"><div class="card-body"><p class="muted">El registro de fichajes está desactivado en la configuración de la empresa.</p></div></div>`;
            return;
          }
          const dibujarFichajes = async () => {
            const data = await api('/api/portal-auth/fichajes').catch(() => null);
            const resumen = panel.querySelector('#miportal-fichajes-resumen');
            if (resumen && data?.resumen?.length) {
              resumen.textContent = 'Horas por día: ' + data.resumen.map((r) => `${r.fecha}: ${r.horas_trabajadas} h`).join(' · ');
            }
            renderDataTable(panel.querySelector('#miportal-fichajes-table'), {
              rows: data?.fichajes || [],
              selectable: false,
              paginate: false,
              emptyText: 'Todavía no fichaste.',
              columns: [
                { label: 'Fecha y hora', render: (r) => (r.fecha_hora ? fmtDateTimeAr(r.fecha_hora) : '-') },
                { label: 'Tipo', render: (r) => estadoBadge(r.tipo) },
                { label: 'Origen', render: (r) => esc(r.origen || '—') },
              ],
            });
          };
          panel.querySelectorAll('[data-fichar]').forEach((btn) => btn.addEventListener('click', async () => {
            try {
              await api('/api/portal-auth/fichajes', { method: 'POST', body: { tipo: btn.dataset.fichar } });
              toast('Fichaje registrado');
              await dibujarFichajes();
            } catch (err) { toast(err.message, true); }
          }));
          await dibujarFichajes();
        },
      },
      {
        id: 'expedientes',
        label: 'Expedientes',
        html: '<div class="card"><div id="miportal-expedientes-table"></div><div id="miportal-contratos-vinc-table"></div></div>',
        onMount: async (panel) => {
          const data = await api('/api/portal-auth/mis-expedientes').catch(() => ({ carpetas: [] }));
          renderDataTable(panel.querySelector('#miportal-expedientes-table'), {
            rows: data?.carpetas || [],
            selectable: false,
            paginate: false,
            emptyText: 'No tenés expedientes ni carpetas asignados.',
            columns: [
              { label: 'Tipo', render: c => esc(c.tipo === 'expediente' ? 'Expediente' : 'Carpeta') },
              { label: 'Código', render: c => esc(c.codigo || '—') },
              { label: 'Nombre', render: c => esc(c.nombre || '') },
              { label: 'Estado', render: c => esc(c.estado || '') },
            ],
          });
        },
      },
      {
        id: 'tareas',
        label: 'Mis tareas',
        html: `
          <div class="card">
            <div class="card-header">
              <h2>Mis tareas</h2>
              <a href="/mi-portal/tareas/nueva" data-link class="btn btn-sm btn-primary">+ Nueva tarea</a>
            </div>
            <div id="miportal-tareas-table"></div>
          </div>
        `,
        onMount: async (panel) => {
          const rows = await api('/api/portal-auth/mis-tareas').catch(() => []);
          renderDataTable(panel.querySelector('#miportal-tareas-table'), {
            rows: rows || [],
            selectable: false,
            paginate: false,
            emptyText: 'No tenés tareas asignadas.',
            columns: [
              { label: 'Tarea', render: t => `<a href="/mi-portal/tareas/${t.id}" data-link class="link-primary"><strong>${esc(t.titulo || '')}</strong></a>` },
              { label: 'Proyecto', render: t => esc(t.proyecto_nombre || '—') },
              { label: 'Estado', render: t => esc(t.estado || '') },
              { label: 'Prioridad', render: t => esc(t.prioridad || '') },
              { label: 'Vencimiento', render: t => (t.fecha_vencimiento ? fmtDate(t.fecha_vencimiento) : '-') },
            ],
          });
        },
      },
    ],
  });
}

/**
 * Mis datos como pantalla propia, construida con las mismas definiciones de
 * campos que la ficha de edición de contactos: mismo motor, mismos
 * selectores y mismo orden en dos columnas. Lo fiscal (documento y condición
 * IVA) se muestra en solo lectura y el servidor además lo bloquea.
 */
export async function renderMiDatosView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const c = await api('/api/portal-auth/mi-contacto').catch(() => null);
  if (!c?.id) {
    mountPageView(root, {
      title: 'Mis datos',
      bodyHtml: '<div class="card"><div class="card-body text-center"><p class="muted">No pudimos cargar tus datos. Si sos empleado, verificá con RRHH que tu legajo tenga tu contacto cargado.</p><a href="/mi-portal" data-link class="btn btn-primary">Volver a Mi portal</a></div></div>',
    });
    return;
  }

  const { initialState: state, fields } = buildContactoFormConfig({ contacto: c });
  state.titular_cuenta = c.titular_cuenta || '';

  const sheetFields = fields
    .filter(f => f.formGroup === 'principal')
    .map(f => (f.name === '_roles'
      ? {
          ...f,
          render: (host, st) => {
            host.innerHTML = `
              <div class="actions">
                ${st.es_cliente ? '<span class="badge badge-ok">Cliente</span>' : ''}
                ${st.es_proveedor ? '<span class="badge badge-confirmado">Proveedor</span>' : ''}
                ${st.es_taller ? '<span class="badge badge-parcial">Taller</span>' : ''}
                ${st.es_empleado ? '<span class="badge badge-info">Empleado</span>' : ''}
                ${!st.es_cliente && !st.es_proveedor && !st.es_taller && !st.es_empleado ? '<span class="muted">Sin roles comerciales</span>' : ''}
              </div>`;
          },
        }
      : f));

  const CAMPOS_FACT_PORTAL = new Set(['banco', 'cbu_cvu', 'alias', 'contacto_nombre', 'observaciones']);
  const factFields = fields.filter(f => f.formGroup === 'facturacion' && CAMPOS_FACT_PORTAL.has(f.name));
  factFields.push({ name: 'titular_cuenta', label: 'Titular de la cuenta', type: 'text', formGroup: 'facturacion', list: false });

  const guardar = async () => {
    try {
      await api('/api/portal-auth/mi-contacto', {
        method: 'PUT',
        body: JSON.stringify({
          nombre: String(state.nombre || '').trim(),
          razon_social: String(state.razon_social || '').trim(),
          telefono: String(state.telefono || '').trim(),
          email: String(state.email || '').trim(),
          categoria: String(state.categoria || '').trim(),
          direccion: String(state.direccion || '').trim(),
          localidad: String(state.localidad || '').trim(),
          provincia: String(state.provincia || '').trim(),
          codigo_postal: String(state.codigo_postal || '').trim(),
          banco: String(state.banco || '').trim(),
          cbu_cvu: String(state.cbu_cvu || '').trim(),
          alias: String(state.alias || '').trim(),
          titular_cuenta: String(state.titular_cuenta || '').trim(),
          contacto_nombre: String(state.contacto_nombre || '').trim(),
          observaciones: String(state.observaciones || '').trim(),
          imagen_url: String(state.imagen_url || '').trim(),
        }),
      });
      toast('Tus datos quedaron guardados');
    } catch (err) { toast(err.message, true); }
  };

  mountViewSchema(root, {
    entity: 'contactos',
    breadcrumb: { label: 'Mi portal', href: '/mi-portal' },
    title: c.nombre || 'Mis datos',
    subtitle: 'Tus datos de contacto y bancarios.',
    avatarField: 'imagen_url',
    avatarFallback: (st) => st.nombre || 'Contacto',
    hero: {
      render: (host, st, { avatarCtrl }) => {
        host.innerHTML = `
          <input type="text" id="con-hero-nombre" class="ve-hero-title-input" value="${esc(st.nombre)}" placeholder="Nombre o Razón Comercial *" required />
        `;
        const nombreInput = host.querySelector('#con-hero-nombre');
        nombreInput?.addEventListener('input', () => {
          st.nombre = nombreInput.value;
          avatarCtrl?.setFallbackText(st.nombre || 'Contacto');
        });
      },
    },
    statusbar: {
      actions: [
        { label: 'Guardar mis datos', primary: true, onClick: guardar },
      ],
    },
    state,
    sheet: {
      groups: [{ fields: sheetFields }],
      tabs: [
        {
          id: 'facturacion',
          label: 'Facturación y Bancos',
          html: `
            <div class="card">
              <div class="card-body">
                <div id="miportal-fact-fields" class="form-grid"></div>
                <p class="muted text-sm mt-md">Los datos fiscales como CUIT y condición IVA se cambian desde la administración de la empresa.</p>
              </div>
            </div>
          `,
        },
      ],
    },
    onAfterMount: (container) => {
      mountFormFields(container.querySelector('#miportal-fact-fields'), factFields, state);
      container.querySelector('#con-doc-tipo')?.setAttribute('disabled', '');
      container.querySelector('#con-doc-nro')?.setAttribute('disabled', '');
      container.querySelector('select[name="condicion_iva"]')?.setAttribute('disabled', '');
    },
  });
}

/**
 * Pantalla propia de una tarea del portal: verla y gestionarla completa
 * (título, descripción, estado, prioridad, fechas y proyecto), sin modal.
 * Sin id crea una tarea nueva asignada al contacto de la sesión.
 */
export async function renderMiTareaView({ tareaId = null } = {}) {
  const root = document.getElementById('app-view');
  if (!root) return;

  const [tarea, proyectos] = await Promise.all([
    tareaId ? api(`/api/portal-auth/mis-tareas/${tareaId}`).catch(() => null) : Promise.resolve(null),
    api('/api/portal-auth/mis-proyectos').catch(() => []),
  ]);

  if (tareaId && !tarea) {
    mountPageView(root, {
      title: 'Tarea no disponible',
      bodyHtml: '<div class="card"><div class="card-body text-center"><p class="muted">Esta tarea no existe o no pertenece a tu contacto.</p><a href="/mi-portal?tab=tareas" data-link class="btn btn-primary">Volver a Mis tareas</a></div></div>',
    });
    return;
  }

  const prioridades = ['Baja', 'Media', 'Alta', 'Urgente'];
  mountPageView(root, {
    title: tarea ? 'Tarea' : 'Nueva tarea',
    subtitle: tarea ? `${esc(tarea.proyecto_nombre || 'Sin proyecto')} · ${esc(tarea.estado || '')}` : 'Cargá una tarea para tu contacto.',
    actions: [
      { label: 'Volver a Mis tareas', href: '/mi-portal?tab=tareas' },
    ],
    bodyHtml: `
      <div class="card">
        <div class="card-body">
          <form id="miportal-tarea-form" class="form-grid">
            <label class="full"><span>Título *</span><input type="text" name="titulo" required value="${esc(tarea?.titulo || '')}" placeholder="Ej: Revisar documentación del pedido" /></label>
            <label><span>Proyecto</span>
              <select name="proyecto_id">
                <option value="">Sin proyecto</option>
                ${(proyectos || []).map(pr => `<option value="${pr.id}" ${String(tarea?.proyecto_id || '') === String(pr.id) ? 'selected' : ''}>${esc(pr.codigo || '')} ${esc(pr.nombre || '')}</option>`).join('')}
              </select>
            </label>
            <label><span>Estado</span>
              <select name="estado">
                ${Object.values(ESTADOS_TAREA).map(e => `<option value="${esc(e)}" ${e === (tarea?.estado || ESTADOS_TAREA.PENDIENTE) ? 'selected' : ''}>${esc(e)}</option>`).join('')}
              </select>
            </label>
            <label><span>Prioridad</span>
              <select name="prioridad">
                ${prioridades.map(pr => `<option value="${esc(pr)}" ${pr === (tarea?.prioridad || 'Media') ? 'selected' : ''}>${esc(pr)}</option>`).join('')}
              </select>
            </label>
            <label><span>Fecha de inicio</span><input type="date" name="fecha_inicio" value="${esc(tarea?.fecha_inicio || '')}" /></label>
            <label><span>Vencimiento</span><input type="date" name="fecha_vencimiento" value="${esc(tarea?.fecha_vencimiento || '')}" /></label>
            <div class="full">
              <span class="muted text-sm">Descripción</span>
              <div id="miportal-tarea-editor" class="mt-sm"></div>
            </div>
            <div class="actions full">
              <a href="/mi-portal?tab=tareas" data-link class="btn">Volver</a>
              <button type="submit" class="btn btn-primary">${tarea ? 'Guardar tarea' : 'Crear tarea'}</button>
            </div>
          </form>
        </div>
      </div>
    `,
    onAfterMount: (container) => {
      const editor = mountRichEditor(container.querySelector('#miportal-tarea-editor'), { placeholder: 'Detalle de la tarea...' });
      if (tarea?.descripcion) editor?.setHtml(tarea.descripcion);
      container.querySelector('#miportal-tarea-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        const payload = {
          titulo: String(fd.get('titulo') || '').trim(),
          proyecto_id: fd.get('proyecto_id') ? Number(fd.get('proyecto_id')) : null,
          estado: String(fd.get('estado') || ESTADOS_TAREA.PENDIENTE),
          prioridad: String(fd.get('prioridad') || 'Media'),
          fecha_inicio: String(fd.get('fecha_inicio') || '').trim(),
          fecha_vencimiento: String(fd.get('fecha_vencimiento') || '').trim(),
          descripcion: editor?.getHtml() || '',
        };
        try {
          if (tarea) {
            await api(`/api/portal-auth/mis-tareas/${tarea.id}`, { method: 'PUT', body: JSON.stringify(payload) });
            toast('Tarea guardada');
          } else {
            await api('/api/portal-auth/mis-tareas', { method: 'POST', body: JSON.stringify(payload) });
            toast('Tarea creada');
          }
          navigate('/mi-portal?tab=tareas');
        } catch (err) { toast(err.message, true); }
      });
    },
  });
}
