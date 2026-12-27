export const id = '24-alt-tours';
export const titulo = 'Alt en imágenes del MANUAL y targets de tours existentes';
export const reglas = ['24'];
export const filtrarPorCambio = false;

export async function run(ctx) {
  const { ROOT, path, rel, errors, infos, fileContents, publicJsFiles } = ctx;

  // 24a. Toda imagen del MANUAL lleva texto alternativo descriptivo.
  const manual = fileContents.get(path.join(ROOT, 'docs/MANUAL.md')) || '';
  for (const m of manual.matchAll(/!\[([^\]]*)\]\(assets\/manual\/[^)]+\)/g)) {
    if (!String(m[1] || '').trim()) {
      errors.push('[Regla 24 - Docs] Imagen del MANUAL sin texto alternativo (describir qué muestra la pantalla)');
    }
  }

  // 24b. Los targets data-tour de los tours tienen que existir en alguna
  // vista/engine (un target fantasma deja el paso centrado sin ancla).
  const contenidoPublico = publicJsFiles.map((f) => fileContents.get(f) || '').join('\n');
  let pasosTour = 0;
  for (const file of publicJsFiles) {
    const r = rel(file);
    if (!/^public\/modules\/[^/]+\/tour\.js$/.test(r)) continue;
    const raw = fileContents.get(file) || '';
    for (const m of raw.matchAll(/target:\s*'(?:\[data-tour="([^"]+)"\]|#([A-Za-z0-9_-]+))'/g)) {
      pasosTour++;
      const ancla = m[1] || m[2];
      const presente = m[1]
        ? contenidoPublico.includes(`data-tour="${m[1]}"`) || contenidoPublico.includes(`data-tour='${m[1]}'`)
        : contenidoPublico.includes(`id="${m[2]}"`) || contenidoPublico.includes(`id='${m[2]}'`);
      if (!presente) {
        errors.push(`[Regla 24 - Tours] Target inexistente en ${r}: ${m[0]} — el paso no tiene ancla en ninguna vista`);
      }
    }
  }
  infos.push(`[Regla 24 - Tours] Pasos con ancla data-tour/id verificados: ${pasosTour}`);
}
