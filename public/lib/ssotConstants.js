/**
 * Constantes SSOT (Single Source of Truth) compartidas entre Backend y Frontend.
 * Módulo puro ES sin dependencias de Node.js.
 */

export const PASSWORD_MIN_LENGTH = 8;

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

export const ESTADOS_PEDIDO = Object.freeze({
  SOLICITADO: 'Solicitado',
  BORRADOR: 'Borrador',
  CONFIRMADO: 'Confirmado',
  EN_PRODUCCION: 'En Producción',
  ENTREGA_PARCIAL: 'Entrega Parcial',
  ENTREGADO: 'Entregado',
  CANCELADO: 'Cancelado',
});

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

export const ESTADOS_PAGO_MP = Object.freeze({
  APROBADO: 'approved',
  PENDIENTE: 'pending',
  EN_REVISION: 'in_process',
  RECHAZADO: 'rejected',
  CANCELADO: 'cancelled',
  DEVUELTO: 'refunded',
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
  LICENCIA_MATERNIDAD: 'Licencia Maternidad',
  PERMISO_ESPECIAL: 'Permiso Especial',
  OTRO: 'Otro',
});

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

export const TIPOS_DOCUMENTO_IDENTIDAD = Object.freeze({
  CUIT: 'CUIT',
  CUIL: 'CUIL',
  DNI: 'DNI',
  CDI: 'CDI',
  PASAPORTE: 'Pasaporte',
  OTRO: 'Otro',
});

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
  EMAIL_FLUENTCRM: 'email_fluentcrm',
  EMAIL_MAILCHIMP: 'email_mailchimp',
  WHATSAPP: 'whatsapp',
  TELEGRAM: 'telegram',
  NOTA_INTERNA: 'nota_interna',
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

export const ESTADOS_CONTRATO_COMERCIAL = Object.freeze({
  BORRADOR: 'Borrador',
  EN_REVISION: 'En Revisión',
  PENDIENTE_FIRMA: 'Pendiente Firma',
  VIGENTE: 'Vigente',
  POR_VENCER: 'Por Vencer',
  VENCIDO: 'Vencido',
  RESCINDIDO: 'Rescindido',
});