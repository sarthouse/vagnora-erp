export const id = '14-dag';
export const titulo = 'Grafo acíclico de módulos';
export const reglas = ['13'];
export const filtrarPorCambio = false;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // Regla 13: Grafo Acíclico de Módulos (ModuleRegistry)
  try {
    const { ModuleRegistry } = await import('../../src/core/moduleRegistry.js');
    const { registerCoreManifests } = await import('../../src/modules/manifests.js');
    const reg = registerCoreManifests(new ModuleRegistry());
    reg.validateGraph();
    infos.push(`[Regla 13 - Módulos DAG] Módulos registrados en ModuleRegistry: ${reg.manifests.size} (0 ciclos)`);
  } catch (e) {
    errors.push(`[Regla 13 - Módulos DAG] ${e.message}`);
  }
}
