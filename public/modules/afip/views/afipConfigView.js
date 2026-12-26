import { api, toast } from '../../../lib/api.js';
import { ENTORNOS_AFIP, TIPOS_IMPUESTO } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney } from '../../../lib/format.js';
import { mountFileDropzone } from '../../../lib/avatarUploader.js';
import { mountViewSchema, renderSpreadsheetTable, renderDataTable, showConfirmModal, showAlertModal } from '../../../lib/engine/index.js';

let activeAfipTab = 'pv';

function renderCaiEstadoBadge(row) {
  if (!row || row.__isNew) return '<span class="badge">Nuevo</span>';
  const vto = String(row.fecha_vencimiento || '').slice(0, 10);
  if (!vto) return '<span class="badge">Sin fecha</span>';
  const today = new Date().toISOString().slice(0, 10);
  if (vto < today) return '<span class="badge badge-danger">Vencido</span>';
  const diffDays = Math.ceil((Date.parse(`${vto}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  if (diffDays <= 30) return '<span class="badge badge-warn">Por vencer</span>';
  return '<span class="badge badge-ok">Vigente</span>';
}

export async function renderAfipConfigView() {
  const root = document.getElementById('app-view');
  const [puntosVenta, afip, ubicaciones, cais, tiposComprobante, empresa, vencimientosAfip, recibidosPendientes] = await Promise.all([
    api('/api/puntos-venta').catch(() => []),
    api('/api/afip/estado').catch(() => ({})),
    api('/api/ubicaciones').catch(() => []),
    api('/api/config/puntos-venta/cais').catch(() => []),
    api('/api/config/tipos-comprobante?activo=1').catch(() => []),
    api('/api/empresa').catch(() => ({})),
    api('/api/afip/vencimientos?dias=90').catch(() => []),
    api('/api/afip/comprobantes-recibidos?estado=pendiente').catch(() => []),
  ]);

  const ubicacionesActivas = (ubicaciones || []).filter(u => Number(u.activa ?? u.activo ?? 1) === 1);
  const pvList = puntosVenta || [];
  const pvOptions = pvList.map(p => ({
    value: String(p.id),
    label: `${String(p.numero || 1).padStart(4, '0')} - ${p.nombre || 'Punto de Venta'}`,
  }));
  const defaultPvId = String((pvList.find(p => Number(p.es_default) === 1) || pvList[0])?.id || '');
  const tipoCbteMap = new Map([['REM-R', { value: 'REM-R', label: 'REM-R · 091 Remito R' }]]);
  for (const t of (tiposComprobante || [])) {
    if (!t?.code) continue;
    const cod = t.codigo_afip ? `${t.codigo_afip} ` : '';
    tipoCbteMap.set(t.code, { value: t.code, label: `${t.code} · ${cod}${t.nombre || t.label || t.code}` });
  }
  const tipoCbteOptions = Array.from(tipoCbteMap.values());
  const state = {
    entorno: afip?.entorno || ENTORNOS_AFIP.HOMOLOGACION,
    config_issues: afip?.config_issues || [],
    cert_vencido: Boolean(afip?.cert_vencido),
    cert_vence_en_dias: afip?.cert_vence_en_dias ?? null,
    cn: 'vagnora',
    tiene_crt: afip?.tiene_crt ? 'Cargado' : 'Pendiente',
    tiene_key: afip?.tiene_key ? 'Generada (RSA 2048)' : 'No generada',
  };
  let pendingCrtPem = '';

  const empLabel = empresa?.nombre_fantasia || empresa?.razon_social || 'Empresa activa';
  const empCuit = empresa?.cuit ? ` (CUIT ${empresa.cuit})` : '';

  const draw = () => {
    mountViewSchema(root, {
      entity: 'afip_config',
      title: 'Facturación Electrónica (ARCA)',
      subtitle: `${empLabel}${empCuit} · Puntos de venta, autorizaciones CAI, CSR y certificados X.509 para WSFEv1.`,
      badge: {
        text: afip?.tiene_crt ? 'Certificado Activo' : 'Sin Certificado',
        className: afip?.tiene_crt ? 'badge-ok' : 'badge-warn',
      },
      statusbar: {
        actions: [
          {
            label: 'Generar Clave y CSR',
            onClick: async () => {
              if (afip?.tiene_key && !(await showConfirmModal('Ya existe una clave privada guardada. ¿Generar una nueva clave y CSR?'))) return;
              try {
                await api('/api/afip/generar-keys', { method: 'POST', body: JSON.stringify({ cn: state.cn || 'vagnora' }) });
                toast('Clave RSA 2048 y CSR generados correctamente');
                await renderAfipConfigView();
              } catch (err) { toast(err.message, true); }
            },
          },
          ...(afip?.tiene_csr ? [{
            label: 'Descargar CSR',
            onClick: () => { window.location.href = '/api/afip/csr/download'; },
          }] : []),
          ...(afip?.tiene_crt ? [{
            label: 'Descargar Certificado',
            onClick: () => { window.location.href = '/api/afip/crt/download'; },
          }] : []),
          {
            label: 'Probar WSFEv1',
            primary: true,
            onClick: async () => {
              try {
                const res = await api('/api/afip/test-wsfe', { method: 'POST', body: '{}' });
                toast(res?.mensaje || 'Conexión WSAA/WSFEv1 exitosa');
              } catch (err) { toast(err.message, true); }
            },
          },
          {
            label: 'Verificar parámetros AFIP',
            onClick: async () => {
              try {
                const [res, impuestos] = await Promise.all([
                  api('/api/afip/parametros/verificar'),
                  api('/api/impuestos').catch(() => []),
                ]);
                const oficialesTrib = new Set((res.tributos || []).map(t => Number(t.id)));
                const sinTributo = (impuestos || []).filter(i => i.tipo !== TIPOS_IMPUESTO.IVA && !i.tributo_afip_id).map(i => i.nombre);
                const fueraDeTabla = (impuestos || []).filter(i => i.tributo_afip_id && oficialesTrib.size && !oficialesTrib.has(Number(i.tributo_afip_id))).map(i => `${i.nombre} (${i.tributo_afip_id})`);
                const partes = [
                  `Entorno ${res.entorno || '-'}`,
                  `Tributos oficiales ${(res.tributos || []).length}`,
                  `Alícuotas de IVA oficiales ${(res.ivas || []).length}`,
                ];
                if (sinTributo.length) partes.push(`Sin tributo AFIP cargado: ${sinTributo.join(', ')}`);
                if (fueraDeTabla.length) partes.push(`Fuera de la tabla oficial: ${fueraDeTabla.join(', ')}`);
                if ((res.errores || []).length) partes.push(`Errores: ${res.errores.join(' · ')}`);
                await showAlertModal(partes.join(' · '), { title: 'Parámetros AFIP verificados' });
              } catch (err) { toast(err.message, true); }
            },
          },
        ],
      },
      kpis: [],
      state,
      defaultTab: activeAfipTab,
      sheet: {
        tabs: [
          {
            id: 'pv',
            label: 'Puntos de Venta',
            badge: (puntosVenta || []).length,
            onMount: (panelEl) => {
              panelEl.innerHTML = `
                <div class="card mb-md">
                  <h3 class="ve-doc-sheet-title mb-sm">Puntos de Venta</h3>
                  <div id="afip-pv-sheet"></div>
                </div>
                <div class="card">
                  <h3 class="ve-doc-sheet-title mb-sm">Autorizaciones CAI por Punto de Venta y Comprobante</h3>
                  <div id="afip-pv-cais-sheet"></div>
                </div>
              `;
              renderSpreadsheetTable(panelEl.querySelector('#afip-pv-sheet'), {
                rows: pvList,
                emptyText: 'No hay puntos de venta configurados.',
                defaultNewRow: () => ({
                  numero: pvList.reduce((m, p) => Math.max(m, Number(p.numero || 0)), 0) + 1,
                  nombre: 'Nuevo Punto de Venta',
                  ubicacion_id: '',
                  es_electronica: 1,
                  es_default: 0,
                  activo: 1,
                }),
                onCreateRow: async ({ row }) => {
                  try {
                    const res = await api('/api/puntos-venta', {
                      method: 'POST',
                      body: JSON.stringify({
                        numero: Number(row.numero),
                        nombre: row.nombre,
                        ubicacion_id: row.ubicacion_id ? Number(row.ubicacion_id) : null,
                        es_electronica: Boolean(row.es_electronica),
                        es_default: Boolean(row.es_default),
                        activo: row.activo !== undefined ? Boolean(row.activo) : true,
                      }),
                    });
                    row.id = res?.id;
                    toast('Punto de venta creado');
                    await renderAfipConfigView();
                  } catch (err) {
                    toast(err.message, true);
                    await renderAfipConfigView();
                  }
                },
                onDeleteRow: async (row) => {
                  const target = row?.row || row;
                  if (!target?.id) return;
                  if (!(await showConfirmModal(`¿Eliminar punto de venta ${String(target.numero).padStart(4, '0')}?`))) return;
                  try {
                    await api(`/api/puntos-venta/${target.id}`, { method: 'DELETE' });
                    toast('Punto de venta eliminado');
                    await renderAfipConfigView();
                  } catch (err) { toast(err.message, true); }
                },
                columns: [
                  { key: 'numero', label: 'Número', type: 'number', width: '90px', min: 1, max: 9999, editable: true },
                  { key: 'nombre', label: 'Nombre', type: 'text', editable: true },
                  {
                    key: 'ubicacion_id',
                    label: 'Depósito Default',
                    type: 'select',
                    width: '200px',
                    editable: true,
                    options: [
                      { value: '', label: '-- Sin asignar --' },
                      ...ubicacionesActivas.map(u => ({ value: String(u.id), label: `${u.codigo} · ${u.nombre}` })),
                    ],
                  },
                  { key: 'es_electronica', label: 'Electrónica', type: 'checkbox', width: '95px', align: 'center', editable: true },
                  { key: 'es_default', label: 'Default', type: 'checkbox', width: '80px', align: 'center', editable: true },
                  { key: 'activo', label: 'Activo', type: 'checkbox', width: '80px', align: 'center', editable: true },
                ],
                onCellChange: async ({ row, key, value }) => {
                  if (!row.id) return;
                  try {
                    const payload = {
                      [key]: (key === 'es_electronica' || key === 'es_default' || key === 'activo')
                        ? Boolean(value)
                        : (key === 'ubicacion_id' ? (value ? Number(value) : null) : (key === 'numero' ? Number(value) : value)),
                    };
                    await api(`/api/puntos-venta/${row.id}`, { method: 'PUT', body: JSON.stringify(payload) });
                    toast('Punto de venta actualizado');
                    // Al marcar un Default, el servidor desmarca los demás:
                    // se repinta la grilla para que no queden dos «Sí» visibles.
                    if (key === 'es_default') await renderAfipConfigView();
                  } catch (err) {
                    toast(err.message, true);
                    await renderAfipConfigView();
                  }
                },
              });

              const caisRows = (cais || []).map(c => ({
                ...c,
                punto_venta_id: String(c.punto_venta_id || ''),
              }));
              renderSpreadsheetTable(panelEl.querySelector('#afip-pv-cais-sheet'), {
                rows: caisRows,
                emptyText: 'No hay autorizaciones CAI registradas.',
                defaultNewRow: () => ({
                  punto_venta_id: defaultPvId,
                  tipo_comprobante_code: 'REM-R',
                  cai: '',
                  fecha_vencimiento: new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10),
                  numero_desde: 1,
                  numero_hasta: 99999999,
                  activo: 1,
                }),
                onCreateRow: async ({ row }) => {
                  try {
                    const res = await api('/api/config/puntos-venta/cais', {
                      method: 'POST',
                      body: JSON.stringify({
                        punto_venta_id: Number(row.punto_venta_id),
                        tipo_comprobante_code: row.tipo_comprobante_code || 'REM-R',
                        cai: String(row.cai || '').trim(),
                        fecha_vencimiento: row.fecha_vencimiento,
                        numero_desde: Number(row.numero_desde || 1),
                        numero_hasta: Number(row.numero_hasta || 99999999),
                        activo: row.activo !== undefined ? Boolean(row.activo) : true,
                      }),
                    });
                    row.id = res?.id;
                    toast('CAI registrado');
                    await renderAfipConfigView();
                  } catch (err) {
                    toast(err.message, true);
                    await renderAfipConfigView();
                  }
                },
                onDeleteRow: async (row) => {
                  const target = row?.row || row;
                  if (!target?.id) return;
                  if (!(await showConfirmModal(`¿Eliminar CAI ${target.cai} (${target.tipo_comprobante_code})?`))) return;
                  try {
                    await api(`/api/config/puntos-venta/cais/${target.id}`, { method: 'DELETE' });
                    toast('CAI eliminado');
                    await renderAfipConfigView();
                  } catch (err) { toast(err.message, true); }
                },
                columns: [
                  {
                    key: 'punto_venta_id',
                    label: 'Punto de Venta',
                    type: 'select',
                    width: '185px',
                    editable: true,
                    options: pvOptions,
                  },
                  {
                    key: 'tipo_comprobante_code',
                    label: 'Tipo Comprobante',
                    type: 'select',
                    width: '210px',
                    editable: true,
                    options: tipoCbteOptions,
                  },
                  { key: 'cai', label: 'N.º CAI', type: 'text', width: '145px', editable: true },
                  { key: 'fecha_vencimiento', label: 'Vencimiento', type: 'date', width: '130px', editable: true },
                  { key: 'numero_desde', label: 'Desde N.º', type: 'number', width: '95px', min: 1, editable: true },
                  { key: 'numero_hasta', label: 'Hasta N.º', type: 'number', width: '105px', min: 1, editable: true },
                  {
                    key: 'estado',
                    label: 'Estado',
                    width: '105px',
                    align: 'center',
                    editable: false,
                    render: renderCaiEstadoBadge,
                  },
                  { key: 'activo', label: 'Activo', type: 'checkbox', width: '75px', align: 'center', editable: true },
                ],
                onCellChange: async ({ row, key, value }) => {
                  if (!row.id) return;
                  try {
                    const payload = {
                      [key]: key === 'activo'
                        ? Boolean(value)
                        : (key === 'punto_venta_id' || key === 'numero_desde' || key === 'numero_hasta')
                          ? Number(value)
                          : value,
                    };
                    await api(`/api/config/puntos-venta/cais/${row.id}`, { method: 'PUT', body: JSON.stringify(payload) });
                    toast('CAI actualizado');
                    if (key === 'fecha_vencimiento') await renderAfipConfigView();
                  } catch (err) {
                    toast(err.message, true);
                    await renderAfipConfigView();
                  }
                },
              });
            },
          },
          {
            id: 'certificados',
            label: 'Certificados X.509 / WSFEv1',
            onMount: (panelEl) => {
              panelEl.innerHTML = `
                <div class="ve-doc-sheet mb-md">
                  <h2 class="ve-doc-sheet-title">Certificado Digital y Entorno ARCA</h2>
                  ${(state.config_issues?.length || state.cert_vencido || (state.cert_vence_en_dias !== null && state.cert_vence_en_dias !== undefined && state.cert_vence_en_dias < 30) || state.entorno === ENTORNOS_AFIP.HOMOLOGACION) ? `
                  <div class="actions mb-md">
                    ${state.config_issues?.length ? `<span class="badge badge-warn">Falta configurar: ${esc(state.config_issues.join(', '))}</span>` : ''}
                    ${state.cert_vencido ? '<span class="badge badge-danger">Certificado vencido</span>' : (state.cert_vence_en_dias !== null && state.cert_vence_en_dias !== undefined && state.cert_vence_en_dias < 30 ? `<span class="badge badge-danger">El certificado vence en ${esc(state.cert_vence_en_dias)} días</span>` : '')}
                    ${state.entorno === ENTORNOS_AFIP.HOMOLOGACION ? '<span class="badge">Homologación: los comprobantes de prueba no tienen validez fiscal</span>' : ''}
                  </div>` : ''}
                  ${(vencimientosAfip || []).length ? `
                  <div class="actions mb-md">
                    ${vencimientosAfip.map(v => `<span class="badge ${v.estado === 'vencido' || v.estado === 'sin_configurar' ? 'badge-danger' : v.estado === 'por_vencer' ? 'badge-warn' : ''}">${esc(v.descripcion)}${v.fecha_vencimiento ? ` · vence ${esc(v.fecha_vencimiento)}` : ''}${v.dias_restantes !== null && v.dias_restantes !== undefined ? ` (${esc(v.dias_restantes)} días)` : ''}</span>`).join('')}
                  </div>` : ''}
                  <div class="ve-doc-fields-grid">
                    <div class="ve-doc-field">
                      <label class="ve-doc-field-label" for="afip-entorno-sel">Entorno ARCA</label>
                      <div class="ve-doc-field-ctrl">
                        <select id="afip-entorno-sel">
                          <option value="homologacion" ${state.entorno === ENTORNOS_AFIP.HOMOLOGACION ? 'selected' : ''}>Homologación (Pruebas)</option>
                          <option value="produccion" ${state.entorno === ENTORNOS_AFIP.PRODUCCION ? 'selected' : ''}>Producción</option>
                        </select>
                      </div>
                    </div>
                    <div class="ve-doc-field ve-doc-field-full">
                      <span class="ve-doc-field-label">Clientes de WooCommerce</span>
                      <div class="ve-doc-field-ctrl">
                        <label class="switch-field">
                          <input type="checkbox" id="afip-validar-padron" ${Number(empresa?.validar_padron_afip) ? 'checked' : ''} />
                          <span>Validar el CUIT en el padrón ARCA al importar <span class="muted">(el DNI siempre queda como Consumidor Final; requiere certificado)</span></span>
                        </label>
                      </div>
                    </div>
                    <div class="ve-doc-field">
                      <label class="ve-doc-field-label" for="afip-cn-inp">Common Name (CSR)</label>
                      <div class="ve-doc-field-ctrl"><input type="text" id="afip-cn-inp" value="${esc(state.cn)}" /></div>
                    </div>
                    <div class="ve-doc-field">
                      <span class="ve-doc-field-label">Clave Privada</span>
                      <div class="ve-doc-field-ctrl"><input type="text" value="${esc(state.tiene_key)}" readonly /></div>
                    </div>
                    <div class="ve-doc-field">
                      <span class="ve-doc-field-label">Certificado X.509</span>
                      <div class="ve-doc-field-ctrl"><input type="text" value="${esc(state.tiene_crt)}" readonly /></div>
                    </div>
                    ${afip?.cert_info ? `
                    <div class="ve-doc-field">
                      <span class="ve-doc-field-label">Titular del certificado</span>
                      <div class="ve-doc-field-ctrl"><input type="text" value="${esc(afip.cert_info.subject || '-')}" readonly /></div>
                    </div>
                    <div class="ve-doc-field">
                      <span class="ve-doc-field-label">Emisor</span>
                      <div class="ve-doc-field-ctrl"><input type="text" value="${esc(afip.cert_info.issuer || '-')}" readonly /></div>
                    </div>
                    <div class="ve-doc-field">
                      <span class="ve-doc-field-label">N.º de serie</span>
                      <div class="ve-doc-field-ctrl"><input type="text" value="${esc(afip.cert_info.serialNumber || '-')}" readonly /></div>
                    </div>
                    <div class="ve-doc-field">
                      <span class="ve-doc-field-label">Vigente hasta</span>
                      <div class="ve-doc-field-ctrl"><input type="text" value="${esc(afip.cert_info.validTo || '-')}" readonly /></div>
                    </div>` : ''}
                    <div class="ve-doc-field ve-doc-field-full">
                      <span class="ve-doc-field-label">Subir Certificado (.crt / .pem)</span>
                      <div class="ve-doc-field-ctrl">
                        <div id="afip-crt-dropzone"></div>
                        <div class="mt-sm">
                          <button type="button" class="btn btn-primary btn-sm" id="btn-afip-save-crt" disabled>Guardar Certificado</button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              `;

              panelEl.querySelector('#afip-entorno-sel')?.addEventListener('change', async (e) => {
                state.entorno = e.target.value;
                try {
                  await api('/api/afip/entorno', { method: 'PUT', body: JSON.stringify({ entorno: state.entorno }) });
                  toast(`Entorno actualizado a ${state.entorno}`);
                } catch (err) { toast(err.message, true); }
              });
              panelEl.querySelector('#afip-cn-inp')?.addEventListener('input', (e) => { state.cn = e.target.value; });
              panelEl.querySelector('#afip-validar-padron')?.addEventListener('change', async (e) => {
                const activo = e.target.checked ? 1 : 0;
                try {
                  await api('/api/empresa', { method: 'PUT', body: JSON.stringify({ validar_padron_afip: activo }) });
                  toast(activo ? 'Validación por padrón ARCA activada para clientes WooCommerce' : 'Validación por padrón ARCA desactivada');
                } catch (err) {
                  e.target.checked = !e.target.checked;
                  toast(err.message, true);
                }
              });

              const saveBtn = panelEl.querySelector('#btn-afip-save-crt');
              mountFileDropzone(panelEl.querySelector('#afip-crt-dropzone'), {
                label: 'Arrastrá el certificado .crt / .pem / .cer o hacé click',
                hint: 'Formato PEM X.509 válido (máx. 64 KB)',
                accept: '.crt,.pem,.cer',
                readAsText: true,
                onFileSelected: ({ file, text }) => {
                  pendingCrtPem = '';
                  if (saveBtn) saveBtn.disabled = true;
                  if (!/\.(crt|pem|cer)$/i.test(file.name)) {
                    toast(`Extensión inválida (${file.name}). Usá .crt, .pem o .cer.`, true);
                    return;
                  }
                  const pem = String(text || '').trim();
                  if (!/-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/.test(pem)) {
                    toast('El archivo no contiene un bloque X.509 PEM válido.', true);
                    return;
                  }
                  pendingCrtPem = pem;
                  if (saveBtn) saveBtn.disabled = false;
                  toast(`Certificado ${file.name} validado y listo para guardar`);
                },
                onClear: () => {
                  pendingCrtPem = '';
                  if (saveBtn) saveBtn.disabled = true;
                },
              });

              saveBtn?.addEventListener('click', async () => {
                if (!pendingCrtPem) return;
                try {
                  await api('/api/afip/subir-crt', { method: 'POST', body: JSON.stringify({ crt: pendingCrtPem }) });
                  toast('Certificado AFIP guardado');
                  activeAfipTab = 'certificados';
                  await renderAfipConfigView();
                } catch (err) { toast(err.message, true); }
              });
            },
          },
          {
            id: 'recibidos',
            label: 'Comprobantes Recibidos',
            badge: (recibidosPendientes || []).length || undefined,
            onMount: async (panelEl) => {
              panelEl.innerHTML = `
                <div class="card mb-md">
                  <h3 class="ve-doc-sheet-title mb-sm">Importar comprobantes recibidos desde ARCA</h3>
                  <p class="muted text-sm">Descargá el archivo desde ARCA → Mis Comprobantes → Recibidos (CSV o Excel) y subilo acá. Los comprobantes que ya coinciden con una compra cargada se vinculan solos; el resto queda pendiente para crear la compra o ignorarlo. Al reimportar el mismo archivo no se duplica nada.</p>
                  <div id="afip-cr-dropzone"></div>
                  <div class="mt-sm">
                    <button type="button" class="btn btn-primary btn-sm" id="btn-afip-cr-import" disabled>Importar comprobantes</button>
                  </div>
                </div>
                <div class="card">
                  <div class="card-header">
                    <h3 class="ve-doc-sheet-title">Comprobantes recibidos</h3>
                    <label class="text-sm">Estado
                      <select id="afip-cr-estado" aria-label="Filtrar comprobantes recibidos por estado">
                        <option value="">Todos</option>
                        <option value="pendiente" selected>Pendientes</option>
                        <option value="vinculado">Vinculados</option>
                        <option value="ignorado">Ignorados</option>
                      </select>
                    </label>
                  </div>
                  <div id="afip-cr-table" class="card-body"></div>
                </div>
              `;

              let pendingImport = null;
              const importBtn = panelEl.querySelector('#btn-afip-cr-import');
              const estadoSel = panelEl.querySelector('#afip-cr-estado');
              const tableHost = panelEl.querySelector('#afip-cr-table');

              const loadList = async () => {
                const estado = estadoSel?.value || '';
                const rows = await api(`/api/afip/comprobantes-recibidos${estado ? `?estado=${encodeURIComponent(estado)}` : ''}`).catch(() => []);
                renderDataTable(tableHost, {
                  emptyText: 'Sin comprobantes recibidos para este estado.',
                  columns: [
                    { label: 'Fecha', render: r => esc(r.fecha_emision || '-') },
                    { label: 'Comprobante', render: r => `${esc(r.tipo_codigo || '')} ${esc(String(r.punto_venta || 0).padStart(4, '0'))}-${esc(String(r.numero || 0).padStart(8, '0'))}` },
                    { label: 'Proveedor', render: r => `${esc(r.razon_social || '-')}<br><span class="muted text-xs">${esc(r.cuit_emisor || '')}</span>` },
                    { label: 'Total', align: 'right', render: r => fmtMoney(r.total) },
                    { label: 'IVA', align: 'right', render: r => fmtMoney(r.iva_total) },
                    { label: 'Estado', align: 'center', render: r => r.estado === 'vinculado' ? '<span class="badge badge-ok">Vinculado</span>' : r.estado === 'ignorado' ? '<span class="badge badge-muted">Ignorado</span>' : '<span class="badge badge-warn">Pendiente</span>' },
                    { label: 'Compra', render: r => r.compra_id ? `<a href="/compras/${r.compra_id}" data-link class="link-primary">${esc(r.compra_numero || ('Compra #' + r.compra_id))}</a>` : '-' },
                    {
                      label: 'Acciones',
                      align: 'right',
                      render: r => r.estado === 'pendiente'
                        ? `${r.cae ? `<button type="button" class="btn btn-sm" data-cr-constatar="${r.id}">Verificar en ARCA</button> ` : ''}<button type="button" class="btn btn-sm btn-primary" data-cr-crear="${r.id}">Crear compra</button> <button type="button" class="btn btn-sm" data-cr-ignorar="${r.id}">Ignorar</button>`
                        : '-',
                    },
                  ],
                  rows: rows || [],
                });
              };

              mountFileDropzone(panelEl.querySelector('#afip-cr-dropzone'), {
                label: 'Arrastrá el CSV o Excel exportado desde Mis Comprobantes, o hacé click',
                hint: 'Archivos .csv o .xlsx exportados desde ARCA → Mis Comprobantes → Recibidos',
                accept: '.csv,.xlsx',
                readAsText: true,
                readAsDataUrl: true,
                onFileSelected: ({ file, text, dataUrl }) => {
                  pendingImport = null;
                  if (/\.csv$/i.test(file.name)) {
                    pendingImport = { csvText: String(text || '') };
                  } else if (/\.xlsx$/i.test(file.name)) {
                    pendingImport = { archivo_base64: String(dataUrl || '').split(',')[1] || '' };
                  } else {
                    toast(`Extensión inválida (${file.name}). Usá el CSV o Excel exportado desde Mis Comprobantes.`, true);
                  }
                  if (importBtn) importBtn.disabled = !pendingImport;
                },
                onClear: () => {
                  pendingImport = null;
                  if (importBtn) importBtn.disabled = true;
                },
              });

              importBtn?.addEventListener('click', async () => {
                if (!pendingImport) return;
                try {
                  const res = await api('/api/afip/comprobantes-recibidos/importar', { method: 'POST', body: JSON.stringify(pendingImport) });
                  toast(`Importación lista: ${res.creados} nuevos, ${res.duplicados} duplicados, ${res.vinculados} vinculados a compras`);
                  pendingImport = null;
                  if (importBtn) importBtn.disabled = true;
                  await loadList();
                } catch (err) { toast(err.message, true); }
              });

              estadoSel?.addEventListener('change', () => loadList());

              tableHost?.addEventListener('click', async (e) => {
                const constatarBtn = e.target.closest?.('[data-cr-constatar]');
                const crearBtn = e.target.closest?.('[data-cr-crear]');
                const ignorarBtn = e.target.closest?.('[data-cr-ignorar]');
                try {
                  if (constatarBtn) {
                    await api(`/api/afip/comprobantes-recibidos/${constatarBtn.dataset.crConstatar}/constatar`, { method: 'POST', body: '{}' });
                    toast('Comprobante constatado en ARCA: el CAE es válido');
                  } else if (crearBtn) {
                    const res = await api(`/api/afip/comprobantes-recibidos/${crearBtn.dataset.crCrear}/crear-compra`, { method: 'POST', body: '{}' });
                    toast(res?.creado ? 'Compra creada desde el comprobante recibido' : 'Este comprobante ya estaba vinculado a una compra');
                    await loadList();
                  } else if (ignorarBtn) {
                    if (!(await showConfirmModal('¿Ignorar este comprobante recibido? No se creará ninguna compra desde él.'))) return;
                    await api(`/api/afip/comprobantes-recibidos/${ignorarBtn.dataset.crIgnorar}/ignorar`, { method: 'PUT', body: '{}' });
                    toast('Comprobante ignorado');
                    await loadList();
                  }
                } catch (err) { toast(err.message, true); }
              });

              await loadList();
            },
          },
        ],
      },
      onTabChange: (tabId) => { activeAfipTab = tabId; },
    });
  };

  draw();
}
