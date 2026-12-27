import { ENTORNOS_AFIP } from '../../../lib/ssotConstants.js';
import { api, toast, refreshKPIs } from '../../../lib/api.js';
import { TIPOS_IMPUESTO, CARACTERES_DOCUMENTO } from '../../../lib/ssotConstants.js';
import { esc, PROVINCIAS_AR, fmtDateTime, renderActionBtn } from '../../../lib/format.js';
import { mountFileDropzone } from '../../../lib/avatarUploader.js';
import { mountViewSchema, renderDataTable, renderSpreadsheetTable, showConfirmModal, showFormModal } from '../../../lib/engine/index.js';
import { mountImpresorasTab, mountEtiquetasTab, mountSpoolTab } from './impresionConfigTabs.js';
import { refreshTopbarEmpresaSelector } from '../../../lib/appShell.js';

let activeConfigTab = 'empresa';

const DOMINIOS_DECIMALES_UI = [
  { k: 'ventas', label: 'Ventas', campos: ['monto'] },
  { k: 'compras', label: 'Compras', campos: ['monto'] },
  { k: 'stock', label: 'Stock', campos: ['cantidad'] },
  { k: 'costos', label: 'Costos', campos: ['monto', 'porcentaje'] },
  { k: 'tesoreria', label: 'Tesorería', campos: ['monto'] },
  { k: 'rrhh', label: 'RRHH', campos: ['monto'] },
  { k: 'produccion', label: 'Producción', campos: ['cantidad'] },
];

export async function renderConfigView() {
  const root = document.getElementById('app-view');
  const [config, customFields, diagnosticoEntorno, listasPreciosCatalogo] = await Promise.all([
    api('/api/config'),
    api('/api/custom-fields').catch(() => []),
    api('/api/config/diagnostico-entorno').catch(() => null),
    api('/api/listas-precios?solo_activos=1').catch(() => []),
  ]);
  const filasDiagnostico = diagnosticoEntorno ? [
    { parametro: 'Entorno', estado: diagnosticoEntorno.node_env || 'Sin definir', ok: null },
    { parametro: 'Conexión segura por HTTPS', estado: diagnosticoEntorno.cookie_secure ? 'Activada' : 'Desactivada', ok: diagnosticoEntorno.cookie_secure ? 1 : 0 },
    { parametro: 'IP real detrás de un proxy de confianza', estado: diagnosticoEntorno.trust_proxy ? 'Activada' : 'Desactivada', ok: diagnosticoEntorno.trust_proxy ? 0 : 1 },
    { parametro: 'Protección HSTS', estado: diagnosticoEntorno.hsts_activo ? 'Activada' : 'Desactivada', ok: diagnosticoEntorno.hsts_activo ? 1 : 0 },
    { parametro: 'Clave de bases de datos', estado: diagnosticoEntorno.db_master_key_configurada ? 'Configurada' : 'Sin configurar', ok: diagnosticoEntorno.db_master_key_configurada ? 1 : 0 },
    { parametro: 'URL pública guardada', estado: diagnosticoEntorno.url_publica_configurada || 'Sin cargar', ok: diagnosticoEntorno.url_publica_configurada ? 1 : 0 },
    { parametro: 'URL detectada en esta visita', estado: diagnosticoEntorno.url_detectada || 'Sin detectar', ok: null },
    { parametro: 'Worker en segundo plano', estado: diagnosticoEntorno.dispatch_worker_activo ? 'En marcha' : 'Detenido', ok: diagnosticoEntorno.dispatch_worker_activo ? 1 : 0 },
  ] : [];

  const empresa = config?.empresa || {};
  const impuestos = config?.impuestos || [];
  let dominiosDecGuardados = {};
  try { dominiosDecGuardados = JSON.parse(empresa.formato_decimales_dominio_json || '{}'); } catch { dominiosDecGuardados = {}; }
  const decPorDominioInit = {};
  for (const dom of DOMINIOS_DECIMALES_UI) {
    for (const campo of dom.campos) {
      const v = dominiosDecGuardados?.[dom.k]?.[campo];
      decPorDominioInit[`dec_${dom.k}_${campo}`] = v !== undefined && v !== null ? v : '';
    }
  }

  const state = {
    razon_social: empresa.razon_social || '',
    nombre_fantasia: empresa.nombre_fantasia || '',
    cuit: empresa.cuit || '',
    condicion_iva: empresa.condicion_iva || 'Responsable Inscripto',
    monotributo_categoria: empresa.monotributo_categoria || '',
    monotributo_limite_anual: Number(empresa.monotributo_limite_anual || 0),
    direccion: empresa.direccion || '',
    localidad: empresa.localidad || '',
    provincia: empresa.provincia || '',
    codigo_postal: empresa.codigo_postal || '',
    pais: empresa.pais || 'Argentina',
    url_publica: empresa.url_publica || '',
    telefono: empresa.telefono || '',
    email: empresa.email || '',
    iibb: empresa.iibb || '',
    inicio_actividades: empresa.inicio_actividades || '',
    alicuota_iva_compras_defecto: String(Number(empresa.alicuota_iva_compras_defecto ?? empresa.alicuota_iva_defecto ?? 21)),
    alicuota_iva_ventas_defecto: String(Number(empresa.alicuota_iva_ventas_defecto ?? empresa.alicuota_iva_defecto ?? 21)),
    dias_entrega_defecto: Number(empresa.dias_entrega_defecto ?? 7),
    print_formato: empresa.print_formato || 'A4',
    print_copias: empresa.print_copias || 'original',
    print_pie_comprobante: empresa.print_pie_comprobante || '',
    print_mostrar_logo: Number(empresa.print_mostrar_logo ?? 1) === 1,
    print_modo_economico: Number(empresa.print_modo_economico ?? 0) === 1,
    usa_presentaciones_ventas: Number(empresa.usa_presentaciones_ventas ?? 0) === 1,
    pos_bloquear_sin_stock: Number(empresa.pos_bloquear_sin_stock ?? 1) === 1,
    catalogo_slug: empresa.catalogo_slug || '',
    catalogo_lista_precio_id: empresa.catalogo_lista_precio_id ? String(empresa.catalogo_lista_precio_id) : '',
    venta_sin_stock_pos: (() => { try { const c = JSON.parse(empresa.venta_sin_stock_canales_json || '{}'); return c.pos === true ? '1' : c.pos === false ? '0' : ''; } catch { return ''; } })(),
    venta_sin_stock_ventas: (() => { try { const c = JSON.parse(empresa.venta_sin_stock_canales_json || '{}'); return c.ventas === true ? '1' : c.ventas === false ? '0' : ''; } catch { return ''; } })(),
    venta_sin_stock_woo: (() => { try { const c = JSON.parse(empresa.venta_sin_stock_canales_json || '{}'); return c.woo === true ? '1' : c.woo === false ? '0' : ''; } catch { return ''; } })(),
    venta_sin_stock_meli: (() => { try { const c = JSON.parse(empresa.venta_sin_stock_canales_json || '{}'); return c.meli === true ? '1' : c.meli === false ? '0' : ''; } catch { return ''; } })(),
    pos_medio_pago_defecto: empresa.pos_medio_pago_defecto || 'Efectivo',
    pos_tope_consumidor_final: Number(empresa.pos_tope_consumidor_final ?? 0),
    compras_aprobacion_monto: Number(empresa.compras_aprobacion_monto ?? 0),
    pos_descuento_max_pct: Number(empresa.pos_descuento_max_pct ?? -1),
    formato_decimales_monto: Number(empresa.formato_decimales_monto ?? 2),
    formato_fecha: empresa.formato_fecha === 'dd/mm/aa' ? 'dd/mm/aa' : 'dd/mm/aaaa',
    hora_24: Number(empresa.hora_24 ?? 1) !== 0 ? 1 : 0,
    zona_horaria: empresa.zona_horaria || 'America/Argentina/Buenos_Aires',
    adjunto_max_mb: Number(empresa.adjunto_max_mb ?? 10) || 10,
    fichaje_auto_login: Number(empresa.fichaje_auto_login ?? 0) === 1,
    formato_decimales_cantidad: Number(empresa.formato_decimales_cantidad ?? 3),
    formato_decimales_porcentaje: Number(empresa.formato_decimales_porcentaje ?? 1),
    ...decPorDominioInit,
    metodo_valuacion_inventario: empresa.metodo_valuacion_inventario === 'promedio' ? 'promedio' : 'lote',
    lct_ultimo_deposito_periodo: empresa.lct_ultimo_deposito_periodo || '',
    lct_ultimo_deposito_fecha: empresa.lct_ultimo_deposito_fecha || '',
    lct_ultimo_deposito_banco: empresa.lct_ultimo_deposito_banco || '',
    logo_data: empresa.logo_data || '',
    smtp_enabled: Number(empresa.smtp_enabled ?? 0) === 1,
    smtp_host: empresa.smtp_host || '',
    smtp_port: Number(empresa.smtp_port || 587),
    smtp_secure: empresa.smtp_secure || 'starttls',
    smtp_user: empresa.smtp_user || '',
    smtp_pass: empresa.smtp_has_pass ? '••••••••' : '',
    smtp_from_name: empresa.smtp_from_name || '',
    smtp_from_email: empresa.smtp_from_email || '',
    smtp_test_to: empresa.email || '',
  };
  const ivaOptionsFor = (aplica, curVal) => {
    const opts = (impuestos || []).filter(i => i.activo !== 0 && i.tipo === TIPOS_IMPUESTO.IVA && (i.aplica_a === aplica || i.aplica_a === CARACTERES_DOCUMENTO.AMBOS));
    const list = opts.map(i => ({ value: String(Number(i.alicuota_defecto)), label: `${i.nombre} (${Number(i.alicuota_defecto)}%)` }));
    if (!list.some(o => Number(o.value) === Number(curVal))) {
      list.push({ value: String(curVal), label: `IVA ${curVal}%` });
    }
    return list;
  };

  const saveAllConfig = async () => {
    try {
      const payload = {
        ...state,
        alicuota_iva_compras_defecto: Number(state.alicuota_iva_compras_defecto || 21),
        alicuota_iva_ventas_defecto: Number(state.alicuota_iva_ventas_defecto || 21),
        dias_entrega_defecto: Math.max(1, Number(state.dias_entrega_defecto || 7)),
        print_mostrar_logo: state.print_mostrar_logo ? 1 : 0,
        print_modo_economico: state.print_modo_economico ? 1 : 0,
        usa_presentaciones_ventas: state.usa_presentaciones_ventas ? 1 : 0,
        pos_bloquear_sin_stock: state.pos_bloquear_sin_stock ? 1 : 0,
        catalogo_slug: state.catalogo_slug || '',
        catalogo_lista_precio_id: state.catalogo_lista_precio_id ? Number(state.catalogo_lista_precio_id) : null,
        venta_sin_stock_canales_json: JSON.stringify({
          pos: state.venta_sin_stock_pos === '1' ? true : state.venta_sin_stock_pos === '0' ? false : null,
          ventas: state.venta_sin_stock_ventas === '1' ? true : state.venta_sin_stock_ventas === '0' ? false : null,
          woo: state.venta_sin_stock_woo === '1' ? true : state.venta_sin_stock_woo === '0' ? false : null,
          meli: state.venta_sin_stock_meli === '1' ? true : state.venta_sin_stock_meli === '0' ? false : null,
        }),
        pos_medio_pago_defecto: state.pos_medio_pago_defecto || 'Efectivo',
        pos_tope_consumidor_final: Math.max(0, Number(state.pos_tope_consumidor_final) || 0),
        compras_aprobacion_monto: Math.max(0, Number(state.compras_aprobacion_monto) || 0),
        pos_descuento_max_pct: state.pos_descuento_max_pct === '' || state.pos_descuento_max_pct === null || state.pos_descuento_max_pct === undefined ? -1 : Math.max(-1, Math.min(100, Number(state.pos_descuento_max_pct))),
        formato_decimales_monto: Math.max(0, Math.min(4, Math.floor(Number(state.formato_decimales_monto ?? 2) || 0))),
        formato_decimales_cantidad: Math.max(0, Math.min(4, Math.floor(Number(state.formato_decimales_cantidad ?? 3) || 0))),
        formato_decimales_porcentaje: Math.max(0, Math.min(2, Math.floor(Number(state.formato_decimales_porcentaje ?? 1) || 0))),
        formato_decimales_dominio_json: JSON.stringify((() => {
          const out = {};
          for (const dom of DOMINIOS_DECIMALES_UI) {
            const item = {};
            for (const campo of dom.campos) {
              const raw = state[`dec_${dom.k}_${campo}`];
              if (raw === '' || raw === null || raw === undefined) continue;
              const max = campo === 'porcentaje' ? 2 : 4;
              item[campo] = Math.max(0, Math.min(max, Math.floor(Number(raw) || 0)));
            }
            if (Object.keys(item).length) out[dom.k] = item;
          }
          return out;
        })()),
        smtp_enabled: state.smtp_enabled ? 1 : 0,
        smtp_port: Math.max(1, Math.min(65535, Number(state.smtp_port || 587))),
      };
      await api('/api/empresa', { method: 'PUT', body: JSON.stringify(payload) });
      await refreshKPIs();
      try {
        await refreshTopbarEmpresaSelector();
        toast('Configuración de empresa guardada');
      } catch {
        toast('Configuración de empresa guardada. Recargá la página para ver el cambio en el selector.');
      }
    } catch (err) { toast(err.message, true); }
  };

  const openNewEmpresaModal = async () => {
    const res = await showFormModal({
      title: 'Nueva Empresa / CUIT',
      submitLabel: 'Crear Empresa',
      fields: [
        { name: 'razon_social', label: 'Razón Social *', required: true, placeholder: 'Nueva Razón Social SRL' },
        { name: 'nombre_fantasia', label: 'Nombre de Fantasía', placeholder: 'Nombre comercial' },
        { name: 'cuit', label: 'CUIT *', required: true, placeholder: '30-12345678-9' },
        {
          name: 'condicion_iva',
          label: 'Condición frente al IVA',
          type: 'select',
          value: 'Responsable Inscripto',
          options: ['Responsable Inscripto', 'Monotributo', 'Exento', 'Consumidor Final'].map(v => ({ value: v, label: v })),
        },
      ],
    });
    if (!res) return;
    try {
      const created = await api('/api/config/empresas', { method: 'POST', body: JSON.stringify(res) });
      await api('/api/auth/switch-empresa', { method: 'POST', body: JSON.stringify({ empresa_id: created.id }) });
      toast('Empresa creada y seleccionada');
      window.location.reload();
    } catch (err) { toast(err.message, true); }
  };

  const activeEmpLabel = empresa.nombre_fantasia || empresa.razon_social || 'Empresa Principal';
  const activeEmpCuit = empresa.cuit ? ` (CUIT ${empresa.cuit})` : '';

  const draw = () => {
    mountViewSchema(root, {
      entity: 'empresa_config',
      title: 'Ajustes de Empresa',
      subtitle: `${activeEmpLabel}${activeEmpCuit} · Datos fiscales, impresión PDF, cuentas contables y campos personalizados.`,
      statusbar: {
        actions: [
          { label: '+ Nueva Empresa / CUIT', onClick: openNewEmpresaModal },
          { label: 'Guardar Configuración', primary: true, onClick: saveAllConfig },
        ],
      },
      kpis: [],
      state,
      defaultTab: activeConfigTab,
      sheet: {
        tabs: [
          {
            id: 'empresa',
            label: 'Empresa e Impresión',
            onMount: (panelEl) => {
              mountViewSchema(panelEl, {
                state,
                sheet: {
                  groups: [
                    {
                      title: 'Datos Fiscales y Comerciales',
                      fields: [
                        { name: 'razon_social', label: 'Razón Social', type: 'text', placeholder: 'Mi Empresa SRL' },
                        { name: 'nombre_fantasia', label: 'Nombre de Fantasía', type: 'text', placeholder: 'Nombre comercial' },
                        { name: 'cuit', label: 'CUIT', type: 'text', placeholder: '30-12345678-9' },
                        {
                          name: 'condicion_iva',
                          label: 'Condición frente al IVA',
                          type: 'select',
                          options: ['Responsable Inscripto', 'Monotributo', 'Exento', 'Consumidor Final'].map(v => ({ value: v, label: v })),
                        },
                        { name: 'direccion', label: 'Dirección', type: 'text' },
                        { name: 'localidad', label: 'Localidad', type: 'text' },
                        {
                          name: 'provincia',
                          label: 'Provincia',
                          type: 'select',
                          options: [{ value: '', label: '-- Seleccionar --' }, ...PROVINCIAS_AR.map(p => ({ value: p, label: p }))],
                        },
                        { name: 'codigo_postal', label: 'Código Postal', type: 'text' },
                        { name: 'pais', label: 'País', type: 'text' },
                        { name: 'url_publica', label: 'URL pública de la empresa (ejemplos de API y enlaces)', type: 'text' },
                        { name: 'telefono', label: 'Teléfono', type: 'text' },
                        { name: 'email', label: 'Email', type: 'email' },
                        { name: 'iibb', label: 'Ingresos Brutos (IIBB)', type: 'text' },
                        {
                          name: 'monotributo_categoria',
                          label: 'Monotributo — Categoría',
                          type: 'select',
                          options: [{ value: '', label: '-- Sin cargar --' }, ...['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'].map(v => ({ value: v, label: `Categoría ${v}` }))],
                          help: 'Solo si la condición frente al IVA es Monotributo.',
                        },
                        { name: 'monotributo_limite_anual', label: 'Monotributo — Límite anual ($)', type: 'number', min: 0, step: 0.01, help: 'Tope anual de ingresos brutos de tu categoría. Se usa para alertar en Ventas antes de pasarte.' },
                        { name: 'inicio_actividades', label: 'Inicio de Actividades', type: 'date' },
                        { name: 'dias_entrega_defecto', label: 'Lead Time Entrega (días)', type: 'number', min: 1 },
                        {
                          name: 'alicuota_iva_compras_defecto',
                          label: 'IVA Compras por Defecto',
                          type: 'select',
                          options: ivaOptionsFor('compras', state.alicuota_iva_compras_defecto),
                        },
                        {
                          name: 'alicuota_iva_ventas_defecto',
                          label: 'IVA Ventas por Defecto',
                          type: 'select',
                          options: ivaOptionsFor('ventas', state.alicuota_iva_ventas_defecto),
                        },
                      ],
                    },
                    {
                      title: 'Preferencias de Impresión PDF',
                      fields: [
                        {
                          name: 'print_formato',
                          label: 'Formato PDF',
                          type: 'select',
                          options: [
                            { value: 'A4', label: 'A4 (210 × 297 mm)' },
                            { value: 'A5', label: 'A5 (148 × 210 mm)' },
                            { value: 'ticket80', label: 'Ticket Térmico 80mm' },
                            { value: 'ticket58', label: 'Ticket Térmico 58mm' },
                          ],
                        },
                        {
                          name: 'print_copias',
                          label: 'Copias por Defecto',
                          type: 'select',
                          options: [
                            { value: 'original', label: 'Solo Original' },
                            { value: 'duplicado', label: 'Original + Duplicado' },
                            { value: 'triplicado', label: 'Original + Duplicado + Triplicado' },
                          ],
                        },
                        { name: 'print_mostrar_logo', label: 'Mostrar logo en PDF', type: 'checkbox' },
                        { name: 'print_modo_economico', label: 'Modo tinta económico', type: 'checkbox' },
                        { name: 'print_pie_comprobante', label: 'Pie fijo en comprobantes', type: 'text', full: true },
                        {
                          name: 'logo_data',
                          label: 'Logo de Empresa',
                          type: 'custom',
                          full: true,
                          render: (hostEl) => {
                            hostEl.innerHTML = `<div id="cfg-logo-preview" class="mb-sm">${state.logo_data ? `<img src="${esc(state.logo_data)}" alt="Logo" class="ve-logo-preview-img" />` : ''}</div><div id="cfg-logo-drop"></div>`;
                            mountFileDropzone(hostEl.querySelector('#cfg-logo-drop'), {
                              label: state.logo_data ? 'Logo cargado · Click o arrastrá para reemplazar' : 'Arrastrá el logo (PNG, JPG, WebP) o hacé click',
                              hint: 'Se inserta automáticamente en comprobantes PDF y remitos',
                              accept: 'image/png,image/jpeg,image/webp,image/svg+xml',
                              currentFileName: state.logo_data ? 'logo-empresa' : '',
                              readAsDataUrl: true,
                              onFileSelected: ({ dataUrl }) => {
                                state.logo_data = dataUrl || '';
                                const prev = hostEl.querySelector('#cfg-logo-preview');
                                if (prev) prev.innerHTML = state.logo_data ? `<img src="${esc(state.logo_data)}" alt="Logo" class="ve-logo-preview-img" />` : '';
                                toast('Logo listo (hacé click en Guardar Configuración)');
                              },
                              onClear: () => {
                                state.logo_data = '';
                                const prev = hostEl.querySelector('#cfg-logo-preview');
                                if (prev) prev.innerHTML = '';
                              },
                            });
                          },
                        },
                      ],
                    },
                  ],
                },
              });
            },
          },
          {
            id: 'parametros',
            label: 'Parámetros técnicos',
            onMount: (panelEl) => {
              const opcionesZonaHoraria = (() => {
                try {
                  const zonas = Intl.supportedValuesOf('timeZone');
                  const actual = state.zona_horaria || 'America/Argentina/Buenos_Aires';
                  if (!zonas.includes(actual)) zonas.push(actual);
                  return zonas.sort((a, b) => a.localeCompare(b, 'es')).map((z) => ({ value: z, label: z.replace(/_/g, ' ') }));
                } catch {
                  return [{ value: 'America/Argentina/Buenos_Aires', label: 'Buenos Aires' }, { value: 'UTC', label: 'UTC' }];
                }
              })();
              mountViewSchema(panelEl, {
                state,
                sheet: {
                  groups: [
                    {
                      title: 'Punto de venta y venta sin stock',
                      fields: [
                        { name: 'usa_presentaciones_ventas', label: 'Usar presentaciones en ventas y operaciones de stock', type: 'checkbox' },
                        { name: 'pos_bloquear_sin_stock', label: 'Bloquear ventas POS sin stock en la ubicación de la caja', type: 'checkbox' },
                        { name: 'venta_sin_stock_pos', label: 'Venta sin stock en POS', help: 'Heredar aplica la política general de la empresa. Si el producto tiene una política propia definida, esa manda sobre esta opción.', options: [{ value: '', label: 'Heredar' }, { value: '1', label: 'Permitir' }, { value: '0', label: 'Bloquear' }], type: 'select' },
                        { name: 'venta_sin_stock_ventas', label: 'Venta sin stock en ventas internas', help: 'Heredar aplica la política general de la empresa. Si el producto tiene una política propia definida, esa manda sobre esta opción.', options: [{ value: '', label: 'Heredar' }, { value: '1', label: 'Permitir' }, { value: '0', label: 'Bloquear' }], type: 'select' },
                        { name: 'venta_sin_stock_woo', label: 'Venta sin stock en WooCommerce', help: 'Heredar aplica la política general de la empresa. Si el producto tiene una política propia definida, esa manda sobre esta opción.', options: [{ value: '', label: 'Heredar' }, { value: '1', label: 'Permitir' }, { value: '0', label: 'Bloquear' }], type: 'select' },
                        { name: 'venta_sin_stock_meli', label: 'Venta sin stock en Mercado Libre', help: 'Heredar aplica la política general de la empresa. Si el producto tiene una política propia definida, esa manda sobre esta opción.', options: [{ value: '', label: 'Heredar' }, { value: '1', label: 'Permitir' }, { value: '0', label: 'Bloquear' }], type: 'select' },
                        {
                          name: 'pos_medio_pago_defecto',
                          label: 'Medio de pago por defecto en POS al iniciar cada venta',
                          type: 'select',
                          options: [
                            { value: 'Efectivo', label: 'Efectivo' },
                            { value: 'Transferencia', label: 'Transferencia' },
                            { value: 'Tarjeta de Débito', label: 'Tarjeta de Débito' },
                            { value: 'Tarjeta de Crédito', label: 'Tarjeta de Crédito' },
                            { value: 'MercadoPago', label: 'MercadoPago' },
                          ],
                        },
                        { name: 'pos_tope_consumidor_final', label: 'Tope para identificar al comprador en POS', type: 'number', min: 0, step: 'any', help: 'Monto máximo de una venta a Consumidor Final antes de pedir la identificación del comprador. El valor 0 deja el aviso desactivado.' },
                        { name: 'compras_aprobacion_monto', label: 'Aprobación de Órdenes de Compra (monto)', type: 'number', min: 0, step: 'any', help: 'Sobre este monto, enviar una Orden de Compra exige el permiso "Compras · Aprobar órdenes" y la orden queda Pendiente Aprobación hasta que un aprobador la envíe. El valor 0 deja la aprobación desactivada.' },
                        { name: 'pos_descuento_max_pct', label: 'Descuento máximo en POS', type: 'number', min: -1, max: 100, step: 'any', help: 'Tope por defecto de los descuentos en caja, expresado en porcentaje. El valor -1 significa sin tope. Si el grupo del usuario tiene un tope definido, ese tiene prioridad sobre este valor.' },
                      ],
                    },
                    {
                      title: 'Catálogo público',
                      fields: [
                        { name: 'catalogo_slug', label: 'Slug del catálogo público', type: 'text', placeholder: 'mi-tienda', help: 'Texto que va al final de la dirección pública del catálogo. Por ejemplo, configurando mi-tienda el catálogo se abre en midominio.com/catalogo/mi-tienda. Usá solo minúsculas, números y guiones.' },
                        { name: 'catalogo_lista_precio_id', label: 'Lista de precios del catálogo', type: 'select', help: 'Lista cuyos precios se muestran en el catálogo público. Si queda vacía, el catálogo no muestra precios y pide consultar.', options: [{ value: '', label: '-- Consultar --' }, ...((Array.isArray(listasPreciosCatalogo) ? listasPreciosCatalogo : (listasPreciosCatalogo?.rows || listasPreciosCatalogo?.items || [])).map(l => ({ value: String(l.id), label: l.nombre }))) ] },
                      ],
                    },
                    {
                      title: 'Formatos numéricos',
                      fields: [
                        { name: 'formato_fecha', label: 'Formato de fecha', type: 'select', options: [{ value: 'dd/mm/aaaa', label: 'dd/mm/aaaa (20/12/2026)' }, { value: 'dd/mm/aa', label: 'dd/mm/aa (20/12/26)' }], help: 'Cómo se muestran las fechas en todo el sistema: pantallas, listados e información de cada registro. Con dd/mm/aa, el año va con dos dígitos.' },
                        { name: 'adjunto_max_mb', label: 'Tamaño máximo de adjuntos (MB)', type: 'number', min: 1, max: 100, step: 1, help: 'Tope en MB para archivos adjuntos en todo el sistema: Conversaciones, registros, Mis archivos y editores. Entre 1 y 100 MB.' },
                        { name: 'hora_24', label: 'Formato de hora', type: 'select', options: [{ value: '1', label: '24 horas' }, { value: '0', label: '12 horas, con a. m. y p. m.' }], help: 'Cómo se muestran las horas en los selectores de fecha y hora de todo el sistema. Por defecto, 24 horas.' },
                        { name: 'zona_horaria', label: 'Zona horaria', type: 'select', options: opcionesZonaHoraria, help: 'Zona horaria con la que se interpretan y muestran las fechas y horas elegidas en los selectores. Por defecto, Buenos Aires.' },
                        { name: 'formato_decimales_monto', label: 'Decimales en montos', type: 'number', min: 0, max: 4, step: 1, help: 'Cantidad de decimales para mostrar montos en todo el sistema. Con 2, un monto se ve como $ 1.234,56.' },
                        { name: 'formato_decimales_cantidad', label: 'Decimales en cantidades', type: 'number', min: 0, max: 4, step: 1, help: 'Cantidad de decimales para mostrar cantidades en todo el sistema, como kilos, metros o unidades.' },
                        { name: 'formato_decimales_porcentaje', label: 'Decimales en porcentajes', type: 'number', min: 0, max: 2, step: 1, help: 'Cantidad de decimales para mostrar porcentajes en todo el sistema. El máximo es 2.' },
                        ...DOMINIOS_DECIMALES_UI.flatMap(dom => dom.campos.map(campo => ({
                          name: `dec_${dom.k}_${campo}`,
                          label: `${dom.label} · decimales en ${campo === 'monto' ? 'montos' : campo === 'cantidad' ? 'cantidades' : 'porcentajes'}`,
                          help: 'Vacío usa los decimales globales definidos arriba. Un valor acá reemplaza solo para esta área.',
                          type: 'number',
                          min: 0,
                          max: campo === 'porcentaje' ? 2 : 4,
                          step: 1,
                        }))),
                      ],
                    },
                    {
                      title: 'Recursos humanos',
                      fields: [
                        { name: 'fichaje_auto_login', label: 'Fichar entrada automáticamente al iniciar sesión', type: 'checkbox', help: 'Al iniciar sesión, si el usuario tiene legajo de empleado activo, se registra la entrada si todavía no hay una jornada abierta. Si ya fichó por kiosco o botón, no duplica. La salida y las pausas siempre se marcan a mano.' },
                      ],
                    },
                    {
                      title: 'Inventario y comprobantes',
                      fields: [
                        {
                          name: 'metodo_valuacion_inventario',
                          label: 'Método de valuación de inventario',
                          help: 'Por lote valúa cada lote a su costo de compra. El promedio ponderado móvil mezcla los costos al ingresar mercadería del mismo producto.',
                          type: 'select',
                          searchable: false,
                          options: [
                            { value: 'lote', label: 'Por lote: costo de cada lote' },
                            { value: 'promedio', label: 'Promedio ponderado móvil por producto' },
                          ],
                        },
                        { name: 'lct_ultimo_deposito_periodo', label: 'Período del último depósito LCT', type: 'month' },
                        { name: 'lct_ultimo_deposito_fecha', label: 'Fecha del último depósito LCT', type: 'date' },
                        { name: 'lct_ultimo_deposito_banco', label: 'Banco del último depósito LCT', type: 'text' },
                      ],
                    },
                    {
                      title: 'Correo Saliente (SMTP)',
                      fields: [
                        { name: 'smtp_enabled', label: 'Habilitar envío de correos SMTP', type: 'checkbox' },
                        { name: 'smtp_host', label: 'Servidor SMTP (Host)', type: 'text', placeholder: 'smtp.gmail.com' },
                        { name: 'smtp_port', label: 'Puerto', type: 'number', min: 1, max: 65535, placeholder: '587' },
                        {
                          name: 'smtp_secure',
                          label: 'Seguridad',
                          type: 'select',
                          options: [
                            { value: 'starttls', label: 'STARTTLS (Puerto 587)' },
                            { value: 'tls', label: 'SSL / TLS implícito (Puerto 465)' },
                            { value: 'none', label: 'Sin cifrado (Relay local / 25)' },
                          ],
                        },
                        { name: 'smtp_user', label: 'Usuario SMTP', type: 'text', placeholder: 'notificaciones@miempresa.com' },
                        { name: 'smtp_pass', label: 'Contraseña / App Password', type: 'password', placeholder: '••••••••' },
                        { name: 'smtp_from_name', label: 'Nombre remitente', type: 'text', placeholder: 'Mi Empresa SRL' },
                        { name: 'smtp_from_email', label: 'Email remitente', type: 'email', placeholder: 'facturacion@miempresa.com' },
                        { name: 'smtp_test_to', label: 'Email destino para prueba (opcional)', type: 'email', placeholder: 'tu-correo@ejemplo.com' },
                        {
                          name: 'smtp_test_action',
                          label: 'Verificación SMTP',
                          type: 'custom',
                          render: (hostEl) => {
                            hostEl.innerHTML = `<button type="button" class="btn btn-secondary" id="btn-test-smtp">Probar conexión SMTP</button>`;
                            const btn = hostEl.querySelector('#btn-test-smtp');
                            btn?.addEventListener('click', async () => {
                              btn.disabled = true;
                              btn.textContent = 'Probando...';
                              try {
                                const res = await api('/api/config/smtp/test', {
                                  method: 'POST',
                                  body: {
                                    smtp_host: state.smtp_host,
                                    smtp_port: Number(state.smtp_port || 587),
                                    smtp_secure: state.smtp_secure,
                                    smtp_user: state.smtp_user,
                                    smtp_pass: state.smtp_pass,
                                    smtp_from_name: state.smtp_from_name,
                                    smtp_from_email: state.smtp_from_email,
                                    test_to: state.smtp_test_to || '',
                                  },
                                });
                                toast(res.message || 'Conexión SMTP exitosa');
                              } catch (err) {
                                toast(err.message || 'Error al probar SMTP', true);
                              } finally {
                                btn.disabled = false;
                                btn.textContent = 'Probar conexión SMTP';
                              }
                            });
                          },
                        },
                      ],
                    },
                    {
                      title: 'Diagnóstico del entorno',
                      fields: [
                        {
                          name: 'diagnostico_entorno',
                          label: 'Diagnóstico del entorno',
                          type: 'custom',
                          full: true,
                          render: (hostEl) => {
                            if (!diagnosticoEntorno) {
                              hostEl.innerHTML = '<p class="muted">No se pudo leer el diagnóstico del entorno.</p>';
                              return;
                            }
                            hostEl.innerHTML = `<div class="actions mb-sm">${renderActionBtn({ icon: 'duplicate', title: 'Copiar diagnóstico', attrs: { id: 'cfg-diag-copy' } })}</div><div id="cfg-diagnostico"></div><div id="cfg-errores-recientes" class="mt-md"></div><p class="muted">Las variables de infraestructura (conexión segura, proxy y clave de bases) se editan en el archivo de entorno del servidor (.env) y requieren reiniciar el servidor. Acá solo se muestra su estado, nunca sus valores.</p>`;
                            renderDataTable(hostEl.querySelector('#cfg-diagnostico'), {
                              rows: filasDiagnostico,
                              selectable: false,
                              sortable: false,
                              resizable: false,
                              paginate: false,
                              reorderColumns: false,
                              emptyText: 'Sin datos de diagnóstico.',
                              columns: [
                                { label: 'Parámetro', render: (r) => esc(r.parametro) },
                                {
                                  label: 'Estado',
                                  render: (r) => r.ok === 1
                                    ? `<span class="badge badge-ok">${esc(r.estado)}</span>`
                                    : (r.ok === 0 ? `<span class="badge badge-warn">${esc(r.estado)}</span>` : esc(r.estado)),
                                },
                              ],
                            });
                            void (async () => {
                              const hostErr = hostEl.querySelector('#cfg-errores-recientes');
                              if (!hostErr) return;
                              const datosErr = await api('/api/config/errores-recientes').catch(() => null);
                              const listaErr = datosErr?.errores || [];
                              hostErr.innerHTML = listaErr.length
                                ? `<p><strong>Errores recientes del servidor</strong></p>` + listaErr.map((e) => `<p class="muted text-xs">${esc(e.linea)}</p>`).join('')
                                : '<p class="muted text-xs">Sin errores recientes registrados.</p>';
                            })();
                            hostEl.querySelector('#cfg-diag-copy')?.addEventListener('click', async () => {
                              const texto = ['Diagnóstico del entorno', ...filasDiagnostico.map((r) => `${r.parametro}: ${r.estado}`)].join('\n');
                              try {
                                await navigator.clipboard.writeText(texto);
                                toast('Diagnóstico copiado');
                              } catch {
                                toast('No se pudo copiar automáticamente', true);
                              }
                            });
                          },
                        },
                      ],
                    },
                  ],
                },
              });
            },
          },
          {
            id: 'campos_personalizados',
            label: 'Campos Personalizados',
            badge: (customFields || []).length,
            onMount: (panelEl) => {
              panelEl.innerHTML = `
                <div class="card">
                  <div class="card-header">
                    <div><h2>Campos Personalizados</h2></div>
                    <button type="button" class="btn btn-sm btn-primary" id="btn-add-cf">+ Nuevo Campo</button>
                  </div>
                  <div id="cf-sheet-host"></div>
                </div>
              `;
              panelEl.querySelector('#btn-add-cf')?.addEventListener('click', async () => {
                const res = await showFormModal({
                  title: 'Nuevo Campo Personalizado',
                  submitLabel: 'Crear Campo',
                  fields: [
                    { name: 'entidad', label: 'Entidad *', type: 'select', value: 'productos', options: ['productos', 'plantillas', 'contactos', 'ventas', 'compras', 'pedidos', 'ordenes'].map(e => ({ value: e, label: e })) },
                    { name: 'nombre_tecnico', label: 'Nombre Técnico *', required: true, placeholder: 'ej_campo' },
                    { name: 'etiqueta', label: 'Etiqueta Visible *', required: true, placeholder: 'Mi Campo' },
                    { name: 'tipo', label: 'Tipo', type: 'select', value: 'text', options: ['text', 'number', 'date', 'boolean', 'select'].map(t => ({ value: t, label: t })) },
                  ],
                });
                if (!res) return;
                try {
                  await api('/api/custom-fields', { method: 'POST', body: JSON.stringify(res) });
                  toast('Campo personalizado creado');
                  await renderConfigView();
                } catch (err) { toast(err.message, true); }
              });

              renderSpreadsheetTable(panelEl.querySelector('#cf-sheet-host'), {
                rows: customFields || [],
                emptyText: 'No hay campos personalizados definidos.',
                columns: [
                  { key: 'entidad', label: 'Entidad', type: 'readonly', width: '110px' },
                  { key: 'nombre_tecnico', label: 'Campo', type: 'readonly', width: '130px' },
                  { key: 'etiqueta', label: 'Etiqueta', type: 'text', editable: true },
                  { key: 'tipo', label: 'Tipo', type: 'readonly', width: '90px' },
                  { key: 'requerido', label: 'Requerido', type: 'checkbox', width: '85px', align: 'center', editable: true },
                  { key: 'visible_en_grilla', label: 'Grilla', type: 'checkbox', width: '75px', align: 'center', editable: true },
                  { key: 'activo', label: 'Activo', type: 'checkbox', width: '75px', align: 'center', editable: true },
                ],
                onCellChange: async ({ row, key, value }) => {
                  try {
                    const payload = {
                      [key]: ['requerido', 'visible_en_grilla', 'activo'].includes(key) ? Boolean(value) : value,
                    };
                    await api(`/api/custom-fields/${row.id}`, { method: 'PUT', body: JSON.stringify(payload) });
                    toast('Campo actualizado');
                  } catch (err) {
                    toast(err.message, true);
                    await renderConfigView();
                  }
                },
                onDeleteRow: async ({ row }) => {
                  if (!row.id) return;
                  if (!(await showConfirmModal('¿Eliminar este campo personalizado?'))) return;
                  try {
                    await api(`/api/custom-fields/${row.id}`, { method: 'DELETE' });
                    toast('Campo eliminado');
                    await renderConfigView();
                  } catch (err) { toast(err.message, true); }
                },
              });
            },
          },
          {
            id: 'impresoras',
            label: 'Impresoras',
            onMount: (panelEl) => mountImpresorasTab(panelEl),
          },
          {
            id: 'etiquetas',
            label: 'Etiquetas',
            onMount: (panelEl) => mountEtiquetasTab(panelEl),
          },
          {
            id: 'logistica',
            label: 'Logística',
            onMount: async (panelEl) => {
              panelEl.innerHTML = '<div class="card"><div class="card-header"><div><h2>Proveedores logísticos</h2></div></div><div id="logistica-body"><p class="muted">Cargando…</p></div></div>';
              const host = panelEl.querySelector('#logistica-body');
              const PROVEEDORES = [
                ['correo_argentino', 'Correo Argentino (MiCorreo/Paq.ar)'],
                ['andreani', 'Andreani'],
                ['oca', 'OCA'],
                ['ocasa', 'OCASA'],
              ];
              const nombreDe = (k) => PROVEEDORES.find(([v]) => v === k)?.[1] || k;
              let configuradosSet = new Set();

              const dibujarFormulario = async (proveedor, { alta = false } = {}) => {
                const formHost = host.querySelector('#log-form-host');
                if (!formHost) return;
                const cfg = await api(`/api/config/logistica?proveedor=${encodeURIComponent(proveedor)}`).catch(() => null);
                if (!cfg) { formHost.innerHTML = '<p class="muted">No se pudo cargar la configuración logística.</p>'; return; }
                formHost.innerHTML = `
                  <div class="form-grid">
                    ${alta
                      ? `<label><span>Proveedor</span><select id="log-prov">${PROVEEDORES.filter(([v]) => v === proveedor || !configuradosSet.has(v)).map(([v, l]) => `<option value="${v}" ${v === proveedor ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`
                      : `<label><span>Proveedor</span><input type="text" value="${esc(nombreDe(proveedor))}" readonly /></label>`}
                    <label><span>Entorno</span><select id="log-entorno"><option value="homologacion" ${cfg.entorno === ENTORNOS_AFIP.HOMOLOGACION ? 'selected' : ''}>Homologación</option><option value="${ENTORNOS_AFIP.PRODUCCION}" ${cfg.entorno === ENTORNOS_AFIP.PRODUCCION ? 'selected' : ''}>Producción</option></select></label>
                    <label><span>URL de la API (opcional)</span><input type="text" id="log-url" value="${esc(cfg.api_url || '')}" placeholder="https://api.proveedor.com" /></label>
                    <label><span>Contrato</span><input type="text" id="log-contrato" value="${esc(cfg.contrato || '')}" /></label>
                    <label><span>Nro. de cliente</span><input type="text" id="log-cliente" value="${esc(cfg.cliente_id || '')}" /></label>
                    <label><span>Usuario</span><input type="text" id="log-usuario" value="" placeholder="${cfg.usuario ? 'Guardado (dejar vacío para no cambiar)' : ''}" autocomplete="off" /></label>
                    <label><span>Clave</span><input type="password" id="log-clave" value="" placeholder="${cfg.password ? 'Guardada (dejar vacío para no cambiar)' : ''}" autocomplete="new-password" /></label>
                    <label><span>API Key</span><input type="password" id="log-apikey" value="" placeholder="${cfg.api_key ? 'Guardada (dejar vacío para no cambiar)' : ''}" autocomplete="new-password" /></label>
                    <label class="switch-field"><input type="checkbox" id="log-activo" ${cfg.activo ? 'checked' : ''} /><span>Activo</span></label>
                  </div>
                  <div class="actions">
                    <button type="button" class="btn btn-primary" id="log-guardar">Guardar proveedor logístico</button>
                    <button type="button" class="btn" id="log-cancelar">Cancelar</button>
                  </div>`;
                formHost.querySelector('#log-prov')?.addEventListener('change', (e) => dibujarFormulario(e.target.value, { alta: true }));
                formHost.querySelector('#log-cancelar')?.addEventListener('click', () => { formHost.innerHTML = ''; });
                formHost.querySelector('#log-guardar')?.addEventListener('click', async () => {
                  const provActual = formHost.querySelector('#log-prov')?.value || proveedor;
                  try {
                    await api('/api/config/logistica', { method: 'PUT', body: {
                      proveedor: provActual,
                      entorno: formHost.querySelector('#log-entorno')?.value || ENTORNOS_AFIP.HOMOLOGACION,
                      api_url: formHost.querySelector('#log-url')?.value || '',
                      contrato: formHost.querySelector('#log-contrato')?.value || '',
                      cliente_id: formHost.querySelector('#log-cliente')?.value || '',
                      usuario: formHost.querySelector('#log-usuario')?.value || '',
                      password: formHost.querySelector('#log-clave')?.value || '',
                      api_key: formHost.querySelector('#log-apikey')?.value || '',
                      activo: formHost.querySelector('#log-activo')?.checked ? 1 : 0,
                    } });
                    toast('Proveedor logístico guardado');
                    await dibujarLista();
                  } catch (err) { toast(err.message, true); }
                });
              };

              const dibujarLista = async () => {
                const lista = await api('/api/config/logistica/lista').catch(() => null);
                if (!lista) { host.innerHTML = '<p class="muted">No se pudo cargar la configuración logística.</p>'; return; }
                configuradosSet = new Set(lista.map((c) => c.proveedor));
                const libres = PROVEEDORES.filter(([v]) => !configuradosSet.has(v));
                host.innerHTML = `
                  <p class="muted">Credenciales por proveedor para cotizar, crear envíos y consultar tracking. Se guardan cifradas y nunca se muestran al volver a entrar. OCA y OCASA requieren contrato comercial activo.</p>
                  <div id="log-lista"></div>
                  <div class="actions">
                    <button type="button" class="btn btn-primary" id="log-agregar" ${libres.length ? '' : 'disabled'}>+ Agregar proveedor</button>
                    ${libres.length ? '' : '<span class="muted text-xs">Ya están los cuatro proveedores dados de alta.</span>'}
                  </div>
                  <div id="log-form-host" class="mt-md"></div>`;
                renderDataTable(host.querySelector('#log-lista'), {
                  rows: lista,
                  selectable: false,
                  paginate: false,
                  emptyText: 'Todavía no hay proveedores logísticos configurados.',
                  columns: [
                    { key: 'proveedor', label: 'Proveedor', render: (r) => esc(nombreDe(r.proveedor)) },
                    { key: 'entorno', label: 'Entorno', render: (r) => r.entorno === ENTORNOS_AFIP.PRODUCCION ? 'Producción' : 'Homologación' },
                    { key: 'contrato', label: 'Contrato' },
                    { key: 'cliente_id', label: 'Nro. de cliente' },
                    { key: 'credenciales', label: 'Credenciales', render: (r) => [r.tiene_usuario && 'Usuario', r.tiene_password && 'Clave', r.tiene_api_key && 'API Key'].filter(Boolean).join(', ') || '—' },
                    { key: 'activo', label: 'Estado', render: (r) => r.activo ? '<span class="badge badge-ok">Activo</span>' : '<span class="badge badge-muted">Inactivo</span>' },
                  ],
                  actions: [
                    { label: 'Editar', className: 'btn btn-sm', onClick: (r) => dibujarFormulario(r.proveedor) },
                    {
                      label: 'Quitar', className: 'btn btn-sm btn-danger',
                      onClick: async (r) => {
                        if (!(await showConfirmModal(`¿Quitar la configuración de ${nombreDe(r.proveedor)}? Se borran sus credenciales guardadas.`))) return;
                        try {
                          await api(`/api/config/logistica?proveedor=${encodeURIComponent(r.proveedor)}`, { method: 'DELETE' });
                          toast('Proveedor logístico quitado');
                          await dibujarLista();
                        } catch (err) { toast(err.message, true); }
                      },
                    },
                  ],
                });
                host.querySelector('#log-agregar')?.addEventListener('click', () => dibujarFormulario(libres[0][0], { alta: true }));
              };

              await dibujarLista();
            },
          },
          {
            id: 'presets_rubro',
            label: 'Rubros y presets',
            onMount: async (panelEl) => {
              panelEl.innerHTML = '<div class="card"><div class="card-header"><div><h2>Preset por rubro</h2></div></div><div id="preset-rubro-body"><p class="muted">Cargando…</p></div></div>';
              const host = panelEl.querySelector('#preset-rubro-body');
              const presets = await api('/api/config/presets-rubro').catch(() => null);
              if (!presets) { host.innerHTML = '<p class="muted">No se pudieron cargar los presets de rubro.</p>'; return; }
              host.innerHTML = `
                <p class="muted">Agrega unidades, categorías, atributos, etapas de producción y apps recomendadas según el rubro, sin borrar lo que ya existe. Aplicarlo dos veces no duplica datos.</p>
                <div class="form-grid">
                  <label><span>Preset de rubro</span><select id="preset-rubro-select">${presets.map((pr) => `<option value="${esc(pr.id)}">${esc(pr.nombre)}</option>`).join('')}</select></label>
                </div>
                <p id="preset-rubro-desc" class="muted"></p>
                <div class="actions"><button type="button" class="btn btn-primary" id="preset-rubro-aplicar">Aplicar preset</button></div>`;
              const sel = host.querySelector('#preset-rubro-select');
              const desc = host.querySelector('#preset-rubro-desc');
              const syncDesc = () => { const pr = presets.find((x) => x.id === sel.value); desc.textContent = pr ? `${pr.descripcion} Apps recomendadas: ${(pr.apps_recomendadas || []).join(', ')}.` : ''; };
              sel?.addEventListener('change', syncDesc);
              if (presets.some((pr) => pr.id === 'calzado')) sel.value = 'calzado';
              syncDesc();
              host.querySelector('#preset-rubro-aplicar')?.addEventListener('click', async () => {
                if (!(await showConfirmModal('¿Aplicar este preset de rubro? Solo se agrega lo que falte.'))) return;
                try {
                  const res = await api('/api/config/aplicar-preset', { method: 'POST', body: { preset_id: sel.value } });
                  const a = res?.agregados || {};
                  toast(`Preset aplicado: ${a.unidades || 0} unidades, ${a.categorias || 0} categorías, ${a.atributos || 0} atributos y ${a.etapas || 0} etapas nuevas.`);
                } catch (err) { toast(err.message, true); }
              });
            },
          },
          {
            id: 'spool',
            label: 'Monitor Spool',
            onMount: (panelEl) => mountSpoolTab(panelEl),
          },
          {
            id: 'backups_drive',
            label: 'Backups y Drive',
            onMount: async (panelEl) => {
              panelEl.innerHTML = '<div class="card"><div class="card-header"><div><h2>Backups locales y Google Drive</h2></div></div><div id="bk-drive-body"><p class="muted">Cargando…</p></div></div>';
              const host = panelEl.querySelector('#bk-drive-body');
              const fmtBytes = (n) => { const v = Number(n || 0); return v >= 1048576 ? `${(v / 1048576).toFixed(1)} MB` : v >= 1024 ? `${(v / 1024).toFixed(1)} KB` : `${v} B`; };
              const dibujar = async () => {
                const cfg = await api('/api/config/google-drive').catch(() => null);
                const cfgS3 = await api('/api/config/s3').catch(() => null);
                const registros = await api('/api/config/backups?limit=30').catch(() => []);
                if (!cfg) { host.innerHTML = '<p class="muted">No se pudo cargar la configuración de backups.</p>'; return; }
                const opcionesFrec = [['manual', 'Solo manual'], ['diario', 'Diario'], ['semanal', 'Semanal']].map(([v, l]) => `<option value="${v}" ${cfg.frecuencia_backup === v ? 'selected' : ''}>${l}</option>`).join('');
                host.innerHTML = `
                  <p><span class="muted">Estado:</span> ${cfg.conectado ? '<span class="badge badge-ok">Conectado a Google Drive</span>' : '<span class="badge badge-warn">Sin conectar</span>'}</p>
                  <div class="form-grid">
                    <label>Client ID de Google<input type="text" id="bk-client-id" class="input" value="${esc(cfg.client_id || '')}"></label>
                    <label>Client Secret<input type="password" id="bk-client-secret" class="input" placeholder="${cfg.has_client_secret ? '••••••••' : ''}" autocomplete="new-password"></label>
                    <label>URI de redirección (opcional)<input type="text" id="bk-redirect" class="input" value="${esc(cfg.redirect_uri || '')}"></label>
                    <label>Frecuencia del respaldo<select id="bk-frecuencia" class="input">${opcionesFrec}</select></label>
                    <label>Retención remota (respaldos)<input type="number" id="bk-retencion" class="input" min="1" max="365" value="${esc(cfg.retencion_remota ?? 14)}"></label>
                  </div>
                  <div class="actions mt-md">
                    <button type="button" class="btn btn-secondary" id="bk-guardar">Guardar</button>
                    <button type="button" class="btn btn-primary" id="bk-conectar">Conectar Google Drive</button>
                    ${cfg.conectado ? '<button type="button" class="btn" id="bk-desconectar">Desconectar</button>' : ''}
                    <button type="button" class="btn btn-primary" id="bk-respaldar">Respaldar ahora</button>
                  </div>
                  <p class="muted mt-md">El permiso solicitado alcanza solo a los archivos creados por la aplicación (carpeta «Vagnora Backups» en Drive). El secreto y los tokens se guardan cifrados y nunca se muestran. Cada respaldo también queda en el servidor.</p>
                  <h3 class="mt-md">Almacenamiento S3 compatible</h3>
                  <p><span class="muted">Estado:</span> ${cfgS3?.configurado ? '<span class="badge badge-ok">Configurado</span>' : '<span class="badge badge-warn">Sin configurar</span>'}</p>
                  <div class="form-grid">
                    <label class="switch-field"><input type="checkbox" id="s3-activo" ${Number(cfgS3?.activo) === 1 ? 'checked' : ''}><span>Activo</span></label>
                    <label>Endpoint<input type="text" id="s3-endpoint" class="input" placeholder="https://s3.example.com o https://cuenta.r2.cloudflarestorage.com" value="${esc(cfgS3?.endpoint || '')}"></label>
                    <label>Región<input type="text" id="s3-region" class="input" value="${esc(cfgS3?.region || 'us-east-1')}"></label>
                    <label>Bucket<input type="text" id="s3-bucket" class="input" value="${esc(cfgS3?.bucket || '')}"></label>
                    <label>Prefijo (carpeta)<input type="text" id="s3-prefix" class="input" value="${esc(cfgS3?.prefix || '')}"></label>
                    <label>Estilo de URL<select id="s3-urlstyle" class="input">
                      <option value="virtual" ${cfgS3?.url_style === 'virtual' ? 'selected' : ''}>Virtual (bucket.host)</option>
                      <option value="path" ${cfgS3?.url_style === 'path' ? 'selected' : ''}>Path (endpoint/bucket)</option>
                    </select></label>
                    <label>Access Key ID<input type="text" id="s3-access" class="input" placeholder="${cfgS3?.has_access_key ? '••••••••' : ''}" autocomplete="off"></label>
                    <label>Secret Access Key<input type="password" id="s3-secret" class="input" placeholder="${cfgS3?.has_secret_key ? '••••••••' : ''}" autocomplete="new-password"></label>
                    <label>Frecuencia del respaldo (S3)<select id="s3-frecuencia" class="input">${[['manual', 'Solo manual'], ['diario', 'Diario'], ['semanal', 'Semanal']].map(([v, l]) => `<option value="${v}" ${cfgS3?.frecuencia_backup === v ? 'selected' : (v === 'diario' && !cfgS3?.frecuencia_backup ? 'selected' : '')}>${l}</option>`).join('')}</select></label>
                    <label>Retención remota (respaldos)<input type="number" id="s3-retencion" class="input" min="1" max="365" value="${esc(cfgS3?.retencion_cantidad ?? 7)}"></label>
                    <label class="switch-field"><input type="checkbox" id="s3-cifrar" ${Number(cfgS3?.cifrar_backup ?? 1) === 1 ? 'checked' : ''}><span>Cifrar respaldo</span></label>
                  </div>
                  <div class="actions mt-md">
                    <button type="button" class="btn btn-secondary" id="s3-guardar">Guardar S3</button>
                    <button type="button" class="btn btn-secondary" id="s3-probar">Probar conexión</button>
                  </div>
                  <p class="muted mt-md">Compatible con AWS S3, Cloudflare R2, Backblaze B2, MinIO y Garage. Las claves se guardan cifradas y nunca se muestran. Con «cifrar respaldo» activo, el ZIP comprimido viaja cifrado (AES-256-GCM).</p>
                  <div class="card-body mt-md"><h3>Salud y umbrales</h3><div id="bk-salud"><p class="muted">Cargando…</p></div></div>
                  <div class="card-body mt-md"><h3>Ensayos de recuperación (restore drills)</h3>
                    <p class="muted">El ensayo restaura el último respaldo correcto en una base temporal, verifica su integridad y registra la evidencia. Un ensayo <strong>ok</strong> reciente es el requisito del gate de respaldo previo a migrar en producción. Se corre solo cada 30 días; forzalo acá cuando necesites evidencia reciente.</p>
                    <div class="actions"><button type="button" class="btn btn-secondary" id="bk-forzar-drill">Forzar ensayo ahora</button></div>
                    <div id="bk-drills" class="mt-md"><p class="muted">Cargando…</p></div>
                  </div>
                  <div class="card-body mt-md"><h3>Restaurar desde un archivo</h3>
                    <p class="muted">Subí un respaldo <code>.zip</code> o <code>.zip.enc</code> descargado: se verifica y se crea una base <strong>nueva</strong> con ese contenido, sin tocar la base actual. Después la elegís en Bases de datos.</p>
                    <div class="actions"><input type="file" id="bk-restaurar-archivo" class="input" accept=".zip,.enc"><button type="button" class="btn btn-secondary" id="bk-restaurar-archivo-btn">Restaurar archivo</button></div>
                  </div>
                  <div class="card-body mt-md"><h3>Historial de respaldos</h3><div id="bk-historial"></div></div>`;
                const leerConfig = () => ({
                  client_id: host.querySelector('#bk-client-id')?.value || '',
                  client_secret: host.querySelector('#bk-client-secret')?.value || undefined,
                  redirect_uri: host.querySelector('#bk-redirect')?.value || '',
                  frecuencia_backup: host.querySelector('#bk-frecuencia')?.value || 'manual',
                  retencion_remota: Number(host.querySelector('#bk-retencion')?.value || 14),
                });
                const leerConfigS3 = () => {
                  const access = host.querySelector('#s3-access')?.value?.trim() || '';
                  const secret = host.querySelector('#s3-secret')?.value?.trim() || '';
                  return {
                    activo: host.querySelector('#s3-activo')?.checked ? 1 : 0,
                    endpoint: host.querySelector('#s3-endpoint')?.value || '',
                    region: host.querySelector('#s3-region')?.value || 'us-east-1',
                    bucket: host.querySelector('#s3-bucket')?.value || '',
                    prefix: host.querySelector('#s3-prefix')?.value || '',
                    url_style: host.querySelector('#s3-urlstyle')?.value || 'virtual',
                    ...(access ? { access_key_id: access } : {}),
                    ...(secret ? { secret_access_key: secret } : {}),
                    cifrar_backup: host.querySelector('#s3-cifrar')?.checked ? 1 : 0,
                    frecuencia_backup: host.querySelector('#s3-frecuencia')?.value || 'diario',
                    retencion_cantidad: Number(host.querySelector('#s3-retencion')?.value || 7),
                  };
                };
                host.querySelector('#s3-guardar')?.addEventListener('click', async () => {
                  try { await api('/api/config/s3', { method: 'PUT', body: leerConfigS3() }); toast('Configuración S3 guardada'); await dibujar(); }
                  catch (err) { toast(err.message, true); }
                });
                host.querySelector('#s3-probar')?.addEventListener('click', async () => {
                  try { await api('/api/config/s3/probar', { method: 'POST', body: leerConfigS3() }); toast('Conexión S3 correcta'); }
                  catch (err) { toast(err.message, true); }
                });
                host.querySelector('#bk-guardar')?.addEventListener('click', async () => {
                  try { await api('/api/config/google-drive', { method: 'PUT', body: leerConfig() }); toast('Configuración de Drive guardada'); await dibujar(); }
                  catch (err) { toast(err.message, true); }
                });
                host.querySelector('#bk-conectar')?.addEventListener('click', async () => {
                  try {
                    await api('/api/config/google-drive', { method: 'PUT', body: leerConfig() });
                    const res = await api('/api/config/google-drive/oauth/url');
                    if (res?.url) window.open(res.url, '_blank');
                  } catch (err) { toast(err.message, true); }
                });
                host.querySelector('#bk-desconectar')?.addEventListener('click', async () => {
                  if (!(await showConfirmModal('¿Desconectar la cuenta de Google Drive? Se borran los tokens guardados; los respaldos ya subidos quedan en Drive.', { title: 'Desconectar Drive', confirmText: 'Desconectar' }))) return;
                  try { await api('/api/config/google-drive/disconnect', { method: 'POST', body: {} }); toast('Cuenta de Google Drive desconectada'); await dibujar(); }
                  catch (err) { toast(err.message, true); }
                });
                host.querySelector('#bk-respaldar')?.addEventListener('click', async (ev) => {
                  const btn = ev.currentTarget;
                  btn.disabled = true;
                  try {
                    const reg = await api('/api/config/backups/generar', { method: 'POST', body: {} });
                    toast(reg?.estado === 'ok' ? 'Respaldo generado' : 'El respaldo falló; revisá el historial', reg?.estado !== 'ok');
                    await dibujar();
                  } catch (err) { toast(err.message, true); btn.disabled = false; }
                });
                host.querySelector('#bk-forzar-drill')?.addEventListener('click', async (ev) => {
                  const btn = ev.currentTarget;
                  btn.disabled = true;
                  try {
                    const res = await api('/api/config/backups/drill', { method: 'POST', body: {} });
                    toast(res?.ok ? `Ensayo de recuperación OK: ${res.detalle || ''}` : `El ensayo falló: ${res?.detalle || 'sin detalle'}`, !res?.ok);
                    await dibujar();
                  } catch (err) { toast(err.message, true); btn.disabled = false; }
                });
                const saludHost = host.querySelector('#bk-salud');
                if (saludHost) {
                  const estadoOp = await api('/api/config/estado-operativo').catch(() => null);
                  if (!estadoOp) {
                    saludHost.innerHTML = '<p class="muted">No se pudo cargar la salud operativa.</p>';
                  } else {
                    const m = estadoOp.metricas || {};
                    const a = estadoOp.alertas || [];
                    saludHost.innerHTML = `
                      <p><span class="muted">Base:</span> ${esc(m.db_mb ?? 0)} MB · <span class="muted">WAL:</span> ${esc(m.wal_mb ?? 0)} MB · <span class="muted">Último respaldo:</span> ${m.ultimo_backup_horas === null || m.ultimo_backup_horas === undefined ? 'sin registro' : `${esc(m.ultimo_backup_horas)} h`} · <span class="muted">Correos fallidos 24 h:</span> ${esc(m.mail_errores_24h ?? 0)} · <span class="muted">POS pendientes de CAE:</span> ${esc(m.pos_pendientes_cae ?? 0)} · <span class="muted">Atraso máx. de colas:</span> ${m.cola_atraso_max_seg === null || m.cola_atraso_max_seg === undefined ? '—' : `${Math.round(Number(m.cola_atraso_max_seg) / 60)} min`} · <span class="muted">Consultas lentas (1 h):</span> ${esc(m.consultas_lentas_ultima_hora ?? 0)}</p>
                      ${a.length ? a.map(al => `<p><span class="badge badge-warn">${esc(al.mensaje)}</span></p>`).join('') : '<p><span class="badge badge-ok">Sin alertas por umbral</span></p>'}`;
                  }
                }
                const drillsHost = host.querySelector('#bk-drills');
                if (drillsHost) {
                  const drills = await api('/api/config/backups/drills').catch(() => []);
                  renderDataTable(drillsHost, {
                    rows: drills || [],
                    emptyText: 'Todavía no se corrió ningún ensayo de recuperación.',
                    columns: [
                      { label: 'Fecha', render: (r) => esc(fmtDateTime(r.ejecutado_en)) },
                      { label: 'Resultado', render: (r) => r.resultado === 'ok' ? '<span class="badge badge-ok">Correcto</span>' : '<span class="badge badge-danger">Fallido</span>' },
                      { label: 'Detalle', render: (r) => esc(r.detalle || '—') },
                      { label: 'Duración', align: 'right', render: (r) => `${esc(String(Math.round(Number(r.duracion_ms || 0) / 100) / 10))} s` },
                    ],
                  });
                }
                renderDataTable(host.querySelector('#bk-historial'), {
                  rows: registros || [],
                  emptyText: 'Todavía no se generó ningún respaldo.',
                  columns: [
                    { label: 'Fecha', render: (r) => esc(fmtDateTime(r.creado_en)) },
                    { label: 'Archivo', render: (r) => esc(r.archivo_nombre || '—') },
                    { label: 'Tamaño', align: 'right', render: (r) => esc(fmtBytes(r.tamano_bytes)) },
                    { label: 'Destino', render: (r) => r.destino === 'google_drive' ? '<span class="badge badge-ok">Google Drive</span>' : (r.destino === 's3' ? '<span class="badge badge-info">S3</span>' : '<span class="badge badge-muted">Local</span>') },
                    { label: 'Estado', render: (r) => r.estado === 'ok' ? '<span class="badge badge-ok">Correcto</span>' : '<span class="badge badge-danger">Error</span>' },
                    { label: 'Detalle', render: (r) => esc(r.error_detalle || '—') },
                    { label: 'Verificar', align: 'right', render: (r) => r.estado === 'ok' ? `<button type="button" class="btn btn-sm" data-verificar-restore="${esc(r.id)}">Verificar restore</button>` : '' },
                    { label: 'Descarga / recuperación', align: 'right', render: (r) => r.estado === 'ok' ? `<a class="btn btn-sm" href="/api/config/backups/${esc(r.id)}/descargar" download>Descargar</a> <button type="button" class="btn btn-sm" data-restaurar-backup="${esc(r.id)}" data-restaurar-archivo="${esc(r.archivo_nombre || '')}">Restaurar</button>` : '' },
                  ],
                });
                host.querySelectorAll('[data-verificar-restore]').forEach(btn => btn.addEventListener('click', async () => {
                  btn.disabled = true;
                  try {
                    const res = await api(`/api/config/backups/${btn.dataset.verificarRestore}/verificar`, { method: 'POST', body: {} });
                    const tablas = Object.entries(res.tablas || {}).map(([k, v]) => `${k}: ${v === null ? '—' : v}`).join(' · ');
                    toast(`Restore verificado: integridad ${res.integrity} · ${res.cifrado ? 'cifrado' : 'plano'} · ${tablas}`, !res.ok);
                  } catch (err) { toast(err.message, true); }
                  btn.disabled = false;
                }));
                host.querySelectorAll('[data-restaurar-backup]').forEach(btn => btn.addEventListener('click', async () => {
                  const archivo = btn.dataset.restaurarArchivo || 'el respaldo elegido';
                  if (!(await showConfirmModal(`¿Restaurar ${archivo}? Se crea una base nueva con ese contenido; la base actual no se toca. Después la elegís en Bases de datos.`, { title: 'Restaurar respaldo', confirmText: 'Restaurar en base nueva' }))) return;
                  btn.disabled = true;
                  try {
                    const res = await api(`/api/config/backups/${btn.dataset.restaurarBackup}/restaurar`, { method: 'POST', body: { confirmar: true } });
                    toast(`Restaurado en la base «${res.base_destino}». Cambiá a esa base desde Bases de datos para usarla.`);
                    await dibujar();
                  } catch (err) { toast(err.message, true); btn.disabled = false; }
                }));
                host.querySelector('#bk-restaurar-archivo-btn')?.addEventListener('click', async (ev) => {
                  const input = host.querySelector('#bk-restaurar-archivo');
                  const archivo = input?.files?.[0];
                  if (!archivo) { toast('Elegí primero un archivo de respaldo (.zip o .zip.enc).', true); return; }
                  if (!(await showConfirmModal(`¿Restaurar el archivo «${archivo.name}»? Se verifica y se crea una base nueva; la actual no se toca.`, { title: 'Restaurar archivo', confirmText: 'Restaurar en base nueva' }))) return;
                  const btn = ev.currentTarget;
                  btn.disabled = true;
                  try {
                    const buffer = await archivo.arrayBuffer();
                    const res = await api(`/api/config/backups/restaurar-archivo?confirmar=1&archivo=${encodeURIComponent(archivo.name)}`, { method: 'POST', body: buffer });
                    toast(`Restaurado en la base «${res.base_destino}». Cambiá a esa base desde Bases de datos para usarla.`);
                    await dibujar();
                  } catch (err) { toast(err.message, true); }
                  btn.disabled = false;
                });
              };
              await dibujar();
            },
          },
          {
            id: 'reportes_bi',
            label: 'Reportes a medida',
            onMount: async (panelEl) => {
              panelEl.innerHTML = '<div class="card"><div class="card-header"><div><h2>Reportes a medida</h2></div></div><div id="bi-host"><p class="muted">Cargando…</p></div></div>';
              const host = panelEl.querySelector('#bi-host');
              const fuentes = await api('/api/config/bi/fuentes').catch(() => []);
              if (!fuentes.length) { host.innerHTML = '<p class="muted">Tu usuario no tiene permiso para ver las fuentes de reportes.</p>'; return; }
              let fuenteActual = fuentes[0].clave;
              let resultado = null;
              const fuenteSel = () => fuentes.find((f) => f.clave === fuenteActual) || fuentes[0];
              const pintarResultado = (res) => {
                resultado = res;
                renderDataTable(host.querySelector('#bi-resultado'), {
                  rows: res.filas || [],
                  emptyText: 'Sin resultados para esta consulta.',
                  columns: (res.columnas || []).map((c) => ({ label: c.label, render: (r) => esc(r[c.campo] ?? '—') })),
                });
                const btnCsv = host.querySelector('#bi-exportar');
                if (btnCsv) btnCsv.disabled = !(res.filas || []).length;
                const btnPdf = host.querySelector('#bi-exportar-pdf');
                if (btnPdf) btnPdf.disabled = !(res.filas || []).length;
              };
              const exportarPdf = async () => {
                try {
                  const titulo = host.querySelector('#bi-nombre')?.value?.trim() || `Reporte ${fuenteActual}`;
                  const res = await api('/api/config/bi/exportar-pdf', { method: 'POST', body: { definicion: leerDefinicion(), titulo } });
                  const bytes = Uint8Array.from(atob(res.data_base64), (c) => c.charCodeAt(0));
                  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = res.filename || 'reporte.pdf';
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                } catch (err) { toast(err.message, true); }
              };
              const exportarCsv = () => {
                if (!resultado?.filas?.length) return;
                const celda = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
                const csv = [resultado.columnas.map((c) => celda(c.label)).join(';'),
                  ...resultado.filas.map((r) => resultado.columnas.map((c) => celda(r[c.campo])).join(';'))].join('\n');
                const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
                const a = document.createElement('a');
                a.href = url;
                a.download = `reporte-${fuenteActual}.csv`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              };
              const leerDefinicion = () => {
                const f = fuenteSel();
                const columnas = [...host.querySelectorAll('[data-bi-col]:checked')].map((el) => el.value);
                const filtros = [];
                const desde = host.querySelector('#bi-desde')?.value;
                const hasta = host.querySelector('#bi-hasta')?.value;
                if (f.campos.some((c) => c.campo === 'fecha')) {
                  if (desde) filtros.push({ campo: 'fecha', op: '>=', valor: desde });
                  if (hasta) filtros.push({ campo: 'fecha', op: '<=', valor: `${hasta}T23:59:59` });
                }
                const agrupar = host.querySelector('#bi-agrupar')?.value || null;
                const agrupar2 = host.querySelector('#bi-agrupar2')?.value || null;
                const fnAgg = host.querySelector('#bi-agg-fn')?.value || 'ninguno';
                const campoAgg = host.querySelector('#bi-agg-campo')?.value || '';
                const agregados = fnAgg !== 'ninguno' && campoAgg ? [{ campo: campoAgg, fn: fnAgg }] : [];
                return { fuente: fuenteActual, columnas, agrupar: agrupar || null, agrupar2: agrupar ? (agrupar2 || null) : null, agregados, filtros, limite: 500 };
              };
              const ejecutarActual = async () => {
                try {
                  const res = await api('/api/config/bi/ejecutar', { method: 'POST', body: leerDefinicion() });
                  pintarResultado(res);
                } catch (err) { toast(err.message, true); }
              };
              const dibujar = async () => {
                const definiciones = await api('/api/config/bi/definiciones').catch(() => []);
                const f = fuenteSel();
                const tieneFecha = f.campos.some((c) => c.campo === 'fecha');
                host.innerHTML = `
                  <p class="muted">Armá tu consulta con campos permitidos: nunca escribís SQL. Podés agrupar, agregar (suma/promedio/mín/máx/conteo) y guardar la definición para reutilizarla o exportarla.</p>
                  <div class="form-grid">
                    <label>Fuente<select id="bi-fuente" class="input">${fuentes.map((x) => `<option value="${esc(x.clave)}" ${x.clave === fuenteActual ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
                    <label>Agrupar por<select id="bi-agrupar" class="input"><option value="">Sin agrupar</option>${f.campos.map((c) => `<option value="${esc(c.campo)}">${esc(c.label)}</option>`).join('')}</select></label>
                    <label>Y agrupar por (2º)<select id="bi-agrupar2" class="input"><option value="">Sin segunda agrupación</option>${f.campos.map((c) => `<option value="${esc(c.campo)}">${esc(c.label)}</option>`).join('')}</select></label>
                    <label>Agregado<select id="bi-agg-fn" class="input"><option value="ninguno">Ninguno</option><option value="sum">Suma</option><option value="count">Conteo</option><option value="avg">Promedio</option><option value="min">Mínimo</option><option value="max">Máximo</option></select></label>
                    <label>Campo del agregado<select id="bi-agg-campo" class="input">${f.camposNumericos.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select></label>
                    ${tieneFecha ? `<label>Desde<input type="date" id="bi-desde" class="input"></label><label>Hasta<input type="date" id="bi-hasta" class="input"></label>` : ''}
                  </div>
                  <h3 class="mt-md">Columnas</h3>
                  <div class="checkbox-group">
                    ${f.campos.map((c) => `<label class="checkbox-field"><input type="checkbox" data-bi-col value="${esc(c.campo)}" ${c.campo === 'fecha' || c.campo === 'total' ? 'checked' : ''}><span>${esc(c.label)}</span></label>`).join('')}
                  </div>
                  <div class="actions mt-md">
                    <button type="button" class="btn btn-primary" id="bi-ejecutar">Ejecutar</button>
                    <button type="button" class="btn btn-secondary" id="bi-exportar" disabled>Exportar CSV</button>
                    <button type="button" class="btn btn-secondary" id="bi-exportar-pdf" disabled>Exportar PDF</button>
                  </div>
                  <div class="card-body mt-md"><div id="bi-resultado"></div></div>
                  <h3 class="mt-md">Guardar esta consulta</h3>
                  <div class="form-grid">
                    <label>Nombre<input type="text" id="bi-nombre" class="input" placeholder="Ej. Margen mensual por canal"></label>
                  </div>
                  <div class="actions mt-md"><button type="button" class="btn btn-secondary" id="bi-guardar">Guardar definición</button></div>
                  <div class="card-body mt-md"><h3>Definiciones guardadas</h3><div id="bi-defs"></div></div>`;
                renderDataTable(host.querySelector('#bi-defs'), {
                  rows: definiciones || [],
                  emptyText: 'Todavía no guardaste ninguna definición.',
                  columns: [
                    { label: 'Nombre', render: (r) => esc(r.nombre || '—') },
                    { label: 'Fuente', render: (r) => esc(r.fuente || '—') },
                    {
                      label: 'Acciones', align: 'right',
                      render: (r) => `<button type="button" class="btn btn-sm" data-bi-ejecutar-def="${esc(r.id)}">Ejecutar</button> <button type="button" class="btn btn-sm btn-danger" data-bi-borrar-def="${esc(r.id)}">Borrar</button>`,
                    },
                  ],
                });
                host.querySelector('#bi-fuente')?.addEventListener('change', (ev) => { fuenteActual = ev.target.value; dibujar(); });
                host.querySelector('#bi-ejecutar')?.addEventListener('click', ejecutarActual);
                host.querySelector('#bi-exportar')?.addEventListener('click', exportarCsv);
                host.querySelector('#bi-exportar-pdf')?.addEventListener('click', exportarPdf);
                host.querySelector('#bi-guardar')?.addEventListener('click', async () => {
                  const nombre = host.querySelector('#bi-nombre')?.value?.trim();
                  if (!nombre) { toast('Poné un nombre a la definición.', true); return; }
                  try {
                    await api('/api/config/bi/definiciones', { method: 'POST', body: { nombre, fuente: fuenteActual, definicion: leerDefinicion() } });
                    toast('Definición guardada');
                    await dibujar();
                  } catch (err) { toast(err.message, true); }
                });
                host.querySelectorAll('[data-bi-ejecutar-def]').forEach((btn) => btn.addEventListener('click', async () => {
                  try {
                    const res = await api(`/api/config/bi/definiciones/${btn.dataset.biEjecutarDef}/ejecutar`, { method: 'POST', body: {} });
                    pintarResultado(res);
                    host.querySelector('#bi-resultado')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  } catch (err) { toast(err.message, true); }
                }));
                host.querySelectorAll('[data-bi-borrar-def]').forEach((btn) => btn.addEventListener('click', async () => {
                  if (!(await showConfirmModal('¿Borrar esta definición guardada?', { title: 'Borrar definición', confirmText: 'Borrar' }))) return;
                  try { await api(`/api/config/bi/definiciones/${btn.dataset.biBorrarDef}`, { method: 'DELETE' }); await dibujar(); }
                  catch (err) { toast(err.message, true); }
                }));
                if (resultado) pintarResultado(resultado);
              };
              await dibujar();
            },
          },
        ],
      },
      onTabChange: (tabId) => { activeConfigTab = tabId; },
    });
  };

  draw();
}
