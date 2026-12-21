import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Auditoría genérica (reemplaza al test puntual de exports de producción):
// toda ruta que importa un servicio como namespace (`import * as svc`)
// solo puede llamar métodos que el servicio exporta de verdad. Atrapa la
// clase de bug «prodSvc.listTarifasTaller is not a function» venga de donde venga.

function walk(dir) {
  let entradas = [];
  try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entradas.flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full) : [full];
  });
}

function exportsDe(ruta, vistos = new Set()) {
  if (vistos.has(ruta)) return new Set();
  vistos.add(ruta);
  const src = fs.readFileSync(ruta, 'utf8');
  const nombres = new Set([...src.matchAll(/export\s+(?:async\s+)?(?:const|function|class)\s+(\w+)/g)].map((m) => m[1]));
  for (const m of src.matchAll(/export\s*\{([^}]+)\}/gs)) {
    for (const parte of m[1].split(',')) {
      const nombre = parte.trim().split(/\s+as\s+/).pop()?.trim();
      if (nombre) nombres.add(nombre);
    }
  }
  for (const m of src.matchAll(/export\s*\*\s+from\s+'([^']+)'/g)) {
    const destino = path.resolve(path.dirname(ruta), m[1]);
    if (fs.existsSync(destino)) for (const n of exportsDe(destino, vistos)) nombres.add(n);
  }
  nombres.add('default');
  return nombres;
}

test('Rutas por namespace: todo método llamado existe como export del servicio', () => {
  const raizSrc = path.join(process.cwd(), 'src', 'modules');
  const archivosRuta = walk(raizSrc).filter((f) => f.endsWith('.js') && f.split(path.sep).includes('routes'));
  const faltantes = [];
  for (const archivo of archivosRuta) {
    const src = fs.readFileSync(archivo, 'utf8');
    for (const [, ns, rel] of src.matchAll(/import \* as (\w+) from '([^']+)'/g)) {
      const destino = path.resolve(path.dirname(archivo), rel);
      if (!fs.existsSync(destino)) continue;
      const exportados = exportsDe(destino);
      const usados = new Set([...src.matchAll(new RegExp(`${ns}\\.([A-Za-z0-9_]+)`, 'g'))].map((m) => m[1]));
      for (const uso of usados) {
        if (!exportados.has(uso)) faltantes.push(`${path.relative(raizSrc, archivo)} -> ${ns}.${uso}`);
      }
    }
  }
  assert.deepEqual(faltantes, []);
});
