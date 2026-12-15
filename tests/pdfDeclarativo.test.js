import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDocument, resolverLetraFiscal, resolverLetraRemito } from '../src/core/print/declarative.js';
import { wrapTextMm } from '../src/core/print/pdfBuilder.js';

function extraerTextos(buf) {
  const str = buf.toString('latin1');
  const out = [];
  const marcasPagina = [...str.matchAll(/\/Type \/Page[^s]/g)].map(x => x.index);
  const re = /(?:\/F\d ([\d.]+) Tf )?([\d.]+) ([\d.]+) Td \(((?:\\.|[^)])*)\) Tj/g;
  let m;
  let sizeActual = 8;
  while ((m = re.exec(str)) !== null) {
    if (m[1]) sizeActual = Number(m[1]);
    const raw = m[4]
      .replace(/\\(\d{3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)))
      .replace(/\\(.)/g, '$1');
    const page = Math.max(0, marcasPagina.filter(mi => mi < m.index).length - 1);
    const x = Number(m[2]);
    out.push({ x, y: Number(m[3]), text: raw, page, ancho: raw.length * sizeActual * 0.55 });
  }
  return out;
}

const EMP = {
  nombre_fantasia: 'VAGNER',
  razon_social: 'Tiago Gabriel Sarthou',
  cuit: '20-38449379-587',
  condicion_iva: 'Monotributo',
  iibb: '20449379587',
  inicio_actividades: '2026-10-01',
  direccion: 'Gregorio de Laferrere 2728',
  localidad: 'CABA',
};

function specBase(extra = {}) {
  return {
    formato: 'A4',
    encabezado: {
      tipo: 'fiscal',
      letra: 'X',
      codAfip: 'COD. 099',
      subLetra: 'DOCUMENTO NO VÁLIDO COMO FACTURA',
      titulo: 'NOTA DE PEDIDO',
      numero: 'FX 0001-00000022',
      fecha: '2026-12-15',
    },
    contraparte: { rotulo: 'Cliente:', nombre: 'Consumidor Final', datos: ['CUIT: 20-38449379-587'] },
    codigoBarras: 'V2038449379587-0001-00000022-20261215',
    anulado: true,
    ...extra,
  };
}

test('Declarativo: pagina tablas con encabezado repetido y nada se pisa con pie ni código', () => {
  const filas = Array.from({ length: 70 }, (_, i) => ({
    codigo: `SKU-${i + 1}`,
    descripcion: `Modelo de prueba ${i + 1} con vira Negra`,
    lote: i % 3 === 0 ? `L-${100 + i}` : '',
    cantidad: 5,
    udm: 'pares',
    precio: 1000,
    subtotal: 5000,
  }));
  const buf = renderDocument(specBase({
    bloques: [
      {
        tipo: 'tabla',
        columnas: [
          { clave: 'codigo', label: 'Código', ancho: 22 },
          { clave: 'descripcion', label: 'Descripción', ancho: 62 },
          { clave: 'lote', label: 'Lote', ancho: 20 },
          { clave: 'cantidad', label: 'Cantidad', ancho: 16, align: 'right', formato: 'num', total: true },
          { clave: 'udm', label: 'U.M.', ancho: 14 },
          { clave: 'precio', label: 'Precio u.', ancho: 24, align: 'right', formato: 'money' },
          { clave: 'subtotal', label: 'Subtotal', ancho: 28, align: 'right', formato: 'money', total: true },
        ],
        filas,
      },
      { tipo: 'totales', lineas: [{ label: 'Subtotal:', monto: 350000 }], total: { label: 'TOTAL:', monto: 350000 } },
      { tipo: 'firmas', izquierda: 'Recibí conforme', derecha: 'Por la Empresa' },
    ],
  }), EMP);

  assert.equal(buf.slice(0, 5).toString(), '%PDF-');
  const textos = extraerTextos(buf);
  const porTexto = (t) => textos.filter(x => x.text.includes(t));

  // Pagino: hay pie de página 1 de 2 y el encabezado de tabla se repite.
  assert.ok(porTexto('Página 1 de 2').length >= 1, 'debe indicar página 1 de 2');
  assert.ok(porTexto('Descripción').length >= 2, 'el encabezado de tabla se repite en la página 2');

  // Orden vertical (y en pt desde abajo): título > filas > totales > ANULADO > código > pie.
  const yDe = (t) => porTexto(t)[0]?.y ?? -1;
  const yTitulo = yDe('NOTA DE PEDIDO');
  const yPrimeraFila = yDe('SKU-1');
  const yAnulado = yDe('ANULADO');
  const yBarcode = yDe('V2038449379587-0001-00000022-20261215');
  const yPie = yDe('Emitido:');
  assert.ok(yTitulo > yPrimeraFila, 'el título va arriba de las filas');
  assert.ok(yAnulado > yBarcode, 'ANULADO va arriba del código de barras');
  assert.ok(yBarcode > yPie, 'el código de barras va arriba del pie sellado');
  assert.ok(yPie > 0, 'el pie está dentro de la página');

  // Sin solapes entre textos de la misma página: ningún par comparte banda
  // vertical con intervalos horizontales cruzados (ancho estimado por fuente).
  for (let i = 0; i < textos.length; i++) {
    for (let j = i + 1; j < textos.length; j++) {
      const a = textos[i];
      const b = textos[j];
      if (a.page !== b.page || Math.abs(a.y - b.y) >= 3 || a.text === b.text) continue;
      const seCruzan = a.x < b.x + b.ancho && b.x < a.x + a.ancho;
      if (seCruzan) {
        assert.fail(`Solape posible entre "${a.text}" (${a.x},${a.y}) y "${b.text}" (${b.x},${b.y})`);
      }
    }
  }
});

test('Declarativo ticket: formato chico con payload corto y sin pie sellado', () => {
  const buf = renderDocument({
    formato: 'ticket80',
    encabezado: { tipo: 'fiscal', letra: 'X', codAfip: 'COD. 099', titulo: 'NOTA DE PEDIDO', numero: 'FX 0001-00000022', fecha: '2026-12-15' },
    bloques: [
      { tipo: 'texto', texto: 'Cliente: Consumidor Final', bold: true },
      { tipo: 'totales', lineas: [], total: { label: 'TOTAL', monto: 300000 } },
    ],
    codigoBarras: 'V0001-00000022',
  }, EMP);
  assert.equal(buf.slice(0, 5).toString(), '%PDF-');
  const textos = extraerTextos(buf);
  assert.ok(textos.some(t => t.text.includes('V0001-00000022')), 'payload corto del ticket presente');
  assert.ok(!textos.some(t => t.text.includes('Página')), 'el ticket no lleva pie sellado');
});

test('Letra fiscal: oficial con CAE/CAI, X/099 en todo el resto', () => {
  const casos = [
    [{ tipoComprobante: 'FA-A', cae: '123' }, 'A', 'COD. 001', true],
    [{ tipoComprobante: 'NC-B', cae: '123' }, 'B', 'COD. 008', true],
    [{ tipoComprobante: 'ND-C', cae: '123' }, 'C', 'COD. 012', true],
    [{ tipoComprobante: 'FA-M', cae: '123' }, 'M', 'COD. 051', true],
    [{ tipoComprobante: 'FA-E', cae: '123' }, 'E', 'COD. 019', true],
    [{ tipoComprobante: 'FA-A', cai: '999' }, 'A', 'COD. 001', true],
    [{ tipoComprobante: 'FA-A' }, 'X', 'COD. 099', false],
    [{ tipoComprobante: 'INT' }, 'X', 'COD. 099', false],
    [{ tipoComprobante: 'FA-A', cae: '123', caracter: 'interno' }, 'X', 'COD. 099', false],
    [{ tipoComprobante: 'XX-X', cae: '123' }, 'X', 'COD. 099', false],
  ];
  for (const [input, letra, cod, oficial] of casos) {
    const r = resolverLetraFiscal(input);
    assert.equal(r.letra, letra, JSON.stringify(input));
    assert.equal(r.codAfip, cod, JSON.stringify(input));
    assert.equal(r.esFiscalOficial, oficial, JSON.stringify(input));
    assert.equal(r.subLetra, oficial ? 'COMPROBANTE FISCAL' : 'DOCUMENTO NO VÁLIDO COMO FACTURA');
  }
  assert.equal(resolverLetraRemito('1234').letra, 'R');
  assert.equal(resolverLetraRemito('1234').codAfip, 'COD. 91');
  assert.equal(resolverLetraRemito('').letra, 'X');
  assert.equal(resolverLetraRemito('').codAfip, 'COD. 099');
});

test('wrapTextMm: corta palabras largas sin desbordar la columna', () => {
  const lineas = wrapTextMm('A'.repeat(60), 20, 8, false);
  assert.ok(lineas.length >= 4, `una palabra de 60 caracteres en 20 mm debe cortarse en varias líneas (fue ${lineas.length})`);
  assert.ok(lineas.every(l => l.length <= 16), `ninguna línea supera el ancho útil: ${lineas.map(l => l.length).join(',')}`);
  const mixto = wrapTextMm('Hola mundo Supercalifragilisticoexpialidoso chau', 22, 8, false);
  assert.ok(mixto.every(l => l.trim() !== ''), 'no quedan líneas vacías');
});

import { specCobro, specPago } from '../src/modules/tesoreria/print/cobroPagoDeclarativo.js';

test('Piloto tesorería: spec declarativo de cobro con cheque, retenciones y anulado', () => {
  const detalle = {
    cobro: {
      id: 12, numero: 'RC 0001-00000012', fecha: '2026-12-15', monto: 270000, total_bruto: 300000,
      estado: 'Anulado', metodo: 'Cheque', contacto_nombre: 'Cliente Prueba', contacto_cuit: '20-38449379-587',
      contacto_condicion_iva: 'Monotributo', venta_numero: 'FX 0001-00000022', concepto: 'Cobro venta',
    },
    lineas: [{ cuenta_nombre: 'Banco Galicia', metodo: 'Cheque', referencia: 'Ch. 123', monto: 270000, cheque: { banco: 'Galicia', numero: '00000123', fecha_pago: '2026-12-20' } }],
    retenciones: [{ nombre: 'Percepción IIBB SIRTAC', monto: 30000 }],
    estadoActual: 'Anulado',
  };
  const buf = renderDocument(specCobro(detalle, EMP), EMP);
  assert.equal(buf.slice(0, 5).toString(), '%PDF-');
  const textos = extraerTextos(buf);
  const hay = (t) => textos.some(x => x.text.includes(t));
  assert.ok(hay('RECIBO DE COBRO'), 'título de recibo');
  assert.ok(hay('DOCUMENTO NO V') && hay('COMO FACTURA'), 'leyenda no fiscal');
  assert.ok(hay('Galicia'), 'discrimina el cheque del medio');
  assert.ok(hay('Percepción IIBB') || hay('Percepcion IIBB') || hay('Retenciones sufridas'), 'sección de retenciones');
  assert.ok(hay('ANULADO'), 'marca de anulado dinámica al final');
  assert.ok(hay('K2038449379587-0001-00000012-20261215'), 'payload único del cobro');

  const pagoBuf = renderDocument(specPago({
    pago: { id: 3, numero: 'OP 0001-00000003', fecha: '2026-12-15', monto: 50000, total_bruto: 50000, estado: 'Confirmado', metodo: 'Transferencia', proveedor_nombre: 'Proveedor SA', compra_numero: 'FA-A 0001-00000001' },
    lineas: [{ cuenta_nombre: 'Banco Galicia', metodo: 'Transferencia', referencia: '-', monto: 50000 }],
    retenciones: [],
    estadoActual: 'Confirmado',
  }, EMP), EMP);
  const pagoTextos = extraerTextos(pagoBuf);
  assert.ok(pagoTextos.some(x => x.text.includes('ORDEN DE PAGO')), 'título de orden de pago');
  assert.ok(pagoTextos.some(x => x.text.includes('P2038449379587-0001-00000003-20261215')), 'payload único del pago');
  assert.ok(!pagoTextos.some(x => x.text.includes('ANULADO')), 'sin marca de anulado si está confirmado');
});

import { specCompra, specOrdenCompra } from '../src/modules/compras/print/compraDeclarativo.js';

test('Fase 3: spec declarativo de compra (X sin CAE, oficial con CAE) y orden de compra', () => {
  const compraBase = {
    compra: {
      id: 1, numero: '0005-00000006', fecha: '2026-12-15', estado: 'Confirmado', tipo_comprobante: 'INT',
      caracter: 'interno', total: 390176.60, neto: 390176.60, iva_monto: 0,
      proveedor_nombre: 'ByC', proveedor_cuit: '20-38449379-587', numero_remito_proveedor: 'REM-00123',
    },
    lineas: [{ codigo: 'SKU-324', descripcion: 'Base M324 TR con vira Negra (36)', cantidad: 20, udm: 'pares', precio_unitario: 19508.83, subtotal: 390176.60 }],
    impuestos: [],
    estadoActual: 'Confirmado',
  };
  const interna = extraerTextos(renderDocument(specCompra(compraBase, EMP), EMP));
  const hayI = (t) => interna.some(x => x.text.includes(t));
  assert.ok(hayI('COMPROBANTE DE COMPRA'), 'título de compra');
  assert.ok(hayI('SKU-324'), 'columna Código con el SKU');
  assert.ok(hayI('REM-00123'), 'número de remito del proveedor');
  assert.ok(hayI('C2038449379587-0005-00000006-20261215'), 'payload único de compra');

  const oficial = extraerTextos(renderDocument(specCompra({
    ...compraBase,
    compra: { ...compraBase.compra, tipo_comprobante: 'FA-A', caracter: 'fiscal', cae: '74612345678901', cae_vencimiento: '2026-12-25', neto: 322565.29, iva_monto: 67611.31, total: 390176.60 },
  }, EMP), EMP));
  assert.ok(oficial.some(x => x.text.includes('COD. 001')), 'código AFIP de factura A con CAE');
  assert.ok(oficial.some(x => x.text.includes('74612345678901')), 'CAE impreso en nota fiscal');

  const oc = extraerTextos(renderDocument(specOrdenCompra({
    orden: { numero: 'OC-000001', fecha: '2026-12-15', estado: 'Cancelada', proveedor_nombre: 'ByC', proveedor_telefono: '11-4321-0000', total_estimado: 472113.69 },
    lineas: [{ codigo: 'SKU-324', descripcion: 'Base M324 TR con vira Negra (36)', cantidad: 20, udm: 'pares', precio_unitario: 19508.83, subtotal: 390176.60 }],
    estadoActual: 'Cancelada',
  }, EMP), EMP));
  const hayO = (t) => oc.some(x => x.text.includes(t));
  assert.ok(hayO('ORDEN DE COMPRA'), 'título de orden de compra');
  assert.ok(hayO('U.M.'), 'columna U.M. propia');
  assert.ok(hayO('Recepción (firma y aclaración)'), 'bloque de firmas de la OC');
  assert.ok(hayO('11-4321-0000'), 'teléfono del proveedor en contraparte');
  assert.ok(hayO('ANULADO'), 'OC cancelada lleva marca ANULADO dinámica');
});

import { specVenta } from '../src/modules/ventas/print/ventaDeclarativo.js';

test('Fase 4: spec declarativo de venta interna (NOTA DE PEDIDO) y fiscal con CAE', () => {
  const base = {
    venta: {
      id: 22, numero: 'FX 0001-00000022', fecha: '2026-12-15', estado: 'Confirmada',
      cliente_nombre: 'Consumidor Final', cliente_razon_social: 'Consumidor Final',
      cliente_cuit: '20-38449379-587', cliente_condicion_iva: 'Monotributo',
      cliente_telefono: '11-5555-0000', cliente_email: 'cliente@example.com',
      neto: 300000, iva_monto: 0, otros_impuestos_monto: 0, total: 300000,
    },
    lineas: [{ codigo: 'SKU-1', descripcion: 'Base M324 TR con vira Negra (36)', lote: 'L-100', cantidad: 20, udm: 'pares', precio_unitario: 15000, subtotal: 300000 }],
    impuestos: [],
    estadoActual: 'Confirmada',
  };
  const interna = extraerTextos(renderDocument(specVenta({
    ...base,
    venta: { ...base.venta, tipo_comprobante: 'INT', caracter: 'interno' },
  }, EMP), EMP));
  const hayI = (t) => interna.some(x => x.text.includes(t));
  assert.ok(hayI('NOTA DE PEDIDO') && !hayI('NOTA DE PEDIDO / VENTA'), 'título NOTA DE PEDIDO sin sufijo');
  assert.ok(hayI('SKU-1'), 'columna Código con SKU');
  assert.ok(hayI('L-100'), 'columna Lote separada');
  assert.ok(hayI('cliente@example.com'), 'email del cliente en contraparte');
  assert.ok(hayI('V2038449379587-0001-00000022-20261215'), 'payload único de venta');

  const fiscal = extraerTextos(renderDocument(specVenta({
    ...base,
    venta: { ...base.venta, tipo_comprobante: 'FA-A', caracter: 'fiscal', cae: '74612345678901', cae_vencimiento: '2026-12-25', neto: 247933.88, iva_monto: 52066.12 },
  }, EMP), EMP));
  assert.ok(fiscal.some(x => x.text.includes('COD. 001')), 'código AFIP factura A');
  assert.ok(fiscal.some(x => x.text.includes('74612345678901')), 'CAE en nota fiscal');
  assert.ok(fiscal.some(x => x.text.includes('Neto Gravado')), 'discrimina IVA con letra A');
});

import { specPresupuesto, specOrdenProduccion, specReceta, specPedido } from '../src/modules/mrp/print/produccionDeclarativo.js';

test('Fase 5: specs declarativos de presupuesto, orden, receta y pedido', () => {
  const pres = extraerTextos(renderDocument(specPresupuesto({
    id: 7, titulo: 'Presupuesto cuero', fecha: '2026-12-15', estado: 'Confirmado',
    total_pares: 20, total_monto: 472113.69, observaciones: 'Cotización vigente 15 días',
    items: [{ codigo: 'CUERO-1', nombre: 'Cuero vacuno', categoria: 'Cuero', proveedor_nombre: 'Curtiembre SA', precio_unitario: 19508.83, cantidad_a_comprar: 20, subtotal: 390176.60 }],
  }, EMP), EMP));
  const hayP = (t) => pres.some(x => x.text.includes(t));
  assert.ok(hayP('PRESUPUESTO TÉCNICO'), 'título presupuesto técnico');
  assert.ok(hayP('CUERO-1'), 'código del insumo');
  assert.ok(hayP('Curtiembre SA'), 'proveedor por fila');
  assert.ok(hayP('TOTAL PRESUPUESTO'), 'total del presupuesto');

  const ord = extraerTextos(renderDocument(specOrdenProduccion({
    orden: { id: 5, codigo: 'OP-0005', estado: 'Cancelada', plantilla_nombre: 'Base M324', fecha_inicio: '2026-12-15', fecha_objetivo: '2026-12-22', cantidad: 20, pedido_numero: 1042 },
    lineas: [{ codigo: 'SKU-36', producto_nombre: 'Base M324', combinacion_json: '{"talle":"36"}', cantidad: 20 }],
    etapas: [{ orden_num: 1, nombre: 'Corte', taller_nombre: 'Taller Norte', fecha_inicio_est: '2026-12-15', fecha_fin_est: '2026-12-17', cantidad_completada: 0, estado: 'Pendiente' }],
    insumosPorEtapa: [{ codigo: 'SKU-324', producto_nombre: 'Cuero vacuno', etapa_nombre: 'Corte', categoria: 'Cuero', cantidad_requerida: 40, udm: 'pares', stock_actual: 12 }],
    estadoActual: 'Cancelada',
  }, EMP), EMP));
  const hayO = (t) => ord.some(x => x.text.includes(t));
  assert.ok(hayO('ORDEN DE PRODUCCIÓN'), 'título orden');
  assert.ok(hayO('HOJA DE RUTA'), 'sección hoja de ruta');
  assert.ok(hayO('Taller Norte'), 'taller asignado en etapa');
  assert.ok(hayO('SKU-324'), 'código del insumo en orden');
  assert.ok(hayO('Conformidad Taller'), 'firmas de control de taller');
  assert.ok(hayO('ANULADO'), 'orden cancelada lleva marca ANULADO');

  const rec = extraerTextos(renderDocument(specReceta({
    receta: { id: 3, nombre: 'Base M324', plantilla_nombre: 'Base M324', plantilla_codigo: 'BASE324', referencia: 'REF-1', activa: 1, notas: 'Cuidar el tono del cuero', costo_materiales: 390176.60, costo_procesos: 20000, costo_total_unidad: 20508.83 },
    etapas: [{ orden: 1, nombre: 'Corte', taller_nombre: 'Taller Norte', plazo_est: '2 días', costo_unidad: 1000 }],
    lineas: [{ producto_sku: 'CUERO-1', producto_nombre: 'Cuero vacuno', etapa_nombre: 'Corte', categoria: 'Cuero', cantidad: 2, udm_receta: 'unidades', precio: 19508.83, costo_par: 39017.66 }],
    desgloseVariantes: [{ sku: 'SKU-36', nombre: 'Base 36', materiales: 390176.60, procesos: 20000, total: 410176.60 }],
  }, EMP), EMP));
  const hayR = (t) => rec.some(x => x.text.includes(t));
  assert.ok(hayR('FICHA TÉCNICA'), 'encabezado de empresa de la ficha');
  assert.ok(hayR('SECUENCIA DE ETAPAS'), 'sección de etapas');
  assert.ok(hayR('CUERO-1'), 'código del insumo en receta');
  assert.ok(hayR('DESGLOSE DE COSTOS POR VARIANTE'), 'desglose por variante');
  assert.ok(!hayR('ANULADO'), 'la receta no lleva marca de anulado');

  const ped = extraerTextos(renderDocument(specPedido({
    pedido: { id: 9, pedido: 1042, fecha: '2026-12-15', fecha_est: '2026-12-20', estado: 'Confirmado', contacto_nombre: 'Taller Sur', plantilla_nombre: 'Base M324' },
    lineas: [{ producto_id: 55, sku: 'CUERO-1' }],
    snapshot: [{ producto_id: 55, nombre: 'Cuero vacuno', categoria: 'Cuero', cantidad_requerida: 40, udm: 'pares', cantidad_a_comprar: 40, subtotal: 780000 }],
    estadoActual: 'Confirmado',
  }, EMP), EMP));
  const hayPe = (t) => ped.some(x => x.text.includes(t));
  assert.ok(hayPe('PEDIDO'), 'título del pedido');
  assert.ok(hayPe('Taller Sur'), 'destino en contraparte');
  assert.ok(hayPe('CUERO-1'), 'código del insumo del pedido');
  assert.ok(hayPe('D2038449379587-0001-00001042-20261215'), 'payload único del pedido');
  assert.ok(hayPe('Entrega / Recepción'), 'firma de entrega del pedido');
});
