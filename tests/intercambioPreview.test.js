import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { DataExchangeService } from '../src/modules/base/services/intercambioDatosService.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';

const contactoRepo = new BaseRepository({ model: MODELS.contactos });

test('Previsualización: analiza columnas, aplica defaults y el dry-run no persiste', async () => {
  await withIsolatedDb(() => {
    const svc = new DataExchangeService();
    const antes = contactoRepo.query().count();
    const preview = svc.previsualizar('contactos', {
      rows: [
        { nombre: 'Cliente Preview SA', cuit: '30-71111111-1', condicion_iva: '', columna_rara: 'x' },
        { nombre: '', cuit: '' },
      ],
      defaults: { condicion_iva: 'Consumidor Final' },
    });
    assert.equal(preview.total, 2);
    assert.ok(preview.columnas.detectadas.includes('nombre'));
    assert.ok(preview.columnas.desconocidas.includes('columna_rara'));
    assert.ok(preview.columnas.faltantes.includes('razon_social'));
    assert.deepEqual(preview.columnas.obligatoriasFaltantes, []);
    assert.equal(preview.defaultsAplicados.condicion_iva, 2);
    assert.equal(preview.muestra[0].valores.condicion_iva, 'Consumidor Final');
    // Fila 2 sin nombre: error de dry-run, nada persistido
    assert.ok(preview.errores.some((e) => Number(e.fila) === 2));
    assert.equal(contactoRepo.query().count(), antes);
  }, 'prev1');
});

test('Importar con defaults rellena celdas vacías y faltantes', async () => {
  await withIsolatedDb(() => {
    const svc = new DataExchangeService();
    const res = svc.importar('contactos', {
      rows: [{ nombre: 'Cliente Defaults SA', cuit: '30-71111111-1', condicion_iva: '' }],
      defaults: { condicion_iva: 'Consumidor Final', es_cliente: '1' },
    });
    assert.equal(res.creados, 1);
    assert.equal(res.errores.length, 0);
    const creado = contactoRepo.query().where('nombre', 'Cliente Defaults SA').get();
    assert.ok(creado);
    assert.equal(creado.condicion_iva, 'Consumidor Final');
  }, 'prev2');
});
