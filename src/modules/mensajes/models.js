export const MENSAJES_MODELS = {
  mensajes_internos: {
    table: 'mensajes_internos',
    audit: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      remitente_usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      destinatario_usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      asunto: { type: 'TEXT', default: '' },
      cuerpo: { type: 'TEXT', notNull: true, required: true },
      canal_id: { type: 'INTEGER', references: 'mensajes_canales(id)', onDelete: 'CASCADE' },
      adjunto_url: { type: 'TEXT', default: '' },
      responde_a_id: { type: 'INTEGER', references: 'mensajes_internos(id)', onDelete: 'SET NULL' },
      editado_en: { type: 'TEXT', default: '' },
      adjunto_nombre: { type: 'TEXT', default: '' },
      entidad_tipo: { type: 'TEXT', default: '' },
      entidad_id: { type: 'INTEGER' },
      leido_en: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_dest_leido', columns: ['empresa_id', 'destinatario_usuario_id', 'leido_en'] },
      { name: 'idx_mensajes_remitente', columns: ['empresa_id', 'remitente_usuario_id'] },
      { name: 'idx_mensajes_canal', columns: ['empresa_id', 'canal_id'] },
    ],
  },

  mensajes_recordatorios: {
    table: 'mensajes_recordatorios',
    audit: true,
    defaultOrder: 'vence_en ASC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      mensaje_id: { type: 'INTEGER', references: 'mensajes_internos(id)', onDelete: 'SET NULL' },
      texto: { type: 'TEXT', notNull: true, required: true },
      vence_en: { type: 'TEXT', notNull: true, required: true },
      hecho: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
      hecho_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_recordatorios_usuario', columns: ['empresa_id', 'usuario_id', 'hecho', 'vence_en'] },
    ],
  },

  mensajes_canales: {
    table: 'mensajes_canales',
    audit: true,
    defaultOrder: 'nombre ASC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      nombre: { type: 'TEXT', notNull: true, required: true },
      descripcion: { type: 'TEXT', default: '' },
      creado_por: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      activo: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
    },
    indexes: [
      { name: 'idx_mensajes_canales_empresa', columns: ['empresa_id', 'activo'] },
    ],
  },

  mensajes_canal_miembros: {
    table: 'mensajes_canal_miembros',
    audit: true,
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      canal_id: { type: 'INTEGER', notNull: true, required: true, references: 'mensajes_canales(id)', onDelete: 'CASCADE' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      leido_hasta_id: { type: 'INTEGER', notNull: true, default: 0 },
    },
    indexes: [
      { name: 'idx_mensajes_canal_miembros_unique', columns: ['empresa_id', 'canal_id', 'usuario_id'], unique: true },
      { name: 'idx_mensajes_canal_miembros_usuario', columns: ['empresa_id', 'usuario_id'] },
    ],
  },
};
