import * as baseMod from './base/index.js';
import * as inventarioMod from './inventario/index.js';
import * as mrpMod from './mrp/index.js';
import * as comprasMod from './compras/index.js';
import * as ventasMod from './ventas/index.js';
import * as tesoreriaMod from './tesoreria/index.js';
import * as contactosMod from './contactos/index.js';
import * as afipMod from './afip/index.js';
import * as rrhhMod from './rrhh/index.js';
import * as woocommerceMod from './woocommerce/index.js';
import * as mercadolibreMod from './mercadolibre/index.js';
import * as posMod from './pos/index.js';
import * as etiquetasMod from './etiquetas/index.js';
import * as crmMod from './crm/index.js';
import * as proyectosMod from './proyectos/index.js';
import * as casosMod from './casos/index.js';
import * as flotasMod from './flotas/index.js';
import * as legalMod from './legal/index.js';
import * as mercadopagoMod from './mercadopago/index.js';
import * as eopMod from './eop/index.js';
import * as mensajesMod from './mensajes/index.js';

const MODULE_ROUTE_HANDLERS = [
  ...baseMod.routeHandlers,
  ...inventarioMod.routeHandlers,
  ...mrpMod.routeHandlers,
  ...comprasMod.routeHandlers,
  ...ventasMod.routeHandlers,
  ...tesoreriaMod.routeHandlers,
  ...contactosMod.routeHandlers,
  ...afipMod.routeHandlers,
  ...rrhhMod.routeHandlers,
  ...woocommerceMod.routeHandlers,
  ...mercadolibreMod.routeHandlers,
  ...posMod.routeHandlers,
  ...etiquetasMod.routeHandlers,
  ...crmMod.routeHandlers,
  ...proyectosMod.routeHandlers,
  ...casosMod.routeHandlers,
  ...flotasMod.routeHandlers,
  ...legalMod.routeHandlers,
  ...mercadopagoMod.routeHandlers,
  ...eopMod.routeHandlers,
  ...mensajesMod.routeHandlers,
];

export async function dispatchModuleRoutes(req, res, pathname, user) {
  for (const handler of MODULE_ROUTE_HANDLERS) {
    if (await handler(req, res, pathname, user)) return true;
  }
  return false;
}
