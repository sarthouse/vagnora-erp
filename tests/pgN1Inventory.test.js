import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { escanear } from '../scripts/pgN1Inventory.mjs';

test('pgN1Inventory: cuenta llamadas al repo dentro de loops por tipo y módulo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgn-n1inv-'));
  try {
    fs.mkdirSync(path.join(dir, 'demo'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'demo', 'svc.js'), [
      'export function f(repo, items) {',
      '  const uno = repo.findById(1);',
      '  for (const it of items) {',
      '    const x = repo.findById(it);',
      '    repo.create({ id: it });',
      '  }',
      '  return [uno, x];',
      '}',
    ].join('\n'));
    const inv = escanear(dir);
    assert.equal(inv.total, 2, 'solo las dos llamadas dentro del loop');
    assert.equal(inv.lecturas, 1);
    assert.equal(inv.escrituras, 1);
    assert.equal(inv.porModulo.demo.total, 2);
    assert.equal(inv.hallazgos[0].linea, 4);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
