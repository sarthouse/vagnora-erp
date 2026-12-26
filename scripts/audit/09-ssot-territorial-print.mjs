export const id = '09-ssot-territorial-print';
export const titulo = 'SSOT territorial y prohibición de window.print';
export const reglas = ['10', '15'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // 10. SSOT Territorial: prohibido arrays literales de provincias fuera de jurisdicciones.js y seed.js
  for (const file of [...srcAllFiles, ...publicJsFiles]) {
    const r = rel(file);
    if (r === 'public/lib/jurisdicciones.js' || r === 'src/db/seed.js' || r === 'src/core/jurisdicciones.js') continue;
    const raw = fileContents.get(file) || '';
    const arrayMatches = raw.match(/\[[^\[\]]{10,800}\]/g) || [];
    for (const arr of arrayMatches) {
      const hits = ['Buenos Aires', 'Córdoba', 'Santa Fe', 'CABA', 'Mendoza', 'Tucumán'].filter(p => new RegExp(`['"]${p}['"]`).test(arr));
      if (hits.length >= 3) {
        errors.push(`[Regla 1 - SSOT Provincias] Array literal de provincias (${hits.join(', ')}) fuera de jurisdicciones.js/seed.js en ${r}`);
        break;
      }
    }
  }

  // 15. Impresión: prohibido window.print() en public/ (todo PDF va por el motor declarativo).
  for (const file of publicJsFiles) {
    const r = rel(file);
    const raw = fileContents.get(file) || '';
    raw.split('\n').forEach((linea, i) => {
      if (/window\.print\s*\(/.test(linea) && !linea.includes('audit-allow-print')) {
        errors.push(`[Regla 15 - Print] window.print() prohibido en ${r}:${i + 1} (usar openPdfFromGetEndpoint; opt-out explícito: comentario audit-allow-print)`);
      }
    });
  }
}
