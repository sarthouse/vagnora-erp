import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerMeliTours() {
  registerTour({
    id: 'meli-guia',
    category: '8. Integraciones e Importación Masiva',
    order: 82,
    moduleId: 'mercadolibre',
    perm: 'comercial.ver',
    title: 'Configurar Mercado Libre e Importar Publicaciones y Órdenes',
    description: 'Conexión segura con tu cuenta de vendedor, vinculación de variantes, stock sincronizado y facturación de órdenes.',
    steps: [
      {
        id: 'meli-cfg',
        route: '/mercadolibre',
        target: '[data-tour="page-header"]',
        title: 'Paso 1: Conectar tu cuenta de Mercado Libre',
        whatIsIt: 'Vincula tu cuenta de vendedor de forma segura sin guardar tu contraseña.',
        body: 'Cargá el identificador de tu aplicación y su clave secreta (solo administrador) y autorizá la aplicación en Mercado Libre. El sistema renueva la conexión automáticamente cuando vence.',
        tip: 'Podés conectar más de una cuenta de Mercado Libre por empresa.',
      },
      {
        id: 'meli-pubs',
        route: '/mercadolibre',
        placement: 'center',
        title: 'Paso 2: Importar y vincular Publicaciones',
        whatIsIt: 'Asocia cada publicación/variante de Mercado Libre con tu producto real en Vanguard.',
        body: 'Importá tus publicaciones activas y vinculalas con tus variantes locales para que cada venta local o de ML actualice el stock compartido.',
        tip: 'Si una publicación no está vinculada, no podrá descontar ni actualizar el stock automáticamente.',
      },
      {
        id: 'meli-ord',
        route: '/mercadolibre',
        placement: 'center',
        title: 'Paso 3: Procesar Órdenes y Datos de Facturación',
        whatIsIt: 'Descarga tus ventas de Mercado Libre con los datos fiscales del comprador (billing_info).',
        body: 'Activá la búsqueda automática de órdenes o importalas manualmente. Cada orden trae el cliente, CUIT/DNI y provincia ya cargados para facturar rápido.',
        tip: 'Ante errores temporales 429/500 de Mercado Libre, el sistema tolera el fallo y reintenta en el siguiente ciclo.',
      },
    ],
  });
}
