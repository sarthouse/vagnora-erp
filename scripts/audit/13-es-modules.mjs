export const id = '13-es-modules';
export const titulo = 'Integridad de módulos ES en frontend';
export const reglas = ['11'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // Regla 11: Integridad de Módulos ES en Frontend (public/ & server.js)
  const publicRoot = path.resolve(ROOT, 'public');
  const esmSpecRe = /(?:from\s+|^\s*import\s+|import\s*\(\s*)['"]([^'"]+)['"]/gm;
  for (const file of publicJsFiles) {
    const r = rel(file);
    const raw = fileContents.get(file) || '';
    for (const match of raw.matchAll(esmSpecRe)) {
      const spec = match[1];
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const cleanSpec = spec.split('?')[0].split('#')[0];
        const resolved = path.resolve(path.dirname(file), cleanSpec);
        if (!resolved.startsWith(publicRoot + path.sep)) {
          errors.push(`[Regla 11 - ES Modules Frontend] ${r} importa '${spec}' fuera de public/`);
        } else {
          const exists = await fs.access(resolved).then(() => true, () => false);
          if (!exists) {
            errors.push(`[Regla 11 - ES Modules Frontend] ${r} importa '${spec}' pero no existe ${rel(resolved)}`);
          }
        }
      } else if (/^\/?(src|public)\//.test(spec)) {
        errors.push(`[Regla 11 - ES Modules Frontend] ${r} importa ruta no servible '${spec}'`);
      }
    }
  }
  const serverRaw = await fs.readFile(path.join(ROOT, 'server.js'), 'utf8').catch(() => '');
  if (/(['"`])\/(lib|views)\/[^'"`]*\1[\s\S]{0,250}path\.join\([^)]*['"`]src['"`]/.test(serverRaw)) {
    errors.push(`[Regla 11 - ES Modules Frontend] server.js intercepta /lib/ o /views/ para servir archivos de src/`);
  }
}
