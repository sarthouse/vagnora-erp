import test from 'node:test';
import assert from 'node:assert/strict';

import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { withIsolatedDb } from './helpers/isolatedDb.js';
import { registerDomainSubscribers } from '../src/modules/domainEvents.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as recetaSvc from '../src/modules/mrp/services/recetaService.js';
import * as configSvc from '../src/modules/base/services/configService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as compraSvc from '../src/modules/compras/services/compraService.js';
import { ProduccionService } from '../src/modules/mrp/services/produccionService.js';
import { resumenStockTallerEtapa } from '../src/modules/mrp/services/produccionStockHelper.js';

const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const quantRepo = new BaseRepository({ table: 'stock_quants' });
const tareaRepo = new BaseRepository({ model: MODELS.tareas });

function saldoEn(ubicacionId, productoId) {
  return Number(quantRepo.query()
    .where('ubicacion_id', ubicacionId)
    .where('producto_id', productoId)
    .sum('cantidad') || 0);
}

test('Facón: ubicación por taller, remito por etapa, envío, devolución, aviso del portal y recepción con tarifa snapshot', async () => {
  registerDomainSubscribers();
  await withIsolatedDb(() => {
    const produccion = new ProduccionService();
    const tallerId = contactoSvc.createContacto({ nombre: 'Taller Facón SA', es_taller: true, es_proveedor: true });
    const otroTallerId = contactoSvc.createContacto({ nombre: 'Otro Taller SA', es_taller: true, es_proveedor: true });
    const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    const ctaManoObra = planCuentaRepo.query().where('codigo', '5.1.02').where('activo', 1).get();
    assert.ok(ctaManoObra);

    const etapaCfgId = configSvc.createEtapa({
      nombre: 'Aparado facón test',
      descripcion: 'Costura externa',
      orden: 90,
      dias_estimados: 2,
      costo_unidad: 100,
      taller_id: tallerId,
      plan_cuenta_id: ctaManoObra.id,
    });
    produccion.createTarifaTaller({
      taller_id: tallerId,
      etapa_id: etapaCfgId,
      precio_unidad: 150,
      vigencia_desde: '2026-01',
      vigencia_hasta: '',
    });

    const insumoPltId = prodSvc.createPlantilla({
      nombre: 'Cuero facón test',
      tipo: 'almacenable',
      udm: 'unidades',
      se_compra: true,
      se_fabrica: false,
      precio: 500,
    });
    const insumoProd = prodSvc.listProductos({ plantilla_id: insumoPltId })[0];
    const depCentral = ubicacionRepo.query().where('codigo', 'DEP-CENTRAL').get();
    opStockSvc.createOperacionStock({
      fecha: '2026-11-16',
      tipo: 'recepcion',
      ubicacion_destino_id: depCentral.id,
      estado: 'Confirmado',
      motivo: 'Stock inicial facón',
      lineas: [{ producto_id: insumoProd.id, cantidad: 20 }],
    });

    const modPltId = prodSvc.createPlantilla({
      nombre: 'Zapato facón test',
      se_fabrica: true,
      udm: 'pares',
      atributos: { Talle: ['40'] },
    });
    const modProd = prodSvc.listProductos({ plantilla_id: modPltId })[0];
    const recId = recetaSvc.createReceta({ plantilla_id: modPltId, nombre: 'Receta facón', activa: true });
    const recDet = recetaSvc.getRecetaById(recId);
    const recEtapa = recDet.etapas.find(e => e.nombre === 'Aparado facón test');
    assert.ok(recEtapa, 'la receta clona la etapa de configuración con su taller');
    assert.equal(recEtapa.taller_id, tallerId);
    recetaSvc.addRecetaLinea(recId, {
      producto_id: insumoProd.id,
      coeficiente: 1,
      udm_receta: 'unidades',
      receta_etapa_id: recEtapa.id,
    });

    const ordenId = produccion.createOrden({
      plantilla_id: modPltId,
      receta_id: recId,
      fecha_inicio: '2026-11-16',
      lineas: [{ producto_id: modProd.id, cantidad: 4 }],
    });

    // Ubicación automática del taller y tarifa snapshot (150 acordada > 100 de la etapa).
    const ubicTaller = ubicacionRepo.query().where('codigo', `TALLER-${tallerId}`).get();
    assert.ok(ubicTaller, 'se crea la ubicación propia del taller');
    assert.equal(ubicTaller.tipo, 'interna');

    let det = produccion.getOrdenDetalle(ordenId);
    const etapa = det.etapas.find(e => e.nombre === 'Aparado facón test');
    assert.ok(etapa);
    assert.equal(Number(etapa.tarifa_unidad), 150);
    assert.equal(Number(etapa.costo_estimado), 600);

    // Remito en Borrador por etapa, hacia la ubicación del taller.
    const remito = opStockSvc.operacionStockRepo.query()
      .where('orden_etapa_id', etapa.id)
      .where('tipo', 'remito_taller')
      .get();
    assert.ok(remito);
    assert.equal(remito.estado, 'Borrador');
    assert.equal(Number(remito.contacto_id), Number(tallerId));
    assert.equal(Number(remito.ubicacion_destino_id), Number(ubicTaller.id));

    // Envío confirmado: el stock sale de DEP-CENTRAL a la ubicación del taller.
    produccion.confirmarEnvioEtapa(etapa.id, {});
    assert.equal(saldoEn(depCentral.id, insumoProd.id), 16);
    assert.equal(saldoEn(ubicTaller.id, insumoProd.id), 4);
    assert.equal(resumenStockTallerEtapa(etapa.id)[0].saldo, 4);

    // Devolución de remanente: 1 unidad vuelve a DEP-CENTRAL.
    produccion.devolverRemanenteEtapa(etapa.id, {
      lineas: [{ producto_id: insumoProd.id, cantidad: 1, udm: 'unidades' }],
    });
    assert.equal(saldoEn(depCentral.id, insumoProd.id), 17);
    assert.equal(saldoEn(ubicTaller.id, insumoProd.id), 3);
    assert.equal(resumenStockTallerEtapa(etapa.id)[0].saldo, 3);
    assert.throws(() => produccion.devolverRemanenteEtapa(etapa.id, {
      lineas: [{ producto_id: insumoProd.id, cantidad: 99, udm: 'unidades' }],
    }), /supera el saldo/);

    // Portal: el otro taller no ve ni avisa esta etapa; el propio sí.
    assert.equal(produccion.listEtapasPorTaller(otroTallerId).length, 0);
    assert.ok(produccion.listEtapasPorTaller(tallerId).some(e => Number(e.id) === Number(etapa.id)));
    assert.throws(() => produccion.avisarEtapaTaller({
      contactoId: otroTallerId,
      etapaId: etapa.id,
      b: { cantidad_presentada: 3 },
    }), /no pertenece/);

    produccion.updateOrdenEtapa(etapa.id, { estado: 'En Proceso' });
    produccion.avisarEtapaTaller({
      contactoId: tallerId,
      etapaId: etapa.id,
      b: { cantidad_presentada: 3, cantidad_merma: 0, cantidad_rechazada: 0 },
    });
    det = produccion.getOrdenDetalle(ordenId);
    const avisada = det.etapas.find(e => Number(e.id) === Number(etapa.id));
    assert.equal(avisada.estado, 'Terminada');
    assert.ok(
      tareaRepo.query().where('referencia_tipo', 'orden_produccion').where('referencia_id', ordenId).all()
        .some(t => /Recepcionar etapa/.test(t.titulo)),
      'el aviso crea la tarea de recepción',
    );

    // Recepción conforme: completa con tarifa snapshot (3 u. × $150) e imputa al taller.
    produccion.recepcionarEtapa(etapa.id, { cantidad_rechazada: 0 });
    det = produccion.getOrdenDetalle(ordenId);
    const recepcionada = det.etapas.find(e => Number(e.id) === Number(etapa.id));
    assert.equal(recepcionada.estado, 'Completada');
    assert.equal(Number(recepcionada.cantidad_producida), 3);
    assert.equal(Number(recepcionada.costo_real), 450);
    assert.ok(recepcionada.fecha_recepcion);
    assert.ok(recepcionada.compra_id, 'la recepción imputa la compra interna al taller');
    const compra = compraSvc.getCompraById(recepcionada.compra_id);
    assert.equal(compra.compra.total, 450);
    assert.equal(Number(compra.compra.contacto_id), Number(tallerId));

    // El consumo de la recepción salió del taller (3) y el resto de DEP-CENTRAL (1).
    assert.equal(saldoEn(ubicTaller.id, insumoProd.id), 0);
    assert.equal(saldoEn(depCentral.id, insumoProd.id), 16);
    assert.equal(resumenStockTallerEtapa(etapa.id)[0].saldo, 0);
  });
});
