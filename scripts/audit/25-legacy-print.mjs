export const id = '25-legacy-print';
export const titulo = 'Inventario de endpoints legacy de impresión (extinción)';
export const reglas = ['25'];
export const filtrarPorCambio = false;

// Baseline medido al crear la regla: los POST /api/print/*-pdf ya no están
// registrados (0) y los handlers 410 Gone llegaron a 0 al retirar el stub de
// entregas legacy de MRP. Si el total crece, hay un endpoint deprecado nuevo
// sin pasar por la lista; mantener el inventario visible hasta vaciarlo.
const BASELINE_POST_PRINT = 0;
const BASELINE_GONE_410 = 0;

export async function run(ctx) {
  const { rel, errors, infos, fileContents, srcAllFiles } = ctx;

  let postPrint = 0;
  let gone410 = 0;
  const detalle = [];
  for (const file of srcAllFiles) {
    const r = rel(file);
    const raw = fileContents.get(file) || '';
    for (const m of raw.matchAll(/\.post\(\s*['"]\/api\/print\/[^'"]+['"]/g)) {
      postPrint++;
      detalle.push(`${r}: ${m[0]}`);
    }
    if (/\/routes\//.test(r)) {
      gone410 += (raw.match(/\b410\b/g) || []).length;
    }
  }

  infos.push(`[Regla 25 - Legacy Print] POST /api/print legacy: ${postPrint} (baseline ${BASELINE_POST_PRINT}) | handlers 410 Gone: ${gone410} (baseline ${BASELINE_GONE_410})`);
  if (postPrint > BASELINE_POST_PRINT) {
    errors.push(`[Regla 25 - Legacy Print] Aparecieron ${postPrint - BASELINE_POST_PRINT} POST /api/print legacy sobre el baseline: ${detalle.join('; ')} (usar GET /api/print/{recurso}/:id/pdf)`);
  }
  if (gone410 > BASELINE_GONE_410) {
    errors.push(`[Regla 25 - Legacy Print] Handlers 410 Gone por encima del baseline (${gone410} > ${BASELINE_GONE_410}): los deprecados nuevos se registran acá antes de crearlos`);
  }
}
