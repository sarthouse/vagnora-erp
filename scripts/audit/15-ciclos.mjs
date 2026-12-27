export const id = '15-ciclos';
export const titulo = 'Cero ciclos bidireccionales entre servicios';
export const reglas = ['14'];
export const filtrarPorCambio = false;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // Regla 14: Cero ciclos bidireccionales entre servicios de módulos en src/modules/
  const serviceEdges = new Set();
  for (const file of srcServiceFiles) {
    const r = rel(file);
    const parts = r.split('/');
    if (parts.length < 4) continue;
    const m1 = parts[2];
    const raw = fileContents.get(file) || '';
    for (const m of raw.matchAll(/import\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/g)) {
      if (!m[1].startsWith('.')) continue;
      const targetRel = rel(path.resolve(path.dirname(file), m[1]));
      const tParts = targetRel.split('/');
      if (tParts[0] === 'src' && tParts[1] === 'modules' && tParts[3] === 'services' && tParts[2] !== m1) {
        serviceEdges.add(`${m1}->${tParts[2]}`);
      }
    }
  }
  for (const edge of serviceEdges) {
    const [a, b] = edge.split('->');
    if (a < b && serviceEdges.has(`${b}->${a}`)) {
      errors.push(`[Regla 14 - Cero Ciclos] Dependencia circular entre módulos: ${a} <-> ${b}`);
    }
  }
}
