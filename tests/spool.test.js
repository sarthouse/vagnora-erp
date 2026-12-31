import test from 'node:test';
import assert from 'node:assert/strict';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import {
  ESTADOS_PRINT_JOB,
  LENGUAJES_IMPRESION,
  DRIVERS_IMPRESORA,
  ROLES_IMPRESORA,
  TIPOS_PRODUCTO,
  ESTADOS_VENTA,
  CARACTERES_DOCUMENTO,
} from '../src/core/stateMachine.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import { PrintSpoolService, codificarPayloadSpool, decodificarPayloadSpool } from '../src/modules/etiquetas/services/printSpoolService.js';

const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });

import { withIsolatedDb } from './helpers/isolatedDb.js';

test('Spool payload: base64 roundtrip con NUL y acentos; legado sin prefijo pasa tal cual', () => {
  const pulso = '\x1B\x40\x1B\x70\x00\x19\xFA';
  const codificado = codificarPayloadSpool(pulso);
  assert.ok(!codificado.includes('\x00'), 'lo persistido no lleva el byte NUL que Postgres rechaza en TEXT');
  assert.equal(decodificarPayloadSpool(codificado), pulso);
  assert.equal(decodificarPayloadSpool(codificarPayloadSpool('etiq€ ñandú')), 'etiq€ ñandú');
  assert.equal(decodificarPayloadSpool('ZPL crudo legado'), 'ZPL crudo legado');
  assert.equal(codificarPayloadSpool(''), '');
});

test('Spool: CRUD impresoras multiempresa, envío ZPL con mock adapter, error + reintento y cancelación', async () => {
  await withIsolatedDb(async () => {
    const emp2Id = empresaRepo.create({
      nombre: 'Sucursal Oeste',
      razon_social: 'Sucursal Oeste SRL',
      cuit: '30755555556',
      condicion_iva: 'responsable_inscripto',
      activa: 1,
    });

    let shouldFail = false;
    const sentPayloads = [];
    const mockAdapterFactory = () => ({
      async enviar(data, imp) {
        if (shouldFail) throw new Error('Impresora offline');
        sentPayloads.push({ data: String(data), impId: imp.id, destino: imp.destino });
        return { sent: true, bytes: Buffer.byteLength(String(data)) };
      },
    });

    const spool = new PrintSpoolService({ adapterFactory: mockAdapterFactory });

    const imp1 = spool.saveImpresora({
      nombre: 'Zebra Depósito',
      rol: ROLES_IMPRESORA.ETIQUETA,
      lenguaje: LENGUAJES_IMPRESION.ZPL,
      driver: DRIVERS_IMPRESORA.TCP_IP,
      destino: '192.168.1.50:9100',
      es_default: 1,
    });
    assert.equal(imp1.es_default, true);

    runWithEmpresa(emp2Id, () => {
      assert.equal(spool.listImpresoras().length, 0);
    });

    const pltId = prodSvc.createPlantilla({
      nombre: 'Guante Moto',
      codigo: 'GUA-M',
      tipo: TIPOS_PRODUCTO.ALMACENABLE,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    productoRepo.update(prod.id, { sku: 'GUA-M-L' });

    // 1) Impresión exitosa
    const okRes = await spool.imprimirEtiquetas({
      entidad: 'producto',
      ids: [prod.id],
      copias: 2,
    });
    assert.equal(okRes.job.estado, ESTADOS_PRINT_JOB.COMPLETADO);
    assert.equal(sentPayloads.length, 1);
    assert.ok(sentPayloads[0].data.includes('^XA'));
    assert.ok(sentPayloads[0].data.includes('GUA-M-L'));

    // 2) Falla de transporte -> Error + reintento exitoso
    shouldFail = true;
    const errRes = await spool.imprimirEtiquetas({
      impresora_id: imp1.id,
      entidad: 'producto',
      ids: [prod.id],
      copias: 1,
    });
    assert.equal(errRes.job.estado, ESTADOS_PRINT_JOB.ERROR);
    assert.equal(errRes.job.reintentos, 1);
    assert.match(errRes.job.error_msg, /offline/i);

    shouldFail = false;
    const retryRes = await spool.reintentarTrabajo(errRes.job.id);
    assert.equal(retryRes.job.estado, ESTADOS_PRINT_JOB.COMPLETADO);
    assert.equal(sentPayloads.length, 2);

    // 3) Cancelación de trabajo pendiente
    const pendingJob = spool.encolarTrabajo({
      impresora_id: imp1.id,
      payload_raw: '^XA^XZ',
    });
    const cancelled = spool.cancelarTrabajo(pendingJob.id);
    assert.equal(cancelled.estado, ESTADOS_PRINT_JOB.CANCELADO);

    // StateMachine bloquea reintento sobre trabajo completado
    await assert.rejects(
      () => spool.reintentarTrabajo(retryRes.job.id),
      /Transición inválida/i,
    );
  });
});

test('Spool: impresión de ticket de venta en ESC_POS y PDF ticket80', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoRepo.create({
      nombre: 'Consumidor Final',
      tipo: 'persona',
      condicion_iva: 'consumidor_final',
      es_cliente: 1,
    });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Aceite 10W40',
      codigo: 'ACE-1040',
      tipo: TIPOS_PRODUCTO.ALMACENABLE,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();

    const ventaId = ventaSvc.createVenta({
      contacto_id: cliId,
      caracter: CARACTERES_DOCUMENTO.INTERNO,
      tipo_comprobante: 'FX',
      estado: ESTADOS_VENTA.CONFIRMADA,
      lineas: [{ producto_id: prod.id, cantidad: 2, udm: 'unidades', precio_unitario: 4500 }],
    });

    const sentEscPos = [];
    const spool = new PrintSpoolService({
      adapterFactory: () => ({
        async enviar(data) {
          sentEscPos.push(String(data));
          return { sent: true };
        },
      }),
    });

    // Sin impresora de ticket -> genera PDF ticket80 para navegador; el job NO se marca
    // Completado (nada salió a hardware): queda en Error con el mensaje legible.
    const pdfRes = await spool.imprimirTicketVenta(ventaId);
    assert.equal(pdfRes.lenguaje, LENGUAJES_IMPRESION.PDF);
    assert.equal(pdfRes.job.estado, ESTADOS_PRINT_JOB.ERROR);
    assert.ok(String(pdfRes.job.error_msg).includes('Sin impresora'));
    assert.ok(Buffer.isBuffer(pdfRes.pdf_buffer));
    assert.equal(pdfRes.pdf_buffer.subarray(0, 5).toString('ascii'), '%PDF-');

    // Con impresora térmica ESC_POS -> envía comandos ESC/POS
    spool.saveImpresora({
      nombre: 'Epson TM-T20',
      rol: ROLES_IMPRESORA.TICKET,
      lenguaje: LENGUAJES_IMPRESION.ESC_POS,
      driver: DRIVERS_IMPRESORA.TCP_IP,
      destino: '192.168.1.90:9100',
      es_default: 1,
    });
    const escRes = await spool.imprimirTicketVenta(ventaId);
    assert.equal(escRes.lenguaje, LENGUAJES_IMPRESION.ESC_POS);
    assert.equal(escRes.job.estado, ESTADOS_PRINT_JOB.COMPLETADO);
    assert.equal(sentEscPos.length, 1);
    assert.ok(sentEscPos[0].includes('TOTAL: $9000.00'));
  });
});
