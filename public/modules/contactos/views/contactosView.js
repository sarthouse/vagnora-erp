import { api, toast } from '../../../lib/api.js';
import { CANALES_COMUNICACION } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtDate, formatDocumento, linkMapa, renderActionBtn, columnaModificacion } from '../../../lib/format.js';
import { navigate } from '../../../router.js';
import { renderDataTable, mountViewSchema, mountFormFields, mountEntityView, showConfirmModal, showFormModal } from '../../../lib/engine/index.js';
import { buildCuentaCorrienteMovimientos } from '../../tesoreria/print/cuentaCorrientePrint.js';
import { openPdfFromGetEndpoint } from '../../../lib/printClient.js';
import { fetchCustomFieldDefs, withCustomFieldColumns, renderCustomFieldsSection } from '../../../lib/customFieldsHelper.js';
import { JURISDICCIONES_AR } from '../../../lib/jurisdicciones.js';
import { openMailComposeModal } from '../../base/components/mailCompose.js';
import { compartirEnlacePortal } from '../../../lib/portalLink.js';
import { montarMapaEmbebido } from '../../../lib/mapaEmbebido.js';

// Metadata única de campos de Contacto: de acá derivan columnas de lista,
// campos de ficha (principal + facturación), filtros y búsqueda.
// formGroup: 'principal' (sheet) | 'facturacion' (solapa) | 'oculto' (solo config)
// list: configuración de columna (false = sin columna propia)
const CONTACTO_FIELDS = [
  {
    name: 'nombre', label: 'Nombre', help: 'Nombre principal del contacto: así aparece en listados y documentos.', type: 'text', required: true, formGroup: 'oculto', searchable: true,
    list: {
      render: c => {
        const nom = String(c.nombre || '').trim();
        const rs = String(c.razon_social || '').trim();
        const mostrarRs = rs && rs.toLowerCase() !== nom.toLowerCase();
        return `
        <a href="/contactos/${c.id}" data-link class="link-primary"><strong>${esc(c.nombre)}</strong></a>
        ${mostrarRs ? `<div class="muted text-2xs">${esc(c.razon_social)}</div>` : ''}
      `;
      },
    },
  },
  { name: 'es_cliente', label: 'Es Cliente', type: 'checkbox', formGroup: 'oculto', list: false },
  { name: 'es_proveedor', label: 'Es Proveedor', type: 'checkbox', formGroup: 'oculto', list: false },
  { name: 'es_taller', label: 'Es Taller Productivo', type: 'checkbox', formGroup: 'oculto', list: false },
  { name: 'razon_social', label: 'Razón Social', help: 'Razón social fiscal: sale en los comprobantes. Si es persona humana, puede ser el nombre completo.', type: 'text', placeholder: 'Razón social fiscal', formGroup: 'principal', searchable: true, list: false },
  {
    name: '_documento', label: 'Identificación', type: 'custom', formGroup: 'principal', list: false,
    render: (host, st) => {
      const tipos = ['CUIT', 'CUIL', 'DNI', 'CDI', 'Pasaporte', 'Otro'];
      host.innerHTML = `
        <div class="form-row-2">
          <select id="con-doc-tipo">
            ${tipos.map(t => `<option value="${t}" ${t === st.tipo_documento ? 'selected' : ''}>${t}</option>`).join('')}
          </select>
          <input type="text" id="con-doc-nro" value="${esc(st.cuit)}" placeholder="Número" />
        </div>
      `;
      host.querySelector('#con-doc-tipo')?.addEventListener('change', e => { st.tipo_documento = e.target.value; });
      host.querySelector('#con-doc-nro')?.addEventListener('input', e => { st.cuit = e.target.value; });
    },
  },
  {
    name: 'tipo_documento', label: 'Tipo Documento', type: 'select', formGroup: 'oculto', searchable: false,
    options: ['CUIT', 'CUIL', 'DNI', 'CDI', 'Pasaporte', 'Otro'].map(v => ({ value: v, label: v })),
    list: { defaultHidden: true, render: c => c.cuit ? `<span class="badge badge-muted">${esc(c.tipo_documento || 'CUIT')}</span>` : '<span class="muted">-</span>' },
  },
  {
    name: 'cuit', label: 'Documento', help: 'Documento fiscal del contacto. Se usa en comprobantes y retenciones: revisá que sea correcto.', type: 'text', formGroup: 'oculto', searchable: true,
    list: { render: c => esc(c.cuit || '-') },
  },
  {
    name: 'condicion_iva', label: 'Condición IVA', help: 'Condición frente al IVA: determina la letra de factura (A, B o C) al venderle o comprarle.', type: 'select', formGroup: 'principal',
    options: ['Consumidor Final', 'Responsable Inscripto', 'Monotributo', 'Exento'].map(v => ({ value: v, label: v })),
    list: { label: 'Cond. IVA', render: c => esc(c.condicion_iva || '-') },
  },
  {
    name: 'telefono', label: 'Teléfono', help: 'Teléfono de contacto habitual.', type: 'text', placeholder: 'Ej: +54 11 4000-0000', formGroup: 'principal',
    list: { render: c => esc(c.telefono || '-') },
  },
  {
    name: 'email', label: 'Email', help: 'Correo para enviar comprobantes y avisos.', type: 'email', placeholder: 'correo@empresa.com', formGroup: 'principal',
    list: { render: c => esc(c.email || '-') },
  },
  {
    name: 'categoria', label: 'Categoría / Rubro', help: 'Rubro o actividad (ej: insumos, servicios, logística). Sirve para filtrar y agrupar.', type: 'text', placeholder: 'Ej: Insumos, Servicios, Logística, Mayorista', formGroup: 'principal', searchable: true,
    list: { render: c => c.categoria ? `<span class="badge badge-muted">${esc(c.categoria)}</span>` : '<span class="muted">-</span>' },
  },
  {
    name: '_domicilio', label: 'Dirección', type: 'custom', formGroup: 'principal', full: true, list: false,
    render: (host, st) => {
      host.innerHTML = `
        <div class="stack-xs">
          <div class="form-row-2">
            <input type="text" id="con-dom-dir" value="${esc(st.direccion)}" placeholder="Calle y altura" />
            <input type="text" id="con-dom-loc" value="${esc(st.localidad)}" placeholder="Localidad" />
          </div>
          <div class="form-row-2">
            <input type="number" step="any" id="con-dom-lat" value="${esc(st.lat ?? '')}" placeholder="Latitud" />
            <input type="number" step="any" id="con-dom-lng" value="${esc(st.lng ?? '')}" placeholder="Longitud" />
          </div>
          <div class="form-row-2">
            <select id="con-dom-prov">
              <option value="">-- Provincia --</option>
              ${JURISDICCIONES_AR.map(j => `<option value="${esc(j.nombre)}" ${j.nombre === st.provincia ? 'selected' : ''}>${esc(j.nombre)}</option>`).join('')}
            </select>
            <input type="text" id="con-dom-cp" value="${esc(st.codigo_postal)}" placeholder="Código Postal (CP)" />
          </div>
        </div>
      `;
      const linksMapa = linkMapa({ lat: st.lat, lng: st.lng, direccion: st.direccion, localidad: st.localidad, provincia: st.provincia });
      const filaLinks = document.createElement('div');
      filaLinks.className = 'form-row-2';
      filaLinks.innerHTML = `
        ${linksMapa.googleMapsUrl ? `<a class="btn btn-secondary btn-sm" href="${esc(linksMapa.googleMapsUrl)}" target="_blank" rel="noopener">Google Maps</a>` : ''}
        ${linksMapa.wazeUrl ? `<a class="btn btn-secondary btn-sm" href="${esc(linksMapa.wazeUrl)}" target="_blank" rel="noopener">Waze</a>` : ''}
        <button type="button" class="btn btn-secondary btn-sm" id="con-geocodificar">Geocodificar</button>`;
      host.querySelector('.stack-xs')?.appendChild(filaLinks);
      const mapaHost = document.createElement('div');
      mapaHost.className = 'mt-sm';
      host.querySelector('.stack-xs')?.appendChild(mapaHost);
      const mostrarMapaContacto = () => {
        if (Number.isFinite(Number(st.lat)) && st.lat !== '' && Number.isFinite(Number(st.lng)) && st.lng !== '') {
          montarMapaEmbebido(mapaHost, [{ lat: st.lat, lng: st.lng, titulo: st.nombre || st.razon_social || '' }]).catch(() => null);
        } else {
          mapaHost.innerHTML = '';
        }
      };
      mostrarMapaContacto();
      filaLinks.querySelector('#con-geocodificar')?.addEventListener('click', async () => {
        if (!st.id) { toast('Guardá el contacto primero y después geocodificá su dirección.', true); return; }
        try {
          const res = await api(`/api/contactos/${st.id}/geocodificar`, { method: 'POST', body: {} });
          st.lat = res.lat;
          st.lng = res.lng;
          const latEl = host.querySelector('#con-dom-lat');
          const lngEl = host.querySelector('#con-dom-lng');
          if (latEl) latEl.value = res.lat ?? '';
          if (lngEl) lngEl.value = res.lng ?? '';
          mostrarMapaContacto();
          toast(`Coordenadas cargadas: ${res.lat}, ${res.lng}`);
        } catch (err) { toast(err.message, true); }
      });
      host.querySelector('#con-dom-lat')?.addEventListener('input', e => { st.lat = e.target.value; });
      host.querySelector('#con-dom-lng')?.addEventListener('input', e => { st.lng = e.target.value; });
      host.querySelector('#con-dom-dir')?.addEventListener('input', e => { st.direccion = e.target.value; });
      host.querySelector('#con-dom-loc')?.addEventListener('input', e => { st.localidad = e.target.value; });
      host.querySelector('#con-dom-cp')?.addEventListener('input', e => { st.codigo_postal = e.target.value; });
      host.querySelector('#con-dom-prov')?.addEventListener('change', e => { st.provincia = e.target.value; });
    },
  },
  {
    name: '_roles', label: 'Roles', type: 'custom', formGroup: 'principal', full: true,
    list: {
      render: c => `
        <div class="actions sx-e5491b">
          ${c.es_proveedor ? '<span class="badge badge-confirmado">Proveedor</span>' : ''}
          ${c.es_taller ? '<span class="badge badge-parcial">Taller</span>' : ''}
          ${c.es_cliente ? '<span class="badge badge-ok">Cliente</span>' : ''}
          ${c.es_empleado ? '<span class="badge badge-info">Empleado</span>' : ''}
        </div>
      `,
    },
    render: (host, st) => {
      host.innerHTML = `
        <div class="sx-473234">
          ${st.es_empleado ? '<span class="badge badge-info" title="Rol derivado del legajo vinculado">Empleado</span>' : ''}
          <label class="checkbox-inline nowrap-m0">
            <input type="checkbox" id="con-rol-cli" ${st.es_cliente ? 'checked' : ''} />
            <span>Es Cliente</span>
          </label>
          <label class="checkbox-inline nowrap-m0">
            <input type="checkbox" id="con-rol-prov" ${st.es_proveedor ? 'checked' : ''} />
            <span>Es Proveedor</span>
          </label>
          <label class="checkbox-inline nowrap-m0">
            <input type="checkbox" id="con-rol-taller" ${st.es_taller ? 'checked' : ''} />
            <span>Es Taller Productivo</span>
          </label>
        </div>
      `;
      host.querySelector('#con-rol-cli')?.addEventListener('change', e => { st.es_cliente = e.target.checked; });
      host.querySelector('#con-rol-prov')?.addEventListener('change', e => { st.es_proveedor = e.target.checked; });
      host.querySelector('#con-rol-taller')?.addEventListener('change', e => { st.es_taller = e.target.checked; });
    },
  },
  {
    name: '_direccion', label: 'Dirección', formGroup: 'oculto', searchable: true,
    list: {
      key: 'direccion', label: 'Dirección',
      render: c => {
        const parts = [
          c.direccion || c.direccion_fiscal || '',
          [c.localidad, c.provincia].filter(Boolean).join(', '),
          c.codigo_postal ? `(${c.codigo_postal})` : '',
        ].filter(Boolean);
        return parts.length ? esc(parts.join(' · ')) : '<span class="muted">-</span>';
      },
    },
  },
  {
    name: 'provincia', label: 'Provincia', type: 'select', formGroup: 'oculto', searchable: true,
    options: [{ value: '', label: '-- Seleccionar --' }, ...JURISDICCIONES_AR.map(j => ({ value: j.nombre, label: j.nombre }))],
    list: false,
  },
  { name: 'localidad', label: 'Localidad', type: 'text', formGroup: 'oculto', searchable: true, list: false },
  { name: 'codigo_postal', label: 'Código Postal (CP)', type: 'text', formGroup: 'oculto', searchable: false, list: false },
  {
    name: 'saldo_proveedor', label: 'Saldo Prov.', formGroup: 'oculto',
    list: { align: 'right', defaultHidden: true, render: c => c.es_proveedor ? fmtMoney(c.saldo_proveedor) : '—' },
  },
  {
    name: 'saldo_cliente', label: 'Saldo Cli.', formGroup: 'oculto',
    list: { align: 'right', defaultHidden: true, render: c => c.es_cliente ? fmtMoney(c.saldo_cliente) : '—' },
  },
  // --- Solapa Facturación y Bancos ---
  { name: 'banco', label: 'Banco', help: 'Banco de la cuenta del contacto.', type: 'text', formGroup: 'facturacion', list: false },
  { name: 'cbu_cvu', label: 'CBU / CVU', help: 'CBU o CVU de la cuenta: se usa para pagar por transferencia.', type: 'text', formGroup: 'facturacion', list: false },
  { name: 'alias', label: 'Alias', help: 'Alias de la cuenta (mercado pago/bancario), como figura en el resumen.', type: 'text', formGroup: 'facturacion', list: false },
  {
    name: 'termino_pago_id', label: 'Término de Pago (Ventas)', help: 'Plazo habitual de pago de este cliente desde la emisión.', type: 'select', formGroup: 'facturacion', list: false,
    options: (ctx) => [{ value: '', label: '-- Sin definir --' }, ...(ctx.terminosPago || []).map(t => ({ value: String(t.id), label: `${t.nombre} (${t.dias} días)` }))],
  },
  {
    name: 'termino_pago_compra_id', label: 'Término de Pago (Compras)', help: 'Plazo habitual de pago como proveedor. Vacío = usa el de ventas.', type: 'select', formGroup: 'facturacion', list: false,
    options: (ctx) => [{ value: '', label: '-- Igual a Ventas --' }, ...(ctx.terminosPago || []).map(t => ({ value: String(t.id), label: `${t.nombre} (${t.dias} días)` }))],
  },
  {
    name: 'metodo_pago_id', label: 'Método de Pago Preferido', help: 'Medio de pago preferido al cobrarle a este cliente.', type: 'select', formGroup: 'facturacion', list: false,
    options: (ctx) => [{ value: '', label: '-- Sin definir --' }, ...(ctx.metodosPago || []).map(m => ({ value: String(m.id), label: m.nombre }))],
  },
  {
    name: 'lista_precio_id', label: 'Lista de Precios Asignada', help: 'Lista de precios por defecto para sus ventas. Vacío = lista general.', type: 'select', formGroup: 'facturacion', list: false,
    options: (ctx) => [{ value: '', label: '-- Lista por defecto --' }, ...(ctx.listasPrecios || []).map(l => ({ value: String(l.id), label: l.nombre }))],
  },
  { name: 'iibb_numero', label: 'N.º Inscripción IIBB', help: 'Número de inscripción en Ingresos Brutos.', type: 'text', placeholder: 'Ej: 901-123456-7', formGroup: 'facturacion', list: false },
  {
    name: 'regimen_iibb', label: 'Régimen IIBB', help: 'Régimen provincial: local, convenio multilateral o simplificado.', type: 'select', formGroup: 'facturacion', list: false,
    options: [
      { value: '', label: '-- Sin especificar --' },
      { value: 'local', label: 'Contribuyente Local' },
      { value: 'convenio_multilateral', label: 'Convenio Multilateral' },
      { value: 'simplificado', label: 'Régimen Simplificado' },
      { value: 'exento', label: 'Exento' },
    ],
  },
  { name: 'limite_credito', label: 'Límite de Crédito', help: 'Máximo de saldo pendiente (ventas confirmadas menos cobros). 0 = sin límite. Se valida al confirmar ventas.', type: 'number', step: '0.01', min: '0', formGroup: 'facturacion', list: false },
  {
    name: 'vendedor_usuario_id', label: 'Vendedor Asignado', help: 'Vendedor asignado: las ventas de este cliente generan su comisión según el plan vigente.', type: 'select', formGroup: 'facturacion', list: false,
    options: (ctx) => [
      { value: '', label: '-- Sin vendedor --' },
      ...(ctx.usuarios || []).map(u => ({ value: String(u.id), label: u.nombre || u.username })),
    ],
  },
  {
    name: 'comisionista_contacto_id', label: 'Comisionista / Referente Externo', help: 'Referente externo que cobra comisión por las ventas de este cliente.', type: 'select', formGroup: 'facturacion', list: false,
    options: (ctx) => [
      { value: '', label: '-- Ninguno --' },
      ...(ctx.principales || [])
        .filter(p => Number(p.id) !== Number(ctx.contacto?.id || 0) && Number(p.es_proveedor))
        .map(p => ({ value: String(p.id), label: p.nombre })),
    ],
  },
  {
    name: 'contrato_comision_id', label: 'Contrato de comisión', help: 'Contrato de representación/comisión del comisionista externo (opcional).', type: 'select', formGroup: 'facturacion', list: false,
    options: (ctx) => [
      { value: '', label: '-- Sin contrato vinculado --' },
      ...(ctx.contratosComision || []).map(c => ({ value: String(c.id), label: c.numero || c.titulo || `Contrato #${c.id}` })),
    ],
  },
  { name: 'exento_retenciones_vto', label: 'Vto. Certificado No Retención', help: 'Vencimiento del certificado de exclusión de retenciones. Si está vencido, se retiene aunque sea exento.', type: 'date', formGroup: 'facturacion', list: false },
  { name: 'exento_retenciones', label: 'Exento de Retenciones', type: 'checkbox', formGroup: 'facturacion', list: false },
  { name: 'contacto_nombre', label: 'Sector / Cargo / Referente', type: 'text', placeholder: 'Ej: Administración, Ventas, Juan Pérez', formGroup: 'facturacion', searchable: true, list: false },
  { name: 'observaciones', label: 'Observaciones', help: 'Notas internas: solo se ven en el sistema, no salen en comprobantes.', type: 'text', full: true, formGroup: 'facturacion', list: false },
  // --- Solo config (sin render en ficha): se conservan en `fields` por compatibilidad ---
  {
    name: 'parent_id', label: 'Empresa Padre (si es subcontacto)', help: 'Empresa padre si este contacto es una persona o sector de otra empresa.', type: 'select', formGroup: 'oculto', list: false,
    options: (ctx) => [
      { value: '', label: '-- Ninguna (Contacto Principal / Empresa) --' },
      ...(ctx.principales || [])
        .filter(p => Number(p.id) !== Number(ctx.contacto?.id || 0))
        .map(p => ({ value: String(p.id), label: `${p.nombre}${p.cuit ? ` (${p.cuit})` : ''}` })),
    ],
  },
  {
    name: 'tipo_contacto', label: 'Tipo de Contacto', help: 'Principal = empresa/persona completa. Contacto = sector o persona dentro de una empresa.', type: 'select', formGroup: 'oculto', list: false,
    options: [
      { value: 'principal', label: 'Principal / Empresa' },
      { value: 'contacto', label: 'Contacto / Sector' },
      { value: 'facturacion', label: 'Facturación / Administración' },
      { value: 'entrega', label: 'Dirección de Entrega / Depósito' },
    ],
  },
];

function contactoFormField(fieldDef, ctx = {}) {
  const { list, searchable, ...rest } = fieldDef;
  return {
    ...rest,
    ...(typeof rest.options === 'function' ? { options: rest.options(ctx) } : {}),
  };
}

// Campos de la hoja principal de la ficha (derivados de la metadata única)
const CONTACTO_SHEET_FIELDS = CONTACTO_FIELDS
  .filter(f => f.formGroup === 'principal')
  .map(f => contactoFormField(f));

// Columnas de lista derivadas de la metadata (orden de lista explícito:
// la hoja de ficha y la grilla ordenan distinto los mismos campos)
const CONTACTO_LIST_ORDER = {
  nombre: 1, _roles: 2, categoria: 3, tipo_documento: 4, cuit: 5,
  condicion_iva: 6, telefono: 7, email: 8, _direccion: 9,
  saldo_proveedor: 10, saldo_cliente: 11,
};
function contactoListColumns() {
  return CONTACTO_FIELDS
    .filter(f => f.list)
    .sort((a, b) => (CONTACTO_LIST_ORDER[a.name] ?? 99) - (CONTACTO_LIST_ORDER[b.name] ?? 99))
    .map(f => ({
      ...(f.list.key ? { key: f.list.key } : (f.name.startsWith('_') ? {} : { key: f.name })),
      label: f.list.label || f.label,
      ...(f.list.defaultHidden ? { defaultHidden: true } : {}),
      ...(f.list.align ? { align: f.list.align } : {}),
      render: f.list.render,
    }));
}

// Texto buscable desde la metadata (campos con searchable + partes del domicilio)
function contactoSearchText(c) {
  const parts = [];
  for (const f of CONTACTO_FIELDS) {
    if (!f.searchable) continue;
    if (f.name === '_direccion') {
      parts.push(c.direccion || c.direccion_fiscal || '', c.localidad || '', c.provincia || '');
    } else {
      parts.push(c[f.name] || '');
    }
  }
  return parts.join(' ').toLowerCase();
}

export function buildContactoFormConfig({ contacto = null, terminosPago = [], metodosPago = [], listasPrecios = [], principales = [], usuarios = [], contratosComision = [] } = {}) {
  const c = contacto || {};
  const isEdit = Boolean(c.id);

  const initialState = {
    imagen_url: c.imagen_url || '',
    es_cliente: isEdit ? Boolean(c.es_cliente) : true,
    es_proveedor: Boolean(c.es_proveedor),
    es_taller: Boolean(c.es_taller),
    es_empleado: Boolean(c.es_empleado),
    parent_id: c.parent_id ? String(c.parent_id) : '',
    tipo_contacto: c.tipo_contacto || 'principal',
    categoria: c.categoria || '',
    contacto_nombre: c.contacto_nombre || '',
    nombre: c.nombre || '',
    razon_social: c.razon_social || '',
    tipo_documento: c.tipo_documento || 'CUIT',
    cuit: c.cuit || '',
    condicion_iva: c.condicion_iva || 'Consumidor Final',
    telefono: c.telefono || '',
    email: c.email || '',
    id: c.id || null,
    direccion: c.direccion || c.direccion_fiscal || '',
    lat: c.lat ?? '',
    lng: c.lng ?? '',
    localidad: c.localidad || '',
    provincia: c.provincia || '',
    codigo_postal: c.codigo_postal || '',
    banco: c.banco || '',
    cbu_cvu: c.cbu_cvu || '',
    alias: c.alias || '',
    termino_pago_id: c.termino_pago_id ? String(c.termino_pago_id) : '',
    termino_pago_compra_id: c.termino_pago_compra_id ? String(c.termino_pago_compra_id) : '',
    metodo_pago_id: c.metodo_pago_id ? String(c.metodo_pago_id) : '',
    lista_precio_id: c.lista_precio_id ? String(c.lista_precio_id) : '',
    vendedor_usuario_id: c.vendedor_usuario_id ? String(c.vendedor_usuario_id) : '',
    comisionista_contacto_id: c.comisionista_contacto_id ? String(c.comisionista_contacto_id) : '',
    contrato_comision_id: c.contrato_comision_id ? String(c.contrato_comision_id) : '',
    iibb_numero: c.iibb_numero || '',
    regimen_iibb: c.regimen_iibb || '',
    limite_credito: Number(c.limite_credito || 0),
    exento_retenciones_vto: c.exento_retenciones_vto || '',
    exento_retenciones: Boolean(c.exento_retenciones),
    observaciones: c.observaciones || '',
  };

  const fields = CONTACTO_FIELDS.map(f => contactoFormField(f, {
    contacto: c, terminosPago, metodosPago, listasPrecios, principales, usuarios, contratosComision, contratosComision: contratosComision || [],
  }));

  const toPayload = (data) => {
    const tipoDoc = data.tipo_documento || 'CUIT';
    return {
      nombre: data.nombre,
      razon_social: data.razon_social,
      tipo_documento: tipoDoc,
      cuit: formatDocumento(data.cuit, tipoDoc),
      condicion_iva: data.condicion_iva,
      telefono: data.telefono,
      email: data.email,
      direccion: data.direccion,
      direccion_fiscal: data.direccion,
      localidad: data.localidad,
      provincia: data.provincia,
      codigo_postal: data.codigo_postal || '',
      lat: data.lat === '' || data.lat == null ? null : Number(data.lat),
      lng: data.lng === '' || data.lng == null ? null : Number(data.lng),
      banco: data.banco,
      cbu_cvu: data.cbu_cvu,
      alias: data.alias,
      termino_pago_id: data.termino_pago_id ? Number(data.termino_pago_id) : null,
      termino_pago_compra_id: data.termino_pago_compra_id ? Number(data.termino_pago_compra_id) : null,
      metodo_pago_id: data.metodo_pago_id ? Number(data.metodo_pago_id) : null,
      lista_precio_id: data.lista_precio_id ? Number(data.lista_precio_id) : null,
      vendedor_usuario_id: data.vendedor_usuario_id ? Number(data.vendedor_usuario_id) : null,
      comisionista_contacto_id: data.comisionista_contacto_id ? Number(data.comisionista_contacto_id) : null,
      contrato_comision_id: data.contrato_comision_id ? Number(data.contrato_comision_id) : null,
      iibb_numero: data.iibb_numero || '',
      regimen_iibb: data.regimen_iibb || '',
      limite_credito: Math.max(0, Number(data.limite_credito) || 0),
      exento_retenciones: Boolean(data.exento_retenciones),
      exento_retenciones_vto: data.exento_retenciones_vto || '',
      parent_id: data.parent_id ? Number(data.parent_id) : null,
      tipo_contacto: data.tipo_contacto || (data.parent_id ? 'contacto' : 'principal'),
      categoria: (data.categoria || '').trim(),
      contacto_nombre: data.contacto_nombre || '',
      observaciones: data.observaciones,
      imagen_url: data.imagen_url || '',
      es_proveedor: Boolean(data.es_proveedor),
      es_taller: Boolean(data.es_taller),
      es_cliente: Boolean(data.es_cliente),
    };
  };

  return { initialState, fields, toPayload };
}

export async function renderContactosView() {
  const root = document.getElementById('app-view');
  let contactoCfDefs = [];
  let categoriasContactoCatalogo = [];

  await mountEntityView(root, {
    title: 'Contactos',
    subtitle: 'Modelo unificado de clientes, proveedores y talleres.',
    actions: [{ label: '+ Nuevo Contacto', primary: true, href: '/contactos/nuevo' }],
    stateKeys: ['search', 'rol', 'categoria', 'origen', 'saldo'],
    initialState: { rol: 'all' },
    list: {
      load: async () => {
        const [rows, cfDefs, catsContacto] = await Promise.all([
          api('/api/contactos'),
          fetchCustomFieldDefs('contactos'),
          api('/api/contactos/categorias').catch(() => []),
        ]);
        contactoCfDefs = cfDefs;
        categoriasContactoCatalogo = catsContacto || [];
        return rows;
      },
      applyFilters: (rows, st) => {
        const q = String(st.search || '').trim().toLowerCase();
        return rows.filter(c => {
          if (st.rol === 'prov' && !c.es_proveedor) return false;
          if (st.rol === 'taller' && !c.es_taller) return false;
          if (st.rol === 'cli' && !c.es_cliente) return false;
          if (st.rol === 'emp' && !c.es_empleado) return false;
          const catNorm = String(c.categoria || '').trim().toLowerCase();
          const esWoo = Boolean(c.woo_id) || catNorm === 'woocommerce';
          const esMeli = Boolean(c.meli_buyer_id) || catNorm === 'mercado libre' || catNorm === 'mercadolibre';
          if (st.origen === 'woo' && !esWoo) return false;
          if (st.origen === 'meli' && !esMeli) return false;
          if (st.origen === 'directo' && (esWoo || esMeli)) return false;
          if (st.origen === 'canal' && !esWoo && !esMeli) return false;
          if (st.categoria && String(c.categoria || '').trim() !== st.categoria) return false;
          if (st.saldo === 'con_saldo' && Number(c.saldo_proveedor || 0) <= 0 && Number(c.saldo_cliente || 0) <= 0) return false;
          if (q && !contactoSearchText(c).includes(q)) return false;
          return true;
        });
      },
      searchPlaceholder: 'Buscar nombre, razón social, CUIT o localidad...',
      filters: (st, rows) => {
        const categoriasPresentes = [...new Set([
          ...rows.map(c => String(c.categoria || '').trim()).filter(Boolean),
          ...(categoriasContactoCatalogo || []).filter(cat => Number(cat.activo) !== 0).map(cat => String(cat.nombre || '').trim()).filter(Boolean),
        ])]
          .sort((a, b) => a.localeCompare(b));
        return [
          {
            name: 'rol',
            value: st.rol || 'all',
            options: [
              { value: 'all', label: `Todos los roles (${rows.length})` },
              { value: 'cli', label: 'Clientes' },
              { value: 'prov', label: 'Proveedores' },
              { value: 'taller', label: 'Talleres' },
              { value: 'emp', label: 'Empleados' },
            ],
          },
          ...(categoriasPresentes.length ? [{
            name: 'categoria',
            value: st.categoria || '',
            options: [
              { value: '', label: 'Todas las categorías' },
              ...categoriasPresentes.map(cat => ({ value: cat, label: cat })),
            ],
          }] : []),
          {
            name: 'origen',
            value: st.origen || '',
            options: [
              { value: '', label: 'Todos los orígenes' },
              { value: 'directo', label: 'Sin canal online' },
              { value: 'canal', label: 'De canales online' },
              { value: 'woo', label: 'WooCommerce' },
              { value: 'meli', label: 'Mercado Libre' },
            ],
          },
          {
            name: 'saldo',
            value: st.saldo || '',
            options: [
              { value: '', label: 'Todos los saldos' },
              { value: 'con_saldo', label: 'Con saldo pendiente' },
            ],
          },
        ];
      },
      kpis: (rows, state) => {
        const rolActivo = state?.rol || 'all';
        const tarjetaRol = (rol, label, cantidad) => ({
          label,
          value: String(cantidad),
          tone: rolActivo === rol ? 'accent' : 'default',
          href: `/contactos?mode=list&rol=${rolActivo === rol ? 'all' : rol}`,
        });
        return [
          { label: 'Todos los roles', value: String(rows.length), tone: rolActivo === 'all' ? 'accent' : 'default', href: '/contactos?mode=list&rol=all' },
          tarjetaRol('cli', 'Clientes', rows.filter(c => c.es_cliente).length),
          tarjetaRol('prov', 'Proveedores', rows.filter(c => c.es_proveedor).length),
          tarjetaRol('taller', 'Talleres', rows.filter(c => c.es_taller).length),
          tarjetaRol('emp', 'Empleados', rows.filter(c => c.es_empleado).length),
        ];
      },
      tree: {
        parentKey: 'parent_id',
        addChildLabel: '+ Subcontacto',
        emptyText: 'Sin contactos para mostrar como árbol.',
        getSearchText: (c) => `${c.nombre || ''} ${c.razon_social || ''} ${c.cuit || ''}`,
        onAddChild: async (parent) => {
          const nombre = await showPromptModal(`Nuevo subcontacto dentro de "${parent.nombre}"`, {
            placeholder: 'Nombre de la persona o sede',
            label: 'Nombre',
          }).catch(() => null);
          if (!nombre || !String(nombre).trim()) return;
          try {
            const creado = await api('/api/contactos', {
              method: 'POST',
              body: JSON.stringify({
                nombre: String(nombre).trim(),
                parent_id: Number(parent.id),
                es_cliente: parent.es_cliente ? 1 : 0,
                es_proveedor: parent.es_proveedor ? 1 : 0,
                es_taller: parent.es_taller ? 1 : 0,
              }),
            });
            toast('Subcontacto creado');
            if (creado?.id) navigate(`/contactos/${creado.id}`);
          } catch (err) { toast(err.message, true); }
        },
        renderNode: (c) => {
          const roles = [
            c.es_cliente ? '<span class="badge badge-ok">Cliente</span>' : '',
            c.es_proveedor ? '<span class="badge badge-muted">Proveedor</span>' : '',
            c.es_taller ? '<span class="badge badge-info">Taller</span>' : '',
            c.es_empleado ? '<span class="badge badge-muted">Empleado</span>' : '',
          ].filter(Boolean).join(' ');
          return `<span class="ve-tree-col-name"><a href="/contactos/${esc(c.id)}" data-link class="link-primary"><strong>${esc(c.nombre || '')}</strong></a></span>`
            + `<span class="muted">${esc(c.cuit ? `${c.tipo_documento || 'CUIT'} ${c.cuit}` : '')}</span> ${roles}`;
        },
      },
      table: () => ({
        tableKey: 'contactos_v2',
        emptyText: 'No hay contactos para mostrar.',
        exportFilename: `contactos_${new Date().toISOString().slice(0, 10)}.csv`,
        // Sin bulk de eliminación a propósito: el borrado es individual y con
        // guarda (solo contactos sin saldo), igual que en las demás fichas de datos maestros.
        columns: [
          ...withCustomFieldColumns('contactos', contactoListColumns(), contactoCfDefs),
          columnaModificacion(),
          {
            label: 'Acciones',
            render: c => {
              const sinSaldo = Number(c.saldo_cliente || 0) === 0 && Number(c.saldo_proveedor || 0) === 0;
              return `
                <div class="actions">
                  ${renderActionBtn({ icon: 'print', title: 'Imprimir Cuenta Corriente', attrs: { 'data-print-cc': c.id } })}
                  ${renderActionBtn({ icon: 'edit', title: 'Ver / Editar contacto', href: `/contactos/${c.id}` })}
                  ${sinSaldo ? renderActionBtn({ icon: 'delete', title: 'Eliminar contacto', variant: 'danger', attrs: { 'data-del-con': c.id } }) : ''}
                </div>
              `;
            },
          },
        ],
      }),
      onMount: (host, _rows, { reload }) => {
        host.querySelectorAll('[data-print-cc]').forEach(btn => btn.addEventListener('click', async () => {
          try {
            await openPdfFromGetEndpoint(`/api/print/cuenta-corriente/${btn.dataset.printCc}/pdf`);
          } catch (err) { toast(err.message, true); }
        }));
        host.querySelectorAll('[data-del-con]').forEach(btn => btn.addEventListener('click', async () => {
          if (!(await showConfirmModal('¿Eliminar este contacto?'))) return;
          try {
            await api(`/api/contactos/${btn.dataset.delCon}`, { method: 'DELETE' });
            toast('Contacto eliminado');
            await reload();
          } catch (err) { toast(err.message, true); }
        }));
      },
    },
  });
}

export async function renderContactoFormView({ id } = {}, container = null) {
  const root = container || document.getElementById('app-view');
  const isEdit = Boolean(id);
  const [existing, allContactos, terminosPago, metodosPago, listasPrecios, usuarios, contratosComision, contactoCfDefs] = await Promise.all([
    isEdit ? api(`/api/contactos/${id}`) : Promise.resolve(null),
    api('/api/contactos').catch(() => []),
    api('/api/terminos-pago?solo_activos=1').catch(() => []),
    api('/api/metodos-pago?solo_activos=1').catch(() => []),
    api('/api/listas-precios?solo_activos=1').catch(() => []),
    api('/api/tareas/responsables').catch(() => []),
    api('/api/contratos').catch(() => []),
    fetchCustomFieldDefs('contactos'),
  ]);
  const c = existing?.contacto || null;
  if (isEdit && !c) {
    root.innerHTML = '<div class="empty-state">Contacto no encontrado.</div>';
    return;
  }

  const principales = (allContactos || []).filter(x => !x.parent_id);
  const { initialState, fields, toPayload } = buildContactoFormConfig({
    contacto: c,
    terminosPago,
    metodosPago,
    listasPrecios,
    principales,
    usuarios,
  });
  const state = { ...initialState };
  let getConCustomFields = () => (c?.custom_fields || {});

  const saveContacto = async () => {
    if (!String(state.nombre || '').trim()) {
      toast('El nombre del contacto es obligatorio', true);
      return;
    }
    const payload = {
      ...toPayload(state),
      custom_fields: getConCustomFields(),
    };
    try {
      if (isEdit) {
        await api(`/api/contactos/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('Contacto actualizado');
        await renderContactoFormView({ id }, container);
      } else {
        const res = await api('/api/contactos', { method: 'POST', body: JSON.stringify(payload) });
        toast('Contacto creado');
        navigate(`/contactos/${res.id}`);
      }
    } catch (err) {
      toast(err.message, true);
    }
  };

  const facturacionFields = fields.filter(f => f.formGroup === 'facturacion');

  const syncHeaderDomFromState = () => {
    const setVal = (sel, v) => { const el = root.querySelector(sel); if (el) el.value = v ?? ''; };
    setVal('#con-hero-nombre', state.nombre);
    setVal('#con-dom-dir', state.direccion);
    setVal('#con-dom-loc', state.localidad);
    setVal('#con-dom-prov', state.provincia);
    setVal('#con-dom-cp', state.codigo_postal);
    setVal('#con-doc-tipo', state.tipo_documento);
    setVal('#con-doc-nro', state.cuit);
    setVal('select[name="condicion_iva"]', state.condicion_iva);
    setVal('input[name="razon_social"]', state.razon_social);
  };

  const subcontactos = existing?.subcontactos || [];
  const tabs = [
    ...(isEdit ? [
      { id: 'cc', label: 'Cuenta Corriente', html: '<div id="con-cc-section"></div>' },
      { id: 'comprobantes', label: 'Comprobantes', html: '<div id="con-comprobantes-section"></div>' },
      { id: 'imputaciones', label: 'Imputaciones', html: '<div id="con-imputaciones-section"></div>' },
      {
        id: 'crm_timeline',
        label: 'Historial CRM',
        html: '<div id="con-crm-timeline-host"></div>',
        onMount: async (panelEl) => {
          const host = panelEl?.querySelector('#con-crm-timeline-host') || panelEl;
          if (!host) return;
          const drawTimeline = async () => {
            const rows = await api(`/api/crm/contactos/${id}/timeline`).catch(() => []);
            host.innerHTML = `
              <div class="card">
                <div class="card-header">
                  <div>
                    <h2>Línea de Tiempo Omnicanal</h2>
                    <span class="muted text-sm">Interacciones, oportunidades, presupuestos y ventas del contacto.</span>
                  </div>
                  <button type="button" class="btn btn-sm btn-primary" id="btn-con-crm-int">+ Registrar Interacción</button>
                </div>
                <div id="con-crm-timeline-table"></div>
              </div>
            `;
            host.querySelector('#btn-con-crm-int')?.addEventListener('click', async () => {
              const vals = await showFormModal({
                title: `Nueva Interacción — ${c.nombre}`,
                submitLabel: 'Guardar',
                fields: [
                  { name: 'canal', label: 'Canal', type: 'select', value: CANALES_COMUNICACION.NOTA_INTERNA, options: Object.values(CANALES_COMUNICACION).map((ch) => ({ value: ch, label: ch })) },
                  { name: 'asunto', label: 'Asunto', placeholder: 'Ej. Consulta por talle / Seguimiento' },
                  { name: 'mensaje', label: 'Mensaje / Detalle *', type: 'textarea', rows: 3, full: true, required: true },
                ],
              });
              if (!vals) return;
              try {
                await api('/api/crm/interacciones', {
                  method: 'POST',
                  body: JSON.stringify({ ...vals, contacto_id: Number(id) }),
                });
                toast('Interacción registrada');
                await drawTimeline();
              } catch (err) {
                toast(err.message, true);
              }
            });
            renderDataTable(host.querySelector('#con-crm-timeline-table'), {
              rows: rows || [],
              emptyText: 'Sin actividad comercial ni interacciones registradas.',
              columns: [
                { key: 'fecha', label: 'Fecha', render: (r) => fmtDate(r.fecha) },
                { key: 'tipo', label: 'Tipo', render: (r) => `<code>${esc(r.tipo)}</code>` },
                { key: 'canal', label: 'Canal', render: (r) => esc(r.canal || '-') },
                { key: 'titulo', label: 'Evento', render: (r) => `<strong>${esc(r.titulo)}</strong><div class="muted text-sm">${esc(r.detalle || '')}</div>` },
                { key: 'estado', label: 'Estado', render: (r) => `<span class="badge badge-muted">${esc(r.estado || '')}</span>` },
              ],
            });
          };
          await drawTimeline();
        },
      },
      ...(!c.parent_id ? [{
        id: 'subcontactos',
        label: 'Subcontactos',
        badge: subcontactos.length,
        html: `
          <div class="card">
            <div class="card-header">
              <h2>Personas y Sedes de Contacto</h2>
              <button type="button" class="btn btn-primary btn-sm" id="btn-add-subcontacto">+ Agregar Subcontacto</button>
            </div>
            <div id="con-subcontactos-table"></div>
          </div>
        `,
      }] : []),
    ] : []),
    {
      id: 'facturacion',
      label: 'Facturación y Bancos',
      html: `
        <div class="card">
          <div class="card-body">
            <div id="con-facturacion-fields" class="form-grid"></div>
            <div id="con-custom-fields" class="mt-md"></div>
          </div>
        </div>
      `,
    },
  ];

  mountViewSchema(root, {
    entity: 'contactos',
    breadcrumb: { label: 'Contactos', href: '/contactos' },
    title: isEdit ? c.nombre : 'Nuevo Contacto',
    subtitle: isEdit ? [c.es_cliente ? 'Cliente' : '', c.es_proveedor ? 'Proveedor' : '', c.es_taller ? 'Taller' : '', c.es_empleado ? 'Empleado' : ''].filter(Boolean).join(' · ') : 'Alta de cliente, proveedor o taller',
    kpis: [],
    avatarField: 'imagen_url',
    avatarFallback: (st) => st.nombre || 'Contacto',
    hero: {
      render: (host, st, { avatarCtrl }) => {
        host.innerHTML = `
          <input type="text" id="con-hero-nombre" class="ve-hero-title-input" value="${esc(st.nombre)}" placeholder="Nombre o Razón Comercial *" required />
        `;
        const nombreInput = host.querySelector('#con-hero-nombre');
        nombreInput?.addEventListener('input', () => {
          st.nombre = nombreInput.value;
          avatarCtrl?.setFallbackText(st.nombre || 'Contacto');
        });
      },
    },
    statusbar: {
      actions: [
        ...(isEdit ? [
          {
            label: 'Actualizar Padrón AFIP',
            id: 'btn-con-padron',
            onClick: async () => {
              const digits = String(state.cuit || '').replace(/\D/g, '');
              if (digits.length !== 11) {
                toast('Ingresá un CUIT de 11 dígitos para consultar el Padrón AFIP', true);
                return;
              }
              try {
                const p = await api(`/api/afip/padron/${digits}`);
                state.tipo_documento = 'CUIT';
                if (p.cuit) state.cuit = p.cuit;
                if (p.razon_social) state.razon_social = p.razon_social;
                if (!String(state.nombre || '').trim() && p.nombre) state.nombre = p.nombre;
                if (p.condicion_iva) state.condicion_iva = p.condicion_iva;
                if (p.direccion) state.direccion = p.direccion;
                if (p.localidad) state.localidad = p.localidad;
                if (p.provincia) state.provincia = p.provincia;
                if (p.codigo_postal) state.codigo_postal = p.codigo_postal;
                syncHeaderDomFromState();
                toast(`Datos obtenidos de Padrón AFIP (${p.condicion_iva})`);
              } catch (err) { toast(err.message, true); }
            },
          },
          ...(c.email ? [{ label: 'Enviar correo', id: 'btn-con-mail', onClick: () => openMailComposeModal({ contacto: c }) }] : []),
          ...(Number(c.es_cliente) === 1 ? [{ label: 'Portal del cliente', id: 'btn-con-portal-cliente', onClick: () => compartirEnlacePortal({ entidad_tipo: 'cliente_ventas', entidad_id: id, contacto_id: id, titulo: 'Tus comprobantes', tituloEnlace: 'Portal del cliente (todas sus ventas)' }) }] : []),
          ...(Number(c.es_proveedor) === 1 ? [{ label: 'Portal del proveedor', id: 'btn-con-portal-prov', onClick: () => compartirEnlacePortal({ entidad_tipo: 'proveedor_compras', entidad_id: id, contacto_id: id, titulo: 'Tus comprobantes', tituloEnlace: 'Portal del proveedor (compras y órdenes)' }) }] : []),
          ...(Number(c.es_taller) === 1 ? [{ label: 'Portal del taller', id: 'btn-con-portal-taller', onClick: () => compartirEnlacePortal({ entidad_tipo: 'taller_trabajos', entidad_id: id, contacto_id: id, titulo: 'Tus trabajos en producción', tituloEnlace: 'Portal del taller (sus trabajos)' }) }] : []),
          { label: 'Ver Cta. Cte. PDF', id: 'btn-con-print-cc', onClick: () => openPdfFromGetEndpoint(`/api/print/cuenta-corriente/${existing.contacto?.id || c.id}/pdf`) },
      { label: 'Descargar Cta. Cte. PDF', id: 'btn-con-dl-cc', onClick: () => openPdfFromGetEndpoint(`/api/print/cuenta-corriente/${existing.contacto?.id || c.id}/pdf`) },
          { label: '+ Nuevo Contacto', id: 'btn-con-nuevo', onClick: () => navigate('/contactos/nuevo') },
        ] : []),
        { label: isEdit ? 'Guardar Cambios' : 'Crear Contacto', primary: true, onClick: saveContacto },
      ],
    },
    state,
    sheet: {
      groups: [
        {
          fields: CONTACTO_SHEET_FIELDS,
        },
      ],
      tabs,
    },
    meta: isEdit ? {
      entidadTipo: 'contacto',
      entidadId: id,
      titulo: c.nombre || 'Contacto',
      record: c,
    } : null,
  });

  mountFormFields(root.querySelector('#con-facturacion-fields'), facturacionFields, state);
  getConCustomFields = renderCustomFieldsSection(
    root.querySelector('#con-custom-fields'),
    contactoCfDefs,
    c?.custom_fields || {},
  );

  if (isEdit && !c.parent_id) {
    const openSubcontactoModal = async (sub = null) => {
      const isEditSub = Boolean(sub?.id);
      const res = await showFormModal({
        title: isEditSub ? `Editar Subcontacto: ${sub.nombre}` : `Nuevo Subcontacto de ${c.nombre}`,
        submitLabel: isEditSub ? 'Guardar Cambios' : 'Agregar Subcontacto',
        fields: [
          { name: 'nombre', label: 'Nombre / Referente *', type: 'text', required: true, value: sub?.nombre || '', placeholder: 'Ej: María López' },
          {
            name: 'tipo_contacto',
            label: 'Tipo',
            type: 'select',
            value: sub?.tipo_contacto || 'contacto',
            options: [
              { value: 'contacto', label: 'Contacto / Sector' },
              { value: 'facturacion', label: 'Facturación / Administración' },
              { value: 'entrega', label: 'Dirección de Entrega / Depósito' },
            ],
          },
          { name: 'contacto_nombre', label: 'Sector / Cargo', type: 'text', value: sub?.contacto_nombre || '', placeholder: 'Ej: Administración, Ventas' },
          { name: 'email', label: 'Email', type: 'email', value: sub?.email || '' },
          { name: 'telefono', label: 'Teléfono', type: 'text', value: sub?.telefono || '' },
          { name: 'direccion', label: 'Dirección (si difiere)', type: 'text', value: sub?.direccion || '' },
          { name: 'observaciones', label: 'Notas / Horarios', type: 'text', value: sub?.observaciones || '', placeholder: 'Ej: Retiro Lun a Vie 8 a 16hs' },
        ],
      });
      if (!res) return;
      try {
        const body = {
          nombre: res.nombre,
          parent_id: Number(id),
          tipo_contacto: res.tipo_contacto || 'contacto',
          contacto_nombre: res.contacto_nombre || '',
          email: res.email || '',
          telefono: res.telefono || '',
          direccion: res.direccion || '',
          observaciones: res.observaciones || '',
          es_cliente: Boolean(c.es_cliente),
          es_proveedor: Boolean(c.es_proveedor),
          es_taller: Boolean(c.es_taller),
        };
        if (isEditSub) {
          await api(`/api/contactos/${sub.id}`, { method: 'PUT', body: JSON.stringify(body) });
          toast('Subcontacto actualizado');
        } else {
          await api('/api/contactos', { method: 'POST', body: JSON.stringify(body) });
          toast('Subcontacto agregado');
        }
        await renderContactoFormView({ id }, container);
      } catch (err) { toast(err.message, true); }
    };

    const subWrap = root.querySelector('#con-subcontactos-table');
    if (subWrap) {
      renderDataTable(subWrap, {
        rows: subcontactos,
        selectable: false,
        paginate: false,
        emptyText: 'Sin subcontactos vinculados (ej. Administración, Facturación, Ventas).',
        columns: [
          { label: 'Nombre', render: s => `${esc(s.nombre)}` },
          { label: 'Tipo', render: s => `<span class="badge badge-muted">${esc(s.tipo_contacto || 'contacto')}</span>` },
          { label: 'Sector / Cargo', render: s => esc(s.contacto_nombre || '-') },
          { label: 'Email', render: s => esc(s.email || '-') },
          { label: 'Teléfono', render: s => esc(s.telefono || '-') },
          { label: 'Notas / Horario', render: s => esc(s.observaciones || '-') },
          {
            label: 'Acciones',
            align: 'right',
            render: s => `
              <div class="actions">
                ${renderActionBtn({ icon: 'edit', title: 'Editar subcontacto', attrs: { 'data-edit-sub': s.id } })}
                ${renderActionBtn({ icon: 'delete', title: 'Eliminar subcontacto', variant: 'danger', attrs: { 'data-del-sub': s.id } })}
              </div>
            `,
          },
        ],
      });
      subWrap.querySelectorAll('[data-edit-sub]').forEach(btn => {
        btn.addEventListener('click', () => {
          const sub = subcontactos.find(s => String(s.id) === String(btn.dataset.editSub));
          if (sub) openSubcontactoModal(sub);
        });
      });
      subWrap.querySelectorAll('[data-del-sub]').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (!(await showConfirmModal('¿Eliminar este subcontacto?'))) return;
          try {
            await api(`/api/contactos/${btn.dataset.delSub}`, { method: 'DELETE' });
            toast('Subcontacto eliminado');
            await renderContactoFormView({ id }, container);
          } catch (err) { toast(err.message, true); }
        });
      });
    }
    root.querySelector('#btn-add-subcontacto')?.addEventListener('click', () => openSubcontactoModal(null));
  }

  if (isEdit && existing) {
    root.querySelector('#btn-con-print-cc')?.addEventListener('click', async () => {
      try {
        await openPdfFromGetEndpoint(`/api/print/cuenta-corriente/${existing.contacto?.id || c.id}/pdf`);
      } catch (err) { toast(err.message, true); }
    });

    const { movsCliente, movsProveedor } = buildCuentaCorrienteMovimientos(existing);
    const ccDefs = [
      (c.es_cliente || movsCliente.length > 0) ? { id: 'con-cc-cli', titulo: 'Cuenta Corriente Cliente', movs: movsCliente, saldo: existing.saldo_cliente || 0, saldoLabel: 'Saldo a Cobrar' } : null,
      (c.es_proveedor || c.es_taller || movsProveedor.length > 0) ? { id: 'con-cc-prov', titulo: 'Cuenta Corriente Proveedor', movs: movsProveedor, saldo: existing.saldo_proveedor || 0, saldoLabel: 'Saldo a Pagar' } : null,
    ].filter(Boolean);
    const ccHtml = ccDefs.map(def => `
      <div class="card mb-lg">
        <div class="card-header sx-510ea6">
          <h2 class="m-0">${esc(def.titulo)}</h2>
          <span class="badge ${def.saldo > 0 ? 'badge-parcial' : 'badge-ok'}">${esc(def.saldoLabel)}: <strong>${fmtMoney(def.saldo)}</strong></span>
        </div>
        <div id="${def.id}"></div>
      </div>
    `).join('');
    const ccBox = root.querySelector('#con-cc-section');
    if (ccBox) {
      ccBox.innerHTML = ccHtml;
      for (const def of ccDefs) {
        renderDataTable(ccBox.querySelector(`#${def.id}`), {
          rows: def.movs,
          selectable: false,
          paginate: false,
          emptyText: 'Sin movimientos confirmados.',
          columns: [
            { label: 'Fecha y hora', render: m => esc(m.fechaHora || m.fecha || '-') },
            { label: 'Comprobante', render: m => esc(m.tipo) },
            {
              label: 'Número',
              render: m => {
                const href = /Venta/.test(m.tipo) ? `/ventas/${m.id}` : (/Compra/.test(m.tipo) ? `/compras/${m.id}` : null);
                const txt = `<strong>${esc(m.numero)}</strong>`;
                return href && m.id ? `<a href="${href}" data-link class="link-primary">${txt}</a>` : txt;
              },
            },
            { label: 'Debe', align: 'right', render: m => m.debe > 0 ? fmtMoney(m.debe) : '—' },
            { label: 'Haber', align: 'right', render: m => m.haber > 0 ? fmtMoney(m.haber) : '—' },
            { label: 'Saldo', align: 'right', render: m => `<strong>${fmtMoney(m.saldo)}</strong>` },
          ],
        });
      }
    }

    const compBox = root.querySelector('#con-comprobantes-section');
    if (compBox) {
      (async () => {
        const esCli = c.es_cliente || movsCliente.length > 0;
        const esProv = c.es_proveedor || c.es_taller || movsProveedor.length > 0;
        const asRows = (res) => (Array.isArray(res) ? res : (res?.items || []));
        const [ventasRes, comprasRes, cobrosRes, pagosRes] = await Promise.all([
          esCli ? api(`/api/ventas?contacto_id=${c.id}`).catch(() => []) : Promise.resolve([]),
          esProv ? api(`/api/compras?contacto_id=${c.id}`).catch(() => []) : Promise.resolve([]),
          esCli ? api(`/api/tesoreria/cobros?contacto_id=${c.id}`).catch(() => []) : Promise.resolve([]),
          esProv ? api(`/api/tesoreria/pagos?contacto_id=${c.id}`).catch(() => []) : Promise.resolve([]),
        ]);
        const bloques = [];
        if (esCli) {
          bloques.push({
            titulo: 'Ventas',
            hostId: 'con-comp-ventas',
            rows: asRows(ventasRes),
            emptyText: 'Sin ventas registradas.',
            columns: [
              { label: 'Fecha', render: r => esc(r.fecha || '-') },
              { label: 'Número', render: r => `<a href="/ventas/${r.id}" data-link class="link-primary">${esc(r.numero || ('#' + r.id))}</a><div class="muted text-sm">${esc(r.tipo_comprobante || '')}</div>` },
              { label: 'Estado', render: r => `<span class="badge badge-muted">${esc(r.estado || '-')}</span>` },
              { label: 'Total', align: 'right', render: r => fmtMoney(r.total || 0) },
              { label: 'Cobrado', align: 'right', render: r => fmtMoney(r.cobrado || 0) },
              { label: 'Saldo', align: 'right', render: r => fmtMoney(r.saldo_pendiente ?? (Number(r.total || 0) - Number(r.cobrado || 0))) },
            ],
          });
          bloques.push({
            titulo: 'Cobros',
            hostId: 'con-comp-cobros',
            rows: asRows(cobrosRes),
            emptyText: 'Sin cobros registrados.',
            columns: [
              { label: 'Fecha', render: r => esc(r.fecha || '-') },
              { label: 'Comprobante', render: r => `${esc(r.numero || r.concepto || ('#' + r.id))}` },
              { label: 'Método', render: r => esc(r.metodo || r.metodo_nombre || '-') },
              { label: 'Monto', align: 'right', render: r => fmtMoney(r.monto || 0) },
              { label: 'Estado', render: r => `<span class="badge badge-muted">${esc(r.estado || '-')}</span>` },
            ],
          });
        }
        if (esProv) {
          bloques.push({
            titulo: 'Compras',
            hostId: 'con-comp-compras',
            rows: asRows(comprasRes),
            emptyText: 'Sin compras registradas.',
            columns: [
              { label: 'Fecha', render: r => esc(r.fecha || '-') },
              { label: 'Número', render: r => `<a href="/compras/${r.id}" data-link class="link-primary">${esc(r.numero || ('#' + r.id))}</a><div class="muted text-sm">${esc(r.tipo_comprobante || '')}</div>` },
              { label: 'Estado', render: r => `<span class="badge badge-muted">${esc(r.estado || '-')}</span>` },
              { label: 'Total', align: 'right', render: r => fmtMoney(r.total || 0) },
              { label: 'Pagado', align: 'right', render: r => fmtMoney(r.pagado || 0) },
              { label: 'Saldo', align: 'right', render: r => fmtMoney(r.saldo_pendiente ?? (Number(r.total || 0) - Number(r.pagado || 0))) },
            ],
          });
          bloques.push({
            titulo: 'Pagos',
            hostId: 'con-comp-pagos',
            rows: asRows(pagosRes),
            emptyText: 'Sin pagos registrados.',
            columns: [
              { label: 'Fecha', render: r => esc(r.fecha || '-') },
              { label: 'Comprobante', render: r => `${esc(r.numero || r.concepto || ('#' + r.id))}` },
              { label: 'Método', render: r => esc(r.metodo || r.metodo_nombre || '-') },
              { label: 'Monto', align: 'right', render: r => fmtMoney(r.monto || 0) },
              { label: 'Estado', render: r => `<span class="badge badge-muted">${esc(r.estado || '-')}</span>` },
            ],
          });
        }
        compBox.innerHTML = bloques.length
          ? bloques.map(b => `<div class="card mb-lg"><div class="card-header"><h2>${esc(b.titulo)}</h2></div><div id="${b.hostId}"></div></div>`).join('')
          : '<p class="muted">Sin comprobantes para este contacto.</p>';
        for (const b of bloques) {
          renderDataTable(compBox.querySelector(`#${b.hostId}`), {
            rows: b.rows,
            selectable: false,
            paginate: false,
            emptyText: b.emptyText,
            columns: b.columns,
          });
        }
      })().catch((err) => toast(err?.message || 'No se pudieron cargar los comprobantes', true));
    }

    const impBox = root.querySelector('#con-imputaciones-section');
    const renderImputacionesBox = async () => {
      if (!impBox) return;
      const dominios = [];
      if (c.es_cliente || movsCliente.length > 0) dominios.push({ dom: 'ventas', label: 'Imputación Ventas (Cobros / NC ↔ Facturas)' });
      if (c.es_proveedor || c.es_taller || movsProveedor.length > 0) dominios.push({ dom: 'compras', label: 'Imputación Compras (Pagos / NC ↔ Facturas)' });
      if (!dominios.length) return;

      const blocks = await Promise.all(dominios.map(async ({ dom, label }) => {
        const est = await api(`/api/tesoreria/imputaciones/estado-cuenta?contacto_id=${c.id}&dominio=${dom}`);
        const facsPend = (est.facturas || []).filter(f => f.pendiente > 0.01);
        const compsDisp = (est.comprobantes || []).filter(cm => cm.disponible > 0.01);
        const imps = est.imputaciones || [];

        return {
          dom,
          imps,
          html: `
            <div class="card mb-lg">
              <div class="card-header"><h2>${esc(label)}</h2></div>
              <form class="form-imputar-cc toolbar sx-93cc35" data-dom="${dom}">
                <select name="comprobante" class="mw-220" ${compsDisp.length ? '' : 'disabled'}>
                  <option value="">${compsDisp.length ? '-- Elegir Cobro/Pago/NC con saldo --' : 'Sin comprobantes sin imputar'}</option>
                  ${compsDisp.map(cm => `<option value="${esc(cm.comprobante_tipo)}:${cm.id}" data-disp="${cm.disponible}">${esc(cm.comprobante_tipo.toUpperCase())} ${esc(cm.numero || `#${cm.id}`)} · Disp: ${fmtMoney(cm.disponible)}</option>`).join('')}
                </select>
                <select name="factura_id" class="mw-220" ${facsPend.length ? '' : 'disabled'}>
                  <option value="">${facsPend.length ? '-- Elegir Factura pendiente --' : 'Sin facturas pendientes'}</option>
                  ${facsPend.map(f => `<option value="${f.id}" data-pend="${f.pendiente}">${esc(f.numero || `#${f.id}`)} · Pend: ${fmtMoney(f.pendiente)}</option>`).join('')}
                </select>
                <input type="number" step="0.01" min="0.01" name="monto_imputado" placeholder="Monto a imputar" class="w-140" />
                <button type="submit" class="btn btn-primary" ${compsDisp.length && facsPend.length ? '' : 'disabled'}>Imputar</button>
              </form>
              <div id="con-imp-table-${dom}"></div>
            </div>
          `,
        };
      }));

      impBox.innerHTML = blocks.map(b => b.html).join('');
      for (const b of blocks) {
        renderDataTable(impBox.querySelector(`#con-imp-table-${b.dom}`), {
          rows: b.imps,
          selectable: false,
          paginate: false,
          emptyText: 'Sin imputaciones registradas.',
          columns: [
            { label: 'Fecha', render: im => esc(im.fecha) },
            { label: 'Tipo', render: im => `<code>${esc(im.comprobante_tipo)}</code>` },
            { label: 'Comprobante ID', render: im => `#${im.comprobante_id}` },
            { label: 'Factura', render: im => `<strong>${esc(im.factura_numero || `#${im.factura_id}`)}</strong>` },
            { label: 'Monto Imputado', align: 'right', render: im => `<strong>${fmtMoney(im.monto_imputado)}</strong>` },
            { label: '', render: im => renderActionBtn({ icon: 'close', title: 'Desimputar comprobante', variant: 'danger', attrs: { class: 'btn btn-icon btn-icon-danger btn-del-imp', 'data-id': im.id } }) },
          ],
        });
      }
      impBox.querySelectorAll('.form-imputar-cc').forEach(form => {
        const compSel = form.querySelector('select[name="comprobante"]');
        const facSel = form.querySelector('select[name="factura_id"]');
        const montoIn = form.querySelector('input[name="monto_imputado"]');
        const autoFill = () => {
          const disp = Number(compSel?.selectedOptions[0]?.dataset?.disp || 0);
          const pend = Number(facSel?.selectedOptions[0]?.dataset?.pend || 0);
          if (disp > 0 && pend > 0) montoIn.value = Math.min(disp, pend).toFixed(2);
        };
        compSel?.addEventListener('change', autoFill);
        facSel?.addEventListener('change', autoFill);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(form);
          const compVal = String(fd.get('comprobante') || '');
          const [comprobante_tipo, comprobante_id] = compVal.split(':');
          try {
            await api('/api/tesoreria/imputaciones', {
              method: 'POST',
              body: JSON.stringify({
                dominio: form.dataset.dom,
                comprobante_tipo,
                comprobante_id: Number(comprobante_id),
                factura_id: Number(fd.get('factura_id')),
                monto_imputado: Number(fd.get('monto_imputado')),
              }),
            });
            toast('Imputación registrada');
            await renderImputacionesBox();
          } catch (err) { toast(err.message, true); }
        });
      });
      impBox.querySelectorAll('.btn-del-imp').forEach(btn => btn.addEventListener('click', async () => {
        try {
          await api(`/api/tesoreria/imputaciones/${btn.dataset.id}`, { method: 'DELETE' });
          toast('Imputación eliminada');
          await renderImputacionesBox();
        } catch (err) { toast(err.message, true); }
      }));
    };
    renderImputacionesBox();
  }
}
