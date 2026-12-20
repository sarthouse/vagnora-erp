export const LEGAL_MODELS = {
  legal_sociedades: {
    table: 'legal_sociedades',
    audit: true,
    updatedAt: true,
    defaultOrder: 'denominacion ASC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      denominacion: { type: 'TEXT', notNull: true, required: true },
      cuit: { type: 'TEXT', default: '' },
      tipo: {
        type: 'TEXT', notNull: true, default: 'Otra',
        enum: ['SAS', 'SRL', 'SA', 'Cooperativa', 'Otra'],
      },
      fecha_constitucion: { type: 'TEXT', default: '' },
      fecha_vencimiento_mandatos: { type: 'TEXT', default: '' },
      observaciones: { type: 'TEXT', default: '' },
      activa: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_sociedades_emp_activa', columns: ['empresa_id', 'activa'] },
    ],
  },

  legal_expedientes: {
    table: 'legal_expedientes',
    audit: true,
    updatedAt: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      codigo: { type: 'TEXT', notNull: true, required: true },
      caratula: { type: 'TEXT', notNull: true, required: true },
      juzgado: { type: 'TEXT', default: '' },
      numero_causa: { type: 'TEXT', default: '' },
      tipo: {
        type: 'TEXT', notNull: true, default: 'otro',
        enum: ['juicio', 'concurso', 'quiebra', 'administrativo', 'otro'],
      },
      estado: {
        type: 'TEXT', notNull: true, default: 'Abierto',
        enum: ['Abierto', 'En trámite', 'Suspendido', 'Cerrado'],
      },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      abogado_responsable: { type: 'TEXT', default: '' },
      fecha_inicio: { type: 'TEXT', default: '' },
      proximo_vencimiento: { type: 'TEXT', default: '' },
      resumen: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, codigo)'],
    indexes: [
      { name: 'idx_legal_expedientes_emp_estado', columns: ['empresa_id', 'estado'] },
    ],
  },

  legal_documentos: {
    table: 'legal_documentos',
    audit: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      sociedad_id: { type: 'INTEGER', references: 'legal_sociedades(id)', onDelete: 'SET NULL' },
      expediente_id: { type: 'INTEGER', references: 'legal_expedientes(id)', onDelete: 'CASCADE' },
      tipo: {
        type: 'TEXT', notNull: true, default: 'otro',
        enum: ['estatuto', 'acta', 'contrato', 'presentacion', 'otro'],
      },
      titulo: { type: 'TEXT', notNull: true, required: true },
      es_privado: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
      archivo_nombre: { type: 'TEXT', notNull: true, required: true },
      archivo_cifrado_path: { type: 'TEXT', notNull: true, required: true },
      sha256: { type: 'TEXT', notNull: true, required: true },
      firma_id: { type: 'INTEGER', references: 'documento_firmas(id)', onDelete: 'SET NULL' },
      creado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_documentos_emp_privado', columns: ['empresa_id', 'es_privado'] },
    ],
  },

  legal_movimientos: {
    table: 'legal_movimientos',
    audit: true,
    defaultOrder: 'fecha DESC, id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      expediente_id: { type: 'INTEGER', notNull: true, required: true, references: 'legal_expedientes(id)', onDelete: 'CASCADE' },
      fecha: { type: 'TEXT', notNull: true, required: true },
      descripcion: { type: 'TEXT', notNull: true, required: true },
      vencimiento: { type: 'TEXT', default: '' },
      cumplido: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
      creado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_movimientos_exp_vto', columns: ['empresa_id', 'expediente_id', 'vencimiento'] },
    ],
  },

  legal_accesos: {
    table: 'legal_accesos',
    audit: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      documento_id: { type: 'INTEGER', references: 'legal_documentos(id)', onDelete: 'CASCADE' },
      expediente_id: { type: 'INTEGER', references: 'legal_expedientes(id)', onDelete: 'CASCADE' },
      usuario_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'CASCADE' },
      grupo_id: { type: 'INTEGER', references: 'grupos(id)', onDelete: 'CASCADE' },
      nivel: {
        type: 'TEXT', notNull: true, default: 'ver',
        enum: ['ver', 'descargar'],
      },
      creado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_accesos_doc', columns: ['empresa_id', 'documento_id'] },
      { name: 'idx_legal_accesos_exp', columns: ['empresa_id', 'expediente_id'] },
    ],
  },
};
