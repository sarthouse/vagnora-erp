export const id = '29-tamanos';
export const titulo = 'Tamaño de archivos (recomendación de buenas prácticas)';
export const reglas = ['29'];
export const filtrarPorCambio = false;

const MAX_LINEAS_SERVICIO = 2500;
const MAX_LINEAS_VISTA = 2500;

export async function run(ctx) {
  const { rel, infos, fileContents, srcServiceFiles, publicViewFiles } = ctx;

  const gigantes = [];
  for (const file of [...srcServiceFiles, ...publicViewFiles]) {
    const r = rel(file);
    const max = r.includes('/views/') ? MAX_LINEAS_VISTA : MAX_LINEAS_SERVICIO;
    const lineas = (fileContents.get(file) || '').split('\n').length;
    if (lineas > max) gigantes.push({ r, lineas });
  }
  gigantes.sort((a, b) => b.lineas - a.lineas);
  // Recomendación de buenas prácticas, no obligación: partir un archivo solo
  // cuando el cluster se toca por otra causa y el beneficio supera el riesgo.
  // El tamaño por sí solo nunca bloquea merges (sin warning ni baseline).
  for (const g of gigantes) {
    infos.push(`[Regla 29 - Tamaños] Recomendación (no bloqueante): ${g.r} tiene ${g.lineas} líneas`);
  }
  infos.push(`[Regla 29 - Tamaños] Archivos sobre ${MAX_LINEAS_SERVICIO} líneas: ${gigantes.length}`);
}
