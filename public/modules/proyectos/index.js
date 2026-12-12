import { createModuleGuard } from '../../lib/moduleRegistry.js';
import { renderProyectosView, renderNuevoProyectoView } from './views/proyectosView.js';
import { renderProyectoDetalleView } from './views/proyectoDetalleView.js';
import { renderCalendarioView } from './views/calendarioView.js';
import { renderDocumentosView } from './views/documentosView.js';
import { renderHojasView } from './views/hojasView.js';
import { renderTableroPersonalizadoView } from './views/tableroPersonalizadoView.js';
import { renderExpedientesView } from './views/expedientesView.js';
import { renderContratosView } from './views/contratosView.js';
import { renderArchivosView } from './views/archivosView.js';
import { renderFirmarPublicView } from './views/firmarPublicView.js';
import { renderTareasView } from './views/tareasView.js';
import { renderWorkspaceDetalleView } from './views/workspaceDetalleView.js';
import { registerProyectosTours } from './tour.js';

export function registerProyectosFrontend(registry, addRoute) {
  registry.register({ id: 'proyectos', label: 'Proyectos y Productividad', kind: 'app' });
  registerProyectosTours();
  const guard = createModuleGuard(registry, 'proyectos', 'Proyectos y Productividad');

  addRoute('/proyectos', guard(() => renderProyectosView()), 'proyectos.ver');
  addRoute('/proyectos/nuevo', guard(() => renderNuevoProyectoView()), 'proyectos.editar');
  addRoute('/proyectos/calendario', guard(() => renderCalendarioView()), 'proyectos.ver');
  addRoute('/proyectos/documentos', guard(() => renderDocumentosView()), 'proyectos.ver');
  addRoute('/proyectos/documentos/:id', guard((c, { id }) => renderWorkspaceDetalleView(c, 'documento', id)), 'proyectos.ver');
  addRoute('/proyectos/hojas', guard(() => renderHojasView()), 'proyectos.ver');
  addRoute('/proyectos/hojas/:id', guard((c, { id }) => renderWorkspaceDetalleView(c, 'hoja', id)), 'proyectos.ver');
  addRoute('/proyectos/tableros', guard(() => renderTableroPersonalizadoView()), 'proyectos.ver');
  addRoute('/proyectos/expedientes', guard(() => renderExpedientesView()), 'proyectos.ver');
  addRoute('/proyectos/expedientes/:id', guard((c, { id }) => renderWorkspaceDetalleView(c, 'expediente', id)), 'proyectos.ver');
  addRoute('/proyectos/contratos', guard(() => renderContratosView()), 'proyectos.ver');
  addRoute('/proyectos/contratos/:id', guard((c, { id }) => renderWorkspaceDetalleView(c, 'contrato', id)), 'proyectos.ver');
  addRoute('/proyectos/plantillas/:id', guard((c, { id }) => renderWorkspaceDetalleView(c, 'plantilla', id)), 'proyectos.ver');
  addRoute('/proyectos/clausulas/:id', guard((c, { id }) => renderWorkspaceDetalleView(c, 'clausula', id)), 'proyectos.ver');
  addRoute('/proyectos/archivos', guard(() => renderArchivosView()), 'proyectos.ver');
  addRoute('/proyectos/:id', guard((_container, { id }) => renderProyectoDetalleView(id)), 'proyectos.ver');
  // Mi Día se fusionó en Tareas (alcance Hoy): redirect para enlaces viejos
  addRoute('/mi-dia', () => { window.location.href = '/tareas?scope=hoy'; }, 'proyectos.ver');
  // Portal público de firma electrónica (Ley 25.506)
  addRoute('/firmar/:token', (container, { token }) => renderFirmarPublicView(container || document.getElementById('app-view'), token));
  // Retrocompatibilidad: /tareas sigue disponible sin exigir permiso proyectos.ver
  addRoute('/tareas', renderTareasView);
  addRoute('/tareas/:id', (c, { id }) => renderWorkspaceDetalleView(c, 'tarea', id));
}
