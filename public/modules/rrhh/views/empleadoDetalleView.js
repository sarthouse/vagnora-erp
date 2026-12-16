import { api, toast } from '../../../lib/api.js';
import {
  TIPOS_PLAN_CUENTA,
  TIPOS_AUSENCIA,
  ESTADOS_AUSENCIA,
  ESTADOS_CONTRATO,
  TIPOS_CONTRATO_LCT,
  AREAS_EMPLEADO,
} from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtDate, renderActionBtn, mountAvatarUploader } from '../../../lib/format.js';
import { EMPLEADO_FIELD_LABELS } from '../empleadoFields.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { fetchCustomFieldDefs, renderCustomFieldsSection } from '../../../lib/customFieldsHelper.js';
import {
  mountViewSchema,
  renderSpreadsheetTable,
  renderDataTable,
  showFormModal,
} from '../../../lib/engine/index.js';

const TIPOS_LICENCIA = Object.values(TIPOS_AUSENCIA);

export async function renderEmpleadoDetalleView(params = {}) {
  const root = document.getElementById('app-view');
  const empId = Number(params.id);

  const draw = async () => {
    const [det, planCuentas, empCfDefs, conveniosCct] = await Promise.all([
      api(`/api/nomina/empleados/${empId}`).catch(() => null),
      api('/api/tesoreria/plan-cuentas').catch(() => []),
      fetchCustomFieldDefs('empleados'),
      api('/api/nomina/convenios').catch(() => []),
    ]);

    if (!det || !det.empleado) {
      mountViewSchema(root, {
        breadcrumb: { href: '/rrhh/empleados', label: 'Empleados' },
        title: 'Empleado no encontrado',
        kpis: [],
        sheet: { footerHtml: '<div class="empty-state">El legajo solicitado no existe.</div>' },
      });
      return;
    }

    const { empleado: emp, licencias = [], recibos = [], contratos = [] } = det;
    const nombreCompleto = `${emp.apellido || ''} ${emp.nombre || ''}`.trim();
    const cuentasEgreso = (planCuentas || []).filter(c => Number(c.activo) !== 0 && Number(c.imputable) !== 0 && c.tipo === TIPOS_PLAN_CUENTA.EGRESO);
    const diasVacaciones = licencias.filter(l => l.tipo === TIPOS_AUSENCIA.VACACIONES && l.estado !== ESTADOS_AUSENCIA.RECHAZADA).reduce((s, l) => s + Number(l.dias || 0), 0);
    const diasAusencias = licencias.filter(l => l.tipo.startsWith('Ausencia') && l.estado !== ESTADOS_AUSENCIA.RECHAZADA).reduce((s, l) => s + Number(l.dias || 0), 0);

    const openLiquidarEmpleadoModal = () => {
      showFormModal({
        title: `Nueva Liquidación — ${nombreCompleto}`,
        submitText: 'Generar Liquidación Individual',
        initialState: {
          periodo: new Date().toISOString().slice(0, 7),
          tipo_liquidacion: 'Mensual',
          fecha_liquidacion: new Date().toISOString().slice(0, 10),
          fecha_pago: new Date().toISOString().slice(0, 10),
        },
        fields: [
          { name: 'periodo', label: 'Período *', type: 'month', required: true },
          {
            name: 'tipo_liquidacion',
            label: 'Tipo de Liquidación',
            type: 'select',
            options: ['Mensual', 'Primera Quincena', 'Segunda Quincena', 'SAC / Aguinaldo', 'Vacaciones', 'Liquidación Final'].map(v => ({ value: v, label: v })),
          },
          { name: 'fecha_liquidacion', label: 'Fecha Liquidación *', type: 'date', required: true },
          { name: 'fecha_pago', label: 'Fecha Pago *', type: 'date', required: true },
        ],
        onSubmit: async (data) => {
          try {
            await api('/api/nomina/liquidaciones', {
              method: 'POST',
              body: JSON.stringify({ ...data, empleado_ids: [emp.id] }),
            });
            toast(`Liquidación generada para ${nombreCompleto}`);
            await draw();
            return true;
          } catch (err) {
            toast(err.message, true);
            throw err;
          }
        },
      });
    };

    let empImagenUrl = emp.imagen_url || '';
    const categoriaEmpNombre = (conveniosCct || []).flatMap(cv => (cv.categorias || [])).find(ct => Number(ct.id) === Number(emp.categoria_cct_id))?.nombre || '';

    mountViewSchema(root, {
      entity: 'empleados',
      breadcrumb: { href: '/rrhh/empleados', label: 'Padrón de Empleados' },
      title: `${nombreCompleto}${emp.legajo ? ` (${emp.legajo})` : ''}`,
      subtitle: `${emp.puesto || categoriaEmpNombre || 'Empleado'} · ${emp.sector} · CUIL: ${emp.cuil || 'Sin informar'} · Básico: ${fmtMoney(emp.sueldo_basico || 0)}`,
      badge: `<span class="badge ${Number(emp.activo) !== 0 ? 'badge-ok' : 'badge-muted'}">${Number(emp.activo) !== 0 ? 'Activo' : 'Inactivo'}</span>`,
      statusbar: {
        actions: [
          emp.contacto_id
            ? { label: 'Ver Ficha Contacto', href: `/contactos/${emp.contacto_id}` }
            : {
                label: 'Vincular / Crear Contacto',
                onClick: async () => {
                  try {
                    await api('/api/crm/vincular-contacto', {
                      method: 'POST',
                      body: JSON.stringify({
                        empleado_id: emp.id,
                        usuario_id: emp.usuario_id || null,
                        nombre: nombreCompleto,
                        cuil: emp.cuil || '',
                      }),
                    });
                    toast('Contacto vinculado al legajo');
                    await draw();
                  } catch (err) {
                    toast(err.message, true);
                  }
                },
              },
          { label: '+ Liquidar Empleado', primary: true, onClick: openLiquidarEmpleadoModal },
        ],
      },
      kpis: [],
      record: emp,
      sheet: {
        footerHtml: `
        <form id="form-emp-detalle" class="ve-doc-sheet">
          <div class="ve-doc-sheet-top">
            <div class="ve-doc-sheet-top-main">
              <div class="ve-doc-sheet-title">${esc(nombreCompleto)}</div>
            </div>
            <div id="emp-avatar-host"></div>
          </div>
          <div class="ve-doc-fields-grid">
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Legajo</label>
              <div class="ve-doc-field-ctrl"><input type="text" name="legajo" value="${esc(emp.legajo || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">${EMPLEADO_FIELD_LABELS.cuil}</label>
              <div class="ve-doc-field-ctrl"><input type="text" name="cuil" value="${esc(emp.cuil || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">${EMPLEADO_FIELD_LABELS.apellido}</label>
              <div class="ve-doc-field-ctrl"><input type="text" name="apellido" value="${esc(emp.apellido || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">${EMPLEADO_FIELD_LABELS.nombre} *</label>
              <div class="ve-doc-field-ctrl"><input type="text" name="nombre" value="${esc(emp.nombre || '')}" required /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">${EMPLEADO_FIELD_LABELS.fecha_ingreso}</label>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha_ingreso" value="${esc(emp.fecha_ingreso || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">${EMPLEADO_FIELD_LABELS.fecha_egreso}</label>
              <div class="ve-doc-field-ctrl"><input type="date" name="fecha_egreso" value="${esc(emp.fecha_egreso || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">${EMPLEADO_FIELD_LABELS.puesto}</label>
              <div class="ve-doc-field-ctrl"><input type="text" name="puesto" value="${esc(emp.puesto || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">${EMPLEADO_FIELD_LABELS.sector}</label>
              <div class="ve-doc-field-ctrl">
                <select name="sector">
                  ${['Producción', 'Administración', 'Comercial'].map(s => `<option value="${s}" ${emp.sector === s ? 'selected' : ''}>${s}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">${EMPLEADO_FIELD_LABELS.convenio_cct_id}</label>
              <div class="ve-doc-field-ctrl">
                <select name="convenio_cct_id" id="emp-convenio-sel">
                  <option value="">Sin convenio</option>
                  ${(conveniosCct || []).map(c => `<option value="${c.id}" ${Number(emp.convenio_cct_id) === Number(c.id) ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">${EMPLEADO_FIELD_LABELS.categoria_cct_id}</label>
              <div class="ve-doc-field-ctrl">
                <select name="categoria_cct_id" id="emp-categoria-sel"></select>
              </div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">${EMPLEADO_FIELD_LABELS.sueldo_basico}</label>
              <div class="ve-doc-field-ctrl"><input type="number" step="0.01" min="0" name="sueldo_basico" value="${Number(emp.sueldo_basico || 0)}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">${EMPLEADO_FIELD_LABELS.cbu}</label>
              <div class="ve-doc-field-ctrl"><input type="text" name="cbu" value="${esc(emp.cbu || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">${EMPLEADO_FIELD_LABELS.cuenta_sueldos_id}</label>
              <div class="ve-doc-field-ctrl">
                <select name="cuenta_sueldos_id">
                  <option value="">Por defecto del sector</option>
                  ${cuentasEgreso.map(c => `<option value="${c.id}" ${Number(emp.cuenta_sueldos_id) === Number(c.id) ? 'selected' : ''}>${esc(c.codigo)} · ${esc(c.nombre)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Cód. Modalidad AFIP</label>
              <div class="ve-doc-field-ctrl"><input type="text" name="modalidad_contrato_afip" value="${esc(emp.modalidad_contrato_afip || '008')}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Cód. Situación Revista</label>
              <div class="ve-doc-field-ctrl"><input type="text" name="situacion_revista_afip" value="${esc(emp.situacion_revista_afip || '01')}" /></div>
            </div>
            <div class="ve-doc-field ve-doc-field-full">
              <label class="ve-doc-field-label">Observaciones</label>
              <div class="ve-doc-field-ctrl"><textarea name="observaciones" rows="2">${esc(emp.observaciones || '')}</textarea></div>
            </div>
            <div class="ve-doc-field ve-doc-field-full">
              <label class="ve-doc-field-label">Notas de Legajo</label>
              <div class="ve-doc-field-ctrl"><textarea name="notas" rows="2">${esc(emp.notas || '')}</textarea></div>
            </div>
          </div>
          <div id="emp-custom-fields-host" class="mt-sm"></div>
          <div class="ve-doc-sheet-actions">
            <button type="submit" class="btn btn-primary">Guardar Cambios del Legajo</button>
          </div>
        </form>
      `,
        tabs: [
          {
            id: 'licencias',
            label: 'Vacaciones, Ausencias y Licencias',
            badge: licencias.length,
            html: `
              <div class="card">
                <div class="card-header">
                  <div>
                    <h2>Registro de Vacaciones, Ausencias y Licencias</h2>
                    <span class="muted text-sm">Las ausencias aprobadas sin goce de sueldo se descuentan automáticamente al generar la liquidación del período.</span>
                  </div>
                </div>
                <div id="emp-licencias-sheet"></div>
              </div>
            `,
          },
          {
            id: 'recibos',
            label: 'Liquidaciones y Recibos',
            badge: recibos.length,
            html: `
              <div class="card">
                <div class="card-header">
                  <h2>Historial de Recibos de Haberes</h2>
                </div>
                <div id="emp-recibos-table"></div>
              </div>
            `,
          },
          {
            id: 'contratos',
            label: 'Contratos Laborales',
            badge: contratos.length,
            html: `
              <div class="card">
                <div class="card-header">
                  <div>
                    <h2>Historial de Contratos</h2>
                    <span class="muted text-sm">Al activar un contrato Vigente, se sincroniza el básico, puesto y categoría del legajo.</span>
                  </div>
                  <button type="button" class="btn btn-sm btn-primary" id="btn-emp-new-contrato">+ Nuevo Contrato</button>
                </div>
                <div id="emp-contratos-table"></div>
              </div>
            `,
          },
        ],
      },
      meta: {
        entidadTipo: 'empleado',
        entidadId: emp.id,
        titulo: nombreCompleto,
        record: emp,
      },
      onAfterMount: () => {
        renderSpreadsheetTable(root.querySelector('#emp-licencias-sheet'), {
          rows: licencias,
          emptyText: 'Sin vacaciones, ausencias ni licencias registradas.',
          compact: true,
          defaultNewRow: () => ({
            tipo: TIPOS_AUSENCIA.VACACIONES,
            fecha_desde: new Date().toISOString().slice(0, 10),
            fecha_hasta: new Date().toISOString().slice(0, 10),
            dias: 1,
            con_goce: 1,
            estado: 'Aprobada',
            observaciones: '',
          }),
          onCreateRow: async ({ row }) => {
            if (!row.fecha_desde) return false;
            try {
              await api('/api/nomina/licencias', {
                method: 'POST',
                body: JSON.stringify({
                  ...row,
                  empleado_id: emp.id,
                  dias: Number(row.dias || 0),
                  con_goce: Number(row.con_goce) ? 1 : 0,
                }),
              });
              toast('Novedad / licencia registrada');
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
              toast('Registro eliminado');
              await draw();
            } catch (err) {
              toast(err.message, true);
            }
          },
          columns: [
            { key: 'tipo', label: 'Tipo', type: 'select', options: TIPOS_LICENCIA.map(v => ({ value: v, label: v })) },
            { key: 'periodo', label: 'Período', type: 'text', readOnly: true },
            { key: 'fecha_desde', label: 'Desde', type: 'date', render: r => fmtDate(r.fecha_desde) },
            { key: 'fecha_hasta', label: 'Hasta', type: 'date', render: r => fmtDate(r.fecha_hasta) },
            { key: 'dias', label: 'Días', type: 'number', align: 'right' },
            { key: 'con_goce', label: 'Con Goce', type: 'checkbox', align: 'center', getValue: r => (Number(r.con_goce) ? 1 : 0) },
            { key: 'estado', label: 'Estado', type: 'select', options: Object.values(ESTADOS_AUSENCIA).map(v => ({ value: v, label: v })) },
            { key: 'observaciones', label: 'Observaciones', type: 'text' },
          ],
        });

        renderDataTable(root.querySelector('#emp-contratos-table'), {
          rows: contratos,
          emptyText: 'No hay contratos registrados para este legajo.',
          columns: [
            { label: 'Tipo', render: r => `<strong>${esc(r.tipo_contrato)}</strong>` },
            { label: 'Inicio', render: r => fmtDate(r.fecha_inicio) },
            { label: 'Fin', render: r => r.fecha_fin ? fmtDate(r.fecha_fin) : '<span class="muted">-</span>' },
            { label: 'Puesto / Sector', render: r => `${esc(r.puesto || '-')} (${esc(r.sector || '')})` },
            { label: 'Hs/Sem', align: 'right', render: r => String(r.horas_semanales || 48) },
            { label: 'Básico', align: 'right', render: r => `<strong>${fmtMoney(r.sueldo_basico || 0)}</strong>` },
            { label: 'Estado', render: r => `<span class="badge ${r.estado === ESTADOS_CONTRATO.VIGENTE ? 'badge-ok' : 'badge-muted'}">${esc(r.estado)}</span>` },
          ],
          actions: [
            {
              label: 'Finalizar',
              className: 'btn btn-sm btn-danger',
              show: r => r.estado === ESTADOS_CONTRATO.VIGENTE,
              onClick: async (r) => {
                try {
                  await api(`/api/nomina/contratos/${r.id}/estado`, {
                    method: 'POST',
                    body: JSON.stringify({ estado: ESTADOS_CONTRATO.FINALIZADO }),
                  });
                  toast('Contrato finalizado');
                  await draw();
                } catch (err) { toast(err.message, true); }
              },
            },
          ],
        });

        root.querySelector('#btn-emp-new-contrato')?.addEventListener('click', () => {
          showFormModal({
            title: `Nuevo Contrato — ${nombreCompleto}`,
            submitText: 'Guardar Contrato',
            initialState: {
              tipo_contrato: TIPOS_CONTRATO_LCT.INDETERMINADO,
              fecha_inicio: new Date().toISOString().slice(0, 10),
              fecha_fin: '',
              horas_semanales: 48,
              sueldo_basico: Number(emp.sueldo_basico || 0),
              puesto: emp.puesto || '',
              sector: emp.sector || AREAS_EMPLEADO.PRODUCCION,
              categoria_cct_id: emp.categoria_cct_id ? String(emp.categoria_cct_id) : '',
              estado: ESTADOS_CONTRATO.VIGENTE,
            },
            fields: [
              { name: 'tipo_contrato', label: 'Tipo de Contrato *', help: 'Modalidad legal del contrato: indeterminado, plazo fijo, eventual, tiempo parcial o pasantía.', type: 'select', options: Object.values(TIPOS_CONTRATO_LCT).map(v => ({ value: v, label: v })) },
              { name: 'fecha_inicio', label: 'Fecha Inicio *', type: 'date', required: true },
              { name: 'fecha_fin', label: 'Fecha Fin (opcional)', type: 'date' },
              { name: 'horas_semanales', label: 'Horas Semanales', help: 'Jornada semanal pactada.', type: 'number', min: 1 },
              { name: 'sueldo_basico', label: 'Sueldo Básico Pactado *', help: 'Monto básico mensual pactado. La liquidación lo usa como base de cálculo.', type: 'number', min: 0, step: 0.01, required: true },
              { name: 'puesto', label: 'Puesto', type: 'text' },
              { name: 'sector', label: 'Sector', help: 'Sector de trabajo: se usa para devengar sueldos por sector en contabilidad.', type: 'select', options: Object.values(AREAS_EMPLEADO).map(v => ({ value: v, label: v })) },
              { name: 'categoria_cct_id', label: 'Categoría CCT', help: 'Categoría del convenio: el básico no puede quedar por debajo de la escala vigente.', type: 'select', options: [
                { value: '', label: 'Sin categoría' },
                ...(conveniosCct || []).flatMap(cv => (cv.categorias || []).map(ct => ({
                  value: String(ct.id),
                  label: `${cv.nombre} — ${ct.nombre}${ct.vigencia_desde ? ` (${ct.vigencia_desde})` : ''}`,
                }))),
              ] },
              { name: 'estado', label: 'Estado', type: 'select', options: Object.values(ESTADOS_CONTRATO).map(v => ({ value: v, label: v })) },
            ],
            onSubmit: async (vals) => {
              await api('/api/nomina/contratos', {
                method: 'POST',
                body: JSON.stringify({ ...vals, empleado_id: emp.id }),
              });
              toast('Contrato creado');
              await draw();
              return true;
            },
          });
        });

        renderDataTable(root.querySelector('#emp-recibos-table'), {
          rows: recibos,
          emptyText: 'Este empleado aún no tiene recibos liquidados.',
          columns: [
            { label: 'Liquidación', render: r => `<a href="/rrhh/liquidaciones/${r.liquidacion_id}" data-link class="link-primary">${esc(r.liquidacion_numero || '')}</a> <span class="muted">${esc(r.periodo)}</span>` },
            { label: 'Tipo', render: r => esc(r.tipo_liquidacion || 'Mensual') },
            { label: 'Estado', render: r => `<span class="badge ${r.liquidacion_estado === 'Confirmada' ? 'badge-ok' : 'badge-parcial'}">${esc(r.liquidacion_estado)}</span>` },
            { label: 'Días Trab.', align: 'right', render: r => String(r.dias_trabajados) },
            { label: 'Remunerativo', align: 'right', render: r => fmtMoney(r.total_remunerativo || 0) },
            { label: 'Deducciones', align: 'right', render: r => fmtMoney(r.total_descuentos || 0) },
            { label: 'Neto', align: 'right', render: r => `<strong>${fmtMoney(r.neto_a_pagar || 0)}</strong>` },
            {
              label: 'Recibo LCT',
              render: r => renderActionBtn({ icon: 'pdf', title: 'Imprimir Recibo PDF', attrs: { 'data-print-rec': r.id, 'data-liq-id': r.liquidacion_id } }),
            },
          ],
        });

        root.querySelectorAll('[data-print-rec]').forEach(btn => {
          btn.addEventListener('click', () => {
            openPdfFromGetEndpoint(`/api/print/recibo/${btn.dataset.liqId}/pdf?recibo_id=${btn.dataset.printRec}`);
          });
        });

        mountAvatarUploader(root.querySelector('#emp-avatar-host'), {
          currentUrl: empImagenUrl,
          fallbackText: nombreCompleto,
          onUploaded: (url) => { empImagenUrl = url; },
        });

        const getEmpCustomFields = renderCustomFieldsSection(
          root.querySelector('#emp-custom-fields-host'),
          empCfDefs,
          emp.custom_fields || {},
        );

        {
          const convSel = root.querySelector('#emp-convenio-sel');
          const catSel = root.querySelector('#emp-categoria-sel');
          const poblarCategorias = (convenioId, seleccionada = emp.categoria_cct_id) => {
            if (!catSel) return;
            const cats = convenioId
              ? ((conveniosCct || []).find(c => Number(c.id) === Number(convenioId))?.categorias || [])
              : [];
            catSel.innerHTML = `<option value="">Sin categoría</option>${cats.map(ct => `<option value="${ct.id}" ${Number(seleccionada) === Number(ct.id) ? 'selected' : ''}>${esc(ct.nombre)}${ct.vigencia_desde ? ` (${esc(ct.vigencia_desde)}…)` : ''}</option>`).join('')}`;
          };
          poblarCategorias(convSel?.value || '');
          convSel?.addEventListener('change', () => poblarCategorias(convSel.value, ''));
        }

        root.querySelector('#form-emp-detalle')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const payload = Object.fromEntries(fd.entries());
          payload.sueldo_basico = Number(payload.sueldo_basico || 0);
          payload.cuenta_sueldos_id = payload.cuenta_sueldos_id ? Number(payload.cuenta_sueldos_id) : null;
          payload.imagen_url = empImagenUrl || '';
          payload.custom_fields = getEmpCustomFields();
          try {
            await api(`/api/nomina/empleados/${emp.id}`, { method: 'PUT', body: JSON.stringify(payload) });
            toast('Legajo actualizado');
            await draw();
          } catch (err) {
            toast(err.message, true);
          }
        });
      },
    });
  };

  await draw();
}
