import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerContactosTours() {
  registerTour({
    id: 'contactos-guia',
    category: '2. Catálogo, Stock y Contactos',
    order: 20,
    perm: 'contactos.ver',
    title: 'Cómo cargar Clientes, Proveedores y Talleres',
    description: 'Uso del padrón único de contactos, condición IVA, provincia y sucursales de entrega.',
    steps: [
      {
        id: 'cnt-list',
        route: '/contactos',
        target: '[data-tour="btn-primary-action"]',
        title: 'Padrón Único de Contactos',
        whatIsIt: 'Todos los terceros del negocio (clientes, proveedores y talleres externos) viven en una sola agenda.',
        body: 'Hacé clic en el botón principal para dar de alta un contacto nuevo, o tocá cualquier fila existente para ver su cuenta corriente y editar sus datos.',
        tip: 'No hace falta crear dos veces a la misma empresa si le comprás y le vendés: marcá ambos roles en la misma ficha.',
      },
      {
        id: 'cnt-datos',
        route: '/contactos',
        target: '[data-tour="data-table"]',
        title: 'Datos fiscales clave: CUIT, IVA y Provincia',
        whatIsIt: 'Son los datos que usa el sistema para facturar e imputar impuestos correctamente.',
        body: 'Asegurate de cargar el Tipo de Documento (CUIT/DNI), la Condición IVA (Responsable Inscripto, Monotributo, Exento o Consumidor Final) y la Provincia.',
        tip: 'Si un contacto ya tiene facturas o pagos, nunca se borra: se desactiva (activo = 0) para conservar su historial contable.',
      },
    ],
  });
}
