import { MODELS } from '../../../db/models.js';
import { ALL_PERMISSIONS } from './authService.js';
import { ROUTE_DEFS } from '../../../routes/http.js';
import { defaultModuleRegistry } from '../../../core/moduleRegistry.js';

export const WEBHOOK_EVENTS = Object.freeze([
  { id: 'venta.confirmada', modulo: 'Ventas', descripcion: 'Se dispara al confirmar una venta/factura.' },
  { id: 'venta.entregada', modulo: 'Ventas', descripcion: 'Se dispara al entregar una venta y descontar stock.' },
  { id: 'venta.anulada', modulo: 'Ventas', descripcion: 'Se dispara al anular una venta confirmada.' },
  { id: 'venta.abastecimiento_produccion', modulo: 'Ventas', descripcion: 'Se dispara cuando una venta confirmada genera abastecimiento de producción por faltante.' },
  { id: 'cobro.creado', modulo: 'Tesorería', descripcion: 'Se dispara al registrar un cobro.' },
  { id: 'cobro.anulado', modulo: 'Tesorería', descripcion: 'Se dispara al anular un cobro.' },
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
  { id: 'orden.etapa_taller_asignada', modulo: 'Producción', descripcion: 'Una etapa recibió taller asignado (al crear la orden o al reasignar); el payload trae el enlace al portal del taller de la primera etapa asignada.' },
  { id: 'orden.etapa_terminada', modulo: 'Producción', descripcion: 'Un taller avisa que terminó su etapa; queda pendiente de recepción.' },
  { id: 'orden.etapa_completada', modulo: 'Producción', descripcion: 'Una etapa de producción fue completada/recepcionada.' },
  { id: 'orden.completada', modulo: 'Producción', descripcion: 'Todas las etapas de una orden de producción están completadas.' },
  { id: 'pago.creado', modulo: 'Tesorería', descripcion: 'Se dispara al registrar un pago confirmado.' },
  { id: 'pago.confirmado', modulo: 'Tesorería', descripcion: 'Se dispara al confirmar un pago que estaba en borrador.' },
  { id: 'caja.cerrada', modulo: 'POS', descripcion: 'Se dispara al cerrar una sesión de caja POS, con la diferencia de arqueo.' },
  { id: 'orden_compra.enviada', modulo: 'Compras', descripcion: 'Se dispara al enviar una orden de compra al proveedor.' },
  { id: 'venta.facturada', modulo: 'Ventas', descripcion: 'Se dispara cuando una venta interna se factura y obtiene CAE.' },
  { id: 'presupuesto.decision', modulo: 'Comercial', descripcion: 'El cliente aprueba o rechaza un presupuesto desde el enlace portal.' },
  { id: 'licencia.solicitada', modulo: 'RRHH', descripcion: 'Se registra una solicitud de licencia o ausencia.' },
  { id: 'tarea.asignada', modulo: 'Proyectos', descripcion: 'Se asignó una tarea a un responsable.' },
  { id: 'tarea.completada', modulo: 'Proyectos', descripcion: 'Una tarea pasó a Completada.' },
  { id: 'webhook.test', modulo: 'Sistema', descripcion: 'Evento sintético enviado desde el botón Probar Webhook.' },
  { id: 'integracion.configurada', modulo: 'Sistema', descripcion: 'Se guardó o actualizó la configuración de una integración externa; el bot lo avisa en el canal Avisos.' },
  { id: 'backup.error', modulo: 'Sistema', descripcion: 'Falla la generación de un respaldo en cualquier destino configurado.' },
  { id: 'backup.ok', modulo: 'Sistema', descripcion: 'Se generó un respaldo correctamente (local y destinos configurados).' },
  { id: 'sistema.alerta', modulo: 'Sistema', descripcion: 'Una métrica operativa superó su umbral (cola atrasada, consultas lentas, respaldo viejo, WAL grande, POS sin CAE, invariantes contables en falla §29). Se emite una sola vez por alerta activa.' },
  { id: 'suscripcion.ciclo_generado', modulo: 'Ventas', descripcion: 'Se genera un ciclo de una suscripción de ventas: se crea su venta (y el link de Mercado Pago si el modo de cobro es link_mp).' },
  { id: 'afip.error_emision', modulo: 'Fiscal', descripcion: 'Falla la emisión de un comprobante fiscal en AFIP (no se obtuvo el CAE).' },
  { id: 'mp.pago_en_revision', modulo: 'Mercado Pago', descripcion: 'Un pago de Mercado Pago ya cobrado pasa a revisión, mediación, contracargo o reembolso.' },
  { id: 'orden.sello_creado', modulo: 'Producción', descripcion: 'Se genera el sello criptográfico (Ed25519) de una orden de producción o recepción de taller.' },
  { id: 'eop.hito_liberado', modulo: 'Producción', descripcion: 'Se libera un hito de escrow de una orden (incluye liberaciones por silencio positivo).' },
  { id: 'eop.timelock_vencido', modulo: 'Producción', descripcion: 'Un hito de escrow venció su timelock sin liberarse (mora devengada calculada).' },
  { id: 'eop.comunicacion_vencida', modulo: 'Producción', descripcion: 'Una comunicación oficial al taller venció su plazo sin acuse de recibo.' },
  { id: 'eop.comunicacion_acusada', modulo: 'Producción', descripcion: 'El destinatario acusó recibo de una comunicación oficial sellada.' },
  { id: 'taller.sobre_cupo', modulo: 'Producción', descripcion: 'Un taller supera su cupo operativo progresivo según su scoring al crear una orden.' },
  { id: 'caso.cerrado', modulo: 'Postventa', descripcion: 'Un caso de soporte, garantía, RMA o servicio técnico pasa a Resuelto o Cerrado.' },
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
  { method: 'GET', path: '/api/v1/contactos/{id}', perm: 'contactos.ver', summary: 'Obtener detalle de un contacto', tag: 'Contactos', model: 'contactos' },
  { method: 'PUT', path: '/api/v1/contactos/{id}', perm: 'contactos.editar', summary: 'Actualizar un contacto', tag: 'Contactos', model: 'contactos' },
  { method: 'GET', path: '/api/v1/listas-precios', perm: 'ventas.ver', summary: 'Listar listas de precios', tag: 'Ventas', model: 'listas_precios' },
  { method: 'GET', path: '/api/v1/listas-precios/{id}', perm: 'ventas.ver', summary: 'Obtener detalle de una lista de precios', tag: 'Ventas', model: 'listas_precios' },
  { method: 'GET', path: '/api/v1/ventas/suscripciones', perm: 'ventas.ver', summary: 'Listar suscripciones de venta recurrente', tag: 'Ventas', model: 'suscripciones' },
  { method: 'GET', path: '/api/v1/ventas/suscripciones/{id}', perm: 'ventas.ver', summary: 'Obtener detalle de una suscripción', tag: 'Ventas', model: 'suscripciones' },
  { method: 'POST', path: '/api/v1/ventas/suscripciones', perm: 'ventas.editar', summary: 'Crear una suscripción de venta recurrente', tag: 'Ventas', model: 'suscripciones' },
  { method: 'GET', path: '/api/v1/tesoreria/cobros', perm: 'tesoreria.ver', summary: 'Listar cobros (soporta ?page=&pageSize=&search=)', tag: 'Tesorería', model: 'cobros' },
  { method: 'POST', path: '/api/v1/tesoreria/cobros', perm: 'tesoreria.cobrar', summary: 'Registrar un cobro', tag: 'Tesorería', model: 'cobros' },
  { method: 'GET', path: '/api/v1/tesoreria/pagos', perm: 'tesoreria.ver', summary: 'Listar pagos (soporta ?page=&pageSize=&search=)', tag: 'Tesorería', model: 'pagos' },
  { method: 'POST', path: '/api/v1/tesoreria/pagos', perm: 'tesoreria.pagar', summary: 'Registrar un pago', tag: 'Tesorería', model: 'pagos' },
  { method: 'GET', path: '/api/v1/casos', perm: 'casos.ver', summary: 'Listar casos de soporte, garantía y RMA', tag: 'Casos', model: 'casos' },
  { method: 'POST', path: '/api/v1/casos', perm: 'casos.editar', summary: 'Crear un caso', tag: 'Casos', model: 'casos' },
  { method: 'GET', path: '/api/v1/casos/{id}', perm: 'casos.ver', summary: 'Obtener detalle de un caso', tag: 'Casos', model: 'casos' },
  { method: 'GET', path: '/api/v1/nomina/empleados', perm: 'rrhh.ver', summary: 'Listar empleados', tag: 'RRHH', model: 'empleados' },
  { method: 'GET', path: '/api/v1/nomina/empleados/{id}', perm: 'rrhh.ver', summary: 'Obtener detalle de un empleado', tag: 'RRHH', model: 'empleados' },
  { method: 'GET', path: '/api/v1/crm/oportunidades', perm: 'ventas.ver', summary: 'Listar oportunidades comerciales', tag: 'CRM', model: 'crm_oportunidades' },
  { method: 'POST', path: '/api/v1/crm/oportunidades', perm: 'ventas.editar', summary: 'Crear una oportunidad comercial', tag: 'CRM', model: 'crm_oportunidades' },
  { method: 'GET', path: '/api/v1/flotas/vehiculos', perm: 'flotas.ver', summary: 'Listar vehículos de la flota', tag: 'Flotas', model: 'flotas_vehiculos' },
  { method: 'POST', path: '/api/v1/flotas/vehiculos', perm: 'flotas.editar', summary: 'Crear un vehículo de la flota', tag: 'Flotas', model: 'flotas_vehiculos' },
  { method: 'GET', path: '/api/v1/flotas/hojas-ruta', perm: 'flotas.ver', summary: 'Listar hojas de ruta', tag: 'Flotas', model: 'hojas_ruta' },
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
        const PARAMS_EXTRA_POR_PATH = {
          '/api/v1/ventas': [
            { name: 'estado', in: 'query', description: 'Filtra por estado (Confirmada, Entregada, Anulada, etc.)', schema: { type: 'string' } },
            { name: 'desde', in: 'query', description: 'Fecha desde (AAAA-MM-DD) inclusive', schema: { type: 'string', format: 'date' } },
            { name: 'hasta', in: 'query', description: 'Fecha hasta (AAAA-MM-DD) inclusive', schema: { type: 'string', format: 'date' } },
            { name: 'contacto_id', in: 'query', description: 'Filtra por cliente', schema: { type: 'integer' } },
            { name: 'clase', in: 'query', description: 'Filtra por clase de documento (factura, nota_credito, etc.)', schema: { type: 'string' } },
          ],
          '/api/v1/compras': [
            { name: 'estado', in: 'query', description: 'Filtra por estado', schema: { type: 'string' } },
            { name: 'desde', in: 'query', description: 'Fecha desde (AAAA-MM-DD) inclusive', schema: { type: 'string', format: 'date' } },
            { name: 'hasta', in: 'query', description: 'Fecha hasta (AAAA-MM-DD) inclusive', schema: { type: 'string', format: 'date' } },
            { name: 'contacto_id', in: 'query', description: 'Filtra por proveedor', schema: { type: 'integer' } },
            { name: 'clase', in: 'query', description: 'Filtra por clase de documento', schema: { type: 'string' } },
          ],
          '/api/v1/contactos': [
            { name: 'es_cliente', in: 'query', description: '1 solo clientes, 0 solo no clientes', schema: { type: 'boolean' } },
            { name: 'es_proveedor', in: 'query', description: '1 solo proveedores, 0 solo no proveedores', schema: { type: 'boolean' } },
            { name: 'es_taller', in: 'query', description: '1 solo talleres, 0 solo no talleres', schema: { type: 'boolean' } },
          ],
          '/api/v1/productos': [
            { name: 'plantilla_id', in: 'query', description: 'Filtra por plantilla/modelo', schema: { type: 'integer' } },
            { name: 'tipo', in: 'query', description: 'Filtra por tipo de producto/plantilla', schema: { type: 'string' } },
            { name: 'se_vende', in: 'query', description: '1 solo vendibles, 0 solo no vendibles', schema: { type: 'boolean' } },
            { name: 'se_compra', in: 'query', description: '1 solo comprables, 0 solo no comprables', schema: { type: 'boolean' } },
            { name: 'se_fabrica', in: 'query', description: '1 solo fabricables, 0 solo no fabricables', schema: { type: 'boolean' } },
          ],
          '/api/v1/operaciones-stock': [
            { name: 'tipo', in: 'query', description: 'Filtra por tipo de operación (entrega, recepción, traslado, ajuste)', schema: { type: 'string' } },
            { name: 'estado', in: 'query', description: 'Filtra por estado (Borrador, Confirmada)', schema: { type: 'string' } },
            { name: 'contacto_id', in: 'query', description: 'Filtra por contacto vinculado', schema: { type: 'integer' } },
          ],
          '/api/v1/movimientos-stock': [
            { name: 'producto_id', in: 'query', description: 'Filtra por producto', schema: { type: 'integer' } },
            { name: 'tipo', in: 'query', description: 'Filtra por tipo de movimiento', schema: { type: 'string' } },
          ],
          '/api/v1/tesoreria/asientos': [
            { name: 'estado', in: 'query', description: 'Filtra por estado del asiento', schema: { type: 'string' } },
            { name: 'desde', in: 'query', description: 'Fecha desde (AAAA-MM-DD) inclusive', schema: { type: 'string', format: 'date' } },
            { name: 'hasta', in: 'query', description: 'Fecha hasta (AAAA-MM-DD) inclusive', schema: { type: 'string', format: 'date' } },
            { name: 'diario_id', in: 'query', description: 'Filtra por diario contable', schema: { type: 'integer' } },
          ],
          '/api/v1/ordenes': [
            { name: 'estado', in: 'query', description: 'Filtra por estado de la orden', schema: { type: 'string' } },
            { name: 'desde', in: 'query', description: 'Fecha desde (AAAA-MM-DD) inclusive', schema: { type: 'string', format: 'date' } },
            { name: 'hasta', in: 'query', description: 'Fecha hasta (AAAA-MM-DD) inclusive', schema: { type: 'string', format: 'date' } },
          ],
          '/api/v1/proyectos': [
            { name: 'estado', in: 'query', description: 'Filtra por estado del proyecto', schema: { type: 'string' } },
            { name: 'tipo', in: 'query', description: 'Filtra por tipo de proyecto', schema: { type: 'string' } },
            { name: 'responsable_id', in: 'query', description: 'Filtra por responsable', schema: { type: 'integer' } },
          ],
        };
        op.parameters = [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 500 } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'sortBy', in: 'query', schema: { type: 'string' } },
          { name: 'sortDir', in: 'query', schema: { type: 'string', enum: ['ASC', 'DESC'] } },
          { name: 'cf_<campo>', in: 'query', description: 'Filtro por metakey / campo personalizado (custom_fields)', schema: { type: 'string' } },
          ...(PARAMS_EXTRA_POR_PATH[ep.path] || []),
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

    // Rutas reales registradas en runtime (incluye mountCrud): el catálogo curado
    // de arriba gana en resumen/modelo; el resto se documenta con tag y permiso
    // derivados de los manifiestos (routePrefixes + aclRules, longest-prefix).
    const manifestForPath = (pathname) => {
      let best = null;
      for (const mod of defaultModuleRegistry.manifests.values()) {
        for (const pre of mod.routePrefixes || []) {
          if ((pathname === pre || pathname.startsWith(`${pre}/`)) && (!best || pre.length > best.len)) {
            best = { mod, len: pre.length };
          }
        }
      }
      return best?.mod || null;
    };
    const permForPath = (manifest, pathname, method) => {
      if (!manifest) return '';
      const rules = manifest.aclRules || [];
      let rule = rules.find(r => Array.isArray(r.exact) && r.exact.includes(pathname)) || null;
      if (!rule) {
        let bestLen = -1;
        for (const r of rules) {
          for (const pre of r.prefixes || []) {
            if ((pathname === pre || pathname.startsWith(`${pre}/`)) && pre.length > bestLen) {
              bestLen = pre.length;
              rule = r;
            }
          }
        }
      }
      const raw = rule ? (method === 'GET' ? rule.read : rule.write) : null;
      if (Array.isArray(raw)) return raw.join(', ');
      if (raw) return String(raw);
      return manifest.permissions?.[0] || '';
    };
    const summaryFor = (method, pattern) => {
      const segs = pattern.split('/').filter(Boolean).filter(s => !s.startsWith(':'));
      const last = (segs[segs.length - 1] || 'recurso').replace(/[-_]+/g, ' ');
      const verb = method === 'GET'
        ? (pattern.includes(':') ? 'Obtener' : 'Listar')
        : method === 'POST' ? 'Crear o ejecutar'
          : method === 'DELETE' ? 'Eliminar' : 'Actualizar';
      return `${verb}: ${last}`;
    };
    for (const def of ROUTE_DEFS) {
      const path = def.pattern.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
      const m = def.method.toLowerCase();
      if (paths[path]?.[m]) continue;
      const manifest = manifestForPath(def.pattern);
      const op = {
        tags: [manifest?.name || 'General'],
        summary: summaryFor(def.method, def.pattern),
        'x-required-permission': permForPath(manifest, def.pattern, def.method),
        responses: {
          200: { description: 'OK' },
          401: { description: 'No autenticado o API Key inválida' },
          403: { description: 'Permiso insuficiente' },
          429: { description: 'Rate limit excedido' },
        },
      };
      const paramNames = [...def.pattern.matchAll(/:([A-Za-z0-9_]+)/g)].map(x => x[1]);
      if (paramNames.length) {
        op.parameters = paramNames.map(name => ({ name, in: 'path', required: true, schema: { type: 'string' } }));
      } else if (def.method === 'GET') {
        op.parameters = [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 500 } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'sortBy', in: 'query', schema: { type: 'string' } },
          { name: 'sortDir', in: 'query', schema: { type: 'string', enum: ['ASC', 'DESC'] } },
        ];
      }
      if (!paths[path]) paths[path] = {};
      paths[path][m] = op;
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
        description: 'API REST versionada (/api/v1/*) autenticada con Bearer token (API Key) y control de acceso por permisos, whitelist de IP y rate limit.',
      },
      servers: [{ url: baseUrl }],
      security: [{ bearerAuth: [] }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'vg_live_...' },
        },
        schemas,
      },
      paths,
    };
  }

  getIntegracionesDocs({ baseUrl = 'http://localhost:3000' } = {}) {
    const openapi = this.buildOpenApiSpec({ baseUrl });
    const endpoints = Object.entries(openapi.paths).flatMap(([path, byMethod]) =>
      Object.entries(byMethod).map(([method, op]) => ({
        method: method.toUpperCase(),
        path,
        perm: op['x-required-permission'] || '',
        summary: op.summary || '',
        tag: op.tags?.[0] || '',
      })));
    return {
      openapi,
      endpoints,
      webhookEvents: WEBHOOK_EVENTS,
      permissions: ALL_PERMISSIONS,
      authHeaders: ['Authorization: Bearer vg_live_...'],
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
