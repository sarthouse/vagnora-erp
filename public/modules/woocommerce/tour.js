import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerWooTours() {
  registerTour({
    id: 'woo-guia',
    category: '8. Integraciones e Importación Masiva',
    order: 81,
    moduleId: 'woocommerce',
    perm: 'ventas.ver',
    title: 'Configurar WooCommerce e Importar Productos, Clientes, Cupones y Pedidos',
    description: 'Conexión multi-tienda, prueba de conexión, importación sin duplicados y sincronización de stock.',
    steps: [
      {
        id: 'woo-cfg',
        route: '/woo',
        target: '[data-tour="page-header"]',
        title: 'Paso 1: Configurar Tienda y Probar Conexión',
        whatIsIt: 'Conecta tu tienda online WooCommerce (o varias tiendas por empresa) con Vagnora.',
        body: 'Ingresá la URL de la tienda, la Clave de acceso y la Clave secreta, y la Fecha de Corte Histórico (para no importar pedidos viejos de años pasados). Tocá "Probar conexión" antes de sincronizar. En Avanzado podés mapear los campos de documento y tipo de documento de tu tienda: los dígitos mandan (11 = CUIT/CUIL, 7-8 = DNI Consumidor Final), y el interruptor “Validar CUIT en padrón ARCA” contrasta el CUIT contra el padrón oficial al importar.',
        tip: 'Usá el modo de prueba/simulación o una fecha de corte reciente la primera vez para validar que todo entre ordenado. Solo los estados Procesando, Completado, En espera y Pendiente de pago crean venta; un pedido cancelado o borrador se guarda sin facturar.',
      },
      {
        id: 'woo-imp',
        route: '/woo',
        placement: 'center',
        title: 'Paso 2: Importar Productos, Clientes, Cupones y Pedidos',
        whatIsIt: 'Trae desde WooCommerce hacia Vagnora todo lo que ya tenés en la web.',
        body: 'Importá en este orden: 1) Catálogo/Variaciones (o vinculá productos existentes), 2) Clientes (omite automáticamente suscriptores que nunca compraron), 3) Cupones y 4) Pedidos (crea Venta + Cobro automáticamente).',
        tip: 'La importación es idempotente: si la corrés dos veces, no duplica clientes ni pedidos. El mismo cliente se reconoce entre canales por documento o correo, así no quedan fichas duplicadas entre WooCommerce y Mercado Libre.',
      },
      {
        id: 'woo-sync',
        route: '/woo',
        placement: 'center',
        title: 'Paso 3: Sincronización de Stock, Backorders y Reintentos',
        whatIsIt: 'Mantiene actualizado el stock y los precios en WooCommerce cuando vendés en el local.',
        body: 'El sistema envía tu Stock Disponible y respeta la configuración de backorders de cada producto: si no permite pedidos sin stock, la venta espera en Presupuesto; si avisa, queda asentado para avisarle al cliente. Si algún pedido falló al entrar, queda marcado en la pestaña Pedidos (filtro Con error) y se reprocesa con 1 clic.',
        tip: 'Si un producto falla en WooCommerce por red, tu venta local nunca se pierde ni se revierte.',
      },
      {
        id: 'woo-ana',
        route: '/woo',
        placement: 'center',
        title: 'Paso 4: Analítica de la Tienda',
        whatIsIt: 'Cómo viene vendiendo tu tienda online, con período a elección.',
        body: 'En la pestaña Analítica ves la evolución de la facturación por día, semana o mes (con gráfico), la comparación contra el período anterior, y los rankings de productos, provincias y envíos. Elegí fechas Desde/Hasta para enfocarte en un tramo puntual.',
        tip: 'Las alertas de arriba resumen pedidos en backorder, errores de sincronización y productos sin vincular.',
      },
      {
        id: 'woo-pedidos',
        route: '/woo',
        placement: 'center',
        title: 'Paso 5: Pedidos, reserva al ingresar y generación revisable',
        whatIsIt: 'Cada pedido muestra por separado si ya se facturó y si ya se entregó, con el filtro «Sin facturar» para encontrar rápido los pendientes.',
        body: 'Si activás «Reservar stock al ingresar», un pedido que todavía no se puede facturar (por ejemplo pago pendiente) reserva el stock del depósito apenas entra, sin crear la venta: se ve con la insignia Reservado y se libera sola al facturar o cancelar. Al crear la venta desde el detalle podés revisar antes la entrega, el cobro y el depósito; y desde la grilla podés crear ventas de varios pedidos elegidos en lote. Si una venta se anula, «Marcar no facturado» desvincula el pedido para volver a facturarlo.',
        tip: 'La píldora «Sin facturar» no muestra los ya facturados: es el filtro diario para barrer pendientes.',
      },
      {
        id: 'woo-global',
        route: '/woo',
        placement: 'center',
        title: 'Paso 6 (opcional): Una tienda, dos empresas',
        whatIsIt: 'Si dos empresas venden en la misma tienda física, la conexión se comparte una sola vez y cada pedido se despacha a la empresa dueña de su método de pago.',
        body: 'En Configuración agrupá las tiendas actuales en una tienda global (botón «Agrupar tiendas actuales»): queda una sola conexión/polling/webhook y cada perfil conserva sus métodos de pago, su diario y su CUIT. Solo un perfil publica stock y precios en la tienda física.',
        tip: 'La migración es idempotente y la credencial se rota una sola vez para toda la tienda.',
      },
    ],
  });
}
