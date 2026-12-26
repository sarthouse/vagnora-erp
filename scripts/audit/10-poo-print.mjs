export const id = '10-poo-print';
export const titulo = 'Generadores PDF POO';
export const reglas = ['12'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // 12. POO & SSOT en generadores PDF (src/services/print/*PdfService.js)
  let pdfOopCount = 0;
  for (const file of srcPrintFiles) {
    const r = rel(file);
    const raw = fileContents.get(file) || '';
    if (r.endsWith('PdfService.js')) {
      const extendsBase = /export\s+class\s+\w+\s+extends\s+(BasePrintDocument|ComprobanteFiscalPdf|DocumentoLogisticoPdf|ReciboTesoreriaPdf|ReciboNominaPdf)\b/.test(raw);
      if (!extendsBase) {
        errors.push(`[Regla 3 - POO Print] El generador ${r} debe extender de BasePrintDocument o una de sus familias documentales`);
      } else {
        pdfOopCount++;
      }
      if (!/constructor\s*\(/.test(raw)) {
        warnings.push(`[Regla 3 - DI Print] Clase sin constructor(deps) explícito en ${r}`);
      }
      if (/function\s+fmtMoney/.test(raw)) {
        warnings.push(`[Regla 1 - SSOT Print] Helper local fmtMoney() en ${r} (usar this.fmtMoney / PdfTheme)`);
      }
    }
    if (!r.endsWith('pdfTheme.js') && /<style[\s\S]{80,}<\/style>/i.test(raw)) {
      warnings.push(`[Regla 1 - SSOT Print] Bloque <style> largo hardcodeado fuera de pdfTheme.js en ${r}`);
    }
  }
  infos.push(`[Regla 3 - POO Print] Generadores PDF sobre BasePrintDocument: ${pdfOopCount}`);
}
