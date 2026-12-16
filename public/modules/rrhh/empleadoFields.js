// Metadata única de campos de Empleado: de acá salen las etiquetas y tipos
// de la grilla de Nómina y de la ficha de legajo. Cambiar una etiqueta acá
// la cambia en los dos lugares.
export const EMPLEADO_FIELDS = [
  { name: 'legajo', label: 'Legajo', type: 'text' },
  { name: 'apellido', label: 'Apellido', type: 'text' },
  { name: 'nombre', label: 'Nombre', type: 'text', required: true },
  { name: 'cuil', label: 'CUIL', type: 'text' },
  { name: 'fecha_ingreso', label: 'Fecha Ingreso', type: 'date' },
  { name: 'fecha_egreso', label: 'Fecha Egreso', type: 'date' },
  { name: 'puesto', label: 'Puesto', type: 'text' },
  { name: 'sector', label: 'Sector', type: 'select', options: ['Producción', 'Administración', 'Comercial'] },
  { name: 'convenio_cct_id', label: 'Convenio CCT', type: 'select' },
  { name: 'categoria_cct_id', label: 'Categoría', type: 'select' },
  { name: 'sueldo_basico', label: 'Sueldo Básico', type: 'number' },
  { name: 'cbu', label: 'CBU (22 dígitos)', type: 'text' },
  { name: 'cuenta_sueldos_id', label: 'Cuenta Sueldos', type: 'select' },
  { name: 'activo', label: 'Activo', type: 'checkbox' },
];

export const EMPLEADO_FIELD_LABELS = Object.freeze(
  Object.fromEntries(EMPLEADO_FIELDS.map(f => [f.name, f.label])),
);
