export const id = '03-ui';
export const titulo = 'UI sin diálogos nativos ni about:blank';
export const reglas = ['3', '4'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // 3 & 4. Frontend UI: Prohibido alert/confirm/prompt y about:blank en public/
  for (const file of publicJsFiles) {
    const r = rel(file);
    const lines = (fileContents.get(file) || '').split('\n');
    lines.forEach((line, i) => {
      const code = stripComments(line);
      if (!r.endsWith('modalEngine.js') && /(?<![.\w$])(alert|confirm|prompt)\s*\(/.test(code)) {
        errors.push(`[Regla 3 - UI Modales] Llamada nativa a alert/confirm/prompt en ${r}:${i + 1}`);
      }
      if (/about:blank/.test(code)) {
        errors.push(`[Regla 4 - Impresión] Uso prohibido de about:blank en ${r}:${i + 1}`);
      }
    });
  }
}
