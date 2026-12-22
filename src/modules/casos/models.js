export const CASOS_MODELS = {
  casos: {
    table: 'casos',
    audit: true,
    updatedAt: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      numero: { type: 'TEXT', notNull: true, required: true },
      tipo: {
        type: 'TEXT', notNull: true, default: 'soporte',
        enum: ['soporte', 'garantia', 'rma', 'reparacion', 'mantenimiento'],
      },
      estado: {
        type: 'TEXT', notNull: true, default: 'Abierto',
        enum: ['Abierto', 'En análisis', 'En reparación', 'Esperando cliente', 'Resuelto', 'Cerrado', 'Cancelado'],
      },
      prioridad: {
        type: 'TEXT', notNull: true, default: 'media',
        enum: ['baja', 'media', 'alta', 'urgente'],
      },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      venta_id: { type: 'INTEGER', references: 'ventas(id)', onDelete: 'SET NULL' },
      producto_id: { type: 'INTEGER', references: 'productos(id)', onDelete: 'SET NULL' },
      serial_id: { type: 'INTEGER', references: 'stock_seriales(id)', onDelete: 'SET NULL' },
      lote_id: { type: 'INTEGER', references: 'lotes(id)', onDelete: 'SET NULL' },
      responsable_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      titulo: { type: 'TEXT', notNull: true, required: true },
      descripcion: { type: 'TEXT', default: '' },
      fecha_compromiso: { type: 'TEXT', default: '' },
      resolucion: { type: 'TEXT', default: '' },
      devolucion_disposicion: { type: 'TEXT', default: '' },
      nc_id: { type: 'INTEGER', references: 'ventas(id)', onDelete: 'SET NULL' },
      venta_reemplazo_id: { type: 'INTEGER', references: 'ventas(id)', onDelete: 'SET NULL' },
      creado_en: { type: 'TEXT', default: '' },
      cerrado_en: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, numero)'],
    indexes: [
      { name: 'idx_casos_emp_estado_fecha', columns: ['empresa_id', 'estado', 'fecha_compromiso'] },
      { name: 'idx_casos_emp_tipo_estado', columns: ['empresa_id', 'tipo', 'estado'] },
    ],
  },
};
