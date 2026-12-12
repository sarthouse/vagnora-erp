import { api, toast } from '../../../lib/api.js';
import { ESTADOS_ETAPA } from '../../../lib/ssotConstants.js';
import { esc, fmtNum, renderActionBtn } from '../../../lib/format.js';
import { mountPageView, renderDataTable, createModal } from '../../../lib/engine/index.js';

export async function renderTallerPortalView() {
  const root = document.getElementById('app-view');
  if (!root) return;
  let etapas = [];

  const draw = async () => {
    etapas = await api('/api/produccion/taller/etapas').catch(() => []);
    const activas = etapas.filter(e => e.estado === ESTADOS_ETAPA.PENDIENTE || e.estado === ESTADOS_ETAPA.EN_PROCESO).length;
    const terminadas = etapas.filter(e => e.estado === ESTADOS_ETAPA.TERMINADA).length;

    mountPageView(root, {
      title: 'Mi taller',
      subtitle: 'Tus etapas en producción: insumos a retirar y aviso de terminación.',
      kpis: [
        { label: 'Etapas asignadas', value: String(etapas.length) },
        { label: 'En curso', value: String(activas), tone: 'info' },
        { label: 'Avisadas (a recepcionar)', value: String(terminadas), tone: terminadas ? 'warn' : '' },
      ],
      bodyHtml: `
        <div class="card">
          <div class="card-header"><h2>Etapas asignadas a mi taller</h2></div>
          <div id="taller-etapas-table"></div>
        </div>
      `,
      onAfterMount: () => {
        renderDataTable(root.querySelector('#taller-etapas-table'), {
          tableKey: 'taller_portal_etapas',
          emptyText: 'No tenés etapas asignadas por el momento.',
          rows: etapas,
          columns: [
            { key: 'orden_codigo', label: 'Orden', render: (e) => `<strong>${esc(e.orden_codigo || `#${e.orden_id}`)}</strong>` },
            { key: 'nombre', label: 'Etapa', render: (e) => `<strong>${esc(e.nombre)}</strong>${e.depende_de_nombre ? `<div class="muted text-sm">Depende de: ${esc(e.depende_de_nombre)}</div>` : ''}` },
            { key: 'estado', label: 'Estado', render: (e) => `<span class="badge ${e.estado === ESTADOS_ETAPA.COMPLETADA ? 'badge-ok' : e.estado === ESTADOS_ETAPA.TERMINADA ? 'badge-info' : e.estado === ESTADOS_ETAPA.EN_PROCESO ? 'badge-warn' : 'badge-muted'}">${esc(e.estado)}</span>` },
            { key: 'cantidad_objetivo', label: 'Objetivo', align: 'right', render: (e) => fmtNum(e.cantidad_objetivo || 0) },
            { key: 'cantidad_presentada', label: 'Presentada', align: 'right', render: (e) => fmtNum(e.cantidad_presentada || e.cantidad_producida || 0) },
            {
              key: 'insumos_a_retirar',
              label: 'Insumos',
              render: (e) => (e.insumos_a_retirar || []).length
                ? e.insumos_a_retirar.map(i => `<div>${esc(i.producto_nombre || `#${i.producto_id}`)}: ${fmtNum(i.cantidad)} ${esc(i.udm || '')} <span class="muted text-sm">${esc(i.estado)}${i.numero ? ` · ${esc(i.numero)}` : ''}</span></div>`).join('')
                : '<span class="muted">Sin insumos cargados</span>',
            },
            {
              key: 'acciones',
              label: '',
              align: 'right',
              render: (e) => (e.estado === ESTADOS_ETAPA.PENDIENTE || e.estado === ESTADOS_ETAPA.EN_PROCESO)
                ? `<div class="actions">${renderActionBtn({ icon: 'send', title: 'Avisar que terminé la etapa', attrs: { 'data-taller-avisar': e.id } })}</div>`
                : '',
            },
          ],
        });

        root.querySelectorAll('[data-taller-avisar]').forEach(btn => {
          btn.addEventListener('click', () => {
            const etapa = etapas.find(x => String(x.id) === btn.dataset.tallerAvisar);
            if (!etapa) return;
            createModal({
              title: `Avisar terminación · ${etapa.orden_codigo || ''} ${etapa.nombre}`,
              size: 'sm',
              bodyHtml: `
                <form id="form-taller-avisar" class="form-grid">
                  <label><span>Cantidad presentada *</span><input type="number" name="cantidad_presentada" min="0" step="1" required value="${esc(etapa.cantidad_objetivo || 0)}" /></label>
                  <label><span>Merma</span><input type="number" name="cantidad_merma" min="0" step="1" value="0" /></label>
                  <label class="full"><span>Observaciones</span><textarea name="notas" rows="2" placeholder="Algo para que tengan en cuenta al recepcionar..."></textarea></label>
                  <p class="muted text-sm full">Al avisar, tu etapa queda pendiente de recepción interna. No se descuenta stock todavía.</p>
                </form>
              `,
              footerHtml: `
                <div class="actions">
                  <button type="button" class="btn" data-ve-cancel>Cancelar</button>
                  <button type="submit" form="form-taller-avisar" class="btn btn-primary">Avisar terminación</button>
                </div>
              `,
              onMount: (el, cleanup) => {
                el.querySelector('[data-ve-cancel]')?.addEventListener('click', cleanup);
                el.querySelector('input[name="cantidad_presentada"]')?.select();
                el.querySelector('#form-taller-avisar')?.addEventListener('submit', async (ev) => {
                  ev.preventDefault();
                  const fd = new FormData(ev.target);
                  try {
                    await api(`/api/produccion/taller/etapas/${etapa.id}/avisar`, {
                      method: 'POST',
                      body: JSON.stringify({
                        cantidad_presentada: Number(fd.get('cantidad_presentada') || 0),
                        cantidad_merma: Number(fd.get('cantidad_merma') || 0),
                        notas: String(fd.get('notas') || ''),
                      }),
                    });
                    toast('Terminación avisada. Queda pendiente de recepción.');
                    cleanup();
                    await draw();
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
  };

  await draw();
}
