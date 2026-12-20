import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerProyectosTours() {
  registerTour({
    id: 'proyectos-guia',
    category: '8. Proyectos y Productividad',
    order: 80,
    moduleId: 'proyectos',
    perm: 'proyectos.ver',
    title: 'Proyectos, Tareas y Calendario',
    description: 'Aprendé a crear un proyecto, dividirlo en etapas y tareas, cargar horas de trabajo y ver tus fechas.',
    steps: [
      {
        id: 'pry-list',
        route: '/proyectos',
        target: '[data-tour="page-header"]',
        title: 'Proyectos y Etapas (Hitos)',
        whatIsIt: 'Acá agrupás trabajos largos para un cliente, un lanzamiento o una mejora interna.',
        body: 'Cada proyecto muestra cuántas tareas ya terminaste, si hay atrasos y cuántas horas llevás cargadas. Tocá cualquier fila para abrir su ficha completa.',
        tip: 'En la pestaña Rentabilidad podés facturar las horas pendientes directo como un borrador de venta.',
      },
      {
        id: 'pry-midia',
        route: '/tareas',
        target: '[data-tour="page-header"]',
        title: 'Tareas: tu foco de hoy',
        whatIsIt: 'Tu lista corta con lo que estás haciendo hoy o lo que vence hoy, dentro de Tareas.',
        body: 'Usá el alcance Hoy para ver solo lo tuyo de hoy, cambiá el estado de una tarea directo en la tabla o usá el botón + para anotar los minutos que trabajaste.',
      },
      {
        id: 'pry-cal',
        route: '/proyectos/calendario',
        target: '[data-tour="page-header"]',
        title: 'Calendario de Proyectos',
        whatIsIt: 'Reúne en un solo lugar reuniones, entregas, hitos y vencimientos de tareas, vencimientos de facturas, suscripciones, requerimientos y vencimientos de flotas.',
        body: 'Cambiá entre vista Mes, Semana o Agenda y hacé clic en cualquier día para agendar una reunión o recordatorio.',
      },
      {
        id: 'pry-actividad',
        route: '/proyectos',
        target: '[data-tour="page-header"]',
        title: 'Actividad y cambios (Chatter)',
        whatIsIt: 'Cada proyecto, venta, compra, tarea, caso o suscripción guarda una línea de tiempo con notas, adjuntos y cambios de campos.',
        body: 'Abrí la solapa Actividad del proyecto para ver quién cambió qué y cuándo, dejar una nota o adjuntar un archivo sin salir de la ficha.',
      },
      {
        id: 'pry-feed-ics',
        route: '/proyectos/calendario',
        target: '[data-tour="btn-primary-action"]',
        title: 'Suscribir el calendario en tu teléfono o Google Calendar',
        whatIsIt: 'Un enlace privado (.ics) con los vencimientos del calendario unificado, revocable cuando quieras.',
        body: 'Generá el enlace desde Configuración, sección de feeds de calendario, y pegalo en la app de calendario que uses: se actualiza solo.',
        tip: 'El enlace es secreto: si se filtra, revocá el feed y generá uno nuevo.',
      },
    ],
  });

  registerTour({
    id: 'proyectos-docs-hojas',
    category: '8. Proyectos y Productividad',
    order: 81,
    moduleId: 'proyectos',
    perm: 'proyectos.ver',
    title: 'Base de Conocimiento, Hojas y Tableros',
    description: 'Cómo redactar guías e informes para imprimir, armar planillas con cuentas y personalizar tu tablero.',
    steps: [
      {
        id: 'pry-docs',
        route: '/proyectos/documentos',
        target: '[data-tour="page-header"]',
        title: 'Base de Conocimiento e Informes',
        whatIsIt: 'Espacio para guardar guías del equipo, minutas de reunión e informes de avance.',
        body: 'En los informes podés tocar "Insertar resumen de métricas" para pegar los números reales del proyecto y descargarlo listo para imprimir o firmar.',
      },
      {
        id: 'pry-hojas',
        route: '/proyectos/hojas',
        target: '[data-tour="page-header"]',
        title: 'Tablas y Hojas de Cálculo',
        whatIsIt: 'Planillas simples dentro del sistema con columnas de texto, números, fechas o importes.',
        body: 'Podés usar cuentas como =SUMA(C1:C5), =PROMEDIO(B1:B4) o =SI(B1>0;100;0) y exportar o importar archivos CSV.',
      },
      {
        id: 'pry-tableros',
        route: '/proyectos/tableros',
        target: '[data-tour="page-header"]',
        title: 'Tableros y Productividad del Equipo',
        whatIsIt: 'Armá tu propia vista combinando bloques de indicadores, gráficos de horas, tareas y calendario.',
        body: 'En la pestaña Productividad del Equipo ves cuánto cumplió cada persona en fecha y cuántas horas cargó.',
      },
    ],
  });

  registerTour({
    id: 'proyectos-expedientes-contratos',
    category: '8. Proyectos y Productividad',
    order: 82,
    moduleId: 'proyectos',
    perm: 'proyectos.ver',
    title: 'Expedientes, Contratos y Firma Electrónica',
    description: 'Organizá documentos en expedientes, armá contratos desde plantillas y envialos a firmar.',
    steps: [
      {
        id: 'pry-exp',
        route: '/proyectos/expedientes',
        target: '[data-tour="page-header"]',
        title: 'Expedientes y Carpetas',
        whatIsIt: 'Carpetas ordenadas por cliente o proyecto donde se juntan contratos, archivos, documentos y tareas.',
        body: 'Hacé clic en cualquier expediente para ver todo lo que tiene guardado adentro.',
      },
      {
        id: 'pry-ctr',
        route: '/proyectos/contratos',
        target: '[data-tour="page-header"]',
        title: 'Contratos, Plantillas y Cláusulas',
        whatIsIt: 'Creá cláusulas reutilizables y plantillas que completan solas el nombre, CUIT y domicilio del cliente.',
        body: 'Desde un contrato podés generar un borrador de venta, revisar vencimientos próximos o abrir "Firmar / Firmas" para que lo aprueben internamente o desde un enlace enviado al cliente.',
      },
    ],
  });
}
