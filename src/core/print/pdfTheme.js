import { PAGE_SIZES_MM, fmtDateAr, fmtNumAr } from './pdfBuilder.js';
import {
  COPY_LABELS,
  resolveCopyLabels,
  resolvePrintFormat,
  fmtMoneyAr,
  getPrintTheme,
} from './printLayout.js';

export {
  PAGE_SIZES_MM,
  COPY_LABELS,
  resolveCopyLabels,
  resolvePrintFormat,
  fmtMoneyAr,
  fmtDateAr,
  fmtNumAr,
};

/**
 * SSOT visual para todos los generadores PDF nativos de Vagnora ERP.
 * Centraliza tokens de color, tipografía, espaciado y resolución de tema por empresa.
 */
export class PdfTheme {
  static COLORS = Object.freeze({
    primary: '#0F1F2A',
    muted: '#475569',
    subtle: '#64748B',
    headerFill: '#F1F5F9',
    rowDivider: '#CBD5E1',
    white: '#FFFFFF',
  });

  static SIZES = Object.freeze({
    A4: Object.freeze({ base: 8.2, title: 10.5, brand: 12.5, topBar: 8.5, topBarH: 6.5, headerH: 41 }),
    A5: Object.freeze({ base: 7.2, title: 9.0, brand: 10.5, topBar: 7.5, topBarH: 5.5, headerH: 36 }),
  });

  static resolve(emp = {}) {
    const base = getPrintTheme(emp);
    return {
      ...base,
      rowDividerCol: PdfTheme.COLORS.rowDivider,
      subtleCol: PdfTheme.COLORS.subtle,
    };
  }

  static getPageSpec(fmt = 'A4') {
    return PAGE_SIZES_MM[fmt] || PAGE_SIZES_MM.A4;
  }

  static getTypography(fmt = 'A4') {
    return fmt === 'A5' ? PdfTheme.SIZES.A5 : PdfTheme.SIZES.A4;
  }
}
