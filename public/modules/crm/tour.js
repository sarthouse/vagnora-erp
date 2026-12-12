import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerCrmTours() {
  registerTour({
    id: 'crm-guia',
    category: '7. CRM y Comisiones',
    order: 70,
    moduleId: 'crm',
    perm: 'ventas.ver',
    title: 'Cómo funciona el CRM, Lista de Espera y Comisiones',
    description: 'Embudo de oportunidades, conversión a presupuesto, alertas de reposición, RFM y comisiones.',
    steps: [
      {
        id: 'crm-pipe',
        route: '/crm/pipeline',
        target: '[data-tour="page-header"]',
        title: 'Embudo de Oportunidades (Pipeline)',
        whatIsIt: 'Te ayuda a hacer seguimiento de posibles ventas antes de que se cierren.',
        body: 'Creá oportunidades por cliente con monto estimado, movelas por etapas (Nuevo → Calificado → Propuesta → Ganado/Perdido) y convertí una oportunidad en Presupuesto/Venta con 1 clic.',
        tip: 'Si marcás una oportunidad como Perdida, el sistema te pide el motivo para aprender por qué se pierden ventas.',
      },
      {
        id: 'crm-espera',
        route: '/crm/pipeline',
        placement: 'center',
        title: 'Lista de Espera por Stock',
        whatIsIt: 'Anota a clientes interesados en un producto que hoy está sin stock.',
        body: 'Cuando un cliente pida algo agotado, agregalo a la lista de espera. Apenas ingreses mercadería de ese producto (por compra o producción), el sistema dispara un aviso automático.',
        tip: 'Así no perdés ventas por falta temporal de stock.',
      },
      {
        id: 'crm-ana',
        route: '/crm/analiticas',
        target: '[data-tour="page-header"]',
        title: 'Analíticas RFM y Campañas de Reactivación',
        whatIsIt: 'Clasifica a tus clientes según qué tan reciente, frecuente y grande es su compra.',
        body: 'Detectá clientes VIP o clientes dormidos que hace meses no compran y enviá campañas por WhatsApp o FluentCRM (respetando opt-out).',
        tip: 'Podés revisar el estado de envíos en la bandeja de salida (outbox) y reintentar si falló alguno.',
      },
      {
        id: 'crm-com',
        route: '/crm/comisiones',
        target: '[data-tour="page-header"]',
        title: 'Comisiones de Vendedores',
        whatIsIt: 'Calcula automáticamente cuánto le corresponde cobrar a cada vendedor sobre sus ventas confirmadas.',
        body: 'Configurá reglas de comisión (% por venta o producto), revisá las comisiones devengadas (se descuentan solas ante Notas de Crédito) y liquidalas por Tesorería o Nómina.',
        tip: 'Vinculá Usuario ↔ Contacto ↔ Empleado para que la liquidación dual funcione sin cargar datos extra.',
      },
    ],
  });
}
