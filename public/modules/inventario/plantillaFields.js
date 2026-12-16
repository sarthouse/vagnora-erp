// Metadata única de campos de Producto (plantilla): de acá salen las
// etiquetas de la grilla de Productos y de la ficha de plantilla.
export const PLANTILLA_FIELDS = [
  { name: 'nombre', label: 'Nombre', type: 'text', required: true },
  { name: 'codigo', label: 'Código / Prefijo SKU', type: 'text' },
  { name: 'tipo', label: 'Tipo', type: 'select' },
  { name: 'categoria', label: 'Categoría', type: 'text' },
  { name: 'proveedor_id', label: 'Proveedor', type: 'select' },
  { name: 'costo', label: 'Costo', type: 'number' },
  { name: 'precio', label: 'Precio', type: 'number' },
  { name: 'se_fabrica', label: 'Se fabrica', type: 'checkbox' },
  { name: 'se_compra', label: 'Se compra', type: 'checkbox' },
  { name: 'se_vende', label: 'Se vende', type: 'checkbox' },
  { name: 'requiere_lote', label: 'Requiere lote', type: 'checkbox' },
  { name: 'requiere_serial', label: 'Requiere serie', type: 'checkbox' },
];

export const PLANTILLA_FIELD_LABELS = Object.freeze(
  Object.fromEntries(PLANTILLA_FIELDS.map(f => [f.name, f.label])),
);
