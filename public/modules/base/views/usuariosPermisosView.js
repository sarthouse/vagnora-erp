import { mountViewSchema } from '../../../lib/engine/index.js';
import { renderGruposSection, renderUsuariosSection } from './seguridadSection.js';

export async function renderUsuariosView() {
  const root = document.getElementById('app-view');

  mountViewSchema(root, {
    entity: 'usuarios',
    title: 'Usuarios',
    subtitle: 'Administración de cuentas de acceso y su estado.',
    statusbar: { actions: [] },
    kpis: [],
    sheet: {
      footerHtml: `<div id="seguridad-usuarios-host"></div>`,
      tabs: [],
    },
    onAfterMount: async () => {
      await renderUsuariosSection(root.querySelector('#seguridad-usuarios-host'));
    },
  });
}

export async function renderGruposView() {
  const root = document.getElementById('app-view');

  mountViewSchema(root, {
    entity: 'grupos',
    title: 'Grupos y Permisos',
    subtitle: 'Definí roles y permisos por módulo para los usuarios del sistema.',
    statusbar: { actions: [] },
    kpis: [],
    sheet: {
      footerHtml: `<div id="seguridad-grupos-host"></div>`,
      tabs: [],
    },
    onAfterMount: async () => {
      await renderGruposSection(root.querySelector('#seguridad-grupos-host'));
    },
  });
}
