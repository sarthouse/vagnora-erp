import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerMpTours() {
  registerTour({
    id: 'mp-guia',
    category: '8. Integraciones e Importación Masiva',
    order: 83,
    moduleId: 'mercadopago',
    perm: 'tesoreria.ver',
    title: 'Ver el extracto y los pagos de Mercado Pago en el ERP',
    description: 'Descargá el extracto de tu cuenta de Mercado Pago y mirá ingresos, egresos, comisiones e impuestos ya clasificados por rubro, sin salir del sistema.',
    steps: [
      {
        id: 'mp-cfg',
        route: '/mercadopago',
        target: '[data-tour="page-header"]',
        title: 'Paso 1: Cargá tu token de Mercado Pago',
        whatIsIt: 'Es la llave que usa el sistema para pedir tus movimientos a Mercado Pago, igual que en la carpeta de reportes.',
        body: 'En la pestaña Configuración pegá el token de acceso de tu aplicación de Mercado Pago y guardá. El sistema lo muestra siempre enmascarado y te pide tu contraseña para cambiarlo. Con el botón Probar conexión verificás que la llave funciona.',
        tip: 'Si todavía no tenés el token, creá una aplicación en el panel de desarrolladores de Mercado Pago. Podés cargar varias cuentas (una por tienda) con Agregar cuenta, acá en Configuración: cada una guarda su propio token y sus movimientos quedan separados.',
      },
      {
        id: 'mp-extracto',
        route: '/mercadopago',
        placement: 'center',
        title: 'Paso 2: Descargá el extracto de cuenta',
        whatIsIt: 'El extracto es la lista completa de movimientos liquidados en tu cuenta: ventas, transferencias, pagos, publicidad e impuestos.',
        body: 'Elegí cuántos días querés traer y tocá Descargar extracto. Mercado Pago prepara el archivo en unos segundos y el sistema lo importa solo, ya clasificado por rubro. También podés importar un archivo CSV que hayas descargado antes.',
        tip: 'La descarga no crea ventas ni cobros en el ERP: primero quedan guardados como movimientos para revisar y conciliar.',
      },
      {
        id: 'mp-pagos',
        route: '/mercadopago',
        placement: 'center',
        title: 'Paso 3: Revisá pagos, comisiones e impuestos',
        whatIsIt: 'Cada pago recibido muestra el monto bruto, la comisión de Mercado Pago, el costo de las cuotas, los impuestos y el neto que llegó a tu cuenta.',
        body: 'Con Importar pagos traés el detalle pago por pago. Usá los filtros por estado o por rubro para encontrar diferencias entre lo vendido y lo acreditado.',
        tip: 'Los movimientos anteriores a la fecha de corte histórico configurada quedan marcados como históricos y no afectan la operación actual.',
      },
    ],
  });
}
