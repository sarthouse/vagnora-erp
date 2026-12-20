import { api, toast } from '../../../lib/api.js';
import {
  TIPOS_PLAN_CUENTA,
  TIPOS_AUSENCIA,
  ESTADOS_AUSENCIA,
  ESTADOS_CONTRATO,
  TIPOS_CONTRATO_LCT,
  AREAS_EMPLEADO,
  MODALIDADES_CONTRATACION_AFIP,
  SITUACIONES_REVISTA_AFIP,
  parseMontoAr,
  sincronizarFechasLicencia,
} from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtDate, renderActionBtn, mountAvatarUploader, linkSeguimientoEnvio, estadoBadge } from '../../../lib/format.js';
import { EMPLEADO_FIELD_LABELS } from '../empleadoFields.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { descargarDesdeApi } from '../../../lib/download.js';
import { navigate } from '../../../router.js';
import { mountCombobox } from '../../../lib/autocomplete.js';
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

  const esAlta = !empId || Number.isNaN(empId);

  const draw = async () => {
    const [det, planCuentas, empCfDefs, conveniosCct, contactosExistentes] = await Promise.all([
      esAlta ? Promise.resolve(null) : api(`/api/nomina/empleados/${empId}`).catch(() => null),
      api('/api/tesoreria/plan-cuentas').catch(() => []),
      fetchCustomFieldDefs('empleados'),
      api('/api/nomina/convenios').catch(() => []),
      esAlta ? api('/api/contactos?limit=500').catch(() => []) : Promise.resolve([]),
    ]);

    if (!esAlta && (!det || !det.empleado)) {
      mountViewSchema(root, {
        breadcrumb: { href: '/rrhh/empleados', label: 'Empleados' },
        title: 'Empleado no encontrado',
        kpis: [],
        sheet: { footerHtml: '<div class="empty-state">El legajo solicitado no existe.</div>' },
      });
      return;
    }

    const emp = esAlta ? {
      legajo: '', cuil: '', nombre: '', apellido: '', fecha_ingreso: new Date().toISOString().slice(0, 10),
      fecha_egreso: '', puesto: '', sector: 'Producción', convenio_cct_id: null, categoria_cct_id: null,
      sueldo_basico: 0, cbu: '', cuenta_sueldos_id: null, modalidad_contrato_afip: '008',
      situacion_revista_afip: '01', condicion_afip: '01', actividad_afip: '049', obra_social_codigo: '104309',
      observaciones: '', notas: '', activo: 1, contacto_id: null, imagen_url: '', custom_fields: {},
    } : det.empleado;
    const { licencias = [], recibos = [], contratos = [], comunicaciones = [] } = esAlta ? {} : det;
    const modoDiasEmp = (conveniosCct || []).find(c => Number(c.id) === Number(emp.convenio_cct_id))?.modo_dias_licencia || '';
    const corridosEmp = modoDiasEmp === 'corridos' ? true : (modoDiasEmp === 'habiles' ? false : undefined);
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

    const opcionesAfip = (catalogo, actual, pad) => {
      const actualNorm = String(actual || '').replace(/\D/g, '').padStart(pad, '0');
      const base = catalogo.map(o => `<option value="${o.codigo}" ${o.codigo === actualNorm ? 'selected' : ''}>${o.codigo} · ${esc(o.descripcion)}</option>`).join('');
      const extra = actualNorm && !catalogo.some(o => o.codigo === actualNorm)
        ? `<option value="${actualNorm}" selected>${actualNorm} · Código actual</option>`
        : '';
      return extra + base;
    };
    const modalidadOptionsHtml = opcionesAfip(MODALIDADES_CONTRATACION_AFIP, emp.modalidad_contrato_afip || '008', 3);
    const situacionOptionsHtml = opcionesAfip(SITUACIONES_REVISTA_AFIP, emp.situacion_revista_afip || '01', 2);

    mountViewSchema(root, {
      entity: 'empleados',
      breadcrumb: { href: '/rrhh/empleados', label: 'Padrón de Empleados' },
      title: esAlta ? 'Nuevo Empleado' : `${nombreCompleto}${emp.legajo ? ` (${emp.legajo})` : ''}`,
      subtitle: esAlta
        ? 'Completá los datos del legajo. Podés elegir un contacto existente para precargar nombre y CUIL; si no, su ficha persona se crea al guardar.'
        : `${emp.puesto || categoriaEmpNombre || 'Empleado'} · ${emp.sector} · CUIL: ${emp.cuil || 'Sin informar'} · Básico: ${fmtMoney(emp.sueldo_basico || 0)}`,
      badge: esAlta ? undefined : `<span class="badge ${Number(emp.activo) !== 0 ? 'badge-ok' : 'badge-muted'}">${Number(emp.activo) !== 0 ? 'Activo' : 'Inactivo'}</span>${emp.fecha_baja ? ` <span class="badge badge-warn">Baja ${esc(emp.fecha_baja)}${emp.motivo_baja ? ` · ${esc(emp.motivo_baja)}` : ''}</span>` : ''}`,
      statusbar: {
        actions: esAlta ? [
          { label: 'Crear Empleado', primary: true, onClick: () => root.querySelector('#form-emp-detalle')?.requestSubmit() },
        ] : [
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
            ${esAlta ? `
            <div class="ve-doc-field ve-doc-field-full">
              <label class="ve-doc-field-label">Contacto existente (opcional)</label>
              <div class="ve-doc-field-ctrl">
                <div id="emp-contacto-combo"></div>
                <input type="hidden" name="contacto_id" id="emp-contacto-id" value="" />
                <span class="muted text-sm" id="emp-contacto-hint">Si elegís uno, precarga nombre y CUIL y se vincula esa ficha.</span>
              </div>
            </div>` : ''}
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
              <label class="ve-doc-field-label">Examen médico vence</label>
              <div class="ve-doc-field-ctrl"><input type="date" name="examen_medico_vto" value="${esc(emp.examen_medico_vto || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Vencimiento de contrato</label>
              <div class="ve-doc-field-ctrl"><input type="date" name="vencimiento_contrato" value="${esc(emp.vencimiento_contrato || '')}" /></div>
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
              <label class="ve-doc-field-label">PIN de fichaje</label>
              <div class="ve-doc-field-ctrl"><input type="password" inputmode="numeric" name="pin" value="" placeholder="Dejar vacío para no cambiar" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Hora de entrada esperada</label>
              <div class="ve-doc-field-ctrl"><input type="time" name="hora_entrada_esperada" value="${esc(emp.hora_entrada_esperada || '')}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Tolerancia (minutos)</label>
              <div class="ve-doc-field-ctrl"><input type="number" min="0" step="1" name="tolerancia_minutos" value="${Number(emp.tolerancia_minutos ?? 10)}" /></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Modalidad de contratación</label>
              <div class="ve-doc-field-ctrl"><select name="modalidad_contrato_afip">${modalidadOptionsHtml}</select></div>
            </div>
            <div class="ve-doc-field">
              <label class="ve-doc-field-label">Situación de revista</label>
              <div class="ve-doc-field-ctrl"><select name="situacion_revista_afip">${situacionOptionsHtml}</select></div>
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
            <button type="submit" class="btn btn-primary">${esAlta ? 'Crear Empleado' : 'Guardar Cambios del Legajo'}</button>
            ${!esAlta && Number(emp.activo) !== 0 ? '<button type="button" class="btn btn-danger" id="btn-emp-baja">Dar de baja</button>' : ''}
            ${!esAlta && Number(emp.activo) === 0 ? '<button type="button" class="btn btn-secondary" id="btn-emp-reactivar">Reactivar</button>' : ''}
          </div>
        </form>
      `,
        tabs: esAlta ? [] : [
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
            id: 'comunicaciones',
            label: 'Comunicaciones / Telegramas',
            badge: comunicaciones.length,
            html: `
              <div class="card mb-md">
                <div class="card-header"><div><h2>Checklist de egreso</h2><span class="muted text-sm">Baja ARCA, pago de la liquidación final y certificado Art. 80 (30 días corridos desde la baja).</span></div></div>
                <div class="card-body">
                  <div class="form-grid">
                    <label><span>Fecha de baja ARCA</span><input type="date" id="chk-fecha-arca" value="${esc(emp.fecha_baja_arca || '')}" /></label>
                    <label><span>Nro. de constancia de baja ARCA</span><input type="text" id="chk-constancia" value="${esc(emp.constancia_baja_arca || '')}" /></label>
                    <label><span>Certificado Art. 80 entregado el</span><input type="date" id="chk-art80" value="${esc(emp.art80_entregado_en || '')}" /></label>
                  </div>
                  <div class="actions mt-md">
                    ${renderActionBtn({ icon: 'check', title: 'Guardar checklist', className: 'btn-sm btn-primary', attrs: { id: 'btn-emp-checklist' } })}
                    ${emp.fecha_baja ? `<span class="badge badge-warn">Baja ${esc(emp.fecha_baja)}${emp.motivo_baja ? ` · ${esc(emp.motivo_baja)}` : ''}</span>` : '<span class="badge badge-muted">Sin baja registrada</span>'}
                  </div>
                </div>
              </div>
              <div class="card">
                <div class="card-header">
                  <div><h2>Telegramas y cartas documento</h2><span class="muted text-sm">Respaldo de renuncias, despidos, preavisos e intimaciones con seguimiento postal.</span></div>
                  <button type="button" class="btn btn-sm btn-primary" id="btn-emp-new-comunicacion">+ Nueva comunicación</button>
                </div>
                <div id="emp-comunicaciones-table"></div>
              </div>
            `,
          },
          {
            id: 'fichajes',
            label: 'Fichajes',
            html: `
              <div class="card">
                <div class="card-header">
                  <div><h2>Fichajes y horas trabajadas</h2><span class="muted text-sm">Entradas, salidas y pausas registradas desde el portal o por RRHH.</span></div>
                  <button type="button" class="btn btn-sm btn-primary" id="btn-emp-fichar">+ Fichar entrada</button>
                  <button type="button" class="btn btn-sm" id="btn-emp-control-pdf">Control horario PDF</button>
                  <button type="button" class="btn btn-sm" id="btn-emp-control-csv">Control horario CSV</button>
                </div>
                <p class="muted text-sm" id="emp-fichajes-resumen"></p>
                <div id="emp-fichajes-table"></div>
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
      meta: esAlta ? undefined : {
        entidadTipo: 'empleado',
        entidadId: emp.id,
        titulo: nombreCompleto,
        record: emp,
      },
      onAfterMount: () => {
        const dibujarComunicaciones = () => {
          renderDataTable(root.querySelector('#emp-comunicaciones-table'), {
            rows: comunicaciones,
            emptyText: 'Sin comunicaciones registradas.',
            columns: [
              { label: 'Tipo', render: (c) => esc(c.tipo || '—') },
              { label: 'Dirección', render: (c) => estadoBadge(c.direccion) },
              { label: 'Pieza / Tracking', render: (c) => {
                const seg = linkSeguimientoEnvio({ codigo_seguimiento: c.numero_pieza, proveedor_envio: c.proveedor_postal });
                return seg.url ? `<a href="${esc(seg.url)}" target="_blank" rel="noopener">${esc(c.numero_pieza)}</a>` : esc(c.numero_pieza || '—');
              } },
              { label: 'Envío', render: (c) => (c.fecha_envio ? fmtDate(c.fecha_envio) : '-') },
              { label: 'Recepción', render: (c) => (c.fecha_recepcion ? fmtDate(c.fecha_recepcion) : '-') },
              { label: 'Efecto', render: (c) => (c.fecha_efecto ? fmtDate(c.fecha_efecto) : '-') },
              { label: 'Resumen', render: (c) => esc(c.resumen || c.adjunto_nombre || '—') },
              {
                label: '', align: 'right',
                render: (c) => c.tipo === 'telegrama_renuncia' && c.direccion === 'recibido'
                  ? `<button type="button" class="btn btn-sm" data-como-baja="${c.id}">Usar como fecha de baja</button>` : '',
              },
            ],
          });
          root.querySelectorAll('[data-como-baja]').forEach(btn => btn.addEventListener('click', async () => {
            const c = (comunicaciones || []).find(x => String(x.id) === btn.dataset.comoBaja);
            const fecha = c?.fecha_recepcion || c?.fecha_efecto || c?.fecha_envio || '';
            if (!fecha) { toast('La comunicación no tiene fecha para usar como baja.', true); return; }
            try {
              await api(`/api/nomina/empleados/${emp.id}/baja`, { method: 'POST', body: { fecha_baja: fecha, motivo_baja: 'renuncia' } });
              toast('Baja registrada desde el telegrama de renuncia');
              await draw();
            } catch (err) { toast(err.message, true); }
          }));
        };
        dibujarComunicaciones();
        const dibujarFichajes = async () => {
          const data = await api(`/api/nomina/empleados/${emp.id}/fichajes`).catch(() => null);
          const resumenEl = root.querySelector('#emp-fichajes-resumen');
          if (resumenEl && data?.resumen?.length) {
            resumenEl.textContent = 'Horas por día: ' + data.resumen.map((r) => `${r.fecha}: ${r.horas_trabajadas} h`).join(' · ');
          }
          renderDataTable(root.querySelector('#emp-fichajes-table'), {
            rows: data?.fichajes || [],
            emptyText: 'Sin fichajes en este período.',
            columns: [
              { label: 'Fecha y hora', render: (f) => (f.fecha_hora ? fmtDate(f.fecha_hora) : '-') },
              { label: 'Tipo', render: (f) => estadoBadge(f.tipo) },
              { label: 'Origen', render: (f) => esc(f.origen || '—') },
              { label: 'Notas', render: (f) => esc(f.notas || '—') },
            ],
          });
        };
        dibujarFichajes();
        root.querySelector('#btn-emp-control-pdf')?.addEventListener('click', () => {
          openPdfFromGetEndpoint(`/api/print/control-horario/pdf?empleado_id=${emp.id}`);
        });
        root.querySelector('#btn-emp-control-csv')?.addEventListener('click', async () => {
          try {
            await descargarDesdeApi(`/api/nomina/control-horario/csv?empleado_id=${emp.id}`, `control-horario-${emp.legajo || emp.id}.csv`);
          } catch (err) { toast(err.message, true); }
        });
        root.querySelector('#btn-emp-fichar')?.addEventListener('click', async () => {
          const vals = await showFormModal({
            title: 'Registrar fichaje',
            submitText: 'Fichar',
            fields: [
              { name: 'tipo', label: 'Tipo', type: 'select', required: true, value: 'entrada', options: [
                { value: 'entrada', label: 'Entrada' }, { value: 'salida', label: 'Salida' },
                { value: 'pausa_inicio', label: 'Inicio de pausa' }, { value: 'pausa_fin', label: 'Fin de pausa' },
              ] },
              { name: 'fecha_hora', label: 'Fecha y hora', type: 'datetime-local', value: new Date().toISOString().slice(0, 16) },
              { name: 'notas', label: 'Notas' },
            ],
          });
          if (!vals) return;
          try {
            await api(`/api/nomina/empleados/${emp.id}/fichajes`, { method: 'POST', body: { tipo: vals.tipo, fecha_hora: vals.fecha_hora ? `${vals.fecha_hora}:00` : undefined, notas: vals.notas || '' } });
            toast('Fichaje registrado');
            await dibujarFichajes();
          } catch (err) { toast(err.message, true); }
        });
        root.querySelector('#btn-emp-checklist')?.addEventListener('click', async () => {
          try {
            await api(`/api/nomina/empleados/${emp.id}/checklist-egreso`, {
              method: 'POST',
              body: {
                fecha_baja_arca: root.querySelector('#chk-fecha-arca')?.value || '',
                constancia_baja_arca: root.querySelector('#chk-constancia')?.value || '',
                art80_entregado_en: root.querySelector('#chk-art80')?.value || '',
              },
            });
            toast('Checklist de egreso actualizado');
            await draw();
          } catch (err) { toast(err.message, true); }
        });
        root.querySelector('#btn-emp-new-comunicacion')?.addEventListener('click', async () => {
          const vals = await showFormModal({
            title: 'Nueva comunicación',
            submitText: 'Guardar comunicación',
            fields: [
              { name: 'tipo', label: 'Tipo', type: 'select', required: true, value: 'telegrama_renuncia', options: [
                { value: 'telegrama_renuncia', label: 'Telegrama de renuncia' },
                { value: 'cd_despido', label: 'Carta documento de despido' },
                { value: 'cd_preaviso', label: 'Carta documento de preaviso' },
                { value: 'cd_intimacion', label: 'Carta documento de intimación' },
                { value: 'apercibimiento', label: 'Apercibimiento' },
                { value: 'otro', label: 'Otro' },
              ] },
              { name: 'direccion', label: 'Dirección', type: 'select', value: 'recibido', options: [
                { value: 'recibido', label: 'Recibido' },
                { value: 'enviado', label: 'Enviado' },
              ] },
              { name: 'numero_pieza', label: 'Nro. de pieza postal' },
              { name: 'proveedor_postal', label: 'Proveedor postal', type: 'select', value: 'correo_argentino', options: [
                { value: 'correo_argentino', label: 'Correo Argentino' },
                { value: 'andreani', label: 'Andreani' },
                { value: 'oca', label: 'OCA' },
                { value: 'otro', label: 'Otro' },
              ] },
              { name: 'fecha_envio', label: 'Fecha de envío', type: 'date' },
              { name: 'fecha_recepcion', label: 'Fecha de recepción', type: 'date' },
              { name: 'fecha_efecto', label: 'Fecha de efecto', type: 'date' },
              { name: 'resumen', label: 'Resumen', type: 'textarea', full: true },
              { name: 'adjunto_nombre', label: 'Adjunto (nombre del archivo escaneado)', full: true },
            ],
          });
          if (!vals) return;
          try {
            await api(`/api/nomina/empleados/${emp.id}/comunicaciones`, { method: 'POST', body: vals });
            toast('Comunicación registrada');
            await draw();
          } catch (err) { toast(err.message, true); }
        });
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
            estado: ESTADOS_AUSENCIA.PENDIENTE,
            observaciones: '',
          }),
          onCreateRow: async ({ row }) => {
            if (!row.fecha_desde) return false;
            sincronizarFechasLicencia(row, (Number(row.dias) > 1 && row.fecha_hasta <= row.fecha_desde) ? 'dias' : 'fecha_hasta', { corridos: corridosEmp });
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
            sincronizarFechasLicencia(row, key, { corridos: corridosEmp });
            try {
              const patchLic = {
                [key]: ['con_goce'].includes(key) ? (Number(value) ? 1 : 0) : (key === 'dias' ? Number(value) : value),
              };
              if (['dias', 'fecha_desde', 'fecha_hasta', 'tipo'].includes(key)) {
                Object.assign(patchLic, { dias: row.dias, fecha_desde: row.fecha_desde, fecha_hasta: row.fecha_hasta, tipo: row.tipo });
              }
              await api(`/api/nomina/licencias/${row.id}`, {
                method: 'PUT',
                body: JSON.stringify(patchLic),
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
            { key: 'certificado_numero', label: 'Certificado N.º (salud/ART)', type: 'text' },
            { key: 'institucion_medica', label: 'Institución médica', type: 'text' },
            { key: 'fecha_alta_medica', label: 'Alta médica', type: 'date' },
            { key: 'numero_siniestro_art', label: 'Siniestro ART', type: 'text' },
            { key: 'reintegro_art', label: 'Reintegro ART', type: 'checkbox' },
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

        root.querySelector('#btn-emp-baja')?.addEventListener('click', async () => {
          const vals = await showFormModal({
            title: 'Dar de baja al empleado',
            submitText: 'Confirmar baja',
            fields: [
              { name: 'fecha_baja', label: 'Fecha de baja *', type: 'date', required: true, value: new Date().toISOString().slice(0, 10) },
              { name: 'motivo_baja', label: 'Motivo', type: 'select', required: true, value: 'renuncia', options: [
                { value: 'renuncia', label: 'Renuncia' },
                { value: 'despido_sin_causa', label: 'Despido sin causa' },
                { value: 'despido_con_causa', label: 'Despido con causa' },
                { value: 'mutuo_acuerdo', label: 'Mutuo acuerdo' },
                { value: 'jubilacion', label: 'Jubilación' },
                { value: 'fallecimiento', label: 'Fallecimiento' },
              ] },
            ],
          });
          if (!vals) return;
          try {
            await api(`/api/nomina/empleados/${emp.id}/baja`, { method: 'POST', body: vals });
            toast('Empleado dado de baja');
            await draw();
          } catch (err) { toast(err.message, true); }
        });
        root.querySelector('#btn-emp-reactivar')?.addEventListener('click', async () => {
          try {
            await api(`/api/nomina/empleados/${emp.id}/reactivar`, { method: 'POST', body: {} });
            toast('Empleado reactivado');
            await draw();
          } catch (err) { toast(err.message, true); }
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

        if (!esAlta) {
          mountAvatarUploader(root.querySelector('#emp-avatar-host'), {
            currentUrl: empImagenUrl,
            fallbackText: nombreCompleto,
            onUploaded: (url) => { empImagenUrl = url; },
          });
        }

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

        if (esAlta) {
          mountCombobox(root.querySelector('#emp-contacto-combo'), {
            name: 'contacto_existente',
            value: '',
            placeholder: 'Buscar por nombre, CUIL o email...',
            items: (contactosExistentes || []).map(c => ({
              value: String(c.id),
              label: c.nombre || '',
              sublabel: [c.cuit ? `${c.tipo_documento || ''} ${c.cuit}`.trim() : '', c.email || ''].filter(Boolean).join(' · '),
              raw: c,
            })),
            onSelect: (it) => {
              const hidden = root.querySelector('#emp-contacto-id');
              const hint = root.querySelector('#emp-contacto-hint');
              if (!it?.raw) {
                if (hidden) hidden.value = '';
                if (hint) hint.textContent = 'Si elegís uno, precarga nombre y CUIL y se vincula esa ficha.';
                return;
              }
              const raw = it.raw;
              if (hidden) hidden.value = String(raw.id);
              const nombreInp = root.querySelector('#form-emp-detalle input[name="nombre"]');
              const apellidoInp = root.querySelector('#form-emp-detalle input[name="apellido"]');
              const cuilInp = root.querySelector('#form-emp-detalle input[name="cuil"]');
              const partes = String(raw.nombre || '').trim().split(/\s+/).filter(Boolean);
              if (apellidoInp && !apellidoInp.value && partes.length > 1) {
                apellidoInp.value = partes[partes.length - 1];
                if (nombreInp) nombreInp.value = partes.slice(0, -1).join(' ');
              } else if (nombreInp && !nombreInp.value) {
                nombreInp.value = raw.nombre || '';
              }
              if (cuilInp && String(raw.cuit || '').replace(/\D/g, '').length === 11) {
                cuilInp.value = raw.cuit;
              }
              if (hint) hint.textContent = `Se vincula la ficha de ${raw.nombre || 'este contacto'}.`;
            },
          });
        }

        root.querySelector('#form-emp-detalle')?.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const payload = Object.fromEntries(fd.entries());
          payload.sueldo_basico = Math.max(0, parseMontoAr(payload.sueldo_basico));
          if (String(payload.cbu || '').trim() && String(payload.cbu).replace(/\D/g, '').length !== 22) {
            toast('El CBU debe tener exactamente 22 dígitos.', true);
            return;
          }
          payload.cuenta_sueldos_id = payload.cuenta_sueldos_id ? Number(payload.cuenta_sueldos_id) : null;
          if (!String(payload.pin || '').trim()) delete payload.pin;
          if (payload.tolerancia_minutos !== undefined && payload.tolerancia_minutos !== '') payload.tolerancia_minutos = Math.max(0, Math.round(Number(payload.tolerancia_minutos) || 0));
          payload.imagen_url = empImagenUrl || '';
          payload.custom_fields = getEmpCustomFields();
          try {
            if (esAlta) {
              const res = await api('/api/nomina/empleados', { method: 'POST', body: JSON.stringify(payload) });
              toast('Empleado creado');
              navigate(res?.id ? `/rrhh/empleados/${res.id}` : '/rrhh/empleados');
              return;
            }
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
