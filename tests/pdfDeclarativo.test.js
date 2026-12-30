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
  nombre_fantasia: 'Empresa Demo',
  razon_social: 'Empresa Demo S.A.',
  cuit: '20-00000000-1',
  condicion_iva: 'Monotributo',
  iibb: '20000000001',
  inicio_actividades: '2026-10-01',
  direccion: 'Calle Demo 1234',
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
    contraparte: { rotulo: 'Cliente:', nombre: 'Consumidor Final', datos: ['CUIT: 20-00000000-1'] },
    codigoBarras: 'V20000000001-0001-00000022-20261215',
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
  const yBarcode = yDe('V20000000001-0001-00000022-20261215');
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
      estado: 'Anulado', metodo: 'Cheque', contacto_nombre: 'Cliente Prueba', contacto_cuit: '20-00000000-1',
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
  assert.ok(hay('K20000000001-0001-00000012-20261215'), 'payload único del cobro');

  const pagoBuf = renderDocument(specPago({
    pago: { id: 3, numero: 'OP 0001-00000003', fecha: '2026-12-15', monto: 50000, total_bruto: 50000, estado: 'Confirmado', metodo: 'Transferencia', proveedor_nombre: 'Proveedor SA', compra_numero: 'FA-A 0001-00000001' },
    lineas: [{ cuenta_nombre: 'Banco Galicia', metodo: 'Transferencia', referencia: '-', monto: 50000 }],
    retenciones: [],
    estadoActual: 'Confirmado',
  }, EMP), EMP);
  const pagoTextos = extraerTextos(pagoBuf);
  assert.ok(pagoTextos.some(x => x.text.includes('ORDEN DE PAGO')), 'título de orden de pago');
  assert.ok(pagoTextos.some(x => x.text.includes('P20000000001-0001-00000003-20261215')), 'payload único del pago');
  assert.ok(!pagoTextos.some(x => x.text.includes('ANULADO')), 'sin marca de anulado si está confirmado');
});

import { specCompra, specOrdenCompra } from '../src/modules/compras/print/compraDeclarativo.js';

test('Fase 3: spec declarativo de compra (X sin CAE, oficial con CAE) y orden de compra', () => {
  const compraBase = {
    compra: {
      id: 1, numero: '0005-00000006', fecha: '2026-12-15', estado: 'Confirmado', tipo_comprobante: 'INT',
      caracter: 'interno', total: 390176.60, neto: 390176.60, iva_monto: 0,
      proveedor_nombre: 'ByC', proveedor_cuit: '20-00000000-1', numero_remito_proveedor: 'REM-00123',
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
  assert.ok(hayI('C20000000001-0005-00000006-20261215'), 'payload único de compra');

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
      cliente_cuit: '20-00000000-1', cliente_condicion_iva: 'Monotributo',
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
  assert.ok(hayI('V20000000001-0001-00000022-20261215'), 'payload único de venta');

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
    etapas: [{ orden: 1, nombre: 'Corte', descripcion: '<p>Cortar paneles según molde</p>', taller_nombre: 'Taller Norte', dias_estimados: 3, plazo_est: '2 días', costo_unidad: 1000 }],
    lineas: [{ producto_sku: 'CUERO-1', producto_nombre: 'Cuero vacuno', etapa_nombre: 'Corte', categoria: 'Cuero', cantidad: 2, udm_receta: 'unidades', precio: 19508.83, costo_par: 39017.66 }],
    desgloseVariantes: [{ sku: 'SKU-36', nombre: 'Base 36', materiales: 390176.60, procesos: 20000, total: 410176.60 }],
  }, EMP), EMP));
  const hayR = (t) => rec.some(x => x.text.includes(t));
  assert.ok(hayR('FICHA TÉCNICA'), 'encabezado de empresa de la ficha');
  assert.ok(hayR('SECUENCIA DE ETAPAS'), 'sección de etapas');
  assert.ok(hayR('CUERO-1'), 'código del insumo en receta');
  assert.ok(hayR('DESGLOSE DE COSTOS POR VARIANTE'), 'desglose por variante');
  assert.ok(hayR('3 días'), 'el plazo sale de dias_estimados');
  assert.ok(hayR('Cortar paneles según molde'), 'la descripción de la etapa entra en la tabla');

  const recSinCostos = extraerTextos(renderDocument(specReceta({
    receta: { id: 3, nombre: 'Base M324', referencia: 'REF-1', activa: 1 },
    etapas: [{ orden: 1, nombre: 'Corte', descripcion: 'Cortar paneles según molde', taller_nombre: 'Taller Norte', dias_estimados: 3, costo_unidad: 1000 }],
    lineas: [{ producto_sku: 'CUERO-1', producto_nombre: 'Cuero vacuno', etapa_nombre: 'Corte', categoria: 'Cuero', cantidad: 2, udm_receta: 'unidades', precio: 19508.83, costo_par: 39017.66 }],
  }, EMP, { conCostos: false }), EMP));
  const hayRS = (t) => recSinCostos.some(x => x.text.includes(t));
  assert.ok(hayRS('3 días'), 'la ficha sin costos también muestra el plazo');
  assert.ok(hayRS('Cortar paneles según molde'), 'la ficha sin costos también muestra la descripción');
  assert.ok(!hayR('ANULADO'), 'la receta no lleva marca de anulado');

  const ped = extraerTextos(renderDocument(specPedido({
    pedido: { id: 9, pedido: 1042, fecha: '2026-12-15', fecha_est: '2026-12-20', estado: 'Confirmado', contacto_nombre: 'Taller Sur', plantilla_nombre: 'Base M324' },
    lineas: [{ producto_id: 55, sku: 'CUERO-1' }],
    snapshot: [{ producto_id: 55, nombre: 'Cuero vacuno', categoria: 'Cuero', cantidad_requerida: 40, udm: 'pares', cantidad_a_comprar: 40, subtotal: 780000 }],
    estadoActual: 'Confirmado',
  }, EMP), EMP));
  const hayPe = (t) => ped.some(x => x.text.includes(t));
  assert.ok(hayPe('REQUERIMIENTO'), 'título del requerimiento');
  assert.ok(hayPe('Taller Sur'), 'destino en contraparte');
  assert.ok(hayPe('CUERO-1'), 'código del insumo del pedido');
  assert.ok(hayPe('D20000000001-0001-00001042-20261215'), 'payload único del pedido');
  assert.ok(hayPe('Entrega / Recepción'), 'firma de entrega del pedido');
});

import { specRemito } from '../src/modules/inventario/print/remitoDeclarativo.js';
import { specLiquidacion, specRecibos } from '../src/modules/rrhh/print/rrhhDeclarativo.js';
import { specContrato, specDocumento } from '../src/modules/proyectos/print/documentoDeclarativo.js';
import { specCertificado } from '../src/modules/afip/print/certificadoDeclarativo.js';

test('Fase 6: specs de remito, liquidación, recibo, contrato, documento y certificado', () => {
  const rem = extraerTextos(renderDocument(specRemito({
    operacion: {
      numero: 'REM-000001', fecha: '2026-12-15', tipo: 'recepcion', estado: 'Confirmada',
      contacto_nombre: 'Proveedor SA', contacto_cuit: '30-70999888-5', origen_nombre: 'Depósito Central', destino_nombre: 'Depósito Central',
      motivo: 'Compra OC-000001', envio: 'Transporte propio', transportista_nombre: 'Transporte Sur',
      patente: 'AA123BB', bultos: 4, codigo_seguimiento: 'TRK-778', notas_internas: ['Entregar de mañana'],
    },
    lineas: [
      { codigo: 'CUERO-1', descripcion: 'Cuero vacuno', lote_codigo: 'L-100', cantidad: 40, udm: 'pares' },
      { codigo: 'HILO-2', descripcion: 'Hilo encerado', lote_codigo: '', cantidad: 3, udm: 'unidades' },
    ],
    estadoActual: 'Confirmada',
  }, EMP), EMP));
  const hayRem = (t) => rem.some(x => x.text.includes(t));
  assert.ok(hayRem('REMITO DE RECEPCIÓN'), 'título remito recepción');
  assert.ok(hayRem('CUERO-1'), 'código en primera columna');
  assert.ok(hayRem('L-100'), 'lote en su columna');
  assert.ok(hayRem('AA123BB'), 'patente del transporte');
  assert.ok(hayRem('TRK-778'), 'código de seguimiento');
  assert.ok(hayRem('Recepción (firma') || hayRem('DNI y fecha'), 'firmas de recepción');

  const liq = extraerTextos(renderDocument(specLiquidacion({
    liquidacion: { periodo: '2026-03', tipo_liquidacion: 'Mensual', fecha_liquidacion: '2026-03-31', fecha_pago: '2026-04-05', estado: 'Confirmada', total_remunerativo: 100000, total_no_remunerativo: 0, total_descuentos: 20000, total_contribuciones: 25000, total_neto: 80000 },
    recibos: [{ legajo: 'L-1', nombre_completo: 'Luis CCT', sector: 'Producción', total_remunerativo: 100000, total_no_remunerativo: 0, total_descuentos: 20000, total_contribuciones: 25000, neto_a_pagar: 80000, lineas: [] }],
    estadoActual: 'Confirmada',
  }, EMP), EMP));
  const hayLiq = (t) => liq.some(x => x.text.includes(t));
  assert.ok(hayLiq('LIQUIDACIÓN DE SUELDOS'), 'título liquidación');
  assert.ok(hayLiq('Luis CCT'), 'empleado en tabla');
  assert.ok(hayLiq('TOTAL NETO A PAGAR'), 'total neto');

  const rec = extraerTextos(renderDocument(specRecibos({
    liquidacion: { periodo: '2026-03', tipo_liquidacion: 'Mensual', fecha_liquidacion: '2026-03-31', fecha_pago: '2026-04-05', estado: 'Confirmada' },
    recibos: [{
      nombre_completo: 'Luis CCT', legajo: 'L-1', cuil: '20-00000000-1', categoria_laboral: 'Oficial',
      total_remunerativo: 100000, total_no_remunerativo: 0, total_descuentos: 20000, total_contribuciones: 25000,
      neto_a_pagar: 80000, forma_pago: 'Transferencia', cbu: '0123456789012345678901',
      lineas: [
        { descripcion: 'Sueldo básico', cantidad: 1, base_calculo: 100000, importe_haber: 100000, importe_contribucion: 25000, codigo_afip_lsd: '810001' },
        { descripcion: 'Jubilación', cantidad: 11, base_calculo: 100000, importe_descuento: 20000, codigo_afip_lsd: '810001' },
      ],
    }],
    params: {}, emp: EMP, estadoActual: 'Confirmada',
  }, EMP), EMP));
  const hayRec = (t) => rec.some(x => x.text.includes(t));
  assert.ok(hayRec('RECIBO DE HABERES'), 'título del recibo');
  assert.ok(hayRec('Luis CCT'), 'empleado en el recibo');
  assert.ok(hayRec('COSTO TOTAL EMPLEADOR'), 'sección contribuciones');
  assert.ok(hayRec('NETO A PERCIBIR'), 'neto a percibir');
  assert.ok(rec.filter(x => x.text.includes('ORIGINAL')).length >= 1, 'ejemplar ORIGINAL');
  assert.ok(rec.filter(x => x.text.includes('DUPLICADO')).length >= 1, 'ejemplar DUPLICADO');

  const ctr = extraerTextos(renderDocument(specContrato({
    numero: 'CTR-2026-001', titulo: 'Contrato de taller', estado: 'Vigente',
    contacto_nombre: 'Taller Norte', documento_html: '<p>Las partes acuerdan producir calzado.</p><h2>Plazos</h2><p>Entrega en 15 días.</p>',
  }, [{ firmante_nombre: 'Ana Pérez', tipo: 'Firma electrónica', fecha: '2026-12-01', hash: 'abcdef0123456789deadbeef', estado: 'valida' }], EMP), EMP));
  const hayCtr = (t) => ctr.some(x => x.text.includes(t));
  assert.ok(hayCtr('Las partes acuerdan'), 'contenido del contrato');
  assert.ok(hayCtr('Ana Pérez'), 'firmante electrónica');
  assert.ok(hayCtr('CONSTANCIA DE FIRMA'), 'constancia de firma electrónica');

  const doc = extraerTextos(renderDocument(specDocumento({
    titulo: 'Informe semanal', estado: 'Borrador', proyecto_nombre: 'Colección Verano', proyecto_codigo: 'PRY-01',
    contenido_html: '<p>Se completaron los cortes.</p>', metricas: { tareas_total: 10, tareas_completadas: 4, tareas_atrasadas: 1, puntualidad_pct: 80, horas_reales: 12, horas_estimadas: 20 },
  }, EMP), EMP));
  assert.ok(doc.some(x => x.text.includes('Colección Verano')), 'proyecto en contraparte del documento');
  assert.ok(doc.some(x => x.text.includes('Se completaron los cortes')), 'contenido del documento');

  const cert = extraerTextos(renderDocument(specCertificado({
    pago: { numero: 'OP 0001-00000003', fecha: '2026-12-15', estado: 'Confirmado', contacto_nombre: 'Proveedor SA', contacto_cuit: '30-70999888-5', contacto_condicion_iva: 'Responsable Inscripto', contacto_direccion: 'Calle 1', contacto_localidad: 'CABA' },
    retencion: { nombre: 'Ganancias', numero_certificado: '300712345678901234', jurisdiccion_codigo: '901', codigo_regimen: '123', base_imponible: 100000, alicuota: 2, monto: 2000 },
  }, EMP), EMP));
  const hayCert = (t) => cert.some(x => x.text.includes(t));
  assert.ok(hayCert('CERTIFICADO DE RETENCIÓN'), 'título del certificado');
  assert.ok(hayCert('300712345678901234'), 'número de certificado');
  assert.ok(hayCert('TOTAL RETENIDO'), 'total retenido');
});

import { specBalance, specLibroMayor, specEstadoResultados } from '../src/modules/contabilidad/print/reportesDeclarativo.js';
import { specCuentaCorriente, buildCuentaCorrienteMovimientos } from '../src/modules/tesoreria/print/cuentaCorrienteDeclarativo.js';
import { specExistencias, specCodigosInternos } from '../src/modules/inventario/print/reportesDeclarativo.js';

test('Fase 7: specs declarativos de reportes (balance, mayor, ER, cta cte, existencias, códigos)', () => {
  const bal = extraerTextos(renderDocument(specBalance({
    items: [
      { codigo: '1.1.02', nombre: 'Bancos', tipo: 'activo', total_debe: 1500, total_haber: 500 },
      { codigo: '4.1.01', nombre: 'Ventas', tipo: 'ingreso', total_debe: 0, total_haber: 1500 },
    ],
    filtros: { desde: '2026-12-01', hasta: '2026-12-31' },
  }, EMP), EMP));
  const hayB = (t) => bal.some(x => x.text.includes(t));
  assert.ok(hayB('BALANCE DE SUMAS Y SALDOS'), 'título balance');
  assert.ok(hayB('1.1.02'), 'código de cuenta');
  assert.ok(hayB('DIFERENCIA'), 'fila de diferencia');

  const lm = extraerTextos(renderDocument(specLibroMayor({
    cuenta: { codigo: '1.1.02.01', nombre: 'Banco Galicia' },
    movimientos: [{ fecha: '2026-12-01', asiento_numero: 'ASI-0001', concepto: 'Cobro venta', debe: 1000, haber: 0, saldo_acumulado: 1000 }],
    total_debe: 1000, total_haber: 0, saldo_final: 1000,
    filtros: { desde: '2026-12-01', hasta: '2026-12-31' },
  }, EMP), EMP));
  assert.ok(lm.some(x => x.text.includes('LIBRO MAYOR')), 'título libro mayor');
  assert.ok(lm.some(x => x.text.includes('Banco Galicia')), 'cuenta del mayor');
  assert.ok(lm.some(x => x.text.includes('SALDO FINAL')), 'saldo final');

  const er = extraerTextos(renderDocument(specEstadoResultados({
    ingresos: [{ codigo: '4.1.01', nombre: 'Ventas', importe: 5000 }],
    egresos: [{ codigo: '5.2.01', nombre: 'Sueldos', importe: 2000 }],
    total_ingresos: 5000, total_egresos: 2000, resultado_neto: 3000,
    filtros: { desde: '2026-12-01', hasta: '2026-12-31' },
  }, EMP), EMP));
  assert.ok(er.some(x => x.text.includes('INGRESOS')), 'sección ingresos');
  assert.ok(er.some(x => x.text.includes('RESULTADO NETO')), 'resultado neto');

  const movs = buildCuentaCorrienteMovimientos({
    ventas: [{ id: 1, fecha: '2026-12-01', numero: 'FX 0001-1', estado: 'Confirmada', clase_documento: 'factura', total: 1000 }],
    cobros: [{ id: 2, fecha: '2026-12-02', numero: 'RC-2', estado: 'Confirmado', monto: 400 }],
    compras: [], pagos: [],
  });
  assert.equal(movs.movsCliente.length, 2);
  assert.equal(movs.movsCliente[1].saldo, 600);
  const cc = extraerTextos(renderDocument(specCuentaCorriente({
    contacto: { nombre: 'Cliente Prueba', cuit: '20-00000000-1', es_cliente: 1 },
    ...movs,
    saldoCliente: 600,
    saldoProveedor: 0,
  }, EMP), EMP));
  assert.ok(cc.some(x => x.text.includes('EXTRACTO DE CUENTA CORRIENTE')), 'título cuenta corriente');
  assert.ok(cc.some(x => x.text.includes('Saldo a Cobrar')), 'saldo a cobrar');
  assert.ok(cc.some(x => x.text.includes('FX 0001-1')), 'comprobante en extracto');

  const ex = extraerTextos(renderDocument(specExistencias([
    { sku: 'SKU-1', nombre: 'Cuero vacuno', categoria: 'Cuero', stock: 10, reservado: 2, disponible: 8, stock_minimo: 5, costo: 100, udm: 'pares' },
  ], { porLote: false, filtros: { search: 'cuero' } }, EMP), EMP));
  assert.ok(ex.some(x => x.text.includes('REPORTE DE EXISTENCIAS')), 'título existencias');
  assert.ok(ex.some(x => x.text.includes('SKU-1')), 'código en existencias');
  assert.ok(ex.some(x => x.text.includes('VALORIZACIÓN TOTAL')), 'valorización total');

  const exLote = extraerTextos(renderDocument(specExistencias([
    { nombre: 'Cuero vacuno', lote: 'L-100', lote_fecha_vencimiento: '2027-06-30', ubicacion_nombre: 'Depósito Central', stock: 10, reservado: 2, disponible: 8, costo: 100, udm: 'pares' },
  ], { porLote: true, filtros: {} }, EMP), EMP));
  assert.ok(exLote.some(x => x.text.includes('L-100')), 'lote en existencias por lote');
  assert.ok(exLote.some(x => x.text.includes('Depósito Central')), 'ubicación en detalle por lote');

  const cod = extraerTextos(renderDocument(specCodigosInternos([
    { nombre: 'Cuero vacuno', sku: 'CUERO-1', codigo_barras: '', id: 55 },
  ], EMP), EMP));
  assert.ok(cod.some(x => x.text.includes('HOJA INTERNA')), 'título hoja de códigos');
  assert.ok(cod.some(x => x.text.includes('CUERO-1')), 'código impreso en etiqueta');
});

test('Fase 6+: el remito lleva código de barras de la operación', () => {
  const buf = renderDocument(specRemito({
    operacion: { numero: 'STK-00001', fecha: '2026-12-11', tipo: 'ajuste', estado: 'Confirmado', origen_nombre: 'Ajustes (Virtual)', destino_nombre: 'Depósito Central', motivo: 'Conteo' },
    lineas: [{ codigo: 'SKU-1', descripcion: 'Modelo Moran (35)', lote: '', cantidad: 5, udm: 'pares' }],
    estadoActual: 'Confirmado',
  }, EMP), EMP);
  const textos = extraerTextos(buf);
  assert.ok(textos.some(x => x.text.includes('S20000000001-STK00001-20261211')), 'payload unificado S-CUIT-número-fecha en el remito');
});

test('Declarativo: ninguna tabla supera el ancho útil de la página', () => {
  const buf = renderDocument(specCuentaCorriente({
    contacto: { nombre: 'Cliente Prueba', es_cliente: 1 },
    movsCliente: [{ fecha: '2026-12-11', tipo: 'Factura / Venta', numero: 'FX 0001-00000001', debe: 62240, haber: 0, saldo: 62240 }],
    movsProveedor: [],
    saldoCliente: 62240,
    saldoProveedor: 0,
  }, EMP), EMP);
  const textos = extraerTextos(buf);
  const fuera = textos.filter(x => x.x + x.ancho > 595);
  assert.equal(fuera.length, 0, `textos fuera de página: ${fuera.map(x => x.text).join(' | ')}`);
  assert.ok(textos.some(x => x.text === 'Saldo'), 'columna Saldo visible adentro de la hoja');
});

test('Sin PV en internos, detalle en OP, ancho pleno y rótulo envuelto', () => {
  const sinPv = (textos, codigo, que) => {
    const all = textos.map(x => x.text).join(' | ');
    assert.ok(!all.includes('Punto de Venta'), `${que}: sin rótulo de punto de venta`);
    assert.ok(!all.includes('Comp. Nro'), `${que}: sin rótulo Comp. Nro`);
    assert.ok(textos.some(x => x.text.includes(codigo)), `${que}: aparece el número ${codigo}`);
  };

  const ord = extraerTextos(renderDocument(specOrdenProduccion({
    orden: { id: 5, codigo: 'OP-2026-000123', estado: 'En Proceso', plantilla_nombre: 'Base M324', fecha_inicio: '2026-12-15', fecha_objetivo: '2026-12-22', cantidad: 20 },
    lineas: [{ codigo: 'SKU-36', producto_nombre: 'Base M324', combinacion_json: '{"talle":"36"}', cantidad: 20 }],
    etapas: [{ orden_num: 1, nombre: 'Corte', taller_nombre: 'Taller Norte', fecha_inicio_est: '2026-12-15', fecha_fin_est: '2026-12-17', cantidad_completada: 0, estado: 'Pendiente' }],
    insumosPorEtapa: [],
    estadoActual: 'En Proceso',
  }, EMP), EMP));
  const hayO = (t) => ord.some(x => x.text.includes(t));
  assert.ok(hayO('DETALLE DE LA ORDEN'), 'la OP trae detalle del producto a fabricar');
  assert.ok(hayO('SKU-36'), 'detalle de OP con código');
  assert.ok(hayO('Base M324'), 'detalle de OP con producto');
  sinPv(ord, 'OP-2026-000123', 'orden de producción');

  const ped = extraerTextos(renderDocument(specPedido({
    pedido: { id: 9, codigo: 'REQ-2026-000042', fecha: '2026-12-15', estado: 'Confirmado', contacto_nombre: 'Taller Sur' },
    lineas: [{ producto_id: 55, sku: 'BASE-36', producto_nombre: 'Base M324', cantidad: 20 }],
    pendiente: { lineas: [{ producto_id: 55, pendiente: 20 }] },
    snapshot: [],
    estadoActual: 'Confirmado',
  }, EMP), EMP));
  sinPv(ped, 'REQ-2026-000042', 'requerimiento');
  const cantReq = ped.filter(x => x.text === '20');
  assert.ok(cantReq.some(x => x.x > 480), `detalle del requerimiento usa el ancho pleno (cantidades a la derecha): ${cantReq.map(x => Math.round(x.x)).join(',')}`);

  const oc = extraerTextos(renderDocument(specOrdenCompra({
    orden: { numero: 'OC-2026-000007', fecha: '2026-12-15', estado: 'Pendiente', proveedor_nombre: 'Curtiembre SA' },
    lineas: [{ codigo: 'CUERO-1', descripcion: 'Cuero vacuno', cantidad: 10, udm: 'pares', precio_unitario: 1000, subtotal: 10000 }],
  }, EMP), EMP));
  sinPv(oc, 'OC-2026-000007', 'orden de compra');

  const pres = extraerTextos(renderDocument(specPresupuesto({
    id: 7, titulo: 'Presupuesto cuero', fecha: '2026-12-15', estado: 'Confirmado', total_pares: 20, total_monto: 1000,
    items: [{ codigo: 'CUERO-1', nombre: 'Cuero vacuno', categoria: 'Cuero', proveedor_nombre: 'Curtiembre SA', precio_unitario: 100, cantidad_a_comprar: 10, subtotal: 1000 }],
  }, EMP), EMP));
  sinPv(pres, '#7', 'presupuesto técnico');

  const ventaBase = {
    venta: {
      id: 22, numero: 'FX 0001-00000022', fecha: '2026-12-15', estado: 'Confirmada',
      cliente_nombre: 'Consumidor Final', cliente_razon_social: 'Consumidor Final',
      cliente_cuit: '20-00000000-1', cliente_condicion_iva: 'Monotributo',
      neto: 300000, iva_monto: 0, otros_impuestos_monto: 0, total: 300000,
    },
    lineas: [{ codigo: 'SKU-1', descripcion: 'Base M324', lote: '', cantidad: 20, udm: 'pares', precio_unitario: 15000, subtotal: 300000 }],
    impuestos: [],
    estadoActual: 'Confirmada',
  };
  const interna = extraerTextos(renderDocument(specVenta({
    ...ventaBase,
    venta: { ...ventaBase.venta, tipo_comprobante: 'INT', caracter: 'interno' },
  }, EMP), EMP));
  sinPv(interna, 'FX 0001-00000022', 'venta interna X');
  const fiscal = extraerTextos(renderDocument(specVenta({
    ...ventaBase,
    venta: { ...ventaBase.venta, tipo_comprobante: 'FA-A', caracter: 'fiscal', numero: 'FA 0002-00000031', cae: '74612345678901', cae_vencimiento: '2026-12-25' },
  }, EMP), EMP));
  assert.ok(fiscal.some(x => x.text.includes('Punto de Venta: 0002')), 'la factura fiscal conserva su punto de venta');

  const specEnvuelto = specBase({
    bloques: [{
      tipo: 'tabla',
      columnas: [
        { clave: 'a', label: 'Cant. Requerida Total', ancho: 18 },
        { clave: 'b', label: 'Otro', ancho: 200 },
      ],
      filas: [{ a: 1, b: 2 }],
    }],
  });
  specEnvuelto.encabezado.numero = 'STK-00001';
  const envuelto = extraerTextos(renderDocument(specEnvuelto, EMP));
  sinPv(envuelto, 'STK-00001', 'documento sin patrón PV');
  assert.ok(envuelto.some(x => x.text.startsWith('Requerid')), 'rótulo largo envuelto en vez de cortado');
});
