import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerFlotasTours() {
  registerTour({
    id: 'flotas-guia',
    category: 'Flotas y Hojas de Ruta',
    order: 95,
    moduleId: 'flotas',
    perm: 'flotas.ver',
    title: 'Vehículos, vencimientos y hojas de ruta',
    description: 'Cómo cargar vehículos con sus vencimientos y armar el recorrido de entregas del día.',
    steps: [
      {
        id: 'flo-vehiculos',
        route: '/flotas',
        target: '[data-tour="page-header"]',
        title: 'Vehículos y vencimientos',
        whatIsIt: 'La flota registrada con patente única, transportista y vencimientos de VTV, seguro y ruta.',
        body: 'Cargá cada vehículo y sus fechas de vencimiento: aparecen automáticamente en el Calendario unificado para que no se te pase ninguna.',
      },
      {
        id: 'flo-hojas',
        route: '/flotas',
        target: '[data-tour="btn-primary-action"]',
        title: 'Hojas de ruta con paradas',
        whatIsIt: 'El recorrido del día: un vehículo, un chofer y las paradas ordenadas de cada entrega.',
        body: 'Agregá paradas desde los remitos en borrador y el sistema copia la dirección y las coordenadas del cliente; cada parada abre directo en Google Maps o Waze.',
        tip: 'Confirmá la hoja antes de salir y marcala Completada al volver; las paradas Omitidas quedan registradas.',
      },
    ],
  });
}
