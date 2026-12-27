import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { AuditoriaService } from '../src/modules/base/services/auditoriaService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';

/**
 * Auditoría tamper-evident (§27): cada fila de `entidad_cambios` encadena
 * el hash de la anterior; alterar una fila histórica rompe la cadena al
 * verificar. Las filas previas a la cadena (sin hash) son génesis heredada.
 * La alteración va por el repo (misma capa ORM que producción): la cadena
 * detecta cualquier edición posterior de la fila histórica.
 */

test('Auditoría §27: la cadena verifica tras operar y detecta una fila alterada', async () => {
  await withIsolatedDb(async () => {
    const cambiosRepo = new BaseRepository({ model: MODELS.entidad_cambios });
    const svc = new AuditoriaService({ cambiosRepo });

    // Fila heredada sin cadena (previa a §27): no rompe la verificación.
    cambiosRepo.create({
      tipo_entidad: 'ventas', entidad_id: 999, accion: 'actualizacion',
      campo: 'estado', valor_anterior: 'Borrador', valor_nuevo: 'Confirmada',
    });

    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Auditoría', es_cliente: 1 });
    ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-10', caracter: 'interno', tipo_comprobante: 'FX',
      lineas: [{ descripcion: 'Servicio', cantidad: 1, precio_unitario: 1000 }],
    });

    const filas = cambiosRepo.query().orderBy('id', 'ASC').all()
      .filter((f) => String(f.tipo_entidad) === 'ventas');
    const encadenadas = filas.filter((f) => String(f.hash_fila || '').trim());
    assert.ok(encadenadas.length >= 1, 'la operación real dejó filas encadenadas');
    assert.ok(encadenadas[0].hash_anterior !== undefined);
    assert.match(encadenadas[0].hash_fila, /^[0-9a-f]{64}$/);

    const ok = svc.verificarCadena();
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.ok(ok.filas_con_cadena >= 1);

    // Alteración posterior de la fila histórica: la cadena la marca como rota.
    const objetivo = encadenadas[0];
    cambiosRepo.update(objetivo.id, { valor_nuevo: 'ALTERADO' });
    const roto = svc.verificarCadena();
    assert.equal(roto.ok, false);
    assert.equal(roto.primera_rota_id, objetivo.id);
  });
});
