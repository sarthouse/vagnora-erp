export const id = '22-specs-tablas';
export const titulo = 'Tablas de modelos reflejadas en SPECS';
export const reglas = ['23'];
export const filtrarPorCambio = false;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // Regla 23: Tablas de modelos reflejadas en SPECS_TECNICAS (mapa de tablas).
  // Toda tabla declarada en un models.js tiene que aparecer nombrada en el
  // mapa de SPECS; si falta, es deuda documental bloqueante.
  {
    const specs = fileContents.get(path.join(ROOT, 'docs/SPECS_TECNICAS.md')) || '';
    const tablas = new Set();
    for (const file of srcAllFiles) {
      const r = rel(file);
      if (!/(^|\/)models\.js$/.test(r)) continue;
      if (!r.startsWith('src/modules/') && r !== 'src/db/models.js') continue;
      for (const m of (fileContents.get(file) || '').matchAll(/\btable:\s*'([^']+)'/g)) tablas.add(m[1]);
    }
    const faltantes = [...tablas].filter((t) => !specs.includes(`\`${t}\``)).sort();
    if (faltantes.length) {
      errors.push(`[Regla 23 - SPECS] ${faltantes.length} tabla(s) de modelos sin reflejar en SPECS_TECNICAS.md: ${faltantes.join(', ')}`);
    }
    infos.push(`[Regla 23 - SPECS] Tablas de modelos auditadas contra el mapa: ${tablas.size}`);
  }
}
