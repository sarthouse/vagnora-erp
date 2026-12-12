import { MODELS } from '../../../db/models.js';
import { ALL_PERMISSIONS } from './authService.js';

export const WEBHOOK_EVENTS = Object.freeze([
  { id: 'venta.confirmada', modulo: 'Ventas', descripcion: 'Se dispara al confirmar una venta/factura.' },
  { id: 'venta.entregada', modulo: 'Ventas', descripcion: 'Se dispara al entregar una venta y descontar stock.' },
  { id: 'venta.anulada', modulo: 'Ventas', descripcion: 'Se dispara al anular una venta confirmada.' },
  { id: 'compra.confirmada', modulo: 'Compras', descripcion: 'Se dispara al confirmar un comprobante de compra.' },
  { id: 'compra.anulada', modulo: 'Compras', descripcion: 'Se dispara al anular una compra.' },
  { id: 'operacion_stock.confirmada', modulo: 'Inventario', descripcion: 'Se dispara al confirmar ingresos, egresos, traslados o ajustes de stock.' },
  { id: 'entrega_venta.confirmada', modulo: 'Inventario', descripcion: 'Se dispara al confirmar un remito/entrega de venta.' },
  { id: 'entrega_venta.anulada', modulo: 'Inventario', descripcion: 'Se dispara al anular un remito/entrega de venta.' },
  { id: 'crm.oportunidad_ganada', modulo: 'CRM', descripcion: 'Se dispara cuando una oportunidad pasa a estado Ganado.' },
  { id: 'nomina.confirmada', modulo: 'RRHH', descripcion: 'Se dispara al confirmar una liquidación de sueldos.' },
  { id: 'nomina.anulada', modulo: 'RRHH', descripcion: 'Se dispara al anular una liquidación de sueldos.' },
  { id: 'contrato.facturar', modulo: 'Proyectos', descripcion: 'Se dispara al facturar un contrato recurrente o por hito.' },
  { id: 'proyecto.facturar_horas', modulo: 'Proyectos', descripcion: 'Se dispara al facturar partes de horas de un proyecto.' },
  { id: 'orden.etapa_terminada', modulo: 'Producción', descripcion: 'Un taller avisa que terminó su etapa; queda pendiente de recepción.' },
  { id: 'orden.etapa_completada', modulo: 'Producción', descripcion: 'Una etapa de producción fue completada/recepcionada.' },
  { id: 'orden.completada', modulo: 'Producción', descripcion: 'Todas las etapas de una orden de producción están completadas.' },
  { id: 'webhook.test', modulo: 'Sistema', descripcion: 'Evento sintético enviado desde el botón Probar Webhook.' },
]);

const API_ENDPOINTS_CATALOG = [
  { method: 'GET', path: '/api/v1/ventas', perm: 'ventas.ver', summary: 'Listar ventas (soporta ?page=&pageSize=&search=&sortBy=&sortDir=)', tag: 'Ventas', model: 'ventas' },
  { method: 'POST', path: '/api/v1/ventas', perm: 'ventas.editar', summary: 'Crear venta / presupuesto / nota de crédito', tag: 'Ventas', model: 'ventas' },
  { method: 'GET', path: '/api/v1/ventas/{id}', perm: 'ventas.ver', summary: 'Obtener detalle de venta y líneas', tag: 'Ventas', model: 'ventas' },
  { method: 'GET', path: '/api/v1/compras', perm: 'compras.ver', summary: 'Listar compras (soporta ?page=&pageSize=&search=&sortBy=&sortDir=)', tag: 'Compras', model: 'compras' },
  { method: 'POST', path: '/api/v1/compras', perm: 'compras.editar', summary: 'Registrar compra', tag: 'Compras', model: 'compras' },
  { method: 'GET', path: '/api/v1/contactos', perm: 'contactos.ver', summary: 'Listar contactos unificados (clientes, proveedores, talleres)', tag: 'Contactos', model: 'contactos' },
  { method: 'POST', path: '/api/v1/contactos', perm: 'contactos.editar', summary: 'Crear contacto', tag: 'Contactos', model: 'contactos' },
  { method: 'GET', path: '/api/v1/productos', perm: 'inventario.ver', summary: 'Listar variantes de productos con stock disponible/próximo', tag: 'Inventario', model: 'productos' },
  { method: 'GET', path: '/api/v1/operaciones-stock', perm: 'inventario.ver', summary: 'Listar operaciones de stock (soporta ?page=&pageSize=&search=)', tag: 'Inventario', model: 'operaciones_stock' },
  { method: 'POST', path: '/api/v1/operaciones-stock', perm: 'inventario.editar', summary: 'Crear operación de stock (ajuste, traslado, entrega, recepción)', tag: 'Inventario', model: 'operaciones_stock' },
  { method: 'GET', path: '/api/v1/movimientos-stock', perm: 'inventario.ver', summary: 'Listar movimientos de stock (soporta ?page=&pageSize=&search=)', tag: 'Inventario', model: 'movimientos_stock' },
  { method: 'GET', path: '/api/v1/tesoreria/asientos', perm: 'contabilidad.ver', summary: 'Listar asientos contables (soporta ?page=&pageSize=&search=)', tag: 'Contabilidad', model: 'asientos' },
  { method: 'GET', path: '/api/v1/ordenes', perm: 'produccion.ver', summary: 'Listar órdenes de producción', tag: 'Producción', model: 'ordenes_produccion' },
  { method: 'GET', path: '/api/v1/proyectos', perm: 'proyectos.ver', summary: 'Listar proyectos activos', tag: 'Proyectos', model: 'proyectos' },
];

function modelToSchema(model) {
  if (!model?.fields) return { type: 'object' };
  const properties = {};
  const required = [];
  for (const [k, def] of Object.entries(model.fields)) {
    const t = def.type === 'INTEGER' ? 'integer' : (def.type === 'REAL' ? 'number' : (def.boolean ? 'boolean' : 'string'));
    const prop = { type: t };
    if (def.enum) prop.enum = def.enum;
    properties[k] = prop;
    if (def.required) required.push(k);
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) };
}

export class ApiDocsService {
  constructor({ models = MODELS, permissions = ALL_PERMISSIONS, webhookEvents = WEBHOOK_EVENTS } = {}) {
    this.models = models;
    this.permissions = permissions;
    this.webhookEvents = webhookEvents;
  }

  buildOpenApiSpec({ baseUrl = 'http://localhost:3000' } = {}) {
    const paths = {};
    for (const ep of API_ENDPOINTS_CATALOG) {
      if (!paths[ep.path]) paths[ep.path] = {};
      const m = ep.method.toLowerCase();
      const op = {
        tags: [ep.tag],
        summary: ep.summary,
        'x-required-permission': ep.perm,
        responses: {
          200: { description: 'OK' },
          401: { description: 'No autenticado o API Key inválida' },
          403: { description: `Permiso insuficiente (${ep.perm})` },
          429: { description: 'Rate limit excedido' },
        },
      };
      if (ep.path.includes('{id}')) {
        op.parameters = [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }];
      } else if (m === 'get') {
        op.parameters = [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 500 } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'sortBy', in: 'query', schema: { type: 'string' } },
          { name: 'sortDir', in: 'query', schema: { type: 'string', enum: ['ASC', 'DESC'] } },
          { name: 'cf_<campo>', in: 'query', description: 'Filtro por metakey / campo personalizado (custom_fields)', schema: { type: 'string' } },
        ];
      }
      if (m === 'post' && ep.model) {
        op.requestBody = {
          required: true,
          content: { 'application/json': { schema: { $ref: `#/components/schemas/${ep.model}` } } },
        };
      }
      paths[ep.path][m] = op;
    }

    const schemas = {};
    for (const ep of API_ENDPOINTS_CATALOG) {
      if (ep.model && MODELS[ep.model] && !schemas[ep.model]) {
        schemas[ep.model] = modelToSchema(MODELS[ep.model]);
      }
    }

    return {
      openapi: '3.0.3',
      info: {
        title: 'Vagnora ERP — REST API & Webhooks',
        version: '1.0.0',
        description: 'API REST versionada (/api/v1/*) autenticada mediante Bearer API Key o X-API-Key con control de acceso por permisos, whitelist de IP y rate limit.',
      },
      servers: [{ url: baseUrl }],
      security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'vng_live_...' },
          apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
        },
        schemas,
      },
      paths,
    };
  }

  getIntegracionesDocs({ baseUrl = 'http://localhost:3000' } = {}) {
    return {
      openapi: this.buildOpenApiSpec({ baseUrl }),
      endpoints: API_ENDPOINTS_CATALOG,
      webhookEvents: WEBHOOK_EVENTS,
      permissions: ALL_PERMISSIONS,
      authHeaders: ['Authorization: Bearer vng_live_...', 'X-API-Key: vng_live_...'],
      webhookSignature: {
        header: 'X-Vagnora-Signature',
        format: 't=<unix_ts>,v1=<hmac_sha256_hex>',
        signedPayload: '<unix_ts>.<raw_json_body>',
        extraHeaders: ['X-Vagnora-Event', 'X-Vagnora-Delivery'],
      },
    };
  }
}

export const defaultApiDocsService = new ApiDocsService();
export const getIntegracionesDocs = (...args) => defaultApiDocsService.getIntegracionesDocs(...args);
export const buildOpenApiSpec = (...args) => defaultApiDocsService.buildOpenApiSpec(...args);
