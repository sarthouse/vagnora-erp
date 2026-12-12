import { registerTour } from '../../lib/engine/tourEngine.js';

export function registerAfipTours() {
  registerTour({
    id: 'afip-guia',
    category: '9. Configuración, Fiscal y Auditoría',
    order: 91,
    moduleId: 'afip',
    perm: 'contabilidad.ver',
    title: 'Facturación Electrónica AFIP / ARCA, Impuestos y Libros IVA',
    description: 'Cómo configurar certificados WSAA, impuestos/retenciones, Libro IVA Digital, SICORE y F.2002.',
    steps: [
      {
        id: 'afip-cfg',
        route: '/config/afip',
        target: '[data-tour="page-header"]',
        perm: 'sistema.config',
        title: 'Certificados AFIP (Homologación vs Producción)',
        whatIsIt: 'Conecta Vagnora con los servidores de AFIP/ARCA para pedir CAE automático en tus facturas.',
        body: 'Generá el pedido CSR o subí tu certificado (.crt) y clave privada, elegí el entorno ("Homologación" para probar sin validez fiscal o "Producción" para emitir real) y probá la conexión WSAA.',
        tip: 'Empezá siempre probando en Homologación hasta verificar que el punto de venta y los certificados respondan OK.',
      },
      {
        id: 'afip-imp',
        route: '/contabilidad/impuestos',
        target: '[data-tour="page-header"]',
        title: 'Impuestos, Percepciones y Retenciones',
        whatIsIt: 'Define las alícuotas de IVA (21%, 10.5%, 27%), percepciones y retenciones de Ganancias/IIBB.',
        body: 'Configurá los impuestos y asociálos por defecto a tus productos o clientes. También podés cargar el padrón de alícuotas de IIBB.',
        tip: 'La letra del comprobante (A, B o C) se calcula automáticamente cruzando tu condición IVA con la del cliente.',
      },
      {
        id: 'afip-libros',
        route: '/contabilidad/libros-fiscales',
        target: '[data-tour="page-header"]',
        title: 'Libro IVA Digital, SICORE y SIFERE',
        whatIsIt: 'Exporta los archivos TXT oficiales listos para subir al portal de ARCA / AFIP.',
        body: 'Elegí el mes y descargá Libro IVA Ventas/Compras, percepciones/retenciones SICORE y SIFERE.',
        tip: 'Solo incluye comprobantes emitidos en Diarios Fiscales confirmados; los Diarios Internos nunca aparecen acá.',
      },
      {
        id: 'afip-posiva',
        route: '/contabilidad/posicion-iva',
        target: '[data-tour="page-header"]',
        title: 'Posición Mensual de IVA (F.2002)',
        whatIsIt: 'Resume el IVA Débito (ventas) menos el IVA Crédito (compras) y percepciones del mes.',
        body: 'Consultá el saldo a pagar o saldo a favor técnico antes de presentar la declaración mensual.',
        tip: 'Podés generar el asiento contable de liquidación de IVA directamente desde esta pantalla.',
      },
    ],
  });
}
