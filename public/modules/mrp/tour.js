import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerMrpTours() {
  registerTour({
    id: 'mrp-recetas',
    category: '5. Producción (Recetas y Órdenes)',
    order: 50,
    moduleId: 'mrp',
    perm: 'produccion.ver',
    title: 'Cómo armar Etapas y Recetas de Productos (BOM)',
    description: 'Definí procesos de fabricación, talleres, insumos necesarios y costos por unidad.',
    steps: [
      {
        id: 'mrp-etapas',
        route: '/produccion/etapas',
        target: '[data-tour="page-header"]',
        title: 'Paso 1: Etapas de Producción',
        whatIsIt: 'Son los pasos por los que pasa un producto al fabricarse (ej. Corte, Aparado, Armado, Empaque).',
        body: 'Definí tus etapas estándar indicando si suelen hacerse en taller propio o en un taller externo.',
        tip: 'Un buen listado de etapas te permite medir en qué parte de la fábrica está frenada cada orden.',
      },
      {
        id: 'mrp-receta',
        route: '/recetas',
        target: '[data-tour="btn-primary-action"]',
        title: 'Paso 2: Crear una Receta de Producto',
        whatIsIt: 'Es la "fórmula" que indica qué insumos y cuánta cantidad se necesitan para fabricar un producto terminado.',
        body: 'Elegí el producto fabricable, indicá la cantidad base (ej. 1 par o 10 unidades), agregá las etapas y cargá los insumos con su merma esperada.',
        tip: 'Podés imprimir la Ficha Técnica PDF con fotos de cada etapa para entregarla en planta o taller.',
      },
    ],
  });

  registerTour({
    id: 'mrp-pedidos-ordenes',
    category: '5. Producción (Recetas y Órdenes)',
    order: 51,
    moduleId: 'mrp',
    perm: 'produccion.ver',
    title: 'Cómo cargar requerimientos y órdenes de producción (OP)',
    description: 'Desde el requerimiento con curvas de talles hasta el consumo de insumos y el ingreso de producto terminado.',
    steps: [
      {
        id: 'mrp-pedidos',
        route: '/requerimientos',
        target: '[data-tour="btn-primary-action"]',
        title: 'Requerimientos de producción y curvas de talles',
        whatIsIt: 'Registra requerimientos de producción (por ejemplo, 50 pares repartidos por talle) antes o junto con la fabricación.',
        body: 'Creá un requerimiento, cargá la curva de cantidades por variante y generá las Órdenes de Producción asociadas en un clic.',
        tip: 'Si ya tenés stock disponible de algunas variantes, el pedido muestra exactamente qué falta fabricar.',
      },
      {
        id: 'mrp-ordenes',
        route: '/ordenes',
        target: '[data-tour="btn-primary-action"]',
        title: 'Cargar y ejecutar una Orden de Producción (OP)',
        whatIsIt: 'Es la orden de trabajo que consume insumos del depósito y da de alta el producto terminado.',
        body: 'Elegí la receta y cantidad a fabricar. Al planificar/iniciar la orden se reservan/consumen los insumos de cada etapa; cuando termina, registrás el ingreso (parcial o total) al depósito.',
        tip: 'Si un insumo se desperdicia de más, registralo como Merma en la etapa para mantener exacto tu inventario y costo real.',
      },
      {
        id: 'mrp-crono',
        route: '/cronograma',
        target: '[data-tour="page-header"]',
        title: 'Cronograma y Pendientes de Compra',
        whatIsIt: 'Te avisa qué insumos faltan comprar para cumplir con las órdenes planificadas.',
        body: 'Revisá /cronograma y /pendientes para ver faltantes por fecha y disparar Órdenes de Compra a proveedores.',
        tip: 'Revisar esto antes de largar la semana evita frenar la producción por falta de materiales.',
      },
    ],
  });
}
