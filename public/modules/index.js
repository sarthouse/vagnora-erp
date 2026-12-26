import { addLazyPrefix } from '../router.js';

const MODULES = [
  {
    id: 'base',
    label: 'Base',
    prefixes: ['/sistema', '/configuracion', '/config/comprobantes', '/bases-datos', '/databases', '/portal', '/mi-portal', '/mi-cuenta', '/catalogo', '/tableros'],
    load: () => import('./base/index.js'),
    register: 'registerBaseFrontend',
  },
  {
    id: 'dashboard',
    label: 'Dashboard',
    prefixes: ['/', '/dashboard'],
    load: () => import('./dashboard/index.js'),
    register: 'registerDashboardFrontend',
  },
  {
    id: 'contactos',
    label: 'Contactos',
    prefixes: ['/contactos'],
    load: () => import('./contactos/index.js'),
    register: 'registerContactosFrontend',
  },
  {
    id: 'inventario',
    label: 'Inventario',
    prefixes: ['/inventario', '/productos', '/plantillas', '/operaciones-stock', '/traslados', '/remitos', '/entregas'],
    load: () => import('./inventario/index.js'),
    register: 'registerInventarioFrontend',
  },
  {
    id: 'mrp',
    label: 'MRP',
    prefixes: ['/mrp', '/requerimientos', '/ordenes', '/produccion', '/pendientes', '/recetas', '/cronograma', '/presupuestos'],
    load: () => import('./mrp/index.js'),
    register: 'registerMrpFrontend',
  },
  {
    id: 'compras',
    label: 'Compras',
    prefixes: ['/compras', '/ordenes-compra'],
    load: () => import('./compras/index.js'),
    register: 'registerComprasFrontend',
  },
  {
    id: 'ventas',
    label: 'Ventas',
    prefixes: ['/ventas', '/condiciones-comerciales', '/pedidos-venta'],
    load: () => import('./ventas/index.js'),
    register: 'registerVentasFrontend',
  },
  {
    id: 'tesoreria',
    label: 'Tesorería',
    prefixes: ['/tesoreria', '/reportes'],
    load: () => import('./tesoreria/index.js'),
    register: 'registerTesoreriaFrontend',
  },
  {
    id: 'contabilidad',
    label: 'Contabilidad',
    prefixes: ['/contabilidad'],
    load: () => import('./contabilidad/index.js'),
    register: 'registerContabilidadFrontend',
  },
  {
    id: 'afip',
    label: 'AFIP',
    prefixes: ['/afip', '/config/afip', '/contabilidad/impuestos', '/contabilidad/libros-fiscales', '/contabilidad/posicion-iva'],
    load: () => import('./afip/index.js'),
    register: 'registerAfipFrontend',
  },
  {
    id: 'rrhh',
    label: 'RRHH',
    prefixes: ['/rrhh', '/fichaje', '/contabilidad/nomina'],
    load: () => import('./rrhh/index.js'),
    register: 'registerRrhhFrontend',
  },
  {
    id: 'pos',
    label: 'POS',
    prefixes: ['/pos'],
    load: () => import('./pos/index.js'),
    register: 'registerPosFrontend',
  },
  {
    id: 'crm',
    label: 'CRM',
    prefixes: ['/crm'],
    load: () => import('./crm/index.js'),
    register: 'registerCrmFrontend',
  },
  {
    id: 'flotas',
    label: 'Flotas',
    prefixes: ['/flotas'],
    load: () => import('./flotas/index.js'),
    register: 'registerFlotasFrontend',
  },
  {
    id: 'eop',
    label: 'Órdenes Firmadas (e-OP)',
    prefixes: ['/eop'],
    load: () => import('./eop/index.js'),
    register: 'registerEopFrontend',
  },
  {
    id: 'legal',
    label: 'Legal',
    prefixes: ['/legal'],
    load: () => import('./legal/index.js'),
    register: 'registerLegalFrontend',
  },
  {
    id: 'casos',
    label: 'Casos',
    prefixes: ['/casos'],
    load: () => import('./casos/index.js'),
    register: 'registerCasosFrontend',
  },
  {
    id: 'mensajes-internos',
    label: 'Conversaciones',
    prefixes: ['/mensajes'],
    load: () => import('./mensajes/index.js'),
    register: 'registerMensajesFrontend',
  },
  {
    id: 'proyectos',
    label: 'Proyectos',
    prefixes: ['/proyectos', '/mi-dia', '/tareas', '/firmar'],
    load: () => import('./proyectos/index.js'),
    register: 'registerProyectosFrontend',
  },
  {
    id: 'woocommerce',
    label: 'WooCommerce',
    prefixes: ['/woocommerce', '/woo'],
    load: () => import('./woocommerce/index.js'),
    register: 'registerWoocommerceFrontend',
  },
  {
    id: 'mercadolibre',
    label: 'MercadoLibre',
    prefixes: ['/mercadolibre'],
    load: () => import('./mercadolibre/index.js'),
    register: 'registerMercadolibreFrontend',
  },
  {
    id: 'mercadopago',
    label: 'Mercado Pago',
    prefixes: ['/mercadopago'],
    load: () => import('./mercadopago/index.js'),
    register: 'registerMercadopagoFrontend',
  },
];

export function registerFrontendModules(registry, addRoute, helpers = {}) {
  for (const mod of MODULES) {
    registry.register({ id: mod.id, label: mod.label, kind: 'module' });

    let initPromise = null;
    const loadOnce = () => {
      if (!initPromise) {
        initPromise = mod.load()
          .then((ns) => ns[mod.register](registry, addRoute, helpers))
          .catch((err) => {
            initPromise = null;
            throw err;
          });
      }
      return initPromise;
    };

    for (const prefix of mod.prefixes) {
      addLazyPrefix(prefix, loadOnce);
    }
  }

  registry.register({ id: 'etiquetas-spool', label: 'Etiquetas e Impresión Térmica', kind: 'app' });
}