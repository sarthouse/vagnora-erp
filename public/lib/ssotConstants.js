/**
 * Constantes SSOT (Single Source of Truth) compartidas entre Backend y Frontend.
 * Módulo puro ES sin dependencias de Node.js.
 */

export const PASSWORD_MIN_LENGTH = 8;

export function soloDigitosDocumento(raw) {
  return String(raw || '').replace(/\D/g, '');
}

/** CUIT/CUIL válido: 11 dígitos y dígito verificador (algoritmo AFIP). */
export function esCuitCuilValido(raw) {
  const d = soloDigitosDocumento(raw);
  if (d.length !== 11) return false;
  const tipo = Number(d.slice(0, 2));
  const mult = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let suma = 0;
  for (let i = 0; i < 10; i++) suma += Number(d[i]) * mult[i];
  const resto = suma % 11;
  const digito = Number(d[10]);
  if (resto === 0) return digito === 0;
  if (resto === 1) {
    if (tipo === 20) return digito === 9;
    if (tipo === 23) return digito === 8;
    if (tipo === 24) return digito === 4;
    return false;
  }
  return digito === 11 - resto;
}

export function formatearCuitCuil(raw) {
  const d = soloDigitosDocumento(raw);
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : String(raw || '').trim();
}

export const ESTADOS_VENTA = Object.freeze({
  BORRADOR: 'Borrador',
  PRESUPUESTO: 'Presupuesto',
  CONFIRMADA: 'Confirmada',
  ENTREGADA: 'Entregada',
  ANULADA: 'Anulada',
});

export const ESTADOS_COMPRA = Object.freeze({
  BORRADOR: 'Borrador',
  CONFIRMADO: 'Confirmado',
  ANULADA: 'Anulada',
  ANULADO: 'Anulado',
});

export const ESTADOS_OP_STOCK = Object.freeze({
  BORRADOR: 'Borrador',
  CONFIRMADO: 'Confirmado',
  ANULADO: 'Anulado',
});

export const ESTADOS_ORDEN = Object.freeze({
  BORRADOR: 'Borrador',
  PLANIFICADA: 'Planificada',
  EN_PROCESO: 'En Proceso',
  COMPLETADA: 'Completada',
  CANCELADA: 'Cancelada',
});

export const ESTADOS_ETAPA = Object.freeze({
  PENDIENTE: 'Pendiente',
  EN_PROCESO: 'En Proceso',
  TERMINADA: 'Terminada',
  COMPLETADA: 'Completada',
});

export const ESTADOS_REQUERIMIENTO = Object.freeze({
  SOLICITADO: 'Solicitado',
  BORRADOR: 'Borrador',
  CONFIRMADO: 'Confirmado',
  EN_PRODUCCION: 'En Producción',
  ENTREGA_PARCIAL: 'Entrega Parcial',
  ENTREGADO: 'Entregado',
  CANCELADO: 'Cancelado',
});

// Alias histórico (módulos previos al renombre): mismo objeto.
export const ESTADOS_PEDIDO = ESTADOS_REQUERIMIENTO;

export const ESTADOS_PRESUPUESTO = Object.freeze({
  BORRADOR: 'Borrador',
  CONFIRMADO: 'Confirmado',
  CANCELADO: 'Cancelado',
  APROBADO: 'Aprobado',
  RECHAZADO: 'Rechazado',
});

export const ESTADOS_LIQUIDACION = Object.freeze({
  BORRADOR: 'Borrador',
  CONFIRMADA: 'Confirmada',
  ANULADA: 'Anulada',
});

export const ESTADOS_PAGO = Object.freeze({
  BORRADOR: 'Borrador',
  CONFIRMADO: 'Confirmado',
  ANULADO: 'Anulado',
});

export const ESTADOS_COBRO = Object.freeze({
  BORRADOR: 'Borrador',
  CONFIRMADO: 'Confirmado',
  ANULADO: 'Anulado',
});

export const ESTADOS_ASIENTO = Object.freeze({
  BORRADOR: 'Borrador',
  CONFIRMADO: 'Confirmado',
  REVERTIDO: 'Revertido',
});

export const ESTADOS_NOMINA = Object.freeze({
  BORRADOR: 'Borrador',
  CONFIRMADA: 'Confirmada',
  ANULADA: 'Anulada',
});

export const ESTADOS_ACTIVO = Object.freeze({
  ACTIVO: 'Activo',
  AMORTIZADO: 'Amortizado',
  DADO_DE_BAJA: 'Dado de Baja',
});

export const ESTADOS_PRESTAMO = Object.freeze({
  ACTIVO: 'Activo',
  CANCELADO: 'Cancelado',
});

export const ESTADOS_CUOTA_PRESTAMO = Object.freeze({
  PENDIENTE: 'Pendiente',
  PAGADA: 'Pagada',
  VENCIDA: 'Vencida',
});

export const ESTADOS_CARPETA_CREDITO_ITEM = Object.freeze({
  PENDIENTE: 'Pendiente',
  LISTO: 'Listo',
});

export const TIPOS_DOCUMENTO_BANCARIO = Object.freeze({
  BALANCE: 'balance',
  ESTADO_RESULTADOS: 'estado_resultados',
  LIBRO_IVA: 'libro_iva',
  FLUJO_CAJA: 'flujo_caja',
  ESTATUTO: 'estatuto',
  CONSTANCIAS: 'constancias',
  OTRO: 'otro',
});

export const ORIGENES_FICHAJE = Object.freeze({
  PORTAL: 'portal',
  ADMIN: 'admin',
  KIOSCO: 'kiosco',
  LOGIN: 'login',
});

export const TIPOS_FICHAJE = Object.freeze({
  ENTRADA: 'entrada',
  SALIDA: 'salida',
  PAUSA_INICIO: 'pausa_inicio',
  PAUSA_FIN: 'pausa_fin',
});

export const ESTADOS_CHEQUE = Object.freeze({
  EN_CARTERA: 'En Cartera',
  DEPOSITADO: 'Depositado',
  ACREDITADO: 'Acreditado',
  ENDOSADO: 'Endosado',
  EMITIDO: 'Emitido',
  DEBITADO: 'Debitado',
  RECHAZADO: 'Rechazado',
  ANULADO: 'Anulado',
});

export const ESTADOS_TAREA = Object.freeze({
  PENDIENTE: 'Pendiente',
  EN_PROCESO: 'En Proceso',
  EN_REVISION: 'En Revisión',
  EN_PROGRESO: 'En Progreso',
  COMPLETADA: 'Completada',
  CANCELADA: 'Cancelada',
});

export const ESTADOS_MAIL = Object.freeze({
  ENVIADO: 'Enviado',
  FALLIDO: 'Fallido',
  BORRADOR: 'Borrador',
});

export const ESTADOS_OC = Object.freeze({
  BORRADOR: 'Borrador',
  PENDIENTE_APROBACION: 'Pendiente Aprobación',
  ENVIADA: 'Enviada',
  RECIBIDA_PARCIAL: 'Recibida Parcial',
  FACTURADA: 'Facturada',
  CANCELADA: 'Cancelada',
});

export const CLASES_DOCUMENTO = Object.freeze({
  FACTURA: 'factura',
  NOTA_CREDITO: 'nota_credito',
  NOTA_DEBITO: 'nota_debito',
});

export const MOTIVOS_AJUSTE = Object.freeze({
  DEVOLUCION_MERCADERIA: 'devolucion_mercaderia',
  BONIFICACION_DESCUENTO: 'bonificacion_descuento',
  ERROR_FACTURACION: 'error_facturacion',
  INTERESES_MORA: 'intereses_mora',
  DIFERENCIA_PRECIO: 'diferencia_precio',
  GASTOS_CARGO: 'gastos_cargo',
  CHEQUE_RECHAZADO: 'cheque_rechazado',
});

export const ESTADOS_WOO_PEDIDO = Object.freeze({
  PENDING: 'pending',
  PROCESSING: 'processing',
  ON_HOLD: 'on-hold',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  REFUNDED: 'refunded',
  FAILED: 'failed',
  TRASH: 'trash',
});

export const ESTADOS_CAJA_SESION = Object.freeze({
  ABIERTA: 'Abierta',
  CERRADA: 'Cerrada',
});

export const RUBROS_MP = Object.freeze({
  PUBLICIDAD: 'Publicidad / Ads',
  IMPUESTOS: 'Impuestos / ARCA',
  SOFTWARE: 'Software / Servicios',
  VENTAS_MELI: 'Ventas Mercado Libre',
  TRANSFERENCIA_BANCARIA: 'Transferencia Bancaria',
  RENDIMIENTOS: 'Rendimientos Cuenta',
  COBROS_RECIBIDOS: 'Cobros / Transferencias Recibidas',
  PAGOS_ENVIADOS: 'Pagos / Transferencias Enviadas',
  OTROS: 'Otros Movimientos',
});

export const SENTIDOS_MP = Object.freeze({
  INGRESO: 'ingreso',
  EGRESO: 'egreso',
});

export const ESTADOS_MP_SYNC = Object.freeze({
  PENDIENTE: 'pendiente',
  SINCRONIZADO: 'sincronizado',
  ERROR: 'error',
});

export const ESTADOS_PEDIDO_WOO = Object.freeze({
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  ON_HOLD: 'on-hold',
  PENDING: 'pending',
  CANCELLED: 'cancelled',
  REFUNDED: 'refunded',
  FAILED: 'failed',
  TRASH: 'trash',
  DRAFT: 'draft',
  AUTO_DRAFT: 'auto-draft',
});

export const ETIQUETAS_ESTADO_PEDIDO_WOO = Object.freeze({
  processing: 'Procesando',
  completed: 'Completado',
  'on-hold': 'En espera',
  pending: 'Pendiente de pago',
  cancelled: 'Cancelado',
  refunded: 'Reembolsado',
  failed: 'Fallido',
  trash: 'Papelera',
  draft: 'Borrador',
  'auto-draft': 'Borrador automático',
});

export const ESTADOS_PEDIDO_WOO_VENTA_DEFAULT = Object.freeze([
  ESTADOS_PEDIDO_WOO.PROCESSING,
  ESTADOS_PEDIDO_WOO.COMPLETED,
]);

/** Estados desde los que tiene sentido importar y facturar un pedido Woo. */
export const ESTADOS_PEDIDO_WOO_VENTA_PERMITIDOS = Object.freeze([
  ESTADOS_PEDIDO_WOO.PROCESSING,
  ESTADOS_PEDIDO_WOO.COMPLETED,
  ESTADOS_PEDIDO_WOO.ON_HOLD,
  ESTADOS_PEDIDO_WOO.PENDING,
]);

export const ESTADOS_PAGO_MP = Object.freeze({
  APROBADO: 'approved',
  AUTORIZADO: 'authorized',
  PENDIENTE: 'pending',
  EN_REVISION: 'in_process',
  EN_MEDIACION: 'in_mediation',
  RECHAZADO: 'rejected',
  CANCELADO: 'cancelled',
  DEVUELTO: 'refunded',
  CONTRA_CARGO: 'charged_back',
});

/**
 * Definiciones de los parámetros de costo por canal de venta: única lista
 * que alimenta los valores por defecto de cada canal, el ajuste propio por
 * producto y los formularios de carga. Para sumar un parámetro nuevo se
 * agrega su definición acá y su uso en la fórmula del cálculo.
 */
export const PARAMETROS_COSTO_CANAL = Object.freeze([
  { key: 'iibb_pct', label: 'Ingresos brutos (% s/precio)', porDefecto: { web: 3, mercadolibre: 3, afiliados: 3 } },
  { key: 'comision_pct', label: 'Comisión canal (% s/precio)', porDefecto: { web: 5.79, mercadolibre: 14.49, afiliados: 0 } },
  { key: 'financiacion_pct', label: 'Financiación por defecto (% si las cuotas no tienen valor)', porDefecto: { web: 10.3, mercadolibre: 5, afiliados: 17.8 } },
  { key: 'financiacion_json', label: 'Financiación por cuotas', mapaCuotas: true, porDefecto: { web: { 6: 10.3, 12: 17.8 }, mercadolibre: { 1: 0, 6: 5 }, afiliados: { 12: 17.8 } } },
  { key: 'adquisicion_pct', label: 'Costo de adquisición (% s/precio)', porDefecto: { web: 8, mercadolibre: 0, afiliados: 0 } },
  { key: 'adquisicion_fijo', label: 'Costo de adquisición fijo ($ por venta)', porDefecto: { web: 0, mercadolibre: 0, afiliados: 10000 } },
  { key: 'envio_fijo', label: 'Costo de envío fijo neto ($, sin IVA)', porDefecto: { web: 0, mercadolibre: 10890, afiliados: 0 } },
  { key: 'gestion_pct', label: 'Gestión (% s/precio)', porDefecto: { web: 0, mercadolibre: 6, afiliados: 0 } },
  { key: 'iva_deducciones_pct', label: 'IVA sobre deducciones (%)', porDefecto: { web: 21, mercadolibre: 21, afiliados: 21 } },
]);

export const ESTADOS_EXPORTACION = Object.freeze({
  PENDIENTE: 'Pendiente',
  PROCESANDO: 'Procesando',
  LISTO: 'Listo',
  ERROR: 'Error',
  CANCELADO: 'Cancelado',
});

export const METODOS_VALUACION_INVENTARIO = Object.freeze({
  LOTE: 'lote',
  PROMEDIO: 'promedio',
});

export const TIPOS_OPERACION_STOCK = Object.freeze({
  RECEPCION: 'recepcion',
  RECEPCION_COMPRA: 'recepcion_compra',
  ENTREGA: 'entrega',
  TRASLADO: 'traslado',
  REMITO_TALLER: 'remito_taller',
  AJUSTE: 'ajuste',
});

export const ESTRATEGIAS_SALIDA_STOCK = Object.freeze({
  FEFO: 'FEFO',
  FIFO: 'FIFO',
});

export const TIPOS_MOVIMIENTO_STOCK = Object.freeze({
  ENTRADA: 'entrada',
  SALIDA: 'salida',
  TRANSFERENCIA: 'transferencia',
  REMITO_TALLER: 'remito_taller',
  AJUSTE: 'ajuste',
});

export const REFERENCIAS_TIPO = Object.freeze({
  PROYECTO: 'proyecto',
  CONTRATO: 'contrato',
  EXPEDIENTE: 'expediente',
  VENTA: 'venta',
  COMPRA: 'compra',
  ORDEN: 'orden',
  ORDEN_PRODUCCION: 'orden_produccion',
  OPERACION_STOCK: 'operacion_stock',
  RECETA: 'receta',
  IMPORTACION: 'importacion',
  CAJA_SESION: 'caja_sesion',
  PEDIDO_WOO: 'pedido_woo',
  PEDIDO_MELI: 'pedido_meli',
  PEDIDO_VENTA: 'pedido_venta',
});

export const ESTADOS_PEDIDO_VENTA = Object.freeze({
  ABIERTO: 'Abierto',
  CERRADO: 'Cerrado',
  ANULADO: 'Anulado',
});

// Dominio Legal: comunicaciones, créditos concursales, borradores y libros.
export const ESTADOS_COMUNICACION_LEGAL = Object.freeze({
  PROGRAMADA: 'Programada',
  PUBLICADA: 'Publicada',
  ANULADA: 'Anulada',
});

export const ESTADOS_CREDITO_CONCURSO = Object.freeze({
  PRESENTADO: 'Presentado',
  ADMITIDO: 'Admitido',
  OBSERVADO: 'Observado',
  RECHAZADO: 'Rechazado',
});

export const ESTADOS_BORRADOR_LEGAL = Object.freeze({
  BORRADOR: 'Borrador',
  APROBADO: 'Aprobado',
  DESCARTADO: 'Descartado',
});

export const ESTADOS_LIBRO_ASIENTO = Object.freeze({
  ASENTADO: 'Asentado',
  ANULADO: 'Anulado',
});

export const LENGUAJES_IMPRESION = Object.freeze({
  PDF: 'PDF',
  ZPL: 'ZPL',
  TSPL: 'TSPL',
  ESC_POS: 'ESC_POS',
});

export const DRIVERS_IMPRESORA = Object.freeze({
  WINDOWS_RAW: 'windows_raw',
  TCP_IP: 'tcp_ip',
  BROWSER: 'browser',
});

export const ROLES_IMPRESORA = Object.freeze({
  TICKET: 'ticket',
  ETIQUETA: 'etiqueta',
  DOCUMENTO: 'documento',
});

export const ESTADOS_PRINT_JOB = Object.freeze({
  PENDIENTE: 'Pendiente',
  IMPRIMIENDO: 'Imprimiendo',
  COMPLETADO: 'Completado',
  ERROR: 'Error',
  CANCELADO: 'Cancelado',
});

export const TIPOS_PRODUCTO = Object.freeze({
  ALMACENABLE: 'almacenable',
  CONSUMIBLE: 'consumible',
  SERVICIO: 'servicio',
});

export const TIPOS_LINEA_COMERCIAL = Object.freeze({
  PRODUCTO: 'producto',
  ENVIO: 'envio',
  DESCUENTO: 'descuento',
  RECARGO: 'recargo',
});

export const DOMINIOS_COMERCIALES = Object.freeze({
  VENTAS: 'ventas',
  COMPRAS: 'compras',
  INVENTARIO: 'inventario',
  PRODUCCION: 'produccion',
  TESORERIA: 'tesoreria',
  CONTABILIDAD: 'contabilidad',
  RRHH: 'rrhh',
  GENERAL: 'general',
});

export const AMBITOS_IMPUESTO = Object.freeze({
  VENTA: 'venta',
  COMPRA: 'compra',
});

export const TIPOS_COMPROBANTE_TESORERIA = Object.freeze({
  PAGO: 'pago',
  COBRO: 'cobro',
  NOTA_CREDITO: 'nota_credito',
});

export const TIPOS_CUENTA_TESORERIA = Object.freeze({
  EFECTIVO: 'efectivo',
  CAJA: 'caja',
  BANCO: 'banco',
  BILLETERA: 'billetera',
  CHEQUE: 'cheque',
  DIGITAL: 'digital',
  OTRO: 'otro',
});

export const TIPOS_FLUJO_CAJA = Object.freeze({
  INGRESO: 'ingreso',
  EGRESO: 'egreso',
});

export const ORIGENES_FLUJO_CAJA = Object.freeze({
  VENTA: 'venta',
  COMPRA: 'compra',
  CHEQUE_TERCERO: 'cheque_tercero',
  CHEQUE_PROPIO: 'cheque_propio',
  RECURRENTE: 'recurrente',
  PRESTAMO_CUOTA: 'prestamo_cuota',
});

export const FRECUENCIAS_FLUJO = Object.freeze({
  UNICO: 'unico',
  SEMANAL: 'semanal',
  QUINCENAL: 'quincenal',
  MENSUAL: 'mensual',
  BIMESTRAL: 'bimestral',
  TRIMESTRAL: 'trimestral',
  ANUAL: 'anual',
});

export const ESTADOS_CONCILIACION = Object.freeze({
  PENDIENTE: 'pendiente',
  CONCILIADO: 'conciliado',
  IGNORADO: 'ignorado',
});

export const ESTADOS_CIERRE_EJERCICIO = Object.freeze({
  CERRADO: 'cerrado',
  REABIERTO: 'reabierto',
});

export const ORIGENES_CHEQUE = Object.freeze({
  TERCEROS: 'terceros',
  PROPIO: 'propio',
});

export const MODALIDADES_CHEQUE = Object.freeze({
  COMUN: 'comun',
  DIFERIDO: 'diferido',
});

export const TIPOS_PLAN_CUENTA = Object.freeze({
  ACTIVO: 'activo',
  PASIVO: 'pasivo',
  PATRIMONIO: 'patrimonio',
  INGRESO: 'ingreso',
  EGRESO: 'egreso',
});

export const NATURALEZAS_CUENTA = Object.freeze({
  DEUDORA: 'deudora',
  ACREEDORA: 'acreedora',
});

export const TIPOS_DIARIO = Object.freeze({
  VENTAS: 'ventas',
  COMPRAS: 'compras',
  CAJA: 'caja',
  BANCO: 'banco',
  GENERAL: 'general',
});

export const CARACTERES_DOCUMENTO = Object.freeze({
  FISCAL: 'fiscal',
  INTERNO: 'interno',
  AMBOS: 'ambos',
});

export const TIPOS_IMPUESTO = Object.freeze({
  IVA: 'iva',
  PERCEPCION: 'percepcion',
  RETENCION: 'retencion',
  OTRO: 'otro',
});

export const ENTORNOS_AFIP = Object.freeze({
  HOMOLOGACION: 'homologacion',
  PRODUCCION: 'produccion',
});

export const TIPOS_LIQUIDACION = Object.freeze({
  MENSUAL: 'Mensual',
  PRIMERA_QUINCENA: 'Primera Quincena',
  SEGUNDA_QUINCENA: 'Segunda Quincena',
  SAC: 'SAC / Aguinaldo',
  VACACIONES: 'Vacaciones',
  LIQUIDACION_FINAL: 'Liquidación Final',
});

export const TIPOS_AUSENCIA = Object.freeze({
  VACACIONES: 'Vacaciones',
  AUSENCIA_INJUSTIFICADA: 'Ausencia Injustificada',
  AUSENCIA_JUSTIFICADA: 'Ausencia Justificada',
  LICENCIA_MEDICA: 'Licencia Médica',
  ENFERMEDAD_INCULPABLE: 'Enfermedad Inculpable',
  ACCIDENTE_TRABAJO: 'Accidente de Trabajo',
  ENFERMEDAD_PROFESIONAL: 'Enfermedad Profesional',
  LICENCIA_MATERNIDAD: 'Licencia Maternidad',
  LICENCIA_MATRIMONIO: 'Licencia por Matrimonio',
  LICENCIA_NACIMIENTO: 'Licencia por Nacimiento',
  LICENCIA_FALLECIMIENTO: 'Licencia por Fallecimiento',
  LICENCIA_EXAMEN: 'Licencia por Examen',
  DONACION_SANGRE: 'Donación de Sangre',
  LICENCIA_MUDANZA: 'Licencia por Mudanza',
  PERMISO_ESPECIAL: 'Permiso Especial',
  OTRO: 'Otro',
});

function sumarDiasFechaISO(fechaISO, dias) {
  const f = new Date(`${fechaISO}T12:00:00Z`);
  if (Number.isNaN(f.getTime())) return fechaISO;
  f.setUTCDate(f.getUTCDate() + Number(dias || 0));
  return f.toISOString().slice(0, 10);
}

function contarDiasLicencia(desde, hasta, corridos) {
  const d1 = new Date(`${desde}T12:00:00Z`);
  const d2 = new Date(`${hasta}T12:00:00Z`);
  if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime()) || d2 < d1) return 0;
  if (corridos) return Math.round((d2 - d1) / 86400000) + 1;
  let n = 0;
  const cursor = new Date(d1);
  while (cursor <= d2) {
    const dia = cursor.getUTCDay();
    if (dia >= 1 && dia <= 5) n++;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return n;
}

/**
 * Sincroniza días con desde/hasta en una línea de licencia/ausencia.
 * Vacaciones cuenta días corridos; el resto cuenta días hábiles (lun a vie).
 * campo 'dias' deriva hasta desde; 'fecha_desde'/'fecha_hasta'/'tipo' derivan días.
 */
export function sincronizarFechasLicencia(row, campoModificado, { corridos: corridosForzados } = {}) {
  if (!row?.fecha_desde) return row;
  const corridos = typeof corridosForzados === 'boolean' ? corridosForzados : true;
  if (!row.fecha_hasta || row.fecha_hasta < row.fecha_desde) row.fecha_hasta = row.fecha_desde;
  if (campoModificado === 'dias') {
    const dias = Math.max(1, Math.round(Number(row.dias || 0)));
    row.dias = dias;
    if (corridos) {
      row.fecha_hasta = sumarDiasFechaISO(row.fecha_desde, dias - 1);
    } else {
      let restantes = dias;
      let cursor = row.fecha_desde;
      while (restantes > 1) {
        cursor = sumarDiasFechaISO(cursor, 1);
        const dia = new Date(`${cursor}T12:00:00Z`).getUTCDay();
        if (dia >= 1 && dia <= 5) restantes--;
      }
      row.fecha_hasta = cursor;
    }
  } else {
    row.dias = contarDiasLicencia(row.fecha_desde, row.fecha_hasta, corridos);
  }
  return row;
}

export const ESTADOS_AUSENCIA = Object.freeze({
  PENDIENTE: 'Pendiente',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
  LIQUIDADA: 'Liquidada',
});

export const TIPOS_CONCEPTO_NOMINA = Object.freeze({
  REMUNERATIVO: 'remunerativo',
  NO_REMUNERATIVO: 'no_remunerativo',
  DESCUENTO_RETENCION: 'descuento_retencion',
  CONTRIBUCION_PATRONAL: 'contribucion_patronal',
});

export const METODOS_CALCULO_NOMINA = Object.freeze({
  FIJO: 'fijo',
  PORCENTAJE_BASICO: 'porcentaje_basico',
  PORCENTAJE_REMUNERATIVO: 'porcentaje_remunerativo',
  MANUAL: 'manual',
});

export const FORMAS_PAGO_NOMINA = Object.freeze({
  TRANSFERENCIA_CBU: 'Transferencia CBU',
  EFECTIVO: 'Efectivo',
  CHEQUE: 'Cheque',
});

export const AREAS_EMPLEADO = Object.freeze({
  PRODUCCION: 'Producción',
  ADMINISTRACION: 'Administración',
  COMERCIAL: 'Comercial',
});

export const ESTADOS_CONTRATO = Object.freeze({
  BORRADOR: 'Borrador',
  VIGENTE: 'Vigente',
  VENCIDO: 'Vencido',
  FINALIZADO: 'Finalizado',
});

export const TIPOS_CONTRATO_LCT = Object.freeze({
  INDETERMINADO: 'Indeterminado',
  PLAZO_FIJO: 'Plazo Fijo',
  EVENTUAL: 'Eventual',
  TIEMPO_PARCIAL: 'Tiempo Parcial',
  PASANTIA: 'Pasantía',
});

export const TIPOS_FERIADO = Object.freeze({
  NACIONAL: 'Nacional',
  TURISTICO: 'Turístico',
  NO_LABORABLE: 'No Laborable',
});

export const TIPOS_ENTRADA_TRABAJO = Object.freeze({
  HORAS_NORMALES: 'horas_normales',
  HORAS_EXTRA_50: 'horas_extra_50',
  HORAS_EXTRA_100: 'horas_extra_100',
  FERIADO_TRABAJADO: 'feriado_trabajado',
  AUSENCIA_INJUSTIFICADA: 'ausencia_injustificada',
  PREMIO_ASISTENCIA: 'premio_asistencia',
});

export const ESTADOS_ENTRADA_TRABAJO = Object.freeze({
  BORRADOR: 'Borrador',
  CONFIRMADA: 'Confirmada',
  LIQUIDADA: 'Liquidada',
});

export const TIPOS_CONTACTO = Object.freeze({
  PRINCIPAL: 'principal',
  CONTACTO: 'contacto',
  ENTREGA: 'entrega',
  FACTURACION: 'facturacion',
});

export const CONDICIONES_IVA = Object.freeze({
  RESPONSABLE_INSCRIPTO: 'responsable_inscripto',
  MONOTRIBUTISTA: 'monotributista',
  EXENTO: 'exento',
  CONSUMIDOR_FINAL: 'consumidor_final',
  NO_CATEGORIZADO: 'no_categorizado',
});

// Etiquetas display canonicas por codigo (mismas que devuelve
// normalizarCondicionIva en fiscalRules; SSOT para no duplicar el mapa).
export const CONDICIONES_IVA_LABELS = Object.freeze({
  responsable_inscripto: 'Responsable Inscripto',
  monotributista: 'Monotributo',
  exento: 'Exento',
  consumidor_final: 'Consumidor Final',
  no_categorizado: 'No Categorizado',
});

export const TIPOS_DOCUMENTO_IDENTIDAD = Object.freeze({
  CUIT: 'CUIT',
  CUIL: 'CUIL',
  DNI: 'DNI',
  CDI: 'CDI',
  PASAPORTE: 'Pasaporte',
  OTRO: 'Otro',
});

/**
 * Normaliza el tipo de documento tal como puede venir de afuera (tiendas,
 * formularios, integraciones) al valor canónico del SSOT. LE/LC/CI son
 * documentos de identidad nacionales: cuentan como DNI. Devuelve '' si
 * no reconoce el valor (el llamador decide el fallback).
 */
export function normalizarTipoDocumentoIdentidad(valor) {
  const t = String(valor ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (!t) return '';
  if (t === 'CUIT') return TIPOS_DOCUMENTO_IDENTIDAD.CUIT;
  if (t === 'CUIL') return TIPOS_DOCUMENTO_IDENTIDAD.CUIL;
  if (t === 'CDI') return TIPOS_DOCUMENTO_IDENTIDAD.CDI;
  if (['DNI', 'LE', 'LC', 'CI'].includes(t)) return TIPOS_DOCUMENTO_IDENTIDAD.DNI;
  if (['PAS', 'PASAPORTE', 'PASS'].includes(t)) return TIPOS_DOCUMENTO_IDENTIDAD.PASAPORTE;
  return '';
}

export const REGIMENES_IIBB = Object.freeze({
  LOCAL: 'local',
  CONVENIO_MULTILATERAL: 'convenio_multilateral',
  EXENTO: 'exento',
  SIMPLIFICADO: 'simplificado',
});

export const ETAPAS_OPORTUNIDAD = Object.freeze({
  LEAD: 'Lead',
  CALIFICADO: 'Calificado',
  PRESUPUESTO: 'Presupuesto',
  SEGUIMIENTO: 'Seguimiento',
  GANADO: 'Ganado',
  PERDIDO: 'Perdido',
});

export const MOTIVOS_PERDIDA_CRM = Object.freeze({
  PRECIO: 'Precio',
  STOCK_TALLE: 'Stock / Talle',
  DEMORA: 'Demora',
  COMPETENCIA: 'Competencia',
  SIN_RESPUESTA: 'Sin respuesta',
  OTRO: 'Otro',
});

export const CANALES_COMUNICACION = Object.freeze({
  EMAIL: 'email',
  EMAIL_FLUENTCRM: 'email_fluentcrm',
  EMAIL_MAILCHIMP: 'email_mailchimp',
  WHATSAPP: 'whatsapp',
  TELEGRAM: 'telegram',
  NOTA_INTERNA: 'nota_interna',
  MERCADOLIBRE: 'mercadolibre',
});

export const ESTADOS_OUTBOX_CRM = Object.freeze({
  QUEUED: 'Queued',
  ACCEPTED: 'Accepted',
  SUPPRESSED: 'Suppressed',
  FAILED: 'Failed',
  UNCERTAIN: 'Uncertain',
});

export const BASES_CALCULO_COMISION = Object.freeze({
  VENTA_CONFIRMADA: 'venta_confirmada',
  VENTA_COBRADA: 'venta_cobrada',
});

export const BASES_IMPONIBLE_COMISION = Object.freeze({
  NETO_SIN_IVA: 'neto_sin_iva',
  TOTAL: 'total',
  MARGEN: 'margen',
});

export const ESTADOS_COMISION = Object.freeze({
  PENDIENTE: 'Pendiente',
  APROBADA: 'Aprobada',
  LIQUIDADA: 'Liquidada',
  ANULADA: 'Anulada',
});

export const ESTADOS_PROYECTO = Object.freeze({
  PLANIFICADO: 'Planificado',
  EN_CURSO: 'En Curso',
  EN_PAUSA: 'En Pausa',
  COMPLETADO: 'Completado',
  CANCELADO: 'Cancelado',
});

export const ESTADOS_HITO = Object.freeze({
  PENDIENTE: 'Pendiente',
  COMPLETADO: 'Completado',
});

export const TIPOS_PROYECTO = Object.freeze({
  INTERNO: 'interno',
  CLIENTE: 'cliente',
  LANZAMIENTO: 'lanzamiento',
  MEJORA: 'mejora',
});

export const ESTADOS_DOCUMENTO_PROYECTO = Object.freeze({
  BORRADOR: 'Borrador',
  PUBLICADO: 'Publicado',
});

export const TIPOS_DOCUMENTO_PROYECTO = Object.freeze({
  INFORME: 'informe',
  ARTICULO: 'articulo',
  MINUTA: 'minuta',
  GUIA: 'guia',
});

export const TIPOS_FIRMA_ELECTRONICA = Object.freeze({
  INTERNA_REAUTH: 'interna_reauth',
  TRAZO_CANVAS: 'trazo_canvas',
  ENLACE_EXTERNO: 'enlace_externo',
});

export const ESTADOS_CARPETA = Object.freeze({
  ABIERTO: 'Abierto',
  EN_TRAMITE: 'En Trámite',
  ARCHIVADO: 'Archivado',
});

export const ESTADOS_CASO = Object.freeze({
  ABIERTO: 'Abierto',
  EN_ANALISIS: 'En análisis',
  EN_REPARACION: 'En reparación',
  ESPERANDO_CLIENTE: 'Esperando cliente',
  RESUELTO: 'Resuelto',
  CERRADO: 'Cerrado',
  CANCELADO: 'Cancelado',
});

export const ESTADOS_HOJA_RUTA = Object.freeze({
  BORRADOR: 'Borrador',
  CONFIRMADA: 'Confirmada',
  COMPLETADA: 'Completada',
  CANCELADA: 'Cancelada',
});

export const ESTADOS_CAMPANA_MAIL = Object.freeze({
  BORRADOR: 'Borrador',
  ENCOLADA: 'Encolada',
  ENVIADA: 'Enviada',
  CANCELADA: 'Cancelada',
});

export const ESTADOS_NOTIFICACION_SALIENTE = Object.freeze({
  PENDIENTE: 'Pendiente',
  ENVIADO: 'Enviado',
  ERROR: 'Error',
});

export const ESTADOS_ANTICIPO = Object.freeze({
  PENDIENTE: 'Pendiente',
  DESCONTADO: 'Descontado',
  CANCELADO: 'Cancelado',
});

export const ALGORITMO_SELLO = 'ed25519-sha256-v1';

export const ESTADOS_SELLO = Object.freeze({
  VIGENTE: 'Vigente',
  MODIFICADO: 'Modificado',
  REVOCADO: 'Revocado',
});

export const ENTIDADES_SELLABLES = Object.freeze({
  ORDEN_PRODUCCION: 'orden_produccion',
  OPERACION_STOCK: 'operacion_stock',
  ORDEN_ETAPA_RECEPCION: 'orden_etapa_recepcion',
  COMUNICACION_OFICIAL: 'comunicacion_oficial',
});

export const TIPOS_INDICE_ECONOMIA = Object.freeze({
  IPIM: 'ipim',
  IPC: 'ipc',
  UVA: 'uva',
  BADLAR: 'badlar',
});

export const ESTADOS_DILIGENCIA = Object.freeze({
  VIGENTE: 'Vigente',
  VENCIDO: 'Vencido',
  INCOMPLETO: 'Incompleto',
});

export const TIPOS_DILIGENCIA_ITEM = Object.freeze({
  F931: 'f931',
  ART: 'art',
  BANCARIZACION: 'bancarizacion',
  CONSTANCIA_AFIP: 'constancia_afip',
  OTRO: 'otro',
});

export const ESTADOS_DILIGENCIA_ITEM = Object.freeze({
  PENDIENTE: 'Pendiente',
  LISTO: 'Listo',
});

export const ESTADOS_COMUNICACION_OFICIAL = Object.freeze({
  ENVIADA: 'Enviada',
  ACUSADA: 'Acusada',
  VENCIDA: 'Vencida',
});

export const ESTADOS_HITO_ESCROW = Object.freeze({
  PENDIENTE: 'Pendiente',
  DEPOSITADO: 'Depositado',
  LISTO: 'Listo',
  LIBERADO: 'Liberado',
  VENCIDO: 'Vencido',
  CANCELADO: 'Cancelado',
});

export const ESTADOS_DECLARACION_TALLER = Object.freeze({
  PENDIENTE: 'Pendiente',
  CONFIRMADA: 'Confirmada',
  RECHAZADA: 'Rechazada',
});

export const ESTADOS_PLAN_PAGO = Object.freeze({
  ACTIVO: 'Activo',
  CANCELADO: 'Cancelado',
  CADUCO: 'Caduco',
});

export const ESTADOS_CUOTA_PLAN = Object.freeze({
  PENDIENTE: 'Pendiente',
  PAGADA: 'Pagada',
  VENCIDA: 'Vencida',
});

export const ESTADOS_CONTRATO_COMERCIAL = Object.freeze({
  BORRADOR: 'Borrador',
  EN_REVISION: 'En Revisión',
  PENDIENTE_FIRMA: 'Pendiente Firma',
  VIGENTE: 'Vigente',
  POR_VENCER: 'Por Vencer',
  VENCIDO: 'Vencido',
  RESCINDIDO: 'Rescindido',
});
/** Modalidades de contratación AFIP/SICOSS vigentes (Tabla T03, uso general). */
export const MODALIDADES_CONTRATACION_AFIP = Object.freeze([
  { codigo: '008', descripcion: 'Tiempo completo indeterminado / Trabajo permanente' },
  { codigo: '001', descripcion: 'Tiempo parcial indeterminado / Permanente' },
  { codigo: '021', descripcion: 'Tiempo parcial determinado (plazo fijo)' },
  { codigo: '022', descripcion: 'Tiempo completo determinado (plazo fijo)' },
  { codigo: '011', descripcion: 'Trabajo de temporada' },
  { codigo: '012', descripcion: 'Trabajo eventual' },
  { codigo: '003', descripcion: 'De aprendizaje Ley 25.013' },
  { codigo: '010', descripcion: 'Pasantía sin obra social' },
  { codigo: '027', descripcion: 'Pasantía Ley 26.427 con obra social' },
  { codigo: '014', descripcion: 'Nuevo período de prueba' },
  { codigo: '002', descripcion: 'Becarios - Residencias médicas Ley 22.127' },
  { codigo: '018', descripcion: 'Trabajador discapacitado Art. 34 Ley 24.147' },
  { codigo: '030', descripcion: 'Nuevo período de prueba discapacitado Art. 87 Ley 24.013' },
  { codigo: '031', descripcion: 'Trabajador discapacitado Art. 87 Ley 24.013' },
  { codigo: '023', descripcion: 'Personal no permanente Ley 22.248' },
  { codigo: '024', descripcion: 'Personal de la construcción Ley 22.250' },
  { codigo: '044', descripcion: 'Changa solidaria CCT 62/75' },
  { codigo: '045', descripcion: 'Personal no permanente hoteles CCT 362/03' },
  { codigo: '046', descripcion: 'Planta transitoria Adm. Pública' },
  { codigo: '047', descripcion: 'Representación gremial' },
  { codigo: '048', descripcion: 'Traslado temporario exterior / convenios bilaterales' },
  { codigo: '049', descripcion: 'Director - Empleado SA con obra social y LRT' },
  { codigo: '060', descripcion: 'Taller Protegido Especial para el Empleo Ley 26.816' },
  { codigo: '061', descripcion: 'Actor/Intérprete con obra social Ley 27.203' },
  { codigo: '062', descripcion: 'Actor/Intérprete sin obra social' },
  { codigo: '063', descripcion: 'Acciones de entrenamiento para el trabajo' },
  { codigo: '065', descripcion: 'Tiempo indeterminado / permanente discontinuo' },
  { codigo: '099', descripcion: 'LRT (directores SA, municipios y organismos)' },
  { codigo: '102', descripcion: 'Empleado de servicio eventual en usuaria' },
  { codigo: '103', descripcion: 'Retiro voluntario Decreto 263/2018' },
  { codigo: '110', descripcion: 'Trabajo permanente prestación continua Ley 26.727' },
  { codigo: '111', descripcion: 'Trabajo temporario Ley 26.727' },
  { codigo: '112', descripcion: 'Trabajo permanente discontinuo Ley 26.727' },
  { codigo: '601', descripcion: 'Plazo indeterminado tiempo completo, beneficio Dec. 551/22' },
  { codigo: '602', descripcion: 'Plazo indeterminado tiempo parcial, beneficio Dec. 551/22' },
  { codigo: '603', descripcion: 'Plazo fijo tiempo completo, beneficio Dec. 551/22' },
  { codigo: '604', descripcion: 'Plazo fijo tiempo parcial, beneficio Dec. 551/22' },
  { codigo: '605', descripcion: 'Temporada tiempo completo, beneficio Dec. 551/22' },
  { codigo: '606', descripcion: 'Temporada tiempo parcial, beneficio Dec. 551/22' },
  { codigo: '613', descripcion: 'Construcción tiempo completo, beneficio Dec. 551/22' },
  { codigo: '614', descripcion: 'Construcción tiempo parcial, beneficio Dec. 551/22' },
]);

/** Situaciones de revista AFIP/SICOSS vigentes (Tabla T03). */
export const SITUACIONES_REVISTA_AFIP = Object.freeze([
  { codigo: '01', descripcion: 'Activo' },
  { codigo: '02', descripcion: 'Bajas otras causales' },
  { codigo: '03', descripcion: 'Activo Decreto 796/97' },
  { codigo: '04', descripcion: 'Baja otras causales Decreto 796/97' },
  { codigo: '05', descripcion: 'Licencia por maternidad' },
  { codigo: '06', descripcion: 'Suspendido por otras causales' },
  { codigo: '07', descripcion: 'Baja por despido' },
  { codigo: '08', descripcion: 'Baja por despido Decreto 796/97' },
  { codigo: '09', descripcion: 'Suspendido Ley 20.744 Art. 223 bis' },
  { codigo: '10', descripcion: 'Licencia por excedencia' },
  { codigo: '11', descripcion: 'Licencia por maternidad Down' },
  { codigo: '12', descripcion: 'Licencia por vacaciones' },
  { codigo: '13', descripcion: 'Licencia sin goce de haberes' },
  { codigo: '14', descripcion: 'Reserva de puesto' },
  { codigo: '15', descripcion: 'ESE Cese transitorio de servicios' },
  { codigo: '16', descripcion: 'Personal siniestrado de terceros' },
  { codigo: '17', descripcion: 'Reingreso por disposición judicial' },
  { codigo: '20', descripcion: 'Trabajador siniestrado en nómina de ART' },
  { codigo: '21', descripcion: 'Temporada con reserva de puesto' },
  { codigo: '31', descripcion: 'Funciones en el exterior del país' },
  { codigo: '32', descripcion: 'Licencia por paternidad' },
  { codigo: '33', descripcion: 'Licencia por fuerza mayor' },
  { codigo: '00', descripcion: 'Baja por fallecimiento' },
]);

/** Parsea un monto tipeado en formato argentino o plano a número. */
export function parseMontoAr(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  let texto = String(raw ?? '').trim().replace(/[$\s]/g, '');
  if (!texto) return 0;
  const negativo = texto.startsWith('-');
  texto = texto.replace(/^[-+]/, '');
  if (texto.includes(',') && texto.includes('.')) {
    texto = texto.replace(/\./g, '').replace(',', '.');
  } else if (texto.includes(',')) {
    texto = texto.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(texto)) {
    texto = texto.replace(/\./g, '');
  }
  const valor = Number(texto);
  if (!Number.isFinite(valor)) return 0;
  return negativo ? -valor : valor;
}
