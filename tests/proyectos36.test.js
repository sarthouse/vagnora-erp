import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { defaultAsientoService } from '../src/modules/contabilidad/services/asientoService.js';
import { crearPresupuesto } from '../src/modules/contabilidad/services/contabilidadAvanzadaService.js';
import { defaultProyectoService as proyectos } from '../src/modules/proyectos/services/proyectoService.js';
import { defaultTareaService as tareasSvc } from '../src/modules/proyectos/services/tareaService.js';
import { defaultEnviosProgramadosService as envios } from '../src/modules/base/services/enviosProgramadosService.js';

const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });

function asegurarPlan(codigo, nombre, tipo, naturaleza) {
  const existente = planRepo.query().where('codigo', codigo).get();
  if (existente) return existente;
  return planRepo.findById(planRepo.create({ codigo, nombre, tipo, naturaleza, imputable: 1, activo: 1 }));
}

test('§36 Presupuesto vs. real por proyecto: centro de costo conecta presupuestos_cc con la ficha', async () => {
  await withIsolatedDb(async () => {
    const egreso = asegurarPlan('5.9.36', 'Gasto Proyecto Test', 'egreso', 'deudora');
    const caja = asegurarPlan('1.9.36', 'Caja Proyecto Test', 'activo', 'deudora');

    const proyectoId = proyectos.createProyecto({
      nombre: 'Proyecto Presupuesto', centro_costo: 'PRY36', presupuesto_monto: 5000,
      fecha_inicio: '2026-01-01', fecha_fin_estimada: '2026-03-31',
    });
    crearPresupuesto({ periodo: '2026-01', centro_costo: 'PRY36', monto_presupuestado: 10000 });
    crearPresupuesto({ periodo: '2026-02', centro_costo: 'PRY36', monto_presupuestado: 2000 });

    defaultAsientoService.createAsiento({
      fecha: '2026-01-15', tipo_origen: 'manual', concepto: 'Gasto enero proyecto', estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 3000, haber: 0, centro_costo: 'PRY36', descripcion: 'gasto' },
        { plan_cuenta_id: caja.id, debe: 0, haber: 3000, descripcion: 'salida' },
      ],
    });
    defaultAsientoService.createAsiento({
      fecha: '2026-02-10', tipo_origen: 'manual', concepto: 'Gasto febrero proyecto', estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 500, haber: 0, centro_costo: 'PRY36', descripcion: 'gasto' },
        { plan_cuenta_id: caja.id, debe: 0, haber: 500, descripcion: 'salida' },
      ],
    });
    // Gasto de otro centro: no cuenta.
    defaultAsientoService.createAsiento({
      fecha: '2026-01-20', tipo_origen: 'manual', concepto: 'Gasto otro centro', estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 777, haber: 0, centro_costo: 'OTRO36', descripcion: 'gasto' },
        { plan_cuenta_id: caja.id, debe: 0, haber: 777, descripcion: 'salida' },
      ],
    });

    const resumen = proyectos.resumenPresupuestoProyecto(proyectoId);
    assert.equal(resumen.centro_costo, 'PRY36');
    assert.equal(resumen.fuente_presupuestado, 'centro_costo');
    assert.equal(resumen.presupuestado, 12000);
    assert.equal(resumen.real, 3500);
    assert.equal(resumen.desviacion, -8500);
    assert.equal(resumen.detalle.length, 2);
    assert.equal(resumen.detalle.find((d) => d.periodo === '2026-01').real, 3000);

    // Sin presupuestos por centro: manda el presupuesto de la ficha y el real de asientos del centro.
    const otroId = proyectos.createProyecto({
      nombre: 'Proyecto Sin Filas CC', centro_costo: 'PRY36B', presupuesto_monto: 4000, fecha_inicio: '2026-01-01',
    });
    defaultAsientoService.createAsiento({
      fecha: '2026-01-18', tipo_origen: 'manual', concepto: 'Gasto proyecto B', estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: egreso.id, debe: 1000, haber: 0, centro_costo: 'PRY36B', descripcion: 'gasto' },
        { plan_cuenta_id: caja.id, debe: 0, haber: 1000, descripcion: 'salida' },
      ],
    });
    const resumenB = proyectos.resumenPresupuestoProyecto(otroId);
    assert.equal(resumenB.fuente_presupuestado, 'ficha_proyecto');
    assert.equal(resumenB.presupuestado, 4000);
    assert.equal(resumenB.real, 1000);
    assert.equal(resumenB.desviacion_pct, -75);
  });
});

test('§36 Plantillas de proyecto: instancian proyecto con hitos, tareas y documentos base en fechas relativas', async () => {
  await withIsolatedDb(async () => {
    const plt = proyectos.createPlantillaProyecto({
      nombre: 'Implementación tipo',
      estructura: {
        hitos: [{
          nombre: 'Arranque', dias_desde_inicio: 0, duracion_dias: 14,
          tareas: [
            { titulo: 'Relevamiento', dias_desde_inicio: 0, duracion_dias: 5, horas_estimadas: 8 },
            { titulo: 'Capacitación', dias_desde_inicio: 7, duracion_dias: 7 },
          ],
        }],
        documentos: [{ titulo: 'Minuta de arranque', tipo: 'minuta', contenido_html: '<p>Objetivos</p>' }],
      },
    });
    const creado = proyectos.crearProyectoDesdePlantilla(plt.id, {
      nombre: 'Cliente Uno - Implementación', fecha_inicio: '2026-03-02', presupuesto_monto: 90000,
    });
    assert.ok(creado.proyecto_id);
    assert.equal(creado.tareas, 2);
    assert.equal(creado.documentos, 1);

    const hitos = proyectos.listHitos(creado.proyecto_id);
    assert.equal(hitos.length, 1);
    assert.equal(hitos[0].fecha_inicio, '2026-03-02');
    assert.equal(hitos[0].fecha_objetivo, '2026-03-16');
    const delProyecto = tareasSvc.listTareas({ proyecto_id: creado.proyecto_id });
    assert.equal(delProyecto.length, 2);
    const relev = delProyecto.find((t) => t.titulo === 'Relevamiento');
    assert.equal(relev.fecha_vencimiento, '2026-03-07');
    assert.equal(relev.hito_id, hitos[0].id);

    const repoDocs = new BaseRepository({ model: MODELS.proyecto_documentos });
    const docsDel = repoDocs.query().where('proyecto_id', creado.proyecto_id).all();
    assert.equal(docsDel.length, 1);
    assert.equal(docsDel[0].titulo, 'Minuta de arranque');
  });
});

test('§31 Tareas periódicas: al completarse nace la siguiente de la serie; sin recurrencia no nace nada', async () => {
  await withIsolatedDb(async () => {
    const tId = tareasSvc.createTarea({
      titulo: 'Revisar stock bajo', fecha_inicio: '2026-01-05', fecha_vencimiento: '2026-01-05', recurrencia: 'semanal',
    });
    tareasSvc.updateTarea(tId, { estado: 'Completada' });
    const serie = new BaseRepository({ model: MODELS.tareas }).query().where('tarea_origen_id', tId).all();
    assert.equal(serie.length, 1);
    assert.equal(serie[0].estado, 'Pendiente');
    assert.equal(serie[0].titulo, 'Revisar stock bajo');
    assert.equal(serie[0].fecha_vencimiento, '2026-01-12');
    assert.equal(serie[0].recurrencia, 'semanal');

    // Re-completar la misma (toggle) no duplica la siguiente.
    tareasSvc.updateTarea(tId, { estado: 'En Proceso' });
    tareasSvc.updateTarea(tId, { estado: 'Completada' });
    assert.equal(new BaseRepository({ model: MODELS.tareas }).query().where('tarea_origen_id', tId).all().length, 1);

    // Pausar la serie: sin recurrencia, al completar no nace siguiente.
    tareasSvc.updateTarea(serie[0].id, { recurrencia: '' });
    tareasSvc.updateTarea(serie[0].id, { estado: 'Completada' });
    assert.equal(new BaseRepository({ model: MODELS.tareas }).query().where('tarea_origen_id', serie[0].id).all().length, 0);
  });
});

test('§36.4 Resumen automático por proyecto: tipo de envío nuevo con avance y vencimientos', async () => {
  await withIsolatedDb(async () => {
    const proyectoId = proyectos.createProyecto({ nombre: 'Proyecto Resumen', fecha_inicio: '2026-01-01' });
    const envio = envios.crearEnvio({
      nombre: 'Resumen proyecto', tipo: 'proyecto', referencia_id: proyectoId,
      frecuencia: 'semanal', dia_semana: 1, hora: '09:00', destinatarios: ['dueno@ejemplo.com'],
    });
    assert.equal(envio.tipo, 'proyecto');
    assert.throws(
      () => envios.crearEnvio({ nombre: 'X', tipo: 'proyecto', referencia_id: 999999, destinatarios: ['a@b.com'] }),
      /no existe/,
    );

    tareasSvc.createTarea({ titulo: 'Entregar informe', proyecto_id: proyectoId, fecha_vencimiento: '2026-01-20' });
    const contenido = await envios._contenido(envio, new Date(2026, 0, 12, 10, 0, 0));
    assert.match(contenido.asunto, /Proyecto Resumen/);
    assert.match(contenido.html, /Entregar informe/);
    assert.match(contenido.texto, /avance 0%/);
  });
});
