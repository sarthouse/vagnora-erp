import { BaseRepository } from '../../../core/BaseRepository.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';
import { encryptSecret } from '../../../core/cryptoVault.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_VENTA, CARACTERES_DOCUMENTO, TIPOS_DIARIO, TIPOS_IMPUESTO, DOMINIOS_COMERCIALES } from '../../../core/stateMachine.js';
import { soloDigitosDocumento, esCuitCuilValido, formatearCuitCuil } from '../../../../public/lib/ssotConstants.js';
import { featureEnabledParaEmpresa } from './featureFlagsService.js';

export const secuenciaRepo = new BaseRepository({ model: MODELS.secuencias });
export const tipoComprobanteRepo = new BaseRepository({ model: MODELS.tipos_comprobante });
export const puntoVentaCaiRepo = new BaseRepository({ model: MODELS.punto_venta_cais });
export const etapaConfigRepo = new BaseRepository({ model: MODELS.etapas_config });
export const empresaRepo = new BaseRepository({ model: MODELS.empresa_config });
export const empresasRepo = new BaseRepository({ model: MODELS.empresas });
export const usuarioEmpresaRepo = new BaseRepository({ model: MODELS.usuario_empresas });
const diarioRepo = new BaseRepository({ model: MODELS.diarios });

const categoriaRepo = new BaseRepository({ model: MODELS.categorias });
const unidadRepo = new BaseRepository({ model: MODELS.unidades_medida });
const varianteRepo = new BaseRepository({ model: MODELS.variantes });
const impuestoConfigRepo = new BaseRepository({ model: MODELS.impuestos_config });
const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });
const jurisdiccionRepo = new BaseRepository({ table: 'jurisdicciones' });
const recetaLineaRepo = new BaseRepository({ table: 'receta_lineas', columns: ['udm_receta'] });
const puntoVentaRepo = new BaseRepository({ model: MODELS.puntos_venta });

function sanitizeEmpresaRow(row) {
  if (!row) return null;
  const { afip_private_key, afip_private_key_homo, afip_private_key_prod, afip_ta_wsfe, afip_ta_padron, afip_ta_wscdc, smtp_pass, ...safe } = row;
  return {
    ...safe,
    afip_has_key: Boolean(afip_private_key || afip_private_key_homo || afip_private_key_prod),
    smtp_has_pass: Boolean(smtp_pass),
  };
}

export function getEmpresaConfig(empresaId = null) {
  const empId = Number(empresaId || getActiveEmpresaId() || 1);
  const row = empresasRepo.findById(empId) || (empId === 1 ? empresaRepo.findById(1) : null);
  if (!row) {
    return {
      id: empId,
      alicuota_iva_defecto: 21,
      alicuota_iva_compras_defecto: 21,
      alicuota_iva_ventas_defecto: 21,
      dias_entrega_defecto: 7,
    };
  }
  const salida = sanitizeEmpresaRow(row);
  try { salida.usa_presentaciones_ventas = featureEnabledParaEmpresa(empId, 'ventas', 'presentaciones') ? 1 : 0; } catch { /* sin features: queda la columna */ }
  return salida;
}

export const DOMINIOS_DECIMALES = ['ventas', 'compras', 'stock', 'costos', 'tesoreria', 'rrhh', 'produccion'];

export function normalizarUrlPublica(v) {
  const raw = String(v || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  let u;
  try { u = new URL(raw); } catch { throw new Error('La URL pública no es válida.'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('La URL pública debe empezar con http:// o https://');
  return u.toString().replace(/\/+$/, '');
}

export function slugCatalogo(valor) {
  return String(valor || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

export function sanitizarCanalesSinStock(input) {
  let obj = {};
  if (input && typeof input === 'object' && !Array.isArray(input)) obj = input;
  else if (typeof input === 'string' && input.trim()) {
    try { const parsed = JSON.parse(input); if (parsed && typeof parsed === 'object') obj = parsed; } catch { obj = {}; }
  }
  const salida = { pos: null, ventas: null, woo: null, meli: null };
  for (const canal of Object.keys(salida)) {
    const v = obj[canal];
    salida[canal] = v === true || v === 1 || v === '1' ? true : (v === false || v === 0 || v === '0' ? false : null);
  }
  return JSON.stringify(salida);
}

export function sanitizarRecargosPos(input) {
  let obj = {};
  if (input && typeof input === 'object' && !Array.isArray(input)) obj = input;
  else if (typeof input === 'string' && input.trim()) {
    try { const parsed = JSON.parse(input); if (parsed && typeof parsed === 'object') obj = parsed; } catch { obj = {}; }
  }
  const salida = {};
  for (const [clave, pct] of Object.entries(obj)) {
    const n = Number(pct);
    if (!clave || !Number.isFinite(n)) continue;
    salida[String(clave).trim()] = Math.max(-50, Math.min(100, Math.round(n * 100) / 100));
  }
  return JSON.stringify(salida);
}

export function getAdjuntoMaxBytes(empresaId = null) {
  const cfg = getEmpresaConfig(empresaId);
  const mb = Math.floor(Number(cfg?.adjunto_max_mb ?? 10));
  const valido = Number.isFinite(mb) && mb >= 1 && mb <= 100 ? mb : 10;
  return valido * 1024 * 1024;
}

export function sanitizarDecimalesDominio(input) {
  let parsed = input;
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed || '{}'); } catch { parsed = {}; }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '{}';
  const clamp = (v, max) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) && n >= 0 ? Math.min(max, n) : null;
  };
  const salida = {};
  for (const dominio of DOMINIOS_DECIMALES) {
    const cfg = parsed[dominio];
    if (!cfg || typeof cfg !== 'object') continue;
    const item = {};
    const monto = clamp(cfg.monto, 4);
    const cantidad = clamp(cfg.cantidad, 4);
    const porcentaje = clamp(cfg.porcentaje, 2);
    if (monto !== null) item.monto = monto;
    if (cantidad !== null) item.cantidad = cantidad;
    if (porcentaje !== null) item.porcentaje = porcentaje;
    if (Object.keys(item).length) salida[dominio] = item;
  }
  return JSON.stringify(salida);
}

function buildEmpresaPayload(b, cur = {}) {
  const proxInt = (val, fallback) => Math.max(1, parseInt(val ?? fallback ?? 1, 10) || 1);
  const ivaCompras = b.alicuota_iva_compras_defecto !== undefined ? Number(b.alicuota_iva_compras_defecto) : (cur.alicuota_iva_compras_defecto ?? cur.alicuota_iva_defecto ?? 21);
  const ivaVentas = b.alicuota_iva_ventas_defecto !== undefined ? Number(b.alicuota_iva_ventas_defecto) : (cur.alicuota_iva_ventas_defecto ?? cur.alicuota_iva_defecto ?? 21);
  const ivaGeneral = b.alicuota_iva_defecto !== undefined ? Number(b.alicuota_iva_defecto) : ivaVentas;
  const ctaField = (k) => (b[k] !== undefined ? (b[k] ? Number(b[k]) : null) : (cur[k] ?? null));
  return {
    razon_social: b.razon_social ?? cur.razon_social ?? '',
    nombre_fantasia: b.nombre_fantasia ?? cur.nombre_fantasia ?? '',
    cuit: (() => {
      const rawCuit = String(b.cuit ?? cur.cuit ?? '').trim();
      if (!rawCuit) return '';
      const digits = soloDigitosDocumento(rawCuit);
      if (digits.length !== 11) throw new Error('El CUIT de la empresa debe tener 11 dígitos');
      if (!esCuitCuilValido(digits)) throw new Error('El CUIT de la empresa no es válido: revisá el número');
      return formatearCuitCuil(digits);
    })(),
    condicion_iva: b.condicion_iva ?? cur.condicion_iva ?? 'Responsable Inscripto',
    monotributo_categoria: b.monotributo_categoria !== undefined ? String(b.monotributo_categoria || '').trim().toUpperCase() : (cur.monotributo_categoria || ''),
    monotributo_limite_anual: b.monotributo_limite_anual !== undefined ? Math.max(0, Number(b.monotributo_limite_anual) || 0) : (cur.monotributo_limite_anual ?? 0),
    direccion: b.direccion ?? cur.direccion ?? '',
    localidad: b.localidad ?? cur.localidad ?? '',
    provincia: b.provincia ?? cur.provincia ?? '',
    codigo_postal: b.codigo_postal ?? cur.codigo_postal ?? '',
    pais: b.pais !== undefined ? (String(b.pais).trim() || 'Argentina') : (cur.pais || 'Argentina'),
    url_publica: b.url_publica !== undefined ? normalizarUrlPublica(b.url_publica) : normalizarUrlPublica(cur.url_publica),
    telefono: b.telefono ?? cur.telefono ?? '',
    email: b.email ?? cur.email ?? '',
    iibb: b.iibb ?? cur.iibb ?? '',
    inicio_actividades: b.inicio_actividades ?? cur.inicio_actividades ?? '',
    alicuota_iva_defecto: ivaGeneral,
    alicuota_iva_compras_defecto: ivaCompras,
    alicuota_iva_ventas_defecto: ivaVentas,
    logo_data: b.logo_data !== undefined ? String(b.logo_data || '') : (cur.logo_data || ''),
    dias_entrega_defecto: b.dias_entrega_defecto !== undefined ? Math.max(0, Number(b.dias_entrega_defecto)) : (cur.dias_entrega_defecto ?? 7),
    print_formato: ['A4', 'A5', 'ticket80', 'ticket58'].includes(b.print_formato) ? b.print_formato : (cur.print_formato || 'A4'),
    print_copias: ['original', 'duplicado', 'triplicado'].includes(b.print_copias) ? b.print_copias : (cur.print_copias || 'original'),
    print_mostrar_logo: b.print_mostrar_logo !== undefined ? (b.print_mostrar_logo ? 1 : 0) : (cur.print_mostrar_logo ?? 1),
    print_modo_economico: b.print_modo_economico !== undefined ? (b.print_modo_economico ? 1 : 0) : (cur.print_modo_economico ?? 0),
    print_pie_comprobante: b.print_pie_comprobante !== undefined ? String(b.print_pie_comprobante) : (cur.print_pie_comprobante ?? ''),
    usa_presentaciones_ventas: b.usa_presentaciones_ventas !== undefined ? (b.usa_presentaciones_ventas ? 1 : 0) : (cur.usa_presentaciones_ventas ?? 0),
    pos_bloquear_sin_stock: b.pos_bloquear_sin_stock !== undefined ? (b.pos_bloquear_sin_stock ? 1 : 0) : (cur.pos_bloquear_sin_stock ?? 1),
    fichajes_habilitados: b.fichajes_habilitados !== undefined ? (b.fichajes_habilitados ? 1 : 0) : (cur.fichajes_habilitados ?? 1),
    cobranza_email_habilitado: b.cobranza_email_habilitado !== undefined ? (b.cobranza_email_habilitado ? 1 : 0) : (cur.cobranza_email_habilitado ?? 0),
    pos_medio_pago_defecto: b.pos_medio_pago_defecto !== undefined ? (String(b.pos_medio_pago_defecto || '').trim() || 'Efectivo') : (cur.pos_medio_pago_defecto || 'Efectivo'),
    pos_tope_consumidor_final: b.pos_tope_consumidor_final !== undefined ? Math.max(0, Number(b.pos_tope_consumidor_final) || 0) : Math.max(0, Number(cur.pos_tope_consumidor_final) || 0),
    compras_aprobacion_monto: b.compras_aprobacion_monto !== undefined ? Math.max(0, Number(b.compras_aprobacion_monto) || 0) : Math.max(0, Number(cur.compras_aprobacion_monto) || 0),
    pos_descuento_max_pct: b.pos_descuento_max_pct !== undefined ? Math.max(-1, Math.min(100, Number(b.pos_descuento_max_pct ?? -1))) : (cur.pos_descuento_max_pct ?? -1),
    pos_recargos_json: b.pos_recargos_json !== undefined ? sanitizarRecargosPos(b.pos_recargos_json) : (cur.pos_recargos_json || '{}'),
    pos_redondeo_vuelto: b.pos_redondeo_vuelto !== undefined ? Math.max(0, Number(b.pos_redondeo_vuelto) || 0) : (cur.pos_redondeo_vuelto ?? 0),
    venta_sin_stock_canales_json: b.venta_sin_stock_canales_json !== undefined ? sanitizarCanalesSinStock(b.venta_sin_stock_canales_json) : (cur.venta_sin_stock_canales_json || '{}'),
    alerta_backup_horas: b.alerta_backup_horas !== undefined ? Math.max(1, Math.trunc(Number(b.alerta_backup_horas) || 36)) : (cur.alerta_backup_horas ?? 36),
    alerta_cola_atraso_seg: b.alerta_cola_atraso_seg !== undefined ? Math.max(1, Math.trunc(Number(b.alerta_cola_atraso_seg) || 600)) : (cur.alerta_cola_atraso_seg ?? 600),
    alerta_consultas_lentas_hora: b.alerta_consultas_lentas_hora !== undefined ? Math.max(0, Math.trunc(Number(b.alerta_consultas_lentas_hora) || 0)) : (cur.alerta_consultas_lentas_hora ?? 10),
    sms_eventos_json: (() => {
      const raw = b.sms_eventos_json !== undefined ? b.sms_eventos_json : (cur.sms_eventos_json || '{}');
      try { const parsed = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw; return JSON.stringify(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}); }
      catch { return '{}'; }
    })(),
    invariantes_saldo_json: (() => {
      const raw = b.invariantes_saldo_json !== undefined ? b.invariantes_saldo_json : (cur.invariantes_saldo_json || '[]');
      try { const parsed = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw; return JSON.stringify(Array.isArray(parsed) ? parsed : []); }
      catch { return '[]'; }
    })(),
    alerta_mail_errores: b.alerta_mail_errores !== undefined ? Math.max(0, Math.trunc(Number(b.alerta_mail_errores) || 0)) : (cur.alerta_mail_errores ?? 5),
    alerta_wal_mb: b.alerta_wal_mb !== undefined ? Math.max(0, Number(b.alerta_wal_mb) || 0) : (cur.alerta_wal_mb ?? 50),
    rrhh_tope_indemnizatorio: b.rrhh_tope_indemnizatorio !== undefined ? ((b.rrhh_tope_indemnizatorio === null || b.rrhh_tope_indemnizatorio === '') ? null : Math.max(0, Number(b.rrhh_tope_indemnizatorio) || 0)) : (cur.rrhh_tope_indemnizatorio ?? null),
    rrhh_aplicar_vizzoti: b.rrhh_aplicar_vizzoti !== undefined ? (b.rrhh_aplicar_vizzoti ? 1 : 0) : (Number(cur.rrhh_aplicar_vizzoti) === 1 ? 1 : 0),
    fichaje_auto_login: b.fichaje_auto_login !== undefined ? (b.fichaje_auto_login ? 1 : 0) : (Number(cur.fichaje_auto_login) === 1 ? 1 : 0),
    catalogo_publico_habilitado: b.catalogo_publico_habilitado !== undefined ? (b.catalogo_publico_habilitado ? 1 : 0) : (Number(cur.catalogo_publico_habilitado) === 1 ? 1 : 0),
    catalogo_slug: b.catalogo_slug !== undefined ? slugCatalogo(b.catalogo_slug) : (cur.catalogo_slug || ''),
    catalogo_lista_precio_id: b.catalogo_lista_precio_id !== undefined ? (b.catalogo_lista_precio_id ? Number(b.catalogo_lista_precio_id) : null) : (cur.catalogo_lista_precio_id ?? null),
    formato_decimales_monto: b.formato_decimales_monto !== undefined ? Math.max(0, Math.min(4, Math.floor(Number(b.formato_decimales_monto) || 0))) : (cur.formato_decimales_monto ?? 2),
    formato_decimales_cantidad: b.formato_decimales_cantidad !== undefined ? Math.max(0, Math.min(4, Math.floor(Number(b.formato_decimales_cantidad) || 0))) : (cur.formato_decimales_cantidad ?? 3),
    formato_decimales_porcentaje: b.formato_decimales_porcentaje !== undefined ? Math.max(0, Math.min(2, Math.floor(Number(b.formato_decimales_porcentaje) || 0))) : (cur.formato_decimales_porcentaje ?? 1),
    formato_decimales_dominio_json: b.formato_decimales_dominio_json !== undefined ? sanitizarDecimalesDominio(b.formato_decimales_dominio_json) : (cur.formato_decimales_dominio_json ?? '{}'),
    formato_fecha: ['dd/mm/aaaa', 'dd/mm/aa'].includes(b.formato_fecha) ? b.formato_fecha : (['dd/mm/aaaa', 'dd/mm/aa'].includes(cur.formato_fecha) ? cur.formato_fecha : 'dd/mm/aaaa'),
    hora_24: b.hora_24 !== undefined ? ((b.hora_24 === true || Number(b.hora_24) === 1) ? 1 : 0) : (Number(cur.hora_24 ?? 1) !== 0 ? 1 : 0),
    zona_horaria: (() => { const cand = b.zona_horaria !== undefined ? String(b.zona_horaria || '') : String(cur.zona_horaria || ''); try { new Intl.DateTimeFormat('es-AR', { timeZone: cand }); return cand || 'America/Argentina/Buenos_Aires'; } catch { return String(cur.zona_horaria || '') && (() => { try { new Intl.DateTimeFormat('es-AR', { timeZone: String(cur.zona_horaria) }); return String(cur.zona_horaria); } catch { return 'America/Argentina/Buenos_Aires'; } })(); } })(),
    adjunto_max_mb: b.adjunto_max_mb !== undefined ? Math.max(1, Math.min(100, Math.floor(Number(b.adjunto_max_mb) || 10))) : (cur.adjunto_max_mb ?? 10),
    metodo_valuacion_inventario: ['lote', 'promedio'].includes(b.metodo_valuacion_inventario) ? b.metodo_valuacion_inventario : (cur.metodo_valuacion_inventario || 'lote'),
    lct_ultimo_deposito_fecha: b.lct_ultimo_deposito_fecha !== undefined ? String(b.lct_ultimo_deposito_fecha || '') : (cur.lct_ultimo_deposito_fecha ?? ''),
    lct_ultimo_deposito_banco: b.lct_ultimo_deposito_banco !== undefined ? String(b.lct_ultimo_deposito_banco || '') : (cur.lct_ultimo_deposito_banco ?? ''),
    lct_ultimo_deposito_periodo: b.lct_ultimo_deposito_periodo !== undefined ? String(b.lct_ultimo_deposito_periodo || '') : (cur.lct_ultimo_deposito_periodo ?? ''),
    cta_clientes_id: ctaField('cta_clientes_id'),
    cta_proveedores_id: ctaField('cta_proveedores_id'),
    cta_ventas_id: ctaField('cta_ventas_id'),
    cta_ingresos_id: ctaField('cta_ingresos_id'),
    cta_compras_id: ctaField('cta_compras_id'),
    cta_mano_obra_id: ctaField('cta_mano_obra_id'),
    cta_iva_credito_id: ctaField('cta_iva_credito_id'),
    cta_iva_debito_id: ctaField('cta_iva_debito_id'),
    cta_perc_sufridas_id: ctaField('cta_perc_sufridas_id'),
    cta_ret_depositar_id: ctaField('cta_ret_depositar_id'),
    cta_mercaderias_id: ctaField('cta_mercaderias_id'),
    cta_cmv_id: ctaField('cta_cmv_id'),
    cta_valores_depositar_id: ctaField('cta_valores_depositar_id'),
    cta_cheques_diferidos_id: ctaField('cta_cheques_diferidos_id'),
    cta_iva_pagar_id: ctaField('cta_iva_pagar_id'),
    cta_dif_cambio_pos_id: ctaField('cta_dif_cambio_pos_id'),
    cta_dif_cambio_neg_id: ctaField('cta_dif_cambio_neg_id'),
    cta_resultado_ejercicio_id: ctaField('cta_resultado_ejercicio_id'),
    cta_bienes_uso_id: ctaField('cta_bienes_uso_id'),
    cta_amort_acum_id: ctaField('cta_amort_acum_id'),
    cta_amort_gasto_id: ctaField('cta_amort_gasto_id'),
    cta_gastos_id: ctaField('cta_gastos_id'),
    cta_sueldos_admin_id: ctaField('cta_sueldos_admin_id'),
    cta_sueldos_pagar_id: ctaField('cta_sueldos_pagar_id'),
    cta_cargas_pagar_id: ctaField('cta_cargas_pagar_id'),
    cta_sindicato_pagar_id: ctaField('cta_sindicato_pagar_id'),
    smtp_enabled: b.smtp_enabled !== undefined ? (b.smtp_enabled ? 1 : 0) : (cur.smtp_enabled ?? 0),
    smtp_host: b.smtp_host !== undefined ? String(b.smtp_host || '').trim() : (cur.smtp_host ?? ''),
    smtp_port: b.smtp_port !== undefined ? Math.max(1, Math.min(65535, parseInt(b.smtp_port, 10) || 587)) : (cur.smtp_port ?? 587),
    smtp_secure: ['starttls', 'tls', 'none'].includes(b.smtp_secure) ? b.smtp_secure : (cur.smtp_secure || 'starttls'),
    smtp_user: b.smtp_user !== undefined ? String(b.smtp_user || '').trim() : (cur.smtp_user ?? ''),
    smtp_from_name: b.smtp_from_name !== undefined ? String(b.smtp_from_name || '').trim() : (cur.smtp_from_name ?? ''),
    smtp_from_email: b.smtp_from_email !== undefined ? String(b.smtp_from_email || '').trim() : (cur.smtp_from_email ?? ''),
    afip_cbu_fce: b.afip_cbu_fce !== undefined ? String(b.afip_cbu_fce || '').replace(/\D/g, '').slice(0, 22) : (cur.afip_cbu_fce ?? ''),
    afip_fce_opcion: ['SCA', 'ADC'].includes(b.afip_fce_opcion) ? b.afip_fce_opcion : (cur.afip_fce_opcion || 'SCA'),
    ...(b.smtp_pass === null
      ? { smtp_pass: '' }
      : (b.smtp_pass !== undefined && String(b.smtp_pass) !== '' && !String(b.smtp_pass).includes('••••')
        ? { smtp_pass: encryptSecret(String(b.smtp_pass)) }
        : {})),
  };
}

export function updateEmpresaConfig(b, empresaId = null) {
  const empId = Number(empresaId || getActiveEmpresaId() || 1);
  const cur = getEmpresaConfig(empId);
  const payload = buildEmpresaPayload(b, cur);
  if (empresasRepo.findById(empId)) {
    empresasRepo.update(empId, payload);
  }
  if (empId === 1 && empresaRepo.findById(1)) {
    empresaRepo.update(1, payload);
  }
  return getEmpresaConfig(empId);
}

export function listEmpresas() {
  return empresasRepo.findAll({ orderBy: 'id ASC' }).map(sanitizeEmpresaRow);
}

export function createEmpresa(b = {}, user = null) {
  const razonSocial = String(b.razon_social || b.nombre_fantasia || '').trim();
  if (!razonSocial) throw new Error('La razón social o nombre de fantasía es obligatorio.');
  const baseCur = getEmpresaConfig(1);
  const newEmpDefaults = {
    alicuota_iva_defecto: baseCur.alicuota_iva_defecto ?? 21,
    alicuota_iva_compras_defecto: baseCur.alicuota_iva_compras_defecto ?? 21,
    alicuota_iva_ventas_defecto: baseCur.alicuota_iva_ventas_defecto ?? 21,
    dias_entrega_defecto: baseCur.dias_entrega_defecto ?? 7,
    print_formato: baseCur.print_formato || 'A4',
    print_copias: baseCur.print_copias || 'original',
    print_mostrar_logo: baseCur.print_mostrar_logo ?? 1,
    print_modo_economico: baseCur.print_modo_economico ?? 0,
  };
  for (const k of Object.keys(baseCur)) {
    if (k.startsWith('cta_')) newEmpDefaults[k] = baseCur[k];
  }
  const payload = buildEmpresaPayload({ ...b, razon_social: razonSocial }, newEmpDefaults);
  payload.activa = b.activa !== undefined ? (b.activa ? 1 : 0) : 1;

  return empresasRepo.transaction(() => {
    const empId = empresasRepo.create(payload);
    if (user?.id) {
      usuarioEmpresaRepo.create({
        usuario_id: Number(user.id),
        empresa_id: empId,
        es_default: 0,
      });
    }
    const pvId = puntoVentaRepo.withEmpresa(empId).create({
      empresa_id: empId,
      numero: 1,
      nombre: 'Casa Central',
      es_default: 1,
      es_electronica: 1,
      activo: 1,
    });
    const scopedDiario = diarioRepo.withEmpresa(empId);
    const defaultDiarios = [
      { codigo: 'VEN', nombre: 'Ventas Fiscales', tipo: TIPOS_DIARIO.VENTAS, caracter: CARACTERES_DOCUMENTO.FISCAL, es_fiscal: 1, punto_venta_id: pvId, activo: 1 },
      { codigo: 'COM', nombre: 'Compras Fiscales', tipo: TIPOS_DIARIO.COMPRAS, caracter: CARACTERES_DOCUMENTO.FISCAL, es_fiscal: 1, activo: 1 },
      { codigo: 'TES', nombre: 'Tesorería General', tipo: TIPOS_DIARIO.BANCO, caracter: CARACTERES_DOCUMENTO.INTERNO, es_fiscal: 0, activo: 1 },
      { codigo: 'CAJ', nombre: 'Caja Efectivo', tipo: TIPOS_DIARIO.CAJA, caracter: CARACTERES_DOCUMENTO.INTERNO, es_fiscal: 0, activo: 1 },
      { codigo: 'GRAL', nombre: 'Operaciones Varias', tipo: TIPOS_DIARIO.GENERAL, caracter: CARACTERES_DOCUMENTO.AMBOS, es_fiscal: 0, activo: 1 },
    ];
    for (const d of defaultDiarios) {
      scopedDiario.create({ ...d, empresa_id: empId });
    }
    const baseSeqs = secuenciaRepo.withEmpresa(1).findAll();
    const seenCodes = new Set();
    const scopedSeq = secuenciaRepo.withEmpresa(empId);
    for (const s of baseSeqs) {
      if (s.punto_venta_id || seenCodes.has(s.codigo)) continue;
      seenCodes.add(s.codigo);
      scopedSeq.create({
        empresa_id: empId,
        codigo: s.codigo,
        nombre: s.nombre,
        dominio: s.dominio,
        prefijo: s.prefijo,
        sufijo: s.sufijo,
        padding: s.padding,
        siguiente_numero: 1,
        usa_punto_venta: s.usa_punto_venta,
        punto_venta_id: null,
        tipo_comprobante_code: s.tipo_comprobante_code || '',
        activo: s.activo,
      });
    }
    return empId;
  });
}

export function updateEmpresa(id, b = {}) {
  const empId = Number(id);
  const existing = empresasRepo.findById(empId);
  if (!existing) return null;
  const payload = buildEmpresaPayload(b, existing);
  if (b.activa !== undefined) payload.activa = b.activa ? 1 : 0;
  empresasRepo.update(empId, payload);
  if (empId === 1 && empresaRepo.findById(1)) {
    empresaRepo.update(1, payload);
  }
  return getEmpresaConfig(empId);
}

export function getConfig() {
  const rawCats = categoriaRepo.query('c')
    .select("c.*, COALESCE(p.nombre, '') as padre_nombre")
    .leftJoin('categorias', 'p', 'p.id', 'c.padre_id')
    .all();
  const categorias = rawCats
    .map(c => ({
      ...c,
      display_name: c.padre_nombre ? `${c.padre_nombre} / ${c.nombre}` : c.nombre,
    }))
    .sort((a, b) => {
      const ka = a.padre_nombre || a.nombre || '';
      const kb = b.padre_nombre || b.nombre || '';
      const cmp = ka.localeCompare(kb);
      return cmp !== 0 ? cmp : String(a.nombre || '').localeCompare(String(b.nombre || ''));
    });

  return {
    categorias,
    unidades: unidadRepo.query().orderBy('grupo', 'ASC').orderBy('factor', 'ASC').orderBy('nombre', 'ASC').all(),
    variantes: varianteRepo.query().orderBy('atributo', 'ASC').orderBy('valor', 'ASC').all(),
    etapas: etapaConfigRepo.query().orderBy('orden', 'ASC').orderBy('id', 'ASC').all(),
    impuestos: impuestoConfigRepo.query().orderBy('tipo', 'ASC').orderBy('alicuota_defecto', 'DESC').orderBy('nombre', 'ASC').all(),
    jurisdicciones: jurisdiccionRepo.query().where('activo', 1).orderBy('codigo', 'ASC').all(),
    empresa: getEmpresaConfig(),
  };
}

export function convertUnitFromDb(value, fromUnit, toUnit) {
  const v = Number(value) || 0;
  if (!fromUnit || !toUnit || fromUnit === toUnit) return v;
  const fromRow = unidadRepo.query().select('grupo, factor').where('nombre', fromUnit).get();
  const toRow = unidadRepo.query().select('grupo, factor').where('nombre', toUnit).get();
  if (!fromRow || !toRow || fromRow.grupo !== toRow.grupo || !toRow.factor) {
    return v;
  }
  return (v * fromRow.factor) / toRow.factor;
}

function normalizeCategoriaPayload(data, selfId = null) {
  const payload = typeof data === 'string' ? { nombre: data } : (data || {});
  const nombre = String(payload.nombre || '').trim();
  const rawPadre = payload.padre_id;
  let padreId = rawPadre !== undefined && rawPadre !== null && rawPadre !== '' ? Number(rawPadre) : null;
  if (Number.isNaN(padreId) || (selfId !== null && padreId === Number(selfId))) {
    padreId = null;
  }
  const descripcion = String(payload.descripcion || '').trim();
  return { nombre, padreId, descripcion };
}

export function createCategoria(data) {
  const { nombre, padreId, descripcion } = normalizeCategoriaPayload(data);
  return categoriaRepo.create({ nombre, padre_id: padreId, descripcion });
}

export function updateCategoria(id, data) {
  const old = categoriaRepo.query().select('id').where('id', id).get();
  if (!old) return false;
  const { nombre, padreId, descripcion } = normalizeCategoriaPayload(data, id);
  categoriaRepo.update(id, { nombre, padre_id: padreId, descripcion });
  return true;
}

export function deleteCategoria(id) {
  categoriaRepo.delete(id);
}

export function createUnidad({ nombre, grupo, factor }) {
  return unidadRepo.create({
    nombre: nombre.trim(),
    grupo: grupo.trim(),
    factor: Number(factor) || 1,
  });
}

export function updateUnidad(id, { nombre, grupo, factor }) {
  const old = unidadRepo.query().select('nombre').where('id', id).get();
  if (!old) return false;
  const newName = nombre.trim();
  return unidadRepo.transaction(() => {
    unidadRepo.update(id, {
      nombre: newName,
      grupo: grupo.trim(),
      factor: Number(factor) || 1,
    });
    if (newName !== old.nombre) {
      recetaLineaRepo.query().where('udm_receta', old.nombre).update({ udm_receta: newName });
    }
    return true;
  });
}

export function deleteUnidad(id) {
  unidadRepo.delete(id);
}

export function createVariante({ atributo, valor }) {
  return varianteRepo.create({
    atributo: atributo.trim(),
    valor: valor.trim(),
  });
}

export function seedTallesVariantes() {
  const existing = new Set(
    varianteRepo.query().select('valor').where('atributo', 'Talle').all().map(r => String(r.valor))
  );
  for (const s of ['35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45']) {
    if (!existing.has(s)) varianteRepo.create({ atributo: 'Talle', valor: s });
  }
}

export function deleteVariante(id) {
  varianteRepo.delete(id);
}

export function deleteVarianteAtributo(atributo) {
  varianteRepo.query().where('atributo', atributo).delete();
}

export function createEtapa({ nombre, descripcion = '', orden, dias_estimados, costo_unidad, minutos_por_unidad, taller_id, plan_cuenta_id, depende_de_id }) {
  return etapaConfigRepo.create({
    nombre: nombre.trim(),
    descripcion: String(descripcion || '').trim(),
    orden: Number(orden) || 1,
    dias_estimados: Math.max(0, Number(dias_estimados) || 0),
    costo_unidad: Math.max(0, Number(costo_unidad) || 0),
    minutos_por_unidad: Math.max(0, Number(minutos_por_unidad) || 0),
    taller_id: taller_id ? Number(taller_id) : null,
    plan_cuenta_id: plan_cuenta_id ? Number(plan_cuenta_id) : null,
    depende_de_id: depende_de_id ? Number(depende_de_id) : null,
  });
}

export function updateEtapa(id, { nombre, descripcion, orden, dias_estimados, costo_unidad, minutos_por_unidad, taller_id, plan_cuenta_id, depende_de_id }) {
  const existing = etapaConfigRepo.findById(id);
  if (!existing) return false;
  const nextDep = depende_de_id !== undefined
    ? (depende_de_id && Number(depende_de_id) !== Number(id) ? Number(depende_de_id) : null)
    : existing.depende_de_id;
  return etapaConfigRepo.update(id, {
    nombre: nombre !== undefined ? nombre.trim() : existing.nombre,
    descripcion: descripcion !== undefined ? String(descripcion || '').trim() : (existing.descripcion ?? ''),
    orden: orden !== undefined ? Number(orden) : existing.orden,
    dias_estimados: dias_estimados !== undefined ? Math.max(0, Number(dias_estimados)) : existing.dias_estimados,
    costo_unidad: costo_unidad !== undefined ? Math.max(0, Number(costo_unidad) || 0) : (existing.costo_unidad ?? 0),
    minutos_por_unidad: minutos_por_unidad !== undefined ? Math.max(0, Number(minutos_por_unidad) || 0) : (existing.minutos_por_unidad ?? 0),
    taller_id: taller_id !== undefined ? (taller_id ? Number(taller_id) : null) : (existing.taller_id ?? null),
    plan_cuenta_id: plan_cuenta_id !== undefined ? (plan_cuenta_id ? Number(plan_cuenta_id) : null) : (existing.plan_cuenta_id ?? null),
    depende_de_id: nextDep,
  });
}

export function deleteEtapa(id) {
  etapaConfigRepo.delete(id);
}

// --- PUNTOS DE VENTA Y SECUENCIAS FISCALES ---
export function listPuntosVenta() {
  return puntoVentaRepo.query().orderBy('numero', 'ASC').all();
}

function parseComprobanteNumeroParts(numero) {
  const raw = String(numero || '').trim();
  const m = raw.match(/^(?:[A-Za-z]+\s+)?(\d{4,5})-(\d{6,8})$/);
  if (!m) return { pvNum: 0, cbteNro: null };
  return { pvNum: parseInt(m[1], 10) || 0, cbteNro: parseInt(m[2], 10) || null };
}

export function resolveRemitoCaiPayload(data = {}) {
  if (!data || data.cai) return data;
  const { pvNum, cbteNro } = parseComprobanteNumeroParts(data.numero);
  const resolved = defaultConfigService.resolverCaiVigente({
    puntoVentaId: data.punto_venta_id || null,
    puntoVentaNumero: pvNum || (data.punto_venta ? parseInt(data.punto_venta, 10) : null),
    tipoComprobanteCode: data.tipo_comprobante_code || 'REM-R',
    fecha: data.fecha || null,
    numeroComprobante: cbteNro,
  });
  if (resolved?.cai) {
    return { ...data, cai: resolved.cai, caiVto: data.caiVto || resolved.fecha_vencimiento || '' };
  }
  return data;
}

export function resolveVentaCaiPayload(payload = {}) {
  const venta = payload?.venta;
  if (!venta || venta.cae || venta.cai) return payload;
  const isPresupuesto = venta.estado === ESTADOS_VENTA.BORRADOR || venta.estado === ESTADOS_VENTA.PRESUPUESTO;
  if (isPresupuesto || venta.caracter === CARACTERES_DOCUMENTO.INTERNO) return payload;
  const { pvNum, cbteNro } = parseComprobanteNumeroParts(venta.numero);
  const code = String(venta.tipo_comprobante || '').trim().toUpperCase();
  if (!code) return payload;
  const resolved = defaultConfigService.resolverCaiVigente({
    puntoVentaId: venta.punto_venta_id || null,
    puntoVentaNumero: pvNum || (venta.punto_venta ? parseInt(venta.punto_venta, 10) : null),
    tipoComprobanteCode: code,
    fecha: venta.fecha || null,
    numeroComprobante: cbteNro,
  });
  if (!resolved?.cai) return payload;
  return {
    ...payload,
    venta: {
      ...venta,
      cai: resolved.cai,
      cai_vencimiento: venta.cai_vencimiento || resolved.fecha_vencimiento || '',
    },
  };
}

export function listPuntoVentaCais(puntoVentaId = null) {
  return defaultConfigService.listPuntoVentaCais(puntoVentaId);
}

export function savePuntoVentaCai(data = {}) {
  return defaultConfigService.savePuntoVentaCai(data);
}

export function deletePuntoVentaCai(id) {
  return defaultConfigService.deletePuntoVentaCai(id);
}

export function resolverCaiVigente(opts = {}) {
  return defaultConfigService.resolverCaiVigente(opts);
}

export function createPuntoVenta(b) {
  const numero = Math.max(1, Math.min(9999, parseInt(b.numero, 10) || 0));
  if (!numero) throw new Error('El número de punto de venta debe estar entre 1 y 9999');
  const nombre = (b.nombre || `Punto de Venta ${String(numero).padStart(4, '0')}`).trim();
  const esDefault = b.es_default ? 1 : 0;
  const esElectronica = b.es_electronica ? 1 : 0;
  const ubicacionId = b.ubicacion_id ? Number(b.ubicacion_id) : null;
  if (esDefault) puntoVentaRepo.query().update({ es_default: 0 });
  return puntoVentaRepo.create({
    numero,
    nombre,
    es_default: esDefault,
    es_electronica: esElectronica,
    cai: String(b.cai || '').trim(),
    cai_vto: String(b.cai_vto || '').trim(),
    ubicacion_id: ubicacionId,
    activo: 1,
  });
}

export function updatePuntoVenta(id, b) {
  const ex = puntoVentaRepo.findById(id);
  if (!ex) return false;
  const numero = b.numero !== undefined ? Math.max(1, Math.min(9999, parseInt(b.numero, 10) || ex.numero)) : ex.numero;
  const nombre = b.nombre !== undefined ? b.nombre.trim() : ex.nombre;
  const esDefault = b.es_default !== undefined ? (b.es_default ? 1 : 0) : ex.es_default;
  const esElectronica = b.es_electronica !== undefined ? (b.es_electronica ? 1 : 0) : (ex.es_electronica ? 1 : 0);
  const cai = b.cai !== undefined ? String(b.cai || '').trim() : (ex.cai || '');
  const caiVto = b.cai_vto !== undefined ? String(b.cai_vto || '').trim() : (ex.cai_vto || '');
  const ubicacionId = b.ubicacion_id !== undefined ? (b.ubicacion_id ? Number(b.ubicacion_id) : null) : (ex.ubicacion_id || null);
  const activo = b.activo !== undefined ? (b.activo ? 1 : 0) : ex.activo;
  if (esDefault) puntoVentaRepo.query().update({ es_default: 0 });
  puntoVentaRepo.update(id, {
    numero,
    nombre,
    es_default: esDefault,
    es_electronica: esElectronica,
    cai,
    cai_vto: caiVto,
    ubicacion_id: ubicacionId,
    activo,
  });
  return true;
}

export function deletePuntoVenta(id) {
  const total = puntoVentaRepo.query().count();
  if (total <= 1) throw new Error('Debe existir al menos un punto de venta.');
  const ex = puntoVentaRepo.findById(id);
  puntoVentaRepo.delete(id);
  if (ex?.es_default) {
    const first = puntoVentaRepo.query().select('id').orderBy('numero', 'ASC').limit(1).get();
    if (first) puntoVentaRepo.update(first.id, { es_default: 1 });
  }
}

export function listSecuencias({ dominio } = {}) {
  if (dominio) {
    return secuenciaRepo.findAll({ where: 'dominio = ?', params: [dominio] });
  }
  return secuenciaRepo.findAll();
}

export function createSecuencia(b) {
  const valid = secuenciaRepo.validate({
    codigo: b.codigo,
    nombre: b.nombre,
    dominio: b.dominio || 'general',
    prefijo: b.prefijo ?? '',
    sufijo: b.sufijo ?? '',
    padding: b.padding ?? 8,
    siguiente_numero: b.siguiente_numero ?? 1,
    usa_punto_venta: b.usa_punto_venta ?? true,
    formato_anio: b.formato_anio ?? false,
    anio_vigente: b.anio_vigente ?? 0,
    activo: b.activo ?? true,
  });
  return secuenciaRepo.create(valid);
}

export function updateSecuencia(id, b) {
  const valid = secuenciaRepo.validate(b, { partial: true });
  return secuenciaRepo.update(id, valid);
}

export function deleteSecuencia(id) {
  return secuenciaRepo.delete(id);
}

export function ensureSecuenciaForTipoComprobante(tc, { siguienteNumero = null } = {}) {
  const seqCodigo = `cbte:${tc.code}`;
  // La fila canónica es la base (sin PV): sin ese filtro .get() puede devolver
  // el clon de otro punto de venta y la resolución por PV numera la serie ajena.
  let seq = secuenciaRepo.query().where('codigo', seqCodigo).whereNull('punto_venta_id').get()
    || secuenciaRepo.query().where('tipo_comprobante_code', tc.code).whereNull('punto_venta_id').get();
  if (!seq) {
    const id = createSecuencia({
      codigo: seqCodigo,
      nombre: `Comprobante ${tc.label || tc.nombre || tc.code}`,
      dominio: Number(tc.usa_ventas ?? 1) ? 'ventas' : 'compras',
      prefijo: tc.prefijo || String(tc.code).replace(/-/g, ''),
      sufijo: '',
      padding: 8,
      siguiente_numero: Math.max(1, Number(siguienteNumero || 1)),
      usa_punto_venta: tc.caracter === CARACTERES_DOCUMENTO.INTERNO ? 0 : 1,
      tipo_comprobante_code: tc.code,
      activo: tc.activo ?? 1,
    });
    seq = secuenciaRepo.findById(id);
  }
  return seq;
}

export function listTiposComprobante({ activo, clase, ambito } = {}) {
  const qb = tipoComprobanteRepo.query().orderBy('orden', 'ASC').orderBy('id', 'ASC');
  if (activo === 1 || activo === '1' || activo === true || activo === 'true') qb.where('activo', 1);
  if (clase) qb.where('clase', clase);
  if (ambito === 'ventas') qb.where('usa_ventas', 1);
  if (ambito === 'compras') qb.where('usa_compras', 1);
  const rows = qb.all();
  const seqs = secuenciaRepo.findAll();
  const seqByCode = new Map();
  for (const s of seqs) {
    if (s.tipo_comprobante_code) seqByCode.set(s.tipo_comprobante_code, s);
    else if (String(s.codigo || '').startsWith('cbte:')) seqByCode.set(String(s.codigo).slice(5), s);
  }
  return rows.map(tc => {
    const seq = seqByCode.get(tc.code) || null;
    return {
      ...tc,
      group: tc.grupo,
      seqBase: tc.clase === 'nota_credito' ? 'nc_venta' : tc.clase === 'nota_debito' ? 'nd_venta' : 'venta',
      secuencia_id: seq?.id || null,
      secuencia_codigo: seq?.codigo || `cbte:${tc.code}`,
      siguiente_numero: Number(seq?.siguiente_numero || 1),
    };
  });
}

export function createTipoComprobante(b = {}) {
  const code = String(b.code || '').trim().toUpperCase();
  if (!code) throw new Error('El código de comprobante es obligatorio');
  const nombre = String(b.nombre || '').trim();
  if (!nombre) throw new Error('El nombre del comprobante es obligatorio');
  const codigoAfip = String(b.codigo_afip || '').trim();
  const label = String(b.label || (codigoAfip ? `${codigoAfip} · ${nombre}` : `${code} · ${nombre}`)).trim();
  const valid = tipoComprobanteRepo.validate({
    code,
    codigo_afip: codigoAfip,
    nombre,
    label,
    clase: b.clase || 'factura',
    caracter: b.caracter || 'interno',
    letra: b.letra || 'X',
    grupo: b.grupo || 'Comprobantes Internos',
    prefijo: String(b.prefijo || code.replace(/-/g, '')).trim(),
    usa_ventas: b.usa_ventas ?? 1,
    usa_compras: b.usa_compras ?? 1,
    activo: b.activo ?? 1,
    orden: Number(b.orden ?? 500),
  });
  return tipoComprobanteRepo.transaction(() => {
    const id = tipoComprobanteRepo.create(valid);
    const created = tipoComprobanteRepo.findById(id);
    ensureSecuenciaForTipoComprobante(created, { siguienteNumero: b.siguiente_numero });
    return id;
  });
}

export function updateTipoComprobante(id, b = {}) {
  const existing = tipoComprobanteRepo.findById(id);
  if (!existing) return false;
  const patch = { ...b };
  const nextSeqNum = patch.siguiente_numero !== undefined ? Number(patch.siguiente_numero) : undefined;
  delete patch.siguiente_numero;
  delete patch.secuencia_id;
  delete patch.secuencia_codigo;
  delete patch.group;
  delete patch.seqBase;
  if (patch.grupo === undefined && b.group !== undefined) patch.grupo = b.group;

  const valid = tipoComprobanteRepo.validate(patch, { partial: true });
  return tipoComprobanteRepo.transaction(() => {
    if (Object.keys(valid).length > 0) {
      tipoComprobanteRepo.update(id, valid);
    }
    const updated = tipoComprobanteRepo.findById(id);
    const seq = ensureSecuenciaForTipoComprobante(updated);
    const seqPatch = {};
    if (valid.prefijo !== undefined) seqPatch.prefijo = updated.prefijo;
    if (valid.activo !== undefined) seqPatch.activo = updated.activo;
    if (valid.usa_ventas !== undefined || valid.usa_compras !== undefined) {
      seqPatch.dominio = Number(updated.usa_ventas ?? 1) ? 'ventas' : 'compras';
    }
    if (nextSeqNum !== undefined && Number.isFinite(nextSeqNum) && nextSeqNum >= 1) {
      seqPatch.siguiente_numero = Math.floor(nextSeqNum);
    }
    if (Object.keys(seqPatch).length > 0 && seq) {
      secuenciaRepo.update(seq.id, seqPatch);
    }
    return true;
  });
}

// --- Secuencias: resolución canónica y avance atómico (Plan §13) ---
// Sin alias legados ni escaneo de máximos: la fila canónica vigente es la
// única fuente del próximo número. El genérico INT se normaliza al canónico
// interno según la clase inferida del tipo recibido.

function buscarTipoComprobantePorCodigo(code) {
  if (!code) return null;
  return tipoComprobanteRepo.query().where('code', String(code).trim().toUpperCase()).get() || null;
}

function resolverCodigoSecuencia(tipo, code = null) {
  const tipoStr = String(tipo || '').trim();
  let rawCode = code || (tipoStr.startsWith('cbte:') ? tipoStr.slice(5) : null);
  if (String(rawCode || '').trim().toUpperCase() === 'INT' || (!rawCode && tipoStr.toUpperCase() === 'INT')) {
    const tipoMin = tipoStr.toLowerCase();
    rawCode = tipoMin.startsWith('nc_') ? 'NCX' : tipoMin.startsWith('nd_') ? 'NDX' : 'FX';
  }
  const tc = buscarTipoComprobantePorCodigo(rawCode) || buscarTipoComprobantePorCodigo(tipoStr);
  if (tc) return { seqCodigo: `cbte:${tc.code}`, tc };
  return { seqCodigo: tipoStr, tc: null };
}

function resolverPuntoVentaSecuencia(empId, puntoVentaNum, puntoVentaId) {
  const scopedPvRepo = puntoVentaRepo.withEmpresa(empId);
  let pv = null;
  if (puntoVentaId) pv = scopedPvRepo.findById(Number(puntoVentaId));
  else if (puntoVentaNum) pv = scopedPvRepo.query().where('numero', parseInt(puntoVentaNum, 10)).first();
  if (!pv) {
    pv = scopedPvRepo.query().where('activo', 1).orderBy('es_default', 'DESC').orderBy('numero', 'ASC').first();
  }
  return pv;
}

const FORMATOS_SECUENCIA_INTERNA = Object.freeze({
  compra: { prefijo: 'CCI', padding: 8, usa_punto_venta: 0, dominio: DOMINIOS_COMERCIALES.COMPRAS, nombre: 'Facturas de Compra Internas' },
  nc_compra: { prefijo: 'CNC', padding: 8, usa_punto_venta: 0, dominio: DOMINIOS_COMERCIALES.COMPRAS, nombre: 'Notas de Crédito Compra Internas' },
  nd_compra: { prefijo: 'CND', padding: 8, usa_punto_venta: 0, dominio: DOMINIOS_COMERCIALES.COMPRAS, nombre: 'Notas de Débito Compra Internas' },
  cobro: { prefijo: 'RC', padding: 8, usa_punto_venta: 0, dominio: DOMINIOS_COMERCIALES.TESORERIA, nombre: 'Recibos de Cobro' },
  pago: { prefijo: 'OP', padding: 8, usa_punto_venta: 0, dominio: DOMINIOS_COMERCIALES.TESORERIA, nombre: 'Órdenes de Pago' },
  remito_fiscal: { prefijo: 'REM', padding: 8, usa_punto_venta: 1, dominio: DOMINIOS_COMERCIALES.INVENTARIO, nombre: 'Remitos Fiscales R' },
  retencion: { prefijo: 'RET-', padding: 8, usa_punto_venta: 0, dominio: DOMINIOS_COMERCIALES.TESORERIA, nombre: 'Certificados de Retención' },
  operacion_stock: { prefijo: 'STK-', padding: 5, usa_punto_venta: 0, dominio: DOMINIOS_COMERCIALES.INVENTARIO, nombre: 'Operaciones de Stock' },
  orden: { prefijo: 'OP-', padding: 5, usa_punto_venta: 0, dominio: DOMINIOS_COMERCIALES.PRODUCCION, nombre: 'Órdenes de Producción' },
  orden_compra: { prefijo: 'OC-', padding: 6, usa_punto_venta: 0, dominio: DOMINIOS_COMERCIALES.COMPRAS, nombre: 'Órdenes de Compra' },
  asiento: { prefijo: 'ASI-', padding: 6, usa_punto_venta: 0, dominio: DOMINIOS_COMERCIALES.CONTABILIDAD, nombre: 'Asientos Contables' },
  legajo: { prefijo: 'LEG-', padding: 3, usa_punto_venta: 0, dominio: DOMINIOS_COMERCIALES.RRHH, nombre: 'Legajos de Empleados' },
});

function crearFilaSecuenciaSemilla(scopedSeqRepo, empId, seqCodigo) {
  const formato = FORMATOS_SECUENCIA_INTERNA[seqCodigo];
  if (!formato) return null;
  const id = scopedSeqRepo.create({
    empresa_id: empId,
    codigo: seqCodigo,
    nombre: formato.nombre,
    dominio: formato.dominio,
    prefijo: formato.prefijo,
    sufijo: '',
    padding: formato.padding,
    siguiente_numero: 1,
    usa_punto_venta: formato.usa_punto_venta,
    punto_venta_id: null,
    tipo_comprobante_code: '',
    activo: 1,
  });
  return scopedSeqRepo.findById(id);
}

function secuenciaRequierePuntoVenta(scopedSeqRepo, seqCodigo, tc) {
  if (tc) return tc.caracter !== CARACTERES_DOCUMENTO.INTERNO;
  const formato = FORMATOS_SECUENCIA_INTERNA[seqCodigo];
  if (formato) return Boolean(formato.usa_punto_venta);
  const previa = scopedSeqRepo.query().where('codigo', seqCodigo).first();
  return previa ? Boolean(previa.usa_punto_venta) : true;
}

function resolverFilaSecuencia(scopedSeqRepo, empId, seqCodigo, tc, pv) {
  if (!secuenciaRequierePuntoVenta(scopedSeqRepo, seqCodigo, tc)) {
    let seqSinPv = scopedSeqRepo.query().where('codigo', seqCodigo).whereNull('punto_venta_id').where('activo', 1).first()
      || (tc ? ensureSecuenciaForTipoComprobante(tc) : null)
      || crearFilaSecuenciaSemilla(scopedSeqRepo, empId, seqCodigo);
    if (!seqSinPv) {
      seqSinPv = scopedSeqRepo.query().where('codigo', seqCodigo).where('activo', 1)
        .orderBy('siguiente_numero', 'DESC').first() || null;
    }
    return seqSinPv;
  }
  let seq = pv?.id
    ? scopedSeqRepo.query().where('codigo', seqCodigo).where('punto_venta_id', pv.id).where('activo', 1).first()
    : null;
  if (!seq) {
    seq = scopedSeqRepo.query().where('codigo', seqCodigo).whereNull('punto_venta_id').where('activo', 1).first()
      || (tc ? ensureSecuenciaForTipoComprobante(tc) : null)
      || crearFilaSecuenciaSemilla(scopedSeqRepo, empId, seqCodigo);
    if (seq && seq.usa_punto_venta && pv?.id && !seq.punto_venta_id) {
      const clonedId = scopedSeqRepo.create({
        empresa_id: empId,
        codigo: seq.codigo,
        nombre: `${seq.nombre} (PV ${String(pv.numero).padStart(4, '0')})`,
        dominio: seq.dominio,
        prefijo: seq.prefijo,
        sufijo: seq.sufijo,
        padding: seq.padding,
        siguiente_numero: Number(pv.es_default) === 1 ? Number(seq.siguiente_numero || 1) : 1,
        usa_punto_venta: 1,
        punto_venta_id: pv.id,
        tipo_comprobante_code: seq.tipo_comprobante_code || '',
        activo: 1,
      });
      seq = scopedSeqRepo.findById(clonedId);
    }
  }
  return seq;
}

function avanzarSecuenciaAtomico(scopedSeqRepo, seqId, piso) {
  return scopedSeqRepo.advanceMaxReturning(seqId, 'siguiente_numero', piso);
}

function empujarSecuenciaAtomico(scopedSeqRepo, seqId, siguienteMinimo) {
  scopedSeqRepo.pushMax(seqId, 'siguiente_numero', siguienteMinimo);
}

export function getNextNumeroDocumento(tipo, puntoVentaNum, { advance = false, code = null, puntoVentaId = null, empresaId = null } = {}) {
  const empId = Number(empresaId ?? getActiveEmpresaId() ?? 1);
  const scopedSeqRepo = secuenciaRepo.withEmpresa(empId);
  const { seqCodigo, tc } = resolverCodigoSecuencia(tipo, code);
  const pv = resolverPuntoVentaSecuencia(empId, puntoVentaNum, puntoVentaId);
  const seq = resolverFilaSecuencia(scopedSeqRepo, empId, seqCodigo, tc, pv);
  if (!seq) {
    throw new Error(`Secuencia no configurada para el tipo "${String(tipo || code || '').trim()}". Cargala en Configuración de secuencias.`);
  }

  const prefijo = String(seq.prefijo || '');
  const sufijo = String(seq.sufijo || '');
  const padding = Math.max(1, Number(seq.padding || 8));
  const usaPv = Boolean(seq.usa_punto_venta);
  const pvNum = usaPv ? (pv?.numero || parseInt(puntoVentaNum, 10) || 1) : null;

  // Formato año-número (solo secuencias sin punto de venta): el correlativo
  // se reinicia cada año y el número sale como PREFIJO-AAAA-0001. Con PV el
  // formato fiscal no se toca nunca.
  const usarAnio = !usaPv && Boolean(seq.formato_anio);
  const anioActual = new Date().getFullYear();
  let piso = Math.max(1, Number(seq.siguiente_numero || 1));
  if (usarAnio && Number(seq.anio_vigente || 0) !== anioActual) {
    piso = 1;
    if (advance) {
      scopedSeqRepo.update(seq.id, { anio_vigente: anioActual, siguiente_numero: 1 });
    }
  }
  let nextNumber = piso;
  if (advance) {
    const asignado = avanzarSecuenciaAtomico(scopedSeqRepo, seq.id, piso);
    if (asignado !== null) {
      nextNumber = asignado;
    } else {
      scopedSeqRepo.update(seq.id, { siguiente_numero: piso + 1 });
    }
  }
  const compPad = String(nextNumber).padStart(padding, '0');
  const pvPart = usaPv ? ` ${String(pvNum).padStart(4, '0')}-` : '';
  const prefijoLimpio = prefijo.trim();
  const anioPart = usarAnio
    ? `${prefijoLimpio && !prefijoLimpio.endsWith('-') && !prefijoLimpio.endsWith(' ') ? '-' : ''}${anioActual}-`
    : '';
  return {
    numero: `${prefijoLimpio}${pvPart}${anioPart}${compPad}${sufijo}`,
    punto_venta: pvNum,
    punto_venta_id: pv?.id || null,
    empresa_id: empId,
    prefijo,
    sufijo,
    padding,
    dominio: seq?.dominio || 'general',
    siguiente: nextNumber,
  };
}

export function obtenerSiguienteNumero({ empresaId = null, tipoComprobanteCode = null, tipo = '', puntoVentaId = null, puntoVentaNumero = null } = {}) {
  return getNextNumeroDocumento(tipo, puntoVentaNumero, {
    advance: false,
    code: tipoComprobanteCode,
    puntoVentaId,
    empresaId,
  });
}

export function reservarNumero({ empresaId = null, tipoComprobanteCode = null, tipo = '', puntoVentaId = null, puntoVentaNumero = null } = {}) {
  return getNextNumeroDocumento(tipo, puntoVentaNumero, {
    advance: true,
    code: tipoComprobanteCode,
    puntoVentaId,
    empresaId,
  });
}

export function resolveNumeroDocumento(tipo, rawNumero, puntoVentaNum = null, { advance = true, code = null } = {}) {
  const raw = String(rawNumero || '').trim();
  if (!raw || raw.endsWith('-')) {
    return getNextNumeroDocumento(tipo, puntoVentaNum, { advance, code }).numero;
  }
  if (advance) {
    const empId = Number(getActiveEmpresaId() ?? 1) || 1;
    const scopedSeqRepo = secuenciaRepo.withEmpresa(empId);
    const { seqCodigo, tc } = resolverCodigoSecuencia(tipo, code);
    const pv = resolverPuntoVentaSecuencia(empId, puntoVentaNum, null);
    const seq = resolverFilaSecuencia(scopedSeqRepo, empId, seqCodigo, tc, pv);
    if (seq) {
      const m = raw.match(/(\d+)$/);
      const n = m ? parseInt(m[1], 10) : 0;
      if (n > 0) {
        empujarSecuenciaAtomico(scopedSeqRepo, seq.id, n + 1);
      }
    }
  }
  return raw;
}

export function listImpuestos({ aplica_a, tipo, solo_activos } = {}) {
  const qb = impuestoConfigRepo.query();
  if (solo_activos) qb.where('activo', 1);
  if (tipo) qb.where('tipo', tipo);
  if (aplica_a && aplica_a !== 'ambos') qb.whereIn('aplica_a', ['ambos', aplica_a]);
  return qb.orderBy('tipo', 'ASC').orderBy('alicuota_defecto', 'DESC').orderBy('nombre', 'ASC').all();
}

const CODIGO_PADRE_POR_TIPO_IMPUESTO = Object.freeze({
  [TIPOS_IMPUESTO.PERCEPCION]: '1.1.05',
  [TIPOS_IMPUESTO.RETENCION]: '2.1.03',
  [TIPOS_IMPUESTO.OTRO]: '5.2.05',
});

// Mismo criterio que la subcuenta automática de cuentas de tesorería: padre por
// tipo, código correlativo, tipo y naturaleza heredados, reutilización por
// nombre bajo el mismo padre. Sin padre en el plan devuelve null y el impuesto
// queda con los defaults de empresa por tipo y lado.
function asegurarSubcuentaImpuesto(nombre, tipo) {
  const padreCodigo = CODIGO_PADRE_POR_TIPO_IMPUESTO[tipo];
  if (!padreCodigo) return null;
  const padre = planCuentaRepo.query().where('codigo', padreCodigo).get() || null;
  if (!padre) return null;
  const existente = planCuentaRepo.query().where('padre_id', padre.id).where('nombre', nombre).get();
  if (existente && Number(existente.activo) !== 0) {
    if (Number(padre.imputable) !== 0) planCuentaRepo.update(padre.id, { imputable: 0 });
    return existente;
  }
  const hijos = planCuentaRepo.query().where('padre_id', padre.id).all();
  let maxN = 0;
  for (const h of hijos) {
    const m = /\.(\d+)$/.exec(String(h.codigo || ''));
    if (m) maxN = Math.max(maxN, Number(m[1]));
  }
  const codigo = `${padre.codigo}.${String(maxN + 1).padStart(2, '0')}`;
  const id = planCuentaRepo.create({
    codigo,
    nombre,
    tipo: padre.tipo,
    naturaleza: padre.naturaleza,
    imputable: 1,
    padre_id: padre.id,
    activo: 1,
  });
  if (Number(padre.imputable) !== 0) planCuentaRepo.update(padre.id, { imputable: 0 });
  return planCuentaRepo.findById(id);
}

// Id de tributo sugerido según la tabla oficial FEParamGetTiposTributos;
// editable por impuesto en la grilla. El IVA no lleva tributo en el comprobante.
function sugerirTributoAfipId(nombre, tipo) {
  const txt = String(nombre || '').toLowerCase();
  if (txt.includes('iibb') || txt.includes('ingresos brutos')) return tipo === TIPOS_IMPUESTO.PERCEPCION ? 7 : 5;
  if (txt.includes('municipal')) return tipo === TIPOS_IMPUESTO.PERCEPCION ? 8 : 3;
  if (txt.includes('interno')) return 4;
  if (tipo === TIPOS_IMPUESTO.PERCEPCION && txt.includes('iva')) return 6;
  if (txt.includes('ganancia') || txt.includes('nacional')) return 1;
  return 99;
}

export function createImpuesto(b) {
  const nombre = (b.nombre || '').trim();
  if (!nombre) throw new Error('El nombre del impuesto es obligatorio');
  const tipoCrudo = b.tipo === 'impuesto_interno' ? TIPOS_IMPUESTO.OTRO : b.tipo;
  const tipo = [TIPOS_IMPUESTO.IVA, TIPOS_IMPUESTO.PERCEPCION, TIPOS_IMPUESTO.RETENCION, TIPOS_IMPUESTO.OTRO].includes(tipoCrudo) ? tipoCrudo : TIPOS_IMPUESTO.PERCEPCION;
  const aplicaA = ['compras', 'ventas', 'ambos'].includes(b.aplica_a) ? b.aplica_a : 'ambos';
  const baseCalc = ['neto', 'total', 'manual', 'fijo'].includes(b.base_calculo) ? b.base_calculo : 'neto';
  return impuestoConfigRepo.transaction(() => {
    let cuentaContableId = b.cuenta_contable_id ? Number(b.cuenta_contable_id) : null;
    if (!cuentaContableId && tipo !== TIPOS_IMPUESTO.IVA) {
      cuentaContableId = asegurarSubcuentaImpuesto(nombre, tipo)?.id || null;
    }
    return impuestoConfigRepo.create({
      nombre,
      codigo: (b.codigo || '').trim().toUpperCase(),
      tipo,
      aplica_a: aplicaA,
      alicuota_defecto: Math.max(0, Number(b.alicuota_defecto) || 0),
      base_calculo: baseCalc,
      jurisdiccion_codigo: (b.jurisdiccion_codigo || '').trim(),
      codigo_regimen: (b.codigo_regimen || '').trim(),
      minimo_no_imponible: Math.max(0, Number(b.minimo_no_imponible) || 0),
      cuenta_contable_id: cuentaContableId,
      tributo_afip_id: tipo === TIPOS_IMPUESTO.IVA
        ? null
        : (b.tributo_afip_id ? Number(b.tributo_afip_id) : sugerirTributoAfipId(nombre, tipo)),
      incluido_en_precio: b.incluido_en_precio ? 1 : 0,
      activo: 1,
    });
  });
}

export function updateImpuesto(id, b) {
  const ex = impuestoConfigRepo.findById(id);
  if (!ex) return false;
  impuestoConfigRepo.update(id, {
    nombre: b.nombre !== undefined ? (b.nombre.trim() || ex.nombre) : ex.nombre,
    codigo: b.codigo !== undefined ? b.codigo.trim().toUpperCase() : ex.codigo,
    tipo: ['iva', 'percepcion', 'retencion', 'otro'].includes(b.tipo === 'impuesto_interno' ? 'otro' : b.tipo) ? (b.tipo === 'impuesto_interno' ? 'otro' : b.tipo) : ex.tipo,
    aplica_a: ['compras', 'ventas', 'ambos'].includes(b.aplica_a) ? b.aplica_a : ex.aplica_a,
    alicuota_defecto: b.alicuota_defecto !== undefined ? Math.max(0, Number(b.alicuota_defecto) || 0) : ex.alicuota_defecto,
    base_calculo: ['neto', 'total', 'manual', 'fijo'].includes(b.base_calculo) ? b.base_calculo : ex.base_calculo,
    jurisdiccion_codigo: b.jurisdiccion_codigo !== undefined ? (b.jurisdiccion_codigo || '').trim() : (ex.jurisdiccion_codigo || ''),
    codigo_regimen: b.codigo_regimen !== undefined ? (b.codigo_regimen || '').trim() : (ex.codigo_regimen || ''),
    minimo_no_imponible: b.minimo_no_imponible !== undefined ? Math.max(0, Number(b.minimo_no_imponible) || 0) : (ex.minimo_no_imponible || 0),
    cuenta_contable_id: b.cuenta_contable_id !== undefined ? (b.cuenta_contable_id ? Number(b.cuenta_contable_id) : null) : ex.cuenta_contable_id,
    tributo_afip_id: b.tributo_afip_id !== undefined ? (b.tributo_afip_id ? Number(b.tributo_afip_id) : null) : (ex.tributo_afip_id ?? null),
    incluido_en_precio: b.incluido_en_precio !== undefined ? (b.incluido_en_precio ? 1 : 0) : (Number(ex.incluido_en_precio) || 0),
    activo: b.activo !== undefined ? (b.activo ? 1 : 0) : ex.activo,
  });
  return true;
}

export function deleteImpuesto(id) {
  return defaultConfigService.deleteImpuesto(id);
}

export class ConfigService {
  constructor(deps = {}) {
    this.secuenciaRepo = deps.secuenciaRepo || secuenciaRepo;
    this.etapaConfigRepo = deps.etapaConfigRepo || etapaConfigRepo;
    this.empresaRepo = deps.empresaRepo || empresaRepo;
    this.empresasRepo = deps.empresasRepo || (deps.empresaRepo ? null : empresasRepo);
    this.categoriaRepo = deps.categoriaRepo || categoriaRepo;
    this.unidadRepo = deps.unidadRepo || unidadRepo;
    this.varianteRepo = deps.varianteRepo || varianteRepo;
    this.impuestoConfigRepo = deps.impuestoConfigRepo || impuestoConfigRepo;
    this.puntoVentaRepo = deps.puntoVentaRepo || puntoVentaRepo;
    this.puntoVentaCaiRepo = deps.puntoVentaCaiRepo || puntoVentaCaiRepo;
  }

  getEmpresaConfig(empresaId = null) {
    const empId = Number(empresaId || getActiveEmpresaId() || 1);
    const row = this.empresasRepo?.findById?.(empId) || (empId === 1 ? this.empresaRepo.findById(1) : null);
    return row ? sanitizeEmpresaRow(row) : null;
  }

  listImpuestos() {
    return this.impuestoConfigRepo.findAll();
  }

  deleteImpuesto(id) {
    this.impuestoConfigRepo.delete(id);
  }

  migrateLegacyPuntoVentaCais() {
    if (typeof this.puntoVentaRepo?.findAll !== 'function' || typeof this.puntoVentaCaiRepo?.findAll !== 'function') return;
    const pvs = this.puntoVentaRepo.findAll();
    const existentes = this.puntoVentaCaiRepo.findAll();
    const pvIdsConCai = new Set(existentes.map(c => Number(c.punto_venta_id)));
    for (const pv of pvs) {
      const legacyCai = String(pv.cai || '').trim();
      if (!legacyCai || pvIdsConCai.has(Number(pv.id))) continue;
      this.puntoVentaCaiRepo.create({
        punto_venta_id: pv.id,
        tipo_comprobante_code: 'REM-R',
        cai: legacyCai,
        fecha_vencimiento: String(pv.cai_vto || '').trim() || '2099-12-31',
        numero_desde: 1,
        numero_hasta: 99999999,
        activo: 1,
        observaciones: 'Migrado desde Punto de Venta',
      });
      pvIdsConCai.add(Number(pv.id));
    }
  }

  listPuntoVentaCais(puntoVentaId = null) {
    this.migrateLegacyPuntoVentaCais();
    const rows = this.puntoVentaCaiRepo.findAll();
    const pvs = typeof this.puntoVentaRepo?.findAll === 'function' ? this.puntoVentaRepo.findAll() : [];
    const pvById = new Map(pvs.map(p => [Number(p.id), p]));
    const filtered = puntoVentaId
      ? rows.filter(r => Number(r.punto_venta_id) === Number(puntoVentaId))
      : rows;
    return filtered
      .map((r) => {
        const pv = pvById.get(Number(r.punto_venta_id));
        return {
          ...r,
          punto_venta_numero: pv?.numero ?? null,
          punto_venta_nombre: pv?.nombre ?? '',
        };
      })
      .sort((a, b) => {
        if (Number(a.punto_venta_id) !== Number(b.punto_venta_id)) {
          return Number(a.punto_venta_id) - Number(b.punto_venta_id);
        }
        const cmpTipo = String(a.tipo_comprobante_code || '').localeCompare(String(b.tipo_comprobante_code || ''));
        if (cmpTipo !== 0) return cmpTipo;
        const cmpVto = String(b.fecha_vencimiento || '').localeCompare(String(a.fecha_vencimiento || ''));
        if (cmpVto !== 0) return cmpVto;
        return Number(b.id || 0) - Number(a.id || 0);
      });
  }

  savePuntoVentaCai(data = {}) {
    const id = data.id ? Number(data.id) : null;
    const existing = id ? this.puntoVentaCaiRepo.findById(id) : null;
    if (id && !existing) return null;

    const puntoVentaId = data.punto_venta_id !== undefined
      ? Number(data.punto_venta_id)
      : Number(existing?.punto_venta_id);
    if (!puntoVentaId) throw new Error('Debe seleccionar un punto de venta válido.');
    const pv = this.puntoVentaRepo.findById(puntoVentaId);
    if (!pv) throw new Error('Punto de venta no encontrado.');

    const tipoCode = String(
      data.tipo_comprobante_code !== undefined
        ? data.tipo_comprobante_code
        : (existing?.tipo_comprobante_code || 'REM-R'),
    ).trim().toUpperCase();
    if (!tipoCode) throw new Error('El tipo de comprobante es obligatorio.');

    const cai = String(data.cai !== undefined ? data.cai : (existing?.cai || '')).trim();
    if (!/^\d{14}$/.test(cai)) {
      throw new Error('El CAI debe tener exactamente 14 dígitos numéricos.');
    }

    const fechaVto = String(
      data.fecha_vencimiento !== undefined
        ? data.fecha_vencimiento
        : (existing?.fecha_vencimiento || ''),
    ).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaVto) || Number.isNaN(Date.parse(`${fechaVto}T00:00:00Z`))) {
      throw new Error('La fecha de vencimiento del CAI es inválida (formato YYYY-MM-DD).');
    }

    const numeroDesde = Math.max(
      1,
      parseInt(data.numero_desde !== undefined ? data.numero_desde : (existing?.numero_desde ?? 1), 10) || 1,
    );
    const numeroHasta = Math.max(
      1,
      parseInt(data.numero_hasta !== undefined ? data.numero_hasta : (existing?.numero_hasta ?? 99999999), 10) || 99999999,
    );
    if (numeroDesde > numeroHasta) {
      throw new Error('El número "Desde" no puede ser mayor al número "Hasta".');
    }

    const activo = data.activo !== undefined
      ? (data.activo ? 1 : 0)
      : (existing ? Number(existing.activo) : 1);
    const observaciones = String(
      data.observaciones !== undefined ? data.observaciones : (existing?.observaciones || ''),
    ).trim();

    const payload = {
      punto_venta_id: puntoVentaId,
      tipo_comprobante_code: tipoCode,
      cai,
      fecha_vencimiento: fechaVto,
      numero_desde: numeroDesde,
      numero_hasta: numeroHasta,
      activo,
      observaciones,
    };

    if (id) {
      this.puntoVentaCaiRepo.update(id, payload);
      return id;
    }
    return this.puntoVentaCaiRepo.create(payload);
  }

  deletePuntoVentaCai(id) {
    this.puntoVentaCaiRepo.delete(Number(id));
  }

  resolverCaiVigente({
    puntoVentaId = null,
    puntoVentaNumero = null,
    tipoComprobanteCode = 'REM-R',
    fecha = null,
    numeroComprobante = null,
  } = {}) {
    this.migrateLegacyPuntoVentaCais();
    const targetDate = String(fecha || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const code = String(tipoComprobanteCode || 'REM-R').trim().toUpperCase();

    let pv = null;
    if (puntoVentaId) pv = this.puntoVentaRepo.findById(Number(puntoVentaId));
    else if (puntoVentaNumero) pv = this.puntoVentaRepo.where('numero', Number(puntoVentaNumero)).first();
    else pv = this.puntoVentaRepo.where('es_default', 1).first();
    if (!pv) return null;

    let nroComp = null;
    if (numeroComprobante !== null && numeroComprobante !== undefined && numeroComprobante !== '') {
      const parsed = parseComprobanteNumeroParts(numeroComprobante);
      nroComp = parsed.cbteNro ?? (parseInt(numeroComprobante, 10) || null);
    }

    const allCais = this.puntoVentaCaiRepo.findAll();
    const candidates = allCais
      .filter((c) => {
        if (Number(c.punto_venta_id) !== Number(pv.id)) return false;
        if (String(c.tipo_comprobante_code || '').trim().toUpperCase() !== code) return false;
        if (Number(c.activo) !== 1) return false;
        if (String(c.fecha_vencimiento || '') < targetDate) return false;
        if (nroComp !== null) {
          const desde = Number(c.numero_desde || 1);
          const hasta = Number(c.numero_hasta || 99999999);
          if (nroComp < desde || nroComp > hasta) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const cmpVto = String(b.fecha_vencimiento || '').localeCompare(String(a.fecha_vencimiento || ''));
        if (cmpVto !== 0) return cmpVto;
        return Number(b.id || 0) - Number(a.id || 0);
      });

    if (candidates.length > 0) {
      const best = candidates[0];
      return {
        id: best.id,
        cai: best.cai,
        fecha_vencimiento: best.fecha_vencimiento,
        numero_desde: best.numero_desde,
        numero_hasta: best.numero_hasta,
        punto_venta_id: pv.id,
        punto_venta_numero: pv.numero,
        tipo_comprobante_code: code,
      };
    }

    if (code === 'REM-R' && String(pv.cai || '').trim()) {
      const legacyVto = String(pv.cai_vto || '').trim();
      if (!legacyVto || legacyVto >= targetDate) {
        return {
          cai: String(pv.cai).trim(),
          fecha_vencimiento: legacyVto,
          numero_desde: 1,
          numero_hasta: 99999999,
          punto_venta_id: pv.id,
          punto_venta_numero: pv.numero,
          tipo_comprobante_code: code,
          legacy: true,
        };
      }
    }

    return null;
  }
}

export const defaultConfigService = new ConfigService();
