export const id = '28-paridad';
export const titulo = 'Paridad de registro: backend con rutas ↔ módulo frontend';
export const reglas = ['28'];
export const filtrarPorCambio = false;

// Backend-only a propósito (sin pantalla propia): comercial vive en las
// vistas de Ventas; etiquetas (spool) y exchange (cotizaciones) son servicios.
const EXENTOS_BACKEND = new Set(['comercial', 'etiquetas', 'exchange']);

export async function run(ctx) {
  const { ROOT, path, fs, rel, errors, infos, fileContents } = ctx;

  const idxContent = fileContents.get(path.join(ROOT, 'public/modules/index.js')) || '';
  const dirsFrontend = new Set(
    [...idxContent.matchAll(/import\('\.\/([^']+)\/index\.js'\)/g)].map((m) => m[1]),
  );

  const dirModulos = path.join(ROOT, 'src/modules');
  let entradas = [];
  try { entradas = await fs.readdir(dirModulos, { withFileTypes: true }); } catch { entradas = []; }

  const backendConRutas = [];
  for (const entrada of entradas) {
    if (!entrada.isDirectory()) continue;
    const dirRutas = path.join(dirModulos, entrada.name, 'routes');
    let tieneRutas = false;
    try {
      tieneRutas = (await fs.readdir(dirRutas)).some((n) => n.endsWith('.js'));
    } catch { tieneRutas = false; }
    if (tieneRutas) backendConRutas.push(entrada.name);
  }

  for (const mod of backendConRutas) {
    if (EXENTOS_BACKEND.has(mod)) continue;
    if (!dirsFrontend.has(mod)) {
      errors.push(`[Regla 28 - Paridad] src/modules/${mod} tiene rutas pero no está en public/modules/index.js (sin pantalla ni lazy load)`);
    }
  }
  const sinBackend = [...dirsFrontend].filter((d) => !backendConRutas.includes(d));
  if (sinBackend.length) {
    infos.push(`[Regla 28 - Paridad] Módulos frontend sin rutas backend propias: ${sinBackend.join(', ')}`);
  }
  infos.push(`[Regla 28 - Paridad] Módulos backend con rutas auditados: ${backendConRutas.length}`);
}
