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
      entidad_tipo: { type: 'TEXT', default: '' },
      entidad_id: { type: 'INTEGER' },
      leido_en: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_mensajes_dest_leido', columns: ['empresa_id', 'destinatario_usuario_id', 'leido_en'] },
      { name: 'idx_mensajes_remitente', columns: ['empresa_id', 'remitente_usuario_id'] },
    ],
  },
};
