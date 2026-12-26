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

  legal_dfe_registros: {
    table: 'legal_dfe_registros',
    audit: true,
    updatedAt: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      sociedad_id: { type: 'INTEGER', references: 'legal_sociedades(id)', onDelete: 'SET NULL' },
      cuit: { type: 'TEXT', default: '' },
      organismo: {
        type: 'TEXT', notNull: true, default: 'ARCA',
        enum: ['ARCA', 'ARBA', 'AGIP', 'Municipal', 'Otro'],
      },
      correo_vinculado: { type: 'TEXT', default: '' },
      ultima_revision_en: { type: 'TEXT', default: '' },
      frecuencia_revision_dias: { type: 'INTEGER', notNull: true, default: 7, min: 1 },
      estado: {
        type: 'TEXT', notNull: true, default: 'Activo',
        enum: ['Activo', 'Revisar', 'Inactivo'],
      },
      observaciones: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_dfe_emp_estado', columns: ['empresa_id', 'estado'] },
    ],
  },

  legal_intimaciones: {
    table: 'legal_intimaciones',
    audit: true,
    updatedAt: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      sociedad_id: { type: 'INTEGER', references: 'legal_sociedades(id)', onDelete: 'SET NULL' },
      dfe_id: { type: 'INTEGER', references: 'legal_dfe_registros(id)', onDelete: 'SET NULL' },
      organismo: {
        type: 'TEXT', notNull: true, default: 'ARCA',
        enum: ['ARCA', 'ARBA', 'AGIP', 'Municipal', 'Otro'],
      },
      numero_actuacion: { type: 'TEXT', default: '' },
      tipo: {
        type: 'TEXT', notNull: true, default: 'intimacion',
        enum: ['intimacion', 'requerimiento', 'notificacion_dfe', 'embargo', 'otro'],
      },
      fecha_notificacion: { type: 'TEXT', notNull: true, required: true },
      plazo_dias_habiles: { type: 'INTEGER', default: null },
      fecha_vencimiento: { type: 'TEXT', default: '' },
      estado: {
        type: 'TEXT', notNull: true, default: 'Abierta',
        enum: ['Abierta', 'En descargo', 'Respondida', 'Cerrada'],
      },
      resumen: { type: 'TEXT', default: '' },
      documento_id: { type: 'INTEGER', references: 'legal_documentos(id)', onDelete: 'SET NULL' },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_intimaciones_emp_estado', columns: ['empresa_id', 'estado', 'fecha_vencimiento'] },
    ],
  },

  legal_planes_pago: {
    table: 'legal_planes_pago',
    audit: true,
    updatedAt: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      sociedad_id: { type: 'INTEGER', references: 'legal_sociedades(id)', onDelete: 'SET NULL' },
      organismo: {
        type: 'TEXT', notNull: true, default: 'ARCA',
        enum: ['ARCA', 'ARBA', 'AGIP', 'Municipal', 'Otro'],
      },
      numero_plan: { type: 'TEXT', default: '' },
      tributo: { type: 'TEXT', default: '' },
      monto_total: { type: 'REAL', notNull: true, default: 0, min: 0 },
      cantidad_cuotas: { type: 'INTEGER', notNull: true, default: 1, min: 1 },
      cbu_alias: { type: 'TEXT', default: '' },
      estado: {
        type: 'TEXT', notNull: true, default: 'Activo',
        enum: ['Activo', 'Cancelado', 'Caduco'],
      },
      observaciones: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_planes_emp_estado', columns: ['empresa_id', 'estado'] },
    ],
  },

  legal_plan_cuotas: {
    table: 'legal_plan_cuotas',
    audit: true,
    timestamps: false,
    defaultOrder: 'numero_cuota ASC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      plan_id: { type: 'INTEGER', notNull: true, required: true, references: 'legal_planes_pago(id)', onDelete: 'CASCADE' },
      numero_cuota: { type: 'INTEGER', notNull: true, required: true },
      fecha_vencimiento: { type: 'TEXT', notNull: true, required: true },
      monto_total: { type: 'REAL', notNull: true, default: 0, min: 0 },
      estado: {
        type: 'TEXT', notNull: true, default: 'Pendiente',
        enum: ['Pendiente', 'Pagada', 'Vencida'],
      },
      fecha_pago: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, plan_id, numero_cuota)'],
    indexes: [
      { name: 'idx_legal_cuotas_plan_estado', columns: ['empresa_id', 'plan_id', 'estado'] },
    ],
  },

  // §37 Comunicaciones (a socios / públicas / registrales): registro con
  // vencimiento y constancia documental; el sistema no publica, registra.
  legal_comunicaciones: {
    table: 'legal_comunicaciones',
    audit: true,
    updatedAt: true,
    defaultOrder: 'fecha_limite ASC, id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      sociedad_id: { type: 'INTEGER', references: 'legal_sociedades(id)', onDelete: 'SET NULL' },
      expediente_id: { type: 'INTEGER', references: 'legal_expedientes(id)', onDelete: 'SET NULL' },
      tipo: {
        type: 'TEXT', notNull: true, default: 'a_socios',
        enum: ['a_socios', 'publica', 'registral', 'otra'],
      },
      canal: { type: 'TEXT', default: '' },
      titulo: { type: 'TEXT', notNull: true, required: true },
      destinatarios: { type: 'TEXT', default: '' },
      fecha_limite: { type: 'TEXT', default: '' },
      fecha_publicacion: { type: 'TEXT', default: '' },
      estado: {
        type: 'TEXT', notNull: true, default: 'Programada',
        enum: ['Programada', 'Publicada', 'Anulada'],
      },
      documento_id: { type: 'INTEGER', references: 'legal_documentos(id)', onDelete: 'SET NULL' },
      observaciones: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_comunicaciones_emp_estado', columns: ['empresa_id', 'estado', 'fecha_limite'] },
    ],
  },

  // §37 Libro de participaciones: tenencia vigente por titular (acciones
  // SA/SAS o cuotas SRL); el % se deriva en el servicio sobre el total.
  legal_participaciones: {
    table: 'legal_participaciones',
    audit: true,
    updatedAt: true,
    defaultOrder: 'titular_nombre ASC, id ASC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      sociedad_id: { type: 'INTEGER', notNull: true, required: true, references: 'legal_sociedades(id)', onDelete: 'RESTRICT' },
      titular_contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      titular_nombre: { type: 'TEXT', notNull: true, default: '' },
      instrumento: {
        type: 'TEXT', notNull: true, default: 'acciones',
        enum: ['acciones', 'cuotas', 'otro'],
      },
      clase: { type: 'TEXT', default: '' },
      cantidad: { type: 'REAL', notNull: true, default: 0, min: 0 },
      valor_nominal: { type: 'REAL', notNull: true, default: 0, min: 0 },
      activa: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_participaciones_sociedad', columns: ['empresa_id', 'sociedad_id', 'activa'] },
    ],
  },

  legal_participacion_movimientos: {
    table: 'legal_participacion_movimientos',
    audit: true,
    defaultOrder: 'fecha DESC, id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      participacion_id: { type: 'INTEGER', notNull: true, required: true, references: 'legal_participaciones(id)', onDelete: 'CASCADE' },
      sociedad_id: { type: 'INTEGER', notNull: true, required: true, references: 'legal_sociedades(id)', onDelete: 'RESTRICT' },
      tipo: {
        type: 'TEXT', notNull: true, default: 'emision',
        enum: ['emision', 'aumento', 'reduccion', 'transferencia', 'recepcion_transferencia', 'prenda', 'embargo', 'cancelacion'],
      },
      fecha: { type: 'TEXT', notNull: true, required: true },
      cantidad: { type: 'REAL', notNull: true, default: 0, min: 0 },
      otro_titular_contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      otro_titular_nombre: { type: 'TEXT', default: '' },
      documento_id: { type: 'INTEGER', references: 'legal_documentos(id)', onDelete: 'SET NULL' },
      comunicado_registro_fecha: { type: 'TEXT', default: '' },
      observaciones: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_partmov_participacion', columns: ['empresa_id', 'participacion_id', 'fecha'] },
    ],
  },

  // §37 Concurso/quiebra (Ley 24.522): detalle concursal del expediente
  // con sus hitos/fechas legales y los créditos verificados propios.
  legal_concursos: {
    table: 'legal_concursos',
    audit: true,
    updatedAt: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      expediente_id: { type: 'INTEGER', notNull: true, required: true, references: 'legal_expedientes(id)', onDelete: 'CASCADE' },
      tipo_concurso: {
        type: 'TEXT', notNull: true, default: 'concurso',
        enum: ['concurso', 'quiebra', 'ape'],
      },
      juzgado: { type: 'TEXT', default: '' },
      sindico_nombre: { type: 'TEXT', default: '' },
      sindico_contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      estado_etapa: {
        type: 'TEXT', notNull: true, default: 'Apertura',
        enum: ['Apertura', 'Verificacion', 'Informe_sindico', 'Exclusividad', 'Propuesta', 'Acuerdo', 'Homologado', 'Realizacion', 'Cierre', 'otro'],
      },
      fecha_apertura: { type: 'TEXT', default: '' },
      fecha_edictos_hasta: { type: 'TEXT', default: '' },
      fecha_verificacion_hasta: { type: 'TEXT', default: '' },
      fecha_informe_sindico: { type: 'TEXT', default: '' },
      fecha_exclusividad_hasta: { type: 'TEXT', default: '' },
      fecha_homologacion: { type: 'TEXT', default: '' },
      observaciones: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, expediente_id)'],
    indexes: [
      { name: 'idx_legal_concursos_expediente', columns: ['empresa_id', 'expediente_id'] },
    ],
  },

  legal_creditos_concurso: {
    table: 'legal_creditos_concurso',
    audit: true,
    updatedAt: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      concurso_id: { type: 'INTEGER', notNull: true, required: true, references: 'legal_concursos(id)', onDelete: 'CASCADE' },
      acreedor_contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      acreedor_nombre: { type: 'TEXT', notNull: true, default: '' },
      monto_presentado: { type: 'REAL', notNull: true, default: 0, min: 0 },
      monto_admitido: { type: 'REAL', notNull: true, default: 0, min: 0 },
      estado: {
        type: 'TEXT', notNull: true, default: 'Presentado',
        enum: ['Presentado', 'Admitido', 'Observado', 'Rechazado'],
      },
      fecha_presentacion: { type: 'TEXT', default: '' },
      fecha_resolucion: { type: 'TEXT', default: '' },
      observaciones: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_creditos_concurso', columns: ['empresa_id', 'concurso_id', 'estado'] },
    ],
  },

  // §37 Actuaciones de terceros: peritos, inspecciones y sindicatura.
  legal_actuaciones: {
    table: 'legal_actuaciones',
    audit: true,
    updatedAt: true,
    defaultOrder: 'fecha_vencimiento ASC, id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      expediente_id: { type: 'INTEGER', references: 'legal_expedientes(id)', onDelete: 'SET NULL' },
      sociedad_id: { type: 'INTEGER', references: 'legal_sociedades(id)', onDelete: 'SET NULL' },
      tipo: {
        type: 'TEXT', notNull: true, default: 'perito',
        enum: ['perito', 'inspeccion_organismo', 'sindicatura', 'otro'],
      },
      profesional_organismo: { type: 'TEXT', notNull: true, required: true },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      fecha_inicio: { type: 'TEXT', default: '' },
      plazo_dias: { type: 'INTEGER', notNull: true, default: 30, min: 0 },
      fecha_vencimiento: { type: 'TEXT', default: '' },
      fecha_informe: { type: 'TEXT', default: '' },
      informe_documento_id: { type: 'INTEGER', references: 'legal_documentos(id)', onDelete: 'SET NULL' },
      resultado: { type: 'TEXT', default: '' },
      honorarios: { type: 'REAL', notNull: true, default: 0, min: 0 },
      estado: {
        type: 'TEXT', notNull: true, default: 'En curso',
        enum: ['En curso', 'Presentado', 'Cerrado'],
      },
      observaciones: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_actuaciones_exp_estado', columns: ['empresa_id', 'expediente_id', 'estado'] },
    ],
  },

  // §37 Borradores legales: contenido editable generado desde plantilla
  // antes de aprobarse/firmarse y asentarse en un libro.
  legal_borradores: {
    table: 'legal_borradores',
    audit: true,
    updatedAt: true,
    defaultOrder: 'id DESC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      sociedad_id: { type: 'INTEGER', references: 'legal_sociedades(id)', onDelete: 'SET NULL' },
      expediente_id: { type: 'INTEGER', references: 'legal_expedientes(id)', onDelete: 'SET NULL' },
      plantilla_id: { type: 'INTEGER', references: 'documento_plantillas(id)', onDelete: 'SET NULL' },
      titulo: { type: 'TEXT', notNull: true, required: true },
      tipo_documento: {
        type: 'TEXT', notNull: true, default: 'otro',
        enum: ['acta_asamblea', 'acta_directorio', 'acta_sindicatura', 'cesion_cuotas', 'poder', 'presentacion', 'otro'],
      },
      contenido_html: { type: 'TEXT', default: '', trim: false },
      estado: {
        type: 'TEXT', notNull: true, default: 'Borrador',
        enum: ['Borrador', 'Aprobado', 'Descartado'],
      },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_borradores_sociedad', columns: ['empresa_id', 'sociedad_id', 'estado'] },
    ],
  },

  // §37 Libros societarios: folio correlativo inalterable por libro
  // (anulación fundada, nunca borrado ni reordenamiento).
  legal_libros: {
    table: 'legal_libros',
    audit: true,
    updatedAt: true,
    defaultOrder: 'sociedad_id ASC, tipo ASC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      sociedad_id: { type: 'INTEGER', notNull: true, required: true, references: 'legal_sociedades(id)', onDelete: 'CASCADE' },
      tipo: {
        type: 'TEXT', notNull: true, default: 'actas_asamblea',
        enum: ['actas_asamblea', 'actas_directorio', 'actas_sindicatura', 'registro_acciones'],
      },
      denominacion: { type: 'TEXT', default: '' },
      rubrica_tomo: { type: 'TEXT', default: '' },
      rubrica_folio: { type: 'TEXT', default: '' },
      fecha_rubrica: { type: 'TEXT', default: '' },
      activa: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
      observaciones: { type: 'TEXT', default: '' },
      creado_en: { type: 'TEXT', default: '' },
      actualizado_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_legal_libros_sociedad_tipo', columns: ['empresa_id', 'sociedad_id', 'tipo', 'activa'] },
    ],
  },

  legal_libro_asientos: {
    table: 'legal_libro_asientos',
    audit: true,
    defaultOrder: 'folio ASC, id ASC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      libro_id: { type: 'INTEGER', notNull: true, required: true, references: 'legal_libros(id)', onDelete: 'CASCADE' },
      folio: { type: 'INTEGER', notNull: true, required: true },
      fecha: { type: 'TEXT', notNull: true, required: true },
      titulo: { type: 'TEXT', notNull: true, default: '' },
      borrador_id: { type: 'INTEGER', references: 'legal_borradores(id)', onDelete: 'SET NULL' },
      documento_id: { type: 'INTEGER', references: 'legal_documentos(id)', onDelete: 'SET NULL' },
      firmantes_json: { type: 'TEXT', notNull: true, default: '[]', trim: false },
      estado: {
        type: 'TEXT', notNull: true, default: 'Asentado',
        enum: ['Asentado', 'Anulado'],
      },
      motivo_anulacion: { type: 'TEXT', default: '' },
      asentado_en: { type: 'TEXT', notNull: true, default: '' },
      creado_en: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, libro_id, folio)'],
    indexes: [
      { name: 'idx_legal_libro_asientos_libro', columns: ['empresa_id', 'libro_id', 'folio'] },
    ],
  },
};
