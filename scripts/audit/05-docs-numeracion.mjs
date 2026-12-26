export const id = '05-docs-numeracion';
export const titulo = 'Numeración de reglas y checkJs';
export const reglas = ['6'];
export const filtrarPorCambio = false;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // 6. Documentación (numeración en DEVELOPMENT_RULES.md) y tsconfig.json (checkJs)
  const rulesPath = path.join(ROOT, 'docs', 'DEVELOPMENT_RULES.md');
  const rulesRaw = fileContents.get(rulesPath);
  if (rulesRaw) {
    const headings = rulesRaw.split('\n').map(l => l.match(/^##\s+(\d+)\./)?.[1]).filter(Boolean);
    const seen = new Set();
    for (const num of headings) {
      if (seen.has(num)) errors.push(`[Regla 6 - Docs] Numeración duplicada "## ${num}." en DEVELOPMENT_RULES.md`);
      seen.add(num);
    }
  } else {
    errors.push('[Regla 6 - Docs] No se encontró DEVELOPMENT_RULES.md');
  }

  const tsconfigRaw = fileContents.get(path.join(ROOT, 'tsconfig.json'));
  if (!tsconfigRaw) {
    errors.push('[Regla 6 - checkJs] Falta tsconfig.json en la raíz');
  } else {
    try {
      const ts = JSON.parse(tsconfigRaw);
      if (!ts.compilerOptions?.checkJs || !ts.compilerOptions?.noEmit) {
        errors.push('[Regla 6 - checkJs] tsconfig.json debe tener compilerOptions.checkJs=true y noEmit=true');
      }
    } catch (err) {
      errors.push(`[Regla 6 - checkJs] tsconfig.json inválido: ${err.message}`);
    }
  }
}
