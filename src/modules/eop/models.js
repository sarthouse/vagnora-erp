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
      monto_uci: { type: 'REAL' },
      monto_liberado: { type: 'REAL' },
      indice_serie: { type: 'TEXT', notNull: true, default: '' },
      indice_fecha_snapshot: { type: 'TEXT', default: '' },
      indice_valor_snapshot: { type: 'REAL' },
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

  taller_diligencias: {
    table: 'taller_diligencias',
    audit: true,
    fields: {
      contacto_id: { type: 'INTEGER', notNull: true, required: true, references: 'contactos(id)', onDelete: 'CASCADE' },
      estado: {
        type: 'TEXT', notNull: true, default: 'Incompleto',
        enum: ['Vigente', 'Vencido', 'Incompleto'],
      },
      observaciones: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, contacto_id)'],
    indexes: [{ name: 'idx_taller_diligencias_contacto', columns: ['empresa_id', 'contacto_id'] }],
  },

  taller_diligencia_items: {
    table: 'taller_diligencia_items',
    audit: true,
    defaultOrder: 'id ASC',
    fields: {
      diligencia_id: { type: 'INTEGER', notNull: true, required: true, references: 'taller_diligencias(id)', onDelete: 'CASCADE' },
      tipo: {
        type: 'TEXT', notNull: true, default: 'otro',
        enum: ['f931', 'art', 'bancarizacion', 'constancia_afip', 'otro'],
      },
      descripcion: { type: 'TEXT', default: '' },
      vencimiento: { type: 'TEXT', default: '' },
      estado: {
        type: 'TEXT', notNull: true, default: 'Pendiente',
        enum: ['Pendiente', 'Listo'],
      },
      documento_ref: { type: 'TEXT', default: '' },
      legal_documento_id: { type: 'INTEGER', references: 'legal_documentos(id)', onDelete: 'SET NULL' },
    },
    constraints: ['UNIQUE(empresa_id, diligencia_id, tipo)'],
    indexes: [{ name: 'idx_diligencia_items_diligencia', columns: ['empresa_id', 'diligencia_id'] }],
  },

  comunicaciones_oficiales: {
    table: 'comunicaciones_oficiales',
    audit: true,
    defaultOrder: 'id DESC',
    fields: {
      contacto_id: { type: 'INTEGER', notNull: true, required: true, references: 'contactos(id)', onDelete: 'CASCADE' },
      asunto: { type: 'TEXT', notNull: true, required: true, label: 'Asunto' },
      cuerpo: { type: 'TEXT', notNull: true, default: '' },
      estado: {
        type: 'TEXT', notNull: true, default: 'Enviada',
        enum: ['Enviada', 'Acusada', 'Vencida'],
      },
      enviada_en: { type: 'TEXT', notNull: true, default: '' },
      plazo_vencimiento_en: { type: 'TEXT', default: '' },
      acuse_en: { type: 'TEXT', default: '' },
      acuse_usuario_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      sello_id: { type: 'INTEGER', references: 'sellos_documento(id)', onDelete: 'SET NULL' },
    },
    indexes: [
      { name: 'idx_comunicaciones_contacto', columns: ['empresa_id', 'contacto_id', 'estado'] },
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
      alerta_distancia: { type: 'TEXT', notNull: true, default: '' },
    },
    indexes: [
      { name: 'idx_taller_decl_etapa', columns: ['empresa_id', 'orden_etapa_id', 'estado'] },
      { name: 'idx_taller_decl_contacto', columns: ['empresa_id', 'contacto_id'] },
    ],
  },
};
