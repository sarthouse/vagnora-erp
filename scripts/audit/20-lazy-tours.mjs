export const id = '20-lazy-tours';
export const titulo = 'Prefijos lazy y tours por módulo';
export const reglas = ['20', '21'];
export const filtrarPorCambio = false;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // Regla 20: Prefijos lazy cubren las rutas de cada módulo (carga fría).
  // Cada addRoute('...') de un módulo frontend tiene que estar cubierto por
  // uno de SUS prefijos declarados en public/modules/index.js: si falta, el
  // deep-link directo a esa ruta nunca carga el módulo y cae en el 404 de la
  // SPA (así pasaba con /pedidos-venta, /tableros, /presupuestos/:id y
  // /contabilidad/nomina, que solo funcionaban navegando desde adentro).
  {
    const idxPath = path.join(ROOT, 'public/modules/index.js');
    const idxContent = fileContents.get(idxPath) || '';
    const entradas = [];
    for (const m of idxContent.matchAll(/\{\s*id:\s*'([^']+)'[\s\S]*?prefixes:\s*\[([^\]]*)\][\s\S]*?import\('\.\/([^']+)\/index\.js'\)/g)) {
      entradas.push({
        id: m[1],
        dir: m[3],
        prefixes: [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]),
      });
    }
    const dirsConIndex = new Set();
    for (const file of publicJsFiles) {
      const r = rel(file);
      const mm = r.match(/^public\/modules\/([^/]+)\/index\.js$/);
      if (mm) dirsConIndex.add(mm[1]);
    }
    for (const entrada of entradas) {
      const indexFile = path.join(ROOT, 'public/modules', entrada.dir, 'index.js');
      const contenido = fileContents.get(indexFile) || '';
      for (const rm of contenido.matchAll(/addRoute\('([^']+)'/g)) {
        const ruta = rm[1];
        const cubierta = entrada.prefixes.some((p) => ruta === p || ruta.startsWith(`${p}/`) || ruta.startsWith(`${p}:`));
        if (!cubierta) {
          errors.push(`[Regla 20 - Prefijos Lazy] Ruta ${ruta} sin prefijo lazy en el módulo ${entrada.id} (public/modules/index.js) — en carga fría cae en 404`);
        }
      }
    }
    const dirsRegistrados = new Set(entradas.map((e) => e.dir));
    for (const dir of dirsConIndex) {
      if (!dirsRegistrados.has(dir)) {
        errors.push(`[Regla 20 - Prefijos Lazy] public/modules/${dir}/index.js registra rutas pero el módulo no está en public/modules/index.js (nunca carga)`);
      }
    }
    infos.push(`[Regla 20 - Prefijos Lazy] Módulos frontend auditados: ${entradas.length}`);
  }

  // Regla 21: Tour in-app por módulo frontend. Todo módulo de la lista lazy
  // tiene su tour.js (comercial no es módulo frontend propio: su UI vive en
  // Ventas y su tour está en el de Ventas).
  {
    const idxContent = fileContents.get(path.join(ROOT, 'public/modules/index.js')) || '';
    for (const m of idxContent.matchAll(/\{\s*id:\s*'([^']+)'[\s\S]*?import\('\.\/([^']+)\/index\.js'\)/g)) {
      const tourPath = path.join(ROOT, 'public/modules', m[2], 'tour.js');
      if (!fileContents.has(tourPath)) {
        // fileContents solo trae .js relevados; confirmar existencia en disco vía el set de archivos públicos
        const existe = publicJsFiles.some((f) => rel(f) === `public/modules/${m[2]}/tour.js`);
        if (!existe) {
          errors.push(`[Regla 21 - Tours] El módulo ${m[1]} no tiene tour.js (public/modules/${m[2]}/tour.js)`);
        }
      }
    }
  }
}
