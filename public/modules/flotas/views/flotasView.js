import { ESTADOS_HOJA_RUTA } from '../../../lib/ssotConstants.js';
import { api, toast } from '../../../lib/api.js';
import { esc, estadoBadge, fmtDate, linkMapa, linkSeguimientoEnvio } from '../../../lib/format.js';
import { navigate } from '../../../router.js';
import { mountPageView, renderDataTable, showFormModal, showConfirmModal } from '../../../lib/engine/index.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { montarMapaEmbebido } from '../../../lib/mapaEmbebido.js';

const estadoHojaBadge = (estado) => estadoBadge(estado);
const estadoParadaBadge = (estado) => {
  const mapa = { Pendiente: 'badge-warn', Entregada: 'badge-ok', Omitida: 'badge-muted' };
  return `<span class="badge ${mapa[estado] || 'badge-muted'}">${esc(estado || '—')}</span>`;
};

export async function renderFlotasView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  const contactos = await api('/api/contactos?limit=500').catch(() => []);
  const opcionesContacto = (contactos || []).map((c) => ({ value: String(c.id), label: c.nombre || `Contacto #${c.id}` }));

  const abrirVehiculo = async (existente = null) => {
    const vals = await showFormModal({
      title: existente ? 'Editar vehículo' : 'Nuevo vehículo',
      submitLabel: 'Guardar',
      fields: [
        { name: 'patente', label: 'Patente *', required: true, value: existente?.patente || '', placeholder: 'AA 123 BB' },
        { name: 'descripcion', label: 'Descripción', type: 'text', value: existente?.descripcion || '' },
        { name: 'transportista_contacto_id', label: 'Transportista', type: 'select', value: existente?.transportista_contacto_id ? String(existente.transportista_contacto_id) : '', options: [{ value: '', label: 'Sin transportista' }, ...opcionesContacto] },
        { name: 'vencimiento_vtv', label: 'Vencimiento VTV', type: 'date', value: existente?.vencimiento_vtv || '' },
        { name: 'vencimiento_seguro', label: 'Vencimiento seguro', type: 'date', value: existente?.vencimiento_seguro || '' },
        { name: 'vencimiento_ruta', label: 'Vencimiento ruta', type: 'date', value: existente?.vencimiento_ruta || '' },
        { name: 'activo', label: 'Activo', type: 'checkbox', value: existente ? Number(existente.activo) === 1 : true },
      ],
    });
    if (!vals) return;
    const payload = {
      patente: vals.patente, descripcion: vals.descripcion || '',
      transportista_contacto_id: vals.transportista_contacto_id ? Number(vals.transportista_contacto_id) : null,
      vencimiento_vtv: vals.vencimiento_vtv || '', vencimiento_seguro: vals.vencimiento_seguro || '', vencimiento_ruta: vals.vencimiento_ruta || '',
      activo: vals.activo ? 1 : 0,
    };
    try {
      if (existente) await api(`/api/flotas/vehiculos/${existente.id}`, { method: 'PUT', body: payload });
      else await api('/api/flotas/vehiculos', { method: 'POST', body: payload });
      toast('Vehículo guardado');
      await draw();
    } catch (err) { toast(err.message, true); }
  };

  const abrirHoja = async () => {
      const hoy = new Date().toISOString().slice(0, 10);
    const vals = await showFormModal({
      title: 'Nueva hoja de ruta',
      submitLabel: 'Crear hoja',
      fields: [
        { name: 'fecha', label: 'Fecha *', type: 'date', required: true, value: hoy },
        { name: 'vehiculo_id', label: 'Vehículo', type: 'select', value: '', options: [{ value: '', label: 'Sin vehículo' }, ...(vehiculos || []).map((v) => ({ value: String(v.id), label: `${v.patente} — ${v.descripcion || ''}`.trim() }))] },
        { name: 'chofer_contacto_id', label: 'Chofer', type: 'select', value: '', options: [{ value: '', label: 'Sin chofer' }, ...opcionesContacto] },
        { name: 'observaciones', label: 'Observaciones', type: 'textarea', full: true },
      ],
    });
    if (!vals) return;
    try {
      const creada = await api('/api/flotas/hojas-ruta', {
        method: 'POST',
        body: {
          fecha: vals.fecha,
          vehiculo_id: vals.vehiculo_id ? Number(vals.vehiculo_id) : null,
          chofer_contacto_id: vals.chofer_contacto_id ? Number(vals.chofer_contacto_id) : null,
          observaciones: vals.observaciones || '',
        },
      });
      toast('Hoja de ruta creada');
      if (creada?.id) navigate(`/flotas/hojas/${creada.id}`);
      else await draw();
    } catch (err) { toast(err.message, true); }
  };

  const draw = async () => {
    const [vehiculos, hojas] = await Promise.all([
      api('/api/flotas/vehiculos').catch(() => []),
      api('/api/flotas/hojas-ruta').catch(() => []),
    ]);
    mountPageView(root, {
      title: 'Flotas y hojas de ruta',
      subtitle: 'Vehículos con vencimientos y recorrido de entregas del día.',
      actions: [
        { label: '+ Nuevo vehículo', onClick: () => abrirVehiculo() },
        { label: '+ Nueva hoja de ruta', primary: true, onClick: abrirHoja },
      ],
      tabs: [
        {
          id: 'hojas',
          label: 'Hojas de ruta',
          badge: (hojas || []).length,
          html: '<div class="card"><div id="flotas-hojas-table"></div></div>',
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#flotas-hojas-table'), {
              rows: hojas || [],
              emptyText: 'Sin hojas de ruta cargadas.',
              columns: [
                { label: 'Número', render: (r) => `<a href="/flotas/hojas/${r.id}" data-link class="link-primary"><strong>${esc(r.numero || `#${r.id}`)}</strong></a>` },
                { label: 'Fecha', render: (r) => esc(fmtDate(r.fecha)) },
                { label: 'Vehículo', render: (r) => esc(r.vehiculo_patente || '—') },
                { label: 'Chofer', render: (r) => esc(r.chofer_nombre || '—') },
                { label: 'Estado', render: (r) => estadoHojaBadge(r.estado) },
              ],
            });
          },
        },
        {
          id: 'vehiculos',
          label: 'Vehículos',
          badge: (vehiculos || []).length,
          html: '<div class="card"><div id="flotas-vehiculos-table"></div></div>',
          onMount: (panel) => {
            renderDataTable(panel.querySelector('#flotas-vehiculos-table'), {
              rows: vehiculos || [],
              emptyText: 'Sin vehículos cargados.',
              columns: [
                { label: 'Patente', render: (r) => `<strong>${esc(r.patente || '—')}</strong>` },
                { label: 'Descripción', render: (r) => esc(r.descripcion || '—') },
                { label: 'Transportista', render: (r) => esc(r.transportista_nombre || '—') },
                { label: 'VTV', render: (r) => esc(fmtDate(r.vencimiento_vtv)) },
                { label: 'Seguro', render: (r) => esc(fmtDate(r.vencimiento_seguro)) },
                { label: 'Ruta', render: (r) => esc(fmtDate(r.vencimiento_ruta)) },
                { label: 'Estado', render: (r) => Number(r.activo) === 1 ? '<span class="badge badge-ok">Activo</span>' : '<span class="badge badge-muted">Inactivo</span>' },
                {
                  label: 'Acciones', align: 'right',
                  render: (r) => `<button type="button" class="btn btn-sm" data-veh-edit="${r.id}">Editar</button>`,
                },
              ],
            });
            panel.querySelectorAll('[data-veh-edit]').forEach((btn) => btn.addEventListener('click', () => {
              const v = (vehiculos || []).find((x) => String(x.id) === btn.dataset.vehEdit);
              if (v) abrirVehiculo(v);
            }));
          },
        },
      ],
    });
  };

  await draw();
}

export async function renderHojaRutaDetalleView({ id }) {
  const root = document.getElementById('app-view');
  const hoja = await api(`/api/flotas/hojas-ruta/${id}`).catch(() => null);
  if (!hoja) {
    root.innerHTML = '<div class="card"><h2>Hoja de ruta no encontrada</h2><a class="btn" href="/flotas" data-link>Volver a Flotas</a></div>';
    return;
  }
  const vehiculos = await api('/api/flotas/vehiculos?activos=1').catch(() => []);
  const remitosPendientes = await api('/api/operaciones-stock?estado=Borrador&pageSize=100').catch(() => []);
  const opcionesRemito = (Array.isArray(remitosPendientes) ? remitosPendientes : (remitosPendientes?.items || []))
    .map((o) => ({ value: String(o.id), label: `${o.numero || `Operación #${o.id}`} — ${o.contacto_nombre || ''}`.trim() }));

  const cambiarEstadoParada = async (paradaId, estadoParada) => {
    try {
      await api(`/api/flotas/paradas/${paradaId}/estado`, { method: 'POST', body: { estado_parada: estadoParada } });
      toast(`Parada ${estadoParada}`);
      await renderHojaRutaDetalleView({ id });
    } catch (err) { toast(err.message, true); }
  };

  mountPageView(root, {
    title: `Hoja de ruta ${hoja.numero || `#${hoja.id}`}`,
    subtitle: `${fmtDate(hoja.fecha)}${hoja.vehiculo_patente ? ` · ${hoja.vehiculo_patente}` : ''}${hoja.chofer_nombre ? ` · Chofer: ${hoja.chofer_nombre}` : ''}`,
    breadcrumb: { label: 'Volver a Flotas', href: '/flotas' },
    actions: [
      { label: 'Estado: ' + (hoja.estado || 'Borrador') },
      ...(hoja.estado === ESTADOS_HOJA_RUTA.BORRADOR ? [{ label: 'Confirmar hoja', primary: true, onClick: async () => { try { await api(`/api/flotas/hojas-ruta/${id}/estado`, { method: 'POST', body: { estado: ESTADOS_HOJA_RUTA.CONFIRMADA } }); toast('Hoja confirmada'); await renderHojaRutaDetalleView({ id }); } catch (err) { toast(err.message, true); } } }] : []),
      ...(hoja.estado === ESTADOS_HOJA_RUTA.CONFIRMADA ? [{ label: 'Completar hoja', onClick: async () => { try { await api(`/api/flotas/hojas-ruta/${id}/estado`, { method: 'POST', body: { estado: ESTADOS_HOJA_RUTA.COMPLETADA } }); toast('Hoja completada'); await renderHojaRutaDetalleView({ id }); } catch (err) { toast(err.message, true); } } }] : []),
    ],
    tabs: [{
      id: 'paradas',
      label: 'Paradas',
      badge: (hoja.paradas || []).length,
      html: `
        <div class="card mb-md">
          <div class="card-header"><div><h2>Agregar parada desde remito</h2></div></div>
          <div class="form-grid">
            <label>Remito (operación en borrador)
              <select id="hr-remito" class="input">
                <option value="">Seleccioná un remito…</option>
                ${opcionesRemito.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}
              </select>
            </label>
            <button type="button" class="btn btn-primary btn-sm" id="hr-agregar-parada">Agregar parada</button>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><div><h2>Paradas del recorrido</h2></div></div>
          <div id="hr-mapa" class="card-body"></div>
          <div id="hr-paradas-table"></div>
          <div class="card-body">
            <button type="button" class="btn btn-secondary" id="hr-imprimir">Imprimir hoja de ruta</button>
          </div>
        </div>
      `,
      onMount: (panel) => {
        panel.querySelector('#hr-imprimir')?.addEventListener('click', () => {
          openPdfFromGetEndpoint(`/api/print/hoja-ruta/${id}/pdf`);
        });
        panel.querySelector('#hr-agregar-parada')?.addEventListener('click', async () => {
          const operacionId = panel.querySelector('#hr-remito')?.value;
          if (!operacionId) { toast('Seleccioná un remito', true); return; }
          try {
            await api(`/api/flotas/hojas-ruta/${id}/paradas/remito`, { method: 'POST', body: { operacion_stock_id: Number(operacionId) } });
            toast('Parada agregada');
            await renderHojaRutaDetalleView({ id });
          } catch (err) { toast(err.message, true); }
        });
        const puntosMapa = [...(hoja.paradas || [])]
          .sort((a, b) => Number(a.orden || 0) - Number(b.orden || 0))
          .filter((p) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))
          .map((p) => ({ lat: p.lat, lng: p.lng, titulo: [p.contacto_nombre, p.direccion].filter(Boolean).join(' · ') }));
        montarMapaEmbebido(panel.querySelector('#hr-mapa'), puntosMapa).catch(() => null);
        renderDataTable(panel.querySelector('#hr-paradas-table'), {
          rows: hoja.paradas || [],
          emptyText: 'La hoja todavía no tiene paradas.',
          columns: [
            { label: '#', align: 'right', render: (r) => esc(r.orden) },
            { label: 'Remito', render: (r) => (r.operacion_stock_id ? `<a href="/operaciones-stock/${r.operacion_stock_id}" data-link class="link-primary">${esc(r.operacion_numero || `#${r.operacion_stock_id}`)}</a>` : '—') },
            { label: 'Cliente', render: (r) => esc(r.contacto_nombre || '—') },
            { label: 'Dirección', render: (r) => esc(r.direccion || '—') },
            {
              label: 'Navegar', align: 'center',
              render: (r) => {
                const links = linkMapa({ lat: r.lat, lng: r.lng, direccion: r.direccion });
                const partes = [];
                if (links.googleMapsUrl) partes.push(`<a class="btn btn-sm" href="${esc(links.googleMapsUrl)}" target="_blank" rel="noopener">Google Maps</a>`);
                if (links.wazeUrl) partes.push(`<a class="btn btn-sm" href="${esc(links.wazeUrl)}" target="_blank" rel="noopener">Waze</a>`);
                const seg = linkSeguimientoEnvio({ codigo_seguimiento: r.codigo_seguimiento, proveedor_envio: r.proveedor_envio });
                if (seg.url) partes.push(`<a class="btn btn-sm" href="${esc(seg.url)}" target="_blank" rel="noopener">Seguir envío</a>`);
                else if (seg.codigo) partes.push(`<button type="button" class="btn btn-sm" data-copy-seg="${esc(seg.codigo)}">Copiar código</button>`);
                return partes.join(' ') || '—';
              },
            },
            { label: 'Estado', render: (r) => estadoParadaBadge(r.estado_parada) },
            {
              label: 'Acciones', align: 'right',
              render: (r) => r.estado_parada === 'Pendiente' ? `
                <button type="button" class="btn btn-sm btn-primary" data-parada-entregada="${r.id}">Entregada</button>
                <button type="button" class="btn btn-sm" data-parada-omitida="${r.id}">Omitir</button>` : '—',
            },
          ],
        });
        panel.querySelectorAll('[data-copy-seg]').forEach((btn) => btn.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(btn.dataset.copySeg); toast('Código de seguimiento copiado'); }
          catch { toast(btn.dataset.copySeg); }
        }));
        panel.querySelectorAll('[data-parada-entregada]').forEach((btn) => btn.addEventListener('click', () => cambiarEstadoParada(Number(btn.dataset.paradaEntregada), 'Entregada')));
        panel.querySelectorAll('[data-parada-omitida]').forEach((btn) => btn.addEventListener('click', async () => {
          if (!(await showConfirmModal('¿Omitir esta parada del recorrido?'))) return;
          cambiarEstadoParada(Number(btn.dataset.paradaOmitida), 'Omitida');
        }));
      },
    }],
  });
}
