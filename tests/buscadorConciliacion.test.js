import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import { createPlantilla } from '../src/modules/inventario/services/productoService.js';
import { createVenta } from '../src/modules/ventas/services/ventaService.js';
import { createCobro } from '../src/modules/tesoreria/services/tesoreriaService.js';
import { buscarGlobal } from '../src/modules/base/services/buscadorService.js';
import { ConciliacionBancariaService, parseCsvExtracto } from '../src/modules/tesoreria/services/conciliacionBancariaService.js';

const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const productoRepo = new BaseRepository({ model: MODELS.productos });

test('Buscador global: multi-entidad, filtro por permisos ACL, q<2 vacío y aislamiento por empresa', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_buscar', nombre: 'Admin Buscar', password: 'Password123!' });
    const clienteId = contactoSvc.createContacto({ nombre: 'Widget Cliente SA', es_cliente: 1, cuit: '30-71111111-1' });
    const pltRes = createPlantilla({ nombre: 'Widget Producto', codigo: 'WID-01', tipo: 'almacenable', se_vende: true, costo: 100, precio: 1000, udm: 'unidades' });
    const pltId = typeof pltRes === 'object' ? (pltRes.id ?? pltRes.plantilla_id) : pltRes;
    const prod = productoRepo.query().where('plantilla_id', pltId).get();
    const ventaId = createVenta({
      contacto_id: clienteId, caracter: 'interno', tipo_comprobante: 'FX', estado: 'Confirmada',
      observaciones: 'Venta Widget especial',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 1000, alicuota_iva: 0 }],
    }, admin.user);

    // q menor a 2 caracteres: vacío.
    assert.deepEqual(buscarGlobal({ q: 'W', user: admin.user }).resultados, []);

    // Usuario con solo contactos.ver: no ve ventas ni productos.
    const soloContactos = { id: 99, es_admin: false, permisos: ['contactos.ver'] };
    const reslimitado = buscarGlobal({ q: 'Widget', user: soloContactos });
    assert.ok(reslimitado.resultados.length >= 1);
    assert.ok(reslimitado.resultados.every((r) => r.tipo === 'contacto'), 'sin permiso ACL no se filtran otras entidades');

    // Admin: encuentra contacto, producto y venta con el formato unificado.
    const resAdmin = buscarGlobal({ q: 'Widget', user: admin.user });
    const tipos = new Set(resAdmin.resultados.map((r) => r.tipo));
    assert.ok(tipos.has('contacto') && tipos.has('producto') && tipos.has('venta'), `tipos: ${[...tipos].join(',')}`);
    const itemVenta = resAdmin.resultados.find((r) => r.tipo === 'venta');
    assert.equal(itemVenta.id, ventaId);
    assert.equal(itemVenta.ruta_ui, `/ventas/${ventaId}`);
    assert.ok(itemVenta.titulo.startsWith('Venta '));

    // Aislamiento: en otra empresa no aparecen las ventas de la primera.
    const otraId = empresaRepo.create({ razon_social: 'Otra Buscar SA' });
    const enOtra = await runWithEmpresa(otraId, async () => buscarGlobal({ q: 'Widget', user: admin.user }));
    assert.equal(enOtra.resultados.filter((r) => r.tipo === 'venta').length, 0);
  });
});

test('Conciliación bancaria: CSV con ; y ,, dedupe, match exacto ±5 días y ciclo conciliar/desconciliar', async () => {
  await withIsolatedDb(async () => {
    const admin = authSvc.setupInitialAdmin({ username: 'admin_conc', nombre: 'Admin Conciliación', password: 'Password123!' });
    const clienteId = contactoSvc.createContacto({ nombre: 'Cliente Conciliación SA', es_cliente: 1 });
    const cuentaId = new BaseRepository({ model: MODELS.cuentas }).create({
      nombre: 'Banco Conciliación Test', tipo: 'banco', activa: 1,
    });

    const svc = new ConciliacionBancariaService();

    // Parser: separador ;, formato AR y encabezado.
    const csvSemi = 'fecha;concepto;referencia;monto\n05/12/2026;Cobro cliente;REF-001;1.234,56';
    const parsedSemi = parseCsvExtracto(csvSemi);
    assert.equal(parsedSemi.length, 1);
    assert.equal(parsedSemi[0].monto, 1234.56);
    assert.equal(parsedSemi[0].fecha, '2026-12-05');
    // Parser: separador , sin encabezado, debe/haber.
    const parsedComa = parseCsvExtracto('2026-12-06,Transferencia recibida,REF-002,500.00\n2026-12-07,Pago proveedor,,300.00,100.00');
    assert.equal(parsedComa.length, 2);
    assert.equal(parsedComa[0].monto, 500);

    // Importación + deduplicación al reimportar.
    const imp1 = svc.importarDesdeCsv(cuentaId, csvSemi);
    assert.equal(imp1.imported, 1);
    const imp2 = svc.importarDesdeCsv(cuentaId, csvSemi);
    assert.equal(imp2.imported, 0);
    assert.equal(imp2.duplicados, 1);

    // Cobro del sistema a 2 días del extracto, mismo monto exacto.
    const cobroId = createCobro({
      fecha: '2026-12-07', cuenta_id: cuentaId, contacto_id: clienteId,
      monto: 1234.56, metodo: 'Transferencia', concepto: 'Cobro cliente',
    }, admin.user);

    const matches = svc.sugerirMatches(cuentaId);
    assert.equal(matches.length, 1);
    assert.ok(matches[0].sugerencias.length >= 1, 'hay sugerencia automática');
    assert.equal(matches[0].sugerencias[0].entidad_tipo, 'cobro');
    assert.equal(Number(matches[0].sugerencias[0].entidad_id), Number(cobroId));

    const lineaId = matches[0].linea.id;
    svc.conciliarLinea(lineaId, { movimiento_tipo: 'cobro', movimiento_id: cobroId });
    let listado = svc.listConciliacion(cuentaId);
    assert.equal(listado.lineas.find((l) => l.id === lineaId).estado, 'conciliado');

    svc.desconciliarLinea(lineaId);
    listado = svc.listConciliacion(cuentaId);
    assert.equal(listado.lineas.find((l) => l.id === lineaId).estado, 'pendiente');

    svc.ignorarLinea(lineaId);
    listado = svc.listConciliacion(cuentaId);
    assert.equal(listado.lineas.find((l) => l.id === lineaId).estado, 'ignorado');
  });
});
