import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import {
  ESTADOS_PRESTAMO,
  ESTADOS_CUOTA_PRESTAMO,
  ESTADOS_CARPETA_CREDITO_ITEM,
  TIPOS_DOCUMENTO_BANCARIO,
} from '../../../core/stateMachine.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const cut10 = (v) => String(v || '').trim().slice(0, 10);
const toId = (v) => (v ? Number(v) : null);

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Suma meses a una fecha ISO conservando el día, con tope al último día del mes destino. */
export function sumarMesesIso(fechaIso, meses) {
  const base = cut10(fechaIso);
  const m = base.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return base;
  const anio = Number(m[1]);
  const mes = Number(m[2]) - 1 + Number(meses || 0);
  const dia = Number(m[3]);
  const destino = new Date(Date.UTC(anio, mes, 1));
  const ultimoDia = new Date(Date.UTC(destino.getUTCFullYear(), destino.getUTCMonth() + 1, 0)).getUTCDate();
  destino.setUTCDate(Math.min(dia, ultimoDia));
  return destino.toISOString().slice(0, 10);
}

export const CHECKLIST_BANCARIO_DEFAULT = Object.freeze([
  { tipo: TIPOS_DOCUMENTO_BANCARIO.BALANCE, descripcion: 'Balance general' },
  { tipo: TIPOS_DOCUMENTO_BANCARIO.ESTADO_RESULTADOS, descripcion: 'Estado de resultados' },
  { tipo: TIPOS_DOCUMENTO_BANCARIO.LIBRO_IVA, descripcion: 'Libro IVA compras y ventas' },
  { tipo: TIPOS_DOCUMENTO_BANCARIO.FLUJO_CAJA, descripcion: 'Flujo de caja proyectado' },
  { tipo: TIPOS_DOCUMENTO_BANCARIO.ESTATUTO, descripcion: 'Estatuto y designación de autoridades' },
  { tipo: TIPOS_DOCUMENTO_BANCARIO.CONSTANCIAS, descripcion: 'Constancias impositivas y laborales' },
]);

const TIPOS_VALIDOS = new Set(Object.values(TIPOS_DOCUMENTO_BANCARIO));

export class PrestamoService {
  constructor(deps = {}) {
    this.prestamoRepo = deps.prestamoRepo || new BaseRepository({ model: MODELS.prestamos });
    this.cuotaRepo = deps.cuotaRepo || new BaseRepository({ model: MODELS.prestamo_cuotas });
    this.itemRepo = deps.itemRepo || new BaseRepository({ model: MODELS.carpeta_credito_items });
    this.carpetaRepo = deps.carpetaRepo || new BaseRepository({ model: MODELS.carpetas });
    this.bancoRepo = deps.bancoRepo || new BaseRepository({ model: MODELS.bancos });
  }

  /** Catálogo de bancos sembrado (principales de Argentina), para selects. */
  listBancos() {
    return this.bancoRepo.query().where('activo', 1).orderBy('nombre', 'ASC').all();
  }

  listPrestamos({ estado } = {}) {
    const qb = this.prestamoRepo.query('p')
      .select('p.*', "COALESCE(c.nombre, '') as contacto_nombre")
      .leftJoin('contactos', 'c', 'c.id', 'p.contacto_id')
      .orderBy('p.id', 'DESC');
    if (estado) qb.where('p.estado', estado);
    return qb.all().map((p) => {
      const cuotas = this.listCuotas(p.id);
      const pagadas = cuotas.filter((c) => c.estado === ESTADOS_CUOTA_PRESTAMO.PAGADA).length;
      return { ...p, cuotas_pagadas: pagadas, cuotas_total: cuotas.length, saldo_pendiente: round2(cuotas.filter((c) => c.estado !== ESTADOS_CUOTA_PRESTAMO.PAGADA).reduce((s, c) => s + Number(c.monto || 0), 0)) };
    });
  }

  getPrestamoById(id) {
    const row = this.prestamoRepo.findById(Number(id));
    if (!row) return null;
    return { ...row, cuotas: this.listCuotas(row.id) };
  }

  listCuotas(prestamoId) {
    return this.cuotaRepo.query().where('prestamo_id', Number(prestamoId)).orderBy('numero_cuota', 'ASC').all();
  }

  createPrestamo(b = {}, user = null) {
    const acreedor = String(b.acreedor || '').trim();
    if (!acreedor) throw badRequest('El acreedor del préstamo es obligatorio.');
    const capital = round2(b.capital);
    if (!(capital > 0)) throw badRequest('El capital del préstamo debe ser mayor a cero.');
    const cantidad = Math.max(1, Math.min(600, Math.round(Number(b.cantidad_cuotas || 1))));
    const tasaPct = Math.max(0, Number(b.tasa_pct || 0));
    const primera = cut10(b.fecha_primera_cuota);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(primera)) throw badRequest('La fecha de la primera cuota es obligatoria.');
    if (b.contacto_id && toId(b.contacto_id)) {
      const contactoRepo = new BaseRepository({ table: 'contactos' });
      if (!contactoRepo.findById(Number(b.contacto_id))) throw badRequest('El contacto acreedor indicado no existe.', 404);
    }
    const total = round2(capital * (1 + tasaPct / 100));
    const cuotaBase = cantidad > 0 ? round2(total / cantidad) : total;
    const capitalBase = round2(capital / cantidad);

    const crear = () => {
      const prestamoId = this.prestamoRepo.create({
        acreedor,
        contacto_id: toId(b.contacto_id),
        cuenta_id: toId(b.cuenta_id),
        capital,
        tasa_pct: tasaPct,
        cantidad_cuotas: cantidad,
        cuota_monto: cuotaBase,
        fecha_otorgamiento: cut10(b.fecha_otorgamiento),
        fecha_primera_cuota: primera,
        estado: ESTADOS_PRESTAMO.ACTIVO,
        observaciones: String(b.observaciones || '').trim(),
      }, user);
      let capitalAcum = 0;
      let montoAcum = 0;
      for (let i = 1; i <= cantidad; i++) {
        const ultima = i === cantidad;
        const capCuota = ultima ? round2(capital - capitalAcum) : capitalBase;
        const montoCuota = ultima ? round2(total - montoAcum) : cuotaBase;
        capitalAcum = round2(capitalAcum + capCuota);
        montoAcum = round2(montoAcum + montoCuota);
        this.cuotaRepo.create({
          prestamo_id: prestamoId,
          numero_cuota: i,
          fecha_vencimiento: sumarMesesIso(primera, i - 1),
          capital: capCuota,
          interes: round2(montoCuota - capCuota),
          monto: montoCuota,
          estado: ESTADOS_CUOTA_PRESTAMO.PENDIENTE,
          fecha_pago: '',
          pago_id: null,
        }, user);
      }
      return prestamoId;
    };
    const id = typeof this.prestamoRepo.transaction === 'function'
      ? this.prestamoRepo.transaction(crear)
      : crear();
    return id;
  }

  pagarCuota(cuotaId, b = {}, user = null) {
    const cuota = this.cuotaRepo.findById(Number(cuotaId));
    if (!cuota) return null;
    if (cuota.estado === ESTADOS_CUOTA_PRESTAMO.PAGADA) throw badRequest('La cuota ya está pagada.');
    const fechaPago = cut10(b.fecha_pago) || new Date().toISOString().slice(0, 10);
    const actualizar = () => {
      this.cuotaRepo.update(cuota.id, {
        estado: ESTADOS_CUOTA_PRESTAMO.PAGADA,
        fecha_pago: fechaPago,
        pago_id: toId(b.pago_id),
      }, user);
      const cuotas = this.listCuotas(cuota.prestamo_id);
      if (cuotas.length && cuotas.every((c) => c.estado === ESTADOS_CUOTA_PRESTAMO.PAGADA)) {
        this.prestamoRepo.update(cuota.prestamo_id, { estado: ESTADOS_PRESTAMO.CANCELADO }, user);
      }
      return this.cuotaRepo.findById(cuota.id);
    };
    return typeof this.cuotaRepo.transaction === 'function' ? this.cuotaRepo.transaction(actualizar) : actualizar();
  }

  cuotasPendientesYVencidas() {
    const cuotas = this.cuotaRepo.query()
      .whereIn('estado', [ESTADOS_CUOTA_PRESTAMO.PENDIENTE, ESTADOS_CUOTA_PRESTAMO.VENCIDA])
      .orderBy('fecha_vencimiento', 'ASC')
      .all();
    const prestamoById = new Map(this.prestamoRepo.query().all().map((p) => [Number(p.id), p]));
    return cuotas
      .filter((c) => prestamoById.get(Number(c.prestamo_id))?.estado === ESTADOS_PRESTAMO.ACTIVO)
      .map((c) => ({ ...c, prestamo: prestamoById.get(Number(c.prestamo_id)) }));
  }

  // ── Carpeta de crédito sobre carpetas (expedientes) ────────────────────────

  listCarpetasCredito() {
    return this.carpetaRepo.query().where('tipo', 'expediente').orderBy('id', 'DESC').all()
      .map((c) => ({ ...c, items: this.listItemsCarpeta(c.id) }));
  }

  listItemsCarpeta(carpetaId) {
    return this.itemRepo.query().where('carpeta_id', Number(carpetaId)).orderBy('id', 'ASC').all();
  }

  getCarpetaCreditoDetalle(carpetaId) {
    const carpeta = this.carpetaRepo.findById(Number(carpetaId));
    if (!carpeta) return null;
    const guardados = this.listItemsCarpeta(carpeta.id);
    const porTipo = new Map(guardados.map((it) => [it.tipo, it]));
    const items = CHECKLIST_BANCARIO_DEFAULT.map((def) => porTipo.get(def.tipo) || {
      carpeta_id: carpeta.id, tipo: def.tipo, descripcion: def.descripcion,
      estado: ESTADOS_CARPETA_CREDITO_ITEM.PENDIENTE, documento_ref: '',
    });
    for (const it of guardados) {
      if (!CHECKLIST_BANCARIO_DEFAULT.some((d) => d.tipo === it.tipo)) items.push(it);
    }
    return { carpeta, items };
  }

  asegurarChecklistCarpeta(carpetaId, user = null) {
    const carpeta = this.carpetaRepo.findById(Number(carpetaId));
    if (!carpeta) throw badRequest('La carpeta indicada no existe.', 404);
    const existentes = new Set(this.listItemsCarpeta(carpeta.id).map((it) => it.tipo));
    for (const def of CHECKLIST_BANCARIO_DEFAULT) {
      if (!existentes.has(def.tipo)) {
        this.itemRepo.create({
          carpeta_id: carpeta.id, tipo: def.tipo, descripcion: def.descripcion,
          estado: ESTADOS_CARPETA_CREDITO_ITEM.PENDIENTE, documento_ref: '',
        }, user);
      }
    }
    return this.getCarpetaCreditoDetalle(carpeta.id);
  }

  crearItemCarpeta(carpetaId, b = {}, user = null) {
    if (!this.carpetaRepo.findById(Number(carpetaId))) throw badRequest('La carpeta indicada no existe.', 404);
    const tipo = TIPOS_VALIDOS.has(b.tipo) ? b.tipo : TIPOS_DOCUMENTO_BANCARIO.OTRO;
    const id = this.itemRepo.create({
      carpeta_id: Number(carpetaId),
      tipo,
      descripcion: String(b.descripcion || '').trim(),
      estado: b.estado === ESTADOS_CARPETA_CREDITO_ITEM.LISTO ? ESTADOS_CARPETA_CREDITO_ITEM.LISTO : ESTADOS_CARPETA_CREDITO_ITEM.PENDIENTE,
      documento_ref: String(b.documento_ref || '').trim(),
    }, user);
    return this.itemRepo.findById(id);
  }

  actualizarItemCarpeta(itemId, b = {}, user = null) {
    const ex = this.itemRepo.findById(Number(itemId));
    if (!ex) return null;
    const patch = {};
    if (b.descripcion !== undefined) patch.descripcion = String(b.descripcion || '').trim();
    if (b.documento_ref !== undefined) patch.documento_ref = String(b.documento_ref || '').trim();
    if (b.tipo !== undefined && TIPOS_VALIDOS.has(b.tipo)) patch.tipo = b.tipo;
    if (b.estado !== undefined) {
      patch.estado = b.estado === ESTADOS_CARPETA_CREDITO_ITEM.LISTO
        ? ESTADOS_CARPETA_CREDITO_ITEM.LISTO
        : ESTADOS_CARPETA_CREDITO_ITEM.PENDIENTE;
    }
    this.itemRepo.update(ex.id, patch, user);
    return this.itemRepo.findById(ex.id);
  }
}

export const defaultPrestamoService = new PrestamoService();
