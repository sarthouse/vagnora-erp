import { defaultModuleRegistry, MODULE_KINDS } from '../core/moduleRegistry.js';
import { BASE_MODELS } from './base/models.js';
import { CONTACTOS_MODELS } from './contactos/models.js';
import { INVENTARIO_MODELS } from './inventario/models.js';
import { TESORERIA_MODELS } from './tesoreria/models.js';
import { COMPRAS_MODELS } from './compras/models.js';
import { VENTAS_MODELS } from './ventas/models.js';
import { MRP_MODELS } from './mrp/models.js';
import { CONTABILIDAD_MODELS } from './contabilidad/models.js';
import { AFIP_MODELS } from './afip/models.js';
import { RRHH_MODELS } from './rrhh/models.js';
import { POS_MODELS } from './pos/models.js';
import { CRM_MODELS } from './crm/models.js';
import { ETIQUETAS_MODELS } from './etiquetas/models.js';
import { WOO_MODELS } from './woocommerce/models.js';
import { MELI_MODELS } from './mercadolibre/models.js';
import { MP_MODELS } from './mercadopago/models.js';
import { PROYECTOS_MODELS } from './proyectos/models.js';
import { CASOS_MODELS } from './casos/models.js';
import { FLOTAS_MODELS } from './flotas/models.js';
import { LEGAL_MODELS } from './legal/models.js';
import { EOP_MODELS } from './eop/models.js';
import { MENSAJES_MODELS } from './mensajes/models.js';

export function registerCoreManifests(registry = defaultModuleRegistry) {
  if (registry.manifests.size > 0) return registry;

  // Capa 1: Base (Kernel obligatorio)
  registry.register({
    id: 'base-auth',
    name: 'Autenticación, RBAC y Bases',
    category: 'Base',
    description: 'Usuarios, grupos de permisos, sesiones HMAC, multiempresa y gestión/sandbox de bases de datos.',
    kind: MODULE_KINDS.BASE,
    requires: [],
    tables: ['usuarios', 'grupos', 'sesiones', 'password_resets', 'empresas', 'usuario_empresas'],
    permissions: ['sistema.config', 'sistema.usuarios'],
    routePrefixes: ['/api/auth', '/api/usuarios', '/api/grupos', '/api/permisos', '/api/databases'],
    aclRules: [
      { prefixes: ['/api/permisos', '/api/grupos', '/api/usuarios'], read: 'sistema.usuarios', write: 'sistema.usuarios' },
    ],
  });
  registry.register({
    id: 'base-config',
    name: 'Configuración y Parametría',
    category: 'Base',
    description: 'Ajustes generales de empresa, uploads, SMTP, secuencias documentales, notas y campos personalizados.',
    kind: MODULE_KINDS.BASE,
    requires: ['base-auth'],
    tables: ['empresa_config', 'secuencias', 'custom_field_defs', 'notas_internas', 'adjuntos', 'api_keys', 'webhooks', 'webhook_deliveries', 'portal_enlaces'],
    permissions: ['sistema.config', 'sistema.importar', 'portal.acceder'],
    features: [
      { key: 'google_sheets', label: 'Exportación a Google Sheets', default: false },
      { key: 'google_docs', label: 'Exportación a Google Docs', default: false },
    ],
    routePrefixes: ['/api/config', '/api/custom-fields', '/api/uploads', '/api/notas', '/api/adjuntos', '/api/api-keys', '/api/webhooks', '/api/integraciones', '/api/docs', '/api/portal', '/api/buscar'],
    aclRules: [
      {
        prefixes: ['/api/api-keys', '/api/webhooks', '/api/integraciones'],
        read: 'sistema.config',
        write: 'sistema.config',
      },
      {
        prefixes: ['/api/portal/enlaces'],
        read: ['ventas.editar', 'compras.editar', 'produccion.editar', 'inventario.editar', 'sistema.config'],
        write: ['ventas.editar', 'compras.editar', 'produccion.editar', 'inventario.editar', 'sistema.config'],
      },
      {
        prefixes: ['/api/importar', '/api/json/'],
        read: ['sistema.importar', 'sistema.config'],
        write: ['sistema.importar', 'sistema.config'],
      },
      {
        prefixes: [
          '/api/categorias', '/api/unidades', '/api/variantes', '/api/puntos-venta',
          '/api/config/puntos-venta', '/api/config/empresas', '/api/config/smtp',
          '/api/secuencias', '/api/config/tipos-comprobante', '/api/empresa',
          '/api/importar', '/api/json/', '/api/impuestos', '/api/custom-fields',
        ],
        write: 'sistema.config',
      },
    ],
  });
  // Correo como dominio propio dentro de la capa base (no es una app desactivable:
  // el recupero de contraseña, los adjuntos y los avisos dependen de él siempre).
  registry.register({
    id: 'base-correo',
    name: 'Correo saliente',
    category: 'Base',
    description: 'Plantillas, firmas, envío SMTP a contactos, adjuntos, registro de envíos y reintentos. La conexión SMTP vive en base-config (empresa_config); este dominio la consume.',
    kind: MODULE_KINDS.BASE,
    requires: ['base-config'],
    tables: ['mail_plantillas', 'mail_firmas', 'mail_envios'],
    permissions: ['sistema.mail'],
    routePrefixes: ['/api/mail'],
    aclRules: [
      {
        prefixes: ['/api/mail'],
        read: ['sistema.mail', 'sistema.config'],
        write: ['sistema.mail', 'sistema.config'],
      },
    ],
  });
  registry.register({
    id: 'contactos',
    name: 'Contactos y Jurisdicciones',
    category: 'Base',
    description: 'Padrón único de clientes, proveedores, talleres productivos y jurisdicciones territoriales AR.',
    kind: MODULE_KINDS.BASE,
    requires: ['base-config'],
    models: CONTACTOS_MODELS,
    permissions: ['contactos.ver', 'contactos.editar'],
    routePrefixes: ['/api/contactos', '/api/jurisdicciones'],
    aclRules: [
      {
        prefixes: ['/api/contactos'],
        read: ['contactos.ver', 'compras.ver', 'ventas.ver', 'produccion.ver', 'inventario.ver', 'tesoreria.ver', 'contabilidad.ver'],
        write: ['contactos.editar', 'compras.editar', 'ventas.editar'],
      },
    ],
  });

  // Capa 2: Módulos Operativos separados
  registry.register({
    id: 'proyectos',
    name: 'Proyectos y Productividad',
    category: 'Operación',
    description: 'Proyectos, hitos, tareas con subtareas y dependencias, partes de horas y Mi Día.',
    kind: MODULE_KINDS.APP,
    requires: ['base-auth', 'base-config', 'contactos'],
    models: PROYECTOS_MODELS,
    permissions: ['proyectos.ver', 'proyectos.editar', 'proyectos.informes'],
    routePrefixes: ['/api/proyectos', '/api/tareas', '/api/proyecto-tiempos', '/api/proyecto-eventos', '/api/proyecto-documentos', '/api/proyecto-hojas', '/api/proyecto-tableros', '/api/firmas', '/api/carpetas', '/api/clausulas', '/api/plantillas-doc', '/api/contratos', '/api/archivos'],
    aclRules: [
      { prefixes: ['/api/proyecto-documentos', '/api/firmas', '/api/clausulas', '/api/plantillas-doc', '/api/contratos', '/api/print/contrato/', '/api/print/documento/'], read: 'proyectos.ver', write: ['proyectos.informes', 'proyectos.editar', 'inventario.editar', 'rrhh.editar'] },
      { prefixes: ['/api/proyectos', '/api/proyecto-tiempos', '/api/proyecto-eventos', '/api/proyecto-hojas', '/api/proyecto-tableros', '/api/carpetas', '/api/archivos', '/api/tareas'], read: 'proyectos.ver', write: 'proyectos.editar' },
    ],
  });
  registry.register({
    id: 'casos',
    name: 'Casos, RMA y Servicio Técnico',
    category: 'Operación',
    description: 'Casos de soporte, garantía, RMA, reparación y mantenimiento con seguimiento por estados.',
    kind: MODULE_KINDS.APP,
    requires: ['base-auth', 'base-config', 'contactos', 'ventas'],
    models: CASOS_MODELS,
    permissions: ['casos.ver', 'casos.editar'],
    routePrefixes: ['/api/casos'],
    aclRules: [
      { prefixes: ['/api/casos'], read: 'casos.ver', write: 'casos.editar' },
    ],
  });
  registry.register({
    id: 'mensajes-internos',
    name: 'Conversaciones',
    category: 'Colaboración',
    description: 'Mensajería entre usuarios de la empresa: bandeja de entrada, enviados y avisos anclados a cuenta.',
    kind: MODULE_KINDS.APP,
    requires: ['base-auth', 'base-config'],
    models: MENSAJES_MODELS,
    permissions: [],
    features: [
      { key: 'ia', label: 'IA del bot (Gemini, OpenAI o Claude): responde con ia <pregunta>', default: false },
    ],
    routePrefixes: ['/api/mensajes'],
    aclRules: [
      { prefixes: ['/api/mensajes'] },
    ],
  });
  registry.register({
    id: 'flotas',
    name: 'Flotas y Hojas de Ruta',
    category: 'Operación',
    description: 'Vehículos con vencimientos, hojas de ruta con paradas vinculadas a remitos.',
    kind: MODULE_KINDS.APP,
    requires: ['base-auth', 'base-config', 'contactos', 'inventario'],
    models: FLOTAS_MODELS,
    permissions: ['flotas.ver', 'flotas.editar'],
    routePrefixes: ['/api/flotas'],
    aclRules: [
      { prefixes: ['/api/flotas'], read: 'flotas.ver', write: 'flotas.editar' },
      { prefixes: ['/api/print/hoja-ruta/'], read: 'flotas.ver', write: 'flotas.ver' },
    ],
  });
  registry.register({
    id: 'legal',
    name: 'Legal y Bóveda Documental',
    category: 'Gestión',
    description: 'Sociedades y estatutos, expedientes judiciales/concursos y documentos privados cifrados con acceso por permiso.',
    kind: MODULE_KINDS.APP,
    requires: ['base-auth', 'base-config', 'contactos'],
    models: LEGAL_MODELS,
    permissions: ['legal.ver', 'legal.editar', 'legal.privado'],
    routePrefixes: ['/api/legal'],
    aclRules: [
      { prefixes: ['/api/legal/documentos'], read: 'legal.ver', write: 'legal.editar' },
      { prefixes: ['/api/legal'], read: 'legal.ver', write: 'legal.editar' },
    ],
  });
  registry.register({
    id: 'eop',
    name: 'Órdenes Firmadas y Fiduciario (e-OP)',
    category: 'Operación',
    description: 'Sellos Ed25519 de órdenes, escrow por hitos del facón con timelocks y declaraciones del taller. Apagado por defecto: se activa solo para pilotos que lo requieran.',
    kind: MODULE_KINDS.APP,
    defaultEnabled: false,
    requires: ['base-auth', 'base-config', 'contactos', 'mrp', 'tesoreria'],
    models: EOP_MODELS,
    permissions: ['eop.ver', 'eop.editar'],
    routePrefixes: ['/api/eop'],
    aclRules: [
      { prefixes: ['/api/eop/declaraciones', '/api/eop/comunicaciones'], read: ['eop.ver', 'produccion.taller'], write: ['produccion.taller', 'eop.editar'] },
      { prefixes: ['/api/eop/talleres-diligencia', '/api/eop/talleres', '/api/eop/diligencias'], read: 'eop.ver', write: 'eop.editar' },
      { prefixes: ['/api/eop'], read: 'eop.ver', write: 'eop.editar' },
    ],
  });
  registry.register({
    id: 'inventario',
    name: 'Inventario, Catálogo y Stock',
    category: 'Operación',
    description: 'Plantillas, variantes, depósitos, lotes, movimientos de stock, remitos y proyección de existencias.',
    kind: MODULE_KINDS.CORE,
    requires: ['base-config'],
    models: INVENTARIO_MODELS,
    permissions: ['inventario.ver', 'inventario.editar', 'inventario.ajustar'],
    features: [
      { key: 'rutas_stock', label: 'Rutas automáticas de stock (push/pull)', default: true },
    ],
    routePrefixes: ['/api/productos', '/api/plantillas', '/api/ubicaciones', '/api/inventario', '/api/operaciones-stock', '/api/stock-quants', '/api/stock-rutas'],
    aclRules: [
      { prefixes: ['/api/movimientos-stock'], read: 'inventario.ver', write: 'inventario.ajustar' },
      {
        prefixes: ['/api/inventario', '/api/ubicaciones', '/api/stock-quants', '/api/remitos', '/api/lotes', '/api/operaciones-stock'],
        read: 'inventario.ver',
        write: 'inventario.editar',
      },
      {
        prefixes: ['/api/productos', '/api/plantillas'],
        read: ['inventario.ver', 'produccion.ver', 'compras.ver', 'ventas.ver'],
        write: 'inventario.editar',
      },
      { prefixes: ['/api/print/remito/', '/api/print/existencias/', '/api/print/codigos-interno/', '/api/print/etiquetas/'], read: 'inventario.ver', write: 'inventario.ver' },
    ],
  });
  registry.register({
    id: 'tesoreria',
    name: 'Tesorería (Cajas, Bancos, Cobros y Pagos)',
    category: 'Finanzas y Fiscal',
    description: 'Cajas, bancos, cobros, pagos, cartera de cheques, flujo de caja e imputaciones de cuenta corriente.',
    kind: MODULE_KINDS.CORE,
    requires: ['contactos'],
    models: TESORERIA_MODELS,
    permissions: ['tesoreria.ver', 'tesoreria.editar', 'tesoreria.cobrar', 'tesoreria.pagar'],
    routePrefixes: ['/api/tesoreria', '/api/cobros', '/api/pagos', '/api/cheques', '/api/imputaciones', '/api/reportes'],
    aclRules: [
      { prefixes: ['/api/reportes'], read: 'tesoreria.ver', write: 'tesoreria.editar' },
      { prefixes: ['/api/tesoreria/cobros'], read: 'tesoreria.ver', write: ['tesoreria.cobrar', 'tesoreria.editar'] },
      { prefixes: ['/api/tesoreria/pagos', '/api/tesoreria/cheques', '/api/tesoreria/transferencias'], read: 'tesoreria.ver', write: ['tesoreria.pagar', 'tesoreria.editar'] },
      { prefixes: ['/api/tesoreria'], read: 'tesoreria.ver', write: 'tesoreria.editar' },
      { prefixes: ['/api/print/cobro/', '/api/print/pago/', '/api/print/certificado-retencion/', '/api/print/cuenta-corriente/', '/api/print/margen-consolidado/', '/api/print/conciliacion/', '/api/print/carpeta-credito/'], read: 'tesoreria.ver', write: 'tesoreria.ver' },
    ],
  });
  registry.register({
    id: 'compras',
    name: 'Compras y Órdenes de Compra',
    category: 'Operación',
    description: 'Órdenes de compra, facturas/NC/ND de proveedores, abastecimiento y recepción de mercadería.',
    kind: MODULE_KINDS.CORE,
    requires: ['contactos', 'inventario', 'tesoreria'],
    models: COMPRAS_MODELS,
    permissions: ['compras.ver', 'compras.editar', 'compras.anular'],
    routePrefixes: ['/api/compras', '/api/ordenes-compra'],
    aclRules: [
      { prefixes: ['/api/compras', '/api/ordenes-compra'], read: 'compras.ver', write: 'compras.editar' },
      { prefixes: ['/api/print/compra/', '/api/print/orden-compra/'], read: 'compras.ver', write: 'compras.ver' },
    ],
  });
  registry.register({
    id: 'ventas',
    name: 'Ventas, Listas de Precios y Comisiones',
    category: 'Operación',
    description: 'Facturación, presupuestos, NC/ND, listas de precios, condiciones comerciales y comisiones.',
    kind: MODULE_KINDS.CORE,
    requires: ['contactos', 'inventario', 'tesoreria'],
    models: VENTAS_MODELS,
    permissions: ['ventas.ver', 'ventas.editar', 'ventas.anular', 'comisiones.liquidar'],
    features: [
      { key: 'catalogo_publico', label: 'Catálogo público por slug', default: false },
      { key: 'presentaciones', label: 'Presentaciones en ventas y operaciones', default: false },
    ],
    routePrefixes: ['/api/ventas', '/api/listas-precios', '/api/comisiones'],
    aclRules: [
      { prefixes: ['/api/exportaciones'], read: ['ventas.ver', 'compras.ver', 'contabilidad.ver'], write: ['ventas.editar', 'compras.editar'] },
      { prefixes: ['/api/ventas'], read: 'ventas.ver', write: 'ventas.editar' },
      { prefixes: ['/api/print/venta/'], read: 'ventas.ver', write: 'ventas.ver' },
      {
        prefixes: ['/api/terminos-pago', '/api/metodos-pago', '/api/listas-precios', '/api/producto-proveedores'],
        read: ['ventas.ver', 'compras.ver', 'inventario.ver'],
        write: ['ventas.editar', 'compras.editar'],
      },
    ],
  });
  registry.register({
    id: 'mrp',
    name: 'Producción (MRP / MES)',
    category: 'Operación',
    description: 'Recetas/BOM, etapas, talleres externos, pedidos a medida y órdenes de producción.',
    kind: MODULE_KINDS.APP,
    requires: ['inventario', 'compras'],
    models: MRP_MODELS,
    permissions: ['produccion.ver', 'produccion.editar', 'produccion.taller'],
    routePrefixes: ['/api/recetas', '/api/requerimientos', '/api/presupuestos', '/api/ordenes', '/api/etapas', '/api/produccion/taller', '/api/taller-tarifas', '/api/costos-consolidados', '/api/canal-costos', '/api/centros-trabajo', '/api/produccion/capacidad', '/api/produccion/rendimiento', '/api/mrp/sellos', '/api/mrp/clave-publica', '/api/mrp/talleres', '/api/mrp/ordenes', '/api/mrp/operaciones'],
    aclRules: [
      { prefixes: ['/api/produccion/taller'], read: 'produccion.taller', write: 'produccion.taller' },
      { prefixes: ['/api/taller-tarifas'], read: 'produccion.ver', write: 'produccion.editar' },
      { prefixes: ['/api/costos-consolidados', '/api/canal-costos'], read: ['produccion.ver', 'inventario.ver'], write: ['produccion.editar', 'inventario.editar'] },
      { prefixes: ['/api/etapas'], write: 'sistema.config' },
      {
        prefixes: ['/api/ordenes', '/api/orden-etapas', '/api/cronograma-compras', '/api/recetas', '/api/receta-etapas', '/api/receta-lineas', '/api/requerimiento-insumos', '/api/curva', '/api/presupuesto', '/api/requerimientos', '/api/pendientes', '/api/costos', '/api/centros-trabajo', '/api/produccion/capacidad', '/api/produccion/rendimiento'],
        read: 'produccion.ver',
        write: 'produccion.editar',
      },
      { prefixes: ['/api/print/presupuesto/', '/api/print/orden-produccion/', '/api/print/requerimiento/', '/api/print/receta/'], read: 'produccion.ver', write: 'produccion.ver' },
      { prefixes: ['/api/mrp/sellos', '/api/mrp/clave-publica', '/api/mrp/talleres', '/api/mrp/ordenes', '/api/mrp/operaciones'], read: 'produccion.ver', write: 'produccion.editar' },
    ],
  });

  // Capa 3: Apps Independientes y Canales
  registry.register({
    id: 'contabilidad',
    name: 'Contabilidad (Plan de Cuentas, Asientos y Activos)',
    category: 'Finanzas y Fiscal',
    description: 'Plan de cuentas, Libro Diario/Mayor, balance, conciliación bancaria, cierre de ejercicio y activos fijos.',
    kind: MODULE_KINDS.APP,
    requires: ['tesoreria'],
    models: CONTABILIDAD_MODELS,
    permissions: ['contabilidad.ver', 'contabilidad.editar', 'contabilidad.cerrar'],
    routePrefixes: ['/api/asientos', '/api/contabilidad', '/api/activos'],
    aclRules: [
      { prefixes: ['/api/contabilidad/cierres'], read: 'contabilidad.ver', write: 'contabilidad.cerrar' },
      { exact: ['/api/activos/amortizar'], read: 'contabilidad.ver', write: 'contabilidad.cerrar' },
      { prefixes: ['/api/contabilidad/', '/api/activos'], read: 'contabilidad.ver', write: 'contabilidad.editar' },
      { prefixes: ['/api/print/balance/', '/api/print/libro-mayor/', '/api/print/estado-resultados/'], read: 'contabilidad.ver', write: 'contabilidad.ver' },
      {
        prefixes: ['/api/tesoreria/asientos', '/api/tesoreria/balance', '/api/tesoreria/libro-mayor', '/api/tesoreria/estado-resultados', '/api/tesoreria/plan-cuentas', '/api/tesoreria/diarios'],
        read: 'contabilidad.ver',
        write: 'contabilidad.editar',
      },
    ],
  });
  registry.register({
    id: 'afip',
    name: 'Localización Fiscal AFIP / ARCA',
    category: 'Finanzas y Fiscal',
    description: 'Facturación electrónica WSAA/WSFEv1/WSCDC, Libro IVA Digital, padrón IIBB y retenciones SICORE/SIFERE.',
    kind: MODULE_KINDS.APP,
    requires: ['ventas', 'compras', 'contabilidad'],
    models: AFIP_MODELS,
    permissions: ['contabilidad.ver', 'contabilidad.editar', 'fiscal.config'],
    features: [
      { key: 'fce_seguimiento', label: 'Seguimiento posterior de Facturas de Crédito (aceptación y cesión)', default: false },
      { key: 'caea_contingencia', label: 'Contingencia CAEA (emisión offline con informe posterior)', default: false },
    ],
    routePrefixes: ['/api/fiscal', '/api/afip'],
    aclRules: [
      { prefixes: ['/api/afip'], write: 'fiscal.config' },
      { exact: ['/api/afip/csr/download'], read: 'fiscal.config', write: 'fiscal.config' },
      { exact: ['/api/afip/crt/download'], read: 'fiscal.config', write: 'fiscal.config' },
      { exact: ['/api/fiscal/jurisdicciones', '/api/fiscal/sugerir-percepciones'], read: ['ventas.ver', 'compras.ver', 'contabilidad.ver'], write: ['ventas.ver', 'compras.ver', 'contabilidad.ver'], denyCode: 'contabilidad.ver' },
      { prefixes: ['/api/fiscal'], read: 'contabilidad.ver', write: 'contabilidad.editar' },
    ],
  });
  registry.register({
    id: 'rrhh',
    name: 'RRHH y Nómina (LCT)',
    category: 'RRHH',
    description: 'Legajos de empleados, contratos, vacaciones/licencias, liquidación de sueldos, F.931, LSD y recibos.',
    kind: MODULE_KINDS.APP,
    requires: ['contactos'],
    models: RRHH_MODELS,
    permissions: ['rrhh.ver', 'rrhh.editar', 'rrhh.liquidar'],
    features: [
      { key: 'fichajes', label: 'Registro de fichajes (kiosco, portal y carga manual)', default: true },
      { key: 'reclutamiento', label: 'Reclutamiento (vacantes y postulantes)', default: true },
    ],
    routePrefixes: ['/api/nomina', '/api/empleados', '/api/rrhh'],
    aclRules: [
      { prefixes: ['/api/nomina/liquidaciones'], read: ['rrhh.ver', 'contabilidad.ver'], write: 'rrhh.liquidar' },
      { prefixes: ['/api/print/liquidacion/', '/api/print/recibo/', '/api/print/costo-laboral/', '/api/print/ausentismo/', '/api/print/control-horario/'], read: ['rrhh.ver', 'contabilidad.ver'], write: 'rrhh.liquidar' },
      { prefixes: ['/api/nomina'], read: ['rrhh.ver', 'contabilidad.ver'], write: ['rrhh.editar', 'contabilidad.editar'] },
      { prefixes: ['/api/rrhh/vacantes', '/api/rrhh/postulantes'], read: 'rrhh.ver', write: 'rrhh.editar' },
    ],
  });
  registry.register({
    id: 'pos',
    name: 'Punto de Venta (POS)',
    category: 'Canales y Extensiones',
    description: 'Cajas de mostrador, apertura/cierre con arqueo, venta rápida y emisión de tickets.',
    kind: MODULE_KINDS.APP,
    requires: ['ventas', 'inventario', 'tesoreria', 'etiquetas-spool'],
    models: POS_MODELS,
    permissions: ['ventas.ver', 'ventas.editar'],
    features: [
      { key: 'offline', label: 'Ventas sin conexión (cola offline)', default: false },
    ],
    routePrefixes: ['/api/pos'],
    aclRules: [
      { prefixes: ['/api/pos'], read: 'ventas.ver', write: 'ventas.editar' },
    ],
  });
  registry.register({
    id: 'crm',
    name: 'CRM Pipeline y Outbox',
    category: 'Canales y Extensiones',
    description: 'Embudo de oportunidades, lista de espera por reposición de stock, analíticas RFM y outbox de mensajería.',
    kind: MODULE_KINDS.APP,
    requires: ['contactos', 'ventas', 'inventario'],
    models: CRM_MODELS,
    permissions: ['ventas.ver', 'ventas.editar'],
    features: [
      { key: 'webhook_leads', label: 'Webhook público de leads por slug', default: true },
    ],
    routePrefixes: ['/api/crm'],
    aclRules: [
      { prefixes: ['/api/crm/comisiones/liquidar'], read: 'ventas.ver', write: 'comisiones.liquidar' },
      { prefixes: ['/api/crm'], read: 'ventas.ver', write: 'ventas.editar' },
    ],
  });
  registry.register({
    id: 'etiquetas-spool',
    name: 'Etiquetas e Impresión Térmica',
    category: 'Canales y Extensiones',
    description: 'Diseñador de etiquetas y cola de impresión para impresoras térmicas.',
    kind: MODULE_KINDS.APP,
    requires: ['inventario', 'ventas'],
    models: ETIQUETAS_MODELS,
    permissions: ['inventario.ver', 'sistema.config'],
    routePrefixes: ['/api/etiquetas', '/api/spool'],
    aclRules: [
      { prefixes: ['/api/spool/impresoras'], read: ['inventario.ver', 'produccion.ver'], write: ['sistema.config'], denyCode: 'sistema.config' },
      { prefixes: ['/api/spool'], read: ['inventario.ver', 'produccion.ver'], write: ['inventario.ver', 'produccion.ver'], denyCode: 'inventario.ver' },
      { prefixes: ['/api/etiquetas/plantillas'], read: ['inventario.ver', 'produccion.ver'], write: ['sistema.config', 'inventario.editar'], denyCode: 'sistema.config' },
      { prefixes: ['/api/etiquetas'], read: ['inventario.ver', 'produccion.ver'], write: ['inventario.ver', 'produccion.ver'], denyCode: 'inventario.ver' },
    ],
  });
  registry.register({
    id: 'woocommerce',
    name: 'WooCommerce',
    category: 'Canales y Extensiones',
    description: 'Sincronización bidireccional de catálogo, stock, precios, clientes y pedidos con WooCommerce.',
    kind: MODULE_KINDS.APP,
    requires: ['ventas', 'inventario', 'tesoreria'],
    models: WOO_MODELS,
    permissions: ['ventas.ver', 'ventas.editar', 'canales.config'],
    routePrefixes: ['/api/woo'],
    aclRules: [
      { prefixes: ['/api/woo/config'], read: 'canales.config', write: 'canales.config' },
      { prefixes: ['/api/woo'], read: 'ventas.ver', write: 'ventas.editar' },
    ],
  });
  registry.register({
    id: 'mercadolibre',
    name: 'Mercado Libre (MLA)',
    category: 'Canales y Extensiones',
    description: 'Conexión con Mercado Libre, publicaciones, cargos simulados, órdenes y sincronización de stock y precios.',
    kind: MODULE_KINDS.APP,
    requires: ['ventas', 'inventario', 'tesoreria'],
    models: MELI_MODELS,
    permissions: ['ventas.ver', 'ventas.editar', 'canales.config'],
    routePrefixes: ['/api/meli'],
    aclRules: [
      { prefixes: ['/api/meli/config', '/api/meli/oauth'], read: 'canales.config', write: 'canales.config' },
      { prefixes: ['/api/meli'], read: 'ventas.ver', write: 'ventas.editar' },
    ],
  });
  registry.register({
    id: 'mercadopago',
    name: 'Mercado Pago (Extracto y Pagos)',
    category: 'Canales y Extensiones',
    description: 'Extracto de cuenta y pagos de Mercado Pago, con clasificación por rubro, comisiones e impuestos.',
    kind: MODULE_KINDS.APP,
    requires: ['tesoreria', 'contabilidad'],
    models: MP_MODELS,
    permissions: ['tesoreria.ver', 'tesoreria.editar', 'canales.config'],
    routePrefixes: ['/api/mercadopago'],
    aclRules: [
      { prefixes: ['/api/mercadopago/config'], read: 'canales.config', write: 'canales.config' },
      { prefixes: ['/api/mercadopago'], read: 'tesoreria.ver', write: 'tesoreria.editar' },
    ],
  });

  registry.validateGraph();
  return registry;
}
