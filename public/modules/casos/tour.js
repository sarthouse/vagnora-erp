import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerCasosTours() {
  registerTour({
    id: 'casos-guia',
    category: 'Casos y RMA',
    order: 90,
    moduleId: 'casos',
    perm: 'casos.ver',
    title: 'Casos, reclamos y RMA',
    description: 'Cómo abrir, seguir y cerrar un reclamo, diferencia o devolución con trazabilidad.',
    steps: [
      {
        id: 'cas-agenda',
        route: '/casos',
        target: '[data-tour="page-header"]',
        title: 'Agenda de casos',
        whatIsIt: 'Todos los reclamos, devoluciones y diferencias en una sola lista filtrable por estado y tipo.',
        body: 'Creá un caso, elegí el tipo (reclamo, devolución, garantía), vinculá el contacto y, si aplica, la venta o el remito involucrado.',
      },
      {
        id: 'cas-detalle',
        route: '/casos',
        target: '[data-tour="btn-primary-action"]',
        title: 'Seguimiento y cierre',
        whatIsIt: 'Cada caso avanza por estados con notas, adjuntos y cambios registrados en su línea de tiempo.',
        body: 'Actualizá el estado a medida que se resuelve; al cerrar queda asentado el motivo y la fecha, listo para auditar.',
        tip: 'Si el caso nace de una venta, vincularla permite ver el comprobante, el stock devuelto y el cobro relacionado.',
      },
    ],
  });
}
