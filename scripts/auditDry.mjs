import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.cwd();
const MIN_BLOCK_LINES = 12;

async function walkJs(dir, acc = []) {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    await Promise.all(entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walkJs(full, acc);
      } else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.mjs'))) {
        acc.push(full);
      }
    }));
  } catch { /* ignore missing dir */ }
  return acc;
}

function normalizeLines(raw) {
  let inBlockComment = false;
  const out = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (inBlockComment) {
      const endIdx = line.indexOf('*/');
      if (endIdx >= 0) {
        line = line.slice(endIdx + 2);
        inBlockComment = false;
      } else {
        continue;
      }
    }
    const startIdx = line.indexOf('/*');
    if (startIdx >= 0) {
      const endIdx = line.indexOf('*/', startIdx + 2);
      if (endIdx >= 0) {
        line = line.slice(0, startIdx) + line.slice(endIdx + 2);
      } else {
        line = line.slice(0, startIdx);
        inBlockComment = true;
      }
    }
    const slIdx = line.indexOf('//');
    if (slIdx >= 0) line = line.slice(0, slIdx);
    const norm = line.replace(/\s+/g, ' ').trim();
    if (!norm || norm === '{' || norm === '}' || norm === '});' || norm === '];' || norm.startsWith('import ')) {
      continue;
    }
    out.push({ lineNo: i + 1, text: norm });
  }
  return out;
}

async function main() {
  const t0 = Date.now();
  const files = [
    ...(await walkJs(path.join(ROOT, 'src'))),
    ...(await walkJs(path.join(ROOT, 'public'))),
  ];

  const fileRecords = await Promise.all(files.map(async (file) => {
    const raw = await fs.readFile(file, 'utf8');
    return {
      rel: path.relative(ROOT, file).replaceAll('\\', '/'),
      lines: normalizeLines(raw),
    };
  }));

  const hashMap = new Map();
  let totalNormalizedLines = 0;

  for (const rec of fileRecords) {
    totalNormalizedLines += rec.lines.length;
    if (rec.lines.length < MIN_BLOCK_LINES) continue;
    for (let i = 0; i <= rec.lines.length - MIN_BLOCK_LINES; i++) {
      const slice = rec.lines.slice(i, i + MIN_BLOCK_LINES);
      const key = slice.map(s => s.text).join('\n');
      if (!hashMap.has(key)) hashMap.set(key, []);
      hashMap.get(key).push({
        file: rec.rel,
        startLine: slice[0].lineNo,
        endLine: slice[slice.length - 1].lineNo,
        idx: i,
      });
    }
  }

  const duplicates = [];
  const dupLineKeys = new Set();

  for (const [key, occs] of hashMap.entries()) {
    if (occs.length < 2) continue;
    // Filtrar solapamientos exactos dentro del mismo archivo a menos de MIN_BLOCK_LINES
    const uniqueOccs = [];
    for (const o of occs) {
      if (!uniqueOccs.some(u => u.file === o.file && Math.abs(u.idx - o.idx) < MIN_BLOCK_LINES)) {
        uniqueOccs.push(o);
      }
    }
    if (uniqueOccs.length < 2) continue;
    duplicates.push({ occs: uniqueOccs, preview: key.split('\n')[0].slice(0, 72) });
    for (const o of uniqueOccs) {
      for (let ln = o.startLine; ln <= o.endLine; ln++) {
        dupLineKeys.add(`${o.file}:${ln}`);
      }
    }
  }

  // Agrupar bloques consecutivos para no reportar cada ventana deslizante de 12 líneas
  const seenPairs = new Set();
  const compactReport = [];
  for (const d of duplicates) {
    const sig = d.occs.map(o => o.file).sort().join('|');
    if (seenPairs.has(sig)) continue;
    seenPairs.add(sig);
    compactReport.push(d);
  }

  const dupPct = totalNormalizedLines > 0
    ? ((dupLineKeys.size / totalNormalizedLines) * 100).toFixed(2)
    : '0.00';

  console.log(`=== Auditoría DRY (vagnora-erp) ===`);
  console.log(`Archivos analizados: ${fileRecords.length} | Líneas normalizadas: ${totalNormalizedLines} | Bloques duplicados (>=${MIN_BLOCK_LINES} líneas): ${compactReport.length} | Duplicación: ${dupPct}% (${Date.now() - t0} ms)`);
  for (const d of compactReport.slice(0, 20)) {
    const locs = d.occs.map(o => `${o.file}:${o.startLine}-${o.endLine}`).join(' <-> ');
    console.log(`DUP: ${locs} | "${d.preview}..."`);
  }
}

main();
