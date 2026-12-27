import path from 'node:path';
import { generarBloqueCapacidades, bloqueActual } from '../presentacionesSync.mjs';

export const id = '30-presentaciones';
export const titulo = 'Índice de presentaciones sincronizado con MODULOS';
export const reglas = ['30'];
export const filtrarPorCambio = false;

export async function run(ctx) {
  const { ROOT, path: pathCtx, errors, infos, fileContents } = ctx;
  const modulosTxt = fileContents.get(path.join(ROOT, 'docs/MODULOS.md')) || '';
  const presTxt = fileContents.get(path.join(ROOT, 'docs/PRESENTACIONES.md')) || '';
  const actual = bloqueActual(presTxt);
  if (!actual) {
    errors.push('[Regla 30 - Presentaciones] PRESENTACIONES.md sin bloque de capacidades generado (marcadores ausentes): correr node scripts/presentacionesSync.mjs');
    return;
  }
  const generado = generarBloqueCapacidades(modulosTxt);
  if (actual.trim() !== generado.trim()) {
    errors.push('[Regla 30 - Presentaciones] El bloque de capacidades de PRESENTACIONES.md está desactualizado respecto de MODULOS.md: correr node scripts/presentacionesSync.mjs');
  } else {
    infos.push('[Regla 30 - Presentaciones] Bloque de capacidades fresco contra MODULOS.md');
  }
  void pathCtx;
}
