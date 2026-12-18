import { fmtDateAr, fmtNumAr } from '../../../core/print/pdfBuilder.js';
import { fmtMoneyAr } from '../../../core/print/printLayout.js';

/**
 * Fase 7 (§12): existencias y hoja de códigos internos como spec declarativo.
 * Sin snapshot: son fotos al momento de imprimir, con los filtros de la ruta.
 */

export function specExistencias(items = [], { porLote = false, filtros = {} } = {}, emp = {}) {
  const totalValorizado = items.reduce((s, it) => {
    const stock = Number(it.stock || 0);
    const costo = Number(it.costo_valuacion || 0) > 0 ? Number(it.costo_valuacion) : (Number(it.lote_costo_unitario || 0) > 0 ? Number(it.lote_costo_unitario) : Number(it.costo || it.producto_costo || 0));
    return s + (it.valor_disponible !== undefined && it.valor_disponible !== null
      ? Number(it.valor_disponible)
      : Math.max(0, stock) * costo);
  }, 0);

  const subtitulo = [
    porLote ? 'Detalle por lote y ubicación' : '',
    filtros.search ? `Filtro: "${filtros.search}"` : '',
    filtros.onlyAlerts ? 'Solo bajo mínimo' : '',
    `${items.length} ítem(s)`,
  ].filter(Boolean).join(' · ');

  const columnas = porLote
    ? [
        { clave: '_producto', label: 'Producto / Componente', ancho: 44 },
        { clave: 'lote', label: 'Lote', ancho: 22 },
        { clave: '_vencimiento', label: 'Vencimiento', ancho: 24 },
        { clave: 'ubicacion_nombre', label: 'Ubicación', ancho: 28 },
        { clave: '_stock', label: 'Stock', ancho: 20, align: 'right' },
        { clave: 'reservado', label: 'Reserv.', ancho: 16, align: 'right', formato: 'num' },
        { clave: 'disponible', label: 'Disp.', ancho: 18, align: 'right', formato: 'num' },
        { clave: '_costo', label: 'Costo u.', ancho: 24, align: 'right' },
      ]
    : [
        { clave: 'sku', label: 'Código', ancho: 20 },
        { clave: 'nombre', label: 'Producto / Componente', ancho: 48 },
        { clave: 'categoria', label: 'Categoría', ancho: 26 },
        { clave: '_stock', label: 'Stock', ancho: 20, align: 'right' },
        { clave: 'reservado', label: 'Reserv.', ancho: 16, align: 'right', formato: 'num' },
        { clave: 'disponible', label: 'Disp.', ancho: 18, align: 'right', formato: 'num' },
        { clave: 'stock_minimo', label: 'Mín.', ancho: 14, align: 'right', formato: 'num' },
        { clave: '_costo', label: 'Costo u.', ancho: 24, align: 'right' },
      ];

  const costoDe = (it) => Number(it.costo_valuacion || 0) > 0 ? Number(it.costo_valuacion) : (Number(it.lote_costo_unitario || 0) > 0 ? Number(it.lote_costo_unitario) : Number(it.costo || it.producto_costo || 0));

  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'REPORTE DE EXISTENCIAS / STOCK' },
    contraparte: null,
    bloques: [
      { tipo: 'texto', texto: subtitulo },
      {
        tipo: 'tabla',
        columnas,
        filas: items.map(it => {
          const stock = Number(it.stock || 0);
          if (porLote) {
            return {
              _producto: it.nombre || '-',
              lote: it.lote || '-',
              _vencimiento: it.lote_fecha_vencimiento ? String(it.lote_fecha_vencimiento).slice(0, 10) : '-',
              ubicacion_nombre: it.ubicacion_nombre || '-',
              _stock: `${fmtNumAr(stock, 2)} ${it.udm || ''}`.trim(),
              reservado: Number(it.reservado ?? it.stock_reservado ?? 0),
              disponible: Number(it.disponible ?? it.stock_disponible ?? stock),
              _costo: fmtMoneyAr(costoDe(it)),
            };
          }
          return {
            sku: it.sku || '-',
            nombre: it.nombre || '-',
            categoria: it.categoria || it.tipo || '-',
            _stock: `${fmtNumAr(stock, 2)} ${it.udm || ''}`.trim(),
            reservado: Number(it.reservado || 0),
            disponible: Number(it.disponible ?? stock),
            stock_minimo: Number(it.stock_minimo || 0),
            _costo: fmtMoneyAr(costoDe(it)),
          };
        }),
      },
      {
        tipo: 'totales',
        lineas: [{ label: `Total ítems: ${items.length}`, monto: totalValorizado }],
        total: { label: 'VALORIZACIÓN TOTAL:', monto: totalValorizado },
      },
    ],
    codigoBarras: null,
    anulado: false,
  };
}

export function specCodigosInternos(items = [], emp = {}) {
  const lista = items
    .map(it => ({
      nombre: it.nombre || it.producto_nombre || '-',
      codigo: String(it.codigo_barras || it.sku || it.id || it.producto_id || '').trim(),
      sku: String(it.sku || '').trim(),
    }))
    .filter(it => it.codigo);

  return {
    formato: 'A4',
    encabezado: { tipo: 'empresa', titulo: 'HOJA INTERNA DE CÓDIGOS DE BARRAS' },
    contraparte: null,
    bloques: lista.length
      ? [
          { tipo: 'texto', texto: `${lista.length} producto(s) · Sin barcode se imprime el código interno (SKU/id)` },
          { tipo: 'etiquetasCodigo', items: lista },
        ]
      : [{ tipo: 'texto', texto: 'No hay productos con código para imprimir.' }],
    codigoBarras: null,
    anulado: false,
  };
}

export function fechaText(fecha) {
  return fmtDateAr(fecha) || '';
}
