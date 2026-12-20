import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as posSvc from '../src/modules/pos/services/posService.js';
import { defaultComisionService } from '../src/modules/ventas/services/comisionService.js';
import { getMargenConsolidado } from '../src/modules/tesoreria/services/margenConsolidadoService.js';
import { specVenta } from '../src/modules/ventas/print/ventaDeclarativo.js';
import { specRemito } from '../src/modules/inventario/print/remitoDeclarativo.js';

const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });

function crearProducto(codigo) {
  const res = prodSvc.createPlantilla({
    nombre: `Prod ${codigo}`, codigo, tipo: 'almacenable', se_vende: true, se_compra: true, costo: 100, precio: 1000, udm: 'unidades',
  });
  const pltId = typeof res === 'object' ? (res.id ?? res.plantilla_id) : res;
  return productoRepo.query().where('plantilla_id', pltId).get();
}

test('createVenta persiste vendedor/comisionista y hereda los defaults del contacto', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_vend', nombre: 'Admin Vend', password: 'Password123!' });
    const comisionistaId = contactoSvc.createContacto({ nombre: 'Comisionista Externo', es_proveedor: 1 });
    const clienteId = contactoSvc.createContacto({
      nombre: 'Cliente Con Vendedor', es_cliente: 1,
      vendedor_usuario_id: admin.user.id, comisionista_contacto_id: comisionistaId,
    });
    const prod = crearProducto('VND-01');

    // Hereda del contacto sin venir explícito.
    const v1 = ventaSvc.createVenta({
      contacto_id: clienteId, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Borrador',
      lineas: [{ producto_id: prod.id, cantidad: 1, udm: 'unidades', precio_unitario: 1000, alicuota_iva: 21 }],
    }, admin.user);
    const det1 = ventaSvc.getVentaById(v1);
    assert.equal(Number(det1.venta.vendedor_usuario_id), Number(admin.user.id));
    assert.equal(Number(det1.venta.comisionista_contacto_id), Number(comisionistaId));
    assert.ok(det1.venta.vendedor_nombre, 'nombre de vendedor resuelto en el detalle');

    // Explícito en el payload, y vendedor inexistente se rechaza.
    const otroUsuarioId = authSvc.createUsuario({ username: 'vendedor2', nombre: 'Vendedor Dos', password: 'Password123!' });
    const v2 = ventaSvc.createVenta({
      contacto_id: clienteId, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Borrador',
      vendedor_usuario_id: otroUsuarioId,
      lineas: [{ producto_id: prod.id, cantidad: 1, udm: 'unidades', precio_unitario: 1000, alicuota_iva: 21 }],
    }, admin.user);
    assert.equal(Number(ventaRepo.findById(v2).vendedor_usuario_id), Number(otroUsuarioId));
    assert.throws(() => ventaSvc.createVenta({
      contacto_id: clienteId, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Borrador',
      vendedor_usuario_id: 999999,
      lineas: [{ producto_id: prod.id, cantidad: 1, udm: 'unidades', precio_unitario: 1000, alicuota_iva: 21 }],
    }, admin.user), /no existe/);
  });
});

test('POS asigna el usuario de sesión como vendedor por defecto', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_posvend', nombre: 'Admin PosVend', password: 'Password123!' });
    const cajaId = cuentaRepo.create({ nombre: 'Caja Vendedor', tipo: 'caja', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-VND', nombre: 'Local Vendedor', tipo: 'interna' });
    const prod = crearProducto('VND-02');
    opStockSvc.createOperacionStock({
      tipo: 'ingreso', ubicacion_destino_id: ubiId, estado: 'Confirmado', fecha: '2026-12-05',
      lineas: [{ producto_id: prod.id, cantidad: 5, udm: 'unidades', costo_unitario: 100 }],
    });
    const sesion = posSvc.abrirSesionPos({ cuenta_id: cajaId, ubicacion_id: ubiId, saldo_inicial: 0 }, admin.user);
    const res = await posSvc.procesarVentaPos({
      caja_sesion_id: sesion.id, fecha: '2026-12-20',
      lineas: [{ producto_id: prod.id, cantidad: 1, udm: 'unidades', precio_unitario: 1000, alicuota_iva: 21 }],
      pagos: [{ cuenta_id: cajaId, metodo: 'Efectivo', monto: 1000 }],
    }, admin.user);
    assert.equal(Number(ventaRepo.findById(res.venta_id).vendedor_usuario_id), Number(admin.user.id));
  });
});

test('Specs declarativos: venta y remito incluyen vendedor/comisionista', () => {
  const specV = specVenta({
    venta: {
      numero: 'FX-1', fecha: '2026-12-20', total: 100, tipo_comprobante: 'FX', caracter: 'interno',
      clase_documento: 'factura', estado: 'Confirmada',
      cliente_nombre: 'Cliente X', vendedor_nombre: 'Ana Vendedora', comisionista_nombre: 'Carlos Exterior',
    },
    lineas: [{ descripcion: 'Prod', cantidad: 1, precio_unitario: 100, subtotal: 100, alicuota_iva: 21 }],
    impuestos: [],
  }, {});
  assert.ok(specV.contraparte.datos.includes('Vendedor: Ana Vendedora'));
  assert.ok(specV.contraparte.datos.includes('Comisionista: Carlos Exterior'));

  const specR = specRemito({
    operacion: {
      numero: 'REM-1', tipo: 'entrega', fecha: '2026-12-20', contacto_nombre: 'Cliente X',
      vendedor_nombre: 'Ana Vendedora', comisionista_nombre: 'Carlos Exterior',
    },
    lineas: [{ descripcion: 'Prod', cantidad: 2 }],
  }, {});
  const textos = JSON.stringify(specR.bloques);
  assert.ok(textos.includes('Ana Vendedora'));
  assert.ok(textos.includes('Carlos Exterior'));
});

test('Margen por vendedor y liquidación a proveedor sin contrato advierte pero no bloquea', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_margenv', nombre: 'Admin Margen V', password: 'Password123!' });
    const comisionistaId = contactoSvc.createContacto({ nombre: 'Comisionista Sin Contrato', es_proveedor: 1 });
    const clienteId = contactoSvc.createContacto({ nombre: 'Cliente Margen', es_cliente: 1 });
    const prod = crearProducto('VND-03');
    const ventaId = ventaSvc.createVenta({
      contacto_id: clienteId, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Confirmada',
      vendedor_usuario_id: admin.user.id, comisionista_contacto_id: comisionistaId,
      lineas: [{ producto_id: prod.id, cantidad: 2, udm: 'unidades', precio_unitario: 1000, alicuota_iva: 21 }],
    }, admin.user);

    const margen = getMargenConsolidado({ agrupar: 'vendedor' });
    assert.equal(margen.agrupar, 'vendedor');
    assert.ok(margen.filas.some((f) => f.vendedor_nombre === admin.user.nombre), JSON.stringify(margen.filas));

    const plan = defaultComisionService.savePlan({ nombre: 'Plan Test', porcentaje_default: 10, activo: 1 }, admin.user);
    const mov = defaultComisionService.calcularComisionParaVenta(ventaId, { plan_id: plan.id }, admin.user);
    assert.ok(mov?.id);
    const liq = defaultComisionService.liquidarComisiones({ ids: [mov.id], destino: 'proveedor', periodo: '2026-12', fecha: '2026-12-20' }, admin.user);
    assert.equal(liq.destino, 'proveedor');
    assert.ok((liq.advertencias || []).some((a) => a.includes('contrato de comisión')), JSON.stringify(liq.advertencias));
    assert.ok(liq.liquidaciones.length === 1, 'la liquidación no se bloquea');
  });
});
