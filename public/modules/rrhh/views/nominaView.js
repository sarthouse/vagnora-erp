import { api, toast } from '../../../lib/api.js';
import { ESTADOS_NOMINA, ESTADOS_TAREA, ESTADOS_AUSENCIA, TIPOS_CONCEPTO_NOMINA, TIPOS_AUSENCIA } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtDate, renderActionBtn } from '../../../lib/format.js';
import { mountAusenciasExtraSection, mountEntradasTrabajoSection } from './nominaExtraTabs.js';
import {
  fetchCustomFieldDefs,
  withCustomFieldColumns,
  isCustomFieldKey,
  extractCustomFieldPatch,
} from '../../../lib/customFieldsHelper.js';
import {
  mountPageView,
  renderSpreadsheetTable,
  renderDataTable,
  showConfirmModal,
} from '../../../lib/engine/index.js';

function liqEstadoBadge(estado) {
  if (estado === 'Confirmada') return '<span class="badge badge-ok">Confirmada</span>';
  if (estado === 'Anulada') return '<span class="badge badge-muted">Anulada</span>';
  return '<span class="badge badge-parcial">Borrador</span>';
}

export async function renderNominaView({ section, defaultTab = 'liquidaciones' } = {}) {
  const root = document.getElementById('app-view');
  const activeSection = section || defaultTab || 'liquidaciones';

  const draw = async () => {
    if (activeSection === 'empleados') {
      const [empleados, plan, empCfDefs] = await Promise.all([
        api('/api/nomina/empleados').catch(() => []),
        api('/api/tesoreria/plan-cuentas').catch(() => []),
        fetchCustomFieldDefs('empleados').catch(() => []),
      ]);
      const activos = empleados.filter(e => Number(e.activo) !== 0);
      const masaSalarial = activos.reduce((s, e) => s + Number(e.sueldo_basico || 0), 0);
      const cuentasEgreso = (plan || []).filter(c => ['Egreso', 'Resultado Negativo', 'Gasto'].includes(c.tipo) || String(c.codigo).startsWith('5'));

      mountPageView(root, {
        title: 'Padrón de Empleados',
        subtitle: 'Legajos SICOSS / ARCA, CCT, categorías, CBU y cuenta contable de sueldos.',
        actions: [{ label: '+ Nueva Liquidación', href: '/rrhh/liquidaciones/nueva' }],
        kpis: [
          { label: 'Empleados Activos', value: String(activos.length) },
          { label: 'Total Legajos', value: String(empleados.length) },
          { label: 'Masa Básica Mensual', value: fmtMoney(masaSalarial), tone: 'accent' },
        ],
        bodyHtml: `
          <div class="card">
            <div class="card-header">
              <div>
                <h2>Padrón de Empleados (Datos SICOSS / ARCA)</h2>
                <span class="muted text-sm">Click en celda para editar · Completá la fila inferior para dar de alta un trabajador.</span>
              </div>
            </div>
            <div id="nomina-emp-sheet"></div>
          </div>
        `,
        onAfterMount: () => {
          renderSpreadsheetTable(root.querySelector('#nomina-emp-sheet'), {
            rows: empleados,
            emptyText: 'No hay empleados cargados.',
            compact: true,
            defaultNewRow: () => ({
              legajo: '',
              apellido: '',
              nombre: '',
              cuil: '',
              fecha_ingreso: new Date().toISOString().slice(0, 10),
              convenio_cct: 'CCT Calzado (UTICRA)',
              categoria_laboral: 'Oficial',
              sector: 'Producción',
              cbu: '',
              sueldo_basico: 0,
              cuenta_sueldos_id: '',
              activo: 1,
            }),
            onCreateRow: async ({ row }) => {
              if (!String(row.nombre || '').trim()) return false;
              try {
                await api('/api/nomina/empleados', {
                  method: 'POST',
                  body: JSON.stringify({
                    ...row,
                    sueldo_basico: Number(row.sueldo_basico || 0),
                    cuenta_sueldos_id: row.cuenta_sueldos_id ? Number(row.cuenta_sueldos_id) : null,
                  }),
                });
                toast('Empleado registrado');
                await draw();
                return false;
              } catch (err) {
                toast(err.message, true);
                throw err;
              }
            },
            columns: withCustomFieldColumns('empleados', [
              { key: 'legajo', label: 'Legajo', type: 'text', nowrap: true, render: e => (e.legajo ? `<code>${esc(e.legajo)}</code>` : '<span class="muted">Auto</span>') },
              { key: 'apellido', label: 'Apellido', type: 'text' },
              { key: 'nombre', label: 'Nombre', type: 'text', render: e => (e.nombre ? `<a href="/rrhh/empleados/${e.id}" data-link class="link-primary">${esc(e.nombre)}</a>` : '<span class="muted">Nuevo...</span>') },
              { key: 'cuil', label: 'CUIL', type: 'text', nowrap: true },
              { key: 'fecha_ingreso', label: 'Ingreso', type: 'date', render: e => fmtDate(e.fecha_ingreso) },
              { key: 'convenio_cct', label: 'CCT', type: 'text' },
              { key: 'categoria_laboral', label: 'Categoría', type: 'text' },
              {
                key: 'sector',
                label: 'Sector',
                type: 'select',
                options: [
                  { value: 'Producción', label: 'Producción' },
                  { value: 'Administración', label: 'Administración' },
                  { value: 'Comercial', label: 'Comercial' },
                ],
              },
              { key: 'cbu', label: 'CBU (22 díg.)', type: 'text', nowrap: true },
              { key: 'sueldo_basico', label: 'Básico', type: 'number', min: 0, step: 0.01, align: 'right', parse: v => Math.max(0, Number(v) || 0), render: e => fmtMoney(e.sueldo_basico || 0) },
              {
                key: 'cuenta_sueldos_id',
                label: 'Cuenta Contable',
                type: 'select',
                options: [{ value: '', label: '-- Según Sector --' }, ...cuentasEgreso.map(c => ({ value: String(c.id), label: `${c.codigo} — ${c.nombre}` }))],
                getValue: e => (e.cuenta_sueldos_id ? String(e.cuenta_sueldos_id) : ''),
                parse: v => (v ? Number(v) : null),
                render: e => (e.cuenta_nombre ? esc(e.cuenta_nombre) : '<span class="muted">Según sector</span>'),
              },
              { key: 'activo', label: 'Activo', type: 'checkbox', align: 'center', getValue: e => (Number(e.activo) !== 0 ? 1 : 0) },
              {
                key: '_ficha',
                label: 'Ficha',
                readOnly: true,
                render: e => (e.id ? renderActionBtn({ icon: 'view', title: 'Abrir ficha de empleado', href: `/rrhh/empleados/${e.id}` }) : ''),
              },
            ], empCfDefs, () => {}),
            onCellChange: async ({ row, key, value }) => {
              try {
                const body = isCustomFieldKey(key)
                  ? { custom_fields: extractCustomFieldPatch(key, value) }
                  : { [key]: value };
                await api(`/api/nomina/empleados/${row.id}`, {
                  method: 'PUT',
                  body: JSON.stringify(body),
                });
                toast('Empleado actualizado');
              } catch (err) {
                toast(err.message, true);
                throw err;
              }
            },
            onDeleteRow: async (e) => {
              if (!(await showConfirmModal(`¿Eliminar a "${e.nombre}"?`))) return;
              try {
                await api(`/api/nomina/empleados/${e.id}`, { method: 'DELETE' });
                toast('Empleado eliminado');
                await draw();
              } catch (err) { toast(err.message, true); }
            },
          });
        },
      });
      return;
    }

    if (activeSection === 'licencias') {
      const [licencias, empleados] = await Promise.all([
        api('/api/nomina/licencias').catch(() => []),
        api('/api/nomina/empleados').catch(() => []),
      ]);
      const activosList = empleados.filter(e => Number(e.activo) !== 0);

      mountPageView(root, {
        title: 'Vacaciones, Ausencias y Licencias',
        subtitle: 'Las ausencias aprobadas sin goce se descuentan automáticamente en las liquidaciones del período.',
        kpis: [
          { label: 'Total Registros', value: String(licencias.length) },
          { label: 'Pendientes', value: String(licencias.filter(l => l.estado === ESTADOS_TAREA.PENDIENTE).length) },
          { label: 'Aprobadas / Liquidadas', value: String(licencias.filter(l => l.estado === 'Aprobada' || l.estado === 'Liquidada').length) },
        ],
        bodyHtml: `
          <div class="card">
            <div class="card-header">
              <div>
                <h2>Vacaciones, Ausencias y Licencias del Personal</h2>
                <span class="muted text-sm">Click en celda para editar o completá la fila inferior para cargar una novedad.</span>
              </div>
            </div>
            <div id="nomina-lic-sheet"></div>
          </div>
          <div id="nomina-ausencias-extra"></div>
        `,
        onAfterMount: () => {
          renderSpreadsheetTable(root.querySelector('#nomina-lic-sheet'), {
            rows: licencias,
            emptyText: 'No hay vacaciones, ausencias ni licencias registradas.',
            compact: true,
            defaultNewRow: () => ({
              empleado_id: activosList[0]?.id ? String(activosList[0].id) : '',
              tipo: TIPOS_AUSENCIA.VACACIONES,
              fecha_desde: new Date().toISOString().slice(0, 10),
              fecha_hasta: new Date().toISOString().slice(0, 10),
              dias: 1,
              con_goce: 1,
              estado: 'Aprobada',
              observaciones: '',
            }),
            onCreateRow: async ({ row }) => {
              if (!row.empleado_id || !row.fecha_desde) return false;
              try {
                await api('/api/nomina/licencias', {
                  method: 'POST',
                  body: JSON.stringify({
                    ...row,
                    empleado_id: Number(row.empleado_id),
                    dias: Number(row.dias || 0),
                    con_goce: Number(row.con_goce) ? 1 : 0,
                  }),
                });
                toast('Licencia registrada');
                await draw();
                return false;
              } catch (err) {
                toast(err.message, true);
                throw err;
              }
            },
            onCellChange: async ({ row, key, value }) => {
              try {
                await api(`/api/nomina/licencias/${row.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    [key]: ['con_goce'].includes(key) ? (Number(value) ? 1 : 0) : (key === 'dias' ? Number(value) : value),
                  }),
                });
                toast('Licencia actualizada');
                await draw();
              } catch (err) {
                toast(err.message, true);
                throw err;
              }
            },
            onDeleteRow: async (row) => {
              try {
                await api(`/api/nomina/licencias/${row.id}`, { method: 'DELETE' });
                toast('Licencia eliminada');
                await draw();
              } catch (err) { toast(err.message, true); }
            },
            columns: [
              {
                key: 'empleado_id',
                label: 'Empleado',
                type: 'select',
                options: activosList.map(e => ({ value: String(e.id), label: `${e.legajo ? e.legajo + ' · ' : ''}${e.apellido || ''} ${e.nombre || ''}`.trim() })),
                render: r => (r.empleado_id ? `<a href="/rrhh/empleados/${r.empleado_id}" data-link class="link-primary">${esc(r.empleado_nombre_completo || '')}</a>` : '<span class="muted">Seleccionar...</span>'),
              },
              {
                key: 'tipo',
                label: 'Tipo',
                type: 'select',
                options: Object.values(TIPOS_AUSENCIA).map(v => ({ value: v, label: v })),
              },
              { key: 'periodo', label: 'Período', type: 'text', readOnly: true },
              { key: 'fecha_desde', label: 'Desde', type: 'date', render: r => fmtDate(r.fecha_desde) },
              { key: 'fecha_hasta', label: 'Hasta', type: 'date', render: r => fmtDate(r.fecha_hasta) },
              { key: 'dias', label: 'Días', type: 'number', align: 'right' },
              { key: 'con_goce', label: 'Con Goce', type: 'checkbox', align: 'center', getValue: r => (Number(r.con_goce) ? 1 : 0) },
              { key: 'estado', label: 'Estado', type: 'select', options: Object.values(ESTADOS_AUSENCIA).map(v => ({ value: v, label: v })) },
              { key: 'observaciones', label: 'Observaciones', type: 'text' },
            ],
          });
          mountAusenciasExtraSection(root.querySelector('#nomina-ausencias-extra'), { empleados });
        },
      });
      return;
    }

    if (activeSection === 'conceptos') {
      const [conceptos, params] = await Promise.all([
        api('/api/nomina/conceptos').catch(() => []),
        api('/api/nomina/parametros').catch(() => ({})),
      ]);

      mountPageView(root, {
        title: 'Conceptos y Topes Previsionales',
        subtitle: 'Nomenclador ARCA LSD y parámetros vigentes para F.931 y recibos legales.',
        kpis: [
          { label: 'Conceptos Activos', value: String(conceptos.filter(c => Number(c.activo) !== 0).length) },
          { label: 'Base Imponible Mín.', value: fmtMoney(params.nomina_base_min || 0) },
          { label: 'Tope Máx. Previsional', value: fmtMoney(params.nomina_base_max || 0) },
        ],
        bodyHtml: `
          <div class="card mb-md">
            <div class="card-header">
              <div>
                <h2>Topes Previsionales y Último Depósito (Art. 9 Ley 24.241 / Art. 140 LCT)</h2>
                <span class="muted text-sm">Parámetros vigentes aplicados al cálculo automático de F.931 y recibos legales.</span>
              </div>
              <a href="/api/nomina/lsd/conceptos.txt" class="btn btn-sm" target="_blank">Descargar TXT Conceptos ARCA</a>
            </div>
            <form id="form-nomina-params" class="form-grid">
              <label><span>Base Imponible Mínima ($)</span><input type="number" step="0.01" min="0" name="nomina_base_min" value="${Number(params.nomina_base_min || 0)}" /></label>
              <label><span>Base Imponible Máxima ($)</span><input type="number" step="0.01" min="0" name="nomina_base_max" value="${Number(params.nomina_base_max || 0)}" /></label>
              <label><span>ART Cuota Fija ($)</span><input type="number" step="0.01" min="0" name="nomina_art_fija" value="${Number(params.nomina_art_fija || 0)}" /></label>
              <label><span>ART Alícuota Variable (%)</span><input type="number" step="0.01" min="0" name="nomina_art_pct" value="${Number(params.nomina_art_pct || 0)}" /></label>
              <label><span>SCVO por Empleado ($)</span><input type="number" step="0.01" min="0" name="nomina_scvo_monto" value="${Number(params.nomina_scvo_monto || 0)}" /></label>
              <label><span>Últ. Depósito Período</span><input type="text" name="nomina_ultimo_dep_periodo" placeholder="2026-10" value="${esc(params.nomina_ultimo_dep_periodo || '')}" /></label>
              <label><span>Últ. Depósito Fecha</span><input type="date" name="nomina_ultimo_dep_fecha" value="${esc(params.nomina_ultimo_dep_fecha || '')}" /></label>
              <label><span>Banco Depósito Aportes</span><input type="text" name="nomina_ultimo_dep_banco" placeholder="Banco Nación / Galicia" value="${esc(params.nomina_ultimo_dep_banco || '')}" /></label>
              <div class="full modal-footer"><button type="submit" class="btn btn-primary">Guardar Parámetros Previsionales</button></div>
            </form>
          </div>
          <div class="card">
            <div class="card-header">
              <div>
                <h2>Catálogo de Conceptos (Nomenclador ARCA LSD)</h2>
                <span class="muted text-sm">Click en celda para editar o completá la fila inferior para crear un nuevo concepto.</span>
              </div>
            </div>
            <div id="nomina-conc-sheet"></div>
          </div>
        `,
        onAfterMount: () => {
          renderSpreadsheetTable(root.querySelector('#nomina-conc-sheet'), {
            rows: conceptos,
            emptyText: 'Sin conceptos configurados.',
            compact: true,
            defaultNewRow: () => ({
              codigo_interno: '',
              descripcion: '',
              tipo: TIPOS_CONCEPTO_NOMINA.REMUNERATIVO,
              codigo_afip_lsd: '110000',
              formula_tipo: 'manual',
              valor_default: 0,
              aporta_sipa: 1,
              aporta_inssjp: 1,
              aporta_os: 1,
              aporta_lrt: 1,
              activo: 1,
            }),
            onCreateRow: async ({ row }) => {
              if (!String(row.codigo_interno || '').trim() || !String(row.descripcion || '').trim()) return false;
              try {
                await api('/api/nomina/conceptos', { method: 'POST', body: JSON.stringify(row) });
                toast('Concepto creado');
                await draw();
                return false;
              } catch (err) {
                toast(err.message, true);
                throw err;
              }
            },
            columns: [
              { key: 'codigo_interno', label: 'Cód. Interno', type: 'text', nowrap: true, render: c => (c.codigo_interno ? `<code>${esc(c.codigo_interno)}</code>` : '<span class="muted">Ej: PREMIO</span>') },
              { key: 'codigo_afip_lsd', label: 'Cód. ARCA LSD', type: 'text', nowrap: true },
              { key: 'descripcion', label: 'Descripción', type: 'text' },
              {
                key: 'tipo',
                label: 'Tipo',
                type: 'select',
                options: [
                  { value: 'remunerativo', label: 'Remunerativo' },
                  { value: 'no_remunerativo', label: 'No Remunerativo' },
                  { value: 'descuento_retencion', label: 'Descuento / Retención' },
                  { value: 'contribucion_patronal', label: 'Contribución Patronal' },
                ],
              },
              {
                key: 'formula_tipo',
                label: 'Fórmula',
                type: 'select',
                options: [
                  { value: 'manual', label: 'Manual' },
                  { value: 'fijo', label: 'Monto Fijo' },
                  { value: 'porcentaje_basico', label: '% Básico' },
                  { value: 'porcentaje_remunerativo', label: '% Remunerativo' },
                ],
              },
              { key: 'valor_default', label: 'Valor / %', type: 'number', step: 0.01, align: 'right', parse: v => Number(v) || 0 },
              { key: 'aporta_sipa', label: 'SIPA', type: 'checkbox', align: 'center', getValue: c => (Number(c.aporta_sipa) ? 1 : 0) },
              { key: 'aporta_os', label: 'OS', type: 'checkbox', align: 'center', getValue: c => (Number(c.aporta_os) ? 1 : 0) },
              { key: 'activo', label: 'Activo', type: 'checkbox', align: 'center', getValue: c => (Number(c.activo) !== 0 ? 1 : 0) },
            ],
            onCellChange: async ({ row, key, value }) => {
              try {
                await api(`/api/nomina/conceptos/${row.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({ [key]: value }),
                });
                toast('Concepto actualizado');
              } catch (err) {
                toast(err.message, true);
                throw err;
              }
            },
          });

          root.querySelector('#form-nomina-params')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            try {
              await api('/api/nomina/parametros', {
                method: 'PUT',
                body: JSON.stringify(Object.fromEntries(fd.entries())),
              });
              toast('Parámetros previsionales guardados');
              await draw();
            } catch (err) { toast(err.message, true); }
          });
        },
      });
      return;
    }

    const [liquidaciones, empleados] = await Promise.all([
      api('/api/nomina/liquidaciones').catch(() => []),
      api('/api/nomina/empleados').catch(() => []),
    ]);

    mountPageView(root, {
      title: 'Liquidaciones de Sueldo',
      subtitle: 'Liquidación mensual, SAC, vacaciones y generación ARCA LSD / F.931.',
      actions: [{ label: '+ Nueva Liquidación', primary: true, href: '/rrhh/liquidaciones/nueva' }],
      kpis: [
        { label: 'Total Liquidaciones', value: String(liquidaciones.length) },
        { label: 'Confirmadas', value: String(liquidaciones.filter(l => l.estado === ESTADOS_NOMINA.CONFIRMADA).length), tone: 'ok' },
        { label: 'Borradores', value: String(liquidaciones.filter(l => l.estado === ESTADOS_NOMINA.BORRADOR).length) },
        { label: 'Último Neto Liquidado', value: fmtMoney(liquidaciones[0]?.total_neto || 0), tone: 'accent' },
      ],
      bodyHtml: `
        <div class="card">
          <div class="card-header"><h2>Historial de Liquidaciones</h2></div>
          <div id="nomina-liq-table"></div>
        </div>
        <div id="nomina-entradas-extra"></div>
      `,
      onAfterMount: () => {
        renderDataTable(root.querySelector('#nomina-liq-table'), {
          emptyText: 'No hay liquidaciones registradas.',
          rows: liquidaciones,
          columns: [
            { label: 'Número / Período', render: l => `<a href="/rrhh/liquidaciones/${l.id}" data-link class="link-primary">${esc(l.numero || '')}</a> <span class="muted">${esc(l.periodo)}</span>` },
            { label: 'Tipo', render: l => esc(l.tipo_liquidacion || 'Mensual') },
            { label: 'Fecha', render: l => fmtDate(l.fecha_liquidacion) },
            { label: 'Estado', render: l => liqEstadoBadge(l.estado) },
            { label: 'Remun.', align: 'right', render: l => fmtMoney(l.total_remunerativo) },
            { label: 'Retenc.', align: 'right', render: l => fmtMoney(l.total_descuentos) },
            { label: 'Contrib.', align: 'right', render: l => fmtMoney(l.total_contribuciones) },
            { label: 'Neto a Pagar', align: 'right', render: l => `<strong>${fmtMoney(l.total_neto)}</strong>` },
            {
              label: 'Asiento',
              render: l => (l.asiento_id
                ? `<a href="/contabilidad" data-link class="badge badge-ok">Asiento #${l.asiento_id}</a>`
                : '<span class="muted">-</span>'),
            },
            {
              label: 'Acciones',
              align: 'right',
              render: l => `
                <div class="actions justify-end">
                  ${renderActionBtn({ icon: 'view', title: 'Abrir liquidación', href: `/rrhh/liquidaciones/${l.id}` })}
                  ${l.estado === ESTADOS_NOMINA.BORRADOR ? renderActionBtn({ icon: 'confirm', title: 'Confirmar liquidación', variant: 'primary', attrs: { 'data-conf-liq': l.id } }) : ''}
                  ${l.estado === ESTADOS_NOMINA.BORRADOR ? renderActionBtn({ icon: 'delete', title: 'Eliminar liquidación', variant: 'danger', attrs: { 'data-del-liq': l.id } }) : ''}
                  ${l.estado === ESTADOS_NOMINA.CONFIRMADA ? renderActionBtn({ icon: 'cancel', title: 'Anular liquidación', variant: 'danger', attrs: { 'data-anul-liq': l.id } }) : ''}
                </div>
              `,
            },
          ],
        });

        root.querySelectorAll('[data-conf-liq]').forEach(btn => {
          btn.addEventListener('click', async () => {
            if (!(await showConfirmModal('¿Confirmar esta liquidación? Se generará el asiento contable de devengamiento.'))) return;
            try {
              await api(`/api/nomina/liquidaciones/${btn.dataset.confLiq}/confirmar`, { method: 'POST', body: '{}' });
              toast('Liquidación confirmada y contabilizada');
              await draw();
            } catch (err) { toast(err.message, true); }
          });
        });
        root.querySelectorAll('[data-anul-liq]').forEach(btn => {
          btn.addEventListener('click', async () => {
            if (!(await showConfirmModal('¿Anular esta liquidación? Se revertirá el asiento contable.', { danger: true }))) return;
            try {
              await api(`/api/nomina/liquidaciones/${btn.dataset.anulLiq}/anular`, { method: 'POST', body: '{}' });
              toast('Liquidación anulada');
              await draw();
            } catch (err) { toast(err.message, true); }
          });
        });
        root.querySelectorAll('[data-del-liq]').forEach(btn => {
          btn.addEventListener('click', async () => {
            if (!(await showConfirmModal('¿Eliminar este borrador de liquidación?', { danger: true }))) return;
            try {
              await api(`/api/nomina/liquidaciones/${btn.dataset.delLiq}`, { method: 'DELETE' });
              toast('Liquidación eliminada');
              await draw();
            } catch (err) { toast(err.message, true); }
          });
        });
        mountEntradasTrabajoSection(root.querySelector('#nomina-entradas-extra'), { empleados });
      },
    });
  };

  await draw();
}
