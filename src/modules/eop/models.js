export const EOP_MODELS = {
  op_hitos_escrow: {
    table: 'op_hitos_escrow',
    audit: true,
    defaultOrder: 'id DESC',
    fields: {
      orden_id: { type: 'INTEGER', notNull: true, required: true, references: 'ordenes_produccion(id)', onDelete: 'CASCADE' },
      orden_etapa_id: { type: 'INTEGER', references: 'orden_etapas(id)', onDelete: 'CASCADE' },
      taller_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      monto: { type: 'REAL', notNull: true, default: 0, min: 0 },
      mora_devengada: { type: 'REAL', notNull: true, default: 0 },
      estado: {
        type: 'TEXT', notNull: true, default: 'Pendiente',
        enum: ['Pendiente', 'Depositado', 'Listo', 'Liberado', 'Vencido', 'Cancelado'],
      },
      silencio_positivo: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
      fecha_vencimiento: { type: 'TEXT', default: '' },
      depositado_en: { type: 'TEXT', default: '' },
      listo_en: { type: 'TEXT', default: '' },
      liberado_en: { type: 'TEXT', default: '' },
      pago_id: { type: 'INTEGER', references: 'pagos(id)', onDelete: 'SET NULL' },
      observaciones: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, orden_etapa_id)'],
    indexes: [
      { name: 'idx_eop_hitos_orden', columns: ['empresa_id', 'orden_id', 'estado'] },
      { name: 'idx_eop_hitos_taller', columns: ['empresa_id', 'taller_id', 'estado'] },
    ],
  },

  taller_declaraciones: {
    table: 'taller_declaraciones',
    audit: true,
    defaultOrder: 'id DESC',
    fields: {
      orden_id: { type: 'INTEGER', notNull: true, references: 'ordenes_produccion(id)', onDelete: 'CASCADE' },
      orden_etapa_id: { type: 'INTEGER', notNull: true, references: 'orden_etapas(id)', onDelete: 'CASCADE' },
      contacto_id: { type: 'INTEGER', notNull: true, references: 'contactos(id)', onDelete: 'CASCADE' },
      cantidad: { type: 'REAL', notNull: true, default: 0 },
      lat: { type: 'REAL' },
      lng: { type: 'REAL' },
      usuario_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      estado: {
        type: 'TEXT', notNull: true, default: 'Pendiente',
        enum: ['Pendiente', 'Confirmada', 'Rechazada'],
      },
      notas: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_taller_decl_etapa', columns: ['empresa_id', 'orden_etapa_id', 'estado'] },
      { name: 'idx_taller_decl_contacto', columns: ['empresa_id', 'contacto_id'] },
    ],
  },
};
