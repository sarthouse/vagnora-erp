export const id = '27-trazabilidad';
export const titulo = 'Trazabilidad de secciones de DEVELOPMENT_RULES';
export const reglas = ['27'];
export const filtrarPorCambio = false;

const EXENTAS = new Set(['17', '20', '21']); // flujo de trabajo, criterios de evolución (proceso) y el propio mapa

function sinAcentos(texto) {
  return String(texto || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export async function run(ctx) {
  const { ROOT, path, fs, warnings, infos, fileContents, testFiles } = ctx;

  const reglasDoc = fileContents.get(path.join(ROOT, 'docs/DEVELOPMENT_RULES.md')) || '';
  const secciones = [];
  for (const m of reglasDoc.matchAll(/^## (\d+)\.\s+(.+)$/gm)) {
    secciones.push({ numero: m[1], titulo: m[2].trim() });
  }

  // Corpus de enforcement: módulos del auditor + tests.
  let corpusAuditor = '';
  try {
    const dirAudit = path.join(ROOT, 'scripts/audit');
    for (const nombre of await fs.readdir(dirAudit)) {
      if (nombre.endsWith('.mjs')) corpusAuditor += await fs.readFile(path.join(dirAudit, nombre), 'utf8');
    }
  } catch { /* sin carpeta de reglas: todo queda sin referencia */ }
  corpusAuditor += fileContents.get(path.join(ROOT, 'scripts/auditRules.mjs')) || '';
  const corpusTests = testFiles.map((f) => fileContents.get(f) || '').join('\n');
  const nombresTests = testFiles.map((f) => sinAcentos(path.basename(f))).join(' ');

  const sinReferencia = [];
  for (const sec of secciones) {
    if (EXENTAS.has(sec.numero)) continue;
    const porAuditor = new RegExp(`Regla ${sec.numero}\\b`).test(corpusAuditor)
      || new RegExp(`['"]${sec.numero}(?:['",\\]])`).test(corpusAuditor);
    const palabras = sinAcentos(sec.titulo).split(/[^a-z0-9]+/).filter((p) => p.length > 4);
    const palabrasEnTests = palabras.filter((p) => corpusTests.toLowerCase().includes(p) || nombresTests.includes(p));
    const porTests = palabras.length > 0 && palabrasEnTests.length >= Math.min(2, palabras.length);
    if (!porAuditor && !porTests) sinReferencia.push(sec.numero);
  }

  if (sinReferencia.length) {
    warnings.push(`[Regla 27 - Trazabilidad] Secciones de DEVELOPMENT_RULES sin referencia en auditores ni tests: ${sinReferencia.join(', ')} (declarar la verificación en el mapa de la sección 21 o eximir con motivo)`);
  }
  infos.push(`[Regla 27 - Trazabilidad] Secciones auditadas contra enforcement: ${secciones.length - EXENTAS.size} verificables + ${EXENTAS.size} de proceso exentas`);
}
