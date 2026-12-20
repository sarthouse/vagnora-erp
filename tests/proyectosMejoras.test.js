import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import { defaultTareaService, parseEtiquetas, parseChecklist } from '../src/modules/proyectos/services/tareaService.js';
import { defaultTiempoService } from '../src/modules/proyectos/services/tiempoService.js';
import { defaultProyectoService } from '../src/modules/proyectos/services/proyectoService.js';
import { mdToHtml, htmlToMd } from '../public/lib/markdownLite.js';
import { sanitizeRichHtml } from '../src/core/sanitize.js';

test('Etiquetas y checklist en tarea + filtro por etiqueta', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_mej', nombre: 'Admin Mejoras', password: 'Password123!' });
    const id = defaultTareaService.createTarea({
      titulo: 'Tarea etiquetada', etiquetas: ['urgente', 'cliente-x'],
      checklist: [{ texto: 'Paso uno', hecho: true }, { texto: 'Paso dos' }],
    }, admin.user);
    const tareaId = typeof id === 'object' ? id.id : id;
    const detalle = defaultTareaService.getTareaById(tareaId);
    assert.deepEqual(parseEtiquetas(detalle.etiquetas_json), ['urgente', 'cliente-x']);
    const checklist = parseChecklist(detalle.checklist_json);
    assert.equal(checklist.length, 2);
    assert.equal(checklist[0].hecho, true);

    const filtradas = defaultTareaService.listTareas({ etiqueta: 'urgente' });
    assert.ok(filtradas.some((t) => t.id === tareaId));
    const sinEtiqueta = defaultTareaService.listTareas({ etiqueta: 'inexistente' });
    assert.ok(!sinEtiqueta.some((t) => t.id === tareaId));

    defaultTareaService.updateTarea(tareaId, {
      checklist: [{ texto: 'Paso uno', hecho: true }, { texto: 'Paso dos', hecho: true }],
    }, admin.user);
    const trasUpdate = defaultTareaService.getTareaById(tareaId);
    assert.equal(parseChecklist(trasUpdate.checklist_json).filter((c) => c.hecho).length, 2);
  });
});

test('Miembros de proyecto y filtro Mis proyectos', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_miem', nombre: 'Admin Miembros', password: 'Password123!' });
    const otroId = authSvc.createUsuario({ username: 'miembro2', nombre: 'Miembro Dos', password: 'Password123!' });
    const pry = defaultProyectoService.createProyecto({ nombre: 'Proyecto Equipo', responsable_id: admin.user.id }, admin.user);
    const pryId = typeof pry === 'object' ? pry.id : pry;

    const miembro = defaultProyectoService.agregarMiembro(pryId, { usuario_id: otroId, rol: 'colaborador' }, admin.user);
    assert.equal(miembro.rol, 'colaborador');
    assert.equal(defaultProyectoService.listMiembros(pryId).length, 1);

    const mios = defaultProyectoService.listProyectos({ mis_proyectos_usuario_id: otroId });
    const filasMias = Array.isArray(mios) ? mios : (mios.rows || mios.items || []);
    assert.ok(filasMias.some((p) => Number(p.id) === Number(pryId)), 'aparece en Mis proyectos del miembro');

    // Re-agregar actualiza el rol en vez de duplicar.
    defaultProyectoService.agregarMiembro(pryId, { usuario_id: otroId, rol: 'observador' }, admin.user);
    const trasReagregar = defaultProyectoService.listMiembros(pryId);
    assert.equal(trasReagregar.length, 1);
    assert.equal(trasReagregar[0].rol, 'observador');
  });
});

test('Sprint sobre hitos: tipo sprint con fecha_inicio persiste', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_sprint', nombre: 'Admin Sprint', password: 'Password123!' });
    const pry = defaultProyectoService.createProyecto({ nombre: 'Proyecto Sprint' }, admin.user);
    const pryId = typeof pry === 'object' ? pry.id : pry;
    const sprintId = defaultProyectoService.createHito(pryId, {
      nombre: 'Sprint 1', tipo: 'sprint', fecha_inicio: '2026-09-01', fecha_objetivo: '2026-09-14',
    }, admin.user);
    const hitos = defaultProyectoService.listHitos(pryId);
    const sprint = hitos.find((h) => Number(h.id) === Number(sprintId));
    assert.equal(sprint.tipo, 'sprint');
    assert.equal(sprint.fecha_inicio, '2026-09-01');
    assert.equal(typeof sprint.avance_pct, 'number');
  });
});

test('Timer en vivo: iniciar y detener calcula minutos en tarea_tiempos', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_timer', nombre: 'Admin Timer', password: 'Password123!' });
    const tareaId = defaultTareaService.createTarea({ titulo: 'Tarea con timer' }, admin.user);
    const idTarea = typeof tareaId === 'object' ? tareaId.id : tareaId;

    const iniciado = defaultTiempoService.iniciarTimer(idTarea, { usuario_id: admin.user.id }, admin.user);
    assert.equal(Number(iniciado.en_curso), 1);
    // Segundo inicio devuelve la misma corrida en curso.
    const otraVez = defaultTiempoService.iniciarTimer(idTarea, { usuario_id: admin.user.id }, admin.user);
    assert.equal(otraVez.id, iniciado.id);

    const detenido = defaultTiempoService.detenerTimer(idTarea, { usuario_id: admin.user.id, facturable: true }, admin.user);
    assert.equal(Number(detenido.en_curso), 0);
    assert.ok(Number(detenido.minutos) >= 1);
    assert.ok(detenido.fin_en);
    const tarea = defaultTareaService.getTareaById(idTarea);
    assert.ok(Number(tarea.horas_reales) > 0, 'horas_reales sincronizado');
  });
});

test('Markdown: round-trip básico y sanitización de <script>', () => {
  const md = '# Título\n\nUn párrafo con **negrita** y *cursiva* y `código`.\n\n- uno\n- dos\n\n> cita importante\n\n[link](https://example.com)';
  const html = mdToHtml(md);
  assert.ok(html.includes('<h1>Título</h1>'));
  assert.ok(html.includes('<strong>negrita</strong>'));
  assert.ok(html.includes('<em>cursiva</em>'));
  assert.ok(html.includes('<code>código</code>'));
  assert.ok(html.includes('<li>uno</li>'));
  assert.ok(html.includes('<blockquote>cita importante</blockquote>'));
  assert.ok(html.includes('<a href="https://example.com">link</a>'));

  const vuelta = htmlToMd(html);
  assert.ok(vuelta.includes('# Título'));
  assert.ok(vuelta.includes('**negrita**'));
  assert.ok(vuelta.includes('- uno'));
  assert.ok(vuelta.includes('[link](https://example.com)'));

  const conScript = mdToHtml('Hola <script>alert(1)</script> mundo');
  assert.ok(!conScript.includes('<script>'), 'el HTML crudo nunca pasa: queda escapado');
  const sanitizado = sanitizeRichHtml('<p onclick="x()">hola</p><script>alert(1)</script>');
  assert.ok(!sanitizedIncludes(sanitizado));
  function sanitizedIncludes(s) { return String(s).includes('<script'); }
});
