export const id = '04-poo';
export const titulo = 'Servicios POO+DI stateless';
export const reglas = ['5'];
export const filtrarPorCambio = true;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // 5. POO & Stateless en *Service.js (excluyendo print/)
  let oopCount = 0;
  let proceduralCount = 0;
  for (const file of srcServiceFiles) {
    const r = rel(file);
    if (!r.endsWith('Service.js')) continue;
    const content = fileContents.get(file) || '';
    if (/export\s+class\s+\w+/.test(content)) {
      oopCount++;
      if (!/constructor\s*\(/.test(content)) {
        warnings.push(`[Regla 5 - DI] Clase sin constructor explícito en ${r}`);
      }
    } else {
      proceduralCount++;
      errors.push(`[Regla 5 - POO] Servicio procedural sin clase POO+DI en ${r}`);
    }
    content.split('\n').forEach((line, i) => {
      const code = stripComments(line);
      if (/\bthis\.(currentUser|tx|user)\s*=/.test(code)) {
        errors.push(`[Regla 5 - Stateless] Posible estado mutable por request en singleton (${r}:${i + 1})`);
      }
    });
  }
  infos.push(`[Regla 5 - POO] Servicios con clase POO+DI: ${oopCount} | Pendientes procedurales: ${proceduralCount}`);
}
