import { renderVentasView, renderVentaFormView } from './views/ventasView.js';
import { renderNotasAjusteView, renderNotaAjusteFormView } from './views/notaAjusteView.js';
import { renderComercialReglasView } from './views/comercialReglasView.js';
import { renderSuscripcionesView } from './views/suscripcionesView.js';
import { renderPedidosVentaView } from './views/pedidosVentaView.js';
import { renderCondicionesComercialesView } from './views/condicionesComercialesView.js';
import { registerVentasTours } from './tour.js';

export function registerVentasFrontend(registry, addRoute) {
  registry.register({ id: 'ventas', label: 'Ventas', kind: 'core' });
  registerVentasTours();

  addRoute('/ventas', () => renderVentasView(), 'ventas.ver');
  addRoute('/pedidos-venta', () => renderPedidosVentaView(), 'ventas.ver');
  addRoute('/ventas/notas-credito', () => renderNotasAjusteView({ dominio: 'ventas', clase: 'nota_credito' }), 'ventas.ver');
  addRoute('/ventas/notas-credito/nueva', () => renderNotaAjusteFormView({ dominio: 'ventas', clase: 'nota_credito' }), 'ventas.editar');
  addRoute('/ventas/notas-credito/:id', (_c, params) => renderNotaAjusteFormView({ ...params, dominio: 'ventas', clase: 'nota_credito' }), 'ventas.ver');
  addRoute('/ventas/notas-debito', () => renderNotasAjusteView({ dominio: 'ventas', clase: 'nota_debito' }), 'ventas.ver');
  addRoute('/ventas/notas-debito/nueva', () => renderNotaAjusteFormView({ dominio: 'ventas', clase: 'nota_debito' }), 'ventas.editar');
  addRoute('/ventas/notas-debito/:id', (_c, params) => renderNotaAjusteFormView({ ...params, dominio: 'ventas', clase: 'nota_debito' }), 'ventas.ver');
  addRoute('/ventas/reglas', () => renderComercialReglasView(), 'ventas.ver');
  addRoute('/condiciones-comerciales', () => renderCondicionesComercialesView(), 'ventas.ver');
  addRoute('/ventas/suscripciones', () => renderSuscripcionesView(), 'ventas.ver');
  addRoute('/ventas/nueva', () => renderVentaFormView(), 'ventas.editar');
  addRoute('/ventas/:id', (_c, params) => renderVentaFormView(params), 'ventas.ver');
}
