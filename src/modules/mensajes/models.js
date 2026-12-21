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
      borrado_en: { type: 'TEXT', default: '' },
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

  mensajes_ediciones: {
    table: 'mensajes_ediciones',
    audit: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      mensaje_id: { type: 'INTEGER', notNull: true, required: true, references: 'mensajes_internos(id)', onDelete: 'CASCADE' },
      cuerpo_anterior: { type: 'TEXT', default: '' },
      editado_por: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      editado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_ediciones_mensaje', columns: ['empresa_id', 'mensaje_id'] },
    ],
  },

  mensajes_reacciones: {
    table: 'mensajes_reacciones',
    audit: true,
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      mensaje_id: { type: 'INTEGER', notNull: true, required: true, references: 'mensajes_internos(id)', onDelete: 'CASCADE' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      emoji: { type: 'TEXT', notNull: true, required: true },
    },
    indexes: [
      { name: 'idx_mensajes_reacciones_unique', columns: ['empresa_id', 'mensaje_id', 'usuario_id', 'emoji'], unique: true },
      { name: 'idx_mensajes_reacciones_mensaje', columns: ['empresa_id', 'mensaje_id'] },
    ],
  },

  mensajes_fijados: {
    table: 'mensajes_fijados',
    audit: true,
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      mensaje_id: { type: 'INTEGER', notNull: true, required: true, references: 'mensajes_internos(id)', onDelete: 'CASCADE' },
      canal_id: { type: 'INTEGER', references: 'mensajes_canales(id)', onDelete: 'CASCADE' },
      contraparte_id: { type: 'INTEGER' },
      entidad_tipo: { type: 'TEXT', default: '' },
      entidad_id: { type: 'INTEGER' },
      fijado_por: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      fijado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_fijados_unique', columns: ['empresa_id', 'mensaje_id'], unique: true },
      { name: 'idx_mensajes_fijados_contexto', columns: ['empresa_id', 'canal_id'] },
    ],
  },

  mensajes_notificaciones: {
    table: 'mensajes_notificaciones',
    audit: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      mensaje_id: { type: 'INTEGER', references: 'mensajes_internos(id)', onDelete: 'SET NULL' },
      canal_id: { type: 'INTEGER', references: 'mensajes_canales(id)', onDelete: 'CASCADE' },
      tipo: { type: 'TEXT', notNull: true, default: 'mencion' },
      leida_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_notif_usuario', columns: ['empresa_id', 'usuario_id', 'leida_en'] },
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
