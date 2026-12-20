export const FLOTAS_MODELS = {
  flotas_vehiculos: {
    table: 'flotas_vehiculos',
    audit: true,
    updatedAt: true,
    defaultOrder: 'patente ASC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      patente: { type: 'TEXT', notNull: true, required: true },
      descripcion: { type: 'TEXT', default: '' },
      transportista_contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      vencimiento_vtv: { type: 'TEXT', default: '' },
      vencimiento_seguro: { type: 'TEXT', default: '' },
      vencimiento_ruta: { type: 'TEXT', default: '' },
      activo: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, patente)'],
    indexes: [
      { name: 'idx_flotas_vehiculos_emp_activo', columns: ['empresa_id', 'activo'] },
    ],
  },

  hojas_ruta: {
    table: 'hojas_ruta',
    audit: true,
    updatedAt: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      numero: { type: 'TEXT', notNull: true, required: true },
      fecha: { type: 'TEXT', notNull: true, required: true },
      vehiculo_id: { type: 'INTEGER', references: 'flotas_vehiculos(id)', onDelete: 'SET NULL' },
      chofer_contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      estado: {
        type: 'TEXT', notNull: true, default: 'Borrador',
        enum: ['Borrador', 'Confirmada', 'Completada', 'Cancelada'],
      },
      observaciones: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, numero)'],
    indexes: [
      { name: 'idx_hojas_ruta_emp_fecha', columns: ['empresa_id', 'fecha'] },
      { name: 'idx_hojas_ruta_emp_estado', columns: ['empresa_id', 'estado'] },
    ],
  },

  hoja_ruta_paradas: {
    table: 'hoja_ruta_paradas',
    timestamps: false,
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      hoja_ruta_id: { type: 'INTEGER', notNull: true, required: true, references: 'hojas_ruta(id)', onDelete: 'CASCADE' },
      orden: { type: 'INTEGER', notNull: true, default: 0 },
      operacion_stock_id: { type: 'INTEGER', references: 'operaciones_stock(id)', onDelete: 'SET NULL' },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      direccion: { type: 'TEXT', default: '' },
      lat: { type: 'REAL', default: null },
      lng: { type: 'REAL', default: null },
      estado_parada: {
        type: 'TEXT', notNull: true, default: 'Pendiente',
        enum: ['Pendiente', 'Entregada', 'Omitida'],
      },
      observaciones: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_hoja_paradas_hoja_orden', columns: ['empresa_id', 'hoja_ruta_id', 'orden'] },
    ],
  },

  logistica_config: {
    table: 'logistica_config',
    audit: true,
    updatedAt: true,
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      proveedor: {
        type: 'TEXT', notNull: true, required: true,
        enum: ['correo_argentino', 'andreani', 'oca', 'ocasa'],
      },
      activo: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
      entorno: {
        type: 'TEXT', notNull: true, default: 'homologacion',
        enum: ['homologacion', 'produccion'],
      },
      api_url: { type: 'TEXT', default: '' },
      usuario_enc: { type: 'TEXT', default: '' },
      password_enc: { type: 'TEXT', default: '' },
      api_key_enc: { type: 'TEXT', default: '' },
      contrato: { type: 'TEXT', default: '' },
      cliente_id: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, proveedor)'],
    indexes: [
      { name: 'idx_logistica_config_empresa', columns: ['empresa_id', 'proveedor'] },
    ],
  },
};
