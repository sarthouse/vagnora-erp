import test from 'node:test';
import assert from 'node:assert/strict';

import { parseEntityUrlState, buildEntityUrlSearch } from '../public/lib/engine/viewEngine.js';
import { persistedViewMode, savePersistedViewMode } from '../public/lib/engine/layoutEngine.js';

test('EntityView: el estado inicial solo toma las claves declaradas de la URL', () => {
  const st = parseEntityUrlState('?mode=form&rol=prov&search=zap&ajeno=1', ['mode', 'rol', 'search'], { mode: 'list', rol: 'all' });
  assert.deepEqual(st, { mode: 'form', rol: 'prov', search: 'zap' });
});

test('EntityView: defaults cuando la URL no trae claves', () => {
  const st = parseEntityUrlState('', ['mode'], { mode: 'list', rol: 'all' });
  assert.deepEqual(st, { mode: 'list', rol: 'all' });
});

test('EntityView: serializa solo claves declaradas y omite vacíos', () => {
  assert.equal(buildEntityUrlSearch({ mode: 'form', rol: '', search: 'zap', ajeno: 'x' }, ['mode', 'rol', 'search']), 'mode=form&search=zap');
  assert.equal(buildEntityUrlSearch({}, ['mode']), '');
});

test('ViewSwitcher: el modo persistido se recupera validado y cae al default si es inválido', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  };
  const modes = [{ id: 'kanban' }, { id: 'gantt' }, { id: 'lista' }];
  assert.equal(persistedViewMode('ve_view_mode:tareas', modes, 'kanban'), 'kanban');
  savePersistedViewMode('ve_view_mode:tareas', 'gantt');
  assert.equal(persistedViewMode('ve_view_mode:tareas', modes, 'kanban'), 'gantt');
  store.set('ve_view_mode:tareas', 'modo_que_no_existe');
  assert.equal(persistedViewMode('ve_view_mode:tareas', modes, 'kanban'), 'kanban');
  delete globalThis.localStorage;
});

test('EntityView: roundtrip URL -> estado -> URL conserva modo y filtros', () => {
  const qs = buildEntityUrlSearch({ mode: 'list', rol: 'cli', saldo: 'con_saldo' }, ['mode', 'rol', 'saldo']);
  const back = parseEntityUrlState(`?${qs}`, ['mode', 'rol', 'saldo'], {});
  assert.deepEqual(back, { mode: 'list', rol: 'cli', saldo: 'con_saldo' });
});
