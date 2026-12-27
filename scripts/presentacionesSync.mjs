/**
 * Capacidades por módulo en el índice de presentaciones, generadas desde
 * MODULOS.md (fuente única): extrae el lead-in en negrita de cada bullet
 * por sección y lo vuelca entre los marcadores de PRESENTACIONES.md.
 * Uso: node scripts/presentacionesSync.mjs [--check]
 * Sin --check reescribe el bloque; con --check solo verifica que esté fresco.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MARCA_INICIO = '<!-- capacidades:inicio (generado por scripts/presentacionesSync.mjs desde MODULOS.md; no editar a mano) -->';
export const MARCA_FIN = '<!-- capacidades:fin -->';

export function generarBloqueCapacidades(textoModulos) {
  const secciones = [];
  let actual = null;
  for (const linea of String(textoModulos || '').split('\n')) {
    const h = linea.match(/^##\s+(.+)$/);
    if (h) {
      actual = { titulo: h[1].trim(), items: [] };
      secciones.push(actual);
      continue;
    }
    if (actual && linea.startsWith('- ')) {
      const negrita = linea.match(/\*\*([^*]+)\*\*/);
      let limpio;
      if (negrita) {
        limpio = negrita[1].replace(/:$/, '').trim();
      } else {
        const texto = linea.slice(2).trim();
        const corte = texto.search(/[:.]/);
        if (corte > 12 && corte < 80) limpio = texto.slice(0, corte).trim();
        else {
          const recortado = texto.slice(0, 70);
          limpio = recortado.slice(0, recortado.lastIndexOf(' ')).trim();
        }
      }
      if (limpio) actual.items.push(limpio);
    }
  }
  const lineas = ['', MARCA_INICIO, '', '## Capacidades por módulo', ''];
  for (const sec of secciones) {
    if (!sec.items.length) continue;
    lineas.push(`- **${sec.titulo}:** ${sec.items.join(' · ')}`);
  }
  lineas.push('', MARCA_FIN, '');
  return lineas.join('\n');
}

export function bloqueActual(textoPresentaciones) {
  const i = textoPresentaciones.indexOf(MARCA_INICIO);
  const j = textoPresentaciones.indexOf(MARCA_FIN);
  if (i < 0 || j < 0 || j <= i) return null;
  return textoPresentaciones.slice(i, j + MARCA_FIN.length);
}

export function aplicarBloque(textoPresentaciones, bloqueGenerado) {
  const i = textoPresentaciones.indexOf(MARCA_INICIO);
  const j = textoPresentaciones.indexOf(MARCA_FIN);
  if (i >= 0 && j > i) {
    return textoPresentaciones.slice(0, i) + bloqueGenerado.trimEnd() + textoPresentaciones.slice(j + MARCA_FIN.length);
  }
  const demoIdx = textoPresentaciones.indexOf('- Demo pública:');
  if (demoIdx >= 0) {
    return textoPresentaciones.slice(0, demoIdx) + bloqueGenerado.trimEnd() + '\n\n' + textoPresentaciones.slice(demoIdx);
  }
  return textoPresentaciones.trimEnd() + '\n' + bloqueGenerado;
}

// Ojo: comparar import.meta.url contra sí misma daría siempre true y el
// módulo se ejecutaría en modo escritura cada vez que una regla lo importa.
const esMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (esMain) {
  const modoCheck = process.argv.includes('--check');
  const modulosTxt = fs.readFileSync(path.join(RAIZ, 'docs/MODULOS.md'), 'utf8');
  const presPath = path.join(RAIZ, 'docs/PRESENTACIONES.md');
  const presTxt = fs.readFileSync(presPath, 'utf8');
  const generado = generarBloqueCapacidades(modulosTxt);
  const actual = bloqueActual(presTxt);
  if (modoCheck) {
    if (!actual) {
      console.error('[presentaciones:sync] PRESENTACIONES.md no tiene el bloque de capacidades (marcadores ausentes).');
      process.exit(1);
    }
    if (actual.trim() !== generado.trim()) {
      console.error('[presentaciones:sync] El bloque de capacidades está desactualizado respecto de MODULOS.md. Corré: node scripts/presentacionesSync.mjs');
      process.exit(1);
    }
    console.log('[presentaciones:sync] Bloque de capacidades fresco.');
  } else {
    fs.writeFileSync(presPath, aplicarBloque(presTxt, generado), 'utf8');
    console.log('[presentaciones:sync] Bloque de capacidades actualizado en docs/PRESENTACIONES.md.');
  }
}
