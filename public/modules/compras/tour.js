import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerComprasTours() {
  registerTour({
    id: 'compras-guia',
    category: '3. Compras, Ventas y POS',
    order: 30,
    perm: 'compras.ver',
    title: 'Cómo cargar Órdenes de Compra, Compras y Notas de Crédito',
    description: 'Diferencia entre Orden de Compra y Factura de Compra, recepción parcial y devoluciones.',
    steps: [
      {
        id: 'cmp-oc',
        route: '/ordenes-compra',
        target: '[data-tour="btn-primary-action"]',
        title: 'Paso 1 (Opcional): Orden de Compra a Proveedor',
        whatIsIt: 'Es el pedido previo que le enviás al proveedor antes de que llegue la mercadería o la factura.',
        body: 'Cargá proveedor y productos con sus costos pactados. Cuando llegue la mercadería (total o parcial), tocá "Convertir a Compra" desde la orden.',
        tip: 'La Orden de Compra por sí sola NO suma deuda ni stock físico hasta que la recibís o convertís en Compra.',
      },
      {
        id: 'cmp-fact',
        route: '/compras',
        target: '[data-tour="btn-primary-action"]',
        title: 'Paso 2: Cargar Factura de Compra',
        whatIsIt: 'Registra el comprobante real del proveedor, ingresa stock al depósito y genera la deuda a pagar.',
        body: 'Elegí Proveedor, Diario (Fiscal si tiene factura AFIP o Interno si es control interno), cargá los productos, impuestos/percepciones y confirmá.',
        tip: 'Al confirmar una compra con productos almacenables, el stock sube automáticamente y se actualiza el último costo.',
      },
      {
        id: 'cmp-nc',
        route: '/compras/notas-credito',
        target: '[data-tour="page-header"]',
        title: 'Notas de Crédito y Débito de Proveedores',
        whatIsIt: 'Sirven para registrar devoluciones de mercadería o descuentos posteriores sobre una compra confirmada.',
        body: 'Creá una Nota de Crédito vinculada a la compra original. Si es por devolución, descuenta el stock; si es por bonificación económica, solo reduce tu deuda.',
        tip: 'Nunca borres una compra confirmada si tiene pagos o stock movido: corregila siempre con Nota de Crédito.',
      },
    ],
  });
}
