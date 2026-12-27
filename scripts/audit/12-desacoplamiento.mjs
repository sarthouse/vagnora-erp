export const id = '12-desacoplamiento';
export const titulo = 'Desacoplamiento de integraciones externas';
export const reglas = ['10'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // ── Regla 10: Desacoplamiento de Integraciones Externas ─────────────────────
  for (const file of fileContents.keys()) {
    const r = rel(file);
    const raw = fileContents.get(file) || '';
    if (
      r.startsWith('src/modules/inventario/services/')
      || r === 'src/modules/contactos/services/contactoService.js'
      || r === 'src/modules/ventas/services/ventaService.js'
      || r === 'src/modules/compras/services/compraService.js'
    ) {
      if (/from\s+['"][^'"]*(wooService|meliService)\.js['"]/.test(raw)) {
        errors.push(`[Regla 10 - Desacoplamiento] Servicio core ${r} no debe importar integraciones externas (wooService/meliService)`);
      }
    }
    if (r === 'src/modules/woocommerce/services/wooService.js' || r === 'src/modules/mercadolibre/services/meliService.js') {
      // Excepción cerrada: el helper resiliente de wooService (servicio core
      // primero, repo solo con el patch si la validación rechaza el legado).
      const sinExcepcion = raw.replace(/function actualizarContactoResiliente[\s\S]*?\n\}\n/, '');
      if (/\b(contactoRepo|ventaRepo|compraRepo|plantillaRepo)\.(create|update)\s*\(/.test(sinExcepcion)) {
        warnings.push(`[Regla 10 - Cero Bypass] ${r} escribe directo en repo core (usar createContacto/createVenta/createPlantilla)`);
      }
    }
  }
}
