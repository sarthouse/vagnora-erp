import test from 'node:test';
import assert from 'node:assert/strict';

import { db } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { QueryBuilder } from '../src/core/QueryBuilder.js';
import { backfillCctDesdeTextos } from '../src/db/migrations.js';
import {
  createConvenio,
  createCategoria,
  resolverEscalaCct,
  listConvenios,
} from '../src/modules/rrhh/services/cctService.js';
import * as nominaSvc from '../src/modules/rrhh/services/nominaService.js';
import { defaultArchivoGestionService } from '../src/modules/proyectos/services/archivoService.js';

import { withIsolatedDb } from './helpers/isolatedDb.js';

const empleadoRepo = new BaseRepository({ model: MODELS.empleados });
const contratoRepo = new BaseRepository({ model: MODELS.empleado_contratos });
const convenioRepo = new BaseRepository({ model: MODELS.convenios_cct });
const categoriaRepo = new BaseRepository({ model: MODELS.cct_categorias });
const adjuntoRepo = new BaseRepository({ model: MODELS.adjuntos });

test('CCT: el backfill crea convenio/categorias desde los textos y enlaza las FKs (idempotente)', async () => {
  await withIsolatedDb(() => {
    // Base legada simulada: las columnas de texto ya no están en el modelo
    db.exec("ALTER TABLE empleados ADD COLUMN convenio_cct TEXT DEFAULT ''");
    db.exec("ALTER TABLE empleados ADD COLUMN categoria_laboral TEXT DEFAULT ''");
    db.exec("ALTER TABLE empleado_contratos ADD COLUMN convenio_cct TEXT DEFAULT ''");
    db.exec("ALTER TABLE empleado_contratos ADD COLUMN categoria_laboral TEXT DEFAULT ''");
    const empId = new QueryBuilder(db, 'empleados').insert({
      legajo: 'LEG-CCT-1', nombre: 'Ana', apellido: 'CCT',
      convenio_cct: 'CCT Calzado (UTICRA)', categoria_laboral: 'Oficial', sueldo_basico: 500000,
    });
    new QueryBuilder(db, 'empleado_contratos').insert({
      empleado_id: empId, fecha_inicio: '2026-01-01',
      convenio_cct: 'CCT Calzado (UTICRA)', categoria_laboral: 'Oficial', sueldo_basico: 480000,
    });

    const linked1 = backfillCctDesdeTextos(db);
    assert.ok(linked1 >= 2, `se esperaban enlaces, hubo ${linked1}`);
    const conv = convenioRepo.query().where('nombre', 'CCT Calzado (UTICRA)').get();
    assert.ok(conv);
    assert.equal(conv.codigo, 'UTICRA');
    const emp = empleadoRepo.findById(empId);
    assert.equal(Number(emp.convenio_cct_id), Number(conv.id));
    assert.ok(emp.categoria_cct_id);
    const cat = categoriaRepo.findById(emp.categoria_cct_id);
    assert.equal(cat.nombre, 'Oficial');
    assert.equal(Number(cat.sueldo_basico), 500000);

    assert.equal(backfillCctDesdeTextos(db), 0);
    assert.equal(convenioRepo.query().all().length, 1);
  });
});

test('CCT: resolverEscala usa la vigencia del periodo y rechaza solapes', async () => {
  await withIsolatedDb(() => {
    const conv = createConvenio({ nombre: 'CCT Test', codigo: 'TEST' });
    const catVieja = createCategoria({
      convenio_id: conv.id, codigo: 'OFI', nombre: 'Oficial',
      sueldo_basico: 400000, vigencia_desde: '2026-01', vigencia_hasta: '2026-06',
    });
    createCategoria({
      convenio_id: conv.id, codigo: 'OFI', nombre: 'Oficial',
      sueldo_basico: 500000, vigencia_desde: '2026-07', vigencia_hasta: '',
    });

    assert.equal(Number(resolverEscalaCct({ convenio_id: conv.id, periodo: '2026-03' }).sueldo_basico), 400000);
    assert.equal(Number(resolverEscalaCct({ convenio_id: conv.id, periodo: '2026-09' }).sueldo_basico), 500000);
    assert.equal(Number(resolverEscalaCct({ categoria_id: catVieja.id, periodo: '2026-09' }).sueldo_basico), 500000);

    assert.throws(() => createCategoria({
      convenio_id: conv.id, codigo: 'OFI', nombre: 'Oficial',
      sueldo_basico: 1, vigencia_desde: '2026-05', vigencia_hasta: '2026-05',
    }), /ya tiene una escala vigente/);
  });
});

test('CCT: el contrato no puede pactar un basico por debajo de la escala y la liquidacion historica usa su escala', async () => {
  await withIsolatedDb(() => {
    const conv = createConvenio({ nombre: 'CCT Calzado (UTICRA)', codigo: 'UTICRA' });
    createCategoria({
      convenio_id: conv.id, codigo: 'OFI', nombre: 'Oficial',
      sueldo_basico: 100000, vigencia_desde: '2026-01', vigencia_hasta: '2026-06',
    });
    const catNueva = createCategoria({
      convenio_id: conv.id, codigo: 'OFI', nombre: 'Oficial',
      sueldo_basico: 200000, vigencia_desde: '2026-07', vigencia_hasta: '',
    });

    const empId = empleadoRepo.create({
      nombre: 'Luis',
      apellido: 'CCT',
      convenio_cct_id: conv.id,
      categoria_cct_id: catNueva.id,
      sueldo_basico: 0,
      activo: 1,
    });
    const emp = empleadoRepo.findById(empId);
    assert.equal(Number(emp.convenio_cct_id), Number(conv.id));
    assert.equal(Number(emp.categoria_cct_id), Number(catNueva.id));
    assert.equal(emp.convenio_cct, undefined, 'el texto libre ya no forma parte del modelo');

    assert.throws(() => nominaSvc.createContrato({
      empleado_id: empId,
      fecha_inicio: '2026-09-01',
      sueldo_basico: 150000,
    }), /escala CCT/);

    const liqId = nominaSvc.createLiquidacion({
      periodo: '2026-03',
      tipo_liquidacion: 'Mensual',
      fecha_liquidacion: '2026-03-31',
      empleado_ids: [empId],
    });
    const det = nominaSvc.getLiquidacionById(liqId);
    const recibo = det.recibos.find(r => Number(r.empleado_id) === Number(empId));
    const basico = recibo.lineas.find(l => String(l.descripcion || '').toLowerCase().includes('básico') || String(l.descripcion || '').toLowerCase().includes('basico'));
    assert.ok(basico, 'debe existir la linea de basico');
    assert.equal(Number(basico.importe_haber), 100000);
  });
});

test('CCT: el texto homologado se adjunta al convenio como archivo', async () => {
  await withIsolatedDb(() => {
    const conv = createConvenio({ nombre: 'CCT Archivo', codigo: 'ARCH' });
    adjuntoRepo.create({
      entidad_tipo: 'convenio_cct',
      entidad_id: conv.id,
      nombre_original: 'cct-homologado.pdf',
      mime_type: 'application/pdf',
      tamano: 12345,
      ruta_relativa: 'convenio_cct/cct-homologado.pdf',
      autor_nombre: 'Test',
    });

    const rows = defaultArchivoGestionService.listAllAdjuntos({ entidad_tipo: 'convenio_cct' })
      .filter(a => Number(a.entidad_id) === Number(conv.id));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].nombre_original, 'cct-homologado.pdf');
    assert.ok(listConvenios().some(c => Number(c.id) === Number(conv.id)));
  });
});

test('Fase 6 snapshot: la liquidación confirmada congela snapshot_json', async () => {
  await withIsolatedDb(() => {
    const empId = empleadoRepo.create({
      nombre: 'Ana',
      apellido: 'Snapshot',
      activo: 1,
    });
    const liqId = nominaSvc.createLiquidacion({
      periodo: '2026-03',
      tipo_liquidacion: 'Mensual',
      fecha_liquidacion: '2026-03-31',
      empleado_ids: [empId],
    });
    nominaSvc.confirmarLiquidacion(liqId);
    const row = new BaseRepository({ model: MODELS.liquidaciones_sueldos }).findById(liqId);
    assert.ok(row.snapshot_json, 'la liquidación confirmada debe tener snapshot');
    const snap = JSON.parse(row.snapshot_json);
    assert.equal(snap.liquidacion.estado, 'Confirmada');
    assert.equal(snap.liquidacion.periodo, '2026-03');
    assert.equal(snap.recibos.length, 1);
    assert.ok(snap.params && typeof snap.params === 'object', 'snapshot incluye parámetros previsionales');
  });
});
