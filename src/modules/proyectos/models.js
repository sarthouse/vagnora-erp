/**
 * Modelos del módulo Proyectos y Productividad.
 * `tareas` vive acá (migrada desde base) y se extiende con proyecto, hito, subtareas, horas y dependencias.
 */
export const PROYECTOS_MODELS = {
  proyectos: {
    table: 'proyectos',
    defaultOrder: 'id DESC',
    audit: true,
    constraints: ['UNIQUE(empresa_id, codigo)'],
    fields: {
      codigo: { type: 'TEXT', notNull: true, required: true, label: 'Código' },
      nombre: { type: 'TEXT', notNull: true, required: true, label: 'Nombre' },
      descripcion: { type: 'TEXT', default: '' },
      custom_fields_json: { type: 'TEXT', default: '{}' },
      tipo: {
        type: 'TEXT',
        notNull: true,
        default: 'interno',
        enum: ['interno', 'cliente', 'lanzamiento', 'mejora'],
      },
      estado: {
        type: 'TEXT',
        notNull: true,
        default: 'Planificado',
        enum: ['Planificado', 'En Curso', 'En Pausa', 'Completado', 'Cancelado'],
      },
      responsable_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      fecha_inicio: { type: 'TEXT', default: '' },
      fecha_fin_estimada: { type: 'TEXT', default: '' },
      fecha_fin_real: { type: 'TEXT', default: '' },
      presupuesto_horas: { type: 'REAL', notNull: true, default: 0 },
      presupuesto_monto: { type: 'REAL', notNull: true, default: 0 },
      // Presupuesto vs. real (§36): centro de costo contable del proyecto;
      // el real sale de las líneas de asiento con ese centro (§32).
      centro_costo: { type: 'TEXT', notNull: true, default: '' },
      convenio_cct_id: { type: 'INTEGER', references: 'convenios_cct(id)', onDelete: 'SET NULL' },
      categoria_cct_id: { type: 'INTEGER', references: 'cct_categorias(id)', onDelete: 'SET NULL' },
      color: { type: 'TEXT', default: '' },
      crm_oportunidad_id: { type: 'INTEGER' },
    },
    indexes: [
      { name: 'idx_proyectos_estado', columns: ['empresa_id', 'estado', 'id'] },
      { name: 'idx_proyectos_resp', columns: ['responsable_id'] },
    ],
  },

  // Plantillas de proyecto (§36): estructura tipo instanciable —
  // hitos con tareas y documentos base, fechas relativas al inicio.
  proyecto_plantillas: {
    table: 'proyecto_plantillas',
    audit: true,
    defaultOrder: 'id DESC',
    fields: {
      nombre: { type: 'TEXT', notNull: true, required: true, label: 'Nombre' },
      descripcion: { type: 'TEXT', default: '' },
      estructura_json: { type: 'TEXT', notNull: true, default: '{}', trim: false },
    },
    indexes: [{ name: 'idx_proyecto_plantillas_nombre', columns: ['empresa_id', 'nombre'] }],
  },

  proyecto_hitos: {
    table: 'proyecto_hitos',
    defaultOrder: 'orden ASC, fecha_objetivo ASC, id ASC',
    audit: true,
    fields: {
      proyecto_id: { type: 'INTEGER', notNull: true, required: true, references: 'proyectos(id)', onDelete: 'CASCADE' },
      nombre: { type: 'TEXT', notNull: true, required: true, label: 'Nombre' },
      descripcion: { type: 'TEXT', default: '' },
      tipo: {
        type: 'TEXT', notNull: true, default: 'hito',
        enum: ['hito', 'sprint'],
      },
      fecha_inicio: { type: 'TEXT', default: '' },
      fecha_objetivo: { type: 'TEXT', default: '' },
      estado: { type: 'TEXT', notNull: true, default: 'Pendiente', enum: ['Pendiente', 'Completado'] },
      orden: { type: 'INTEGER', notNull: true, default: 0 },
    },
    indexes: [{ name: 'idx_hitos_proyecto', columns: ['proyecto_id', 'orden'] }],
  },

  tareas: {
    table: 'tareas',
    defaultOrder: 'orden ASC, id DESC',
    audit: true,
    fields: {
      titulo: { type: 'TEXT', notNull: true, required: true, label: 'Título' },
      descripcion: { type: 'TEXT', default: '' },
      custom_fields_json: { type: 'TEXT', default: '{}' },
      estado: {
        type: 'TEXT',
        notNull: true,
        default: 'Pendiente',
        enum: ['Pendiente', 'En Proceso', 'En Revisión', 'Completada', 'Cancelada'],
      },
      prioridad: {
        type: 'TEXT',
        notNull: true,
        default: 'Media',
        enum: ['Baja', 'Media', 'Alta', 'Urgente'],
      },
      fecha_inicio: { type: 'TEXT', default: '' },
      fecha_vencimiento: { type: 'TEXT', default: '' },
      // Recurrencia simple (§31 acotado): al completarse se crea la siguiente
      // de la serie (diaria/semanal/mensual); limpiar el campo pausa la serie.
      recurrencia: {
        type: 'TEXT', notNull: true, default: '',
        enum: ['', 'diaria', 'semanal', 'mensual'],
      },
      tarea_origen_id: { type: 'INTEGER', references: 'tareas(id)', onDelete: 'SET NULL' },
      responsable_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      referencia_tipo: { type: 'TEXT', default: '' },
      referencia_id: { type: 'INTEGER' },
      orden: { type: 'INTEGER', notNull: true, default: 0 },
      completada_en: { type: 'TEXT' },
      // Proyectos
      proyecto_id: { type: 'INTEGER', references: 'proyectos(id)', onDelete: 'SET NULL' },
      hito_id: { type: 'INTEGER', references: 'proyecto_hitos(id)', onDelete: 'SET NULL' },
      parent_tarea_id: { type: 'INTEGER', references: 'tareas(id)', onDelete: 'SET NULL' },
      bloqueada_por_id: { type: 'INTEGER', references: 'tareas(id)', onDelete: 'SET NULL' },
      horas_estimadas: { type: 'REAL', notNull: true, default: 0 },
      etiquetas_json: { type: 'TEXT', notNull: true, default: '[]', trim: false },
      checklist_json: { type: 'TEXT', notNull: true, default: '[]', trim: false },
      horas_reales: { type: 'REAL', notNull: true, default: 0 },
    },
    indexes: [
      { name: 'idx_tareas_estado_resp', columns: ['estado', 'responsable_id', 'fecha_vencimiento'] },
      { name: 'idx_tareas_proyecto', columns: ['proyecto_id', 'estado'] },
      { name: 'idx_tareas_parent', columns: ['parent_tarea_id'] },
    ],
  },

  tarea_tiempos: {
    table: 'tarea_tiempos',
    defaultOrder: 'fecha DESC, id DESC',
    audit: true,
    fields: {
      tarea_id: { type: 'INTEGER', notNull: true, required: true, references: 'tareas(id)', onDelete: 'CASCADE' },
      proyecto_id: { type: 'INTEGER', references: 'proyectos(id)', onDelete: 'SET NULL' },
      usuario_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      fecha: { type: 'TEXT', notNull: true, required: true },
      minutos: { type: 'INTEGER', notNull: true, required: true },
      facturable: { type: 'INTEGER', notNull: true, default: 0 },
      descripcion: { type: 'TEXT', default: '' },
      venta_id: { type: 'INTEGER', references: 'ventas(id)', onDelete: 'SET NULL' },
      en_curso: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
      inicio_en: { type: 'TEXT', default: '' },
      fin_en: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_tiempos_tarea', columns: ['tarea_id'] },
      { name: 'idx_tiempos_proyecto_fecha', columns: ['proyecto_id', 'fecha'] },
      { name: 'idx_tiempos_usuario_fecha', columns: ['usuario_id', 'fecha'] },
    ],
  },

  proyecto_eventos: {
    table: 'proyecto_eventos',
    defaultOrder: 'fecha_inicio ASC, id ASC',
    audit: true,
    fields: {
      proyecto_id: { type: 'INTEGER', references: 'proyectos(id)', onDelete: 'CASCADE' },
      titulo: { type: 'TEXT', notNull: true, required: true, label: 'Título' },
      descripcion: { type: 'TEXT', default: '' },
      custom_fields_json: { type: 'TEXT', default: '{}' },
      tipo: {
        type: 'TEXT',
        notNull: true,
        default: 'reunion',
        enum: ['reunion', 'entrega', 'recordatorio'],
      },
      fecha_inicio: { type: 'TEXT', notNull: true, required: true },
      fecha_fin: { type: 'TEXT', default: '' },
      todo_el_dia: { type: 'INTEGER', notNull: true, default: 1 },
      responsable_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
    },
    indexes: [
      { name: 'idx_eventos_proyecto_fecha', columns: ['proyecto_id', 'fecha_inicio'] },
      { name: 'idx_eventos_resp_fecha', columns: ['responsable_id', 'fecha_inicio'] },
    ],
  },

  proyecto_documentos: {
    table: 'proyecto_documentos',
    defaultOrder: 'id DESC',
    audit: true,
    fields: {
      proyecto_id: { type: 'INTEGER', references: 'proyectos(id)', onDelete: 'CASCADE' },
      parent_id: { type: 'INTEGER', references: 'proyecto_documentos(id)', onDelete: 'SET NULL' },
      tipo: {
        type: 'TEXT',
        notNull: true,
        default: 'articulo',
        enum: ['informe', 'articulo', 'minuta', 'guia'],
      },
      titulo: { type: 'TEXT', notNull: true, required: true, label: 'Título' },
      contenido_html: { type: 'TEXT', default: '' },
      metricas_json: { type: 'TEXT', default: '{}' },
      custom_fields_json: { type: 'TEXT', default: '{}' },
      periodo_desde: { type: 'TEXT', default: '' },
      periodo_hasta: { type: 'TEXT', default: '' },
      estado: {
        type: 'TEXT',
        notNull: true,
        default: 'Borrador',
        enum: ['Borrador', 'Publicado'],
      },
    },
    indexes: [
      { name: 'idx_doc_pry_tipo', columns: ['proyecto_id', 'tipo', 'estado'] },
      { name: 'idx_doc_parent', columns: ['parent_id'] },
    ],
  },

  // Versionado (§37): snapshot del contenido ANTERIOR antes de cada
  // reemplazo en proyecto_documentos (el contenido vivo no se pisa sin
  // conservar la versión previa, con autor y fecha).
  documento_versiones: {
    table: 'documento_versiones',
    defaultOrder: 'version DESC, id DESC',
    fields: {
      entidad_tipo: { type: 'TEXT', notNull: true, default: 'proyecto_documento' },
      entidad_id: { type: 'INTEGER', notNull: true },
      version: { type: 'INTEGER', notNull: true, default: 1 },
      titulo: { type: 'TEXT', default: '' },
      contenido_html: { type: 'TEXT', default: '' },
      autor_id: { type: 'INTEGER' },
      autor_nombre: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, entidad_tipo, entidad_id, version)'],
    indexes: [
      { name: 'idx_doc_versiones_entidad', columns: ['entidad_tipo', 'entidad_id', 'version'] },
    ],
  },

  proyecto_hojas: {
    table: 'proyecto_hojas',
    defaultOrder: 'orden ASC, id DESC',
    audit: true,
    fields: {
      proyecto_id: { type: 'INTEGER', references: 'proyectos(id)', onDelete: 'CASCADE' },
      nombre: { type: 'TEXT', notNull: true, required: true, label: 'Nombre' },
      descripcion: { type: 'TEXT', default: '' },
      columnas_json: { type: 'TEXT', notNull: true, default: '[]' },
      solapas_json: { type: 'TEXT', notNull: true, default: '[]', trim: false },
      filas_json: { type: 'TEXT', notNull: true, default: '[]' },
      estilos_json: { type: 'TEXT', default: '{}' },
      custom_fields_json: { type: 'TEXT', default: '{}' },
      orden: { type: 'INTEGER', notNull: true, default: 0 },
    },
    indexes: [{ name: 'idx_hojas_proyecto', columns: ['proyecto_id', 'orden'] }],
  },

  proyecto_tableros: {
    table: 'proyecto_tableros',
    defaultOrder: 'es_default DESC, id DESC',
    audit: true,
    fields: {
      proyecto_id: { type: 'INTEGER', references: 'proyectos(id)', onDelete: 'CASCADE' },
      usuario_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      nombre: { type: 'TEXT', notNull: true, required: true, label: 'Nombre' },
      es_default: { type: 'INTEGER', notNull: true, default: 0 },
      widgets_json: { type: 'TEXT', notNull: true, default: '[]' },
    },
    indexes: [{ name: 'idx_tableros_pry_usr', columns: ['proyecto_id', 'usuario_id'] }],
  },

  documento_firmas: {
    table: 'documento_firmas',
    defaultOrder: 'id DESC',
    audit: true,
    fields: {
      entidad_tipo: {
        type: 'TEXT',
        notNull: true,
        required: true,
        enum: ['proyecto_documento', 'venta', 'operacion_stock', 'liquidacion_recibo', 'contrato'],
      },
      entidad_id: { type: 'INTEGER', notNull: true, required: true },
      firmante_usuario_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      firmante_nombre: { type: 'TEXT', notNull: true, required: true },
      firmante_tipo_doc: { type: 'TEXT', default: 'DNI' },
      firmante_dni: { type: 'TEXT', default: '' },
      firmante_direccion: { type: 'TEXT', default: '' },
      firmante_email: { type: 'TEXT', default: '' },
      tipo_firma: {
        type: 'TEXT',
        notNull: true,
        default: 'interna_reauth',
        enum: ['interna_reauth', 'trazo_canvas', 'enlace_externo'],
      },
      trazo_svg_data: { type: 'TEXT', default: '' },
      documento_hash_sha256: { type: 'TEXT', notNull: true },
      sello_hmac: { type: 'TEXT', notNull: true },
      ip: { type: 'TEXT', default: '' },
      user_agent: { type: 'TEXT', default: '' },
      firmado_at: { type: 'TEXT', notNull: true },
    },
    indexes: [{ name: 'idx_firmas_entidad', columns: ['entidad_tipo', 'entidad_id'] }],
  },

  documento_firma_tokens: {
    table: 'documento_firma_tokens',
    defaultOrder: 'id DESC',
    audit: true,
    fields: {
      token: { type: 'TEXT', unique: true, notNull: true },
      entidad_tipo: { type: 'TEXT', notNull: true },
      entidad_id: { type: 'INTEGER', notNull: true },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      firmante_nombre: { type: 'TEXT', default: '' },
      firmante_tipo_doc: { type: 'TEXT', default: 'DNI' },
      firmante_dni: { type: 'TEXT', default: '' },
      firmante_direccion: { type: 'TEXT', default: '' },
      firmante_email: { type: 'TEXT', default: '' },
      expira_at: { type: 'TEXT', notNull: true },
      usado_at: { type: 'TEXT', default: '' },
      firma_id: { type: 'INTEGER', references: 'documento_firmas(id)', onDelete: 'SET NULL' },
    },
    indexes: [{ name: 'idx_firma_tokens_ent', columns: ['entidad_tipo', 'entidad_id'] }],
  },

  carpetas: {
    table: 'carpetas',
    defaultOrder: 'id DESC',
    audit: true,
    fields: {
      parent_id: { type: 'INTEGER', references: 'carpetas(id)', onDelete: 'SET NULL' },
      nombre: { type: 'TEXT', notNull: true, required: true, label: 'Nombre' },
      tipo: { type: 'TEXT', notNull: true, default: 'carpeta', enum: ['carpeta', 'expediente'] },
      codigo: { type: 'TEXT', default: '' },
      custom_fields_json: { type: 'TEXT', default: '{}' },
      proyecto_id: { type: 'INTEGER', references: 'proyectos(id)', onDelete: 'SET NULL' },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      estado: { type: 'TEXT', notNull: true, default: 'Abierto', enum: ['Abierto', 'En Trámite', 'Archivado'] },
      responsable_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
    },
    indexes: [{ name: 'idx_carpetas_parent', columns: ['parent_id', 'tipo'] }],
  },

  // ACL por carpeta (§37): restricción heredable por el árbol — si una
  // carpeta o ancestro tiene accesos cargados, solo ven usuarios/grupos
  // habilitados (salvo admin global). Sin filas, visibilidad del módulo.
  carpeta_accesos: {
    table: 'carpeta_accesos',
    defaultOrder: 'id DESC',
    fields: {
      carpeta_id: { type: 'INTEGER', notNull: true, required: true, references: 'carpetas(id)', onDelete: 'CASCADE' },
      usuario_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'CASCADE' },
      grupo_id: { type: 'INTEGER', references: 'grupos(id)', onDelete: 'CASCADE' },
      nivel: {
        type: 'TEXT', notNull: true, default: 'ver',
        enum: ['ver', 'descargar'],
      },
    },
    indexes: [
      { name: 'idx_carpeta_accesos_carpeta', columns: ['empresa_id', 'carpeta_id'] },
    ],
  },

  documento_clausulas: {
    table: 'documento_clausulas',
    defaultOrder: 'orden ASC, id ASC',
    audit: true,
    fields: {
      codigo: { type: 'TEXT', default: '' },
      custom_fields_json: { type: 'TEXT', default: '{}' },
      titulo: { type: 'TEXT', notNull: true, required: true, label: 'Título' },
      categoria: {
        type: 'TEXT',
        notNull: true,
        default: 'comercial',
        enum: ['comercial', 'confidencialidad', 'servicios', 'garantia', 'penalidades', 'laboral'],
      },
      contenido_html: { type: 'TEXT', default: '' },
      obligatoria: { type: 'INTEGER', notNull: true, default: 0 },
      orden: { type: 'INTEGER', notNull: true, default: 0 },
    },
  },

  documento_plantillas: {
    table: 'documento_plantillas',
    defaultOrder: 'id DESC',
    audit: true,
    fields: {
      nombre: { type: 'TEXT', notNull: true, required: true, label: 'Nombre' },
      tipo_documento: { type: 'TEXT', notNull: true, default: 'contrato', enum: ['contrato', 'anexo', 'informe', 'acta'] },
      cuerpo_html: { type: 'TEXT', default: '' },
      clausulas_ids_json: { type: 'TEXT', notNull: true, default: '[]' },
    },
  },

  contratos: {
    table: 'contratos',
    defaultOrder: 'id DESC',
    audit: true,
    constraints: ['UNIQUE(empresa_id, numero)'],
    fields: {
      numero: { type: 'TEXT', notNull: true, required: true, label: 'Número' },
      titulo: { type: 'TEXT', notNull: true, required: true, label: 'Título' },
      custom_fields_json: { type: 'TEXT', default: '{}' },
      tipo: {
        type: 'TEXT',
        notNull: true,
        default: 'venta_servicios',
        enum: ['venta_servicios', 'suministro_compra', 'fazon_taller', 'confidencialidad', 'acuerdo_marco'],
      },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      proyecto_id: { type: 'INTEGER', references: 'proyectos(id)', onDelete: 'SET NULL' },
      carpeta_id: { type: 'INTEGER', references: 'carpetas(id)', onDelete: 'SET NULL' },
      plantilla_id: { type: 'INTEGER', references: 'documento_plantillas(id)', onDelete: 'SET NULL' },
      estado: {
        type: 'TEXT',
        notNull: true,
        default: 'Borrador',
        enum: ['Borrador', 'En Revisión', 'Pendiente Firma', 'Vigente', 'Por Vencer', 'Vencido', 'Rescindido'],
      },
      fecha_inicio: { type: 'TEXT', default: '' },
      fecha_fin: { type: 'TEXT', default: '' },
      renovacion_automatica: { type: 'INTEGER', notNull: true, default: 0 },
      dias_preaviso: { type: 'INTEGER', notNull: true, default: 30 },
      moneda: { type: 'TEXT', notNull: true, default: 'ARS' },
      monto_total: { type: 'REAL', notNull: true, default: 0 },
      frecuencia_facturacion: {
        type: 'TEXT',
        notNull: true,
        default: 'unico',
        enum: ['unico', 'mensual', 'trimestral', 'por_hito'],
      },
      documento_html: { type: 'TEXT', default: '' },
      responsable_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
    },
    indexes: [
      { name: 'idx_contratos_estado', columns: ['empresa_id', 'estado', 'fecha_fin'] },
      { name: 'idx_contratos_carpeta', columns: ['carpeta_id'] },
    ],
  },

  proyecto_miembros: {
    table: 'proyecto_miembros',
    audit: true,
    defaultOrder: 'id ASC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      proyecto_id: { type: 'INTEGER', notNull: true, required: true, references: 'proyectos(id)', onDelete: 'CASCADE' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      rol: {
        type: 'TEXT', notNull: true, default: 'colaborador',
        enum: ['responsable', 'colaborador', 'observador'],
      },
      creado_en: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, proyecto_id, usuario_id)'],
    indexes: [
      { name: 'idx_proyecto_miembros_usuario', columns: ['empresa_id', 'usuario_id'] },
    ],
  },

  tarea_seguidores: {
    table: 'tarea_seguidores',
    audit: true,
    defaultOrder: 'id ASC',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      tarea_id: { type: 'INTEGER', notNull: true, required: true, references: 'tareas(id)', onDelete: 'CASCADE' },
      usuario_id: { type: 'INTEGER', notNull: true, required: true, references: 'usuarios(id)', onDelete: 'CASCADE' },
      creado_en: { type: 'TEXT', default: '' },
    },
    constraints: ['UNIQUE(empresa_id, tarea_id, usuario_id)'],
    indexes: [
      { name: 'idx_tarea_seguidores_usuario', columns: ['empresa_id', 'usuario_id'] },
    ],
  },
};
