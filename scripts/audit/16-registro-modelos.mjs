export const id = '16-registro-modelos';
export const titulo = 'Registro único de rutas y propiedad de modelos';
export const reglas = ['16', '15'];
export const filtrarPorCambio = false;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // Regla 16: Cero wiring manual de rutas/PDFs de dominio en src/routes/api.js y vistas en public/app.js
  const apiRaw = fileContents.get(path.join(ROOT, 'src/routes/api.js')) || '';
  if (/Routes\.js['"]|PdfService\.js['"]/.test(apiRaw)) {
    errors.push('[Regla 16 - Registro Único] src/routes/api.js no debe importar *Routes.js ni *PdfService.js manualmente');
  }
  const appRaw = fileContents.get(path.join(ROOT, 'public/app.js')) || '';
  if (/View\.js['"]/.test(appRaw)) {
    errors.push('[Regla 16 - Registro Único] public/app.js no debe importar *View.js manualmente (usar public/modules/index.js)');
  }

  // Regla 15: src/db/models.js debe mantenerse como agregador de src/modules/*/models.js
  const modelsAggRaw = await fs.readFile(path.join(ROOT, 'src/db/models.js'), 'utf8').catch(() => '');
  const modelsAggLines = modelsAggRaw.split(/\r?\n/).length;
  if (modelsAggLines > 120) {
    errors.push(`[Regla 15 - Propiedad de Modelos] src/db/models.js tiene ${modelsAggLines} líneas (máx 120); definir tablas en src/modules/<dominio>/models.js`);
  }
}
