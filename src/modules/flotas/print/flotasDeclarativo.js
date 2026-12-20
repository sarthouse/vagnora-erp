import { BasePrintDocument } from '../../../core/print/basePrintDocument.js';

/**
 * Hoja de ruta de Flotas como documento PDF declarativo (§14 impresión):
 * cabecera de empresa, vehículo/chofer, paradas ordenadas con seguimiento
 * y espacio de firma. Sin acceso a repositorios (datos ya resueltos).
 */
export class FlotasHojaRutaPdf extends BasePrintDocument {
  constructor(deps = {}) {
    super(deps);
  }

  dibujar(hoja = {}, emp = {}) {
    const doc = this.createDocument();
    let ctx = this.createPageContext(doc, emp, 'A4');
    const paradas = Array.isArray(hoja.paradas) ? hoja.paradas : [];

    const nuevaPagina = () => { ctx = this.createPageContext(doc, emp, 'A4'); };
    const asegurarEspacio = (necesario) => {
      if (ctx.yBottom - necesario < ctx.m + 52) nuevaPagina();
    };

    // Encabezado
    let y = ctx.m + 10;
    doc.text('HOJA DE RUTA', ctx.m, y, { size: 16, bold: true });
    const tituloDer = hoja.numero || `#${hoja.id || ''}`;
    doc.text(String(tituloDer), ctx.spec.w - ctx.m, y, { size: 13, bold: true, align: 'right' });
    y += 8;
    doc.line(ctx.m, y, ctx.m + ctx.w, y, { lineWidth: 0.7 });
    y += 7;
    const lineaInfo = [
      hoja.fecha ? `Fecha: ${this.fmtDate(hoja.fecha)}` : '',
      hoja.vehiculo_patente ? `Vehículo: ${hoja.vehiculo_patente}` : '',
      hoja.chofer_nombre ? `Chofer: ${hoja.chofer_nombre}` : '',
      hoja.estado ? `Estado: ${hoja.estado}` : '',
    ].filter(Boolean).join('   ·   ');
    if (lineaInfo) { doc.text(lineaInfo, ctx.m, y, { size: 9.5 }); y += 6; }
    if (hoja.observaciones) { doc.text(`Observaciones: ${hoja.observaciones}`, ctx.m, y, { size: 9.5 }); y += 6; }
    y += 4;

    // Columnas de paradas
    const cols = [
      { label: '#', x: ctx.m, w: 10 },
      { label: 'Cliente', x: ctx.m + 10, w: 52 },
      { label: 'Dirección', x: ctx.m + 62, w: 62 },
      { label: 'Seguimiento', x: ctx.m + 124, w: 34 },
      { label: 'Estado', x: ctx.m + 158, w: 32 },
    ];
    const dibujarEncabezadoTabla = () => {
      doc.rect(ctx.m, y - 4.5, ctx.w, 7, { fill: ctx.fillHeader });
      for (const c of cols) doc.text(c.label, c.x + 2, y, { size: 8.5, bold: true, color: ctx.totalTextCol });
      y += 8;
    };
    dibujarEncabezadoTabla();

    if (!paradas.length) {
      doc.text('Sin paradas cargadas.', ctx.m, y, { size: 9.5, color: ctx.mutedCol });
      y += 8;
    }
    for (const p of paradas) {
      asegurarEspacio(12);
      const fila = [
        String(p.orden ?? ''),
        String(p.contacto_nombre || '—'),
        String(p.direccion || '—'),
        String(p.codigo_seguimiento || '—'),
        String(p.estado_parada || 'Pendiente'),
      ];
      fila.forEach((txt, idx) => {
        doc.text(txt.slice(0, 46), cols[idx].x + 2, y, { size: 9.5 });
      });
      y += 5.2;
      doc.line(ctx.m, y, ctx.m + ctx.w, y, { color: ctx.borderCol, lineWidth: 0.3 });
      y += 5;
    }

    y += 6;
    asegurarEspacio(22);
    doc.text('Firma del chofer:', ctx.m, y, { size: 9.5 });
    doc.line(ctx.m + 42, y + 4, ctx.m + 110, y + 4, { lineWidth: 0.5 });
    doc.text('Aclaración:', ctx.m + 118, y, { size: 9.5 });
    doc.line(ctx.m + 140, y + 4, ctx.m + ctx.w, y + 4, { lineWidth: 0.5 });
    y += 14;
    asegurarEspacio(16);
    doc.text('Observaciones de la entrega:', ctx.m, y, { size: 9.5 });
    y += 6;
    doc.line(ctx.m, y + 6, ctx.m + ctx.w, y + 6, { color: ctx.borderCol, lineWidth: 0.4 });
    doc.line(ctx.m, y + 13, ctx.m + ctx.w, y + 13, { color: ctx.borderCol, lineWidth: 0.4 });

    return doc.toBuffer();
  }
}

export const defaultFlotasHojaRutaPdf = new FlotasHojaRutaPdf();
export const renderHojaRutaPdf = (hoja, emp) => defaultFlotasHojaRutaPdf.dibujar(hoja, emp);
