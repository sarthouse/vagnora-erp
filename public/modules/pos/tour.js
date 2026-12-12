import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerPosTours() {
  registerTour({
    id: 'pos-guia',
    category: '3. Compras, Ventas y POS',
    order: 33,
    moduleId: 'pos',
    perm: 'ventas.ver',
    title: 'Cómo usar el Punto de Venta (POS) en Mostrador',
    description: 'Apertura de caja, venta rápida con escáner, cobro multipago, ticket 80mm y arqueo de cierre.',
    steps: [
      {
        id: 'pos-abrir',
        route: '/pos',
        target: '[data-tour="page-header"]',
        title: 'Paso 1: Abrir Sesión de Caja',
        whatIsIt: 'Registra el horario de inicio del turno y cuánto efectivo inicial ("cambio") hay en el cajón.',
        body: 'Antes de poder cobrar en mostrador, abrí tu caja indicando la cuenta de efectivo y el saldo inicial.',
        tip: 'Cada empresa maneja sus propias cajas de mostrador de forma aislada.',
      },
      {
        id: 'pos-vender',
        route: '/pos',
        placement: 'center',
        title: 'Paso 2: Cargar productos, cobrar y emitir Ticket',
        whatIsIt: 'Está optimizado para vender rápido en mostrador usando buscador o lector de código de barras.',
        body: 'Escaneá o buscá productos, ajustá cantidades o descuentos, elegí uno o varios medios de cobro (ej. mitad Efectivo y mitad Transferencia) y confirmá para descontar stock e imprimir el ticket 80mm / ESC-POS.',
        tip: 'Al final del día hacé el Cierre de Caja contando el efectivo real para detectar al instante si hubo sobrante o faltante.',
      },
    ],
  });
}
