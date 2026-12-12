import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { initDb, runWithDatabase, closeConnection, getDbPath } from '../src/db.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import {
  BASES_CALCULO_COMISION,
  BASES_IMPONIBLE_COMISION,
  ESTADOS_COMISION,
  ESTADOS_VENTA,
  CLASES_DOCUMENTO,
  TIPOS_PRODUCTO,
} from '../src/core/stateMachine.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as nominaSvc from '../src/modules/rrhh/services/nominaService.js';
import { domainBus } from '../src/core/eventBus.js';
import { registerDomainSubscribers } from '../src/modules/domainEvents.js';
import { defaultComisionService } from '../src/modules/ventas/services/comisionService.js';
import { createCobro, anularCobro } from '../src/modules/tesoreria/services/tesoreriaService.js';
import { updateVenta } from '../src/modules/ventas/services/ventaService.js';

const usuarioRepo = new BaseRepository({ model: MODELS.usuarios });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const ventaLineaRepo = new BaseRepository({ model: MODELS.venta_lineas });
const productoRepo = new BaseRepository({ model: MODELS.productos });

async function withIsolatedDb(fn) {
  const dbName = `test_comisiones_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  initDb(dbName);
  try {
    return await runWithDatabase(dbName, () => fn());
  } finally {
    closeConnection(dbName);
    const dbPath = getDbPath(dbName);
    for (const suf of ['', '-wal', '-shm']) {
      if (fs.existsSync(dbPath + suf)) fs.unlinkSync(dbPath + suf);
    }
  }
}

test('Comisiones Fase 5: vínculo unificado Contacto <-> Usuario <-> Empleado, cálculo por regla, NC y liquidación dual', async () => {
  await withIsolatedDb(() => {
    const usrId = usuarioRepo.create({
      username: 'vendedor1',
      nombre: 'Lucas Vendedor',
      email: 'lucas@example.com',
      password_hash: 'hash_demo',
    });
    const empId = nominaSvc.createEmpleado({
      legajo: 'VEND-01',
      nombre: 'Lucas',
      apellido: 'Vendedor',
      sueldo_basico: 500000,
    });

    const ctoVinculado = defaultComisionService.vincularOCrearContacto({
      usuario_id: usrId,
      empleado_id: empId,
    });
    assert.ok(ctoVinculado.id > 0);
    const usrPost = usuarioRepo.findById(usrId);
    const empPost = nominaSvc.getEmpleadoDetalle(empId).empleado;
    assert.equal(usrPost.contacto_id, ctoVinculado.id);
    assert.equal(empPost.contacto_id, ctoVinculado.id);
    assert.equal(empPost.usuario_id, usrId);

    // Plan + regla por producto (10% sobre neto)
    const plan = defaultComisionService.savePlan({
      nombre: 'Plan General',
      base_calculo: BASES_CALCULO_COMISION.VENTA_CONFIRMADA,
      base_imponible: BASES_IMPONIBLE_COMISION.NETO_SIN_IVA,
      porcentaje_default: 5,
    });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Campera Cuero',
      codigo: 'CAM-01',
      tipo: TIPOS_PRODUCTO.ALMACENABLE,
      udm: 'unidades',
    });
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    defaultComisionService.saveRegla({
      plan_id: plan.id,
      producto_id: prod.id,
      porcentaje: 10,
      prioridad: 1,
    });

    // Cliente con vendedor asignado por defecto
    const clienteId = contactoRepo.create({
      nombre: 'Cliente de Lucas',
      es_cliente: 1,
      vendedor_usuario_id: usrId,
    });

    const ventaId = ventaRepo.create({
      numero: 'FA-0001-00000100',
      fecha: '2026-12-05',
      contacto_id: clienteId,
      estado: ESTADOS_VENTA.CONFIRMADA,
      neto: 100000,
      iva_monto: 21000,
      total: 121000,
    });
    ventaLineaRepo.create({
      venta_id: ventaId,
      producto_id: prod.id,
      descripcion: 'Campera Cuero',
      cantidad: 1,
      precio_unitario: 100000,
      alicuota_iva: 21,
      subtotal: 100000,
    });

    const mov1 = defaultComisionService.calcularComisionParaVenta(ventaId, { plan_id: plan.id });
    assert.equal(mov1.vendedor_usuario_id, usrId);
    assert.equal(mov1.base_monto, 100000);
    assert.equal(mov1.importe_comision, 10000);

    // Idempotencia
    const movDup = defaultComisionService.calcularComisionParaVenta(ventaId, { plan_id: plan.id });
    assert.equal(movDup.id, mov1.id);

    // Nota de crédito revierte comisión
    const ncId = ventaRepo.create({
      numero: 'NC-0001-00000001',
      clase_documento: CLASES_DOCUMENTO.NOTA_CREDITO,
      comprobante_origen_id: ventaId,
      fecha: '2026-12-05',
      contacto_id: clienteId,
      estado: ESTADOS_VENTA.CONFIRMADA,
      neto: 100000,
      iva_monto: 21000,
      total: 121000,
    });
    const movNc = defaultComisionService.calcularComisionParaVenta(ncId, { plan_id: plan.id });
    assert.equal(movNc.importe_comision, -5000);

    // Liquidación a Nómina
    const liqNomina = defaultComisionService.liquidarComisiones({
      ids: [mov1.id],
      destino: 'nomina',
      periodo: '2026-12',
    });
    assert.equal(liqNomina.liquidaciones.length, 1);
    assert.equal(liqNomina.liquidaciones[0].total, 10000);
    const movLiq = defaultComisionService.movRepo.findById(mov1.id);
    assert.equal(movLiq.estado, ESTADOS_COMISION.LIQUIDADA);
    assert.ok(movLiq.nomina_entrada_id > 0);

    // Comisionista externo => liquidación a Proveedor
    const comisionistaId = contactoRepo.create({ nombre: 'Agente Externo', es_proveedor: 1 });
    const ventaExtId = ventaRepo.create({
      numero: 'FA-0001-00000101',
      fecha: '2026-12-05',
      contacto_id: clienteId,
      comisionista_contacto_id: comisionistaId,
      vendedor_usuario_id: null,
      estado: ESTADOS_VENTA.CONFIRMADA,
      neto: 200000,
      total: 200000,
    });
    const movExt = defaultComisionService.calcularComisionParaVenta(ventaExtId, { plan_id: plan.id });
    const liqProv = defaultComisionService.liquidarComisiones({
      ids: [movExt.id],
      destino: 'proveedor',
      periodo: '2026-12',
    });
    assert.equal(liqProv.liquidaciones[0].contacto_id, comisionistaId);
    const movExtPost = defaultComisionService.movRepo.findById(movExt.id);
    assert.equal(movExtPost.estado, ESTADOS_COMISION.LIQUIDADA);
    assert.ok(movExtPost.compra_id > 0);
  });
});

test('Comisiones Fase 5: disparo automático en domainEvents al confirmar venta', async () => {
  await withIsolatedDb(() => {
    registerDomainSubscribers();
    const usrId = usuarioRepo.create({
      username: 'vend_auto',
      nombre: 'Auto Vendedor',
      password_hash: 'hash_auto',
    });
    const clienteId = contactoRepo.create({
      nombre: 'Cliente Auto',
      es_cliente: 1,
      vendedor_usuario_id: usrId,
    });
    defaultComisionService.savePlan({
      nombre: 'Plan Automático',
      base_calculo: BASES_CALCULO_COMISION.VENTA_CONFIRMADA,
      base_imponible: BASES_IMPONIBLE_COMISION.NETO_SIN_IVA,
      porcentaje_default: 6,
      activo: 1,
    });
    const ventaId = ventaRepo.create({
      numero: 'FA-0001-00000999',
      fecha: '2026-12-05',
      contacto_id: clienteId,
      estado: ESTADOS_VENTA.CONFIRMADA,
      neto: 50000,
      total: 50000,
    });
    domainBus.emit('venta.confirmada', {
      venta: ventaRepo.findById(ventaId),
      lineas: [],
      impuestos: [],
      diarioId: null,
      user: { id: usrId },
    });
    const movs = defaultComisionService.listMovimientos({ vendedor_usuario_id: usrId });
    assert.equal(movs.length, 1);
    assert.equal(movs[0].importe_comision, 3000);
  });
});

test('Comisiones: plan base venta_cobrada se dispara al crear el cobro y se revierte al anularlo', async () => {
  await withIsolatedDb(() => {
    registerDomainSubscribers();
    const usrId = usuarioRepo.create({
      username: 'vend_cobro',
      nombre: 'Vendedor Cobro',
      password_hash: 'hash_cobro',
    });
    const clienteId = contactoRepo.create({
      nombre: 'Cliente Cobro',
      es_cliente: 1,
      vendedor_usuario_id: usrId,
    });
    defaultComisionService.savePlan({
      nombre: 'Plan Al Cobro',
      base_calculo: BASES_CALCULO_COMISION.VENTA_COBRADA,
      base_imponible: BASES_IMPONIBLE_COMISION.NETO_SIN_IVA,
      porcentaje_default: 10,
      activo: 1,
    });
    const ventaId = ventaRepo.create({
      numero: 'FA-0001-00000998',
      fecha: '2026-12-05',
      contacto_id: clienteId,
      estado: ESTADOS_VENTA.CONFIRMADA,
      neto: 50000,
      total: 50000,
    });

    // Sin cobro todavía: ningún movimiento (la base es cobrada, no confirmada).
    assert.equal(defaultComisionService.listMovimientos({ vendedor_usuario_id: usrId }).length, 0);

    const cuentaBanco = new BaseRepository({ model: MODELS.cuentas }).query().where('tipo', 'banco').get()
      || new BaseRepository({ model: MODELS.cuentas }).query().get();
    assert.ok(cuentaBanco?.id);

    const cobroId = createCobro({
      fecha: '2026-12-06',
      cuenta_id: cuentaBanco.id,
      contacto_id: clienteId,
      venta_id: ventaId,
      monto: 50000,
      metodo: 'Transferencia',
    });
    assert.ok(cobroId > 0);

    const movs = defaultComisionService.listMovimientos({ vendedor_usuario_id: usrId });
    assert.equal(movs.length, 1);
    assert.equal(movs[0].importe_comision, 5000);
    assert.equal(movs[0].cobro_id, cobroId);

    // Al anular el cobro, la comisión se anula sola.
    anularCobro(cobroId);
    const movPost = defaultComisionService.movRepo.findById(movs[0].id);
    assert.equal(movPost.estado, ESTADOS_COMISION.ANULADA);
  });
});

test('Comisiones: anular la venta revierte el movimiento pendiente', async () => {
  await withIsolatedDb(() => {
    registerDomainSubscribers();
    const usrId = usuarioRepo.create({
      username: 'vend_anula',
      nombre: 'Vendedor Anula',
      password_hash: 'hash_anula',
    });
    const clienteId = contactoRepo.create({
      nombre: 'Cliente Anula',
      es_cliente: 1,
      vendedor_usuario_id: usrId,
    });
    defaultComisionService.savePlan({
      nombre: 'Plan Confirmada Anula',
      base_calculo: BASES_CALCULO_COMISION.VENTA_CONFIRMADA,
      base_imponible: BASES_IMPONIBLE_COMISION.NETO_SIN_IVA,
      porcentaje_default: 6,
      activo: 1,
    });
    const ventaId = ventaRepo.create({
      numero: 'FA-0001-00000997',
      fecha: '2026-12-05',
      contacto_id: clienteId,
      estado: ESTADOS_VENTA.CONFIRMADA,
      neto: 50000,
      total: 50000,
    });
    domainBus.emit('venta.confirmada', {
      venta: ventaRepo.findById(ventaId),
      lineas: [],
      impuestos: [],
      diarioId: null,
      user: { id: usrId },
    });
    const movs = defaultComisionService.listMovimientos({ vendedor_usuario_id: usrId });
    assert.equal(movs.length, 1);
    assert.equal(movs[0].estado, ESTADOS_COMISION.PENDIENTE);

    updateVenta(ventaId, { estado: ESTADOS_VENTA.ANULADA });
    const movPost = defaultComisionService.movRepo.findById(movs[0].id);
    assert.equal(movPost.estado, ESTADOS_COMISION.ANULADA);
  });
});
