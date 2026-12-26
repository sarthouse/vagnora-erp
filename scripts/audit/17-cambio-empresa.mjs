export const id = '17-cambio-empresa';
export const titulo = 'Cambio de empresa sin datos residuales';
export const reglas = ['17'];
export const filtrarPorCambio = false;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // Regla 17: el cambio de empresa no debe dejar datos de la empresa anterior.
  // El callback de switch en public/app.js tiene que limpiar el caché de GETs
  // (claveado por URL) y recargar los formatos de la empresa activa antes de
  // remontar la vista; el selector debe seguir pasando por switch-empresa.
  const erroresAntes17 = errors.length;
  const appRaw = fileContents.get(path.join(ROOT, 'public/app.js')) || '';
  const switchBlock = (appRaw.match(/renderTopbarEmpresaSelector\(user,[\s\S]*?\n    \}\);/)?.[0] || '')
    .split('\n').map((l) => stripComments(l)).join('\n');
  if (!/clearApiCache\(\)/.test(switchBlock)) {
    errors.push('[Regla 17 - Cambio de Empresa] El callback de cambio de empresa en public/app.js debe llamar a clearApiCache() antes de remontar (los GET cacheados son de la empresa anterior)');
  }
  if (!/setDecimalesConfig/.test(switchBlock) || !/\/api\/auth\/me/.test(switchBlock)) {
    errors.push('[Regla 17 - Cambio de Empresa] El callback de cambio de empresa en public/app.js debe recargar los formatos (/api/auth/me + setDecimalesConfig) de la empresa activa antes de remontar');
  }
  const appShellRaw = fileContents.get(path.join(ROOT, 'public/lib/appShell.js')) || '';
  if (!/\/api\/auth\/switch-empresa/.test(appShellRaw)) {
    errors.push('[Regla 17 - Cambio de Empresa] public/lib/appShell.js debe cambiar de empresa vía /api/auth/switch-empresa');
  }
  if (switchBlock && errors.length === erroresAntes17) {
    infos.push('[Regla 17 - Cambio de Empresa] Switch limpia caché y recarga formatos de la empresa activa');
  }
}
