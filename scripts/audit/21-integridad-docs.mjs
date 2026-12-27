export const id = '21-integridad-docs';
export const titulo = 'Integridad documental y cero referencias al roadmap';
export const reglas = ['22'];
export const filtrarPorCambio = false;

export async function run(ctx) {
  const { ROOT, path, fs, existsSync, rel, stripComments, errors, warnings, infos, fileContents, srcAllFiles, publicJsFiles, publicViewFiles, publicEngineFiles, srcServiceFiles, srcRouteFiles, srcPrintFiles, cssFiles, docFiles, testFiles } = ctx;
  // Regla 22: Integridad documental (docs/*.md y README).
  // a) fences de código balanceados; b) imágenes del MANUAL existentes;
  // c) links del sidebar resuelven; d) bloques mermaid con tipo válido;
  // e) cero referencias § en la documentación (la numeración del roadmap es
  // interna: en la prosa va el nombre de la funcionalidad, no el puntero).
  {
    const docsRel = docFiles.map((f) => rel(f));
    const manualPath = path.join(ROOT, 'docs/MANUAL.md');
    const manual = fileContents.get(manualPath) || '';
    for (const m of manual.matchAll(/assets\/manual\/([A-Za-z0-9_.-]+\.png)/g)) {
      const destino = path.join(ROOT, 'docs/assets/manual', m[1]);
      if (!existsSync(destino)) {
        errors.push(`[Regla 22 - Docs] Imagen del MANUAL inexistente: docs/assets/manual/${m[1]}`);
      }
    }
    const sidebarPath = path.join(ROOT, 'docs/_sidebar.md');
    const sidebar = fileContents.get(sidebarPath) || '';
    for (const m of sidebar.matchAll(/\]\(([A-Za-z0-9_.-]+\.md)\)/g)) {
      const destino = path.join(ROOT, 'docs', m[1]);
      if (!docFiles.some((f) => path.resolve(f) === path.resolve(destino))) {
        errors.push(`[Regla 22 - Docs] El sidebar enlaza una página inexistente: docs/${m[1]}`);
      }
    }
    const enSidebar = new Set([...sidebar.matchAll(/\]\(([A-Za-z0-9_.-]+\.md)\)/g)].map((m) => m[1]));
    for (const r of docsRel) {
      if (!r.startsWith('docs/')) continue;
      const nombre = path.basename(r);
      if (nombre === '_sidebar.md') continue;
      if (!enSidebar.has(nombre)) {
        warnings.push(`[Regla 22 - Docs] Página fuera del sidebar: ${r}`);
      }
    }
    const tiposMermaid = /^(flowchart|stateDiagram|sequenceDiagram|classDiagram|erDiagram|gantt|timeline|journey|pie|mindmap|gitGraph)\b/;
    for (const file of docFiles) {
      const r = rel(file);
      const contenido = fileContents.get(file) || '';
      const lineas = contenido.split('\n');
      let fences = 0;
      let enMermaid = false;
      let tipoMermaid = '';
      lineas.forEach((linea, i) => {
        if (linea.includes('§')) {
          errors.push(`[Regla 22 - Docs] Referencia § en documentación: ${r}:${i + 1} (usar el nombre de la funcionalidad, sin punteros al roadmap)`);
        }
        if (linea.trimStart().startsWith('```')) {
          fences++;
          if (/^```mermaid\s*$/.test(linea.trim())) { enMermaid = true; tipoMermaid = ''; }
          else if (enMermaid) {
            if (!tipoMermaid && linea.trim()) {
              tipoMermaid = linea.trim();
              if (!tiposMermaid.test(tipoMermaid)) {
                errors.push(`[Regla 22 - Docs] Bloque mermaid sin tipo válido en ${r}:${i + 1} ("${tipoMermaid.slice(0, 40)}")`);
              }
            }
            if (linea.trimStart().startsWith('```')) enMermaid = false;
          }
        } else if (enMermaid && !tipoMermaid && linea.trim()) {
          tipoMermaid = linea.trim();
          if (!tiposMermaid.test(tipoMermaid)) {
            errors.push(`[Regla 22 - Docs] Bloque mermaid sin tipo válido en ${r}:${i + 1} ("${tipoMermaid.slice(0, 40)}")`);
          }
        }
      });
      if (fences % 2 !== 0) {
        errors.push(`[Regla 22 - Docs] Fences de código desbalanceados en ${r} (${fences} marcadores)`);
      }
    }
  }
}
