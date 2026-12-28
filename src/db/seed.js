import { BaseRepository } from '../core/BaseRepository.js';
import { MODELS } from './models.js';
import { JURISDICCIONES_AR } from '../../public/lib/jurisdicciones.js';
import { PLAN_CUENTAS_TEMPLATES } from '../modules/contabilidad/services/planCuentasTemplates.js';
import { COMPROBANTES_AR } from '../modules/afip/services/fiscalRules.js';

const DEFAULT_UNITS = [
  { nombre: 'g', grupo: 'Masa', factor: 1 },
  { nombre: 'kg', grupo: 'Masa', factor: 1000 },
  { nombre: 'mm', grupo: 'Longitud', factor: 1 },
  { nombre: 'cm', grupo: 'Longitud', factor: 10 },
  { nombre: 'metros', grupo: 'Longitud', factor: 1000 },
  { nombre: 'cm3', grupo: 'Volumen', factor: 1 },
  { nombre: 'litros', grupo: 'Volumen', factor: 1000 },
  { nombre: 'cm2', grupo: 'Superficie', factor: 1 },
  { nombre: 'm2', grupo: 'Superficie', factor: 10000 },
  { nombre: 'unidades', grupo: 'Cantidad', factor: 1 },
  { nombre: 'pares', grupo: 'Cantidad', factor: 2 },
  { nombre: 'docenas', grupo: 'Cantidad', factor: 12 },
  { nombre: 'centenas', grupo: 'Cantidad', factor: 100 },
  { nombre: 'millares', grupo: 'Cantidad', factor: 1000 },
  { nombre: 'planchas', grupo: 'Cantidad', factor: 1 },
];

const DEFAULT_CATEGORIES = [
  { nombre: 'Mano de obra' },
  { nombre: 'Bases' },
  { nombre: 'Plantillas' },
  { nombre: 'Cueros' },
  { nombre: 'Otros insumos' },
  { nombre: 'Packaging' },
  { nombre: 'Productos terminados' },
];

const DEFAULT_ETAPAS = [
  { nombre: 'Cortado', orden: 1, dias_estimados: 3 },
  { nombre: 'Aparado', orden: 2, dias_estimados: 5 },
  { nombre: 'Costura', orden: 3, dias_estimados: 1 },
  { nombre: 'Armado', orden: 4, dias_estimados: 3 },
  { nombre: 'Terminación', orden: 5, dias_estimados: 2 },
];

const DEFAULT_BANCOS = [
  { codigo: 'nacion', nombre: 'Banco de la Nación Argentina' },
  { codigo: 'provincia', nombre: 'Banco de la Provincia de Buenos Aires' },
  { codigo: 'ciudad', nombre: 'Banco de la Ciudad de Buenos Aires' },
  { codigo: 'cordoba', nombre: 'Banco de Córdoba' },
  { codigo: 'santa-fe', nombre: 'Banco de Santa Fe' },
  { codigo: 'galicia', nombre: 'Banco Galicia' },
  { codigo: 'bbva', nombre: 'BBVA Argentina' },
  { codigo: 'santander', nombre: 'Santander Argentina' },
  { codigo: 'macro', nombre: 'Banco Macro' },
  { codigo: 'credicoop', nombre: 'Banco Credicoop' },
  { codigo: 'supervielle', nombre: 'Banco Supervielle' },
  { codigo: 'patagonia', nombre: 'Banco Patagonia' },
  { codigo: 'hsbc', nombre: 'HSBC Argentina' },
  { codigo: 'icbc', nombre: 'ICBC Argentina' },
  { codigo: 'itau', nombre: 'Itaú Argentina' },
  { codigo: 'comafi', nombre: 'Banco Comafi' },
  { codigo: 'bice', nombre: 'BICE' },
  { codigo: 'pampa', nombre: 'Banco de La Pampa' },
];

const DEFAULT_CUENTAS = [
  { nombre: 'Caja Efectivo', tipo: 'efectivo', moneda: 'ARS', saldo_inicial: 0, saldo_actual: 0 },
  { nombre: 'Banco Principal', tipo: 'banco', moneda: 'ARS', saldo_inicial: 0, saldo_actual: 0 },
];

const DEFAULT_PUNTOS_VENTA = [
  { numero: 1, nombre: 'Casa Central', es_default: 1, activo: 1 },
];

const DEFAULT_SECUENCIAS = [
  { codigo: 'compra', nombre: 'Facturas de Compra Internas', dominio: 'compras', prefijo: 'CCI', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 0, activo: 1 },
  { codigo: 'nc_compra', nombre: 'Notas de Crédito Compra Internas', dominio: 'compras', prefijo: 'CNC', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 0, activo: 1 },
  { codigo: 'nd_compra', nombre: 'Notas de Débito Compra Internas', dominio: 'compras', prefijo: 'CND', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 0, activo: 1 },
  { codigo: 'orden_compra', nombre: 'Órdenes de Compra', dominio: 'compras', prefijo: 'OC-', sufijo: '', padding: 6, siguiente_numero: 1, usa_punto_venta: 0, formato_anio: 1, activo: 1 },
  { codigo: 'venta', nombre: 'Facturas de Venta A', dominio: 'ventas', prefijo: 'FA', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 1, activo: 1 },
  { codigo: 'venta_b', nombre: 'Facturas de Venta B', dominio: 'ventas', prefijo: 'FB', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 1, activo: 1 },
  { codigo: 'venta_c', nombre: 'Facturas de Venta C', dominio: 'ventas', prefijo: 'FC', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 1, activo: 1 },
  { codigo: 'venta_x', nombre: 'Facturas de Venta X (Internas)', dominio: 'ventas', prefijo: 'FX', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 0, activo: 1 },
  { codigo: 'nc_venta', nombre: 'Notas de Crédito Venta A', dominio: 'ventas', prefijo: 'NCA', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 1, activo: 1 },
  { codigo: 'nc_venta_b', nombre: 'Notas de Crédito Venta B', dominio: 'ventas', prefijo: 'NCB', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 1, activo: 1 },
  { codigo: 'nc_venta_c', nombre: 'Notas de Crédito Venta C', dominio: 'ventas', prefijo: 'NCC', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 1, activo: 1 },
  { codigo: 'nc_venta_x', nombre: 'Notas de Crédito Venta X (Internas)', dominio: 'ventas', prefijo: 'NCX', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 0, activo: 1 },
  { codigo: 'nd_venta', nombre: 'Notas de Débito Venta A', dominio: 'ventas', prefijo: 'NDA', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 1, activo: 1 },
  { codigo: 'nd_venta_b', nombre: 'Notas de Débito Venta B', dominio: 'ventas', prefijo: 'NDB', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 1, activo: 1 },
  { codigo: 'nd_venta_c', nombre: 'Notas de Débito Venta C', dominio: 'ventas', prefijo: 'NDC', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 1, activo: 1 },
  { codigo: 'nd_venta_x', nombre: 'Notas de Débito Venta X (Internas)', dominio: 'ventas', prefijo: 'NDX', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 0, activo: 1 },
  { codigo: 'remito_fiscal', nombre: 'Remitos Fiscales R', dominio: 'inventario', prefijo: 'REM', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 1, activo: 1 },
  { codigo: 'operacion_stock', nombre: 'Operaciones de Stock', dominio: 'inventario', prefijo: 'STK-', sufijo: '', padding: 5, siguiente_numero: 1, usa_punto_venta: 0, activo: 1 },
  { codigo: 'orden', nombre: 'Órdenes de Producción', dominio: 'produccion', prefijo: 'OP-', sufijo: '', padding: 5, siguiente_numero: 1, usa_punto_venta: 0, formato_anio: 1, activo: 1 },
  { codigo: 'requerimiento', nombre: 'Requerimientos de Producción', dominio: 'produccion', prefijo: 'REQ-', sufijo: '', padding: 6, siguiente_numero: 1, usa_punto_venta: 0, formato_anio: 1, activo: 1 },
  { codigo: 'pago', nombre: 'Órdenes de Pago', dominio: 'tesoreria', prefijo: 'OP', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 0, activo: 1 },
  { codigo: 'cobro', nombre: 'Recibos de Cobro', dominio: 'tesoreria', prefijo: 'RC', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 0, activo: 1 },
  { codigo: 'retencion', nombre: 'Certificados de Retención', dominio: 'tesoreria', prefijo: 'RET-', sufijo: '', padding: 8, siguiente_numero: 1, usa_punto_venta: 0, activo: 1 },
  { codigo: 'asiento', nombre: 'Asientos Contables', dominio: 'contabilidad', prefijo: 'ASI-', sufijo: '', padding: 6, siguiente_numero: 1, usa_punto_venta: 0, activo: 1 },
  { codigo: 'legajo', nombre: 'Legajos de Empleados', dominio: 'rrhh', prefijo: 'LEG-', sufijo: '', padding: 3, siguiente_numero: 1, usa_punto_venta: 0, activo: 1 },
];

const DEFAULT_IMPUESTOS = [
  { nombre: 'IVA 21%', codigo: 'IVA-21', tipo: 'iva', aplica_a: 'ambos', alicuota_defecto: 21.0, base_calculo: 'neto' },
  { nombre: 'IVA 10.5%', codigo: 'IVA-10.5', tipo: 'iva', aplica_a: 'ambos', alicuota_defecto: 10.5, base_calculo: 'neto' },
  { nombre: 'IVA 27%', codigo: 'IVA-27', tipo: 'iva', aplica_a: 'ambos', alicuota_defecto: 27.0, base_calculo: 'neto' },
  { nombre: 'IVA 0% / Exento', codigo: 'IVA-0', tipo: 'iva', aplica_a: 'ambos', alicuota_defecto: 0, base_calculo: 'neto' },
  { nombre: 'Percepción IIBB Buenos Aires', codigo: 'PERC-IIBB-ARBA', tipo: 'percepcion', aplica_a: 'ambos', alicuota_defecto: 3.0, base_calculo: 'neto', jurisdiccion_codigo: '902', codigo_regimen: 'IIBB' },
  { nombre: 'Percepción IIBB Ciudad Autónoma de Buenos Aires', codigo: 'PERC-IIBB-CABA', tipo: 'percepcion', aplica_a: 'ambos', alicuota_defecto: 2.5, base_calculo: 'neto', jurisdiccion_codigo: '901', codigo_regimen: 'IIBB' },
  { nombre: 'Percepción IVA', codigo: 'PERC-IVA', tipo: 'percepcion', aplica_a: 'compras', alicuota_defecto: 3.0, base_calculo: 'neto', jurisdiccion_codigo: '', codigo_regimen: '493' },
  { nombre: 'Retención Ganancias', codigo: 'RET-GAN', tipo: 'retencion', aplica_a: 'ambos', alicuota_defecto: 2.0, base_calculo: 'neto', jurisdiccion_codigo: '', codigo_regimen: '78' },
  { nombre: 'Retención IIBB Buenos Aires', codigo: 'RET-IIBB-ARBA', tipo: 'retencion', aplica_a: 'ambos', alicuota_defecto: 1.5, base_calculo: 'neto', jurisdiccion_codigo: '902', codigo_regimen: 'IIBB' },
  { nombre: 'Retención IIBB Ciudad Autónoma de Buenos Aires', codigo: 'RET-IIBB-CABA', tipo: 'retencion', aplica_a: 'ambos', alicuota_defecto: 1.5, base_calculo: 'neto', jurisdiccion_codigo: '901', codigo_regimen: 'IIBB' },
  { nombre: 'Impuesto Interno / Otro', codigo: 'OTRO-IMP', tipo: 'otro', aplica_a: 'ambos', alicuota_defecto: 0, base_calculo: 'neto', jurisdiccion_codigo: '', codigo_regimen: '' },
];

const PERCEPCIONES_IIBB_POR_JURISDICCION = JURISDICCIONES_AR
  .filter(j => !['901', '902'].includes(j.codigo))
  .map(j => ({
    nombre: `Percepción IIBB ${j.nombre}`,
    codigo: `PERC-IIBB-${j.letra}`,
    tipo: 'percepcion',
    aplica_a: 'ambos',
    alicuota_defecto: 0,
    base_calculo: 'neto',
    jurisdiccion_codigo: j.codigo,
    codigo_regimen: 'IIBB',
  }));

const RETENCIONES_IIBB_POR_JURISDICCION = JURISDICCIONES_AR
  .filter(j => !['901', '902'].includes(j.codigo))
  .map(j => ({
    nombre: `Retención IIBB ${j.nombre}`,
    codigo: `RET-IIBB-${j.letra}`,
    tipo: 'retencion',
    aplica_a: 'ambos',
    alicuota_defecto: 0,
    base_calculo: 'neto',
    jurisdiccion_codigo: j.codigo,
    codigo_regimen: 'IIBB',
  }));

const DEFAULT_UBICACIONES = [
  { codigo: 'DEP-CENTRAL', nombre: 'Depósito Central', tipo: 'interna', es_default: 1, activa: 1 },
  { codigo: 'TALLER-EXT', nombre: 'En Taller / Proceso', tipo: 'interna', es_default: 0, activa: 1 },
  { codigo: 'PROD-TERM', nombre: 'Producto Terminado', tipo: 'interna', es_default: 0, activa: 1 },
  { codigo: 'VIRT-PROV', nombre: 'Proveedores (Virtual)', tipo: 'virtual', es_default: 0, activa: 1 },
  { codigo: 'VIRT-CLI', nombre: 'Clientes (Virtual)', tipo: 'virtual', es_default: 0, activa: 1 },
  { codigo: 'VIRT-PROD', nombre: 'Producción / Consumo (Virtual)', tipo: 'virtual', es_default: 0, activa: 1 },
  { codigo: 'VIRT-AJUSTE', nombre: 'Ajustes de Inventario (Virtual)', tipo: 'virtual', es_default: 0, activa: 1 },
];

const DEFAULT_GRUPOS = [
  {
    nombre: 'Administrador',
    descripcion: 'Acceso total al sistema, configuración y gestión de usuarios',
    permisos_json: JSON.stringify(['*']),
    es_admin: 1,
  },
  {
    nombre: 'Administración',
    descripcion: 'Operación completa del negocio sin gestión de usuarios ni privilegios de administrador',
    permisos_json: JSON.stringify([
      'produccion.ver', 'produccion.editar', 'produccion.taller',
      'inventario.ver', 'inventario.editar', 'inventario.ajustar',
      'contactos.ver', 'contactos.editar',
      'compras.ver', 'compras.editar', 'compras.anular',
      'ventas.ver', 'ventas.editar', 'ventas.anular',
      'comisiones.liquidar',
      'casos.ver', 'casos.editar',
      'flotas.ver', 'flotas.editar',
      'legal.ver', 'legal.editar', 'legal.privado',
      'tesoreria.ver', 'tesoreria.editar', 'tesoreria.cobrar', 'tesoreria.pagar',
      'contabilidad.ver', 'contabilidad.editar', 'contabilidad.cerrar',
      'rrhh.ver', 'rrhh.editar', 'rrhh.liquidar',
      'proyectos.ver', 'proyectos.editar', 'proyectos.informes',
      'sistema.config', 'sistema.importar', 'sistema.mail',
      'canales.config', 'fiscal.config',
    ]),
    es_admin: 0,
  },
  {
    nombre: 'Operaciones',
    descripcion: 'Producción, inventario, compras, ventas y contactos',
    permisos_json: JSON.stringify([
      'produccion.ver', 'produccion.editar',
      'inventario.ver', 'inventario.editar', 'inventario.ajustar',
      'contactos.ver', 'contactos.editar',
      'compras.ver', 'compras.editar', 'compras.anular',
      'ventas.ver', 'ventas.editar', 'ventas.anular',
      'comisiones.liquidar',
      'tesoreria.ver', 'tesoreria.cobrar',
      'casos.ver', 'casos.editar', 'flotas.ver', 'flotas.editar',
    ]),
    es_admin: 0,
  },
  {
    nombre: 'Vendedor',
    descripcion: 'Ventas de mostrador, presupuestos y cobro al cliente (no anula ni liquida comisiones)',
    permisos_json: JSON.stringify(['ventas.ver', 'ventas.editar', 'contactos.ver', 'inventario.ver', 'tesoreria.ver', 'tesoreria.cobrar', 'casos.ver']),
    es_admin: 0,
  },
  {
    nombre: 'Depósito',
    descripcion: 'Stock, recepciones, remitos y ajustes (sin precios de venta)',
    permisos_json: JSON.stringify(['inventario.ver', 'inventario.editar', 'inventario.ajustar', 'produccion.ver', 'contactos.ver', 'flotas.ver']),
    es_admin: 0,
  },
  {
    nombre: 'Tesorería',
    descripcion: 'Cajas, bancos, cobros, pagos y cheques',
    permisos_json: JSON.stringify(['tesoreria.ver', 'tesoreria.editar', 'tesoreria.cobrar', 'tesoreria.pagar', 'ventas.ver', 'compras.ver', 'contactos.ver', 'contabilidad.ver', 'comisiones.liquidar']),
    es_admin: 0,
  },
  {
    nombre: 'Contador',
    descripcion: 'Contabilidad, impuestos y cierre de ejercicio (sin RRHH editable)',
    permisos_json: JSON.stringify(['contabilidad.ver', 'contabilidad.editar', 'contabilidad.cerrar', 'tesoreria.ver', 'compras.ver', 'ventas.ver', 'contactos.ver', 'rrhh.ver']),
    es_admin: 0,
  },
  {
    nombre: 'RRHH',
    descripcion: 'Legajos, licencias y liquidación de sueldos',
    permisos_json: JSON.stringify(['rrhh.ver', 'rrhh.editar', 'rrhh.liquidar', 'proyectos.ver']),
    es_admin: 0,
  },
  {
    nombre: 'Proyectos',
    descripcion: 'Proyectos, tareas, horas e informes',
    permisos_json: JSON.stringify(['proyectos.ver', 'proyectos.editar', 'proyectos.informes', 'contactos.ver']),
    es_admin: 0,
  },
  {
    nombre: 'Cliente (Portal)',
    descripcion: 'Sin acceso al sistema interno: solo Mi portal (documentos, datos y cuenta corriente propios)',
    permisos_json: JSON.stringify(['portal.acceder']),
    es_admin: 0,
  },
  {
    nombre: 'Proveedor (Portal)',
    descripcion: 'Sin acceso al sistema interno: solo Mi portal (compras, datos y cuenta corriente propios)',
    permisos_json: JSON.stringify(['portal.acceder']),
    es_admin: 0,
  },
  {
    nombre: 'Empleado (Portal)',
    descripcion: 'Sin acceso al sistema interno: solo Mi portal (datos, legajo, recibos, licencias y tareas propias)',
    permisos_json: JSON.stringify(['portal.acceder']),
    es_admin: 0,
  },
];

const DEFAULT_NOMINA_CONCEPTOS = [
  { codigo_interno: 'BASICO', descripcion: 'Sueldo Básico', tipo: 'remunerativo', codigo_afip_lsd: '110000', formula_tipo: 'porcentaje_basico', valor_default: 100, aporta_sipa: 1, aporta_inssjp: 1, aporta_os: 1, aporta_fsr: 1, aporta_lrt: 1, base_sac: 1, activo: 1 },
  { codigo_interno: 'ANTIGUEDAD', descripcion: 'Adicional Antigüedad', tipo: 'remunerativo', codigo_afip_lsd: '120000', formula_tipo: 'porcentaje_basico', valor_default: 1, aporta_sipa: 1, aporta_inssjp: 1, aporta_os: 1, aporta_fsr: 1, aporta_lrt: 1, base_sac: 1, activo: 1 },
  { codigo_interno: 'PRESENTISMO', descripcion: 'Adicional Presentismo', tipo: 'remunerativo', codigo_afip_lsd: '130000', formula_tipo: 'porcentaje_basico', valor_default: 8.33, aporta_sipa: 1, aporta_inssjp: 1, aporta_os: 1, aporta_fsr: 1, aporta_lrt: 1, base_sac: 1, activo: 1 },
  { codigo_interno: 'SAC', descripcion: 'Sueldo Anual Complementario (SAC)', tipo: 'remunerativo', codigo_afip_lsd: '510000', formula_tipo: 'manual', valor_default: 0, aporta_sipa: 1, aporta_inssjp: 1, aporta_os: 1, aporta_fsr: 1, aporta_lrt: 1, base_sac: 0, activo: 1 },
  { codigo_interno: 'VACACIONES', descripcion: 'Licencia Anual / Vacaciones', tipo: 'remunerativo', codigo_afip_lsd: '520000', formula_tipo: 'manual', valor_default: 0, aporta_sipa: 1, aporta_inssjp: 1, aporta_os: 1, aporta_fsr: 1, aporta_lrt: 1, base_sac: 1, activo: 1 },
  { codigo_interno: 'NO_REM', descripcion: 'Suma No Remunerativa', tipo: 'no_remunerativo', codigo_afip_lsd: '550000', formula_tipo: 'manual', valor_default: 0, aporta_sipa: 0, aporta_inssjp: 0, aporta_os: 1, aporta_fsr: 0, aporta_lrt: 1, base_sac: 0, activo: 1 },
  { codigo_interno: 'JUBILACION', descripcion: 'Jubilación Ley 24.241 (11%)', tipo: 'descuento_retencion', codigo_afip_lsd: '810001', formula_tipo: 'porcentaje_remunerativo', valor_default: 11, aporta_sipa: 0, aporta_inssjp: 0, aporta_os: 0, aporta_fsr: 0, aporta_lrt: 0, base_sac: 0, activo: 1 },
  { codigo_interno: 'PAMI', descripcion: 'Ley 19.032 / PAMI (3%)', tipo: 'descuento_retencion', codigo_afip_lsd: '810002', formula_tipo: 'porcentaje_remunerativo', valor_default: 3, aporta_sipa: 0, aporta_inssjp: 0, aporta_os: 0, aporta_fsr: 0, aporta_lrt: 0, base_sac: 0, activo: 1 },
  { codigo_interno: 'OBRA_SOCIAL', descripcion: 'Obra Social (3%)', tipo: 'descuento_retencion', codigo_afip_lsd: '810003', formula_tipo: 'porcentaje_remunerativo', valor_default: 3, aporta_sipa: 0, aporta_inssjp: 0, aporta_os: 0, aporta_fsr: 0, aporta_lrt: 0, base_sac: 0, activo: 1 },
  { codigo_interno: 'SINDICATO', descripcion: 'Cuota Sindical (2%)', tipo: 'descuento_retencion', codigo_afip_lsd: '810004', formula_tipo: 'porcentaje_remunerativo', valor_default: 2, aporta_sipa: 0, aporta_inssjp: 0, aporta_os: 0, aporta_fsr: 0, aporta_lrt: 0, base_sac: 0, activo: 1 },
  { codigo_interno: 'CONTRIB_SIPA', descripcion: 'Contribución Patronal SIPA / INSSJP / FNE (18%)', tipo: 'contribucion_patronal', codigo_afip_lsd: '820001', formula_tipo: 'porcentaje_remunerativo', valor_default: 18, aporta_sipa: 0, aporta_inssjp: 0, aporta_os: 0, aporta_fsr: 0, aporta_lrt: 0, base_sac: 0, activo: 1 },
  { codigo_interno: 'CONTRIB_OS', descripcion: 'Contribución Patronal Obra Social (6%)', tipo: 'contribucion_patronal', codigo_afip_lsd: '820002', formula_tipo: 'porcentaje_remunerativo', valor_default: 6, aporta_sipa: 0, aporta_inssjp: 0, aporta_os: 0, aporta_fsr: 0, aporta_lrt: 0, base_sac: 0, activo: 1 },
  { codigo_interno: 'CONTRIB_ART', descripcion: 'ART / LRT', tipo: 'contribucion_patronal', codigo_afip_lsd: '820003', formula_tipo: 'manual', valor_default: 0, aporta_sipa: 0, aporta_inssjp: 0, aporta_os: 0, aporta_fsr: 0, aporta_lrt: 0, base_sac: 0, activo: 1 },
  { codigo_interno: 'CONTRIB_SCVO', descripcion: 'Seguro Colectivo de Vida Obligatorio (SCVO)', tipo: 'contribucion_patronal', codigo_afip_lsd: '820004', formula_tipo: 'manual', valor_default: 0, aporta_sipa: 0, aporta_inssjp: 0, aporta_os: 0, aporta_fsr: 0, aporta_lrt: 0, base_sac: 0, activo: 1 },
];

function seedIfEmpty(repo, rows) {
  if (repo.query().count() > 0) return;
  for (const row of rows) {
    repo.validate(row);
    repo.create(row);
  }
}

function seedMissingByKey(repo, key, rows) {
  for (const row of rows) {
    if (repo.query().where(key, row[key]).count() === 0) {
      repo.validate(row);
      repo.create(row);
    }
  }
}

/**
 * Datos obligatorios de sistema (idempotentes, sin sobrescribir ediciones del usuario
 * y sin saldos ni stock iniciales directos).
 */
export function seedBase(db) {
  const repoFor = (model) => new BaseRepository({ model, db });
  const txRepo = repoFor(MODELS.empresa_config);

  txRepo.transaction(() => {
    // 1. Tablas independientes (orden topológico)
    const umdRepo = repoFor(MODELS.unidades_medida);
    seedMissingByKey(umdRepo, 'nombre', DEFAULT_UNITS);
    for (const uName of ['unidades', 'pares', 'docenas', 'centenas', 'millares', 'planchas']) {
      const row = umdRepo.query().where('nombre', uName).first();
      if (row && row.grupo !== 'Cantidad') umdRepo.update(row.id, { grupo: 'Cantidad' });
    }
    const dupUnidad = umdRepo.query().where('nombre', 'unidad').first();
    const hasUnidades = umdRepo.query().where('nombre', 'unidades').first();
    if (dupUnidad && hasUnidades) umdRepo.delete(dupUnidad.id);
    seedMissingByKey(repoFor(MODELS.categorias), 'nombre', DEFAULT_CATEGORIES);
    seedMissingByKey(repoFor(MODELS.bancos), 'codigo', DEFAULT_BANCOS);
    seedIfEmpty(repoFor(MODELS.etapas_config), DEFAULT_ETAPAS);

    if (txRepo.query().where('id', 1).count() === 0) {
      txRepo.query().insert({ id: 1 });
    }
    const empRepo = repoFor(MODELS.empresas);
    if (empRepo.query().where('id', 1).count() === 0) {
      empRepo.query().insert({ id: 1, activa: 1 });
    }

    seedIfEmpty(repoFor(MODELS.cuentas), DEFAULT_CUENTAS);
    seedIfEmpty(repoFor(MODELS.puntos_venta), DEFAULT_PUNTOS_VENTA);
    const tiposComprobanteRows = COMPROBANTES_AR.map((c, idx) => ({
      code: c.code,
      codigo_afip: c.codigo_afip || '',
      nombre: c.nombre || c.label,
      label: c.label,
      clase: c.clase,
      caracter: c.caracter,
      letra: c.letra,
      grupo: c.group || 'Facturas Fiscales',
      prefijo: c.prefijo || c.code.replace(/-/g, ''),
      usa_ventas: c.usa_ventas ?? 1,
      usa_compras: c.usa_compras ?? 1,
      activo: c.activo ?? 1,
      orden: c.orden ?? ((idx + 1) * 10),
    }));
    seedMissingByKey(repoFor(MODELS.tipos_comprobante), 'code', tiposComprobanteRows);
    const cbteSecuencias = tiposComprobanteRows.map(tc => ({
      codigo: `cbte:${tc.code}`,
      nombre: `Comprobante ${tc.label}`,
      dominio: tc.usa_ventas ? 'ventas' : 'compras',
      prefijo: tc.prefijo,
      sufijo: '',
      padding: 8,
      siguiente_numero: 1,
      usa_punto_venta: tc.caracter === 'interno' ? 0 : 1,
      tipo_comprobante_code: tc.code,
      activo: tc.activo ?? 1,
    }));
    seedMissingByKey(repoFor(MODELS.secuencias), 'codigo', [...DEFAULT_SECUENCIAS, ...cbteSecuencias]);

    const planCuentasBase = (PLAN_CUENTAS_TEMPLATES.ri_pyme?.cuentas || []).map(c => ({ ...c, activo: 1 }));
    const planRepo = repoFor(MODELS.plan_cuentas);
    seedMissingByKey(planRepo, 'codigo', planCuentasBase);
    const legacyPlanNames = [
      ['1.1.03', 'Deudores por Ventas (Clientes)', 'Deudores por Ventas'],
      ['1.1.06', 'Bienes de Cambio (Inventario)', 'Bienes de Cambio'],
      ['1.1.07', 'Valores a Depositar (Cheques de Terceros)', 'Valores a Depositar'],
      ['1.2.01', 'Bienes de Uso (Maquinaria y Equipos)', 'Bienes de Uso'],
      ['2.1.05', 'IVA a Pagar (Posición Mensual)', 'IVA a Pagar'],
      ['5.2.01', 'Servicios Públicos (Luz, Agua, Gas, Internet)', 'Servicios Públicos'],
    ];
    for (const [codigo, oldName, newName] of legacyPlanNames) {
      const ex = planRepo.query().select('id, nombre').where('codigo', codigo).get();
      if (ex && ex.nombre === oldName) planRepo.update(ex.id, { nombre: newName });
    }

    const jurRepo = repoFor(MODELS.jurisdicciones);
    const defaultJurisdicciones = JURISDICCIONES_AR.map(j => ({ ...j, activo: 1 }));
    seedMissingByKey(jurRepo, 'codigo', defaultJurisdicciones);
    for (const j of defaultJurisdicciones) {
      const ex = jurRepo.query().select('id, letra').where('codigo', j.codigo).get();
      if (ex && !ex.letra && j.letra) jurRepo.update(ex.id, { letra: j.letra });
    }

    const impRepo = repoFor(MODELS.impuestos_config);
    seedMissingByKey(impRepo, 'codigo', [...DEFAULT_IMPUESTOS, ...PERCEPCIONES_IIBB_POR_JURISDICCION, ...RETENCIONES_IIBB_POR_JURISDICCION]);
    const renombresImpuestos = [
      ['PERC-IIBB-CABA', 'Percepción IIBB Ciudad Autónoma de Buenos Aires'],
      ['PERC-IIBB-ARBA', 'Percepción IIBB Buenos Aires'],
      ['RET-IIBB-CABA', 'Retención IIBB Ciudad Autónoma de Buenos Aires'],
      ['RET-IIBB-ARBA', 'Retención IIBB Buenos Aires'],
    ];
    for (const [codigo, nombreNuevo] of renombresImpuestos) {
      const ex = impRepo.query().select('id, nombre, codigo_regimen').where('codigo', codigo).get();
      if (!ex) continue;
      const patch = {};
      if (/AGIP|ARBA/i.test(ex.nombre || '')) patch.nombre = nombreNuevo;
      if (['901', '902'].includes(String(ex.codigo_regimen || ''))) patch.codigo_regimen = 'IIBB';
      if (Object.keys(patch).length) impRepo.update(ex.id, patch);
    }
    const nombresCategoriasContacto = [...new Set(
      repoFor(MODELS.contactos).query().select('categoria').all()
        .map(c => String(c.categoria || '').trim())
        .filter(Boolean),
    )];
    if (nombresCategoriasContacto.length) {
      seedMissingByKey(
        repoFor(MODELS.categorias_contactos),
        'nombre',
        nombresCategoriasContacto.map(nombre => ({ nombre, descripcion: '', activo: 1 })),
      );
    }
    seedMissingByKey(repoFor(MODELS.ubicaciones), 'codigo', DEFAULT_UBICACIONES);
    const gruposRepo = repoFor(MODELS.grupos);
    seedMissingByKey(gruposRepo, 'nombre', DEFAULT_GRUPOS);
    for (const grupo of gruposRepo.query().all()) {
      let permisos = [];
      try { permisos = JSON.parse(grupo.permisos_json || '[]'); } catch { continue; }
      if (!Array.isArray(permisos) || permisos.includes('*')) continue;
      const nuevos = [...permisos];
      if (nuevos.includes('produccion.ver') && !nuevos.includes('inventario.ver')) nuevos.push('inventario.ver');
      if (nuevos.includes('produccion.editar') && !nuevos.includes('inventario.editar')) nuevos.push('inventario.editar');
      if (nuevos.length !== permisos.length) gruposRepo.update(grupo.id, { permisos_json: JSON.stringify(nuevos) });
    }
    seedMissingByKey(repoFor(MODELS.mail_plantillas), 'nombre', [
      {
        nombre: 'Recuperación de contraseña',
        categoria: 'cuenta',
        asunto: 'Recuperación de contraseña · Vagnora ERP',
        cuerpo_html: '<p>Hola <strong>{{usuario.nombre}}</strong>,</p><p>Ingresá al siguiente enlace para restablecer tu contraseña (válido por 30 minutos):</p><p><a href="{{enlace_recupero}}">{{enlace_recupero}}</a></p>',
        cuerpo_texto: 'Hola {{usuario.nombre}},\n\nIngresá al siguiente enlace para restablecer tu contraseña (válido por 30 minutos):\n{{enlace_recupero}}\n',
        variables_json: JSON.stringify(['usuario.nombre', 'enlace_recupero']),
        activo: 1,
      },
      {
        nombre: 'Contraseña restablecida',
        categoria: 'cuenta',
        asunto: 'Tu contraseña fue restablecida · Vagnora ERP',
        cuerpo_html: '<p>Hola <strong>{{usuario.nombre}}</strong>,</p><p>Un administrador restableció la contraseña de tu usuario <strong>{{usuario.username}}</strong> en Vagnora ERP y se cerraron tus sesiones abiertas.</p><p>Si no lo reconocés, contactá a tu administrador de inmediato.</p>',
        cuerpo_texto: 'Hola {{usuario.nombre}},\n\nUn administrador restableció la contraseña de tu usuario {{usuario.username}} en Vagnora ERP y se cerraron tus sesiones abiertas.\nSi no lo reconocés, contactá a tu administrador de inmediato.\n',
        variables_json: JSON.stringify(['usuario.nombre', 'usuario.username']),
        activo: 1,
      },
      {
        nombre: 'Documento compartido por portal',
        categoria: 'portal',
        asunto: 'Tu documento — {{titulo_documento}}',
        cuerpo_html: '<p>Podés ver y descargar tu documento desde el siguiente enlace:</p><p><a href="{{enlace}}">{{enlace}}</a></p><p>El enlace vence el {{vencimiento}}.</p>',
        cuerpo_texto: 'Podés ver y descargar tu documento desde el siguiente enlace:\n{{enlace}}\n\nEl enlace vence el {{vencimiento}}.\n',
        variables_json: JSON.stringify(['titulo_documento', 'enlace', 'vencimiento']),
        activo: 1,
      },
    ]);
    seedMissingByKey(repoFor(MODELS.nomina_conceptos), 'codigo_interno', DEFAULT_NOMINA_CONCEPTOS);

    // 2. Tablas con FKs a las anteriores
    const seqRepo = repoFor(MODELS.secuencias);
    const ctaRepo = repoFor(MODELS.cuentas);
    const diarioRepo = repoFor(MODELS.diarios);

    const planId = (codigo) => planRepo.query().where('codigo', codigo).get()?.id || null;
    const seqId = (codigo) => seqRepo.query().where('codigo', codigo).get()?.id || null;
    const ctaId = (nombre) => ctaRepo.query().where('nombre', nombre).get()?.id || null;

    seedMissingByKey(diarioRepo, 'codigo', [
      { codigo: 'VTA-FIS', nombre: 'Diario Ventas Fiscales', tipo: 'ventas', caracter: 'fiscal', es_fiscal: 1, secuencia_id: seqId('venta'), cuenta_contable_id: planId('4.1.01'), activo: 1 },
      { codigo: 'VTA-INT', nombre: 'Diario Ventas Internas', tipo: 'ventas', caracter: 'interno', es_fiscal: 0, secuencia_id: seqId('venta_x'), cuenta_contable_id: planId('4.1.01'), activo: 1 },
      { codigo: 'CMP-FIS', nombre: 'Diario Compras Fiscales', tipo: 'compras', caracter: 'fiscal', es_fiscal: 1, secuencia_id: seqId('compra'), cuenta_contable_id: planId('5.1.01'), activo: 1 },
      { codigo: 'CMP-INT', nombre: 'Diario Compras Internas', tipo: 'compras', caracter: 'interno', es_fiscal: 0, secuencia_id: seqId('compra'), cuenta_contable_id: planId('5.1.01'), activo: 1 },
      { codigo: 'CAJA', nombre: 'Diario Caja Efectivo', tipo: 'caja', caracter: 'ambos', es_fiscal: 0, secuencia_id: seqId('cobro'), cuenta_contable_id: planId('1.1.01'), cuenta_tesoreria_id: ctaId('Caja Efectivo'), activo: 1 },
      { codigo: 'BANCO', nombre: 'Diario Banco Principal', tipo: 'banco', caracter: 'ambos', es_fiscal: 0, secuencia_id: seqId('pago'), cuenta_contable_id: planId('1.1.02'), cuenta_tesoreria_id: ctaId('Banco Principal'), activo: 1 },
      { codigo: 'GRAL', nombre: 'Diario Operaciones Varias', tipo: 'general', caracter: 'ambos', es_fiscal: 0, secuencia_id: seqId('asiento'), activo: 1 },
    ]);

    seedMissingByKey(repoFor(MODELS.terminos_pago), 'nombre', [
      { nombre: 'Contado', dias: 0, cuotas_json: '[]', descripcion: 'Pago inmediato al emitir comprobante', activo: 1 },
      { nombre: '15 días', dias: 15, cuotas_json: '[{"dias":15,"porcentaje":100}]', descripcion: 'Vencimiento a 15 días fecha factura', activo: 1 },
      { nombre: '30 días', dias: 30, cuotas_json: '[{"dias":30,"porcentaje":100}]', descripcion: 'Cuenta corriente 30 días', activo: 1 },
      { nombre: '60 días', dias: 60, cuotas_json: '[{"dias":60,"porcentaje":100}]', descripcion: 'Cuenta corriente 60 días', activo: 1 },
      { nombre: '30 / 60 días', dias: 30, cuotas_json: '[{"dias":30,"porcentaje":50},{"dias":60,"porcentaje":50}]', descripcion: '50% a 30 días y 50% a 60 días', activo: 1 },
    ]);

    seedMissingByKey(repoFor(MODELS.metodos_pago), 'nombre', [
      { nombre: 'Efectivo', tipo: 'efectivo', requiere_referencia: 0, activo: 1 },
      { nombre: 'Transferencia', tipo: 'banco', requiere_referencia: 1, activo: 1 },
      { nombre: 'Cheque', tipo: 'cheque', requiere_referencia: 1, activo: 1 },
      { nombre: 'MercadoPago', tipo: 'digital', requiere_referencia: 1, activo: 1 },
      { nombre: 'Tarjeta de Débito', tipo: 'banco', requiere_referencia: 1, activo: 1 },
      { nombre: 'Tarjeta de Crédito', tipo: 'banco', requiere_referencia: 1, activo: 1 },
    ]);

    seedIfEmpty(repoFor(MODELS.listas_precios), [
      { nombre: 'Lista Base (Minorista)', moneda: 'ARS', descuento_pct: 0, recargo_pct: 0, es_default: 1, activo: 1, observaciones: 'Precio estándar de catálogo' },
      { nombre: 'Lista Mayorista', moneda: 'ARS', descuento_pct: 15, recargo_pct: 0, es_default: 0, activo: 1, observaciones: '15% de descuento por defecto sobre catálogo' },
    ]);
  });

  // ── Seeds idempotentes de Wiki, Cláusulas y Plantillas ───────────────────
  if (MODELS.proyecto_documentos) {
    const docRepo = repoFor(MODELS.proyecto_documentos);
    docRepo.transaction(() => {
      seedMissingByKey(docRepo, 'titulo', [
        {
          titulo: 'Guía de Onboarding Interno',
          tipo: 'guia',
          contenido_html: '<h2>Bienvenido al espacio de trabajo</h2><p>Usá esta guía para documentar procesos operativos, checklists de ingreso y accesos del equipo.</p><ul><li>Revisar permisos y roles en Sistema</li><li>Configurar firma electrónica y plantillas</li></ul>',
        },
        {
          titulo: 'Procedimiento de Compras y Stock',
          tipo: 'articulo',
          contenido_html: '<h2>Flujo estándar de abastecimiento</h2><p>1. Emitir Orden de Compra → 2. Recepcionar en Operación de Stock → 3. Registrar factura y pago en Tesorería.</p>',
        },
        {
          titulo: 'Plantilla: Minuta de Reunión',
          tipo: 'minuta',
          contenido_html: '<h2>Minuta de Reunión</h2><p><strong>Asistentes:</strong> ...</p><h3>Temas tratados</h3><ul><li>Punto 1</li></ul><h3>Próximos pasos</h3><ul><li>Responsable — Fecha</li></ul>',
        },
      ]);
    });
  }

  if (MODELS.documento_clausulas && MODELS.documento_plantillas) {
    const clausulaRepo = repoFor(MODELS.documento_clausulas);
    const plantillaRepo = repoFor(MODELS.documento_plantillas);
    clausulaRepo.transaction(() => {
      seedMissingByKey(clausulaRepo, 'codigo', [
        { codigo: 'CL-OBJ', titulo: 'Objeto del Contrato', categoria: 'comercial', obligatoria: 1, contenido_html: '<h3>1. Objeto</h3><p>El Prestador se compromete a ejecutar los servicios y/o entregas detallados para <strong>{{contacto_nombre}}</strong> conforme al alcance pactado.</p>' },
        { codigo: 'CL-CONF', titulo: 'Confidencialidad', categoria: 'confidencialidad', obligatoria: 1, contenido_html: '<h3>2. Confidencialidad</h3><p>Las partes se obligan a mantener estricta reserva sobre toda información técnica, comercial o financiera intercambiada durante la vigencia del presente acuerdo.</p>' },
        { codigo: 'CL-PLAZO', titulo: 'Plazo y Vigencia', categoria: 'comercial', obligatoria: 0, contenido_html: '<h3>3. Vigencia</h3><p>El presente contrato rige desde <strong>{{fecha_inicio}}</strong> hasta <strong>{{fecha_fin}}</strong>.</p>' },
        { codigo: 'CL-PRECIO', titulo: 'Precio y Forma de Pago', categoria: 'comercial', obligatoria: 1, contenido_html: '<h3>4. Precio y Pago</h3><p>El monto total pactado asciende a <strong>{{monto_total}}</strong>, pagadero según las condiciones comerciales acordadas.</p>' },
        { codigo: 'CL-JUR', titulo: 'Rescisión y Jurisdicción', categoria: 'penalidades', obligatoria: 0, contenido_html: '<h3>5. Jurisdicción</h3><p>Ante cualquier divergencia, las partes se someten a la jurisdicción de los Tribunales Ordinarios competentes.</p>' },
      ]);
      const clsIds = clausulaRepo.query().orderBy('id', 'ASC').all().map(c => c.id);
      seedMissingByKey(plantillaRepo, 'nombre', [
        {
          nombre: 'Contrato de Prestación de Servicios',
          tipo_documento: 'contrato',
          cuerpo_html: '<h2>Contrato de Servicios</h2><p>Entre nuestra empresa y <strong>{{contacto_nombre}}</strong>, se celebra el presente contrato:</p>{{clausulas}}',
          clausulas_ids_json: JSON.stringify(clsIds),
        },
        {
          nombre: 'Acuerdo de Confidencialidad (NDA)',
          tipo_documento: 'contrato',
          cuerpo_html: '<h2>Acuerdo de Confidencialidad</h2><p>Suscripto con <strong>{{contacto_nombre}}</strong> el {{fecha_inicio}}.</p>{{clausulas}}',
          clausulas_ids_json: JSON.stringify(clsIds.slice(0, 2)),
        },
      ]);
    });
  }
}

/**
 * Datos de demostración opcionales (nunca se ejecutan automáticamente en bases productivas).
 */
export function seedDemo(db) {
  const repoFor = (model) => new BaseRepository({ model, db });
  const contactoRepo = repoFor(MODELS.contactos);
  contactoRepo.transaction(() => {
    seedMissingByKey(contactoRepo, 'nombre', [
      { nombre: 'Cliente Demo', condicion_iva: 'Consumidor Final', es_cliente: 1, es_proveedor: 0, es_taller: 0 },
      { nombre: 'Proveedor Demo', condicion_iva: 'Responsable Inscripto', es_cliente: 0, es_proveedor: 1, es_taller: 0 },
    ]);
  });
}

export function runSeeds(db, { includeDemo = false } = {}) {
  seedBase(db);
  if (includeDemo) {
    seedDemo(db);
  }
}
