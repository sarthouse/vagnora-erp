import { api, toast } from '../../../lib/api.js';
import { esc, fmtDate, fmtMoney, fmtNum, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderDataTable } from '../../../lib/engine/index.js';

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
            <p class="muted">Pedile al administrador de tu empresa que vincule tu usuario con tu ficha de contacto. Una vez vinculado, acá ves tus comprobantes, tus datos, tus proyectos y tus tareas.</p>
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

  const datosHtml = `
    <div class="card">
      <div class="card-body">
        <form id="miportal-datos-form" class="form-grid">
          <label><span>Nombre / Razón social</span><input type="text" value="${esc(contacto.nombre || contacto.razon_social || '')}" readonly /></label>
          <label><span>CUIT</span><input type="text" value="${esc(contacto.cuit || '')}" readonly /></label>
          <label><span>Persona de contacto</span><input type="text" name="contacto_nombre" value="${esc(contacto.contacto_nombre || '')}" /></label>
          <label><span>Email</span><input type="email" name="email" value="${esc(contacto.email || '')}" /></label>
          <label><span>Teléfono</span><input type="text" name="telefono" value="${esc(contacto.telefono || '')}" /></label>
          <label><span>Sitio web</span><input type="text" name="web" value="${esc(contacto.web || '')}" /></label>
          <label class="full"><span>Dirección</span><input type="text" name="direccion" value="${esc(contacto.direccion || '')}" /></label>
          <label><span>Localidad</span><input type="text" name="localidad" value="${esc(contacto.localidad || '')}" /></label>
          <label><span>Provincia</span><input type="text" name="provincia" value="${esc(contacto.provincia || '')}" /></label>
          <label><span>Código postal</span><input type="text" name="codigo_postal" value="${esc(contacto.codigo_postal || '')}" /></label>
          <label class="full"><span>Observaciones</span><textarea name="observaciones" rows="2">${esc(contacto.observaciones || '')}</textarea></label>
          <p class="muted text-sm full">Los datos fiscales se cambian desde la administración de la empresa. Acá solo se editan tus datos de contacto.</p>
          <div class="actions full"><button type="submit" class="btn btn-primary">Guardar mis datos</button></div>
        </form>
      </div>
    </div>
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
        id: 'datos',
        label: 'Mis datos',
        html: datosHtml,
        onMount: (panel) => {
          panel.querySelector('#miportal-datos-form')?.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const fd = new FormData(ev.target);
            try {
              await api('/api/portal-auth/mi-contacto', {
                method: 'PUT',
                body: JSON.stringify({
                  contacto_nombre: String(fd.get('contacto_nombre') || '').trim(),
                  email: String(fd.get('email') || '').trim(),
                  telefono: String(fd.get('telefono') || '').trim(),
                  web: String(fd.get('web') || '').trim(),
                  direccion: String(fd.get('direccion') || '').trim(),
                  localidad: String(fd.get('localidad') || '').trim(),
                  provincia: String(fd.get('provincia') || '').trim(),
                  codigo_postal: String(fd.get('codigo_postal') || '').trim(),
                  observaciones: String(fd.get('observaciones') || '').trim(),
                }),
              });
              toast('Tus datos quedaron guardados');
            } catch (err) { toast(err.message, true); }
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
        html: '<div class="card"><div id="miportal-liquidaciones-table"></div></div>',
        onMount: async (panel) => {
          const rows = await api('/api/portal-auth/mis-liquidaciones').catch(() => []);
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
                    <option value="Vacaciones">Vacaciones</option>
                    <option value="Ausencia Justificada">Ausencia justificada</option>
                    <option value="Licencia Médica">Licencia médica</option>
                    <option value="Permiso Especial">Permiso especial</option>
                    <option value="Otro">Otro</option>
                  </select>
                </label>
                <label><span>Desde *</span><input type="date" name="fecha_desde" required /></label>
                <label><span>Hasta *</span><input type="date" name="fecha_hasta" required /></label>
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
                { label: 'Estado', render: l => esc(l.estado || '') },
                { label: 'Motivo', render: l => esc(l.observaciones || '—') },
              ],
            });
          };
          await dibujarLicencias();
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
        html: '<div class="card"><div id="miportal-tareas-table"></div></div>',
        onMount: async (panel) => {
          const rows = await api('/api/portal-auth/mis-tareas').catch(() => []);
          renderDataTable(panel.querySelector('#miportal-tareas-table'), {
            rows: rows || [],
            selectable: false,
            paginate: false,
            emptyText: 'No tenés tareas asignadas.',
            columns: [
              { label: 'Tarea', render: t => esc(t.titulo || '') },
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
