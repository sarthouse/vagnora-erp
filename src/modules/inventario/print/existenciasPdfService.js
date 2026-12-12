import { ReciboTesoreriaPdf } from '../../../core/print/basePrintDocument.js';

export class ExistenciasPdfService extends ReciboTesoreriaPdf {
  constructor(deps = {}) {
    super(deps);
  }

  render(payload = {}, emp = {}) {
    const items = Array.isArray(payload.items) ? payload.items : [];
    const filtros = payload.filtros || {};
    const sub = [
      filtros.search ? `Filtro: "${filtros.search}"` : '',
      filtros.onlyAlerts ? 'Solo bajo mínimo' : '',
      `${items.length} ítem(s)`,
    ].filter(Boolean).join(' · ');

    const ctx = this.createReportSession('REPORTE DE EXISTENCIAS / STOCK', emp, { subtitle: sub });
    const { doc, m, w, borderCol, mutedCol } = ctx;

    const cols = [
      { label: 'Producto / Componente', w: 58 },
      { label: 'Categoría', w: 28 },
      { label: 'Stock', w: 20, align: 'right' },
      { label: 'Reserv.', w: 18, align: 'right' },
      { label: 'Disp.', w: 20, align: 'right' },
      { label: 'Mín.', w: 16, align: 'right' },
      { label: 'Costo u.', w: w - 7 - 58 - 28 - 20 - 18 - 20 - 16, align: 'right' },
    ];

    ctx.drawTableHeaders(cols);

    if (items.length === 0) {
      doc.text('No hay existencias para los filtros seleccionados.', m + 4, ctx.y + 4, { size: 8, color: mutedCol });
      return ctx.finish();
    }

    let totalValorizado = 0;
    const rows = items.map((it) => {
      const stock = Number(it.stock || 0);
      // Valuación por lote: costo del lote si está cargado; si no, costo del producto.
      const costo = Number(it.lote_costo_unitario || 0) > 0
        ? Number(it.lote_costo_unitario)
        : Number(it.costo || it.producto_costo || 0);
      totalValorizado += (it.valor_disponible !== undefined && it.valor_disponible !== null)
        ? Number(it.valor_disponible)
        : Math.max(0, stock) * costo;
      return [
        it.nombre || '-',
        it.categoria || it.tipo || '-',
        `${this.fmtNum(stock, 2)} ${it.udm || ''}`.trim(),
        this.fmtNum(it.reservado || 0, 2),
        this.fmtNum(it.disponible ?? stock, 2),
        this.fmtNum(it.stock_minimo || 0, 2),
        this.fmtMoney(costo),
      ];
    });
    ctx.drawRows(cols, rows, { fontSize: 7.2, boldCols: [0, 4] });

    ctx.ensureSpace(10);
    ctx.y += 3;
    doc.line(m + 2, ctx.y, m + w - 2, ctx.y, { color: borderCol, lineWidth: 0.5 });
    ctx.y += 2.5;
    doc.text(`Total ítems: ${items.length}`, m + 3.5, ctx.y, { size: 8, bold: true });
    doc.text(`Valorización total (disponible × costo): ${this.fmtMoney(totalValorizado)}`, m + w - 3.5, ctx.y, {
      size: 8.2,
      bold: true,
      align: 'right',
    });

    return ctx.finish();
  }
}

export const defaultExistenciasPdfService = new ExistenciasPdfService();

export function generateExistenciasPdf(payload = {}, emp = {}) {
  return defaultExistenciasPdfService.render(payload, emp);
}
