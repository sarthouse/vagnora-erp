import { api, toast } from '../../../lib/api.js';
import { TIPOS_PLAN_CUENTA, TIPOS_PRODUCTO, TIPOS_IMPUESTO, DOMINIOS_COMERCIALES, CARACTERES_DOCUMENTO, LENGUAJES_IMPRESION, ESTRATEGIAS_SALIDA_STOCK, PARAMETROS_COSTO_CANAL } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtNum, fmtPct, compressImageToDataUrl, renderActionBtn, badgeMargenPct } from '../../../lib/format.js';
import { copiarTablaComoImagen } from '../../../lib/copyTableImage.js';
import { PLANTILLA_FIELD_LABELS } from '../plantillaFields.js';
import { mountRichEditor } from '../../../lib/engine/richEditorEngine.js';
import { navigate } from '../../../router.js';
import { mountMultiSelect } from '../../../lib/autocomplete.js';
import { quickCreateProveedor } from '../../contactos/components/quickCreateContacto.js';
import { quickCreateCategoria } from '../components/quickCreateProducto.js';
import { mountViewSchema, renderDataTable, renderSpreadsheetTable, showFormModal } from '../../../lib/engine/index.js';
import { generateEan13, printEtiquetasRapido } from '../../../lib/barcodeScanner.js';
import { fetchCustomFieldDefs, renderCustomFieldsSection, withCustomFieldColumns, isCustomFieldKey, extractCustomFieldPatch } from '../../../lib/customFieldsHelper.js';
import { openAjusteStockModal } from '../components/ajusteStockModal.js';

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};


export async function renderPlantillaFormView({ id } = {}) {
  const root = document.getElementById('app-view');
  const isEdit = Boolean(id);

  const [config, todosImpuestos, proveedores, existing, planCuentas, tarifasCompra, listasPrecios, lpItemsPlantilla, historialPrecios, pltCfDefs, prodCfDefs, wooConfig] = await Promise.all([
    api('/api/config'),
    api('/api/impuestos?solo_activos=1').catch(loadFailed([])),
    api('/api/contactos?es_proveedor=1'),
    isEdit ? api(`/api/plantillas/${id}`) : Promise.resolve(null),
    api('/api/tesoreria/plan-cuentas').catch(loadFailed([])),
    isEdit ? api(`/api/producto-proveedores?plantilla_id=${id}`).catch(loadFailed([])) : Promise.resolve([]),
    isEdit ? api('/api/listas-precios?solo_activos=1').catch(loadFailed([])) : Promise.resolve([]),
    isEdit ? api(`/api/listas-precios/items?plantilla_id=${id}`).catch(loadFailed([])) : Promise.resolve([]),
    isEdit ? api(`/api/plantillas/${id}/historial-precios`).catch(loadFailed([])) : Promise.resolve([]),
    fetchCustomFieldDefs('producto_plantillas'),
    fetchCustomFieldDefs('productos'),
    isEdit ? api('/api/woo/config').catch(() => null) : Promise.resolve(null),
  ]);
  const cuentasImputables = (planCuentas || []).filter(c => c.activo !== 0 && c.imputable !== 0);
  const cuentasIngreso = cuentasImputables.filter(c => c.tipo === TIPOS_PLAN_CUENTA.INGRESO);
  const cuentasEgreso = cuentasImputables.filter(c => c.tipo === TIPOS_PLAN_CUENTA.EGRESO || c.tipo === TIPOS_PLAN_CUENTA.ACTIVO);

  const categorias = config.categorias || [];
  const unidades = config.unidades || [];
  const globalVariantes = config.variantes || [];
  const defaultIva = Number(config.empresa?.alicuota_iva_ventas_defecto ?? config.empresa?.alicuota_iva_defecto ?? 21);
  const defaultIvaCompra = Number(config.empresa?.alicuota_iva_compras_defecto ?? config.empresa?.alicuota_iva_defecto ?? 21);

  const impuestosVentaOpts = (todosImpuestos || [])
    .filter(i => i.aplica_a === DOMINIOS_COMERCIALES.VENTAS || i.aplica_a === CARACTERES_DOCUMENTO.AMBOS || !i.aplica_a)
    .map(i => ({ value: String(i.id), label: `${i.nombre} (${i.alicuota_defecto}%)`, sublabel: i.tipo?.toUpperCase(), raw: i }));
  const impuestosCompraOpts = (todosImpuestos || [])
    .filter(i => i.aplica_a === DOMINIOS_COMERCIALES.COMPRAS || i.aplica_a === CARACTERES_DOCUMENTO.AMBOS || !i.aplica_a)
    .map(i => ({ value: String(i.id), label: `${i.nombre} (${i.alicuota_defecto}%)`, sublabel: i.tipo?.toUpperCase(), raw: i }));

  const defaultVentaIvaTax = (todosImpuestos || []).find(i => i.tipo === TIPOS_IMPUESTO.IVA && Number(i.alicuota_defecto) === defaultIva && (i.aplica_a === DOMINIOS_COMERCIALES.VENTAS || i.aplica_a === CARACTERES_DOCUMENTO.AMBOS));
  const defaultCompraIvaTax = (todosImpuestos || []).find(i => i.tipo === TIPOS_IMPUESTO.IVA && Number(i.alicuota_defecto) === defaultIvaCompra && (i.aplica_a === DOMINIOS_COMERCIALES.COMPRAS || i.aplica_a === CARACTERES_DOCUMENTO.AMBOS));

  const qs = new URLSearchParams(window.location.search);
  const preFabrica = qs.get('se_fabrica') === '1';
  const preProveedorId = qs.get('proveedor_id') || '';

  const pt = existing?.plantilla || {
    nombre: '',
    codigo: '',
    descripcion: '',
    tipo: TIPOS_PRODUCTO.ALMACENABLE,
    categoria: preFabrica ? (categorias.find(c => /modelo/i.test(c.nombre))?.nombre || categorias[0]?.nombre || 'Otros insumos') : (categorias[0]?.nombre || 'Otros insumos'),
    udm: preFabrica ? (unidades.find(u => /par/i.test(u.nombre))?.nombre || unidades[0]?.nombre || 'unidades') : (unidades[0]?.nombre || 'unidades'),
    alicuota_iva: defaultIva,
    alicuota_iva_compra: defaultIvaCompra,
    impuestos_venta_ids: defaultVentaIvaTax ? [defaultVentaIvaTax.id] : [],
    impuestos_compra_ids: defaultCompraIvaTax ? [defaultCompraIvaTax.id] : [],
    proveedor_id: preProveedorId,
    lead_time_dias: 0,
    garantia_meses: 0,
    se_fabrica: preFabrica ? 1 : 0,
    se_compra: preFabrica ? 0 : 1,
    se_vende: 1,
    atributos: [],
  };
  const variantes = existing?.variantes || [];
  const recetas = existing?.recetas || [];

  const globalAttrMap = new Map();
  for (const v of globalVariantes) {
    if (!globalAttrMap.has(v.atributo)) globalAttrMap.set(v.atributo, []);
    globalAttrMap.get(v.atributo).push(v.valor);
  }

  const selectedAttrMap = new Map();
  for (const a of (pt.atributos || [])) {
    if (a?.atributo && Array.isArray(a.valores)) {
      selectedAttrMap.set(a.atributo, new Set(a.valores.map(String)));
      if (!globalAttrMap.has(a.atributo)) globalAttrMap.set(a.atributo, []);
      for (const val of a.valores.map(String)) {
        if (!globalAttrMap.get(a.atributo).includes(val)) globalAttrMap.get(a.atributo).push(val);
      }
    }
  }

  const totalStock = variantes.reduce((s, v) => s + (Number(v.stock) || 0), 0);
  const avgCosto = variantes.length ? variantes.reduce((s, v) => s + (Number(v.costo) || 0), 0) / variantes.length : 0;
  const avgPrecio = variantes.length ? variantes.reduce((s, v) => s + (Number(v.precio) || 0), 0) / variantes.length : 0;

  const attrsBoxHtml = `
    <div class="full">
      <span class="field-title">Atributos de Variantes (generan productos individuales al guardar)</span>
      <div id="pt-attrs-box" class="sx-76c454"></div>
    </div>
  `;

  const generalTabHtml = `
    <div class="card">
      <div class="card-body form-grid">
        ${!isEdit ? attrsBoxHtml : ''}

        <div class="full">
          <span class="field-title">Descripción</span>
          <div id="plt-descripcion-editor"></div>
        </div>

        <div class="full">
          <span class="field-title">Imagen del Producto</span>
          <div class="sx-b830ea">
            <img id="pt-img-preview" src="${esc(pt.imagen_data || '')}" class="img-thumb ${pt.imagen_data ? '' : 'hidden'}" alt="Imagen producto" />
            <input type="file" id="pt-img-file" accept="image/jpeg,image/png,image/webp" />
            <button type="button" id="btn-pt-img-clear" class="btn btn-sm ${pt.imagen_data ? '' : 'hidden'}">Quitar</button>
          </div>
        </div>

        <div id="plt-custom-fields-host" class="full"></div>
      </div>
    </div>
  `;

  const variantesTabHtml = isEdit ? `
    <div class="card mb-md">
      <div class="card-header"><h2>Atributos de Variantes</h2></div>
      <div class="card-body">${attrsBoxHtml}</div>
    </div>
    <div class="card mb-md">
      <div class="card-header">
        <div>
          <h2>Productos / Variantes (${variantes.length})</h2>
          <span class="muted text-sm">Editá celdas directamente o pegá desde una planilla; el stock físico es solo lectura (calculado desde Operaciones de Stock y quants por ubicación/lote).</span>
        </div>
        <div class="flex gap-sm flex-wrap">
          <button type="button" class="btn btn-sm" id="btn-pt-gen-ean13">Generar EAN-13 faltantes</button>
          <button type="button" class="btn btn-sm btn-primary" id="btn-pt-print-labels">Imprimir Etiquetas</button>
          <a href="/operaciones-stock" data-link class="btn btn-sm">Operar Stock</a>
        </div>
      </div>
      <div id="pt-variantes-sheet"></div>
    </div>
  ` : '';

  const condicionesTabHtml = (isEdit && (pt.se_compra || pt.se_vende !== 0)) ? `
    ${pt.se_compra ? `
      <div class="card${pt.se_vende !== 0 ? ' mb-md' : ''}">
        <div class="card-header">
          <div>
            <h2>Tarifas de Compra por Proveedor</h2>
            <span class="muted text-sm">Cargá o editá tarifas directamente en la grilla; completá la fila inferior para agregar una nueva.</span>
          </div>
        </div>
        <div id="pt-tarifas-sheet"></div>
      </div>
    ` : ''}
    ${pt.se_vende !== 0 ? `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Reglas en Listas de Precios</h2>
            <span class="muted text-sm">Editá reglas por lista y variante directamente en la grilla; completá la fila inferior para agregar una nueva.</span>
          </div>
          <a href="/condiciones-comerciales" data-link class="btn btn-sm">Administrar Listas</a>
        </div>
        <div id="pt-lp-items-sheet"></div>
      </div>
    ` : ''}
  ` : '';

  const recetasTabHtml = (isEdit && pt.se_fabrica) ? `
    <div class="card">
      <div class="card-header">
        <h2>Recetas Asociadas</h2>
        <a href="/recetas/nueva?plantilla_id=${pt.id}" data-link class="btn btn-sm btn-primary">+ Nueva Receta</a>
      </div>
      <div id="pt-recetas-table"></div>
    </div>
  ` : '';

  const rentabilidadTabHtml = (isEdit && pt.se_vende !== 0) ? `
    <div class="card">
      <div class="card-header">
        <h2>Rentabilidad por Canal</h2>
        <a href="/inventario/costos" data-link class="btn btn-sm">Ver todos los productos</a>
      </div>
      <div class="card-body">
        <div class="form-grid mb-md">
          <label>Canal
            <select id="pt-rent-canal">
              <option value="web" selected>Web / Mercado Pago</option>
              <option value="mercadolibre">Mercado Libre</option>
              <option value="afiliados">Afiliados</option>
            </select>
          </label>
          <label>Cuotas
            <select id="pt-rent-cuotas">
              <option value="1">1 cuota</option>
              <option value="3">3 cuotas</option>
              <option value="6" selected>6 cuotas</option>
              <option value="12">12 cuotas</option>
            </select>
          </label>
          <label>Descuento %
            <input type="number" id="pt-rent-descuento" data-no-money min="0" max="99" step="0.01" placeholder="0" aria-label="Descuento sobre el precio en porcentaje" />

          </label>
          <label>Variante
            <select id="pt-rent-variante"></select>
          </label>
        </div>
        <div id="pt-rentabilidad-table"></div>
        <p class="muted text-sm" id="pt-rent-aclaracion">El margen se calcula sobre el precio cobrado, ya descontado: precio normal menos descuento, menos IIBB, comisión, financiación, adquisición, envío y gestión, menos el costo productivo con IVA. El costo de la columna va sin IVA y entra multiplicado por el IVA del producto.</p>
        <h3 class="config-section-title">Ajustes de esta variante</h3>
        <p class="muted text-sm">Vacío usa el parámetro por defecto del canal. Lo que cargues acá aplica solo a esta variante en este canal.</p>
        <div class="form-grid">
          ${PARAMETROS_COSTO_CANAL.map(def => def.mapaCuotas
            ? [1, 3, 6, 12].map(n => `<label>Financiación ${n} cuota${n > 1 ? 's' : ''} %<input type="number" min="0" step="0.01" id="pt-rent-ov-fin_${n}" /></label>`).join('')
            : `<label>${esc(def.label)}<input type="number" min="0" step="0.01" id="pt-rent-ov-${def.key}" /></label>`).join('')}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-sm" id="pt-rent-limpiar">Quitar ajustes</button>
          <button type="button" class="btn btn-sm btn-primary" id="pt-rent-guardar">Guardar ajustes</button>
        </div>
        <p class="muted text-sm">El costo productivo es el costo cargado en cada variante, que viene de la última compra o del costo de receta aplicado. Los parámetros por defecto de cada canal se editan en Inventario → Costos consolidados.</p>
      </div>
    </div>
  ` : '';

  const historialTabHtml = isEdit ? `
    <div class="card">
      <div class="card-header"><h2>Historial de Costos y Precios</h2></div>
      <div id="pt-historial-table"></div>
    </div>
  ` : '';

  const tabs = [
    { id: 'general', label: 'General y Descripción', html: generalTabHtml },
    ...(isEdit ? [{ id: 'variantes', label: 'Variantes y Precios', badge: variantes.length, html: variantesTabHtml }] : []),
    ...(isEdit && (pt.se_compra || pt.se_vende !== 0) ? [{
      id: 'condiciones',
      label: 'Condiciones Comerciales',
      badge: (pt.se_compra ? tarifasCompra.length : 0) + (pt.se_vende !== 0 ? lpItemsPlantilla.length : 0),
      html: condicionesTabHtml,
    }] : []),
    ...(isEdit && pt.se_fabrica ? [{ id: 'recetas', label: 'Recetas', badge: recetas.length, html: recetasTabHtml }] : []),
    ...(isEdit && pt.se_vende !== 0 ? [{ id: 'rentabilidad', label: 'Rentabilidad por Canal', html: rentabilidadTabHtml }] : []),
    ...(isEdit ? [{ id: 'historial', label: 'Historial de Precios', badge: historialPrecios.length, html: historialTabHtml }] : []),
  ];

  let viewHandle = null;
  const formState = {
    codigo: pt.codigo || '',
    nombre: pt.nombre || '',
    tipo: pt.tipo || 'almacenable',
    categoria: pt.categoria || '',
    udm: pt.udm || 'unidades',
    impuestos_venta_ids: (pt.impuestos_venta_ids || []).map(String),
    impuestos_compra_ids: (pt.impuestos_compra_ids || []).map(String),
    proveedor_id: pt.proveedor_id ? String(pt.proveedor_id) : '',
    lead_time_dias: Number(pt.lead_time_dias ?? 0),
    garantia_meses: Number(pt.garantia_meses ?? 0),
    cuenta_venta_id: pt.cuenta_venta_id ? String(pt.cuenta_venta_id) : '',
    cuenta_compra_id: pt.cuenta_compra_id ? String(pt.cuenta_compra_id) : '',
    moneda: pt.moneda || 'ARS',
    peso_kg: Number(pt.peso_kg || 0),
    se_fabrica: Boolean(pt.se_fabrica),
    se_compra: Boolean(pt.se_compra),
    se_vende: pt.se_vende !== 0,
    requiere_lote: Boolean(pt.requiere_lote),
    publicar_en_catalogo: Boolean(pt.publicar_en_catalogo),
    requiere_serial: Boolean(pt.requiere_serial),
    estrategia_salida: pt.estrategia_salida === ESTRATEGIAS_SALIDA_STOCK.FEFO ? ESTRATEGIAS_SALIDA_STOCK.FEFO : ESTRATEGIAS_SALIDA_STOCK.FIFO,
    permitir_venta_sin_stock: pt.permitir_venta_sin_stock === null || pt.permitir_venta_sin_stock === undefined ? '' : String(Number(pt.permitir_venta_sin_stock)),
    imagen_url: pt.imagen_url || pt.imagen_data || '',
    costo: 0,
    precio: 0,
  };

  let descEditor = null;
  let getPltCustomFields = () => ({});
  let syncSelectedAttrsFromDom = () => {};

  const savePlantilla = async () => {
    if (!String(formState.nombre || '').trim()) {
      toast('El nombre de la plantilla es obligatorio', true);
      return;
    }
    if (!String(formState.categoria || '').trim()) {
      toast('La categoría es obligatoria', true);
      return;
    }

    syncSelectedAttrsFromDom();
    const atributos = Array.from(selectedAttrMap.entries())
      .map(([atributo, vals]) => ({ atributo, valores: Array.from(vals) }))
      .filter(a => a.valores.length > 0);

    const impVentaIds = (formState.impuestos_venta_ids || []).map(Number).filter(n => n > 0);
    const impCompraIds = (formState.impuestos_compra_ids || []).map(Number).filter(n => n > 0);
    const selectedVentaIva = (todosImpuestos || []).find(i => impVentaIds.includes(Number(i.id)) && i.tipo === TIPOS_IMPUESTO.IVA);
    const selectedCompraIva = (todosImpuestos || []).find(i => impCompraIds.includes(Number(i.id)) && i.tipo === TIPOS_IMPUESTO.IVA);

    const payload = {
      codigo: String(formState.codigo || '').trim(),
      nombre: String(formState.nombre || '').trim(),
      descripcion: descEditor ? descEditor.getHtml() : '',
      tipo: formState.tipo || 'almacenable',
      categoria: formState.categoria,
      udm: formState.udm,
      requiere_lote: formState.requiere_lote ? 1 : 0,
      publicar_en_catalogo: formState.publicar_en_catalogo ? 1 : 0,
      requiere_serial: formState.requiere_serial ? 1 : 0,
      estrategia_salida: formState.estrategia_salida === ESTRATEGIAS_SALIDA_STOCK.FEFO ? ESTRATEGIAS_SALIDA_STOCK.FEFO : ESTRATEGIAS_SALIDA_STOCK.FIFO,
      permitir_venta_sin_stock: formState.permitir_venta_sin_stock === '' || formState.permitir_venta_sin_stock === null || formState.permitir_venta_sin_stock === undefined ? null : Number(formState.permitir_venta_sin_stock),
      alicuota_iva: selectedVentaIva ? Number(selectedVentaIva.alicuota_defecto) : defaultIva,
      alicuota_iva_compra: selectedCompraIva ? Number(selectedCompraIva.alicuota_defecto) : defaultIvaCompra,
      impuestos_venta_ids: impVentaIds,
      impuestos_compra_ids: impCompraIds,
      proveedor_id: formState.proveedor_id ? Number(formState.proveedor_id) : null,
      lead_time_dias: Math.max(0, Number(formState.lead_time_dias) || 0),
      garantia_meses: Math.max(0, Math.round(Number(formState.garantia_meses) || 0)),
      se_fabrica: formState.se_fabrica ? 1 : 0,
      se_compra: formState.se_compra ? 1 : 0,
      se_vende: formState.se_vende ? 1 : 0,
      cuenta_venta_id: formState.cuenta_venta_id ? Number(formState.cuenta_venta_id) : null,
      cuenta_compra_id: formState.cuenta_compra_id ? Number(formState.cuenta_compra_id) : null,
      moneda: formState.moneda || 'ARS',
      peso_kg: Math.max(0, Number(formState.peso_kg) || 0),
      imagen_data: pt.imagen_data || '',
      imagen_url: formState.imagen_url || '',
      atributos,
      custom_fields: getPltCustomFields(),
    };
    if (!isEdit) {
      payload.costo = Number(formState.costo) || 0;
      payload.precio = Number(formState.precio) || 0;
    }

    try {
      if (isEdit) {
        await api(`/api/plantillas/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
        viewHandle?.clearDraft?.();
        toast('Plantilla y variantes actualizadas');
        await renderPlantillaFormView({ id });
      } else {
        const res = await api('/api/plantillas', { method: 'POST', body: JSON.stringify(payload) });
        viewHandle?.clearDraft?.();
        toast('Plantilla creada');
        navigate(`/plantillas/${res.id}`);
      }
    } catch (err) {
      toast(err.message, true);
    }
  };

  viewHandle = mountViewSchema(root, {
    autosaveDraft: true,
    draftKey: isEdit ? `plantilla-${id}` : 'plantilla-nueva',
    entity: 'producto_plantillas',
    breadcrumb: { label: 'Volver a Productos', href: '/productos' },
    title: isEdit ? `Plantilla: ${pt.nombre}` : 'Nueva Plantilla de Producto',
    subtitle: isEdit
      ? `${esc(pt.categoria || '')} · ${esc(pt.udm || 'unidades')}${pt.codigo ? ` · SKU ${esc(pt.codigo)}` : ''}`
      : 'Configurá datos maestros, roles, atributos de variantes y precios/stock.',
    statusbar: {
      actions: [
        {
          label: isEdit ? 'Guardar Plantilla y Sincronizar Variantes' : 'Crear Plantilla',
          primary: true,
          onClick: () => savePlantilla(),
        },
        ...(isEdit ? [
          { label: 'Ajustar stock', onClick: () => openAjusteStockModal({ plantillaId: id, onSaved: () => renderPlantillaFormView({ id }) }) },
          { label: 'Operar Stock', href: '/operaciones-stock' },
          ...(Number(wooConfig?.activo) === 1 ? [{
            label: pt.woo_publicado ? 'Sincronizar con Woo' : 'Publicar en Woo',
            onClick: async () => {
              try {
                await api(`/api/woo/productos/${id}/exportar`, { method: 'POST', body: '{}' });
                toast(pt.woo_publicado ? 'Sincronizado con WooCommerce' : 'Publicado en WooCommerce');
                await renderPlantillaFormView({ id });
              } catch (err) {
                toast(err.message || 'Error al sincronizar con WooCommerce', true);
              }
            },
          }] : []),
          { label: '+ Nueva Plantilla', href: '/plantillas/nueva' },
        ] : []),
      ],
    },
    kpis: [],
    avatarField: 'imagen_url',
    avatarLarge: true,
    avatarFallback: (st) => st.nombre || 'Producto',
    hero: {
      render: (host, st) => {
        host.innerHTML = `<h2 class="ve-hero-title-readonly">${esc(st.nombre || 'Nueva Plantilla de Producto')}</h2>`;
      },
    },
    state: formState,
    sheet: {
      groups: [
        {
          title: 'Datos Principales',
          fields: [
            { name: 'codigo', label: PLANTILLA_FIELD_LABELS.codigo, help: 'Prefijo que se combina con el código de cada variante para formar su SKU.', type: 'text', placeholder: 'Ej: MOD-01, INS-001' },
            { name: 'nombre', label: PLANTILLA_FIELD_LABELS.nombre, type: 'text', required: true, placeholder: 'Ej: Producto Modelo A / Insumo Base' },
            {
              name: 'tipo',
              label: PLANTILLA_FIELD_LABELS.tipo, help: 'Almacenable = controla stock. Consumible = se usa pero no se stockea como producto. Servicio = sin stock.',
              type: 'select',
              required: true,
              options: [
                { value: 'almacenable', label: 'Almacenable' },
                { value: 'consumible', label: 'Consumible' },
                { value: 'servicio', label: 'Servicio' },
              ],
            },
            {
              name: 'categoria',
              label: PLANTILLA_FIELD_LABELS.categoria,
              widget: 'many2one',
              required: true,
              placeholder: 'Buscar o crear categoría...',
              options: () => categorias.map(c => {
                const lbl = c.display_name || (c.padre_nombre ? `${c.padre_nombre} / ${c.nombre}` : c.nombre);
                return { value: lbl, label: lbl, raw: c };
              }),
              onCreate: async (q) => {
                const created = await quickCreateCategoria(q);
                if (created) {
                  categorias.push(created.raw);
                  formState.categoria = created.value;
                }
                return created;
              },
            },
            {
              name: 'udm',
              label: 'Unidad de Medida', help: 'Unidad base (pares, unidades, metros…): todo el stock de este producto se mueve en esta unidad.',
              type: 'select',
              required: true,
              options: unidades.map(u => ({ value: u.nombre, label: u.nombre })),
            },
            {
              name: 'moneda',
              label: 'Moneda Referencia', help: 'Moneda de costo y precio de este producto.',
              type: 'select',
              options: [
                { value: 'ARS', label: 'ARS — Peso Argentino' },
                { value: 'USD', label: 'USD — Dólar' },
              ],
            },
            { name: 'peso_kg', label: 'Peso Unitario (kg)', help: 'Peso unitario en kilogramos. Lo usa el cálculo de envío cuando aplica.', type: 'number', step: 0.001, min: 0 },
            {
              name: '_roles',
              label: 'Roles y Trazabilidad',
              type: 'custom',
              full: true,
              render: (host, state) => {
                host.innerHTML = `
                  <div class="sx-473234">
                    <label class="switch-field nowrap-m0">
                      <input type="checkbox" id="pt-se-fabrica" ${state.se_fabrica ? 'checked' : ''} />
                      <span>${PLANTILLA_FIELD_LABELS.se_fabrica}</span>
                    </label>
                    <label class="switch-field nowrap-m0">
                      <input type="checkbox" id="pt-se-compra" ${state.se_compra ? 'checked' : ''} />
                      <span>${PLANTILLA_FIELD_LABELS.se_compra}</span>
                    </label>
                    <label class="switch-field nowrap-m0">
                      <input type="checkbox" id="pt-se-vende" ${state.se_vende ? 'checked' : ''} />
                      <span>${PLANTILLA_FIELD_LABELS.se_vende}</span>
                    </label>
                    <label class="switch-field nowrap-m0">
                      <input type="checkbox" id="pt-req-lote" ${state.requiere_lote ? 'checked' : ''} />
                      <span>${PLANTILLA_FIELD_LABELS.requiere_lote}</span>
                    </label>
                    <label class="switch-field nowrap-m0">
                      <input type="checkbox" id="pt-publicar-catalogo" ${state.publicar_en_catalogo ? 'checked' : ''} />
                      <span>Publicar en catálogo público</span>
                    </label>
                    <label class="switch-field nowrap-m0">
                      <input type="checkbox" id="pt-req-serial" ${state.requiere_serial ? 'checked' : ''} />
                      <span>${PLANTILLA_FIELD_LABELS.requiere_serial}</span>
                    </label>
                    <label class="nowrap-m0">Venta sin stock
                      <select id="pt-permitir-sin-stock" aria-label="Venta sin stock">
                        <option value="" ${state.permitir_venta_sin_stock === '' ? 'selected' : ''}>Heredar</option>
                        <option value="1" ${state.permitir_venta_sin_stock === '1' ? 'selected' : ''}>Permitir</option>
                        <option value="0" ${state.permitir_venta_sin_stock === '0' ? 'selected' : ''}>Bloquear</option>
                      </select>
                    </label>
                    <label class="nowrap-m0">Salida de stock
                      <select id="pt-estrategia-salida" aria-label="Estrategia de salida de stock">
                        <option value="${ESTRATEGIAS_SALIDA_STOCK.FEFO}" ${state.estrategia_salida === ESTRATEGIAS_SALIDA_STOCK.FEFO ? 'selected' : ''}>Primero vence (FEFO)</option>
                        <option value="${ESTRATEGIAS_SALIDA_STOCK.FIFO}" ${state.estrategia_salida !== ESTRATEGIAS_SALIDA_STOCK.FEFO ? 'selected' : ''}>Primero entra (FIFO)</option>
                      </select>
                    </label>
                  </div>
                `;
                host.querySelector('#pt-se-fabrica')?.addEventListener('change', (e) => { state.se_fabrica = e.target.checked; });
                host.querySelector('#pt-se-compra')?.addEventListener('change', (e) => { state.se_compra = e.target.checked; });
                host.querySelector('#pt-se-vende')?.addEventListener('change', (e) => { state.se_vende = e.target.checked; });
                host.querySelector('#pt-req-lote')?.addEventListener('change', (e) => { state.requiere_lote = e.target.checked; });
                host.querySelector('#pt-publicar-catalogo')?.addEventListener('change', (e) => { state.publicar_en_catalogo = e.target.checked; });
                host.querySelector('#pt-req-serial')?.addEventListener('change', (e) => { state.requiere_serial = e.target.checked; });
                host.querySelector('#pt-estrategia-salida')?.addEventListener('change', (e) => { state.estrategia_salida = e.target.value; });
                host.querySelector('#pt-permitir-sin-stock')?.addEventListener('change', (e) => { state.permitir_venta_sin_stock = e.target.value; });
              },
            },
          ],
        },
        {
          title: 'Impuestos, Abastecimiento y Contabilidad',
          fields: [
            {
              name: 'impuestos_venta_ids',
              label: 'Impuestos de Venta', help: 'Impuestos que se aplican al vender: IVA y percepciones.',
              widget: 'tags',
              placeholder: 'Seleccionar impuestos de venta (IVA, Internos, Percepciones)...',
              options: impuestosVentaOpts,
            },
            {
              name: 'impuestos_compra_ids',
              label: 'Impuestos de Compra', help: 'Impuestos computables al comprar: IVA crédito y percepciones.',
              widget: 'tags',
              placeholder: 'Seleccionar impuestos de compra (IVA, Percepciones, Tasas)...',
              options: impuestosCompraOpts,
            },
            {
              name: 'proveedor_id',
              label: 'Proveedor por Defecto', help: 'Proveedor habitual: se usa para reponer cuando falta (órdenes de compra automáticas).',
              widget: 'many2one',
              relation: 'contactos',
              detailRoute: '/contactos/:id',
              placeholder: 'Buscar o crear proveedor...',
              options: () => proveedores.map(p => ({ value: String(p.id), label: p.nombre, sublabel: p.cuit || '', raw: p })),
              onCreate: async (q) => {
                const created = await quickCreateProveedor(q);
                if (created) {
                  proveedores.push(created.raw);
                  formState.proveedor_id = created.value;
                }
                return created;
              },
            },
            { name: 'lead_time_dias', label: 'Plazo de Entrega (días)', help: 'Días que tarda el proveedor en entregar desde la orden. Alimenta la proyección de stock.', type: 'number', min: 0, step: 1 },
            { name: 'garantia_meses', label: 'Garantía (meses)', help: 'Plazo de garantía de fábrica: completa sola la fecha de garantía de cada serie al recepcionar si no se cargó a mano. 0 = sin plazo automático.', type: 'number', min: 0, step: 1 },
            {
              name: 'cuenta_venta_id',
              label: 'Cuenta de Ventas', help: 'Cuenta contable de ingresos por la venta de este producto.',
              type: 'select',
              options: [
                { value: '', label: '-- Por defecto (4.1.01) --' },
                ...cuentasIngreso.map(c => ({ value: String(c.id), label: `${c.codigo} · ${c.nombre}` })),
              ],
            },
            {
              name: 'cuenta_compra_id',
              label: 'Cuenta de Compras', help: 'Cuenta contable de compras/costo de este producto.',
              type: 'select',
              options: [
                { value: '', label: '-- Por defecto (5.1.01) --' },
                ...cuentasEgreso.map(c => ({ value: String(c.id), label: `${c.codigo} · ${c.nombre}` })),
              ],
            },
            ...(!isEdit ? [
              { name: 'costo', label: 'Costo Inicial', help: 'Costo inicial de las variantes nuevas. Después lo actualiza la última compra.', type: 'number', step: 0.01, min: 0 },
              { name: 'precio', label: 'Precio Inicial', help: 'Precio inicial de las variantes nuevas cuando no hay lista de precios asignada.', type: 'number', step: 0.01, min: 0 },
            ] : []),
          ],
        },
      ],
      tabs,
    },
    meta: isEdit ? {
      entidadTipo: 'plantilla',
      entidadId: id,
      titulo: pt.nombre ? `Producto ${pt.nombre}` : 'Producto',
      record: pt,
    } : null,
    onAfterMount: async () => {
      const attrMultiSelects = new Map();
      syncSelectedAttrsFromDom = () => {
        selectedAttrMap.clear();
        for (const [attr, ms] of attrMultiSelects.entries()) {
          const vals = ms.getValues();
          if (vals.length) selectedAttrMap.set(attr, new Set(vals));
        }
      };

      const renderAttrsBox = () => {
        const box = root.querySelector('#pt-attrs-box');
        if (!box) return;
        for (const ms of attrMultiSelects.values()) ms.destroy?.();
        attrMultiSelects.clear();

        const attrsHtml = globalAttrMap.size === 0
          ? `<div class="muted sx-6b9c17">Todavía no hay atributos cargados. Agregá uno abajo.</div>`
          : Array.from(globalAttrMap.keys()).map((attr, idx) => `
              <div class="sx-72fafc">
                <strong class="sx-205997">${esc(attr)}:</strong>
                <div class="pt-attr-ms sx-7b62ef" data-attr-idx="${idx}"></div>
              </div>
            `).join('');

        box.innerHTML = `
          ${attrsHtml}
          <div class="sx-59f2d8">
            <input type="text" id="pt-new-attr" list="pt-attr-list" placeholder="Atributo" class="sx-1dfda9" />
            <datalist id="pt-attr-list">
              ${Array.from(globalAttrMap.keys()).map(a => `<option value="${esc(a)}"></option>`).join('')}
            </datalist>
            <input type="text" id="pt-new-vals" placeholder="Valores separados por coma" class="sx-39cc94" />
            <button type="button" id="btn-pt-add-attr" class="btn btn-sm">+ Agregar Atributo / Valores</button>
          </div>
        `;

        Array.from(globalAttrMap.entries()).forEach(([attr, vals], idx) => {
          const el = box.querySelector(`.pt-attr-ms[data-attr-idx="${idx}"]`);
          const chosen = Array.from(selectedAttrMap.get(attr) || []);
          const ms = mountMultiSelect(el, {
            values: chosen,
            placeholder: `Seleccionar ${attr}...`,
            items: vals.map(v => ({ value: v, label: v })),
            onChange: (nextVals) => {
              if (nextVals.length) selectedAttrMap.set(attr, new Set(nextVals));
              else selectedAttrMap.delete(attr);
            },
          });
          attrMultiSelects.set(attr, ms);
        });

        const addAttrValues = async () => {
          const attr = box.querySelector('#pt-new-attr')?.value.trim();
          const rawVals = box.querySelector('#pt-new-vals')?.value || '';
          const vals = rawVals.split(',').map(v => v.trim()).filter(Boolean);
          if (!attr || vals.length === 0) {
            toast('Ingresá un atributo y al menos un valor separado por coma', true);
            return;
          }
          syncSelectedAttrsFromDom();
          if (!globalAttrMap.has(attr)) globalAttrMap.set(attr, []);
          if (!selectedAttrMap.has(attr)) selectedAttrMap.set(attr, new Set());
          let added = 0;
          for (const val of vals) {
            if (!globalAttrMap.get(attr).includes(val)) {
              try {
                await api('/api/variantes', { method: 'POST', body: JSON.stringify({ atributo: attr, valor: val }) });
              } catch (err) {
                if (!String(err.message || '').includes('existe')) {
                  toast(err.message, true);
                  continue;
                }
              }
              globalAttrMap.get(attr).push(val);
              added++;
            }
            selectedAttrMap.get(attr).add(val);
          }
          renderAttrsBox();
          if (added > 0) toast(`Atributo "${attr}" actualizado (${added} valor${added > 1 ? 'es' : ''})`);
        };

        box.querySelector('#btn-pt-add-attr')?.addEventListener('click', addAttrValues);
        box.querySelector('#pt-new-vals')?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); addAttrValues(); }
        });
      };

      document.querySelectorAll('.combo-menu').forEach(m => {
        if (!m.__comboInput || !document.body.contains(m.__comboInput)) m.remove();
      });
      renderAttrsBox();

      descEditor = mountRichEditor(root.querySelector('#plt-descripcion-editor'), {
        value: pt.descripcion || '',
        placeholder: 'Detalles técnicos, materiales, links, imágenes, videos o archivos...',
      });

      root.querySelector('#pt-img-file')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const dataUrl = await compressImageToDataUrl(file);
          pt.imagen_data = dataUrl;
          const prev = root.querySelector('#pt-img-preview');
          const clr = root.querySelector('#btn-pt-img-clear');
          if (prev) { prev.src = dataUrl; prev.classList.remove('hidden'); }
          if (clr) clr.classList.remove('hidden');
        } catch (err) { toast(err.message, true); }
      });
      root.querySelector('#btn-pt-img-clear')?.addEventListener('click', () => {
        pt.imagen_data = '';
        const prev = root.querySelector('#pt-img-preview');
        const clr = root.querySelector('#btn-pt-img-clear');
        const f = root.querySelector('#pt-img-file');
        if (prev) { prev.src = ''; prev.classList.add('hidden'); }
        if (clr) clr.classList.add('hidden');
        if (f) f.value = '';
      });

      getPltCustomFields = renderCustomFieldsSection(
        root.querySelector('#plt-custom-fields-host'),
        pltCfDefs,
        pt.custom_fields || {},
      );

      const variantesSheetEl = root.querySelector('#pt-variantes-sheet');
      const renderVariantesSheet = () => {
        if (!variantesSheetEl) return;
        renderSpreadsheetTable(variantesSheetEl, {
          rows: variantes || [],
          emptyText: 'Sin variantes generadas.',
          getRowId: (v) => v.id,
          columns: withCustomFieldColumns('productos', [
            {
              key: 'nombre',
              label: 'Variante',
              type: 'readonly',
              nowrap: true,
              render: (v) => `${esc(v.nombre)}`,
            },
            {
              key: 'sku',
              label: 'SKU',
              type: 'text',
              placeholder: 'SKU',
              render: (v) => v.sku ? `<code>${esc(v.sku)}</code>` : '<span class="muted">-</span>',
            },
            {
              key: 'codigo_barras',
              label: 'Cód. Barras',
              type: 'text',
              placeholder: 'EAN / UPC',
              render: (v) => v.codigo_barras ? esc(v.codigo_barras) : '<span class="muted">-</span>',
            },
            {
              key: 'costo',
              label: 'Costo',
              type: 'number',
              align: 'right',
              step: 0.01,
              min: 0,
              render: (v) => fmtMoney(v.costo || 0),
            },
            {
              key: 'precio',
              label: 'Precio Venta',
              type: 'number',
              align: 'right',
              step: 0.01,
              min: 0,
              render: (v) => `<strong>${fmtMoney(v.precio || 0)}</strong>`,
            },
            {
              key: 'minimo_compra',
              label: 'Mín. Compra',
              type: 'number',
              align: 'right',
              step: 0.01,
              min: 0,
              render: (v) => fmtNum(v.minimo_compra || 0),
            },
            {
              key: 'stock',
              label: 'Stock Físico',
              type: 'readonly',
              align: 'right',
              nowrap: true,
              render: (v) => `<strong>${fmtNum(v.stock || 0)}</strong> <span class="muted sx-978ebc">${esc(pt.udm || '')}</span>`,
            },
            {
              key: 'stock_futuro',
              label: 'Stock Futuro',
              type: 'readonly',
              align: 'right',
              nowrap: true,
              render: (v) => `<span class="muted">${fmtNum(v.stock_futuro ?? v.stock ?? 0)}</span>`,
            },
            {
              key: 'stock_minimo',
              label: 'Stock Mín.',
              type: 'number',
              align: 'right',
              step: 0.01,
              min: 0,
              render: (v) => fmtNum(v.stock_minimo || 0),
            },
            {
              key: 'woo_backorders',
              label: 'Reservas Woo',
              type: 'select',
              options: [
                { value: 'no', label: 'No permitir' },
                { value: 'notify', label: 'Avisar reserva' },
                { value: 'yes', label: 'Permitir' },
              ],
              render: (v) => v.woo_backorders === 'notify' ? 'Avisar reserva' : (v.woo_backorders === 'yes' ? 'Permitir' : 'No permitir'),
            },
            {
              key: 'tope_preventa',
              label: 'Tope preventa Woo',
              type: 'number',
              align: 'right',
              step: 1,
              min: 0,
              help: 'Cantidad máxima por encima del stock físico que se publica en WooCommerce como comprable. 0 = solo stock real.',
              render: (v) => Number(v.tope_preventa || 0) > 0 ? fmtNum(v.tope_preventa) : '<span class="muted">-</span>',
            },
          ], prodCfDefs, () => true),
          onCellChange: async ({ row, key, value }) => {
            if (!row?.id) return;
            try {
              const payload = isCustomFieldKey(key)
                ? { custom_fields: extractCustomFieldPatch(key, value) }
                : {
                    sku: String(row.sku || '').trim(),
                    codigo_barras: String(row.codigo_barras || '').trim(),
                    costo: Number(row.costo) || 0,
                    precio: Number(row.precio) || 0,
                    minimo_compra: Number(row.minimo_compra) || 0,
                    stock_minimo: Number(row.stock_minimo) || 0,
                    woo_backorders: row.woo_backorders || 'no',
                    tope_preventa: Math.max(0, Math.round(Number(row.tope_preventa) || 0)),
                  };
              await api(`/api/productos/${row.id}`, {
                method: 'PUT',
                body: JSON.stringify(payload),
              });
              toast('Variante guardada');
            } catch (err) {
              toast(err.message, true);
              throw err;
            }
          },
        });
      };
      renderVariantesSheet();

      root.querySelector('#btn-pt-gen-ean13')?.addEventListener('click', async () => {
        const pendientes = (variantes || []).filter((v) => v.id && !String(v.codigo_barras || '').trim());
        if (!pendientes.length) {
          toast('Todas las variantes ya tienen código de barras');
          return;
        }
        try {
          for (const v of pendientes) {
            const ean = generateEan13(v.id);
            await api(`/api/productos/${v.id}`, {
              method: 'PUT',
              body: JSON.stringify({ codigo_barras: ean }),
            });
            v.codigo_barras = ean;
          }
          renderVariantesSheet();
          toast(`${pendientes.length} código(s) EAN-13 generados`);
        } catch (err) {
          toast(err.message, true);
        }
      });

      root.querySelector('#btn-pt-print-labels')?.addEventListener('click', () => {
        const guardadas = (variantes || []).filter((v) => v.id);
        if (!guardadas.length) {
          toast('No hay variantes guardadas para imprimir', true);
          return;
        }
        showFormModal({
          title: 'Imprimir etiquetas de variantes',
          submitLabel: 'Generar / Imprimir',
          fields: [
            {
              key: 'variante_id',
              label: 'Variante',
              type: 'select',
              value: '',
              options: [
                { value: '', label: `Todas las variantes (${guardadas.length})` },
                ...guardadas.map((v) => ({
                  value: String(v.id),
                  label: `${v.nombre}${v.sku ? ` (${v.sku})` : ''}`,
                })),
              ],
            },
            {
              key: 'segun_stock',
              label: 'Cantidad por etiqueta',
              type: 'select',
              value: 'stock',
              options: [
                { value: 'stock', label: 'Según stock disponible' },
                { value: 'manual', label: 'Manual (copias)' },
              ],
            },
            {
              key: 'copias',
              label: 'Copias por etiqueta (si es manual)',
              type: 'number',
              value: 1,
              min: 1,
              max: 500,
              required: true,
            },
            {
              key: 'lenguaje',
              label: 'Formato de salida',
              type: 'select',
              value: LENGUAJES_IMPRESION.PDF,
              options: Object.values(LENGUAJES_IMPRESION).map((l) => ({
                value: l,
                label: l.toUpperCase(),
              })),
            },
          ],
          onSubmit: async (vals) => {
            const ids = vals.variante_id ? [Number(vals.variante_id)] : guardadas.map((v) => v.id);
            await printEtiquetasRapido({
              entidad: 'producto',
              ids,
              copias: Number(vals.copias) || 1,
              copias_segun_stock: vals.segun_stock === 'stock',
              lenguaje: vals.lenguaje || LENGUAJES_IMPRESION.PDF,
            });
          },
        });
      });

      const lpSheetEl = root.querySelector('#pt-lp-items-sheet');
      if (lpSheetEl) {
        const lpOptions = [
          { value: '', label: '-- Seleccionar lista --' },
          ...(listasPrecios || []).map(l => ({ value: String(l.id), label: l.nombre })),
        ];
        const lpVarOptions = [
          { value: '', label: 'Toda la plantilla' },
          ...(variantes || []).map(v => ({ value: String(v.id), label: v.nombre })),
        ];
        renderSpreadsheetTable(lpSheetEl, {
          rows: lpItemsPlantilla || [],
          getRowId: (r) => r.id,
          defaultNewRow: () => ({
            lista_precio_id: listasPrecios[0]?.id ? String(listasPrecios[0].id) : '',
            producto_id: '',
            precio_fijo: null,
            descuento_pct: 0,
            cantidad_minima: 1,
          }),
          columns: [
            {
              key: 'lista_precio_id',
              label: 'Lista de Precios *',
              type: 'select',
              options: lpOptions,
              getValue: (r) => String(r.lista_precio_id || ''),
              render: (r) => r.__isNew
                ? '<span class="muted">+ Seleccionar lista...</span>'
                : `<strong>${esc(r.lista_nombre || lpOptions.find(o => o.value === String(r.lista_precio_id))?.label || '-')}</strong>`,
            },
            {
              key: 'producto_id',
              label: 'Alcance',
              type: 'select',
              options: lpVarOptions,
              getValue: (r) => String(r.producto_id || ''),
              render: (r) => r.producto_id
                ? esc(r.producto_nombre || lpVarOptions.find(o => o.value === String(r.producto_id))?.label || '-')
                : '<span class="badge badge-muted">Toda la plantilla</span>',
            },
            {
              key: 'precio_fijo',
              label: 'Precio Fijo',
              type: 'number',
              align: 'right',
              step: 0.01,
              min: 0,
              placeholder: 'Opcional',
              render: (r) => r.precio_fijo !== null && r.precio_fijo !== '' && r.precio_fijo !== undefined
                ? `<strong>${fmtMoney(r.precio_fijo)}</strong>`
                : '<span class="muted">-</span>',
            },
            {
              key: 'descuento_pct',
              label: 'Descuento (%)',
              type: 'number',
              align: 'right',
              step: 0.01,
              render: (r) => `${Number(r.descuento_pct || 0)}%`,
            },
            {
              key: 'cantidad_minima',
              label: 'Cant. Mínima',
              type: 'number',
              align: 'right',
              step: 1,
              min: 1,
              render: (r) => fmtNum(r.cantidad_minima || 1),
            },
          ],
          onCreateRow: async ({ row }) => {
            const lpId = Number(row.lista_precio_id || 0);
            if (!lpId) {
              toast('Seleccioná una lista de precios para agregar la regla', true);
              return false;
            }
            const prodId = row.producto_id ? Number(row.producto_id) : null;
            try {
              await api(`/api/listas-precios/${lpId}/items`, {
                method: 'POST',
                body: {
                  plantilla_id: prodId ? null : Number(id),
                  producto_id: prodId,
                  precio_fijo: row.precio_fijo !== '' && row.precio_fijo !== null && row.precio_fijo !== undefined ? Number(row.precio_fijo) : null,
                  descuento_pct: Number(row.descuento_pct || 0),
                  cantidad_minima: Math.max(1, Number(row.cantidad_minima || 1)),
                },
              });
              toast('Regla agregada a la lista de precios');
              await renderPlantillaFormView({ id });
            } catch (err) {
              toast(err.message, true);
              return false;
            }
          },
          onCellChange: async ({ row }) => {
            if (!row.id || row.__isNew) return;
            const prodId = row.producto_id ? Number(row.producto_id) : null;
            try {
              await api(`/api/listas-precios/items/${row.id}`, {
                method: 'PUT',
                body: {
                  lista_precio_id: Number(row.lista_precio_id),
                  plantilla_id: prodId ? null : Number(id),
                  producto_id: prodId,
                  precio_fijo: row.precio_fijo !== '' && row.precio_fijo !== null && row.precio_fijo !== undefined ? Number(row.precio_fijo) : null,
                  descuento_pct: Number(row.descuento_pct || 0),
                  cantidad_minima: Math.max(1, Number(row.cantidad_minima || 1)),
                },
              });
              toast('Regla actualizada');
            } catch (err) {
              toast(err.message, true);
              throw err;
            }
          },
          onDeleteRow: async (row) => {
            if (!row?.id) return;
            try {
              await api(`/api/listas-precios/items/${row.id}`, { method: 'DELETE' });
              toast('Regla eliminada');
              await renderPlantillaFormView({ id });
            } catch (err) {
              toast(err.message, true);
            }
          },
        });
      }

      const tarifasSheetEl = root.querySelector('#pt-tarifas-sheet');
      if (tarifasSheetEl) {
        const provOptions = [
          { value: '', label: '-- Seleccionar proveedor --' },
          ...(proveedores || []).map(pr => ({ value: String(pr.id), label: pr.nombre })),
        ];
        const varOptions = (variantes || []).map(v => ({ value: String(v.id), label: v.nombre }));
        const varNameById = new Map((variantes || []).map(v => [String(v.id), v.nombre]));
        const getTarifaVarIds = (r) => {
          if (Array.isArray(r.producto_ids) && r.producto_ids.length) return r.producto_ids.map(String);
          return r.producto_id ? [String(r.producto_id)] : [];
        };
        renderSpreadsheetTable(tarifasSheetEl, {
          rows: tarifasCompra || [],
          getRowId: (r) => r.id,
          defaultNewRow: () => ({
            contacto_id: '',
            producto_ids: [],
            codigo_proveedor: '',
            precio: 0,
            cantidad_minima: 1,
            multiplo_compra: 1,
            lead_time_dias: 0,
          }),
          columns: [
            {
              key: 'contacto_id',
              label: 'Proveedor *',
              type: 'select',
              options: provOptions,
              getValue: (r) => String(r.contacto_id || ''),
              render: (r) => r.__isNew
                ? '<span class="muted">+ Seleccionar proveedor...</span>'
                : `<strong>${esc(r.proveedor_nombre || '-')}</strong>`,
            },
            {
              key: 'producto_ids',
              label: 'Alcance',
              type: 'chips',
              placeholder: 'Toda la plantilla (o elegir variantes)...',
              options: varOptions,
              getValue: getTarifaVarIds,
              render: (r) => {
                const ids = getTarifaVarIds(r);
                if (!ids.length) return '<span class="badge badge-muted">Toda la plantilla</span>';
                return ids.map(vid => `<span class="badge badge-warn sx-4aa43e">${esc(varNameById.get(vid) || r.producto_nombre || `#${vid}`)}</span>`).join('');
              },
            },
            {
              key: 'codigo_proveedor',
              label: 'Cód. Prov.',
              type: 'text',
              placeholder: 'SKU prov.',
              render: (r) => `<span class="muted">${esc(r.codigo_proveedor || '-')}</span>`,
            },
            {
              key: 'precio',
              label: 'Costo Unit. *',
              type: 'number',
              align: 'right',
              step: 0.01,
              min: 0,
              render: (r) => `<strong>${fmtMoney(r.precio || 0)}</strong>`,
            },
            {
              key: 'cantidad_minima',
              label: 'Cant. Mín.',
              type: 'number',
              align: 'right',
              step: 1,
              min: 1,
              render: (r) => fmtNum(r.cantidad_minima || 1),
            },
            {
              key: 'multiplo_compra',
              label: 'Múltiplo',
              type: 'number',
              align: 'right',
              step: 1,
              min: 1,
              render: (r) => fmtNum(r.multiplo_compra || 1),
            },
            {
              key: 'presentaciones',
              label: 'Presentaciones',
              type: 'readonly',
              render: (r) => (r.presentaciones || []).length
                ? r.presentaciones.map(pr => `<div>${esc(pr.denominacion)} x${esc(pr.cantidad_paquete)}: ${fmtMoney(pr.precio_paquete || 0)}</div>`).join('')
                : '<span class="muted">-</span>',
            },
            {
              key: 'lead_time_dias',
              label: 'Plazo (días)',
              type: 'number',
              align: 'right',
              step: 1,
              min: 0,
              render: (r) => `${Number(r.lead_time_dias || 0)} d`,
            },
          ],
          onCreateRow: async ({ row }) => {
            const contactoId = Number(row.contacto_id || 0);
            if (!contactoId) {
              toast('Seleccioná un proveedor para agregar la tarifa', true);
              return false;
            }
            const prodIds = getTarifaVarIds(row).map(Number).filter(n => n > 0);
            try {
              await api('/api/producto-proveedores', {
                method: 'POST',
                body: {
                  plantilla_id: Number(id),
                  producto_ids: prodIds,
                  contacto_id: contactoId,
                  codigo_proveedor: row.codigo_proveedor || '',
                  precio: Number(row.precio || 0),
                  cantidad_minima: Math.max(1, Number(row.cantidad_minima || 1)),
                  multiplo_compra: Math.max(1, Number(row.multiplo_compra || 1)),
                  lead_time_dias: Math.max(0, Number(row.lead_time_dias || 0)),
                },
              });
              toast('Tarifa de proveedor agregada');
              await renderPlantillaFormView({ id });
            } catch (err) {
              toast(err.message, true);
              return false;
            }
          },
          onCellChange: async ({ row }) => {
            if (!row.id || row.__isNew) return;
            const prodIds = getTarifaVarIds(row).map(Number).filter(n => n > 0);
            try {
              await api(`/api/producto-proveedores/${row.id}`, {
                method: 'PUT',
                body: {
                  plantilla_id: Number(id),
                  producto_ids: prodIds,
                  contacto_id: Number(row.contacto_id),
                  codigo_proveedor: row.codigo_proveedor || '',
                  precio: Number(row.precio || 0),
                  cantidad_minima: Math.max(1, Number(row.cantidad_minima || 1)),
                  multiplo_compra: Math.max(1, Number(row.multiplo_compra || 1)),
                  lead_time_dias: Math.max(0, Number(row.lead_time_dias || 0)),
                },
              });
              toast('Tarifa actualizada');
            } catch (err) {
              toast(err.message, true);
              throw err;
            }
          },
          onDeleteRow: async (row) => {
            if (!row?.id) return;
            try {
              await api(`/api/producto-proveedores/${row.id}`, { method: 'DELETE' });
              toast('Tarifa eliminada');
              await renderPlantillaFormView({ id });
            } catch (err) {
              toast(err.message, true);
            }
          },
        });
      }

      const recEl = root.querySelector('#pt-recetas-table');
      if (recEl) {
        let recetasConCosto = recetas || [];
        try {
          const todasRecetas = await api('/api/recetas').catch(() => []);
          const costoPorId = new Map((Array.isArray(todasRecetas) ? todasRecetas : []).map(r => [Number(r.id), r]));
          recetasConCosto = (recetas || []).map(r => ({ ...r, ...(costoPorId.get(Number(r.id)) || {}) }));
        } catch { /* quedan las recetas base sin costo */ }
        renderDataTable(recEl, {
          rows: recetasConCosto,
          selectable: false,
          paginate: false,
          emptyText: 'Sin recetas todavía.',
          columns: [
            { label: 'Receta', render: r => `<a href="/recetas/${r.id}" data-link class="link-primary"><strong>${esc(r.nombre)}</strong></a>` },
            { label: 'Estado', render: r => r.activa ? '<span class="badge badge-ok">Activa</span>' : '<span class="badge badge-muted">Inactiva</span>' },
            { label: 'Referencia', render: r => esc(r.referencia || '-') },
            { label: 'Líneas', align: 'right', render: r => String(r.lineas_count ?? 0) },
            { label: 'Costo Total / u', align: 'right', render: r => `<strong>${fmtMoney(r.costo_total_unidad ?? 0)}</strong><div class="muted text-xs">Mat: ${fmtMoney(r.costo_materiales ?? 0)} · Proc: ${fmtMoney(r.costo_procesos ?? 0)}</div>` },
            { label: 'Acciones', render: r => renderActionBtn({ icon: 'view', title: 'Abrir receta', href: `/recetas/${r.id}` }) },
          ],
        });
      }

      const rentEl = root.querySelector('#pt-rentabilidad-table');
      if (rentEl) {
        const CAMPOS_AJUSTE = PARAMETROS_COSTO_CANAL.filter(def => !def.mapaCuotas).map(def => def.key);
        const inputAjuste = (campo) => root.querySelector(`#pt-rent-ov-${campo}`);
        const valorInput = (campo) => {
          const v = String(inputAjuste(campo)?.value ?? '').trim();
          return v === '' ? null : Number(v);
        };
        const cargarAjustes = async () => {
          const productoId = root.querySelector('#pt-rent-variante')?.value || '';
          if (!productoId) return;
          const canal = root.querySelector('#pt-rent-canal')?.value || 'web';
          try {
            const data = await api(`/api/canal-costos/producto/${productoId}?canal=${encodeURIComponent(canal)}`);
            const defecto = data?.defecto || {};
            const ajuste = data?.ajuste || {};
            for (const campo of CAMPOS_AJUSTE) {
              const inp = inputAjuste(campo);
              if (!inp) continue;
              inp.value = ajuste?.[campo] !== null && ajuste?.[campo] !== undefined ? String(ajuste[campo]) : '';
              inp.placeholder = `Por defecto: ${defecto?.[campo] ?? 0}`;
            }
            let finDef = {};
            let finAjuste = {};
            try { finDef = JSON.parse(defecto?.financiacion_json || '{}'); } catch { finDef = {}; }
            try { finAjuste = JSON.parse(ajuste?.financiacion_json || '{}'); } catch { finAjuste = {}; }
            for (const n of [1, 3, 6, 12]) {
              const inp = inputAjuste(`fin_${n}`);
              if (!inp) continue;
              inp.value = finAjuste[String(n)] !== undefined ? String(finAjuste[String(n)]) : '';
              inp.placeholder = `Por defecto: ${finDef[String(n)] ?? ''}`;
            }
          } catch (err) {
            toast(err.message, true);
          }
        };
        const cargarRentabilidad = async () => {
          const canal = root.querySelector('#pt-rent-canal')?.value || 'web';
          const cuotas = root.querySelector('#pt-rent-cuotas')?.value || '6';
          const selVariante = root.querySelector('#pt-rent-variante');
          const variantePrevia = selVariante?.value || '';
          try {
            const descRent = root.querySelector('#pt-rent-descuento')?.value || '';
            const data = await api(`/api/costos-consolidados?canal=${encodeURIComponent(canal)}&cuotas=${encodeURIComponent(cuotas)}&plantilla_id=${id}${Number(descRent) > 0 ? `&descuento_pct=${encodeURIComponent(descRent)}` : ''}`);
            if (selVariante) {
              const filas = data?.filas || [];
              selVariante.innerHTML = filas.length
                ? filas.map(f => `<option value="${f.producto_id}"${String(f.producto_id) === variantePrevia ? ' selected' : ''}>${esc(f.nombre || `Producto #${f.producto_id}`)}${f.sku ? ` · ${esc(f.sku)}` : ''}</option>`).join('')
                : '<option value="">Sin variantes con precio</option>';
            }
            renderDataTable(rentEl, {
              rows: data?.filas || [],
              emptyText: 'Sin variantes con precio para este canal.',
              bulkActions: [
                {
                  id: 'copiar-imagen',
                  label: 'Copiar como imagen',
                  onClick: async (sel) => {
                    try {
                      const canalRent = root.querySelector('#pt-rent-canal')?.value || 'web';
                      const cuotasRent = root.querySelector('#pt-rent-cuotas')?.value || '6';
                      const descRentVal = root.querySelector('#pt-rent-descuento')?.value || '';
                      const cfgRent = data?.config || {};
                      const modo = await copiarTablaComoImagen({
                        titulo: `${pt.nombre || 'Producto'} · ${canalRent === 'mercadolibre' ? 'Mercado Libre' : canalRent === 'afiliados' ? 'Afiliados' : 'Web / Mercado Pago'} · ${cuotasRent} cuota(s)${Number(descRentVal) > 0 ? ` · Desc. ${descRentVal}%` : ''} — Rentabilidad por canal`,
                        subtitulo: `${sel.length} variante(s) · Verde desde ${fmtNum(cfgRent.margen_verde_min_pct ?? 20, 1)}% · Amarillo desde ${fmtNum(cfgRent.margen_amarillo_min_pct ?? 10, 1)}%`,
                        columnas: [
                          { label: 'Variante', ancho: 190, align: 'left', texto: r => `${r.nombre || ''}${r.sku ? ` (${r.sku})` : ''}` },
                          { label: 'Costo s/IVA', key: 'costo_neto', ancho: 105, align: 'right', money: true },
                          { label: 'Precio normal', key: 'precio_lista', ancho: 115, align: 'right', money: true },
                          { label: 'Precio c/IVA', key: 'precio', ancho: 110, align: 'right', money: true },
                          { label: 'Desc. %', key: 'descuento_pct', ancho: 75, align: 'right', pct: true },
                          { label: 'IIBB', key: 'iibb', ancho: 80, align: 'right', money: true },
                          { label: 'Comisión', key: 'comision', ancho: 95, align: 'right', money: true },
                          { label: 'Financiación', key: 'financiacion', ancho: 105, align: 'right', money: true },
                          { label: 'Adquisición', key: 'adquisicion', ancho: 105, align: 'right', money: true },
                          { label: 'Envío', key: 'envio', ancho: 75, align: 'right', money: true },
                          { label: 'Gestión', key: 'gestion', ancho: 85, align: 'right', money: true },
                          { label: 'Margen $', key: 'margen', ancho: 115, align: 'right', money: true, margen: true },
                          { label: 'Margen %', key: 'margen_pct', ancho: 85, align: 'right', pct: true, margen: true },
                        ],
                        filas: sel,
                        cfg: cfgRent,
                        nombreArchivo: `rentabilidad-${pt.codigo || id}.png`,
                      });
                      toast(modo === 'copiada' ? 'Imagen copiada al portapapeles' : 'Imagen descargada');
                    } catch (err) {
                      toast(err.message || 'No se pudo copiar la imagen', true);
                    }
                  },
                },
              ],
              columns: [
                { key: 'nombre', label: 'Variante', render: r => `<div>${esc(r.nombre || '-')}</div><div class="muted text-sm">${esc(r.sku || '')}</div>` },
                { key: 'costo_neto', label: 'Costo prod. s/IVA', align: 'right', render: r => fmtMoney(r.costo_neto) },
                { key: 'precio_lista', label: 'Precio normal', align: 'right', render: r => `<span class="muted">${fmtMoney(r.precio_lista ?? r.precio, 'costos')}</span>` },
                { key: 'precio', label: 'Precio c/IVA', align: 'right', render: r => fmtMoney(r.precio, 'costos') },
                { key: 'descuento_pct', label: 'Desc.', align: 'right', render: r => Number(r.descuento_pct || 0) > 0 ? fmtPct(r.descuento_pct, 'costos') : '<span class="muted">-</span>' },
                { key: 'iibb', label: 'IIBB', align: 'right', render: r => fmtMoney(r.iibb) },
                { key: 'comision', label: 'Comisión', align: 'right', render: r => fmtMoney(r.comision) },
                { key: 'financiacion', label: 'Financiación', align: 'right', render: r => fmtMoney(r.financiacion) },
                { key: 'adquisicion', label: 'Adquisición', align: 'right', render: r => fmtMoney(r.adquisicion) },
                { key: 'envio', label: 'Envío', align: 'right', render: r => fmtMoney(r.envio) },
                { key: 'gestion', label: 'Gestión', align: 'right', render: r => fmtMoney(r.gestion) },
                { key: 'margen', label: 'Margen $', align: 'right', render: r => badgeMargenPct(r.margen_pct, data?.config || {}, fmtMoney(r.margen)) },
                { key: 'margen_pct', label: 'Margen %', align: 'right', render: r => badgeMargenPct(r.margen_pct, data?.config || {}) },
              ],
            });
            const aclaracionRent = root.querySelector('#pt-rent-aclaracion');
            if (aclaracionRent) {
              aclaracionRent.textContent = data?.monotributo
                ? 'El margen se calcula sobre el precio cobrado, ya descontado, sobre valores finales: como monotributista no discriminás IVA, el costo y las deducciones van sin gross-up.'
                : 'El margen se calcula sobre el precio cobrado, ya descontado: precio normal menos descuento, menos IIBB, comisión, financiación, adquisición, envío y gestión, menos el costo productivo con IVA. El costo de la columna va sin IVA y entra multiplicado por el IVA del producto.';
            }
            await cargarAjustes();
          } catch (err) {
            toast(err.message, true);
          }
        };
        const guardarAjustes = async (limpiar = false) => {
          const productoId = root.querySelector('#pt-rent-variante')?.value || '';
          if (!productoId) { toast('Seleccioná una variante con precio para este canal.', true); return; }
          const canal = root.querySelector('#pt-rent-canal')?.value || 'web';
          const body = { canal };
          for (const campo of CAMPOS_AJUSTE) body[campo] = limpiar ? null : valorInput(campo);
          const fin = {};
          if (!limpiar) {
            for (const n of [1, 3, 6, 12]) {
              const v = valorInput(`fin_${n}`);
              if (v !== null) fin[String(n)] = v;
            }
          }
          body.financiacion_json = limpiar || !Object.keys(fin).length ? null : JSON.stringify(fin);
          try {
            await api(`/api/canal-costos/producto/${productoId}`, { method: 'PUT', body: JSON.stringify(body) });
            toast(limpiar ? 'Ajustes de la variante quitados' : 'Ajustes de la variante guardados');
            await cargarRentabilidad();
          } catch (err) {
            toast(err.message, true);
          }
        };
        root.querySelector('#pt-rent-canal')?.addEventListener('change', cargarRentabilidad);
        root.querySelector('#pt-rent-cuotas')?.addEventListener('change', cargarRentabilidad);
        root.querySelector('#pt-rent-descuento')?.addEventListener('change', cargarRentabilidad);
        root.querySelector('#pt-rent-variante')?.addEventListener('change', cargarAjustes);
        root.querySelector('#pt-rent-guardar')?.addEventListener('click', () => guardarAjustes(false));
        root.querySelector('#pt-rent-limpiar')?.addEventListener('click', () => guardarAjustes(true));
        cargarRentabilidad();
      }

      const histEl = root.querySelector('#pt-historial-table');
      if (histEl) {
        renderDataTable(histEl, {
          rows: historialPrecios || [],
          emptyText: 'Sin variaciones de costo o precio registradas.',
          exportFilename: `historial_precios_${id}.csv`,
          columns: [
            { label: 'Fecha', nowrap: true, render: h => esc((h.created_at || '').slice(0, 16).replace('T', ' ')) },
            { label: 'Variante', render: h => esc(h.producto_nombre || '-') },
            { label: 'Origen', render: h => `<span class="badge">${esc(h.origen || 'manual')}</span>` },
            { label: 'Costo Ant.', align: 'right', render: h => fmtMoney(h.costo_anterior) },
            { label: 'Costo Nuevo', align: 'right', render: h => `<strong>${fmtMoney(h.costo_nuevo)}</strong>` },
            { label: 'Precio Ant.', align: 'right', render: h => fmtMoney(h.precio_anterior) },
            { label: 'Precio Nuevo', align: 'right', render: h => `<strong>${fmtMoney(h.precio_nuevo)}</strong>` },
            { label: 'Referencia / Usuario', render: h => esc([h.observacion, h.usuario].filter(Boolean).join(' · ') || '-') },
          ],
        });
      }
    },
  });
}
