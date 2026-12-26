export const CONTABILIDAD_MODELS = {
  plan_cuentas: {
    table: 'plan_cuentas',
    defaultOrder: 'codigo ASC',
    fields: {
      codigo: { type: 'TEXT', unique: true, notNull: true, required: true, label: 'Código' },
      nombre: { type: 'TEXT', notNull: true, required: true, label: 'Nombre' },
      tipo: { type: 'TEXT', notNull: true, enum: ['activo', 'pasivo', 'patrimonio', 'ingreso', 'egreso'] },
      naturaleza: { type: 'TEXT', notNull: true, default: 'deudora', enum: ['deudora', 'acreedora'] },
      imputable: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
      es_memo: { type: 'INTEGER', notNull: true, default: 0, boolean: true },
      padre_id: { type: 'INTEGER', references: 'plan_cuentas(id)', onDelete: 'SET NULL' },
      activo: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
    },
  },

  asientos: {
    table: 'asientos',
    audit: true,
    fields: {
      diario_id: { type: 'INTEGER', references: 'diarios(id)', onDelete: 'SET NULL' },
      numero: { type: 'TEXT', default: '' },
      fecha: { type: 'TEXT', notNull: true },
      estado: { type: 'TEXT', notNull: true, default: 'Confirmado', enum: ['Borrador', 'Confirmado', 'Revertido'] },
      asiento_reversion_id: { type: 'INTEGER', references: 'asientos(id)', onDelete: 'SET NULL' },
      hash_secuencia: { type: 'INTEGER' },
      hash_asiento: { type: 'TEXT', default: '' },
      hash_anterior: { type: 'TEXT', default: '' },
      tipo_origen: { type: 'TEXT', notNull: true },
      origen_id: { type: 'INTEGER' },
      concepto: { type: 'TEXT', notNull: true, default: '' },
    },
    indexes: [
      { name: 'idx_asientos_origen', columns: ['tipo_origen', 'origen_id'] },
      { name: 'idx_asientos_diario_fecha', columns: ['diario_id', 'fecha'] },
    ],
  },

  presupuestos_cc: {
    table: 'presupuestos_cc',
    audit: true,
    defaultOrder: 'periodo ASC, centro_costo ASC',
    fields: {
      periodo: { type: 'TEXT', notNull: true, default: '' },
      centro_costo: { type: 'TEXT', notNull: true, default: '' },
      cuenta_codigo: { type: 'TEXT', default: '' },
      monto_presupuestado: { type: 'REAL', notNull: true, default: 0 },
      nota: { type: 'TEXT', default: '' },
      activo: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
    },
    constraints: ['UNIQUE(empresa_id, periodo, centro_costo, cuenta_codigo)'],
  },

  asientos_recurrentes: {
    table: 'asientos_recurrentes',
    audit: true,
    defaultOrder: 'id ASC',
    fields: {
      nombre: { type: 'TEXT', notNull: true, default: '' },
      dia_mes: { type: 'INTEGER', notNull: true, default: 1 },
      concepto: { type: 'TEXT', default: '' },
      lineas_json: { type: 'TEXT', notNull: true, default: '[]', trim: false },
      activo: { type: 'INTEGER', notNull: true, default: 1, boolean: true },
      ultimo_periodo: { type: 'TEXT', default: '' },
    },
  },

  asiento_lineas: {
    table: 'asiento_lineas',
    timestamps: false,
    fields: {
      asiento_id: { type: 'INTEGER', notNull: true, references: 'asientos(id)', onDelete: 'CASCADE' },
      plan_cuenta_id: { type: 'INTEGER', references: 'plan_cuentas(id)', onDelete: 'SET NULL' },
      cuenta_id: { type: 'INTEGER', references: 'cuentas(id)', onDelete: 'SET NULL' },
      contacto_id: { type: 'INTEGER', references: 'contactos(id)', onDelete: 'SET NULL' },
      cuenta_contable: { type: 'TEXT', notNull: true },
      centro_costo: { type: 'TEXT', default: '' },
      debe: { type: 'REAL', notNull: true, default: 0 },
      haber: { type: 'REAL', notNull: true, default: 0 },
      moneda_origen: { type: 'TEXT', default: 'ARS' },
      monto_origen: { type: 'REAL' },
      tipo_cambio: { type: 'REAL', default: 1 },
    },
    indexes: [
      { name: 'idx_asiento_lineas_asiento', columns: ['asiento_id'] },
      { name: 'idx_asiento_lineas_plan', columns: ['plan_cuenta_id'] },
      { name: 'idx_asiento_lineas_cuenta', columns: ['cuenta_id'] },
      { name: 'idx_asiento_lineas_contacto', columns: ['contacto_id'] },
    ],
  },

  extracto_movimientos: {
    table: 'extracto_movimientos',
    fields: {
      cuenta_id: { type: 'INTEGER', notNull: true, references: 'cuentas(id)', onDelete: 'CASCADE' },
      fecha: { type: 'TEXT', notNull: true },
      descripcion: { type: 'TEXT', notNull: true, default: '' },
      referencia: { type: 'TEXT', default: '' },
      monto: { type: 'REAL', notNull: true, default: 0 },
      saldo_parcial: { type: 'REAL', notNull: true, default: 0 },
      periodo: { type: 'TEXT', default: '' },
      estado: { type: 'TEXT', notNull: true, default: 'pendiente', enum: ['pendiente', 'conciliado', 'conciliado_parcial', 'ignorado'] },
      monto_conciliado: { type: 'REAL', notNull: true, default: 0 },
      entidad_tipo: { type: 'TEXT', default: '' },
      entidad_id: { type: 'INTEGER' },
      fecha_conciliacion: { type: 'TEXT', default: '' },
    },
    indexes: [{ name: 'idx_extracto_cta_est', columns: ['cuenta_id', 'estado', 'fecha'] }],
    constraints: ['UNIQUE(cuenta_id, fecha, descripcion, referencia, monto, saldo_parcial)'],
  },

  cierres_mensuales: {
    table: 'cierres_mensuales',
    fields: {
      periodo: { type: 'TEXT', notNull: true },
      descripcion: { type: 'TEXT', default: '' },
      estado: { type: 'TEXT', notNull: true, default: 'cerrado', enum: ['cerrado', 'reabierto'] },
    },
    constraints: ['UNIQUE(empresa_id, periodo)'],
  },

  cierres_ejercicio: {
    table: 'cierres_ejercicio',
    fields: {
      fecha_desde: { type: 'TEXT', notNull: true },
      fecha_hasta: { type: 'TEXT', notNull: true },
      descripcion: { type: 'TEXT', default: '' },
      asiento_id: { type: 'INTEGER', references: 'asientos(id)', onDelete: 'SET NULL' },
      resultado_neto: { type: 'REAL', notNull: true, default: 0 },
      estado: { type: 'TEXT', notNull: true, default: 'cerrado', enum: ['cerrado', 'reabierto'] },
    },
  },

  activos_fijos: {
    table: 'activos_fijos',
    defaultOrder: 'id DESC',
    audit: true,
    fields: {
      codigo: { type: 'TEXT', default: '' },
      nombre: { type: 'TEXT', notNull: true, required: true, label: 'Nombre del Bien' },
      categoria: { type: 'TEXT', default: 'Maquinaria y Equipos' },
      fecha_alta: { type: 'TEXT', notNull: true, required: true, label: 'Fecha de Alta' },
      valor_origen: { type: 'REAL', notNull: true, default: 0, min: 0, label: 'Valor de Origen' },
      valor_residual: { type: 'REAL', notNull: true, default: 0, min: 0, label: 'Valor Residual' },
      vida_util_meses: { type: 'INTEGER', notNull: true, default: 60, min: 1, label: 'Vida Útil (meses)' },
      amortizacion_acumulada: { type: 'REAL', notNull: true, default: 0, min: 0 },
      cuenta_activo_id: { type: 'INTEGER', references: 'plan_cuentas(id)', onDelete: 'SET NULL' },
      cuenta_amort_acum_id: { type: 'INTEGER', references: 'plan_cuentas(id)', onDelete: 'SET NULL' },
      cuenta_gasto_id: { type: 'INTEGER', references: 'plan_cuentas(id)', onDelete: 'SET NULL' },
      compra_id: { type: 'INTEGER', references: 'compras(id)', onDelete: 'SET NULL' },
      estado: {
        type: 'TEXT',
        notNull: true,
        default: 'Activo',
        enum: ['Activo', 'Amortizado', 'Dado de Baja'],
      },
      observaciones: { type: 'TEXT', default: '' },
    },
    indexes: [{ name: 'idx_activos_fijos_estado', columns: ['estado', 'fecha_alta'] }],
  },

  activo_amortizaciones: {
    table: 'activo_amortizaciones',
    defaultOrder: 'periodo DESC, id DESC',
    fields: {
      activo_id: { type: 'INTEGER', notNull: true, references: 'activos_fijos(id)', onDelete: 'CASCADE' },
      periodo: { type: 'TEXT', notNull: true, required: true, label: 'Período (YYYY-MM)' },
      monto: { type: 'REAL', notNull: true, default: 0, min: 0 },
      asiento_id: { type: 'INTEGER', references: 'asientos(id)', onDelete: 'SET NULL' },
      fecha: { type: 'TEXT', notNull: true },
    },
    indexes: [{ name: 'idx_activo_amort_periodo', columns: ['activo_id', 'periodo'], unique: true }],
  },
};
