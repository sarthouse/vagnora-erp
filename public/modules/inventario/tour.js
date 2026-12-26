import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerInventarioTours() {
  registerTour({
    id: 'inventario-productos',
    category: '2. Catálogo, Stock y Contactos',
    order: 21,
    perm: 'inventario.ver',
    title: 'Tipos de Productos, Plantillas y Variantes',
    description: 'Diferencia entre Almacenable, Consumible y Servicio, más cómo armar talles/colores.',
    steps: [
      {
        id: 'inv-prod-new',
        route: '/productos',
        target: '[data-tour="btn-primary-action"]',
        title: 'Plantillas y Variantes',
        whatIsIt: 'La plantilla es el producto general (ej. "Bota Chelsea") y las variantes son sus combinaciones (ej. Negro 39, Negro 40).',
        body: 'Creá primero la plantilla con nombre, categoría, costo y precio base. Adentro podés generar variantes por talle/color o dejar una variante única.',
        tip: 'Activá "Se vende", "Se compra" o "Se fabrica" según corresponda: así el sistema sabe en qué pantallas mostrar ese producto.',
      },
      {
        id: 'inv-prod-tipos',
        route: '/productos',
        target: '[data-tour="data-table"]',
        title: 'Los 3 Tipos de Producto: Almacenable, Consumible y Servicio',
        whatIsIt: 'Define si el sistema controla stock físico o no.',
        body: 'Elegí "Almacenable" para mercadería o insumos con stock real; "Consumible" para insumos menores que comprás sin llevar conteo estricto; y "Servicio" para fletes, envíos o mano de obra.',
        tip: 'Solo los productos Almacenables bloquean entregas cuando no hay stock disponible.',
      },
    ],
  });

  registerTour({
    id: 'inventario-stock',
    category: '2. Catálogo, Stock y Contactos',
    order: 22,
    perm: 'inventario.ver',
    title: 'Stock Disponible vs Futuro, Ajustes y Remitos',
    description: 'Cómo leer existencias reales, ajustar stock, trasladar entre depósitos y emitir remitos.',
    steps: [
      {
        id: 'inv-existencias',
        route: '/inventario',
        target: '[data-tour="data-table"]',
        title: 'Stock Físico vs Disponible vs Futuro',
        whatIsIt: 'Muestra cuánto tenés hoy, cuánto está reservado y cuánto está por entrar.',
        body: 'Stock Disponible = Físico menos Reservado (comprometido en ventas/órdenes). Stock Futuro suma además las compras y órdenes de producción en camino.',
        tip: 'Para entregas físicas y tiendas online (WooCommerce / Mercado Libre) siempre manda el Stock Disponible.',
      },
      {
        id: 'inv-flujo',
        route: '/inventario/flujo-stock',
        target: '[data-tour="page-header"]',
        title: 'Matriz de Flujo de Stock',
        whatIsIt: 'Proyecta semana a semana cómo va a evolucionar tu stock con las entradas y salidas planificadas.',
        body: 'Usala para anticipar quiebres de stock antes de quedarte sin mercadería.',
        tip: 'Podés filtrar por categoría o producto específico.',
      },
      {
        id: 'inv-ops',
        route: '/operaciones-stock',
        target: '[data-tour="btn-primary-action"]',
        title: 'Operaciones de Stock, Traslados y Remitos',
        whatIsIt: 'Registra todo movimiento físico que no sea una factura directa: ajustes, traslados entre depósitos y remitos a taller.',
        body: 'Creá una operación eligiendo el tipo (Ajuste, Traslado o Remito), origen, destino y cantidades. Al confirmar, se mueve el stock y se habilita el Remito PDF.',
        tip: 'Si un depósito exige lote, el sistema te pedirá indicar el lote y no te dejará quedar en negativo. Al confirmar una recepción de compra, la mercadería también queda valuada en Contabilidad (Bienes de Cambio); al entregar una venta, ese costo pasa a gasto.',
      },
      {
        id: 'inv-cats',
        route: '/inventario/categorias',
        target: '[data-tour="page-header"]',
        title: 'Catálogos rápidos (Categorías, Variantes, Unidades, Depósitos)',
        whatIsIt: 'Son tablas de configuración con edición directa tipo planilla.',
        body: 'Escribí directo en la última fila vacía de la tabla para agregar una categoría, atributo o depósito nuevo sin abrir ventanas.',
        tip: 'Si una categoría o depósito ya se usó en movimientos, desactivalo en lugar de borrarlo.',
      },
    ],
  });
}
