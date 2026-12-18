import { api, toast } from '../../../lib/api.js';
import { esc } from '../../../lib/format.js';
import { mountPageView, renderSpreadsheetTable, showConfirmModal } from '../../../lib/engine/index.js';

export async function renderCategoriasContactosView() {
  const root = document.getElementById('app-view');
  let categorias = [];
  try {
    categorias = await api('/api/contactos/categorias');
  } catch (err) {
    toast(err.message, true);
  }

  mountPageView(root, {
    title: 'Categorías de Contactos',
    subtitle: 'Grupos para clasificar clientes, proveedores y talleres. Renombrar una categoría actualiza los contactos que la usan.',
    bodyHtml: `
    <div class="card">
      <div class="card-header">
        <h2>Categorías de Contactos</h2>
      </div>
      <div id="cat-contactos-container"></div>
    </div>
  `,
  });

  renderSpreadsheetTable(root.querySelector('#cat-contactos-container'), {
    rows: categorias,
    emptyText: 'No hay categorías de contactos cargadas. Escribí una fila nueva para agregar la primera.',
    compact: true,
    defaultNewRow: () => ({ nombre: '', descripcion: '', activo: 1, cantidad_contactos: 0 }),
    onCreateRow: async ({ row }) => {
      if (!String(row.nombre || '').trim()) return false;
      try {
        const res = await api('/api/contactos/categorias', {
          method: 'POST',
          body: JSON.stringify({
            nombre: String(row.nombre).trim(),
            descripcion: row.descripcion || '',
            activo: row.activo !== false ? 1 : 0,
          }),
        });
        if (res?.id) row.id = res.id;
        row.nombre = String(row.nombre).trim();
        row.cantidad_contactos = 0;
        toast('Categoría agregada');
        return true;
      } catch (err) {
        toast(err.message, true);
        throw err;
      }
    },
    columns: [
      {
        key: 'nombre',
        label: 'Nombre',
        type: 'text',
        parse: (v) => String(v || '').trim(),
        render: (c) => c.nombre ? esc(c.nombre) : '<span class="muted">Nueva categoría...</span>',
      },
      {
        key: 'descripcion',
        label: 'Descripción',
        type: 'text',
        render: (c) => c.descripcion ? esc(c.descripcion) : '<span class="muted">Sin descripción</span>',
      },
      {
        key: 'cantidad_contactos',
        label: 'Contactos',
        align: 'right',
        editable: false,
        render: (c) => esc(String(c.cantidad_contactos || 0)),
      },
      { key: 'activo', label: 'Activa', type: 'checkbox', align: 'center' },
    ],
    onDeleteRow: async (c) => {
      if (!(await showConfirmModal('¿Eliminar esta categoría de contactos?'))) return;
      try {
        await api(`/api/contactos/categorias/${c.id}`, { method: 'DELETE' });
        toast('Categoría eliminada');
        await renderCategoriasContactosView();
      } catch (err) {
        toast(err.message, true);
      }
    },
    onCellChange: async ({ row, key, value }) => {
      try {
        await api(`/api/contactos/categorias/${row.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            nombre: key === 'nombre' ? value : row.nombre,
            descripcion: key === 'descripcion' ? value : (row.descripcion || ''),
            activo: key === 'activo' ? Boolean(Number(value)) : Boolean(Number(row.activo)),
          }),
        });
        toast('Categoría actualizada');
      } catch (err) {
        toast(err.message, true);
        throw err;
      }
    },
  });
}
