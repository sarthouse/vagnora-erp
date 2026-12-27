export const id = '18-handlers-grilla';
export const titulo = 'Handlers de grilla con objeto completo';
export const reglas = ['18'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // Regla 18: los handlers de grilla reciben un objeto ({ row, key, value });
  // declarar un parámetro simple ((row) / (ctx)) lee campos del objeto
  // equivocado y las altas salen con datos vacíos o duplicados.
  const rxHandlerSimple = /\b(onCreateRow|onCellChange)\s*:\s*(?:async\s*)?\(\s*([A-Za-z_$][\w$]*)\s*\)/;
  for (const file of publicJsFiles) {
    const r = rel(file);
    if (!r.startsWith('public/modules/')) continue;
    (fileContents.get(file) || '').split('\n').forEach((line, i) => {
      const code = stripComments(line);
      const m = code.match(rxHandlerSimple);
      if (m) {
        errors.push(`[Regla 18 - Handlers de Grilla] ${m[1]} recibe ({ row, key, value }) y debe desestructurarlo en ${r}:${i + 1}`);
      }
    });
  }
}
