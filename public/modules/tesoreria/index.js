import { renderTesoreriaView, renderPagosView, renderPagoFormView, renderCobrosView, renderCobroFormView } from './views/tesoreriaView.js';
import { renderFlujoCajaView } from './views/flujoCajaView.js';
import { renderChequesView } from './views/chequesView.js';
import { renderTesoreriaCuentasView } from './views/tesoreriaCuentasView.js';
import { renderConciliacionBancariaView } from '../contabilidad/views/contabilidadAvanzadaView.js';
import { renderMargenConsolidadoView } from './views/margenConsolidadoView.js';
import { renderPrestamosView } from './views/prestamosView.js';
import { renderConciliacionBancariaViewNueva } from './views/conciliacionBancariaView.js';
import { registerTesoreriaTours } from './tour.js';

export function registerTesoreriaFrontend(registry, addRoute) {
  registry.register({ id: 'tesoreria', label: 'Tesorería', kind: 'core' });
  registerTesoreriaTours();

  addRoute('/tesoreria', () => renderTesoreriaView(), 'tesoreria.ver');
  addRoute('/tesoreria/flujo-caja', () => renderFlujoCajaView(), 'tesoreria.ver');
  addRoute('/tesoreria/cheques', () => renderChequesView(), 'tesoreria.ver');
  addRoute('/tesoreria/prestamos', () => renderPrestamosView(), 'tesoreria.ver');
  addRoute('/tesoreria/cuentas', () => renderTesoreriaCuentasView(), 'tesoreria.ver');
  addRoute('/tesoreria/pagos', () => renderPagosView(), 'tesoreria.ver');
  addRoute('/tesoreria/pagos/nuevo', () => renderPagoFormView(), 'tesoreria.editar');
  addRoute('/tesoreria/cobros', () => renderCobrosView(), 'tesoreria.ver');
  addRoute('/tesoreria/cobros/nuevo', () => renderCobroFormView(), 'tesoreria.editar');
  addRoute('/tesoreria/conciliacion', () => renderConciliacionBancariaViewNueva(), 'tesoreria.ver');
  addRoute('/reportes/margen-consolidado', () => renderMargenConsolidadoView(), 'tesoreria.ver');
}
