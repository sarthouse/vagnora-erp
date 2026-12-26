import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerEopTours() {
  registerTour({
    id: 'eop-guia',
    category: '5. Producción (Recetas y Órdenes)',
    order: 59,
    perm: 'eop.ver',
    title: 'Cómo funcionan las Órdenes Firmadas (e-OP) con el taller',
    description: 'Comunicaciones oficiales con acuse, declaraciones de avance y diligencia debida del taller externo.',
    steps: [
      {
        id: 'eop-panel',
        route: '/eop',
        target: '[data-tour="page-header"]',
        title: 'Paso 1: El panel de órdenes firmadas',
        whatIsIt: 'Las comunicaciones formales con el taller externo quedan asentadas con acuse, en vez de mensajes sueltos.',
        body: 'Desde acá seguís qué se le comunicó al taller, cuándo y con qué constancia, atado a cada orden de producción tercerizada.',
        tip: 'El detalle de cada etapa (consumos, mermas y costo real) vive en la orden de producción; e-OP es la capa formal de comunicación.',
      },
      {
        id: 'eop-acuse',
        route: '/eop',
        target: '[data-tour="btn-primary-action"]',
        title: 'Paso 2: Acuses y diligencia',
        whatIsIt: 'Declaraciones de avance del taller y controles de diligencia debida antes de seguir enviando trabajo.',
        body: 'El taller declara avances (§ MRP) y el sistema registra la diligencia: qué se verificó, cuándo y con qué resultado, para sostener el vínculo en una auditoría.',
        tip: 'Sin acuse asentado, una instrucción al taller no tiene constancia: registrala antes de reclamar cumplimiento.',
      },
    ],
  });
}
