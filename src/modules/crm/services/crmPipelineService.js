import { BaseRepository } from '../../../core/BaseRepository.js';
import { domainBus } from '../../../core/eventBus.js';
import {
  createStateMachine,
  ETAPAS_OPORTUNIDAD,
  MOTIVOS_PERDIDA_CRM,
  CANALES_COMUNICACION,
  ESTADOS_OUTBOX_CRM,
  ESTADOS_PRESUPUESTO,
} from '../../../core/stateMachine.js';
import { MODELS } from '../../../db/models.js';
import { defaultCrmComunicacionesService } from './crmComunicacionesService.js';

export const OPORTUNIDAD_SM = createStateMachine({
  [ETAPAS_OPORTUNIDAD.LEAD]: [ETAPAS_OPORTUNIDAD.CALIFICADO, ETAPAS_OPORTUNIDAD.PRESUPUESTO, ETAPAS_OPORTUNIDAD.SEGUIMIENTO, ETAPAS_OPORTUNIDAD.GANADO, ETAPAS_OPORTUNIDAD.PERDIDO],
  [ETAPAS_OPORTUNIDAD.CALIFICADO]: [ETAPAS_OPORTUNIDAD.LEAD, ETAPAS_OPORTUNIDAD.PRESUPUESTO, ETAPAS_OPORTUNIDAD.SEGUIMIENTO, ETAPAS_OPORTUNIDAD.GANADO, ETAPAS_OPORTUNIDAD.PERDIDO],
  [ETAPAS_OPORTUNIDAD.PRESUPUESTO]: [ETAPAS_OPORTUNIDAD.CALIFICADO, ETAPAS_OPORTUNIDAD.SEGUIMIENTO, ETAPAS_OPORTUNIDAD.GANADO, ETAPAS_OPORTUNIDAD.PERDIDO],
  [ETAPAS_OPORTUNIDAD.SEGUIMIENTO]: [ETAPAS_OPORTUNIDAD.PRESUPUESTO, ETAPAS_OPORTUNIDAD.GANADO, ETAPAS_OPORTUNIDAD.PERDIDO],
  [ETAPAS_OPORTUNIDAD.GANADO]: [],
  [ETAPAS_OPORTUNIDAD.PERDIDO]: [ETAPAS_OPORTUNIDAD.CALIFICADO, ETAPAS_OPORTUNIDAD.SEGUIMIENTO],
}, { label: 'Oportunidad CRM' });

export const ETAPAS_SEMILLA_CRM = [
  { clave: 'Lead', nombre: 'Lead', orden: 10, probabilidad_default: 20, tipo: 'abierta' },
  { clave: 'Calificado', nombre: 'Calificado', orden: 20, probabilidad_default: 40, tipo: 'abierta' },
  { clave: 'Presupuesto', nombre: 'Presupuesto', orden: 30, probabilidad_default: 65, tipo: 'abierta' },
  { clave: 'Seguimiento', nombre: 'Seguimiento', orden: 40, probabilidad_default: 80, tipo: 'abierta' },
  { clave: 'Ganado', nombre: 'Ganado', orden: 50, probabilidad_default: 100, tipo: 'ganada' },
  { clave: 'Perdido', nombre: 'Perdido', orden: 60, probabilidad_default: 0, tipo: 'perdida' },
];

const TIPOS_ETAPA_CRM = new Set(['abierta', 'ganada', 'perdida']);
const CLAVES_LEGACY_CRM = new Set(Object.values(ETAPAS_OPORTUNIDAD));

function slugClaveEtapa(valor) {
  return String(valor || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
}

function validarColorTokenEtapa(valor) {
  const t = String(valor || '').trim();
  if (!t) return '';
  if (t.includes('#') || t.includes('(') || !/^-{0,2}[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(t)) {
    throw new Error(`Color de etapa inválido: "${t}". Indicá solo el nombre del token semántico (ej. chart-1), sin # ni valores CSS.`);
  }
  return t;
}

const PROBABILIDAD_POR_ETAPA = {
  [ETAPAS_OPORTUNIDAD.LEAD]: 20,
  [ETAPAS_OPORTUNIDAD.CALIFICADO]: 40,
  [ETAPAS_OPORTUNIDAD.PRESUPUESTO]: 65,
  [ETAPAS_OPORTUNIDAD.SEGUIMIENTO]: 80,
  [ETAPAS_OPORTUNIDAD.GANADO]: 100,
  [ETAPAS_OPORTUNIDAD.PERDIDO]: 0,
};

export class CrmPipelineService {
  constructor({
    oportunidadRepo = new BaseRepository({ model: MODELS.crm_oportunidades }),
    interaccionRepo = new BaseRepository({ model: MODELS.crm_interacciones }),
    listaEsperaRepo = new BaseRepository({ model: MODELS.crm_lista_espera_stock }),
    contactoRepo = new BaseRepository({ model: MODELS.contactos }),
    productoRepo = new BaseRepository({ model: MODELS.productos }),
    presupuestoRepo = new BaseRepository({ model: MODELS.presupuestos }),
    pedidoRepo = new BaseRepository({ model: MODELS.requerimientos }),
    ventaRepo = new BaseRepository({ model: MODELS.ventas }),
    comunicacionesService = defaultCrmComunicacionesService,
    etapaRepo = new BaseRepository({ model: MODELS.crm_etapas }),
  } = {}) {
    this.oportunidadRepo = oportunidadRepo;
    this.interaccionRepo = interaccionRepo;
    this.listaEsperaRepo = listaEsperaRepo;
    this.contactoRepo = contactoRepo;
    this.productoRepo = productoRepo;
    this.presupuestoRepo = presupuestoRepo;
    this.pedidoRepo = pedidoRepo;
    this.ventaRepo = ventaRepo;
    this.comunicacionesService = comunicacionesService;
    this.etapaRepo = etapaRepo;
  }

  _normalizeProductosInteres(b = {}) {
    const rawIds = Array.isArray(b.productos_interes_ids)
      ? b.productos_interes_ids
      : (Array.isArray(b.productos_interes) ? b.productos_interes : []);
    const ids = [...new Set([
      ...rawIds.map(x => Number(x)).filter(n => Number.isFinite(n) && n > 0),
      ...(b.producto_esperado_id ? [Number(b.producto_esperado_id)] : []),
    ])];
    for (const pid of ids) {
      const row = this.productoRepo.query('p')
        .select('p.id, p.nombre, pt.se_vende')
        .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
        .where('p.id', pid)
        .get();
      if (!row) throw new Error(`Producto de interés #${pid} no encontrado.`);
      if (Number(row.se_vende) !== 1) {
        throw new Error(`El producto "${row.nombre}" no está marcado como vendible (se_vende).`);
      }
    }
    return { ids, json: JSON.stringify(ids), primaryId: ids[0] || null };
  }

  _hydrateOportunidad(row) {
    if (!row) return null;
    let ids = [];
    try { ids = JSON.parse(row.productos_interes_json || '[]'); } catch { ids = []; }
    if (!Array.isArray(ids)) ids = [];
    if (row.producto_esperado_id && !ids.includes(Number(row.producto_esperado_id))) {
      ids.unshift(Number(row.producto_esperado_id));
    }
    const productosInteres = ids.map(pid => {
      const p = this.productoRepo.findById(Number(pid));
      return p ? { id: p.id, nombre: p.nombre, sku: p.sku || '' } : null;
    }).filter(Boolean);
    return { ...row, productos_interes_ids: ids, productos_interes: productosInteres };
  }

  asegurarEtapasBase(user = null) {
    const existentes = this.etapaRepo.query().all();
    const claves = new Set(existentes.map((e) => String(e.clave)));
    for (const semilla of ETAPAS_SEMILLA_CRM) {
      if (!claves.has(semilla.clave)) {
        this.etapaRepo.create({ ...semilla, color_token: '', activa: 1 }, user);
      }
    }
    return this.etapaRepo.query().orderBy('orden', 'ASC').orderBy('id', 'ASC').all();
  }

  listEtapas({ incluir_inactivas = false } = {}) {
    const todas = this.asegurarEtapasBase();
    return incluir_inactivas ? todas : todas.filter((e) => Number(e.activa) === 1);
  }

  _buscarEtapa(clave) {
    const buscada = String(clave || '').trim();
    if (!buscada) return null;
    return this.listEtapas({ incluir_inactivas: true }).find((e) => e.clave === buscada) || null;
  }

  _resolverEtapaActiva(clave) {
    const def = this._buscarEtapa(clave);
    if (!def) throw new Error(`La etapa "${clave}" no existe en la configuración del CRM.`);
    if (Number(def.activa) !== 1) throw new Error(`La etapa "${def.nombre}" está inactiva y no puede usarse.`);
    return def;
  }

  _primeraEtapaAbierta() {
    const activas = this.listEtapas();
    return activas.find((e) => e.tipo === 'abierta') || activas[0] || null;
  }

  createEtapa(b = {}, user = null) {
    this.asegurarEtapasBase(user);
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw new Error('El nombre de la etapa es obligatorio.');
    const tipo = String(b.tipo || 'abierta').trim();
    if (!TIPOS_ETAPA_CRM.has(tipo)) throw new Error(`Tipo de etapa inválido: "${tipo}". Valores válidos: abierta, ganada, perdida.`);
    const clave = slugClaveEtapa(b.clave || nombre);
    if (!clave) throw new Error('La clave de la etapa no es válida.');
    if (this._buscarEtapa(clave)) throw new Error(`Ya existe una etapa con la clave "${clave}".`);
    const maxOrden = this.etapaRepo.query().orderBy('orden', 'DESC').get()?.orden ?? 0;
    const payload = {
      clave,
      nombre,
      orden: b.orden !== undefined ? Math.trunc(Number(b.orden) || 0) : Number(maxOrden) + 10,
      probabilidad_default: Math.max(0, Math.min(100, Math.trunc(Number(b.probabilidad_default ?? 20) || 0))),
      tipo,
      color_token: validarColorTokenEtapa(b.color_token),
      activa: b.activa === undefined ? 1 : (b.activa ? 1 : 0),
    };
    this.etapaRepo.validate(payload);
    const id = this.etapaRepo.create(payload, user);
    return this.etapaRepo.findById(id);
  }

  updateEtapa(id, b = {}, user = null) {
    const ex = this.etapaRepo.findById(Number(id));
    if (!ex) return null;
    const patch = {};
    if (b.nombre !== undefined) patch.nombre = String(b.nombre || '').trim() || ex.nombre;
    if (b.orden !== undefined) patch.orden = Math.trunc(Number(b.orden) || 0);
    if (b.probabilidad_default !== undefined) patch.probabilidad_default = Math.max(0, Math.min(100, Math.trunc(Number(b.probabilidad_default) || 0)));
    if (b.color_token !== undefined) patch.color_token = validarColorTokenEtapa(b.color_token);
    if (b.tipo !== undefined) {
      const tipo = String(b.tipo || '').trim();
      if (!TIPOS_ETAPA_CRM.has(tipo)) throw new Error(`Tipo de etapa inválido: "${tipo}".`);
      patch.tipo = tipo;
    }
    if (b.activa !== undefined) patch.activa = b.activa ? 1 : 0;

    const resultanteActiva = patch.activa !== undefined ? patch.activa : Number(ex.activa);
    const resultanteTipo = patch.tipo !== undefined ? patch.tipo : ex.tipo;
    if (resultanteActiva === 1 && resultanteTipo === 'abierta' && Number(ex.activa) === 1 && ex.tipo === 'abierta') {
      // sigue siendo abierta activa: sin cambios de proteccion
    } else if (Number(ex.activa) === 1 && ex.tipo === 'abierta' && !(resultanteActiva === 1 && resultanteTipo === 'abierta')) {
      const otrasAbiertas = this.listEtapas().filter((e) => e.id !== ex.id && e.tipo === 'abierta');
      if (otrasAbiertas.length === 0) {
        throw new Error('Debe existir al menos una etapa abierta activa: no se puede desactivar ni reclasificar la última.');
      }
    }

    this.etapaRepo.validate(patch, { partial: true });
    this.etapaRepo.update(Number(id), patch, user);
    return this.etapaRepo.findById(Number(id));
  }

  reordenarEtapas(items = [], user = null) {
    if (!Array.isArray(items) || !items.length) throw new Error('Debe indicar al menos una etapa para reordenar.');
    return this.etapaRepo.transaction(() => {
      const actualizadas = [];
      for (const item of items) {
        const id = Number(item?.id || 0);
        const existente = id ? this.etapaRepo.findById(id) : null;
        if (!existente) throw new Error(`La etapa #${item?.id || ''} no existe.`);
        this.etapaRepo.update(id, { orden: Math.trunc(Number(item.orden) || 0) }, user);
        actualizadas.push({ id, orden: Math.trunc(Number(item.orden) || 0) });
      }
      return actualizadas;
    });
  }

  listOportunidades({ etapa = null, contacto_id = null, motivo_perdida = null } = {}) {
    const qb = this.oportunidadRepo.query('o')
      .select(
        'o.*',
        'c.nombre as contacto_nombre',
        'c.email as contacto_email',
        'c.telefono as contacto_telefono',
        'p.nombre as producto_esperado_nombre',
        'u.nombre as usuario_nombre',
        'pr.titulo as presupuesto_titulo',
        'pr.fecha as presupuesto_fecha',
      )
      .innerJoin('contactos', 'c', 'c.id', 'o.contacto_id')
      .leftJoin('productos', 'p', 'p.id', 'o.producto_esperado_id')
      .leftJoin('usuarios', 'u', 'u.id', 'o.usuario_id')
      .leftJoin('presupuestos', 'pr', 'pr.id', 'o.presupuesto_id')
      .orderBy('o.id', 'DESC');
    if (etapa) qb.where('o.etapa', String(etapa).trim());
    if (contacto_id) qb.where('o.contacto_id', Number(contacto_id));
    if (motivo_perdida) qb.where('o.motivo_perdida', String(motivo_perdida).trim());
    return qb.all().map(r => this._hydrateOportunidad(r));
  }

  getOportunidadById(id) {
    const row = this.oportunidadRepo.query('o')
      .select(
        'o.*',
        'c.nombre as contacto_nombre',
        'c.email as contacto_email',
        'c.telefono as contacto_telefono',
        'p.nombre as producto_esperado_nombre',
        'pr.titulo as presupuesto_titulo',
        'pr.fecha as presupuesto_fecha',
      )
      .innerJoin('contactos', 'c', 'c.id', 'o.contacto_id')
      .leftJoin('productos', 'p', 'p.id', 'o.producto_esperado_id')
      .leftJoin('presupuestos', 'pr', 'pr.id', 'o.presupuesto_id')
      .where('o.id', Number(id))
      .get();
    return this._hydrateOportunidad(row);
  }

  createOportunidad(b = {}, user = null) {
    const contactoId = Number(b.contacto_id || 0);
    if (!contactoId || !this.contactoRepo.findById(contactoId)) {
      throw new Error('Debe seleccionar un contacto válido.');
    }
    const { json: prodJson, primaryId } = this._normalizeProductosInteres(b);
    const defEtapaInicial = b.etapa
      ? this._resolverEtapaActiva(String(b.etapa).trim())
      : (this._primeraEtapaAbierta() || this._resolverEtapaActiva(ETAPAS_OPORTUNIDAD.LEAD));
    const etapa = defEtapaInicial.clave;
    const payload = {
      contacto_id: contactoId,
      titulo: String(b.titulo || '').trim(),
      etapa,
      valor_estimado: Math.max(0, Number(b.valor_estimado || 0)),
      probabilidad: b.probabilidad !== undefined ? Math.max(0, Math.min(100, Number(b.probabilidad))) : (defEtapaInicial.probabilidad_default ?? PROBABILIDAD_POR_ETAPA[etapa] ?? 20),
      origen_canal: String(b.origen_canal || 'directo').trim(),
      campana: String(b.campana || '').trim(),
      utm_source: String(b.utm_source || '').trim(),
      utm_medium: String(b.utm_medium || '').trim(),
      utm_campaign: String(b.utm_campaign || b.campana || '').trim(),
      motivo_perdida: b.motivo_perdida || '',
      producto_esperado_id: primaryId,
      productos_interes_json: prodJson,
      usuario_id: b.usuario_id ? Number(b.usuario_id) : (user?.id || null),
      fecha_cierre_estimada: String(b.fecha_cierre_estimada || '').slice(0, 10),
      proxima_accion: String(b.proxima_accion || '').trim(),
      fecha_proxima_accion: String(b.fecha_proxima_accion || '').slice(0, 10),
      vendedor_usuario_id: b.vendedor_usuario_id ? Number(b.vendedor_usuario_id) : (user?.id || null),
      comisionista_contacto_id: b.comisionista_contacto_id ? Number(b.comisionista_contacto_id) : null,
      notas: String(b.notas || '').trim(),
    };
    this.oportunidadRepo.validate(payload);
    const id = this.oportunidadRepo.create(payload, user);
    return this.getOportunidadById(id);
  }

  updateOportunidad(id, b = {}, user = null) {
    const ex = this.oportunidadRepo.findById(Number(id));
    if (!ex) return null;
    const patch = {};
    if (b.titulo !== undefined) patch.titulo = String(b.titulo || '').trim();
    if (b.valor_estimado !== undefined) patch.valor_estimado = Math.max(0, Number(b.valor_estimado || 0));
    if (b.probabilidad !== undefined) patch.probabilidad = Math.max(0, Math.min(100, Number(b.probabilidad || 0)));
    if (b.origen_canal !== undefined) patch.origen_canal = String(b.origen_canal || 'directo').trim();
    if (b.fecha_cierre_estimada !== undefined) patch.fecha_cierre_estimada = String(b.fecha_cierre_estimada || '').slice(0, 10);
    if (b.proxima_accion !== undefined) patch.proxima_accion = String(b.proxima_accion || '').trim();
    if (b.fecha_proxima_accion !== undefined) patch.fecha_proxima_accion = String(b.fecha_proxima_accion || '').slice(0, 10);
    if (b.vendedor_usuario_id !== undefined) patch.vendedor_usuario_id = b.vendedor_usuario_id ? Number(b.vendedor_usuario_id) : null;
    if (b.comisionista_contacto_id !== undefined) patch.comisionista_contacto_id = b.comisionista_contacto_id ? Number(b.comisionista_contacto_id) : null;
    if (b.notas !== undefined) patch.notas = String(b.notas || '').trim();
    if (b.productos_interes_ids !== undefined || b.productos_interes !== undefined || b.producto_esperado_id !== undefined) {
      const { json: prodJson, primaryId } = this._normalizeProductosInteres(b);
      patch.producto_esperado_id = primaryId;
      patch.productos_interes_json = prodJson;
    }
    this.oportunidadRepo.update(Number(id), patch, user);
    return this.getOportunidadById(id);
  }

  deleteOportunidad(id) {
    const ex = this.oportunidadRepo.findById(Number(id));
    if (!ex) return false;
    const defEtapaActual = this._buscarEtapa(ex.etapa);
    if (ex.venta_id || ex.etapa === ETAPAS_OPORTUNIDAD.GANADO || defEtapaActual?.tipo === 'ganada') {
      throw new Error('No se puede borrar una oportunidad ganada o ya convertida en venta.');
    }
    return this.oportunidadRepo.transaction(() => {
      this.interaccionRepo.query().where('oportunidad_id', Number(id)).delete();
      this.listaEsperaRepo.query().where('oportunidad_id', Number(id)).delete();
      return this.oportunidadRepo.delete(Number(id));
    });
  }

  _registrarListaEsperaSiCorresponde({ contacto_id, producto_id, oportunidad_id, canal_preferido = CANALES_COMUNICACION.EMAIL }, user = null) {
    if (!contacto_id || !producto_id) return null;
    const existente = this.listaEsperaRepo.query()
      .where('contacto_id', Number(contacto_id))
      .where('producto_id', Number(producto_id))
      .where('notificado', 0)
      .get();
    if (existente) return existente;
    const id = this.listaEsperaRepo.create({
      contacto_id: Number(contacto_id),
      producto_id: Number(producto_id),
      oportunidad_id: oportunidad_id ? Number(oportunidad_id) : null,
      canal_preferido,
      notificado: 0,
      fecha_notificacion: '',
    }, user);
    return this.listaEsperaRepo.findById(id);
  }

  moverEtapa(id, b = {}, user = null) {
    const ex = this.oportunidadRepo.findById(Number(id));
    if (!ex) {
      const err = new Error('Oportunidad no encontrada.');
      err.status = 404;
      throw err;
    }
    const nuevaEtapa = String(b.etapa || '').trim();
    const defDestino = this._resolverEtapaActiva(nuevaEtapa);
    const defOrigen = this._buscarEtapa(ex.etapa);
    const tipoOrigen = defOrigen?.tipo || (ex.etapa === ETAPAS_OPORTUNIDAD.GANADO ? 'ganada' : ex.etapa === ETAPAS_OPORTUNIDAD.PERDIDO ? 'perdida' : 'abierta');

    if (nuevaEtapa !== ex.etapa) {
      if (tipoOrigen === 'ganada') {
        throw new Error('Transición inválida: una oportunidad ganada no puede cambiar de etapa.');
      }
      if (CLAVES_LEGACY_CRM.has(ex.etapa) && CLAVES_LEGACY_CRM.has(nuevaEtapa)) {
        OPORTUNIDAD_SM.assertTransition(ex.etapa, nuevaEtapa, { allowSame: true });
      }
    }

    const esPerdida = defDestino.tipo === 'perdida';
    const motivoPerdida = esPerdida
      ? String(b.motivo_perdida || ex.motivo_perdida || '').trim()
      : '';
    if (esPerdida && !motivoPerdida) {
      throw new Error('Debe indicar el motivo de pérdida para cerrar la oportunidad como Perdida.');
    }

    const productoEsperadoId = b.producto_esperado_id !== undefined
      ? (b.producto_esperado_id ? Number(b.producto_esperado_id) : null)
      : ex.producto_esperado_id;

    return this.oportunidadRepo.transaction(() => {
      const patch = {
        etapa: nuevaEtapa,
        motivo_perdida: motivoPerdida,
        producto_esperado_id: productoEsperadoId,
        probabilidad: defDestino.probabilidad_default ?? PROBABILIDAD_POR_ETAPA[nuevaEtapa] ?? ex.probabilidad,
      };
      if (b.notas !== undefined) patch.notas = String(b.notas || '').trim();

      this.oportunidadRepo.validate(patch, { partial: true });
      this.oportunidadRepo.update(ex.id, patch, user);
      if (defDestino.tipo === 'ganada' && tipoOrigen !== 'ganada') {
        domainBus.emit('crm.oportunidad_ganada', { oportunidad: { ...ex, ...patch, id: ex.id }, user });
      }

      if (esPerdida && motivoPerdida === MOTIVOS_PERDIDA_CRM.STOCK_TALLE && productoEsperadoId) {
        this._registrarListaEsperaSiCorresponde({
          contacto_id: ex.contacto_id,
          producto_id: productoEsperadoId,
          oportunidad_id: ex.id,
        }, user);
      }

      return this.getOportunidadById(ex.id);
    });
  }

  convertirAPresupuesto(id, b = {}, user = null) {
    const ex = this.oportunidadRepo.findById(Number(id));
    if (!ex) {
      const err = new Error('Oportunidad no encontrada.');
      err.status = 404;
      throw err;
    }
    if (ex.presupuesto_id) {
      return { oportunidad: this.getOportunidadById(ex.id), presupuesto_id: ex.presupuesto_id };
    }
    return this.oportunidadRepo.transaction(() => {
      const presId = this.presupuestoRepo.create({
        vendedor_usuario_id: ex.vendedor_usuario_id || null,
        comisionista_contacto_id: ex.comisionista_contacto_id || null,
        titulo: b.titulo || ex.titulo,
        fecha: String(b.fecha || new Date().toISOString().slice(0, 10)).slice(0, 10),
        estado: ESTADOS_PRESUPUESTO.BORRADOR,
        usuario_id: user?.id || ex.usuario_id || null,
        contacto_id: ex.contacto_id,
        total_pares: Number(b.total_pares || 0),
        total_monto: Number(b.total_monto ?? ex.valor_estimado ?? 0),
        observaciones: String(b.observaciones || ex.notas || '').trim(),
      }, user);

      const nextEtapa = [ETAPAS_OPORTUNIDAD.LEAD, ETAPAS_OPORTUNIDAD.CALIFICADO].includes(ex.etapa)
        ? ETAPAS_OPORTUNIDAD.PRESUPUESTO
        : ex.etapa;

      const defNextEtapa = this._buscarEtapa(nextEtapa);
      this.oportunidadRepo.update(ex.id, {
        presupuesto_id: presId,
        etapa: nextEtapa,
        probabilidad: defNextEtapa?.probabilidad_default ?? PROBABILIDAD_POR_ETAPA[nextEtapa] ?? ex.probabilidad,
      }, user);

      return {
        oportunidad: this.getOportunidadById(ex.id),
        presupuesto_id: presId,
      };
    });
  }

  listInteracciones({ contacto_id = null, oportunidad_id = null } = {}) {
    const qb = this.interaccionRepo.query('i')
      .select('i.*', 'u.nombre as usuario_nombre', 'c.nombre as contacto_nombre')
      .innerJoin('contactos', 'c', 'c.id', 'i.contacto_id')
      .leftJoin('usuarios', 'u', 'u.id', 'i.usuario_id')
      .orderBy('i.id', 'DESC');
    if (contacto_id) qb.where('i.contacto_id', Number(contacto_id));
    if (oportunidad_id) qb.where('i.oportunidad_id', Number(oportunidad_id));
    return qb.all();
  }

  createInteraccion(b = {}, user = null) {
    const contactoId = Number(b.contacto_id || 0);
    if (!contactoId || !this.contactoRepo.findById(contactoId)) {
      throw new Error('Debe seleccionar un contacto válido.');
    }
    const payload = {
      contacto_id: contactoId,
      oportunidad_id: b.oportunidad_id ? Number(b.oportunidad_id) : null,
      canal: b.canal || CANALES_COMUNICACION.NOTA_INTERNA,
      direccion: b.direccion || (b.canal === CANALES_COMUNICACION.NOTA_INTERNA ? 'interno' : 'saliente'),
      asunto: String(b.asunto || '').trim(),
      mensaje: String(b.mensaje || '').trim(),
      estado_envio: b.estado_envio || ESTADOS_OUTBOX_CRM.QUEUED,
      referencia_externa: String(b.referencia_externa || '').trim(),
      usuario_id: user?.id || null,
    };
    this.interaccionRepo.validate(payload);
    const id = this.interaccionRepo.create(payload, user);
    return this.interaccionRepo.findById(id);
  }

  listListaEspera({ producto_id = null, soloPendientes = false } = {}) {
    const qb = this.listaEsperaRepo.query('w')
      .select('w.*', 'c.nombre as contacto_nombre', 'c.email as contacto_email', 'p.nombre as producto_nombre', 'p.sku as producto_sku')
      .innerJoin('contactos', 'c', 'c.id', 'w.contacto_id')
      .innerJoin('productos', 'p', 'p.id', 'w.producto_id')
      .orderBy('w.id', 'DESC');
    if (producto_id) qb.where('w.producto_id', Number(producto_id));
    if (soloPendientes) qb.where('w.notificado', 0);
    return qb.all();
  }

  notificarReposicionStock(productIds = [], user = null) {
    const cleanIds = [...new Set((productIds || []).map(Number).filter(Boolean))];
    if (!cleanIds.length) return [];
    const pendientes = this.listaEsperaRepo.query()
      .whereIn('producto_id', cleanIds)
      .where('notificado', 0)
      .all();
    if (!pendientes.length) return [];

    const notificados = [];
    for (const w of pendientes) {
      const prod = this.productoRepo.findById(w.producto_id);
      const interaccion = this.createInteraccion({
        contacto_id: w.contacto_id,
        oportunidad_id: w.oportunidad_id,
        canal: w.canal_preferido || CANALES_COMUNICACION.EMAIL,
        direccion: 'saliente',
        asunto: `Stock disponible: ${prod?.nombre || `Producto #${w.producto_id}`}`,
        mensaje: `Aviso automático de reposición de stock para ${prod?.nombre || `Producto #${w.producto_id}`}.`,
        estado_envio: ESTADOS_OUTBOX_CRM.QUEUED,
        referencia_externa: `stock_waitlist:${w.id}`,
      }, user);
      this.comunicacionesService?.encolarMensaje?.({
        contacto_id: w.contacto_id,
        oportunidad_id: w.oportunidad_id,
        evento: 'stock_repuesto',
        canal: w.canal_preferido || CANALES_COMUNICACION.EMAIL,
        asunto: `Stock disponible: ${prod?.nombre || `Producto #${w.producto_id}`}`,
        mensaje: `Aviso automático de reposición de stock para ${prod?.nombre || `Producto #${w.producto_id}`}.`,
        payload: { producto_id: w.producto_id, sku: prod?.sku || '', waitlist_id: w.id },
        idempotency_key: `stock_waitlist:${w.id}`,
        transaccional: true,
      }, user);
      notificados.push({ waitlist_id: w.id, interaccion_id: interaccion.id, contacto_id: w.contacto_id, producto_id: w.producto_id });
    }
    return notificados;
  }

  getContactoTimeline(contactoId) {
    const cid = Number(contactoId || 0);
    const interacciones = this.listInteracciones({ contacto_id: cid }).map((i) => ({
      tipo: 'interaccion',
      fecha: String(i.created_at || '').slice(0, 10),
      canal: i.canal,
      titulo: i.asunto || `Interacción (${i.canal})`,
      detalle: i.mensaje,
      estado: i.estado_envio,
      id: i.id,
    }));

    const oportunidades = this.listOportunidades({ contacto_id: cid }).map((o) => ({
      tipo: 'oportunidad',
      fecha: String(o.created_at || '').slice(0, 10),
      canal: o.origen_canal || 'directo',
      titulo: `Oportunidad: ${o.titulo}`,
      detalle: o.motivo_perdida ? `Etapa: ${o.etapa} · Motivo: ${o.motivo_perdida}` : `Etapa: ${o.etapa}`,
      estado: o.etapa,
      id: o.id,
    }));

    const presupuestos = this.presupuestoRepo.query().where('contacto_id', cid).orderBy('id', 'DESC').all().map((p) => ({
      tipo: 'presupuesto',
      fecha: p.fecha || String(p.created_at || '').slice(0, 10),
      canal: 'presupuesto',
      titulo: `Presupuesto #${p.id}: ${p.titulo || ''}`,
      detalle: `Monto: ${Number(p.total_monto || 0).toFixed(2)}`,
      estado: p.estado,
      id: p.id,
    }));

    const ventas = this.ventaRepo.query().where('contacto_id', cid).orderBy('id', 'DESC').all().map((v) => ({
      tipo: 'venta',
      fecha: v.fecha || String(v.created_at || '').slice(0, 10),
      canal: v.caracter || 'venta',
      titulo: `Venta ${v.numero || `#${v.id}`}`,
      detalle: `Total: ${Number(v.total || 0).toFixed(2)}`,
      estado: v.estado,
      id: v.id,
    }));

    return [...interacciones, ...oportunidades, ...presupuestos, ...ventas]
      .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')) || (Number(b.id || 0) - Number(a.id || 0)));
  }
}

export const defaultCrmPipelineService = new CrmPipelineService();
