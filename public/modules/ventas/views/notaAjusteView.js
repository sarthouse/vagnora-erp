import { api, toast } from '../../../lib/api.js';
import { CARACTERES_DOCUMENTO } from '../../../lib/ssotConstants.js';
import { esc, fmtMoney, fmtDate, badgeForEstado, renderActionBtn } from '../../../lib/format.js';
import { navigate } from '../../../router.js';
import {
  withButtonLock,
  buildComprobanteCatalogMeta,
  syncComprobanteTotals,
  mountComprobanteLinesSheet,
} from '../../comercial/comprobanteFormHelper.js';
import { renderKpiStrip, renderDataTable, mountViewSchema, showConfirmModal } from '../../../lib/engine/index.js';
import { COMPROBANTES_AR, resolveNotaTipoFromOrigen, extractLetraComprobante } from '../../../lib/comprobantesAr.js';
import { parseImpuestosIds, calcLineNet } from '../../comercial/taxHelper.js';
import { printVentaComprobante } from '../print/ventaPrint.js';
import { ESTADOS_VENTA, ESTADOS_COMPRA, CLASES_DOCUMENTO, MOTIVOS_AJUSTE } from '../../../lib/stateMachine.js';

const loadFailed = (fallback) => (err) => {
  toast(`No se pudo cargar parte de la información: ${err?.message || err}`, true);
  return fallback;
};


const MOTIVOS_NC = [
  { value: MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA, label: 'Devolución de mercadería' },
  { value: MOTIVOS_AJUSTE.BONIFICACION_DESCUENTO, label: 'Bonificación / Descuento' },
  { value: MOTIVOS_AJUSTE.ERROR_FACTURACION, label: 'Error de facturación' },
];

const MOTIVOS_ND = [
  { value: MOTIVOS_AJUSTE.INTERESES_MORA, label: 'Intereses por mora' },
  { value: MOTIVOS_AJUSTE.DIFERENCIA_PRECIO, label: 'Diferencia de precio' },
  { value: MOTIVOS_AJUSTE.GASTOS_CARGO, label: 'Gastos / Cargos adicionales' },
  { value: MOTIVOS_AJUSTE.CHEQUE_RECHAZADO, label: 'Cheque rechazado' },
];

function labelMotivo(val) {
  return [...MOTIVOS_NC, ...MOTIVOS_ND].find(m => m.value === val)?.label || val || '-';
}

function routeBaseFor(dominio, clase) {
  const slug = clase === CLASES_DOCUMENTO.NOTA_CREDITO ? 'notas-credito' : 'notas-debito';
  return `/${dominio}/${slug}`;
}

export async function renderNotasAjusteView({ dominio = 'ventas', clase = CLASES_DOCUMENTO.NOTA_CREDITO } = {}) {
  const root = document.getElementById('app-view');
  const isVentas = dominio === 'ventas';
  const isNC = clase === CLASES_DOCUMENTO.NOTA_CREDITO;
  const basePath = routeBaseFor(dominio, clase);
  const endpoint = isVentas ? '/api/ventas' : '/api/compras';
  const notas = await api(`${endpoint}?clase=${encodeURIComponent(clase)}`);

  const estadoConfirmado = isVentas ? ESTADOS_VENTA.CONFIRMADA : ESTADOS_COMPRA.CONFIRMADO;
  const estadoBorrador = isVentas ? ESTADOS_VENTA.BORRADOR : ESTADOS_COMPRA.BORRADOR;
  const totalConfirmado = (notas || [])
    .filter(n => n.estado === estadoConfirmado || (isVentas && n.estado === ESTADOS_VENTA.ENTREGADA))
    .reduce((s, n) => s + Number(n.total || 0), 0);
  const borradores = (notas || []).filter(n => n.estado === estadoBorrador).length;

  mountViewSchema(root, {
    entity: `${dominio}_${clase}`,
    breadcrumb: { label: isVentas ? 'Volver a Ventas' : 'Volver a Compras', href: `/${dominio}` },
    title: isNC ? 'Notas de Crédito' : 'Notas de Débito',
    subtitle: isNC
      ? 'Devoluciones de mercadería, bonificaciones y ajustes vinculados a facturas.'
      : 'Intereses por mora, diferencias de precio, gastos y cargos adicionales.',
    statusbar: {
      actions: [
        { label: isNC ? '+ Nueva Nota de Crédito' : '+ Nueva Nota de Débito', primary: true, href: `${basePath}/nueva` },
      ],
    },
    kpis: [],
    sheet: {
      footerHtml: `<div id="na-kpis" class="mb-md"></div><div id="na-table"></div>`,
      tabs: [],
    },
    onAfterMount: () => {
      renderKpiStrip(root.querySelector('#na-kpis'), [
        { label: isNC ? 'Total Acreditado' : 'Total Debitado', value: fmtMoney(totalConfirmado) },
        { label: 'Borradores', value: String(borradores), tone: borradores > 0 ? 'warn' : 'default' },
        { label: 'Comprobantes', value: String((notas || []).length) },
      ]);

      renderDataTable(root.querySelector('#na-table'), {
        rows: notas || [],
        emptyText: isNC ? 'No hay Notas de Crédito registradas.' : 'No hay Notas de Débito registradas.',
        columns: [
          { label: 'Número', render: r => `<a href="${basePath}/${r.id}" data-link class="link-primary"><strong>${esc(r.numero || '#' + r.id)}</strong></a>` },
          { label: 'Tipo', render: r => `<span class="badge badge-muted">${esc(r.tipo_comprobante)}</span>` },
          { label: 'Fecha', render: r => fmtDate(r.fecha) },
          { label: isVentas ? 'Cliente' : 'Proveedor', render: r => esc(r.cliente_nombre || r.proveedor_nombre || r.contacto_nombre || '-') },
          { label: 'Factura Asoc.', render: r => r.comprobante_origen_id ? `<a href="/${dominio}/${r.comprobante_origen_id}" data-link class="link-primary">${esc(r.cbte_asoc || '#' + r.comprobante_origen_id)}</a>` : esc(r.cbte_asoc || '-') },
          { label: 'Motivo', render: r => `<span class="text-sm">${esc(labelMotivo(r.motivo_ajuste))}</span>` },
          { label: 'Estado', render: r => badgeForEstado(r.estado) },
          { label: 'Total', align: 'right', render: r => `<strong>${fmtMoney(r.total)}</strong>` },
          {
            label: 'Acciones',
            render: r => `
              <div class="actions">
                ${isVentas ? renderActionBtn({ icon: 'pdf', title: 'Imprimir PDF', attrs: { 'data-print-na': r.id } }) : ''}
                ${renderActionBtn({ icon: 'view', title: 'Abrir', href: `${basePath}/${r.id}` })}
              </div>
            `,
          },
        ],
      });

      if (isVentas) {
        root.querySelectorAll('[data-print-na]').forEach(btn => {
          btn.addEventListener('click', async () => {
            try {
              const d = await api(`/api/ventas/${btn.dataset.printNa}`);
              await printVentaComprobante({ venta: d.venta || {}, lineas: d.lineas || [], impuestos: d.impuestos || [] });
            } catch (err) { toast(err.message, true); }
          });
        });
      }
    },
  });
}

export async function renderNotaAjusteFormView({ id, dominio = 'ventas', clase = CLASES_DOCUMENTO.NOTA_CREDITO } = {}) {
  const root = document.getElementById('app-view');
  const isEdit = Boolean(id);
  const isVentas = dominio === 'ventas';
  const params = new URLSearchParams(window.location.search);
  const origenIdParam = !isEdit ? params.get('origen_id') : null;
  const baseEndpoint = isVentas ? '/api/ventas' : '/api/compras';

  const [existing, contactos, productos, facturasAll, empresa, puntosVenta, diarios, impuestosConfig, unidades, tiposComprobanteDb] = await Promise.all([
    isEdit ? api(`${baseEndpoint}/${id}`) : Promise.resolve(null),
    api(`/api/contactos?${isVentas ? 'es_cliente=1' : 'es_proveedor=1'}`),
    api(`/api/productos?${isVentas ? 'se_vende=1' : 'se_compra=1'}`),
    api(`${baseEndpoint}?clase=${CLASES_DOCUMENTO.FACTURA}`),
    api('/api/empresa'),
    api('/api/puntos-venta'),
    api('/api/tesoreria/diarios').catch(loadFailed([])),
    api(`/api/impuestos?aplica_a=${dominio}&solo_activos=1`).catch(loadFailed([])),
    api('/api/unidades').catch(loadFailed([])),
    api(`/api/config/tipos-comprobante?activo=1&ambito=${dominio}`).catch(loadFailed([])),
  ]);

  const existingDoc = isVentas ? existing?.venta : existing?.compra;
  const effectiveClase = existingDoc?.clase_documento || clase;
  const isNC = effectiveClase === CLASES_DOCUMENTO.NOTA_CREDITO;
  const basePath = routeBaseFor(dominio, effectiveClase);
  const motivos = isNC ? MOTIVOS_NC : MOTIVOS_ND;

  const estadoBorrador = isVentas ? ESTADOS_VENTA.BORRADOR : ESTADOS_COMPRA.BORRADOR;
  const estadoConfirmado = isVentas ? ESTADOS_VENTA.CONFIRMADA : ESTADOS_COMPRA.CONFIRMADO;
  const estadoAnulado = isVentas ? ESTADOS_VENTA.ANULADA : ESTADOS_COMPRA.ANULADO;

  const facturasConfirmadas = (facturasAll || []).filter(f =>
    isVentas
      ? [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(f.estado)
      : f.estado === ESTADOS_COMPRA.CONFIRMADO
  );

  const diariosDominio = (diarios || []).filter(d => d.tipo === dominio && d.activo !== 0);
  const defaultIva = Number(
    isVentas
      ? (empresa?.alicuota_iva_ventas_defecto ?? empresa?.alicuota_iva_defecto ?? 21)
      : (empresa?.alicuota_iva_compras_defecto ?? empresa?.alicuota_iva_defecto ?? 21)
  );
  const prodMap = new Map((productos || []).map(p => [String(p.id), p]));
  const { impCatalogMap, impCatalogOptions, defaultIvaImp } = buildComprobanteCatalogMeta(impuestosConfig, defaultIva, { aplicaA: dominio });
  const catalogBase = (Array.isArray(tiposComprobanteDb) && tiposComprobanteDb.length > 0) ? tiposComprobanteDb : COMPROBANTES_AR;

  const state = existingDoc ? {
    ...existingDoc,
    contacto_id: String(existingDoc.contacto_id || ''),
    comprobante_origen_id: existingDoc.comprobante_origen_id ? String(existingDoc.comprobante_origen_id) : '',
    diario_id: existingDoc.diario_id ? String(existingDoc.diario_id) : '',
    punto_venta: existingDoc.punto_venta ? String(existingDoc.punto_venta) : '',
    revierte_stock: Boolean(Number(existingDoc.revierte_stock ?? (existingDoc.motivo_ajuste === MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA ? 1 : 0))),
  } : {
    numero: '',
    clase_documento: effectiveClase,
    comprobante_origen_id: origenIdParam ? String(origenIdParam) : '',
    cbte_asoc: '',
    motivo_ajuste: motivos[0].value,
    revierte_stock: isNC && motivos[0].value === MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA,
    fecha: new Date().toISOString().slice(0, 10),
    caracter: CARACTERES_DOCUMENTO.FISCAL,
    tipo_comprobante: isNC ? (isVentas ? 'NC-B' : 'NC-A') : (isVentas ? 'ND-B' : 'ND-A'),
    punto_venta: String(puntosVenta.find(p => p.es_default)?.numero || puntosVenta[0]?.numero || 1),
    diario_id: String(diariosDominio[0]?.id || ''),
    estado: estadoBorrador,
    observaciones: '',
    contacto_id: '',
    ubicacion_id: null,
    moneda: 'ARS',
    tipo_cambio: 1,
  };

  let lineas = (existing?.lineas || []).map(l => ({
    producto_id: l.producto_id ? String(l.producto_id) : '',
    tipo_linea: l.tipo_linea || 'producto',
    descripcion: l.descripcion || l.producto_nombre || l.item_nombre || '',
    cantidad: Number(l.cantidad || 0),
    udm: l.udm || (isVentas ? 'pares' : 'unidades'),
    precio_unitario: Number(l.precio_unitario || 0),
    descuento_pct: Number(l.descuento_pct || 0),
    impuestos_ids: parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json),
    alicuota_iva: Number(l.alicuota_iva ?? defaultIva),
    subtotal: Number(l.subtotal || 0),
  }));

  let impuestos = (existing?.impuestos || []).map(imp => ({
    impuesto_id: imp.impuesto_id || null,
    nombre: imp.nombre || '',
    tipo: imp.tipo || 'percepcion',
    base: Number(imp.base || 0),
    alicuota: Number(imp.alicuota || 0),
    monto: Number(imp.monto || 0),
  }));

  const refreshSeqIfNeeded = async () => {
    if (isEdit || !isVentas || !state.tipo_comprobante) return;
    try {
      const pv = state.punto_venta || '';
      const seq = await api(`/api/secuencias/siguiente?code=${encodeURIComponent(state.tipo_comprobante)}${pv ? `&punto_venta=${pv}` : ''}`);
      if (seq?.numero) state.numero = seq.numero;
    } catch { /* ignore */ }
  };

  const applyFacturaOrigen = async (facId) => {
    if (!facId) return;
    const data = await api(`${baseEndpoint}/${facId}`);
    const orig = isVentas ? data?.venta : data?.compra;
    if (!orig) return;

    state.comprobante_origen_id = String(orig.id);
    state.cbte_asoc = orig.numero || `${isVentas ? 'Venta' : 'Compra'} #${orig.id}`;
    state.contacto_id = String(orig.contacto_id || '');
    state.diario_id = orig.diario_id ? String(orig.diario_id) : state.diario_id;
    state.caracter = orig.caracter || 'fiscal';
    state.punto_venta = orig.punto_venta ? String(orig.punto_venta) : state.punto_venta;
    state.tipo_comprobante = resolveNotaTipoFromOrigen(orig.tipo_comprobante, effectiveClase);
    state.ubicacion_id = orig.ubicacion_id || null;
    state.moneda = orig.moneda || 'ARS';
    state.tipo_cambio = Number(orig.tipo_cambio || 1);

    await refreshSeqIfNeeded();

    lineas = (data.lineas || []).filter(l => Number(l.cantidad) > 0).map(l => {
      const prod = l.producto_id ? prodMap.get(String(l.producto_id)) : null;
      const impIds = parseImpuestosIds(l.impuestos_ids ?? l.impuestos_json);
      const row = {
        producto_id: l.producto_id ? String(l.producto_id) : '',
        tipo_linea: l.tipo_linea || 'producto',
        descripcion: l.descripcion || l.producto_nombre || l.item_nombre || prod?.nombre || '',
        cantidad: Number(l.cantidad || 0),
        udm: l.udm || prod?.udm || (isVentas ? 'pares' : 'unidades'),
        precio_unitario: Number(l.precio_unitario || 0),
        descuento_pct: Number(l.descuento_pct || 0),
        impuestos_ids: impIds.length > 0 ? impIds : (defaultIvaImp ? [String(defaultIvaImp.id)] : []),
        alicuota_iva: Number(l.alicuota_iva ?? defaultIva),
        subtotal: 0,
      };
      row.subtotal = Number(calcLineNet(row).toFixed(2));
      return row;
    });

    impuestos = (data.impuestos || []).map(imp => ({
      impuesto_id: imp.impuesto_id || null,
      nombre: imp.nombre || '',
      tipo: imp.tipo || 'percepcion',
      base: Number(imp.base || 0),
      alicuota: Number(imp.alicuota || 0),
      monto: Number(imp.monto || 0),
    }));
  };

  if (!isEdit && origenIdParam) {
    await applyFacturaOrigen(origenIdParam);
  } else if (!isEdit) {
    await refreshSeqIfNeeded();
  }

  const getAllowedTipos = () => {
    const origFac = facturasConfirmadas.find(f => String(f.id) === String(state.comprobante_origen_id));
    const inheritedTipo = origFac ? resolveNotaTipoFromOrigen(origFac.tipo_comprobante, effectiveClase) : null;
    const inheritedLetra = inheritedTipo ? extractLetraComprobante(inheritedTipo) : null;
    return catalogBase
      .filter(c => {
        if (c.clase !== effectiveClase) return false;
        if (isEdit && c.code === state.tipo_comprobante) return true;
        if (state.caracter === CARACTERES_DOCUMENTO.INTERNO) return c.caracter === CARACTERES_DOCUMENTO.INTERNO;
        if (c.caracter !== CARACTERES_DOCUMENTO.FISCAL) return false;
        if (inheritedLetra) return c.letra === inheritedLetra;
        return true;
      })
      .map(c => ({ value: c.code, label: c.label }));
  };

  const draw = () => {
    const editable = !isEdit || state.estado === estadoBorrador;
    const isDraft = state.estado === estadoBorrador;
    const noIvaNow = state.caracter === CARACTERES_DOCUMENTO.INTERNO || /-C$/i.test(String(state.tipo_comprobante || ''));
    const steps = state.estado === estadoAnulado
      ? [{ key: estadoBorrador, label: estadoBorrador }, { key: estadoAnulado, label: estadoAnulado }]
      : [{ key: estadoBorrador, label: estadoBorrador }, { key: estadoConfirmado, label: estadoConfirmado }];

    const saveNota = async (targetEstado, btnEl) => {
      if (!Number(state.contacto_id)) {
        toast(`Seleccioná un ${isVentas ? 'cliente' : 'proveedor'} o factura asociada.`, true);
        return;
      }
      if (!state.comprobante_origen_id && state.caracter === CARACTERES_DOCUMENTO.FISCAL && targetEstado !== estadoBorrador) {
        toast('Seleccioná el Comprobante Asociado para confirmar.', true);
        return;
      }
      if (!isVentas && state.caracter === CARACTERES_DOCUMENTO.FISCAL && targetEstado !== estadoBorrador && !String(state.numero || '').trim()) {
        toast('Ingresá el número de comprobante del proveedor.', true);
        return;
      }
      const payload = {
        contacto_id: Number(state.contacto_id),
        diario_id: state.diario_id ? Number(state.diario_id) : null,
        caracter: state.caracter || 'fiscal',
        tipo_comprobante: state.tipo_comprobante,
        clase_documento: effectiveClase,
        comprobante_origen_id: state.comprobante_origen_id ? Number(state.comprobante_origen_id) : null,
        cbte_asoc: state.cbte_asoc || '',
        motivo_ajuste: state.motivo_ajuste,
        revierte_stock: isNC ? (state.revierte_stock ? 1 : 0) : 0,
        punto_venta: state.punto_venta || '',
        numero: state.numero || '',
        fecha: state.fecha,
        ubicacion_id: state.ubicacion_id || null,
        moneda: state.moneda || 'ARS',
        tipo_cambio: Number(state.tipo_cambio || 1),
        estado: targetEstado,
        observaciones: state.observaciones || '',
        lineas,
        impuestos,
      };
      await withButtonLock(btnEl || root.querySelector('.ve-detail-actions .btn-primary'), 'Guardando...', async () => {
        try {
          if (isEdit) {
            if (!isVentas && targetEstado === estadoConfirmado && isDraft) {
              await api(`/api/compras/${id}`, { method: 'PUT', body: JSON.stringify({ ...payload, estado: estadoBorrador }) });
              await api(`/api/compras/${id}/confirmar`, {
                method: 'POST',
                body: JSON.stringify({
                  numero: payload.numero,
                  motivo_ajuste: payload.motivo_ajuste,
                  revierte_stock: payload.revierte_stock,
                }),
              });
            } else {
              await api(`${baseEndpoint}/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
            }
            toast(targetEstado === estadoConfirmado ? 'Comprobante confirmado' : 'Borrador actualizado');
            await renderNotaAjusteFormView({ id, dominio, clase: effectiveClase });
          } else {
            const res = await api(baseEndpoint, { method: 'POST', body: JSON.stringify(payload) });
            toast(targetEstado === estadoConfirmado ? 'Comprobante confirmado' : 'Borrador guardado');
            navigate(`${basePath}/${res.id}`);
          }
        } catch (err) { toast(err.message, true); }
      });
    };

    const actions = [
      ...(editable ? [{
        label: 'Guardar Borrador',
        onClick: (ev) => saveNota(estadoBorrador, ev?.currentTarget),
      }] : []),
      ...(isDraft ? [{
        label: isNC ? 'Confirmar Nota de Crédito' : 'Confirmar Nota de Débito',
        primary: true,
        onClick: (ev) => saveNota(estadoConfirmado, ev?.currentTarget),
      }] : []),
      ...(isEdit && state.estado !== estadoAnulado && !state.cae ? [{
        label: 'Anular',
        className: 'btn btn-danger',
        onClick: async (ev) => {
          if (!(await showConfirmModal('¿Anular este comprobante?'))) return;
          await withButtonLock(ev?.currentTarget, 'Anulando...', async () => {
            try {
              if (isVentas) await api(`/api/ventas/${id}`, { method: 'PUT', body: JSON.stringify({ estado: estadoAnulado }) });
              else await api(`/api/compras/${id}/anular`, { method: 'POST' });
              toast('Comprobante anulado');
              await renderNotaAjusteFormView({ id, dominio, clase: effectiveClase });
            } catch (err) { toast(err.message, true); }
          });
        },
      }] : []),
      ...(isEdit && isVentas ? [{
        label: 'Imprimir / PDF',
        onClick: async () => {
          try {
            const d = await api(`/api/ventas/${id}`);
            await printVentaComprobante({ venta: d.venta || {}, lineas: d.lineas || [], impuestos: d.impuestos || [], empresa });
          } catch (err) { toast(err.message, true); }
        },
      }] : []),
    ];

    mountViewSchema(root, {
      entity: `${dominio}_${effectiveClase}`,
      breadcrumb: { label: isNC ? 'Volver a Notas de Crédito' : 'Volver a Notas de Débito', href: basePath },
      title: isEdit
        ? `${state.tipo_comprobante} ${state.numero || '#' + id}`
        : (isNC ? 'Nueva Nota de Crédito' : 'Nueva Nota de Débito'),
      badge: {
        text: state.estado,
        className: state.estado === estadoConfirmado ? 'badge-ok' : state.estado === estadoAnulado ? 'badge-danger' : 'badge-muted',
      },
      statusbar: { actions, steps, currentStep: state.estado },
      kpis: [],
      state,
      record: existingDoc || state,
      meta: isEdit ? {
        entidadTipo: isVentas ? 'venta' : 'compra',
        entidadId: id,
        titulo: `${state.tipo_comprobante} ${state.numero || '#' + id}`,
        record: existingDoc || state,
      } : null,
      sheet: {
        groups: [
          {
            title: isNC ? 'Datos de la Nota de Crédito' : 'Datos de la Nota de Débito',
            fields: [
              {
                name: 'contacto_id',
                label: isVentas ? 'Cliente' : 'Proveedor',
                widget: 'many2one',
                relation: 'contactos',
                required: true,
                readonly: !editable || Boolean(state.comprobante_origen_id),
                placeholder: `Buscar ${isVentas ? 'cliente' : 'proveedor'}...`,
                options: () => (contactos || []).map(c => ({ value: String(c.id), label: c.nombre, sublabel: c.cuit || c.condicion_iva || '', raw: c })),
                getDetailUrl: (it) => `/contactos/${it.value}`,
                onChange: () => {
                  state.comprobante_origen_id = '';
                  draw();
                },
              },
              {
                name: 'fecha',
                label: 'Fecha',
                type: 'date',
                required: true,
                readonly: !editable,
              },
              {
                name: 'comprobante_origen_id',
                label: 'Comprobante Asociado',
                widget: 'many2one',
                relation: dominio,
                required: state.caracter === CARACTERES_DOCUMENTO.FISCAL,
                readonly: !editable,
                placeholder: 'Buscar factura confirmada...',
                options: () => facturasConfirmadas
                  .filter(f => !state.contacto_id || String(f.contacto_id) === String(state.contacto_id))
                  .map(f => ({
                    value: String(f.id),
                    label: `${f.numero || '#' + f.id} · ${fmtDate(f.fecha)} · ${fmtMoney(f.total)}`,
                    sublabel: `${f.tipo_comprobante} · ${f.cliente_nombre || f.proveedor_nombre || ''}`,
                    raw: f,
                  })),
                getDetailUrl: (it) => `/${dominio}/${it.value}`,
                onChange: async (val) => {
                  if (!val) return;
                  try {
                    await applyFacturaOrigen(val);
                    draw();
                  } catch (err) { toast(err.message, true); }
                },
              },
              {
                name: 'diario_id',
                label: 'Diario Contable',
                type: 'select',
                readonly: !editable,
                options: () => [
                  { value: '', label: '-- Automático --' },
                  ...diariosDominio.map(d => ({ value: String(d.id), label: `${d.codigo} · ${d.nombre}` })),
                ],
              },
              {
                name: 'tipo_comprobante',
                label: 'Tipo de Comprobante',
                type: 'select',
                required: true,
                readonly: !editable,
                options: getAllowedTipos,
                onChange: async () => {
                  await refreshSeqIfNeeded();
                  draw();
                },
              },
              {
                name: 'punto_venta',
                label: 'Punto de Venta',
                type: 'select',
                readonly: !editable,
                options: () => (puntosVenta || []).map(p => ({
                  value: String(p.numero),
                  label: `${String(p.numero).padStart(4, '0')} · ${p.nombre}`,
                })),
                onChange: async () => {
                  await refreshSeqIfNeeded();
                  draw();
                },
              },
              {
                name: 'numero',
                label: 'Número',
                type: 'text',
                readonly: !editable || (isVentas && state.caracter === CARACTERES_DOCUMENTO.FISCAL),
                placeholder: isVentas ? 'Automático' : '0001-00001234',
              },
              {
                name: 'motivo_ajuste',
                label: 'Motivo',
                type: 'select',
                required: true,
                readonly: !editable,
                options: motivos,
                onChange: (val) => {
                  if (isNC) {
                    state.revierte_stock = val === MOTIVOS_AJUSTE.DEVOLUCION_MERCADERIA;
                    draw();
                  }
                },
              },
              ...(isNC ? [{
                name: 'revierte_stock',
                label: 'Revierte Stock',
                type: 'checkbox',
                readonly: !editable,
              }] : []),
              {
                name: 'estado',
                label: 'Estado',
                type: 'text',
                readonly: true,
              },
              {
                name: 'observaciones',
                label: 'Observaciones',
                type: 'text',
                full: true,
                readonly: !editable,
                placeholder: 'Detalle adicional del ajuste...',
              },
            ],
          },
        ],
        footerHtml: `
          <div class="card mb-md">
            <div class="card-header">
              <h2>Detalle de Ítems / Conceptos</h2>
              <span class="muted text-sm">Impuestos y alícuotas según configuración fiscal (SSOT)</span>
            </div>
            <div id="na-lines-sheet"></div>
            <div id="na-totals-host"></div>
          </div>
        `,
        tabs: [],
      },
      onAfterMount: () => {
        const syncTotals = () => syncComprobanteTotals(root.querySelector('#na-totals-host'), lineas, impCatalogMap, {
          extraImpuestos: impuestos,
          noIva: noIvaNow,
          prodMap,
        });
        syncTotals();

        mountComprobanteLinesSheet(root.querySelector('#na-lines-sheet'), {
          lineas,
          productos,
          prodMap,
          impCatalogMap,
          impCatalogOptions,
          defaultIva,
          defaultIvaImp,
          editable,
          noIva: noIvaNow,
          udmDefault: isVentas ? 'pares' : 'unidades',
          unidades,
          onTotalsChange: syncTotals,
        });
      },
    });
  };

  draw();
}
