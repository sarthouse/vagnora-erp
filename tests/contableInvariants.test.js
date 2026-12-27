import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { MODELS } from '../src/db/models.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import * as contactoSvc from '../src/modules/contactos/services/contactoService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as compraSvc from '../src/modules/compras/services/compraService.js';
import * as ventaSvc from '../src/modules/ventas/services/ventaService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as tesSvc from '../src/modules/tesoreria/services/tesoreriaService.js';
import { cerrarMes, reabrirMes, crearPresupuesto, compararPresupuesto, ejecutarCierreEjercicio, upsertCotizacion, previewRevaluoMe, ejecutarRevaluoMe } from '../src/modules/contabilidad/services/contabilidadAvanzadaService.js';
import { evaluarUmbralesOperativos } from '../src/modules/base/services/backupRestoreService.js';
import { defaultAsientoService } from '../src/modules/contabilidad/services/asientoService.js';
import * as configSvc from '../src/modules/base/services/configService.js';

/**
 * Invariantes contables (§25, P0): la partida doble y los saldos derivados
 * deben cuadrar entre sí sobre datos creados por los servicios reales.
 * Las lecturas van por BaseRepository/QueryBuilder (los agregados son
 * `select` del QB); no se usa SQL crudo contra la conexión.
 */
const centavos = (n) => Math.round(Number(n || 0) * 100);
const signoDe = (clase) => (clase === 'nota_credito' ? -1 : 1);

function saldoMayor(codigo) {
  const repoLineas = new BaseRepository({ model: MODELS.asiento_lineas });
  const fila = repoLineas.query('l')
    .select('COALESCE(SUM(l.debe - l.haber), 0) AS saldo')
    .innerJoin('asientos', 'a', 'a.id', 'l.asiento_id')
    .innerJoin('plan_cuentas', 'p', 'p.id', 'l.plan_cuenta_id')
    .where('p.codigo', codigo)
    .where('a.empresa_id', 1)
    .whereIn('a.estado', ['Confirmado', 'Revertido'])
    .get();
  return Number(fila?.saldo || 0);
}

test('Invariantes contables: Debe=Haber por asiento y por período, CxC, stock e IVA contra el mayor', async () => {
  await withIsolatedDb(async () => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Invariantes', es_proveedor: true, es_taller: true });
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Invariantes', es_cliente: true });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Invariantes', tipo: 'almacenable', categoria: 'Varios', udm: 'unidades',
      se_compra: true, se_fabrica: false, se_vende: true, precio: 1000,
    });
    const prod = prodSvc.listProductos({ plantilla_id: pltId })[0];

    const cmpFaId = compraSvc.createCompra({
      contacto_id: provId, fecha: '2026-11-14', caracter: 'fiscal', tipo_comprobante: 'FA-A',
      numero: '0001-00000900',
      lineas: [{ producto_id: prod.id, cantidad: 10, precio_unitario: 100, alicuota_iva: 21 }],
    });
    const cmpNcId = compraSvc.createCompra({
      contacto_id: provId, clase_documento: 'nota_credito', comprobante_origen_id: cmpFaId,
      fecha: '2026-11-14', caracter: 'fiscal', tipo_comprobante: 'NC-A', numero: '0001-00000901',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 100, alicuota_iva: 21 }],
    });
    const vtaFaId = ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-14', caracter: 'fiscal', tipo_comprobante: 'FA-B',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 1000, alicuota_iva: 21 }],
    });
    const vtaNcId = ventaSvc.createVenta({
      contacto_id: cliId, clase_documento: 'nota_credito', comprobante_origen_id: vtaFaId,
      fecha: '2026-11-14', caracter: 'fiscal', tipo_comprobante: 'NC-B',
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 1000, alicuota_iva: 21 }],
    });

    // Compra/venta automáticas crean su operación de stock en Borrador: se
    // confirman recepción(es) y entrega(s) para mover quants y Bienes de Cambio.
    const confirmarOpsDe = (referenciaTipo, referenciaId) => {
      const ops = opStockSvc.operacionStockRepo.query()
        .where('referencia_tipo', referenciaTipo)
        .where('referencia_id', referenciaId)
        .all();
      for (const op of ops) {
        if (op.estado === 'Borrador') opStockSvc.confirmarOperacionStock(op.id);
      }
    };
    confirmarOpsDe('compra', cmpFaId);
    confirmarOpsDe('compra', cmpNcId);
    confirmarOpsDe('venta', vtaFaId);
    confirmarOpsDe('venta', vtaNcId);

    const cuentaCaja = new BaseRepository({ model: MODELS.cuentas }).query().where('activa', 1).get()
      || new BaseRepository({ model: MODELS.cuentas }).query().get();
    assert.ok(cuentaCaja?.id, 'existe una cuenta de tesorería sembrada');
    tesSvc.createCobro({
      fecha: '2026-11-14',
      cuenta_id: cuentaCaja.id,
      metodo: 'Efectivo',
      monto: 1000,
      contacto_id: cliId,
      venta_id: vtaFaId,
      concepto: 'Cobro invariantes',
      estado: 'Confirmado',
    });

    const repoLineas = new BaseRepository({ model: MODELS.asiento_lineas });
    const repoVentas = new BaseRepository({ model: MODELS.ventas });
    const repoCompras = new BaseRepository({ model: MODELS.compras });
    const repoCobros = new BaseRepository({ model: MODELS.cobros });

    // 1) Ningún asiento confirmado/revertido descuadra.
    const porAsiento = repoLineas.query('l')
      .select('l.asiento_id', 'SUM(l.debe) AS debe', 'SUM(l.haber) AS haber')
      .innerJoin('asientos', 'a', 'a.id', 'l.asiento_id')
      .whereIn('a.estado', ['Confirmado', 'Revertido'])
      .groupBy('l.asiento_id')
      .all();
    const descuadrados = porAsiento.filter((r) => Math.abs(Number(r.debe) - Number(r.haber)) > 0.005);
    assert.equal(descuadrados.length, 0, `asientos descuadrados: ${JSON.stringify(descuadrados)}`);

    // 2) El período 2026-11 de la empresa cuadra en total.
    const periodo = repoLineas.query('l')
      .select('COALESCE(SUM(l.debe), 0) AS debe', 'COALESCE(SUM(l.haber), 0) AS haber')
      .innerJoin('asientos', 'a', 'a.id', 'l.asiento_id')
      .where('a.empresa_id', 1)
      .where('a.fecha', '>=', '2026-11-01')
      .where('a.fecha', '<=', '2026-11-30T23:59:59')
      .whereIn('a.estado', ['Confirmado', 'Revertido'])
      .get();
    assert.equal(centavos(periodo.debe), centavos(periodo.haber), 'Debe = Haber del período');

    // 3) CxC: mayor 1.1.03 == ventas netas confirmadas − cobros confirmados.
    // (El imputado de la factura incluye la NC aplicada; el crédito de caja
    // son solo los cobros, por eso se suman de la tabla cobros.)
    const ventas = repoVentas.query().whereIn('estado', ['Confirmada', 'Entregada']).all();
    const ventasNetas = ventas.reduce((s, v) => s + signoDe(v.clase_documento) * Number(v.total || 0), 0);
    const cobrado = repoCobros.query()
      .whereIn('venta_id', [vtaFaId, vtaNcId])
      .where('estado', 'Confirmado')
      .all()
      .reduce((s, c) => s + Number(c.monto || 0), 0);
    assert.equal(centavos(saldoMayor('1.1.03')), centavos(ventasNetas - cobrado), 'CxC: mayor = ventas netas − cobros');

    // 4) Stock: todavía no se afirma «stock valorizado = mayor 1.1.06»
    // porque hoy Bienes de Cambio solo se mueve con los asientos de CMV de
    // las entregas (las recepciones no lo debitan) y los quants se reparten
    // por ubicación con saldos negativos: es exactamente la valuación formal
    // que §25 debe cerrar. Sí se verifica que las operaciones confirmadas
    // quedaron aplicadas (movimientos de stock existentes para el producto).
    const movimientos = new BaseRepository({ model: MODELS.movimientos_stock })
      .query().where('producto_id', prod.id).all();
    assert.ok(movimientos.length >= 2, 'las confirmaciones generaron movimientos de stock');

    // 5) IVA subdiario contra mayor: débito (ventas) y crédito (compras).
    const ivaVentas = ventas
      .filter((v) => v.caracter === 'fiscal')
      .reduce((s, v) => s + signoDe(v.clase_documento) * Number(v.iva_monto || 0), 0);
    const compras = repoCompras.query().where('estado', 'Confirmado').where('caracter', 'fiscal').all();
    const ivaCompras = compras.reduce((s, c) => s + signoDe(c.clase_documento) * Number(c.iva_monto || 0), 0);
    assert.equal(centavos(-saldoMayor('2.1.02')), centavos(ivaVentas), 'IVA débito fiscal: mayor acreedor = subdiario de ventas');
    assert.equal(centavos(saldoMayor('1.1.04')), centavos(ivaCompras), 'IVA crédito fiscal: mayor deudor = subdiario de compras');

    // 6) Aserciones declarativas (§29): la configurada sobre CxC cumple y una imposible no.
    configSvc.updateEmpresaConfig({
      invariantes_saldo_json: JSON.stringify([
        { cuenta_codigo: '1.1.03', tipo: 'igual', valor: 210 },
        { cuenta_codigo: '1.1.01', tipo: 'min', valor: 999999 },
      ]),
    });
    const verificacion = defaultAsientoService.verificarInvariantesContables({ desde: '2026-11-01', hasta: '2026-11-30' });
    assert.equal(verificacion.chequeos.find((c) => c.codigo === 'asientos_balanceados').ok, true);
    const aserciones = Object.fromEntries(verificacion.aserciones.map((a) => [a.cuenta_codigo, a]));
    assert.equal(aserciones['1.1.03'].ok, true, 'la aserción igual a 210 cumple');
    assert.equal(aserciones['1.1.01'].ok, false, 'el mínimo imposible no cumple');
    assert.equal(verificacion.ok, false);

    // 7) Diario legible: contiene los asientos y el total cuadra.
    const diario = defaultAsientoService.generarDiarioLegible({ desde: '2026-11-01', hasta: '2026-11-30' });
    assert.ok(diario.includes('2026-11-14 *'), 'cada asiento abre con fecha y concepto');
    assert.ok(diario.includes('Total Debe:'), 'el diario cierra con totales');
    assert.ok(diario.includes('(cuadra)'), 'el total del diario cuadra');
  });
});

test('Recurrentes (§29): la plantilla genera el borrador del mes una sola vez', async () => {
  await withIsolatedDb(async () => {
    const svc = defaultAsientoService;
    assert.throws(() => svc.crearRecurrente({ nombre: 'Rota', dia_mes: 1, lineas: [{ plan_cuenta_codigo: '1.1.01', debe: 100 }] }), /al menos 2 líneas|desbalanceada/);
    const tpl = svc.crearRecurrente({
      nombre: 'Alquiler oficina',
      dia_mes: 1,
      concepto: 'Alquiler oficina',
      lineas: [
        { plan_cuenta_codigo: '1.1.01', cuenta_contable: '1.1.01 Caja', debe: 1000 },
        { plan_cuenta_codigo: '2.1.01', cuenta_contable: '2.1.01 Proveedores', haber: 1000 },
      ],
    });
    assert.ok(tpl.id > 0);

    // Unificación con flujo de caja: la plantilla espeja una proyección
    // mensual vinculada, sin cargarla dos veces a mano.
    const proyeccionRepo = new BaseRepository({ model: MODELS.flujo_proyecciones });
    const proyeccionDe = () => proyeccionRepo.query().where('plantilla_recurrente_id', tpl.id).get();
    const proy1 = proyeccionDe();
    assert.ok(proy1?.id > 0, 'al crear la plantilla se creó su proyección de flujo');
    assert.equal(Number(proy1.monto), 1000);
    assert.equal(proy1.tipo, 'egreso');
    assert.equal(proy1.frecuencia, 'mensual');
    assert.equal(Number(proy1.activo), 1);

    // Editar la plantilla actualiza el espejo (mismo registro, no duplica).
    svc.actualizarRecurrente(tpl.id, {
      lineas: [
        { plan_cuenta_codigo: '1.1.01', cuenta_contable: '1.1.01 Caja', debe: 1200 },
        { plan_cuenta_codigo: '2.1.01', cuenta_contable: '2.1.01 Proveedores', haber: 1200 },
      ],
    });
    const proy2 = proyeccionDe();
    assert.equal(proy2.id, proy1.id);
    assert.equal(Number(proy2.monto), 1200);
    assert.equal(proyeccionRepo.query().where('plantilla_recurrente_id', tpl.id).count(), 1);

    const primera = svc.generarAsientosRecurrentes({ hoy: new Date(2026, 11, 15) });
    assert.equal(primera.generados.length, 1);
    const borrador = new BaseRepository({ model: MODELS.asientos }).findById(primera.generados[0]);
    assert.equal(borrador.estado, 'Borrador');
    assert.equal(borrador.tipo_origen, 'recurrente');
    assert.equal(borrador.fecha, '2026-12-01');
    const segunda = svc.generarAsientosRecurrentes({ hoy: new Date(2026, 11, 20) });
    assert.equal(segunda.generados.length, 0, 'el mismo período no genera de nuevo');

    // Desactivar la plantilla apaga también su proyección de flujo, y
    // desde ahí deja de generar borradores.
    svc.eliminarRecurrente(tpl.id);
    assert.equal(Number(proyeccionDe().activo), 0);
    const tercera = svc.generarAsientosRecurrentes({ hoy: new Date(2027, 0, 15) });
    assert.equal(tercera.generados.length, 0);
  });
});

test('Integridad DB (§25): la base rechaza confirmar descuadrado y tocar lo confirmado', async () => {
  await withIsolatedDb(async () => {
    const repoA = new BaseRepository({ model: MODELS.asientos });
    const repoL = new BaseRepository({ model: MODELS.asiento_lineas });
    const id = repoA.create({ fecha: '2026-11-14', estado: 'Borrador', tipo_origen: 'manual', concepto: 'prueba triggers' });
    const l1 = repoL.create({ asiento_id: id, cuenta_contable: '1.1.01 Caja', debe: 100, haber: 0 });
    repoL.create({ asiento_id: id, cuenta_contable: '4.1.01 Ventas', debe: 0, haber: 50 });

    assert.throws(() => repoA.update(id, { estado: 'Confirmado' }), /desbalanceado/i);
    repoL.create({ asiento_id: id, cuenta_contable: '4.1.01 Ventas', debe: 0, haber: 50 });
    repoA.update(id, { estado: 'Confirmado' });

    assert.throws(() => repoL.update(l1, { debe: 999 }), /inalterable/i);
    assert.throws(() => repoL.delete(l1), /inalterable/i);
    assert.throws(() => repoA.delete(id), /inalterable/i);
    assert.throws(() => repoA.update(id, { estado: 'Borrador' }), /no vuelve a Borrador/i);
    repoA.update(id, { estado: 'Revertido' });
  });
});

test('Candado de período (§25): cerrar el mes bloquea el registro y reabrir lo permite', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Cierre SA', cuit: '30-71111111-1', es_cliente: 1 });
    const mkVenta = (numero) => ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-14', caracter: 'interno', tipo_comprobante: 'FX', numero,
      lineas: [{ descripcion: 'X', cantidad: 1, precio_unitario: 100, alicuota_iva: 0 }],
    });
    assert.ok(mkVenta('FX 0001-00000401'));
    const cierreId = cerrarMes({ periodo: '2026-11' });
    assert.throws(() => mkVenta('FX 0001-00000402'), /cerrado/i);
    reabrirMes(cierreId);
    assert.ok(mkVenta('FX 0001-00000402'));
  });
});

test('Dimensiones, memo y presupuesto vs. real (§29)', async () => {
  await withIsolatedDb(async () => {
    const svc = defaultAsientoService;
    const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    const caja = planRepo.query().where('codigo', '1.1.01').get();
    const prov = planRepo.query().where('codigo', '2.1.01').get();
    assert.ok(caja?.id && prov?.id, 'el plan sembrado trae caja y proveedores');

    // Gasto con centro de costo + movimiento memo de garantía.
    svc.createAsiento({
      fecha: '2026-11-14', tipo_origen: 'manual', concepto: 'Gasto admin',
      lineas: [
        { plan_cuenta_id: caja.id, cuenta_contable: '1.1.01 Caja', debe: 1234, haber: 0, centro_costo: 'Administración' },
        { plan_cuenta_id: prov.id, cuenta_contable: '2.1.01 Proveedores', debe: 0, haber: 1234 },
      ],
    });
    const memoId = planRepo.create({ codigo: '9.9.01', nombre: 'Memo garantías', tipo: 'activo', naturaleza: 'deudora', imputable: 1, es_memo: 1, activo: 1 });
    svc.createAsiento({
      fecha: '2026-11-14', tipo_origen: 'manual', concepto: 'Garantía memo',
      lineas: [
        { plan_cuenta_id: memoId, cuenta_contable: '9.9.01 Memo garantías', debe: 500, haber: 0 },
        { plan_cuenta_id: caja.id, cuenta_contable: '1.1.01 Caja', debe: 0, haber: 500 },
      ],
    });

    // Mayor por dimensión: el centro Administración concentra el gasto.
    const porCentro = svc.getMayorPorDimension({ dimension: 'centro_costo', desde: '2026-11-01', hasta: '2026-11-30' });
    const adminCc = porCentro.find((r) => r.dimension === 'Administración');
    assert.ok(adminCc, 'existe la dimensión Administración');
    assert.equal(adminCc.total_debe, 1234);

    // Memo: fuera del balance general, visible en su libro mayor.
    const balance = svc.getBalanceSumasYSaldos({ desde: '2026-11-01', hasta: '2026-11-30' });
    assert.ok(!balance.some((r) => r.codigo === '9.9.01'), 'la cuenta memo no entra al balance');
    const mayorMemo = svc.getLibroMayor({ plan_cuenta_id: memoId });
    assert.equal(mayorMemo.movimientos.length, 1);

    // Presupuesto vs. real por centro de costo y cuenta.
    crearPresupuesto({ periodo: '2026-11', centro_costo: 'Administración', cuenta_codigo: '1.1.01', monto_presupuestado: 1000 });
    const comparacion = compararPresupuesto({ periodo: '2026-11' });
    const fila = comparacion.find((r) => r.centro_costo === 'Administración');
    assert.ok(fila, 'el comparativo incluye el centro presupuestado');
    assert.equal(fila.presupuestado, 1000);
    assert.equal(fila.real, 1234);
    assert.equal(fila.desviacion, 234);

    // Chequeos nuevos presentes en el verificador runtime.
    const verificacion = svc.verificarInvariantesContables({ desde: '2026-11-01', hasta: '2026-11-30' });
    const codigos = verificacion.chequeos.map((c) => c.codigo);
    assert.ok(codigos.includes('stock_vs_mayor'), 'el chequeo de subdiario vs mayor está presente');
    assert.ok(codigos.includes('arrastre_cierre'), 'el chequeo de arrastre está presente');
    const stock = verificacion.chequeos.find((c) => c.codigo === 'stock_vs_mayor');
    assert.ok(String(stock.detalle).includes('Subdiario valorizado'));
  });
});

test('Hash-chain (§25): los asientos confirmados encadenan y la manipulación se detecta', async () => {
  await withIsolatedDb(async () => {
    const svc = defaultAsientoService;
    const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    const caja = planRepo.query().where('codigo', '1.1.01').get();
    const prov = planRepo.query().where('codigo', '2.1.01').get();
    const mk = (concepto) => svc.createAsiento({
      fecha: '2026-11-14', tipo_origen: 'manual', concepto,
      lineas: [
        { plan_cuenta_id: caja.id, cuenta_contable: '1.1.01 Caja', debe: 100, haber: 0 },
        { plan_cuenta_id: prov.id, cuenta_contable: '2.1.01 Proveedores', debe: 0, haber: 100 },
      ],
    });
    const a1 = mk('Primero');
    const a2 = mk('Segundo');

    const asientosRepo = new BaseRepository({ model: MODELS.asientos });
    const f1 = asientosRepo.findById(a1);
    const f2 = asientosRepo.findById(a2);
    assert.equal(f1.hash_secuencia, 1);
    assert.equal(f2.hash_secuencia, 2);
    assert.equal(f2.hash_anterior, f1.hash_asiento);
    assert.ok(f1.hash_asiento.length === 64);

    const ok = svc.verificarCadenaHash({ usarCache: false });
    assert.equal(ok.ok, true);
    assert.ok(ok.total >= 2);
    const inv = svc.verificarInvariantesContables({});
    assert.equal(inv.chequeos.find((c) => c.codigo === 'cadena_hash').ok, true);

    // El hash guardado no se puede tocar en DB (trigger).
    assert.throws(
      () => asientosRepo.query().where('id', a1).update({ hash_asiento: 'deadbeef' }),
      /inalterable/,
    );

    // Manipular el contenido (concepto) rompe la cadena y se detecta.
    asientosRepo.query().where('id', a1).update({ concepto: 'Primero (manipulado)' });
    const roto = svc.verificarCadenaHash({ usarCache: false });
    assert.equal(roto.ok, false);
    assert.equal(roto.roto_en, 1);
  });
});

test('Arrastre formal (§25): el saldo inicial del ejercicio es el cierre anterior', async () => {
  await withIsolatedDb(async () => {
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Arrastre', es_cliente: true });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Arrastre', tipo: 'almacenable', categoria: 'Varios', udm: 'unidades',
      se_compra: true, se_fabrica: false, se_vende: true, precio: 1000,
    });
    const prod = prodSvc.listProductos({ plantilla_id: pltId })[0];
    const mkVenta = (fecha, numero) => ventaSvc.createVenta({
      contacto_id: cliId, fecha, tipo_comprobante: 'FA-B', numero,
      lineas: [{ producto_id: prod.id, cantidad: 1, precio_unitario: 1000, alicuota_iva: 21 }],
    });

    mkVenta('2025-11-14', '0001-00002025');
    const cierre2025 = ejecutarCierreEjercicio({ fecha_desde: '2025-01-01', fecha_hasta: '2025-12-31' });
    assert.equal(cierre2025.resultado_neto, 1000);

    mkVenta('2026-03-14', '0001-00002026');
    ejecutarCierreEjercicio({ fecha_desde: '2026-01-01', fecha_hasta: '2026-12-31' });

    const inv = defaultAsientoService.verificarInvariantesContables({});
    const arrastre = inv.chequeos.find((c) => c.codigo === 'arrastre_saldo_inicial');
    assert.equal(arrastre.ok, true, arrastre.detalle);
    assert.ok(String(arrastre.detalle).includes('Resultado del Ejercicio previo 1000'));
  });
});

test('Valuación de stock (§29): recepción debita Bienes y el mayor reconcilia con el subdiario', async () => {
  await withIsolatedDb(async () => {
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor Valuación', es_proveedor: true });
    const cliId = contactoSvc.createContacto({ nombre: 'Cliente Valuación', es_cliente: true });
    const pltId = prodSvc.createPlantilla({
      nombre: 'Producto Valuación', tipo: 'almacenable', categoria: 'Varios', udm: 'unidades',
      se_compra: true, se_fabrica: false, se_vende: true, precio: 1000,
    });
    const prod = prodSvc.listProductos({ plantilla_id: pltId })[0];

    const cmpId = compraSvc.createCompra({
      contacto_id: provId, fecha: '2026-11-14', caracter: 'fiscal', tipo_comprobante: 'FA-A', numero: '0001-00000300',
      lineas: [{ producto_id: prod.id, cantidad: 10, precio_unitario: 100, alicuota_iva: 21 }],
    });
    const recepcion = opStockSvc.operacionStockRepo.query()
      .where('referencia_tipo', 'compra').where('referencia_id', cmpId).get();
    assert.ok(recepcion?.id, 'la compra generó su recepción');
    opStockSvc.confirmarOperacionStock(recepcion.id);

    const asientosRepo = new BaseRepository({ model: MODELS.asientos });
    const lineasRepo = new BaseRepository({ model: MODELS.asiento_lineas });
    const valuacion = asientosRepo.query().where('tipo_origen', 'valuacion_stock').where('origen_id', recepcion.id).get();
    assert.ok(valuacion?.id, 'la recepción posteó su asiento de valuación');
    const lineasVal = lineasRepo.findWhere({ asiento_id: valuacion.id });
    const planBienes = new BaseRepository({ model: MODELS.plan_cuentas }).query().where('codigo', '1.1.06').get();
    assert.equal(lineasVal.find((l) => Number(l.plan_cuenta_id) === Number(planBienes.id))?.debe, 1000);

    // Venta de 2 unidades con entrega confirmada: CMV 2 × 100.
    const vtaId = ventaSvc.createVenta({
      contacto_id: cliId, fecha: '2026-11-15', tipo_comprobante: 'FA-B',
      lineas: [{ producto_id: prod.id, cantidad: 2, precio_unitario: 1000, alicuota_iva: 21 }],
    });
    const entrega = opStockSvc.operacionStockRepo.query()
      .where('referencia_tipo', 'venta').where('referencia_id', vtaId).get();
    opStockSvc.confirmarOperacionStock(entrega.id);

    assert.equal(centavos(saldoMayor('1.1.06')), centavos(800), 'quedan 8 unidades valorizadas a 100');
    const inv = defaultAsientoService.verificarInvariantesContables({});
    const stock = inv.chequeos.find((c) => c.codigo === 'stock_vs_mayor');
    assert.equal(stock.ok, true, stock.detalle);

    // Anular entrega y recepción revierte CMV y valuación: todo a cero.
    opStockSvc.anularOperacionStock(entrega.id);
    opStockSvc.anularOperacionStock(recepcion.id);
    const valuacionFinal = asientosRepo.findById(valuacion.id);
    assert.equal(valuacionFinal.estado, 'Revertido');
    assert.equal(centavos(saldoMayor('1.1.06')), 0);
    const inv2 = defaultAsientoService.verificarInvariantesContables({});
    assert.equal(inv2.chequeos.find((c) => c.codigo === 'stock_vs_mayor').ok, true);
  });
});

test('Revalúo ME (§29/§7 2b): la diferencia de cambio se postea contra el mayor y no se duplica', async () => {
  await withIsolatedDb(async () => {
    upsertCotizacion({ moneda: 'USD', fecha: '2026-11-30', cotizacion: 1200 });
    const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    const banco = planRepo.query().where('codigo', '1.1.02').get();
    const caja = planRepo.query().where('codigo', '1.1.01').get();
    assert.ok(banco?.id && caja?.id);

    // Banco en USD: 100 USD a TC 1000 = $100.000 en libros.
    defaultAsientoService.createAsiento({
      fecha: '2026-11-14', tipo_origen: 'manual', concepto: 'Ingreso USD',
      lineas: [
        { plan_cuenta_id: banco.id, cuenta_contable: '1.1.02 Bancos', debe: 100000, haber: 0, moneda_origen: 'USD', monto_origen: 100, tipo_cambio: 1000 },
        { plan_cuenta_id: caja.id, cuenta_contable: '1.1.01 Caja', debe: 0, haber: 100000 },
      ],
    });

    const preview = previewRevaluoMe({ fecha: '2026-11-30', moneda: 'USD' });
    assert.equal(preview.tipo_cambio, 1200);
    const filaBanco = preview.cuentas.find((c) => c.codigo === '1.1.02');
    assert.equal(filaBanco.saldo_me, 100);
    assert.equal(filaBanco.diferencia, 20000);

    const resultado = ejecutarRevaluoMe({ fecha: '2026-11-30', moneda: 'USD' });
    assert.ok(resultado.asiento_id);
    assert.equal(centavos(saldoMayor('1.1.02')), centavos(120000), 'el banco queda revaluado al TC de cierre');
    assert.throws(() => ejecutarRevaluoMe({ fecha: '2026-11-30', moneda: 'USD' }), /ya está posteado/);
  });
});

test('Alerta operativa (§29): las invariantes duras fallidas disparan sistema.alerta', () => {
  const alertas = evaluarUmbralesOperativos({ invariantesFallidas: ['cadena_hash', 'asercion:1.1.03'] }, {});
  const alerta = alertas.find((a) => a.codigo === 'invariantes_contables');
  assert.ok(alerta, 'hay alerta de invariantes');
  // Texto para la persona que lo lee: lenguaje llano, sin códigos internos.
  assert.ok(String(alerta.mensaje).includes('cadena de control'));
  assert.ok(String(alerta.mensaje).includes('cuenta 1.1.03'));
  assert.ok(!String(alerta.mensaje).includes('cadena_hash'));
  assert.ok(!String(alerta.mensaje).includes('§'));
});

test('Monotributo como consumidor final: el IVA no computable va al gasto/ingreso y no rompe', async () => {
  const { db } = await import('../src/db.js');
  const { applyPlanCuentasTemplate } = await import('../src/modules/contabilidad/services/planCuentasTemplates.js');
  await withIsolatedDb(async () => {
    applyPlanCuentasTemplate(db, 'monotributo');
    const provId = contactoSvc.createContacto({ nombre: 'Proveedor RI', es_proveedor: true, condicion_iva: 'Responsable Inscripto', cuit: '30-71234567-1' });
    // Ticket B de consumidor final: precio neto 1000 + IVA 21% = total 1210.
    const cmpId = compraSvc.createCompra({
      contacto_id: provId,
      fecha: '2026-11-14',
      caracter: 'fiscal',
      tipo_comprobante: 'FA-B',
      numero: '0001-00000999',
      lineas: [{ descripcion: 'Insumo', cantidad: 1, precio_unitario: 1000, alicuota_iva: 21 }],
    });
    const det = compraSvc.getCompraById(cmpId);
    assert.ok(det.compra.asiento_id > 0, 'la compra se pudo cargar con plantilla monotributo');
    const asCompra = defaultAsientoService.getAsientoById(det.compra.asiento_id);
    assert.equal(asCompra.lineas.find((l) => l.plan_cuenta_codigo === '5.1.01')?.debe, 1210, 'el gasto absorbe neto + IVA');
    assert.ok(!asCompra.lineas.some((l) => l.plan_cuenta_codigo === '1.1.04'), 'sin línea de IVA crédito');

    const vtaAsientoId = defaultAsientoService.generarAsientoVenta({
      id: 999001, fecha: '2026-11-14', clase_documento: 'factura', caracter: 'fiscal',
      tipo_comprobante: 'FA-C', numero: '0001-00000998', contacto_id: provId,
      neto: 1000, iva_monto: 210, total: 1210, moneda: 'ARS', tipo_cambio: 1,
    }, [], [{ descripcion: 'Servicio', cantidad: 1, precio_unitario: 1210, alicuota_iva: 21, subtotal: 1000, iva_monto: 210 }]);
    const asVenta = defaultAsientoService.getAsientoById(vtaAsientoId);
    assert.equal(asVenta.lineas.find((l) => l.plan_cuenta_codigo === '4.1.01')?.haber, 1210, 'el ingreso absorbe neto + IVA');
    assert.ok(!asVenta.lineas.some((l) => l.plan_cuenta_codigo === '2.1.02'), 'sin línea de IVA débito');
  });
});

test('§25 DB: ni por fuera del servicio de asientos se puede descuadrar o tocar un asiento confirmado', async () => {
  await withIsolatedDb(async () => {
    const planRepo = new BaseRepository({ model: MODELS.plan_cuentas });
    const asegurar = (codigo, nombre, tipo, naturaleza) => {
      const existe = planRepo.query().where('codigo', codigo).get();
      if (existe) return existe;
      return planRepo.findById(planRepo.create({ codigo, nombre, tipo, naturaleza, imputable: 1, activo: 1 }));
    };
    const ctaDebe = asegurar('9.9.01', 'Cuenta DB Debe', 'activo', 'deudora');
    const ctaHaber = asegurar('9.9.02', 'Cuenta DB Haber', 'pasivo', 'acreedora');

    const asientoId = defaultAsientoService.createAsiento({
      fecha: '2026-11-10', tipo_origen: 'manual', concepto: 'Asiento DB', estado: 'Confirmado',
      lineas: [
        { plan_cuenta_id: ctaDebe.id, debe: 100, haber: 0, descripcion: 'debe' },
        { plan_cuenta_id: ctaHaber.id, debe: 0, haber: 100, descripcion: 'haber' },
      ],
    });
    const lineaRepo = new BaseRepository({ model: MODELS.asiento_lineas });
    const asientoRepo = new BaseRepository({ model: MODELS.asientos });
    const primeraLinea = lineaRepo.query().where('asiento_id', asientoId).orderBy('id', 'ASC').get();

    // Por fuera del servicio de asientos, directo contra la capa ORM: los
    // triggers de DB (§25) rechazan igual, porque viven en la base y no en
    // el cliente. Así el test corre bajo las mismas condiciones que prod.
    assert.throws(() => lineaRepo.update(primeraLinea.id, { debe: Number(primeraLinea.debe || 0) + 1 }));
    assert.throws(() => lineaRepo.delete(primeraLinea.id));
    assert.throws(() => asientoRepo.update(asientoId, { estado: 'Borrador' }));
    assert.throws(() => asientoRepo.delete(asientoId));

    // Y el asiento sigue intacto y cuadrado.
    const det = defaultAsientoService.getAsientoById(asientoId);
    assert.equal(det.lineas.reduce((a, l) => a + Number(l.debe || 0), 0), 100);
    assert.equal(det.lineas.reduce((a, l) => a + Number(l.haber || 0), 0), 100);
  });
});
