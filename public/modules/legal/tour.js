import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerLegalTours() {
  registerTour({
    id: 'legal-guia',
    category: '9. Configuración, Fiscal y Auditoría',
    order: 95,
    perm: 'legal.ver',
    title: 'Cómo trabajar sociedades, expedientes, participaciones y libros',
    description: 'Bóveda cifrada, intimaciones, libro de participaciones, comunicaciones, concursos y libros de actas.',
    steps: [
      {
        id: 'leg-sociedades',
        route: '/legal',
        target: '[data-tour="page-header"]',
        title: 'Paso 1: Sociedades y expedientes',
        whatIsIt: 'La ficha de cada sociedad (tipo, CUIT, mandatos) y los expedientes judiciales o administrativos con movimientos y vencimientos.',
        body: 'Creá la sociedad y, desde Expedientes, abrí cada causa con su carátula, juzgado y próximos vencimientos. Los documentos sensibles van cifrados en la bóveda, con acceso privado por usuario o grupo.',
        tip: 'Un expediente de tipo concurso o quiebra es la base del detalle concursal (etapas Ley 24.522 y créditos verificados).',
      },
      {
        id: 'leg-societario',
        route: '/legal',
        target: '[data-tour="btn-primary-action"]',
        title: 'Paso 2: Participaciones, borradores y libros',
        whatIsIt: 'En la pestaña Societario viven el libro de participaciones, los borradores legales desde plantilla y los libros de actas.',
        body: 'Cargá cada titular (acciones o cuotas): el % del capital se calcula solo. Los movimientos (emisión, transferencia, prenda) quedan asentados con fecha e instrumento. El acta nace como borrador desde plantilla con los datos de la sociedad, se aprueba y se asienta en el libro con el folio siguiente.',
        tip: 'Lo asentado en un libro no se borra: se anula con fundamento y el folio se conserva.',
      },
      {
        id: 'leg-comunicaciones',
        route: '/legal',
        target: '[data-tour="page-header"]',
        title: 'Paso 3: Comunicaciones y actuaciones',
        whatIsIt: 'Registro de comunicaciones a socios y publicaciones registrales con vencimiento, y actuaciones de terceros (peritos, inspecciones, sindicatura).',
        body: 'Cada comunicación lleva tipo, canal, destinatarios y fecha límite; la constancia se adjunta como documento cifrado. Las actuaciones registran plazo, informe y honorarios contra el expediente o la sociedad.',
        tip: 'El sistema registra y alerta vencimientos; la publicación/edictos la hacés vos en el medio que corresponda.',
      },
    ],
  });
}
