export const id = '02-srp-print';
export const titulo = 'SRP en generadores de impresión';
export const reglas = ['2'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // 2. SRP en src/services/print/: Prohibido BaseRepository o MODELS
  for (const file of srcPrintFiles) {
    const content = fileContents.get(file) || '';
    if (/\b(BaseRepository|MODELS)\b/.test(content)) {
      errors.push(`[Regla 2 - SRP Print] Referencia a BaseRepository/MODELS en ${rel(file)}`);
    }
  }
}
