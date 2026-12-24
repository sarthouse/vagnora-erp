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

  mensajes_vistos: {
    table: 'mensajes_vistos',
    audit: true,
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      mensaje_id: { type: 'INTEGER', notNull: true, required: true, references: 'mensajes_internos(id)', onDelete: 'CASCADE' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      visto_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_vistos_unique', columns: ['empresa_id', 'mensaje_id', 'usuario_id'], unique: true },
      { name: 'idx_mensajes_vistos_usuario', columns: ['empresa_id', 'usuario_id'] },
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
      entidad_tipo: { type: 'TEXT', default: '' },
      entidad_id: { type: 'INTEGER' },
      titulo: { type: 'TEXT', default: '' },
      cuerpo: { type: 'TEXT', default: '' },
      leida_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_notif_usuario', columns: ['empresa_id', 'usuario_id', 'leida_en'] },
    ],
  },

  mensajes_archivadas: {
    table: 'mensajes_archivadas',
    audit: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      contraparte_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'CASCADE' },
      canal_id: { type: 'INTEGER', references: 'mensajes_canales(id)', onDelete: 'CASCADE' },
      archivado_en: { type: 'TEXT', notNull: true, default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_archivadas_usuario', columns: ['empresa_id', 'usuario_id'] },
    ],
  },

  push_suscriptores: {
    table: 'push_suscriptores',
    audit: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      endpoint: { type: 'TEXT', notNull: true, required: true },
      p256dh: { type: 'TEXT', notNull: true, default: '' },
      auth: { type: 'TEXT', notNull: true, default: '' },
      activo: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
      creado_en: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, usuario_id, endpoint)'],
    indexes: [
      { name: 'idx_push_suscriptores_usuario', columns: ['empresa_id', 'usuario_id', 'activo'] },
    ],
  },

  mensajes_programados: {
    table: 'mensajes_programados',
    audit: true,
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      destinatario_usuario_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'CASCADE' },
      canal_id: { type: 'INTEGER', references: 'mensajes_canales(id)', onDelete: 'CASCADE' },
      entidad_tipo: { type: 'TEXT', default: '' },
      entidad_id: { type: 'INTEGER' },
      cuerpo: { type: 'TEXT', default: '' },
      adjunto_url: { type: 'TEXT', default: '' },
      adjunto_nombre: { type: 'TEXT', default: '' },
      asunto: { type: 'TEXT', default: '' },
      programado_en: { type: 'TEXT', notNull: true, required: true },
      enviado_en: { type: 'TEXT', default: '' },
      mensaje_id: { type: 'INTEGER', references: 'mensajes_internos(id)', onDelete: 'SET NULL' },
      error_detalle: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_programados_vencen', columns: ['empresa_id', 'enviado_en', 'programado_en'] },
      { name: 'idx_mensajes_programados_usuario', columns: ['empresa_id', 'usuario_id', 'enviado_en'] },
    ],
  },

  mensajes_encuestas: {
    table: 'mensajes_encuestas',
    audit: true,
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      canal_id: { type: 'INTEGER', notNull: true, required: true, references: 'mensajes_canales(id)', onDelete: 'CASCADE' },
      mensaje_id: { type: 'INTEGER', notNull: true, required: true, references: 'mensajes_internos(id)', onDelete: 'CASCADE' },
      pregunta: { type: 'TEXT', notNull: true, required: true },
      opciones_json: { type: 'TEXT', default: '[]' },
      creado_por: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      creado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_encuestas_mensaje', columns: ['empresa_id', 'mensaje_id'], unique: true },
      { name: 'idx_mensajes_encuestas_canal', columns: ['empresa_id', 'canal_id'] },
    ],
  },

  mensajes_encuesta_votos: {
    table: 'mensajes_encuesta_votos',
    audit: true,
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      encuesta_id: { type: 'INTEGER', notNull: true, required: true, references: 'mensajes_encuestas(id)', onDelete: 'CASCADE' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      opcion_idx: { type: 'INTEGER', notNull: true, required: true },
    },
    indexes: [
      { name: 'idx_mensajes_encuesta_votos_unique', columns: ['empresa_id', 'encuesta_id', 'usuario_id'], unique: true },
      { name: 'idx_mensajes_encuesta_votos_encuesta', columns: ['empresa_id', 'encuesta_id'] },
    ],
  },

  mensajes_stickers: {
    table: 'mensajes_stickers',
    audit: true,
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      url: { type: 'TEXT', notNull: true, required: true },
      nombre: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_stickers_usuario', columns: ['empresa_id', 'usuario_id'] },
    ],
  },

  mensajes_topicos: {
    table: 'mensajes_topicos',
    audit: true,
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      topico: { type: 'TEXT', notNull: true, required: true },
      canal_id: { type: 'INTEGER', references: 'mensajes_canales(id)', onDelete: 'CASCADE' },
      destino_usuario_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'CASCADE' },
      creado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_topicos_usuario', columns: ['empresa_id', 'usuario_id'] },
      { name: 'idx_mensajes_topicos_topico', columns: ['empresa_id', 'topico'] },
    ],
  },

  mensajes_llamadas: {
    table: 'mensajes_llamadas',
    audit: true,
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      tipo: { type: 'TEXT', notNull: true, default: 'directa' },
      canal_id: { type: 'INTEGER', references: 'mensajes_canales(id)', onDelete: 'CASCADE' },
      otro_usuario_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      iniciada_por: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      video: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
      estado: { type: 'TEXT', notNull: true, default: 'completada' },
      inicio_en: { type: 'TEXT', default: '' },
      fin_en: { type: 'TEXT', default: '' },
      duracion_seg: { type: 'INTEGER', notNull: true, default: 0 },
    },
    indexes: [
      { name: 'idx_mensajes_llamadas_iniciador', columns: ['empresa_id', 'iniciada_por', 'inicio_en'] },
      { name: 'idx_mensajes_llamadas_canal', columns: ['empresa_id', 'canal_id', 'inicio_en'] },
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

  ia_config: {
    table: 'ia_config',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      proveedor: { type: 'TEXT', notNull: true, default: 'gemini' },
      modelo: { type: 'TEXT', notNull: true, default: 'gemini-2.5-flash' },
      api_key_enc: { type: 'TEXT', default: '' },
      activo: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
    },
    constraints: ['UNIQUE(empresa_id)'],
  },
};
