export const TESORERIA_MODELS = {
  cuentas: {
    table: 'cuentas',
    fields: {
      nombre: { type: 'TEXT', notNull: true },
      tipo: { type: 'TEXT', notNull: true, default: 'efectivo', enum: ['efectivo', 'caja', 'banco', 'billetera', 'cheque', 'digital', 'otro'] },
      moneda: { type: 'TEXT', notNull: true, default: 'ARS' },
      cuenta_contable_id: { type: 'INTEGER', references: 'plan_cuentas(id)', onDelete: 'SET NULL' },
      saldo_inicial: { type: 'REAL', notNull: true, default: 0 },
      saldo_actual: { type: 'REAL', notNull: true, default: 0 },
      activa: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
    },
    constraints: ['UNIQUE(empresa_id, nombre)'],
  },

  diarios: {
    table: 'diarios',
    defaultOrder: 'codigo ASC',
    fields: {
      codigo: { type: 'TEXT', notNull: true, required: true },
      nombre: { type: 'TEXT', notNull: true, required: true },
      tipo: { type: 'TEXT', notNull: true, enum: ['ventas', 'compras', 'caja', 'banco', 'general'] },
      caracter: { type: 'TEXT', notNull: true, default: 'ambos', enum: ['fiscal', 'interno', 'ambos'] },
      es_fiscal: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
      punto_venta_id: { type: 'INTEGER', references: 'puntos_venta(id)', onDelete: 'SET NULL' },
      secuencia_id: { type: 'INTEGER', references: 'secuencias(id)', onDelete: 'SET NULL' },
      cuenta_contable_id: { type: 'INTEGER', references: 'plan_cuentas(id)', onDelete: 'SET NULL' },
      cuenta_tesoreria_id: { type: 'INTEGER', references: 'cuentas(id)', onDelete: 'SET NULL' },
      activo: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
    },
    constraints: ['UNIQUE(empresa_id, codigo)'],
  },

  pagos: {
    table: 'pagos',
    audit: true,
    fields: {
      numero: { type: 'TEXT', default: '' },
      fecha: { type: 'TEXT', notNull: true },
      cuenta_id: { type: 'INTEGER', references: 'cuentas(id)', onDelete: 'SET NULL' },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      compra_id: { type: 'INTEGER', references: 'compras(id)', onDelete: 'SET NULL' },
      plan_cuenta_id: { type: 'INTEGER', references: 'plan_cuentas(id)', onDelete: 'SET NULL' },
      categoria_gasto: { type: 'TEXT', default: 'Proveedores' },
      concepto: { type: 'TEXT', default: '' },
      metodo_pago_id: { type: 'INTEGER', references: 'metodos_pago(id)', onDelete: 'SET NULL' },
      metodo: { type: 'TEXT', default: 'Transferencia' },
      monto: { type: 'REAL', notNull: true, default: 0 },
      total_retenciones: { type: 'REAL', notNull: true, default: 0 },
      total_bruto: { type: 'REAL', notNull: true, default: 0 },
      moneda: { type: 'TEXT', notNull: true, default: 'ARS' },
      tipo_cambio: { type: 'REAL', notNull: true, default: 1 },
      estado: { type: 'TEXT', notNull: true, default: 'Confirmado' },
      observaciones: { type: 'TEXT', default: '' },
      snapshot_json: { type: 'TEXT', default: '' },
      archivado: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
    },
    indexes: [
      { name: 'idx_pagos_compra', columns: ['compra_id'] },
      { name: 'idx_pagos_contacto_fecha', columns: ['contacto_id', 'fecha'] },
      { name: 'idx_pagos_cuenta', columns: ['cuenta_id', 'fecha'] },
    ],
  },

  cobros: {
    table: 'cobros',
    audit: true,
    fields: {
      numero: { type: 'TEXT', default: '' },
      fecha: { type: 'TEXT', notNull: true },
      cuenta_id: { type: 'INTEGER', references: 'cuentas(id)', onDelete: 'SET NULL' },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      venta_id: { type: 'INTEGER', references: 'ventas(id)', onDelete: 'SET NULL' },
      plan_cuenta_id: { type: 'INTEGER', references: 'plan_cuentas(id)', onDelete: 'SET NULL' },
      concepto: { type: 'TEXT', default: '' },
      metodo_pago_id: { type: 'INTEGER', references: 'metodos_pago(id)', onDelete: 'SET NULL' },
      metodo: { type: 'TEXT', default: 'Transferencia' },
      monto: { type: 'REAL', notNull: true, default: 0 },
      total_retenciones: { type: 'REAL', notNull: true, default: 0 },
      total_bruto: { type: 'REAL', notNull: true, default: 0 },
      moneda: { type: 'TEXT', notNull: true, default: 'ARS' },
      tipo_cambio: { type: 'REAL', notNull: true, default: 1 },
      estado: { type: 'TEXT', notNull: true, default: 'Confirmado' },
      observaciones: { type: 'TEXT', default: '' },
      snapshot_json: { type: 'TEXT', default: '' },
      archivado: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
    },
    indexes: [
      { name: 'idx_cobros_venta', columns: ['venta_id'] },
      { name: 'idx_cobros_contacto_fecha', columns: ['contacto_id', 'fecha'] },
      { name: 'idx_cobros_cuenta', columns: ['cuenta_id', 'fecha'] },
    ],
  },

  pago_lineas: {
    table: 'pago_lineas',
    timestamps: false,
    fields: {
      pago_id: { type: 'INTEGER', notNull: true, references: 'pagos(id)', onDelete: 'CASCADE' },
      cuenta_id: { type: 'INTEGER', references: 'cuentas(id)', onDelete: 'SET NULL' },
      cheque_id: { type: 'INTEGER', references: 'cheques(id)', onDelete: 'SET NULL' },
      metodo: { type: 'TEXT', notNull: true, default: 'Transferencia' },
      referencia: { type: 'TEXT', default: '' },
      monto: { type: 'REAL', notNull: true, default: 0 },
    },
    indexes: [{ name: 'idx_pago_lineas_pago', columns: ['pago_id'] }],
  },

  cobro_lineas: {
    table: 'cobro_lineas',
    timestamps: false,
    fields: {
      cobro_id: { type: 'INTEGER', notNull: true, references: 'cobros(id)', onDelete: 'CASCADE' },
      cuenta_id: { type: 'INTEGER', references: 'cuentas(id)', onDelete: 'SET NULL' },
      cheque_id: { type: 'INTEGER', references: 'cheques(id)', onDelete: 'SET NULL' },
      metodo: { type: 'TEXT', notNull: true, default: 'Transferencia' },
      referencia: { type: 'TEXT', default: '' },
      monto: { type: 'REAL', notNull: true, default: 0 },
    },
    indexes: [{ name: 'idx_cobro_lineas_cobro', columns: ['cobro_id'] }],
  },

  cheques: {
    table: 'cheques',
    defaultOrder: 'fecha_pago ASC, id DESC',
    fields: {
      origen: { type: 'TEXT', notNull: true, enum: ['terceros', 'propio'] },
      modalidad: { type: 'TEXT', notNull: true, default: 'diferido', enum: ['comun', 'diferido'] },
      echeq: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
      cruzado: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
      no_a_la_orden: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
      numero: { type: 'TEXT', notNull: true, required: true },
      banco: { type: 'TEXT', notNull: true, default: '' },
      sucursal: { type: 'TEXT', default: '' },
      cuit_librador: { type: 'TEXT', default: '' },
      librador_nombre: { type: 'TEXT', default: '' },
      fecha_emision: { type: 'TEXT', notNull: true },
      fecha_pago: { type: 'TEXT', notNull: true },
      monto: { type: 'REAL', notNull: true, min: 0.01 },
      estado: {
        type: 'TEXT',
        notNull: true,
        default: 'En Cartera',
        enum: ['En Cartera', 'Depositado', 'Acreditado', 'Endosado', 'Emitido', 'Debitado', 'Rechazado', 'Anulado'],
      },
      cuenta_bancaria_id: { type: 'INTEGER', references: 'cuentas(id)', onDelete: 'SET NULL' },
      contacto_origen_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      contacto_destino_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      cobro_id: { type: 'INTEGER', references: 'cobros(id)', onDelete: 'SET NULL' },
      pago_id: { type: 'INTEGER', references: 'pagos(id)', onDelete: 'SET NULL' },
      fecha_deposito: { type: 'TEXT', default: '' },
      fecha_acreditacion: { type: 'TEXT', default: '' },
      observaciones: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_cheques_estado', columns: ['estado'] },
      { name: 'idx_cheques_origen', columns: ['origen'] },
      { name: 'idx_cheques_fecha_pago', columns: ['fecha_pago'] },
    ],
  },

  chequeras: {
    table: 'chequeras',
    defaultOrder: 'cuenta_bancaria_id ASC, numero_desde ASC',
    fields: {
      cuenta_bancaria_id: { type: 'INTEGER', notNull: true, references: 'cuentas(id)', onDelete: 'CASCADE' },
      nombre: { type: 'TEXT', default: '' },
      numero_desde: { type: 'INTEGER', notNull: true, min: 1 },
      numero_hasta: { type: 'INTEGER', notNull: true, min: 1 },
      siguiente_numero: { type: 'INTEGER', notNull: true, default: 1, min: 1 },
      anulados_json: { type: 'TEXT', default: '[]' },
      activo: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
    },
    indexes: [
      { name: 'idx_chequeras_cuenta', columns: ['cuenta_bancaria_id'] },
    ],
  },

  imputaciones: {
    table: 'imputaciones',
    timestamps: false,
    fields: {
      fecha: { type: 'TEXT', notNull: true },
      dominio: { type: 'TEXT', notNull: true, enum: ['compras', 'ventas'] },
      comprobante_tipo: { type: 'TEXT', notNull: true, enum: ['pago', 'cobro', 'nota_credito'] },
      comprobante_id: { type: 'INTEGER', notNull: true },
      factura_id: { type: 'INTEGER', notNull: true },
      monto_imputado: { type: 'REAL', notNull: true, default: 0 },
      origen: { type: 'TEXT', notNull: true, default: 'manual', enum: ['manual', 'automatica'] },
    },
    indexes: [
      { name: 'idx_imputaciones_factura', columns: ['dominio', 'factura_id'] },
      { name: 'idx_imputaciones_comp', columns: ['comprobante_tipo', 'comprobante_id'] },
    ],
  },

  cartera_promesas: {
    table: 'cartera_promesas',
    defaultOrder: 'fecha_promesa DESC, id DESC',
    fields: {
      contacto_id: { type: 'INTEGER', notNull: true, references: 'contactos(id)', onDelete: 'CASCADE' },
      dominio: { type: 'TEXT', notNull: true, default: 'ventas', enum: ['ventas', 'compras'] },
      fecha_promesa: { type: 'TEXT', notNull: true },
      monto: { type: 'REAL', notNull: true, default: 0, min: 0 },
      nota: { type: 'TEXT', default: '' },
      usuario_id: { type: 'INTEGER' },
    },
    indexes: [
      { name: 'idx_cartera_promesas_contacto', columns: ['contacto_id', 'dominio'] },
    ],
  },

  flujo_proyecciones: {
    table: 'flujo_proyecciones',
    defaultOrder: 'fecha_inicio ASC, id ASC',
    fields: {
      concepto: { type: 'TEXT', notNull: true, required: true, label: 'Concepto' },
      tipo: { type: 'TEXT', notNull: true, default: 'egreso', enum: ['ingreso', 'egreso'] },
      categoria: { type: 'TEXT', default: 'Servicios' },
      plan_cuenta_id: { type: 'INTEGER', references: 'plan_cuentas(id)', onDelete: 'SET NULL' },
      cuenta_id: { type: 'INTEGER', references: 'cuentas(id)', onDelete: 'SET NULL' },
      monto: { type: 'REAL', notNull: true, default: 0, min: 0 },
      frecuencia: { type: 'TEXT', notNull: true, default: 'mensual', enum: ['unico', 'semanal', 'quincenal', 'mensual', 'bimestral', 'trimestral', 'anual'] },
      fecha_inicio: { type: 'TEXT', notNull: true, required: true },
      fecha_fin: { type: 'TEXT', default: '' },
      activo: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
      observaciones: { type: 'TEXT', default: '' },
    },
  },

  prestamos: {
    table: 'prestamos',
    audit: true,
    defaultOrder: 'id DESC',
    fields: {
      acreedor: { type: 'TEXT', notNull: true, required: true, label: 'Acreedor' },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      cuenta_id: { type: 'INTEGER', references: 'cuentas(id)', onDelete: 'SET NULL' },
      capital: { type: 'REAL', notNull: true, default: 0, min: 0 },
      tasa_pct: { type: 'REAL', notNull: true, default: 0, min: 0 },
      cantidad_cuotas: { type: 'INTEGER', notNull: true, default: 1, min: 1 },
      cuota_monto: { type: 'REAL', notNull: true, default: 0 },
      fecha_otorgamiento: { type: 'TEXT', default: '' },
      fecha_primera_cuota: { type: 'TEXT', notNull: true, required: true },
      estado: {
        type: 'TEXT', notNull: true, default: 'Activo',
        enum: ['Activo', 'Cancelado'],
      },
      observaciones: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_prestamos_estado', columns: ['empresa_id', 'estado'] },
    ],
  },

  prestamo_cuotas: {
    table: 'prestamo_cuotas',
    audit: true,
    defaultOrder: 'numero_cuota ASC, id ASC',
    fields: {
      prestamo_id: { type: 'INTEGER', notNull: true, required: true, references: 'prestamos(id)', onDelete: 'CASCADE' },
      numero_cuota: { type: 'INTEGER', notNull: true, default: 1, min: 1 },
      fecha_vencimiento: { type: 'TEXT', notNull: true, required: true },
      capital: { type: 'REAL', notNull: true, default: 0 },
      interes: { type: 'REAL', notNull: true, default: 0 },
      monto: { type: 'REAL', notNull: true, default: 0 },
      estado: {
        type: 'TEXT', notNull: true, default: 'Pendiente',
        enum: ['Pendiente', 'Pagada', 'Vencida'],
      },
      fecha_pago: { type: 'TEXT', default: '' },
      pago_id: { type: 'INTEGER', references: 'pagos(id)', onDelete: 'SET NULL' },
    },
    constraints: ['UNIQUE(empresa_id, prestamo_id, numero_cuota)'],
    indexes: [
      { name: 'idx_prestamo_cuotas_estado', columns: ['empresa_id', 'estado', 'fecha_vencimiento'] },
      { name: 'idx_prestamo_cuotas_prestamo', columns: ['prestamo_id'] },
    ],
  },

  carpeta_credito_items: {
    table: 'carpeta_credito_items',
    audit: true,
    defaultOrder: 'id ASC',
    fields: {
      carpeta_id: { type: 'INTEGER', notNull: true, required: true, references: 'carpetas(id)', onDelete: 'CASCADE' },
      tipo: {
        type: 'TEXT', notNull: true, default: 'otro',
        enum: ['balance', 'estado_resultados', 'libro_iva', 'flujo_caja', 'estatuto', 'constancias', 'otro'],
      },
      descripcion: { type: 'TEXT', default: '' },
      estado: {
        type: 'TEXT', notNull: true, default: 'Pendiente',
        enum: ['Pendiente', 'Listo'],
      },
      documento_ref: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_carpeta_credito_items_carpeta', columns: ['empresa_id', 'carpeta_id'] },
    ],
  },

  bancos: {
    table: 'bancos',
    timestamps: false,
    defaultOrder: 'nombre ASC',
    fields: {
      codigo: { type: 'TEXT', notNull: true, required: true, label: 'Código' },
      nombre: { type: 'TEXT', notNull: true, required: true, label: 'Banco' },
      activo: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
    },
    constraints: ['UNIQUE(empresa_id, codigo)'],
    indexes: [
      { name: 'idx_bancos_nombre', columns: ['empresa_id', 'nombre'] },
    ],
  },

  indices_economia: {
    table: 'indices_economia',
    audit: true,
    defaultOrder: 'fecha DESC',
    fields: {
      serie: {
        type: 'TEXT', notNull: true, required: true,
        enum: ['ipim', 'ipc', 'uva', 'badlar'],
      },
      fecha: { type: 'TEXT', notNull: true, required: true },
      valor: { type: 'REAL', notNull: true, min: 0 },
    },
    constraints: ['UNIQUE(empresa_id, serie, fecha)'],
    indexes: [{ name: 'idx_indices_serie_fecha', columns: ['empresa_id', 'serie', 'fecha'] }],
  },

  cotizaciones_moneda: {
    table: 'cotizaciones_moneda',
    fields: {
      moneda: { type: 'TEXT', notNull: true, default: 'USD' },
      fecha: { type: 'TEXT', notNull: true },
      cotizacion: { type: 'REAL', notNull: true, default: 1 },
      fuente: { type: 'TEXT', default: 'manual' },
    },
    indexes: [{ name: 'idx_cotiz_moneda_fecha', columns: ['moneda', 'fecha'] }],
  },
};
