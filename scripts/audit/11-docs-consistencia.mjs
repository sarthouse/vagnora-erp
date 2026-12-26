export const id = '11-docs-consistencia';
export const titulo = 'Links, versión, entorno y roadmap consistentes';
export const reglas = ['13'];
export const filtrarPorCambio = false;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // 13. Documentación consistente con la implementación: links que existen,
  // versión declarada en CAMBIOS.md y variables de entorno documentadas.
  {
    const vistosLinks = new Set();
    for (const file of docFiles) {
      const r = rel(file);
      const raw = fileContents.get(file) || '';
      for (const m of raw.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
        const link = String(m[1] || '').split('#')[0].trim();
        if (!link || /^(https?:|mailto:|\/)/.test(link)) continue;
        const clave = `${r}->${link}`;
        if (vistosLinks.has(clave)) continue;
        vistosLinks.add(clave);
        const existe = await fs.stat(path.join(path.dirname(file), link)).then(() => true).catch(() => false);
        if (!existe) {
          errors.push(`[Regla 13 - Documentación] Link roto en ${r}: ${link}`);
        }
      }
    }
    try {
      const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
      const cambios = fileContents.get(docFiles.find((f) => rel(f) === 'docs/CAMBIOS.md')) || '';
      if (pkg.version && !cambios.includes(`## v${pkg.version} `) && !cambios.includes(`## v${pkg.version}—`)) {
        errors.push(`[Regla 13 - Documentación] CAMBIOS.md no tiene sección para la versión v${pkg.version} de package.json`);
      }
    } catch { /* sin package.json legible: nada que auditar */ }
    try {
      const envSrc = fileContents.get(srcAllFiles.find((f) => rel(f) === 'src/config/env.js')) || '';
      const bloqueTemplate = envSrc.match(/ENV_TEMPLATE_FIELDS\s*=\s*\[([\s\S]*?)\];/)?.[1] || '';
      const clavesTemplate = [...bloqueTemplate.matchAll(/\['([A-Z_]+)'/g)].map((m) => m[1]);
      const envExample = await fs.readFile(path.join(ROOT, '.env.example'), 'utf8');
      const faltantesEnv = clavesTemplate.filter((c) => !new RegExp(`^#?${c}=`, 'm').test(envExample));
      if (faltantesEnv.length) {
        errors.push(`[Regla 13 - Documentación] .env.example sin las claves del template: ${faltantesEnv.join(', ')}`);
      }
    } catch { /* sin .env.example: nada que auditar */ }
    try {
      const roadmap = fileContents.get(docFiles.find((f) => rel(f) === 'docs/ROADMAP_Y_SPECS_PENDIENTES.md')) || '';
      const numeros = [...roadmap.matchAll(/^## (\d+)\./gm)].map((m) => m[1]);
      const duplicados = numeros.filter((n, i) => numeros.indexOf(n) !== i);
      if (duplicados.length) {
        errors.push(`[Regla 13 - Documentación] Secciones duplicadas en el roadmap: §${[...new Set(duplicados)].join(', §')}`);
      }
    } catch { /* sin roadmap legible: nada que auditar */ }
    infos.push(`[Regla 13 - Documentación] Links, versión, entorno y roadmap consistentes`);
  }
}
