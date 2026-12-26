import test from 'node:test';
import assert from 'node:assert/strict';

import { TIPOS_IMPUESTO, BASES_IMPONIBLE_COMISION, CLASES_DOCUMENTO } from '../src/core/stateMachine.js';
import { calcularMargenConsolidado, canalDeVenta } from '../src/modules/tesoreria/services/margenConsolidadoService.js';
import { calcularBaseYComision, prorratearComisionPorCobro } from '../src/modules/ventas/services/comisionService.js';
import { calcularTotalesPos } from '../public/lib/posTotales.js';
import {
  computeDocumentoTotales,
  sanitizeDocumentoLineas,
  sanitizeDocumentoImpuestos,
} from '../src/modules/comercial/services/documentoComercialHelper.js';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const centavos = (n) => Math.round(Number(n || 0) * 100);

function catalogoDemo() {
  return new Map([
    [1, { id: 1, nombre: 'IVA 21', tipo: TIPOS_IMPUESTO.IVA, alicuota_defecto: 21, incluido_en_precio: 0, activo: 1, aplica_a: 'ambos' }],
    [2, { id: 2, nombre: 'Percepción Ganancias', tipo: TIPOS_IMPUESTO.PERCEPCION, alicuota_defecto: 10, incluido_en_precio: 1, activo: 1, aplica_a: 'ambos' }],
    [3, { id: 3, nombre: 'Retención SIRCAR', tipo: TIPOS_IMPUESTO.RETENCION, alicuota_defecto: 5, incluido_en_precio: 1, activo: 1, aplica_a: 'ambos' }],
    [4, { id: 4, nombre: 'Tasa municipal', tipo: TIPOS_IMPUESTO.OTRO, alicuota_defecto: 3, incluido_en_precio: 0, activo: 1, aplica_a: 'ambos' }],
  ]);
}

test('Núcleo puro: ejemplo cerrado con percepción incluida y retención', () => {
  const catalogo = catalogoDemo();
  const r = computeDocumentoTotales(
    [{ subtotal: 1000, iva_monto: 210, impuestos_ids: [2, 3] }],
    [],
    { catalogoImpuestos: catalogo },
  );
  // Percepción 10% incluida en precio: monto = 1000·10/110 = 90,91 (baja el neto).
  // Retención 5%: −50 al total, no toca el neto.
  assert.equal(r.neto, 909.09);
  assert.equal(r.ivaMonto, 210);
  assert.equal(r.otrosImpuestosMonto, 40.91);
  assert.equal(r.total, 1160);
});

test('Núcleo puro: invariantes para entradas pseudo-aleatorias deterministas', () => {
  let semilla = 123456789;
  const rand = () => {
    semilla = (semilla * 1103515245 + 12345) % 2147483648;
    return semilla / 2147483648;
  };
  const catalogo = catalogoDemo();
  for (let caso = 0; caso < 200; caso += 1) {
    const nLineas = 1 + Math.floor(rand() * 4);
    const lineas = Array.from({ length: nLineas }, () => ({
      subtotal: Math.round(rand() * 100000) / 100,
      iva_monto: Math.round(rand() * 21000) / 100,
      impuestos_ids: [2, 3, 4].filter(() => rand() > 0.5),
    }));
    const r = computeDocumentoTotales(lineas, [], { catalogoImpuestos: catalogo });
    // Identidad contable del total, al centavo.
    assert.equal(centavos(r.total), centavos(r.neto) + centavos(r.ivaMonto) + centavos(r.otrosImpuestosMonto), `caso ${caso}: total = neto + IVA + otros`);
    // Signo: retenciones restan, el resto suma.
    const otrosEsperado = r.impuestos.reduce(
      (s, i) => s + (i.tipo === TIPOS_IMPUESTO.RETENCION ? -Number(i.monto) : Number(i.monto)),
      0,
    );
    assert.equal(centavos(r.otrosImpuestosMonto), centavos(otrosEsperado), `caso ${caso}: signo de retenciones`);
    // El neto solo baja por percepciones/otros incluidos en precio.
    const netoBase = round2(lineas.reduce((s, l) => s + Number(l.subtotal), 0));
    const incluidosQueBajanNeto = r.impuestos
      .filter((i) => i.tipo !== TIPOS_IMPUESTO.RETENCION && Number(i.incluido) === 1)
      .reduce((s, i) => s + Number(i.monto), 0);
    assert.equal(centavos(r.neto), centavos(netoBase - incluidosQueBajanNeto), `caso ${caso}: ajuste de neto por incluidos`);
  }
});

test('Núcleo puro: partir una línea en dos no cambia los totales', () => {
  const catalogo = catalogoDemo();
  const una = computeDocumentoTotales(
    [{ subtotal: 1000, iva_monto: 210, impuestos_ids: [2, 4] }],
    [],
    { catalogoImpuestos: catalogo },
  );
  const dos = computeDocumentoTotales(
    [
      { subtotal: 500, iva_monto: 105, impuestos_ids: [2, 4] },
      { subtotal: 500, iva_monto: 105, impuestos_ids: [2, 4] },
    ],
    [],
    { catalogoImpuestos: catalogo },
  );
  // Igualdad salvo el redondeo por línea del impuesto incluido (política actual: 2 decimales por línea).
  assert.ok(Math.abs(dos.total - una.total) <= 0.02, `totales ${una.total} vs ${dos.total}`);
  assert.ok(Math.abs(dos.neto - una.neto) <= 0.02, `netos ${una.neto} vs ${dos.neto}`);
});

test('Núcleo puro: sanitize separa IVA incluido en precio y consolida líneas duplicadas', () => {
  const catalogo = new Map([
    [1, { id: 1, nombre: 'IVA 21', tipo: TIPOS_IMPUESTO.IVA, alicuota_defecto: 21, incluido_en_precio: 1, activo: 1, aplica_a: 'ambos' }],
  ]);
  const salida = sanitizeDocumentoLineas([
    { producto_id: 7, descripcion: 'Par', cantidad: 1, precio_unitario: 121, impuestos_ids: [1] },
    { producto_id: 7, descripcion: 'Par', cantidad: 1, precio_unitario: 121, impuestos_ids: [1] },
  ], { catalogoImpuestos: catalogo });
  assert.equal(salida.length, 1, 'las líneas duplicadas se consolidan');
  assert.equal(salida[0].cantidad, 2);
  assert.equal(salida[0].subtotal, 200, '242 con IVA incluido → neto 200');
  assert.equal(salida[0].iva_monto, 42);

  const impuestos = sanitizeDocumentoImpuestos(
    [{ impuesto_id: 1, alicuota: 10 }],
    1000,
    new Map([[1, { id: 1, nombre: 'Percepción demo', tipo: TIPOS_IMPUESTO.PERCEPCION, alicuota_defecto: 10, incluido_en_precio: 0, activo: 1 }]]),
  );
  assert.equal(impuestos[0].nombre, 'Percepción demo', 'el nombre sale del catálogo inyectado');
  assert.equal(impuestos[0].monto, 100);
});

test('Núcleo puro: margen consolidado por producto (lote manda, NC resta, cargos por canal)', () => {
  const ventas = [
    { id: 1, clase_documento: CLASES_DOCUMENTO.FACTURA, external_source: 'mercadolibre', numero: 1 },
    { id: 2, clase_documento: CLASES_DOCUMENTO.NOTA_CREDITO, external_source: 'directo', numero: 2 },
  ];
  const lineas = [
    { venta_id: 1, producto_id: 10, cantidad: 2, subtotal: 1000, lote_id: 5 },
    { venta_id: 1, producto_id: 11, cantidad: 1, subtotal: 500, lote_id: null },
    { venta_id: 2, producto_id: 10, cantidad: 1, subtotal: 200, lote_id: null },
  ];
  const productos = [
    { id: 10, nombre: 'Prod A', costo: 100, costo_promedio: 120 },
    { id: 11, nombre: 'Prod B', costo: 40, costo_promedio: 0 },
  ];
  const lotes = [{ id: 5, costo_unitario: 80 }];
  const configsCanal = [{ canal: 'mercadolibre', comision_pct: 10, financiacion_pct: 0, adquisicion_pct: 0, gestion_pct: 0 }];

  const r = calcularMargenConsolidado({ ventas, lineas, productos, lotes, configsCanal, agrupar: 'producto' });
  const prodA = r.filas.find((f) => f.producto_id === 10);
  const prodB = r.filas.find((f) => f.producto_id === 11);
  // Prod A: ingreso 1000 − 200 (NC) = 800; CMV lote 2×80=160 menos NC 1×100 (sin lote) = 60; cargos solo de la venta ML: 1000×10% = 100.
  assert.equal(prodA.ingresos, 800);
  assert.equal(prodA.cmv, 60);
  assert.equal(prodA.cargos_canal, 100);
  assert.equal(prodA.margen_neto, 640);
  assert.equal(prodB.cmv, 40);
  assert.equal(r.totales.ingresos, 1300);
  assert.equal(r.totales.margen_neto, r.totales.ingresos - r.totales.cmv - r.totales.cargos_canal);
  assert.equal(canalDeVenta(ventas[0]), 'mercadolibre');

  const conPromedio = calcularMargenConsolidado({
    ventas: [ventas[0]], lineas: [lineas[1]], productos, lotes: [], configsCanal: [], metodoPromedio: true, agrupar: 'producto',
  });
  assert.equal(conPromedio.filas[0].cmv, 40, 'promedio 0 cae al costo del producto');
});

test('Núcleo puro: comisiones por regla de producto/categoría, base margen y prorrateo con tope', () => {
  const plan = { base_imponible: BASES_IMPONIBLE_COMISION.MARGEN, porcentaje_default: 5 };
  const reglas = [
    { producto_id: 10, categoria_id: null, porcentaje: 10, monto_fijo: 5 },
    { producto_id: null, categoria_id: 77, porcentaje: 2, monto_fijo: 0 },
  ];
  const venta = { clase_documento: CLASES_DOCUMENTO.FACTURA, total: 1210, neto: 1000 };
  const lineas = [
    { producto_id: 10, categoria_id: 5, cantidad: 2, subtotal: 1000, alicuota_iva: 21, producto_costo: 300 },
    { producto_id: 99, categoria_id: 77, cantidad: 1, subtotal: 200, alicuota_iva: 21, producto_costo: 50 },
  ];
  const r = calcularBaseYComision({ venta, lineas, plan, reglas });
  // Línea 1 (regla producto): base margen 1000−300×2=400 → 10% = 40 + fijo 5×2 = 50.
  // Línea 2 (regla categoría): base 200−50=150 → 2% = 3.
  assert.equal(r.baseTotal, 550);
  assert.equal(r.comisionTotal, 53);

  // Sin líneas: base del documento según base_imponible.
  const sinLineas = calcularBaseYComision({
    venta, lineas: [], plan: { base_imponible: BASES_IMPONIBLE_COMISION.TOTAL, porcentaje_default: 5 }, reglas: [],
  });
  assert.equal(sinLineas.baseTotal, 1210);
  assert.equal(sinLineas.comisionTotal, 60.5);

  // Prorrateo: cobra el 50% → devenga la mitad; el último cobro ajusta al total sin pasarse.
  const parcial = prorratearComisionPorCobro({ baseTotal: 1000, comisionTotal: 100, montoCobro: 500, totalVentaAbs: 1000, sumaPrevia: 0 });
  assert.equal(parcial.comisionTotal, 50);
  assert.equal(parcial.baseTotal, 500);
  const cierre = prorratearComisionPorCobro({ baseTotal: 1000, comisionTotal: 100, montoCobro: 600, totalVentaAbs: 1000, sumaPrevia: 50 });
  assert.equal(cierre.comisionTotal, 50, 'el segundo cobro completa el total sin superarlo');
  const sobrante = prorratearComisionPorCobro({ baseTotal: 1000, comisionTotal: 100, montoCobro: 1500, totalVentaAbs: 1000, sumaPrevia: 90 });
  assert.equal(sobrante.comisionTotal, 10, 'tope al restante aunque el cobro se pase');
});

test('POS puro: redondeo de vuelto deja diferencia menor al paso y el recargo embebido cuadra', () => {
  const r = calcularTotalesPos({
    subtotal: 1000,
    pagos: [{ metodo: 'Efectivo', monto: 1250 }],
    recargos: { Efectivo: 0 },
    redondeoVuelto: 100,
    montoRecibido: 1250,
  });
  assert.equal(r.vuelto, 250);
  assert.equal(r.vuelto_redondeado, 200);
  assert.equal(r.redondeo_diferencia, 50);

  const conRecargo = calcularTotalesPos({
    subtotal: 1000,
    pagos: [{ metodo: 'Tarjeta', monto: 1100 }],
    recargos: { Tarjeta: 10 },
  });
  assert.equal(conRecargo.recargo_total, 100);
  assert.equal(conRecargo.total_final, 1100);
  assert.equal(conRecargo.saldo_pendiente, 0);

  let semilla = 987654321;
  const rand = () => { semilla = (semilla * 1103515245 + 12345) % 2147483648; return semilla / 2147483648; };
  for (let i = 0; i < 200; i += 1) {
    const paso = [0, 10, 50, 100, 500][Math.floor(rand() * 5)];
    const total = Math.round(rand() * 100000) / 100;
    const recibido = total + Math.round(rand() * 50000) / 100;
    const x = calcularTotalesPos({ subtotal: total, pagos: [], redondeoVuelto: paso, montoRecibido: recibido });
    assert.ok(x.vuelto_redondeado <= x.vuelto + 0.005, 'el vuelto redondeado nunca supera al crudo');
    assert.ok(x.redondeo_diferencia >= -0.005 && x.redondeo_diferencia < paso + 0.005, `diferencia < paso (caso ${i})`);
    assert.equal(Math.round((x.vuelto_redondeado + x.redondeo_diferencia) * 100), Math.round(x.vuelto * 100), `caso ${i}: crudo = redondeado + diferencia`);
    if (paso > 0) assert.equal(Math.round((x.vuelto_redondeado / paso) * 100) % 100, 0, `caso ${i}: el redondeado es múltiplo del paso`);
  }
});

test('Núcleo puro: no muta la entrada y es determinista', () => {
  const catalogo = catalogoDemo();
  const lineas = [{ subtotal: 250, iva_monto: 52.5, impuestos_ids: [2, 3] }];
  const antes = JSON.stringify(lineas);
  const a = computeDocumentoTotales(lineas, [], { catalogoImpuestos: catalogo });
  const b = computeDocumentoTotales(lineas, [], { catalogoImpuestos: catalogo });
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(lineas), antes, 'la entrada quedó intacta');
});
