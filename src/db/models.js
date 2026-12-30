import { BASE_MODELS } from '../modules/base/models.js';
import { CONTACTOS_MODELS } from '../modules/contactos/models.js';
import { INVENTARIO_MODELS, INVENTARIO_VIEWS } from '../modules/inventario/models.js';
import { TESORERIA_MODELS } from '../modules/tesoreria/models.js';
import { COMPRAS_MODELS } from '../modules/compras/models.js';
import { VENTAS_MODELS } from '../modules/ventas/models.js';
import { MRP_MODELS } from '../modules/mrp/models.js';
import { CONTABILIDAD_MODELS } from '../modules/contabilidad/models.js';
import { AFIP_MODELS } from '../modules/afip/models.js';
import { RRHH_MODELS } from '../modules/rrhh/models.js';
import { POS_MODELS } from '../modules/pos/models.js';
import { CRM_MODELS } from '../modules/crm/models.js';
import { ETIQUETAS_MODELS } from '../modules/etiquetas/models.js';
import { WOO_MODELS } from '../modules/woocommerce/models.js';
import { MELI_MODELS } from '../modules/mercadolibre/models.js';
import { MP_MODELS } from '../modules/mercadopago/models.js';
import { PROYECTOS_MODELS } from '../modules/proyectos/models.js';
import { CASOS_MODELS } from '../modules/casos/models.js';
import { FLOTAS_MODELS } from '../modules/flotas/models.js';
import { LEGAL_MODELS } from '../modules/legal/models.js';
import { EOP_MODELS } from '../modules/eop/models.js';
import { MENSAJES_MODELS } from '../modules/mensajes/models.js';

export const MODELS = {
  ...BASE_MODELS,
  ...CONTACTOS_MODELS,
  ...INVENTARIO_MODELS,
  ...TESORERIA_MODELS,
  ...COMPRAS_MODELS,
  ...VENTAS_MODELS,
  ...MRP_MODELS,
  ...CONTABILIDAD_MODELS,
  ...AFIP_MODELS,
  ...RRHH_MODELS,
  ...POS_MODELS,
  ...CRM_MODELS,
  ...ETIQUETAS_MODELS,
  ...WOO_MODELS,
  ...MELI_MODELS,
  ...MP_MODELS,
...PROYECTOS_MODELS,
  ...CASOS_MODELS,
  ...FLOTAS_MODELS,
  ...LEGAL_MODELS,
  ...EOP_MODELS,
  ...MENSAJES_MODELS,
};

const SCOPED_BY_EMPRESA_MODELS = [
  'puntos_venta', 'punto_venta_cais', 'secuencias', 'diarios', 'ventas', 'compras',
  'ordenes_compra', 'pagos', 'cobros', 'cheques', 'chequeras', 'cartera_promesas', 'cobranza_gestiones', 'imputaciones', 'asientos',
  'cierres_ejercicio', 'cierres_mensuales', 'asientos_recurrentes', 'presupuestos_cc', 'cuentas', 'extracto_movimientos', 'flujo_proyecciones',
  'empleados', 'empleado_contratos', 'convenios_cct', 'cct_categorias', 'art_polizas', 'empleado_siniestros',
  'feriados', 'empleado_asignaciones_licencia', 'nomina_entradas_trabajo',
  'liquidaciones_sueldos', 'rrhh_anticipos', 'rrhh_vacantes', 'rrhh_postulantes', 'empleado_comunicaciones', 'empleado_fichajes', 'mensajes_internos', 'mensajes_canales', 'mensajes_canal_miembros', 'mensajes_recordatorios', 'mensajes_ediciones', 'mensajes_reacciones', 'mensajes_fijados', 'mensajes_notificaciones', 'ia_config', 'stock_rutas', 'stock_ruta_reglas', 'activos_fijos', 'operaciones_stock',
  'movimientos_stock', 'stock_quants', 'conteos_ciclicos', 'conteo_ciclico_lineas', 'stock_seriales', 'venta_linea_seriales', 'vinculos_producto_tienda', 'requerimientos', 'ordenes_produccion', 'stock_disponibilidad_diaria', 'etapa_desvios',
  'presupuestos', 'recetas', 'taller_tarifas', 'canal_costos_config', 'canal_costos_producto_config', 'tareas', 'proyectos', 'proyecto_plantillas', 'proyecto_hitos', 'proyecto_miembros', 'tarea_tiempos', 'proyecto_eventos', 'proyecto_documentos', 'documento_versiones', 'proyecto_hojas', 'proyecto_tableros', 'documento_firmas', 'documento_firma_tokens', 'carpetas', 'carpeta_accesos', 'documento_clausulas', 'documento_plantillas', 'contratos',
  'prestamos', 'prestamo_cuotas', 'carpeta_credito_items', 'bancos', 'indices_economia', 'firmante_claves', 'sellos_documento', 'op_hitos_escrow', 'taller_declaraciones', 'taller_diligencias', 'taller_diligencia_items', 'comunicaciones_oficiales',
  'caja_sesiones', 'caja_movimientos',
  'impresoras_config', 'etiqueta_plantillas', 'print_jobs',
  'crm_etapas', 'crm_oportunidades', 'crm_interacciones', 'crm_lista_espera_stock', 'crm_segmentos', 'crm_plantillas_envio',
  'crm_canales_config', 'crm_outbox',
  'comision_planes', 'comision_reglas', 'comision_movimientos',
  'suscripciones', 'suscripciones_items', 'suscripciones_ciclos',
  'woo_config', 'woo_pedidos', 'woo_productos', 'woo_clientes', 'woo_cupones', 'woo_categorias', 'woo_preventa_asignaciones', 'woo_pedido_empresas',
  'pedidos_venta', 'pedido_venta_items',
  'woo_descuentos', 'woo_metodos_envio', 'woo_metodos_pago', 'woo_sync_logs',
  'meli_config', 'meli_publicaciones', 'meli_ordenes', 'meli_sync_logs',
  'mp_config', 'mp_movimientos', 'mp_pagos', 'mp_sync_logs', 'mp_resumenes_mensuales',
  'afip_xml_logs', 'afip_comprobantes_recibidos', 'caea_periodos', 'vencimientos_fiscales', 'mail_plantillas', 'mail_firmas', 'mail_envios', 'mail_event_bindings', 'export_jobs',
  'google_drive_config', 'backup_registros', 'restore_drills', 'reportes_guardados', 'tableros_guardados', 'entidad_cambios', 'calendar_feeds', 'casos', 'mail_campanas', 'mail_entrantes', 's3_config', 'sms_envios', 'envios_programados', 'flotas_vehiculos', 'hojas_ruta', 'hoja_ruta_paradas', 'logistica_config', 'legal_sociedades', 'legal_expedientes', 'legal_documentos', 'legal_movimientos', 'legal_accesos', 'legal_dfe_registros', 'legal_intimaciones', 'legal_planes_pago', 'legal_plan_cuotas', 'legal_comunicaciones', 'legal_participaciones', 'legal_participacion_movimientos', 'legal_concursos', 'legal_creditos_concurso', 'legal_actuaciones', 'legal_borradores', 'legal_libros', 'legal_libro_asientos',
];

for (const key of SCOPED_BY_EMPRESA_MODELS) {
  const m = MODELS[key];
  if (!m) continue;
  m.scopedByEmpresa = true;
  if (!m.fields.empresa_id) {
    m.fields.empresa_id = { type: 'INTEGER', notNull: true, default: 1, references: 'empresas(id)', onDelete: 'RESTRICT' };
  }
}

const SHARED_BY_EMPRESA_MODELS = [
  'contactos', 'categorias_contactos', 'producto_plantillas', 'productos', 'categorias', 'plan_cuentas',
  'listas_precios', 'terminos_pago', 'metodos_pago', 'impuestos_config', 'ubicaciones',
  'woo_tiendas_globales', 'woo_pedidos_globales',
];

for (const key of SHARED_BY_EMPRESA_MODELS) {
  const m = MODELS[key];
  if (!m) continue;
  m.sharedByEmpresa = true;
  if (!m.fields.empresa_id) {
    m.fields.empresa_id = { type: 'INTEGER', references: 'empresas(id)', onDelete: 'SET NULL' };
  }
}

export const VIEWS = INVENTARIO_VIEWS;
