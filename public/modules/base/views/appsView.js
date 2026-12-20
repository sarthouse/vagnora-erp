import { api, toast } from '../../../lib/api.js';
import { esc, renderActionBtn } from '../../../lib/format.js';
import { defaultFrontendRegistry } from '../../../lib/moduleRegistry.js';
import {
  mountPageView,
  renderKpiStrip,
  renderDataTable,
  createModal,
  showConfirmModal,
} from '../../../lib/engine/index.js';

function kindBadge(kind) {
  if (kind === 'base') return '<span class="badge badge-info">Base (Obligatorio)</span>';
  if (kind === 'core') return '<span class="badge badge-muted">Núcleo Operativo</span>';
  return '<span class="badge badge-ok">App Independiente</span>';
}

function syncSidebarModules(modules) {
  const enabledApps = modules.filter(m => m.kind === 'app' && m.enabled).map(m => m.id);
  defaultFrontendRegistry.setEnabledApps(enabledApps);
  const sidebar = document.getElementById('sidebar');
  if (!sidebar) return;
  sidebar.querySelectorAll('[data-module-id]').forEach(el => {
    const modId = el.dataset.moduleId;
    if (defaultFrontendRegistry.modules.has(modId)) {
      el.style.display = defaultFrontendRegistry.isEnabled(modId) ? '' : 'none';
    }
  });
  sidebar.querySelectorAll('details.nav-group').forEach(grp => {
    if (grp.dataset.moduleId) return;
    const anyVisible = Array.from(grp.querySelectorAll('a.tab')).some(a => a.style.display !== 'none');
    grp.style.display = anyVisible ? '' : 'none';
  });
}

export async function renderAppsConfigView() {
  const root = document.getElementById('app-view');
  let categoryFilter = 'all';
  let searchFilter = '';

  const load = async () => {
    const res = await api('/api/modules');
    return Array.isArray(res?.modules) ? res.modules : [];
  };

  let modules = await load();

  const draw = () => {
    const apps = modules.filter(m => m.kind === 'app');
    const activeApps = apps.filter(m => m.enabled).length;
    const inactiveApps = apps.length - activeApps;
    const categories = ['all', ...new Set(modules.map(m => m.category || 'General'))];

    const kpiHtml = renderKpiStrip([
      { label: 'Apps Activas', value: String(activeApps), tone: 'ok' },
      { label: 'Apps Desactivadas', value: String(inactiveApps), tone: inactiveApps > 0 ? 'warn' : 'muted' },
    ]);

    const mainHtml = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Aplicaciones y Módulos</h2>
            <span class="muted text-sm">Activá o desactivá apps por empresa sin perder datos. Al activar una app se encienden sus requisitos automáticamente.</span>
          </div>
        </div>
        <div class="ve-toolbar-actions mb-md" id="apps-cat-pills">
          ${categories.map(c => `<button type="button" class="btn btn-sm ${categoryFilter === c ? 'btn-primary' : ''}" data-app-cat="${esc(c)}">${c === 'all' ? 'Todas' : esc(c)}</button>`).join('')}
        </div>
        <div class="form-grid mb-md">
          <label>Buscar módulo / descripción / permiso
            <input type="text" id="apps-search" value="${esc(searchFilter)}" placeholder="Ej: rrhh, afip, mercadolibre, stock..." />
          </label>
        </div>
        <div id="apps-table-host"></div>
      </div>
    `;

    mountPageView(root, {
      title: 'Configurador de Apps',
      subtitle: 'Arquitectura Modular · Manifiestos, dependencias y activación por empresa.',
      kpiHtml,
      bodyHtml: mainHtml,
      onAfterMount: () => {
        const host = root.querySelector('#apps-table-host');
        const renderTable = () => {
          if (!host) return;
          const q = searchFilter.trim().toLowerCase();
          const nameById = new Map(modules.map(m => [m.id, m.name]));
          const filtered = modules.filter((m) => {
            if (categoryFilter !== 'all' && (m.category || 'General') !== categoryFilter) return false;
            if (!q) return true;
            const hay = `${m.id} ${m.name} ${m.description} ${m.category} ${(m.permissions || []).join(' ')}`.toLowerCase();
            return hay.includes(q);
          });

          renderDataTable(host, {
            rows: filtered,
            emptyText: 'No hay módulos que coincidan con el filtro.',
            columns: [
              {
                label: 'Módulo / App',
                render: m => `<div>${esc(m.name)} <code>${esc(m.id)}</code></div>`,
              },
              {
                key: 'description',
                label: 'Descripción',
                render: m => `<span class="muted text-sm">${esc(m.description || '-')}</span>`,
              },
              {
                key: 'kind',
                label: 'Capa',
                render: m => kindBadge(m.kind),
              },
              {
                key: 'category',
                label: 'Categoría',
                render: m => `<span class="muted text-sm">${esc(m.category || 'General')}</span>`,
              },
              {
                key: 'requires',
                label: 'Requiere',
                render: m => {
                  const reqs = (m.requires || []).map(id => `<span class="badge badge-muted">${esc(nameById.get(id) || id)}</span>`).join(' ');
                  return reqs || '<span class="muted">Ninguno</span>';
                },
              },
              {
                key: 'requiredBy',
                label: 'Usada por',
                render: m => {
                  const rev = (m.requiredBy || []).map(id => `<span class="badge badge-info">${esc(nameById.get(id) || id)}</span>`).join(' ');
                  return rev || '<span class="muted">-</span>';
                },
              },
              {
                label: 'Estado',
                render: m => m.enabled
                  ? '<span class="badge badge-ok">Activa</span>'
                  : '<span class="badge badge-parcial">Desactivada</span>',
              },
              {
                label: 'Acciones',
                render: m => {
                  const toggleBtn = m.kind === 'app'
                    ? renderActionBtn({
                      icon: m.enabled ? 'cancel' : 'confirm',
                      title: m.enabled ? 'Desactivar app' : 'Activar app',
                      variant: m.enabled ? 'default' : 'primary',
                      attrs: { 'data-toggle-app': m.id, 'data-next': m.enabled ? '0' : '1' },
                    })
                    : '';
                  return `<div class="actions">${renderActionBtn({ icon: 'view', title: 'Ver manifiesto', attrs: { 'data-manifest-app': m.id } })}${toggleBtn}</div>`;
                },
              },
            ],
          });

          host.querySelectorAll('[data-manifest-app]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const mod = modules.find(m => m.id === btn.dataset.manifestApp);
              if (!mod) return;
              const modal = createModal({
                title: `Manifiesto · ${esc(mod.name)} (${esc(mod.id)})`,
                size: 'lg',
                bodyHtml: `
                  <p class="muted mb-md">${esc(mod.description || '')}</p>
                  <div class="form-grid mb-md">
                    <div><strong>Categoría:</strong> ${esc(mod.category || 'General')}</div>
                    <div><strong>Tipo:</strong> ${kindBadge(mod.kind)}</div>
                    <div><strong>Requiere:</strong> ${(mod.requires || []).map(x => `<code>${esc(x)}</code>`).join(', ') || 'Ninguno'}</div>
                    <div><strong>Requerida por:</strong> ${(mod.requiredBy || []).map(x => `<code>${esc(x)}</code>`).join(', ') || 'Ninguno'}</div>
                    <div class="full"><strong>Rutas API:</strong> ${(mod.routePrefixes || []).map(x => `<code>${esc(x)}</code>`).join(', ') || '-'}</div>
                    <div class="full"><strong>Permisos RBAC:</strong> ${(mod.permissions || []).map(x => `<code>${esc(x)}</code>`).join(', ') || '-'}</div>
                    <div class="full"><strong>Tablas SQLite (${(mod.tables || []).length}):</strong> ${(mod.tables || []).map(x => `<code>${esc(x)}</code>`).join(', ') || '-'}</div>
                  </div>
                  ${(mod.features || []).length ? `<div class="full"><strong>Características:</strong><div class="muted text-sm mb-sm">Se guardan por empresa; el módulo debe estar activo para aplicarlas.</div>${(mod.features || []).map(f => `<label class="block mb-sm"><input type="checkbox" data-feature-toggle="${esc(mod.id)}:${esc(f.key)}" ${f.enabled ? 'checked' : ''} ${mod.enabled ? '' : 'disabled'}> ${esc(f.label)}</label>`).join('')}</div>` : ''}
                `,
                footerHtml: '<button type="button" class="btn btn-secondary" data-modal-close>Cerrar</button>',
                onMount: (el) => {
                  el.querySelectorAll('[data-modal-close]').forEach(b => b.addEventListener('click', () => modal.close()));
                  el.querySelectorAll('[data-feature-toggle]').forEach((input) => {
                    input.addEventListener('change', async () => {
                      const [moduleId, key] = input.dataset.featureToggle.split(':');
                      try {
                        await api(`/api/modules/${encodeURIComponent(moduleId)}/features/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify({ enabled: input.checked }) });
                        toast(input.checked ? 'Característica activada' : 'Característica desactivada');
                      } catch (err) {
                        input.checked = !input.checked;
                        toast(err.message, true);
                      }
                    });
                  });
                },
              });
            });
          });

          host.querySelectorAll('[data-toggle-app]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const id = btn.dataset.toggleApp;
              const enable = btn.dataset.next === '1';
              const runToggle = async (cascade = false) => {
                const res = await api(`/api/modules/${encodeURIComponent(id)}/toggle`, {
                  method: 'PUT',
                  body: JSON.stringify({ enabled: enable, cascade }),
                });
                modules = Array.isArray(res?.modules) ? res.modules : await load();
                syncSidebarModules(modules);
                toast(enable ? `App "${id}" activada` : `App "${id}" desactivada`);
                draw();
              };
              try {
                await runToggle(false);
              } catch (err) {
                if (!enable && /requerida por/i.test(err.message)) {
                  const ok = await showConfirmModal({
                    title: 'Desactivar en cascada',
                    message: `${err.message} ¿Querés desactivarlas también? (No se borran datos de la base).`,
                    confirmText: 'Desactivar todas',
                  });
                  if (ok) {
                    try { await runToggle(true); } catch (e2) { toast(e2.message, true); }
                  }
                } else {
                  toast(err.message, true);
                }
              }
            });
          });
        };

        renderTable();
        root.querySelectorAll('[data-app-cat]').forEach((btn) => {
          btn.addEventListener('click', () => {
            categoryFilter = btn.dataset.appCat;
            root.querySelectorAll('[data-app-cat]').forEach(b => b.classList.toggle('btn-primary', b.dataset.appCat === categoryFilter));
            renderTable();
          });
        });
        root.querySelector('#apps-search')?.addEventListener('input', (e) => {
          searchFilter = e.target.value;
          renderTable();
        });
      },
    });
  };

  draw();
}
