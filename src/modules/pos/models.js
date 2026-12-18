export const POS_MODELS = {
  caja_sesiones: {
    table: 'caja_sesiones',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      usuario_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      cuenta_id: { type: 'INTEGER', notNull: true, required: true, references: 'cuentas(id)', onDelete: 'RESTRICT' },
      punto_venta: { type: 'TEXT', notNull: true, default: '' },
      ubicacion_id: { type: 'INTEGER', references: 'ubicaciones(id)', onDelete: 'SET NULL' },
      lista_precio_id: { type: 'INTEGER', references: 'listas_precios(id)', onDelete: 'SET NULL' },
      estado: { type: 'TEXT', notNull: true, default: 'Abierta', enum: ['Abierta', 'Cerrada'] },
      fecha_apertura: { type: 'TEXT', notNull: true, required: true },
      fecha_cierre: { type: 'TEXT', default: '' },
      saldo_inicial: { type: 'REAL', notNull: true, default: 0 },
      total_ventas: { type: 'REAL', notNull: true, default: 0 },
      total_cobrado_efectivo: { type: 'REAL', notNull: true, default: 0 },
      total_cobrado_otros: { type: 'REAL', notNull: true, default: 0 },
      total_ingresos_manuales: { type: 'REAL', notNull: true, default: 0 },
      total_egresos_manuales: { type: 'REAL', notNull: true, default: 0 },
      saldo_esperado_efectivo: { type: 'REAL', notNull: true, default: 0 },
      saldo_contado_efectivo: { type: 'REAL' },
      diferencia_arqueo: { type: 'REAL', notNull: true, default: 0 },
      arqueo_json: { type: 'TEXT', notNull: true, default: '', trim: false },
      observaciones: { type: 'TEXT', default: '' },
    },
    indexes: [
      { name: 'idx_caja_sesiones_emp_estado', columns: ['empresa_id', 'estado'] },
    ],
  },

  caja_movimientos: {
    table: 'caja_movimientos',
    fields: {
      empresa_id: { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' },
      caja_sesion_id: { type: 'INTEGER', notNull: true, required: true, references: 'caja_sesiones(id)', onDelete: 'CASCADE' },
      tipo: { type: 'TEXT', notNull: true, default: 'ingreso', enum: ['ingreso', 'retiro', 'venta'] },
      monto: { type: 'REAL', notNull: true, default: 0 },
      metodo: { type: 'TEXT', notNull: true, default: 'Efectivo' },
      venta_id: { type: 'INTEGER', references: 'ventas(id)', onDelete: 'SET NULL' },
      cobro_id: { type: 'INTEGER', references: 'cobros(id)', onDelete: 'SET NULL' },
      concepto: { type: 'TEXT', default: '' },
      usuario_id: { type: 'INTEGER', references: 'usuarios(id)', onDelete: 'SET NULL' },
      fecha: { type: 'TEXT', notNull: true, required: true },
    },
    indexes: [
      { name: 'idx_caja_mov_sesion', columns: ['caja_sesion_id', 'id'] },
    ],
  },
};
