import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { inventariar, PATRONES } from '../scripts/pgInventory.mjs';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vgn-pginv-'));
  fs.mkdirSync(path.join(dir, 'core'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'modules', 'demo'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'core', 'Repo.js'), [
    "const sql = 'INSERT OR IGNORE INTO t (a) VALUES (?)';",
    'const id = info.lastInsertRowid;',
    "// PRAGMA en un comentario no cuenta",
    'const cuando = new Date().toISOString();',
    'const repo = new BaseRepository({});',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'modules', 'demo', 'svc.js'), [
    "db.exec('PRAGMA wal_checkpoint(TRUNCATE)');",
    'const q = repo.query().where("id", 1);',
  ].join('\n'));
  return dir;
}

test('pgInventory: cuenta dialecto por patrón y capa, ignora comentarios y el Date() de JS', () => {
  const dir = fixture();
  try {
    const inv = inventariar(dir);
    assert.equal(inv.archivosEscaneados, 2);
    assert.equal(inv.porPatron['insert-or'].total, 1);
    assert.equal(inv.porPatron['insert-or'].central, 1);
    assert.equal(inv.porPatron['lastinsert'].total, 1);
    assert.equal(inv.porPatron['pragma'].total, 1, 'solo el PRAGMA en SQL, no el del comentario');
    assert.equal(inv.porPatron['pragma'].modulos, 1);
    assert.equal(inv.porPatron['fechas-sqlite'].total, 0, 'new Date() de JS no es dialecto SQL');
    assert.equal(inv.metricasRepo.newBaseRepository.ocurrencias, 1);
    assert.equal(inv.metricasRepo.repoQuery.ocurrencias, 1);
    assert.ok(inv.capaModulos.hits >= 1 && inv.capaCentral.hits >= 2);
    assert.ok(PATRONES.some((p) => p.id === 'group-concat'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
