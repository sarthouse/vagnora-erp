import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerVentasTours() {
  registerTour({
    id: 'ventas-cargar',
    category: '3. Compras, Ventas y POS',
    order: 31,
    perm: 'ventas.ver',
    title: 'Cómo cargar una Venta y Notas de Crédito/Débito',
    description: 'Paso a paso desde Presupuesto hasta Factura Confirmada, PDF y correcciones con NC/ND.',
    steps: [
      {
        id: 'vta-nueva',
        route: '/ventas',
        target: '[data-tour="btn-primary-action"]',
        title: 'Cargar una Venta nueva',
        whatIsIt: 'Emite presupuestos, facturas fiscales o notas de venta internas.',
        body: 'Hacé clic en el botón principal, elegí el Cliente, el Diario y el Tipo de comprobante, y sumá los productos (también podés agregar líneas de envío, descuento o recargo).',
        tip: 'Si elegís estado "Presupuesto" o "Borrador", no descuenta stock ni genera deuda hasta que lo confirmes.',
      },
      {
        id: 'vta-confirmar',
        route: '/ventas',
        target: '[data-tour="data-table"]',
        title: '¿Qué pasa al Confirmar una Venta?',
        whatIsIt: 'Es el momento en que la operación impacta en todo el sistema.',
        body: 'Al confirmar: 1) Se reserva/descuenta stock, 2) Se suma el saldo en la cuenta corriente del cliente, 3) Se genera el asiento contable y 4) Podés imprimir el PDF o pedir CAE a AFIP.',
        tip: 'Si te equivocaste en una venta ya confirmada, emití una Nota de Crédito desde /ventas/notas-credito vinculada a la factura original.',
      },
    ],
  });

  registerTour({
    id: 'ventas-diarios-reglas',
    category: '3. Compras, Ventas y POS',
    order: 32,
    perm: 'ventas.ver',
    title: 'Diferencia entre Diarios (Fiscal vs Interno), Precios y Cupones',
    description: 'Para qué sirve cada Diario, cómo funcionan las Listas de Precios y los descuentos.',
    steps: [
      {
        id: 'vta-diarios',
        route: '/ventas',
        target: '[data-tour="page-header"]',
        title: '¿Qué es un Diario y cuál elegir? (Fiscal vs Interno)',
        whatIsIt: 'El Diario separa los comprobantes oficiales (AFIP) de los comprobantes internos de gestión.',
        body: 'Usá "Diario Fiscal" (FA-A, FA-B, FA-C, NC, ND) cuando facturás con validez legal ante AFIP y querés que sume en el Libro IVA. Usá "Diario Interno" (NV / FX) para movimientos internos que solo controlan stock y cuenta corriente sin ir a AFIP.',
        tip: 'El sistema bloquea automáticamente intentar emitir una Factura A/B fiscal dentro de un diario interno.',
      },
      {
        id: 'vta-condiciones',
        route: '/condiciones-comerciales',
        target: '[data-tour="page-header"]',
        title: 'Listas de Precios, Términos y Métodos de Pago',
        whatIsIt: 'Define precios mayoristas/minoristas y vencimientos automáticos.',
        body: 'Creá Listas de Precios (con porcentaje de descuento o precio fijo por variante), Términos de Pago (ej. "30 días") y Métodos de Pago.',
        tip: 'Si asignás una lista o término de pago a un cliente en su ficha, se aplican solos cada vez que le vendés.',
      },
      {
        id: 'vta-reglas',
        route: '/ventas/reglas',
        target: '[data-tour="page-header"]',
        title: 'Envíos, Cupones de Descuento y Recargos',
        whatIsIt: 'Configura tarifas de envío, códigos promocionales y recargos por financiación.',
        body: 'Cargá cupones con tope de usos, tarifas de envío o recargos. Al usarlos en una venta, facturan en el comprobante sin descontar stock físico.',
        tip: 'También podés sincronizar los cupones desde WooCommerce.',
      },
    ],
  });

  registerTour({
    id: 'ventas-pedidos-internos',
    category: '3. Compras, Ventas y POS',
    order: 33,
    moduleId: 'ventas',
    perm: 'ventas.ver',
    title: 'Pedidos de venta internos: reserva, remito y facturación parcial',
    description: 'El circuito comercial completo antes de la venta: pedido con reserva, remitos parciales y facturación por tramos.',
    steps: [
      {
        id: 'vta-pedidos',
        route: '/pedidos-venta',
        target: '[data-tour="page-header"]',
        title: 'Pedidos de venta internos',
        whatIsIt: 'Un documento comercial propio (cliente, depósito, etiqueta y líneas) separado de la venta: la intención de compra antes del comprobante.',
        body: 'Al crear el pedido, el stock queda reservado en el depósito elegido. Desde el detalle generás el remito (parcial o total, mueve el stock) y facturás por tramos: sin entrega inmediata el stock sale por el remito; con entrega inmediata sale por la venta.',
        tip: 'Cuando todo está facturado y remitido, el pedido se cierra solo. También podés duplicarlo, cerrarlo/reabrirlo y armar el mail al cliente.',
      },
    ],
  });
}
