import { renderPlantillasView } from './views/plantillasView.js';
import { renderPlantillaFormView } from './views/plantillaFormView.js';
import { renderInventarioView } from './views/inventarioView.js';
import { renderConteoCiclicoView } from './views/conteoCiclicoView.js';
import { renderFlujoStockView } from './views/flujoStockView.js';
import { renderCuadroStockView } from './views/cuadroStockView.js';
import { renderEdicionMasivaView } from './views/edicionMasivaView.js';
import { renderOperacionesStockView, renderOperacionStockFormView, renderOperacionStockDetalleView } from './views/operacionesStockView.js';
import {
  renderCategoriasView,
  renderVariantesView,
  renderUnidadesView,
  renderUbicacionesView,
} from './views/catalogoConfigView.js';
import { registerInventarioTours } from './tour.js';
import { renderRutasStockView } from './views/rutasStockView.js';
import { renderCostosConsolidadosView } from '../mrp/views/costosConsolidadosView.js';
import { renderKardexView } from './views/kardexView.js';
import { renderTrazabilidadView } from './views/trazabilidadView.js';

export function registerInventarioFrontend(registry, addRoute, { navigate } = {}) {
  registry.register({ id: 'inventario', label: 'Inventario', kind: 'core' });
  registerInventarioTours();

  addRoute('/productos', () => renderPlantillasView(), 'inventario.ver');
  addRoute('/plantillas/nueva', () => renderPlantillaFormView(), 'inventario.editar');
  addRoute('/plantillas/:id', (_c, params) => renderPlantillaFormView(params), 'inventario.ver');
  addRoute('/inventario', () => renderInventarioView(), 'inventario.ver');
  addRoute('/inventario/conteos-ciclicos', () => renderConteoCiclicoView(), 'inventario.ver');
  addRoute('/inventario/flujo-stock', () => renderFlujoStockView(), 'inventario.ver');
  addRoute('/inventario/cuadro-stock', () => renderCuadroStockView(), 'inventario.ver');
  addRoute('/inventario/edicion-masiva', () => renderEdicionMasivaView(), 'inventario.editar');
  addRoute('/traslados', () => navigate('/operaciones-stock?tipo=traslado'), 'inventario.ver');
  addRoute('/operaciones-stock', () => renderOperacionesStockView(), 'inventario.ver');
  addRoute('/remitos', () => navigate('/operaciones-stock?tipo=remito_taller'), 'inventario.ver');
  addRoute('/operaciones-stock/nueva', () => renderOperacionStockFormView({ mode: 'operacion' }), 'inventario.editar');
  addRoute('/remitos/nuevo', () => renderOperacionStockFormView({ mode: 'remito' }), 'inventario.editar');
  addRoute('/operaciones-stock/:id', (_c, params) => renderOperacionStockDetalleView(params), 'inventario.ver');
  addRoute('/inventario/categorias', () => renderCategoriasView(), 'inventario.ver');
  addRoute('/inventario/costos', () => renderCostosConsolidadosView(), 'inventario.ver');
  addRoute('/inventario/kardex', () => renderKardexView(), 'inventario.ver');
  addRoute('/inventario/trazabilidad', () => renderTrazabilidadView(), 'inventario.ver');
  addRoute('/inventario/variantes', () => renderVariantesView(), 'inventario.ver');
  addRoute('/inventario/unidades', () => renderUnidadesView(), 'inventario.ver');
  addRoute('/inventario/ubicaciones', () => renderUbicacionesView(), 'inventario.ver');
  addRoute('/inventario/rutas', () => renderRutasStockView(), 'inventario.ver');
  addRoute('/entregas', () => navigate('/operaciones-stock?tipo=entrega'), 'inventario.ver');
  addRoute('/entregas/nueva', () => navigate('/operaciones-stock/nueva'), 'inventario.editar');
}
