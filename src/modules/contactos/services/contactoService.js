import { db } from '../../../db.js';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { ESTADOS_VENTA, ESTADOS_COMPRA, ESTADOS_PAGO, ESTADOS_COBRO, CLASES_DOCUMENTO } from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import { applyListOptions } from '../../../routes/http.js';
import { getJurisdiccionByProvincia } from '../../../../public/lib/jurisdicciones.js';
import { soloDigitosDocumento, esCuitCuilValido, formatearCuitCuil, normalizarTipoDocumentoIdentidad } from '../../../../public/lib/ssotConstants.js';
import { armarDireccionParaGeocodificar } from '../../../core/geocodingService.js';
import { canonicalizeCondicionIva, normalizeRegimenIibb } from '../../afip/services/fiscalRules.js';

class ContactoRepository extends BaseRepository {
  constructor() {
    super({ model: MODELS.contactos });
  }
}

export const contactoRepo = new ContactoRepository();
export const categoriaContactoRepo = new BaseRepository({ model: MODELS.categorias_contactos });

function normalizarDocumentoContacto(tipoDoc, raw) {
  const texto = String(raw ?? '').trim();
  if (!texto) return '';
  const t = String(tipoDoc || 'CUIT').toUpperCase();
  if (t === 'CUIT' || t === 'CUIL' || t === 'CDI') {
    const d = soloDigitosDocumento(texto);
    if (d.length !== 11) throw new Error('El CUIT/CUIL debe tener 11 dígitos');
    if (!esCuitCuilValido(d)) throw new Error('El CUIT/CUIL no es válido: revisá el número');
    return formatearCuitCuil(d);
  }
  if (t === 'DNI') {
    const d = soloDigitosDocumento(texto);
    if (d.length < 7 || d.length > 9) throw new Error('El DNI debe tener entre 7 y 9 dígitos');
    return d;
  }
  return texto;
}

function coordenadaValida(valor, min, max, etiqueta) {
  if (valor === undefined || valor === null || String(valor).trim() === '') return null;
  const n = Number(valor);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`${etiqueta} fuera de rango (debe estar entre ${min} y ${max}).`);
  }
  return Number(n.toFixed(6));
}

function normalizeContactoPayload(b, fallback = {}) {
  const rawProvincia = b.provincia !== undefined ? (b.provincia || '').trim() : (fallback.provincia || '');
  const rawJuris = b.jurisdiccion_codigo !== undefined ? (b.jurisdiccion_codigo || '').trim() : (fallback.jurisdiccion_codigo || '');
  const jurMatch = getJurisdiccionByProvincia(rawProvincia || rawJuris);
  const tipoDocCrudo = b.tipo_documento !== undefined ? b.tipo_documento : (fallback.tipo_documento || 'CUIT');
  const tipoDoc = normalizarTipoDocumentoIdentidad(tipoDocCrudo) || String(tipoDocCrudo || 'CUIT').trim() || 'CUIT';
  return {
    nombre: b.nombre !== undefined ? (b.nombre || '').trim() : fallback.nombre,
    razon_social: b.razon_social !== undefined ? (b.razon_social || '').trim() : (fallback.razon_social || ''),
    tipo_documento: tipoDoc,
    cuit: normalizarDocumentoContacto(
      tipoDoc,
      b.cuit !== undefined ? b.cuit : (fallback.cuit || ''),
    ),
    condicion_iva: canonicalizeCondicionIva(b.condicion_iva !== undefined ? b.condicion_iva : (fallback.condicion_iva || 'Consumidor Final')),
    jurisdiccion_codigo: rawJuris || jurMatch?.codigo || '',
    iibb_numero: b.iibb_numero !== undefined ? (b.iibb_numero || '').trim() : (fallback.iibb_numero || ''),
    regimen_iibb: normalizeRegimenIibb(b.regimen_iibb !== undefined ? b.regimen_iibb : (fallback.regimen_iibb || '')),
    direccion: b.direccion !== undefined ? (b.direccion || '').trim() : (fallback.direccion || ''),
    direccion_fiscal: b.direccion_fiscal !== undefined ? (b.direccion_fiscal || '').trim() : (fallback.direccion_fiscal || ''),
    localidad: b.localidad !== undefined ? (b.localidad || '').trim() : (fallback.localidad || ''),
    provincia: jurMatch ? jurMatch.nombre : rawProvincia,
    codigo_postal: b.codigo_postal !== undefined ? (b.codigo_postal || '').trim() : (fallback.codigo_postal || ''),
    pais: b.pais !== undefined ? (b.pais || 'Argentina').trim() : (fallback.pais || 'Argentina'),
    contacto_nombre: b.contacto_nombre !== undefined ? (b.contacto_nombre || '').trim() : (fallback.contacto_nombre || ''),
    telefono: b.telefono !== undefined ? (b.telefono || '').trim() : (fallback.telefono || ''),
    email: b.email !== undefined ? (b.email || '').trim() : (fallback.email || ''),
    web: b.web !== undefined ? (b.web || '').trim() : (fallback.web || ''),
    banco: b.banco !== undefined ? (b.banco || '').trim() : (fallback.banco || ''),
    cbu_cvu: b.cbu_cvu !== undefined ? (b.cbu_cvu || '').trim() : (fallback.cbu_cvu || ''),
    alias: b.alias !== undefined ? (b.alias || '').trim() : (fallback.alias || ''),
    titular_cuenta: b.titular_cuenta !== undefined ? (b.titular_cuenta || '').trim() : (fallback.titular_cuenta || ''),
    es_proveedor: b.es_proveedor !== undefined ? (b.es_proveedor ? 1 : 0) : (fallback.es_proveedor ?? 0),
    es_cliente: b.es_cliente !== undefined ? (b.es_cliente ? 1 : 0) : (fallback.es_cliente ?? 0),
    es_taller: b.es_taller !== undefined ? (b.es_taller ? 1 : 0) : (fallback.es_taller ?? 0),
    parent_id: b.parent_id !== undefined ? (b.parent_id ? Number(b.parent_id) : null) : (fallback.parent_id ?? null),
    tipo_contacto: b.tipo_contacto !== undefined ? (b.tipo_contacto || 'principal') : (fallback.tipo_contacto || 'principal'),
    categoria: b.categoria !== undefined ? (b.categoria || '').trim() : (fallback.categoria || ''),
    termino_pago_id: b.termino_pago_id !== undefined ? (b.termino_pago_id ? Number(b.termino_pago_id) : null) : (fallback.termino_pago_id ?? null),
    termino_pago_compra_id: b.termino_pago_compra_id !== undefined ? (b.termino_pago_compra_id ? Number(b.termino_pago_compra_id) : null) : (fallback.termino_pago_compra_id ?? null),
    metodo_pago_id: b.metodo_pago_id !== undefined ? (b.metodo_pago_id ? Number(b.metodo_pago_id) : null) : (fallback.metodo_pago_id ?? null),
    lista_precio_id: b.lista_precio_id !== undefined ? (b.lista_precio_id ? Number(b.lista_precio_id) : null) : (fallback.lista_precio_id ?? null),
    limite_credito: b.limite_credito !== undefined ? Math.max(0, Number(b.limite_credito) || 0) : (fallback.limite_credito ?? 0),
    exento_retenciones: b.exento_retenciones !== undefined ? (b.exento_retenciones ? 1 : 0) : (fallback.exento_retenciones ?? 0),
    exento_retenciones_vto: b.exento_retenciones_vto !== undefined ? (b.exento_retenciones_vto || '').trim() : (fallback.exento_retenciones_vto || ''),
    observaciones: b.observaciones !== undefined ? (b.observaciones || '').trim() : (fallback.observaciones || ''),
    lat: b.lat !== undefined ? coordenadaValida(b.lat, -90, 90, 'La latitud') : (fallback.lat ?? null),
    lng: b.lng !== undefined ? coordenadaValida(b.lng, -180, 180, 'La longitud') : (fallback.lng ?? null),
    woo_id: b.woo_id !== undefined ? (b.woo_id ? Number(b.woo_id) : null) : (fallback.woo_id ?? null),
    meli_buyer_id: b.meli_buyer_id !== undefined ? (b.meli_buyer_id ? Number(b.meli_buyer_id) : null) : (fallback.meli_buyer_id ?? null),
    vendedor_usuario_id: b.vendedor_usuario_id !== undefined ? (b.vendedor_usuario_id ? Number(b.vendedor_usuario_id) : null) : (fallback.vendedor_usuario_id ?? null),
    comisionista_contacto_id: b.comisionista_contacto_id !== undefined ? (b.comisionista_contacto_id ? Number(b.comisionista_contacto_id) : null) : (fallback.comisionista_contacto_id ?? null),
    contrato_comision_id: b.contrato_comision_id !== undefined ? (b.contrato_comision_id ? Number(b.contrato_comision_id) : null) : (fallback.contrato_comision_id ?? null),
    activo: b.activo !== undefined ? (b.activo ? 1 : 0) : (fallback.activo ?? 1),
  };
}

function sumByContacto(rows, field, predicate = () => true, signFn = () => 1) {
  const totals = new Map();
  for (const row of rows) {
    if (!predicate(row)) continue;
    const key = Number(row.contacto_id);
    const tc = Number(row.tipo_cambio || 1) > 0 ? Number(row.tipo_cambio || 1) : 1;
    const val = (Number(row[field]) || 0) * tc * signFn(row);
    totals.set(key, (totals.get(key) || 0) + val);
  }
  return totals;
}

/**
 * Servicio de Contactos (SOLID):
 * - SRP: encapsula reglas de negocio de contactos y cálculo de saldos.
 * - DIP / LSP: depende de repositorios inyectables (BaseRepository o mocks en memoria).
 */
export class ContactoService {
  async geocodificarContacto(id) {
    const ex = this.contactoRepo.findById(Number(id));
    if (!ex) return null;
    const texto = armarDireccionParaGeocodificar(ex);
    if (!texto) throw new Error('El contacto no tiene dirección cargada para geocodificar.');
    const geocodeFn = this._geocodeFn || (await import('../../../core/geocodingService.js')).geocodificarDireccion;
    const { lat, lng, display_name } = await geocodeFn(texto);
    this.contactoRepo.update(ex.id, { lat, lng });
    return { id: ex.id, lat, lng, display_name };
  }
  constructor({
    contactoRepo: cRepo = contactoRepo,
    compraRepo = new BaseRepository({ model: MODELS.compras }),
    pagoRepo = new BaseRepository({ model: MODELS.pagos }),
    ventaRepo = new BaseRepository({ model: MODELS.ventas }),
    cobroRepo = new BaseRepository({ model: MODELS.cobros }),
    remitoRepo = new BaseRepository({ model: MODELS.operaciones_stock }),
    empleadoRepo = new BaseRepository({ model: MODELS.empleados }),
    categoriaContactoRepo: catRepo = categoriaContactoRepo,
    geocodeFn = null,
  } = {}) {
    this._geocodeFn = geocodeFn;
    this.categoriaContactoRepo = catRepo;
    this.contactoRepo = cRepo;
    this.compraRepo = compraRepo;
    this.pagoRepo = pagoRepo;
    this.ventaRepo = ventaRepo;
    this.cobroRepo = cobroRepo;
    this.remitoRepo = remitoRepo;
    this.empleadoRepo = empleadoRepo;
  }

  /** Rol Empleado derivado: existe legajo vinculado al contacto. */
  esEmpleadoDeContacto(contactoId) {
    if (!contactoId) return null;
    try {
      return this.empleadoRepo.query().where('contacto_id', Number(contactoId)).first() || null;
    } catch { return null; }
  }

  listContactos({ es_proveedor, es_cliente, es_taller, es_empleado, search, include_subcontactos = false, pagination = null, customFields = null } = {}) {
    const allContactos = this.contactoRepo.findAll();
    const byId = new Map(allContactos.map(c => [Number(c.id), c.nombre]));
    let rows = (!include_subcontactos || include_subcontactos === '0' || include_subcontactos === false)
      ? allContactos.filter(c => !c.parent_id)
      : allContactos;

    if (Number(es_proveedor) === 1 || es_proveedor === true) {
      rows = rows.filter(c => Number(c.es_proveedor) === 1 || Number(c.es_taller) === 1);
    }
    if (Number(es_cliente) === 1 || es_cliente === true) {
      rows = rows.filter(c => Number(c.es_cliente) === 1);
    }
    if (Number(es_taller) === 1 || es_taller === true) {
      rows = rows.filter(c => Number(c.es_taller) === 1);
    }
    const empleadosPorContacto = new Map();
    try {
      const emps = typeof this.empleadoRepo.query === 'function'
        ? this.empleadoRepo.query().select('contacto_id').all()
        : this.empleadoRepo.findAll();
      for (const e of emps) {
        if (e.contacto_id) empleadosPorContacto.set(Number(e.contacto_id), e);
      }
    } catch { /* sin legajos cargados */ }
    if (Number(es_empleado) === 1 || es_empleado === true) {
      rows = rows.filter(c => empleadosPorContacto.has(Number(c.id)));
    }
    if (search) {
      const q = String(search).toLowerCase();
      rows = rows.filter(c =>
        String(c.nombre || '').toLowerCase().includes(q) ||
        String(c.razon_social || '').toLowerCase().includes(q) ||
        String(c.cuit || '').toLowerCase().includes(q) ||
        String(c.categoria || '').toLowerCase().includes(q)
      );
    }

    const docSign = (r) => (r.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? -1 : 1);
    const comprasRows = typeof this.compraRepo.query === 'function'
      ? this.compraRepo.query().select('contacto_id, total, clase_documento').where('estado', ESTADOS_COMPRA.CONFIRMADO).all()
      : this.compraRepo.findWhere({ estado: ESTADOS_COMPRA.CONFIRMADO });
    const pagosRows = typeof this.pagoRepo.query === 'function'
      ? this.pagoRepo.query().select('contacto_id, monto').where('estado', ESTADOS_PAGO.CONFIRMADO).all()
      : this.pagoRepo.findWhere({ estado: ESTADOS_PAGO.CONFIRMADO });
    const ventasRows = typeof this.ventaRepo.query === 'function'
      ? this.ventaRepo.query().select('contacto_id, total, clase_documento, estado').whereIn('estado', [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA]).all()
      : this.ventaRepo.findAll().filter(v => v.estado === ESTADOS_VENTA.CONFIRMADA || v.estado === ESTADOS_VENTA.ENTREGADA);
    const cobrosRows = typeof this.cobroRepo.query === 'function'
      ? this.cobroRepo.query().select('contacto_id, monto').where('estado', ESTADOS_COBRO.CONFIRMADO).all()
      : this.cobroRepo.findWhere({ estado: ESTADOS_COBRO.CONFIRMADO });

    const comprasMap = sumByContacto(comprasRows, 'total', () => true, docSign);
    const pagosMap = sumByContacto(pagosRows, 'monto');
    const ventasMap = sumByContacto(ventasRows, 'total', () => true, docSign);
    const cobrosMap = sumByContacto(cobrosRows, 'monto');

    const mapped = rows.map(c => {
      const id = Number(c.id);
      const total_compras = comprasMap.get(id) || 0;
      const total_pagos = pagosMap.get(id) || 0;
      const total_ventas = ventasMap.get(id) || 0;
      const total_cobros = cobrosMap.get(id) || 0;
      return {
        ...c,
        es_empleado: empleadosPorContacto.has(id) ? 1 : 0,
        parent_nombre: c.parent_id ? (byId.get(Number(c.parent_id)) || '') : '',
        total_compras,
        total_pagos,
        total_ventas,
        total_cobros,
        saldo_proveedor: Number((total_compras - total_pagos).toFixed(2)),
        saldo_cliente: Number((total_ventas - total_cobros).toFixed(2)),
      };
    });
    return applyListOptions(mapped, { pagination, customFields, searchFields: ['nombre', 'razon_social', 'cuit', 'categoria'] });
  }

  getContactoById(id) {
    const c = this.contactoRepo.findById(id);
    if (!c) return null;
    const compras = this.compraRepo.findWhere({ contacto_id: c.id }, { orderBy: 'fecha DESC, id DESC' });
    const pagos = this.pagoRepo.findWhere({ contacto_id: c.id }, { orderBy: 'fecha DESC, id DESC' });
    const ventas = this.ventaRepo.findWhere({ contacto_id: c.id }, { orderBy: 'fecha DESC, id DESC' });
    const cobros = this.cobroRepo.findWhere({ contacto_id: c.id }, { orderBy: 'fecha DESC, id DESC' });
    const docSign = (x) => (x.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO ? -1 : 1);
    const getTc = (x) => (Number(x.tipo_cambio || 1) > 0 ? Number(x.tipo_cambio || 1) : 1);
    const totalCompras = compras.filter(x => x.estado === ESTADOS_COMPRA.CONFIRMADO).reduce((s, x) => s + Number(x.total || 0) * getTc(x) * docSign(x), 0);
    const totalPagos = pagos.filter(x => x.estado === ESTADOS_PAGO.CONFIRMADO).reduce((s, x) => s + Number(x.monto || 0) * getTc(x), 0);
    const totalVentas = ventas.filter(x => [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(x.estado)).reduce((s, x) => s + Number(x.total || 0) * getTc(x) * docSign(x), 0);
    const totalCobros = cobros.filter(x => x.estado === ESTADOS_COBRO.CONFIRMADO).reduce((s, x) => s + Number(x.monto || 0) * getTc(x), 0);

    const saldosPorMoneda = {};
    const addMoneda = (mon, tipo, delta) => {
      const m = String(mon || 'ARS').toUpperCase();
      if (!saldosPorMoneda[m]) saldosPorMoneda[m] = { saldo_cliente: 0, saldo_proveedor: 0 };
      saldosPorMoneda[m][tipo] = Number((saldosPorMoneda[m][tipo] + delta).toFixed(2));
    };
    for (const x of ventas) if ([ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(x.estado)) addMoneda(x.moneda, 'saldo_cliente', Number(x.total || 0) * docSign(x));
    for (const x of cobros) if (x.estado === ESTADOS_COBRO.CONFIRMADO) addMoneda(x.moneda, 'saldo_cliente', -Number(x.monto || 0));
    for (const x of compras) if (x.estado === ESTADOS_COMPRA.CONFIRMADO) addMoneda(x.moneda, 'saldo_proveedor', Number(x.total || 0) * docSign(x));
    for (const x of pagos) if (x.estado === ESTADOS_PAGO.CONFIRMADO) addMoneda(x.moneda, 'saldo_proveedor', -Number(x.monto || 0));

    const empleado = this.esEmpleadoDeContacto(c.id);
    const subcontactos = this.contactoRepo.findWhere({ parent_id: c.id });
    const parent = c.parent_id ? this.contactoRepo.findById(c.parent_id) : null;
    return {
      contacto: { ...c, es_empleado: empleado ? 1 : 0, empleado_id: empleado?.id || null, legajo: empleado?.legajo || '' },
      parent,
      subcontactos,
      compras,
      pagos,
      ventas,
      cobros,
      saldo_proveedor: Number((totalCompras - totalPagos).toFixed(2)),
      saldo_cliente: Number((totalVentas - totalCobros).toFixed(2)),
      saldos_por_moneda: saldosPorMoneda,
    };
  }

  createContacto(b) {
    const nombre = (b.nombre || '').trim();
    if (!nombre) throw new Error('El nombre del contacto es obligatorio');
    const payload = normalizeContactoPayload({ ...b, nombre });
    if (b.custom_fields !== undefined) payload.custom_fields = b.custom_fields;
    if (typeof this.contactoRepo.validate === 'function') {
      this.contactoRepo.validate(payload);
    }
    return this.contactoRepo.create(payload);
  }

  updateContacto(id, b) {
    const ex = this.contactoRepo.findById(id);
    if (!ex) return false;
    const payload = normalizeContactoPayload(b, ex);
    if (b.custom_fields !== undefined) payload.custom_fields = b.custom_fields;
    if (!payload.nombre) throw new Error('El nombre del contacto es obligatorio');
    if (typeof this.contactoRepo.validate === 'function') {
      this.contactoRepo.validate(payload, { partial: true });
    }
    this.contactoRepo.update(id, payload);
    return true;
  }

  deleteContacto(id) {
    const ex = this.contactoRepo.findById(id);
    if (!ex) return false;
    if (Number(ex.es_proveedor_a_definir) === 1) {
      throw new Error('El contacto «Proveedor a definir» es del sistema y no se puede eliminar');
    }
    const hasCompras = this.compraRepo.findWhere({ contacto_id: ex.id }, { limit: 1 }).length > 0;
    const hasVentas = this.ventaRepo.findWhere({ contacto_id: ex.id }, { limit: 1 }).length > 0;
    const hasRemitos = this.remitoRepo.findWhere({ contacto_id: ex.id }, { limit: 1 }).length > 0;
    if (hasCompras || hasVentas || hasRemitos) {
      throw new Error('No se puede eliminar el contacto porque tiene comprobantes asociados');
    }
    return this.contactoRepo.delete(id);
  }

  _normalizarNombreCategoriaContacto(nombre) {
    return String(nombre || '').trim().replace(/\s+/g, ' ');
  }

  listCategoriasContactos() {
    const conteo = new Map();
    for (const c of this.contactoRepo.findAll()) {
      const nombre = String(c.categoria || '').trim();
      if (nombre) conteo.set(nombre, (conteo.get(nombre) || 0) + 1);
    }
    return this.categoriaContactoRepo.query().orderBy('nombre', 'ASC').all()
      .map(cat => ({ ...cat, cantidad_contactos: conteo.get(String(cat.nombre || '').trim()) || 0 }));
  }

  createCategoriaContacto(b = {}) {
    const nombre = this._normalizarNombreCategoriaContacto(b.nombre);
    if (!nombre) throw new Error('El nombre de la categoría es obligatorio');
    const duplicada = this.categoriaContactoRepo.query().all()
      .find(c => String(c.nombre || '').trim().toLowerCase() === nombre.toLowerCase());
    if (duplicada) throw new Error('Ya existe una categoría de contactos con ese nombre');
    const id = this.categoriaContactoRepo.create({
      nombre,
      descripcion: String(b.descripcion || '').trim(),
      activo: b.activo !== undefined ? (b.activo ? 1 : 0) : 1,
    });
    return this.categoriaContactoRepo.findById(id);
  }

  updateCategoriaContacto(id, b = {}) {
    const ex = this.categoriaContactoRepo.findById(Number(id));
    if (!ex) return false;
    const nombreNuevo = b.nombre !== undefined ? this._normalizarNombreCategoriaContacto(b.nombre) : String(ex.nombre || '');
    if (!nombreNuevo) throw new Error('El nombre de la categoría es obligatorio');
    const duplicada = this.categoriaContactoRepo.query().all()
      .find(c => Number(c.id) !== Number(ex.id) && String(c.nombre || '').trim().toLowerCase() === nombreNuevo.toLowerCase());
    if (duplicada) throw new Error('Ya existe una categoría de contactos con ese nombre');
    const patch = {
      nombre: nombreNuevo,
      descripcion: b.descripcion !== undefined ? String(b.descripcion || '').trim() : (ex.descripcion || ''),
      activo: b.activo !== undefined ? (b.activo ? 1 : 0) : (ex.activo ?? 1),
    };
    return this.categoriaContactoRepo.transaction(() => {
      this.categoriaContactoRepo.update(ex.id, patch);
      if (nombreNuevo !== String(ex.nombre || '')) {
        for (const c of this.contactoRepo.query().where('categoria', String(ex.nombre)).all()) {
          this.contactoRepo.update(c.id, { categoria: nombreNuevo });
        }
      }
      return this.categoriaContactoRepo.findById(ex.id);
    });
  }

  /**
   * Identidad única entre canales de venta (§29 integraciones): busca un
   * contacto existente por id externo del canal, CUIT (normalizado, sin
   * depender del formato guardado) o email, en ese orden. Los canales lo
   * usan antes de crear un cliente nuevo para que la misma persona no se
   * duplique entre WooCommerce, Mercado Libre y la tienda propia.
   */
  buscarPorIdentidadCanal({ campoExterno = '', idExterno = null, cuit = '', email = '' } = {}) {
    if (['woo_id', 'meli_buyer_id'].includes(campoExterno) && Number(idExterno) > 0) {
      const porId = this.contactoRepo.query().where(campoExterno, Number(idExterno)).get();
      if (porId) return porId;
    }
    const doc = soloDigitosDocumento(String(cuit || ''));
    if (doc) {
      const encontrado = this.contactoRepo.query().where('cuit', '!=', '').all()
        .find((c) => soloDigitosDocumento(String(c.cuit || '')) === doc);
      if (encontrado) return encontrado;
    }
    const emailNorm = String(email || '').trim().toLowerCase();
    if (emailNorm) {
      const encontrado = this.contactoRepo.query().where('email', '!=', '').all()
        .find((c) => String(c.email || '').trim().toLowerCase() === emailNorm);
      if (encontrado) return encontrado;
    }
    return null;
  }

  deleteCategoriaContacto(id) {
    const ex = this.categoriaContactoRepo.findById(Number(id));
    if (!ex) return false;
    const enUso = this.contactoRepo.query().where('categoria', String(ex.nombre)).all().length;
    if (enUso > 0) {
      throw new Error(`No se puede eliminar la categoría porque hay ${enUso} contactos con ella. Renombrala o reasigná esos contactos primero.`);
    }
    return this.categoriaContactoRepo.delete(ex.id);
  }
}

export const defaultContactoService = new ContactoService();

export const listContactos = (filters) => defaultContactoService.listContactos(filters);
export const getContactoById = (id) => defaultContactoService.getContactoById(id);
export const createContacto = (b) => defaultContactoService.createContacto(b);
export const geocodificarContacto = (id) => defaultContactoService.geocodificarContacto(id);
export const updateContacto = (id, b) => defaultContactoService.updateContacto(id, b);
export const deleteContacto = (id) => defaultContactoService.deleteContacto(id);
export const buscarContactoPorIdentidad = (identidad) => defaultContactoService.buscarPorIdentidadCanal(identidad);
export const listCategoriasContactos = () => defaultContactoService.listCategoriasContactos();
export const createCategoriaContacto = (b) => defaultContactoService.createCategoriaContacto(b);
export const updateCategoriaContacto = (id, b) => defaultContactoService.updateCategoriaContacto(id, b);
export const deleteCategoriaContacto = (id) => defaultContactoService.deleteCategoriaContacto(id);
