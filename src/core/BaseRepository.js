import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { db as defaultDb, getCurrentDbName } from '../db.js';
import { getWritableColumns, validateAgainstModel } from './schemaBuilder.js';
import { QueryBuilder } from './QueryBuilder.js';
import { parseCustomFields, validateAndMergeCustomFieldsForDb } from './customFields.js';
import { getActiveEmpresaId } from './empresaContext.js';
import { convertirPlaceholders, maximoSql } from '../db/dialect.js';
import { envolverStatement } from '../db/queryStats.js';
import { esCatalogoCacheable, getCatalogoCache, setCatalogoCache, invalidarCatalogoCache } from './catalogCache.js';

// Correlación de auditoría: agrupa los cambios de una operación compuesta
// (ej. el cambio guiado de un caso) bajo un mismo id en entidad_cambios.
const correlationAls = new AsyncLocalStorage();
export function conCorrelationId(correlationId, fn) {
  return correlationAls.run(String(correlationId || ''), fn);
}
export function correlationIdActual() {
  return correlationAls.getStore() || '';
}
export function nuevoCorrelationId() {
  return globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `corr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Hash-chain de la auditoría por entidad (§27): cada fila de
 * `entidad_cambios` guarda el hash de la anterior y el suyo, calculado sobre
 * su contenido canónico. Alterar una fila histórica rompe la cadena y se
 * detecta al verificar (las filas previas a la cadena tienen hash vacío y
 * se saltean como génesis heredada).
 */
export function hashFilaAuditoria(hashAnterior, fila = {}) {
  const canonico = [
    hashAnterior || '',
    fila.empresa_id ?? '',
    fila.tipo_entidad ?? '',
    fila.entidad_id ?? '',
    fila.accion ?? '',
    fila.campo ?? '',
    fila.valor_anterior ?? '',
    fila.valor_nuevo ?? '',
    fila.usuario_id ?? '',
    fila.creado_en ?? '',
    fila.correlation_id ?? '',
  ].map((v) => String(v)).join('|');
  return createHash('sha256').update(canonico).digest('hex');
}

// Entidades principales con historial de cambios para el Chatter (metaPanel).
// Whitelist explícita: logs, tokens, sesiones y cachés nunca se registran.
const ENTIDADES_CON_HISTORIAL = new Set(['ventas', 'compras', 'pedidos', 'proyectos', 'tareas', 'suscripciones', 'casos']);
const CAMPOS_TECNICOS_CAMBIOS = new Set([
  'id', 'empresa_id', 'created_at', 'updated_at', 'actualizado_en', 'creado_en',
  'autor_id', 'autor_nombre', 'actualizado_por_id', 'actualizado_por_nombre', 'snapshot_json',
]);

/**
 * BaseRepository: Clase base OOP para operaciones CRUD estandarizadas sobre PostgreSQL (via la fachada sincrona).
 * Acepta un descriptor `model` (SSOT) o configuración explícita `{ table, columns, audit }`.
 */
export class BaseRepository {
  constructor({
    model = null,
    table = null,
    primaryKey = 'id',
    defaultOrder = 'id DESC',
    columns = null,
    audit = false,
    db = defaultDb,
    empresaId = null,
  }) {
    this.model = model;
    this.table = model?.table || table;
    this.primaryKey = primaryKey;
    this.defaultOrder = model?.defaultOrder || defaultOrder;
    this.columns = columns || (model ? getWritableColumns(model) : null);
    this.audit = model ? Boolean(model.audit) : audit;
    this.db = db;
    this.empresaId = empresaId !== null && empresaId !== undefined ? Number(empresaId) : null;
  }

  _resolveEmpresaId() {
    return this.empresaId ?? getActiveEmpresaId();
  }

  /** Único punto de prepare del repo: convierte placeholders según el dialecto activo (§6). */
  _prepare(sql) {
    const sqlFinal = convertirPlaceholders(sql);
    return envolverStatement(this.db.prepare(sqlFinal), sqlFinal);
  }

  withEmpresa(empresaId) {
    return new BaseRepository({
      model: this.model,
      table: this.table,
      primaryKey: this.primaryKey,
      defaultOrder: this.defaultOrder,
      columns: this.columns,
      audit: this.audit,
      db: this.db,
      empresaId,
    });
  }

  query(alias = null) {
    return new QueryBuilder(this.db, this.table, alias, this.model, this._resolveEmpresaId());
  }

  findWhere(filters = {}, { orderBy = null, limit = null } = {}) {
    const qb = this.query();
    for (const [k, v] of Object.entries(filters)) {
      if (v !== undefined) qb.where(k, v);
    }
    const order = orderBy || this.defaultOrder;
    if (order) {
      for (const part of String(order).split(',')) {
        const [col, dir] = part.trim().split(/\s+/);
        if (col) qb.orderBy(col, dir || 'ASC');
      }
    }
    if (limit) qb.limit(limit);
    return qb.all();
  }

  _hydrateRow(row) {
    if (!row || !this.model?.fields?.custom_fields_json) return row;
    if (row.custom_fields_json !== undefined && row.custom_fields === undefined) {
      row.custom_fields = parseCustomFields(row.custom_fields_json);
    }
    return row;
  }

  _esArchivable() {
    return Boolean(this.model?.archivable && this.model?.fields?.archivado);
  }

  findAll({ where = '1=1', params = [], orderBy = this.defaultOrder, limit = null, incluirArchivadas = false } = {}) {
    const empId = this._resolveEmpresaId();
    const usarCache = this.db === defaultDb
      && esCatalogoCacheable(this.table)
      && !this.db.isTransaction
      && where === '1=1'
      && params.length === 0
      && !limit
      && !incluirArchivadas
      && orderBy === this.defaultOrder;
    const dbName = usarCache ? getCurrentDbName() : null;
    if (usarCache) {
      const hit = getCatalogoCache(dbName, this.table, empId);
      if (hit) return hit;
    }
    const limitSql = limit ? ` LIMIT ${Number(limit)}` : '';
    let finalWhere = where;
    const finalParams = [...params];
    if (empId && this.model?.scopedByEmpresa) {
      finalWhere = `(${where}) AND empresa_id = ?`;
      finalParams.push(empId);
    } else if (empId && this.model?.sharedByEmpresa) {
      finalWhere = `(${where}) AND (empresa_id IS NULL OR empresa_id = ?)`;
      finalParams.push(empId);
    }
    if (this._esArchivable() && !incluirArchivadas) {
      finalWhere = `(${finalWhere}) AND archivado IS NOT TRUE`;
    }
    const rows = this._prepare(
      `SELECT * FROM ${this.table} WHERE ${finalWhere} ORDER BY ${orderBy}${limitSql}`)
      .all(...finalParams);
    const resultado = this.model?.fields?.custom_fields_json ? rows.map(r => this._hydrateRow(r)) : rows;
    if (usarCache) setCatalogoCache(dbName, this.table, empId, resultado);
    return resultado;
  }

  findById(id) {
    const empId = this._resolveEmpresaId();
    let sql = `SELECT * FROM ${this.table} WHERE ${this.primaryKey} = ?`;
    const params = [Number(id)];
    if (empId && this.model?.scopedByEmpresa) {
      sql += ' AND empresa_id = ?';
      params.push(empId);
    } else if (empId && this.model?.sharedByEmpresa) {
      sql += ' AND (empresa_id IS NULL OR empresa_id = ?)';
      params.push(empId);
    }
    const row = this._prepare(sql).get(...params) ?? null;
    return this._hydrateRow(row);
  }

  find(id) {
    return this.findById(id);
  }

  findOrFail(id, errorMessage = null) {
    const row = this.findById(id);
    if (!row) {
      const err = new Error(errorMessage || `Registro no encontrado en ${this.table} (#${id})`);
      err.status = 404;
      throw err;
    }
    return row;
  }

  _applyWhereObj(qb, whereObj = {}) {
    if (whereObj && typeof whereObj === 'object') {
      for (const [k, v] of Object.entries(whereObj)) {
        if (v !== undefined) qb.where(k, v);
      }
    }
    return qb;
  }

  findBy(whereObj = {}) {
    return this._applyWhereObj(this.query(), whereObj).first();
  }

  first(whereObj = null) {
    return this._applyWhereObj(this.query(), whereObj || {}).first();
  }

  where(col, opOrVal, maybeVal) {
    return this.query().where(col, opOrVal, maybeVal);
  }

  whereIn(col, values = []) {
    return this.query().whereIn(col, values);
  }

  whereNull(col) {
    return this.query().whereNull(col);
  }

  whereNotNull(col) {
    return this.query().whereNotNull(col);
  }

  pluck(col, whereObj = null) {
    return this._applyWhereObj(this.query(), whereObj || {}).pluck(col);
  }

  count(whereObj = null) {
    return this._applyWhereObj(this.query(), whereObj || {}).count();
  }

  exists(whereObj = null) {
    return this._applyWhereObj(this.query(), whereObj || {}).exists();
  }

  findOrCreate(uniqueWhere = {}, defaults = {}, actor = null) {
    return this.transaction(() => {
      const existing = this.findBy(uniqueWhere);
      if (existing) return existing;
      const payload = { ...uniqueWhere, ...defaults };
      this.validate(payload);
      const id = this.create(payload, actor);
      return this.findById(id);
    });
  }

  _targetsUnicos() {
    const targets = [];
    for (const [col, f] of Object.entries(this.model?.fields || {})) {
      if (f?.unique) targets.push([col]);
    }
    for (const idx of this.model?.indexes || []) {
      if (idx?.unique && Array.isArray(idx.columns)) targets.push([...idx.columns]);
    }
    for (const c of this.model?.constraints || []) {
      const m = String(c || '').match(/^UNIQUE\((.*)\)$/i);
      if (m) targets.push(m[1].split(',').map((s) => s.trim()).filter(Boolean));
    }
    return targets;
  }

  _upsertAtomico(uniqueWhere = {}, data = {}, actor = null) {
    if (!this.model || ENTIDADES_CON_HISTORIAL.has(this.table)) return null;
    const claves = Object.keys(uniqueWhere || {});
    if (!claves.length || claves.some((k) => uniqueWhere[k] === undefined || uniqueWhere[k] === null)) return null;
    const payload = this._prepararPayloadCreate({ ...uniqueWhere, ...data }, actor);
    const targetEsperado = new Set(claves);
    if (this.model.scopedByEmpresa && payload.empresa_id !== undefined) targetEsperado.add('empresa_id');
    const target = this._targetsUnicos().find((cols) => cols.length === targetEsperado.size && cols.every((c) => targetEsperado.has(c)));
    if (!target) return null;
    try {
      this.validate({ ...uniqueWhere, ...data });
    } catch {
      return null; // la validación completa no aplica: manda el camino clásico (partial si existe)
    }
    const cols = Object.keys(payload);
    if (!cols.length) return null;
    const pkRetorno = this._pkRetorno();
    const excluidos = new Set([...target, 'empresa_id', 'autor_id', 'autor_nombre', 'version']);
    if (pkRetorno) excluidos.add(pkRetorno);
    excluidos.add(this.primaryKey);
    const colsUpdate = cols.filter((c) => !excluidos.has(c));
    const params = cols.map((c) => payload[c]);
    const tieneVersion = this._tieneVersion();
    let accion;
    if (colsUpdate.length === 0 && !tieneVersion && !(this.audit && this.columns?.includes('updated_at'))) {
      accion = 'DO NOTHING';
    } else {
      const sets = colsUpdate.map((c) => `${c} = EXCLUDED.${c}`);
      if (tieneVersion) sets.push('version = __upsert_target.version + 1');
      if (this.audit && this.columns?.includes('updated_at') && !colsUpdate.includes('updated_at')) {
        sets.push('updated_at = ?');
        params.push(new Date().toISOString().slice(0, 19).replace('T', ' '));
      }
      accion = `DO UPDATE SET ${sets.join(', ')}`;
    }
    const placeholders = cols.map(() => '?').join(', ');
    const sql = `INSERT INTO ${this.table} AS __upsert_target (${cols.join(', ')}) VALUES (${placeholders}) ON CONFLICT (${target.join(', ')}) ${accion}${pkRetorno ? ` RETURNING ${pkRetorno}` : ''}`;
    const fila = this._prepare(sql).get(...params);
    invalidarCatalogoCache(getCurrentDbName(), this.table);
    if (pkRetorno && fila?.[pkRetorno] !== undefined && fila?.[pkRetorno] !== null) {
      return this.findBy({ [pkRetorno]: fila[pkRetorno] }) || this.findById(fila[pkRetorno]);
    }
    return this.findBy(uniqueWhere);
  }

  upsert(uniqueWhere = {}, data = {}, actor = null) {
    const atomico = this._upsertAtomico(uniqueWhere, data, actor);
    if (atomico) return atomico;
    return this.transaction(() => {
      const existing = this.findBy(uniqueWhere);
      if (existing) {
        this.validate(data, { partial: true });
        this.update(existing[this.primaryKey], data, actor);
        return this.findById(existing[this.primaryKey]);
      }
      const payload = { ...uniqueWhere, ...data };
      this.validate(payload);
      const id = this.create(payload, actor);
      return this.findById(id);
    });
  }

  /**
   * Creación idempotente (§20): si ya existe una fila con la clave única,
   * devuelve la existente sin tocarla (reintentos seguros de POS offline,
   * importaciones y webhooks). Con UNIQUE declarada coincidente el insert es
   * atómico (`ON CONFLICT DO NOTHING`); sin ella, busca-y-crea en transacción.
   * Devuelve `{ id, creado, registro }`.
   */
  createIfAbsent(uniqueWhere = {}, data = {}, actor = null) {
    const existentePrevia = this.findBy(uniqueWhere);
    if (existentePrevia) {
      const pk = this._pkRetorno() || this.primaryKey;
      return { id: existentePrevia[pk] ?? existentePrevia[this.primaryKey], creado: false, registro: existentePrevia };
    }
    const claves = Object.keys(uniqueWhere || {});
    const sinClaveInvalida = claves.length > 0 && claves.every((k) => uniqueWhere[k] !== undefined && uniqueWhere[k] !== null);
    if (sinClaveInvalida && !ENTIDADES_CON_HISTORIAL.has(this.table)) {
      const payload = this._prepararPayloadCreate({ ...uniqueWhere, ...data }, actor);
      const targetEsperado = new Set(claves);
      if (this.model?.scopedByEmpresa && payload.empresa_id !== undefined) targetEsperado.add('empresa_id');
      const target = this._targetsUnicos().find((cols) => cols.length === targetEsperado.size && cols.every((c) => targetEsperado.has(c)));
      const pkRetorno = this._pkRetorno();
      if (target && pkRetorno) {
        const cols = Object.keys(payload);
        const placeholders = cols.map(() => '?').join(', ');
        const fila = this._prepare(
          `INSERT INTO ${this.table} (${cols.join(', ')}) VALUES (${placeholders}) ON CONFLICT (${target.join(', ')}) DO NOTHING RETURNING ${pkRetorno}`)
          .get(...cols.map((c) => payload[c]));
        if (fila?.[pkRetorno] !== undefined && fila?.[pkRetorno] !== null) {
          const registro = this.findBy({ [pkRetorno]: fila[pkRetorno] }) || this.findById(fila[pkRetorno]);
          return { id: Number(fila[pkRetorno]), creado: true, registro };
        }
        const registro = this.findBy(uniqueWhere);
        if (registro) return { id: registro[pkRetorno] ?? registro[this.primaryKey], creado: false, registro };
      }
    }
    return this.transaction(() => {
      const existente = this.findBy(uniqueWhere);
      if (existente) {
        const pk = this._pkRetorno() || this.primaryKey;
        return { id: existente[pk] ?? existente[this.primaryKey], creado: false, registro: existente };
      }
      const payload = { ...uniqueWhere, ...data };
      this.validate(payload);
      const id = this.create(payload, actor);
      return { id, creado: true, registro: this.findById(id) };
    });
  }

  validate(data, { partial = false } = {}) {
    return this.model ? validateAgainstModel(this.model, data, { partial }) : data;
  }

  _filterPayload(data) {
    const out = {};
    const keys = this.columns ? this.columns : Object.keys(data || {});
    for (const k of keys) {
      if (data[k] !== undefined) out[k] = data[k];
    }
    return out;
  }

  _fmtValorCambio(valor) {
    if (valor === null || valor === undefined) return '';
    const texto = typeof valor === 'object' ? JSON.stringify(valor) : String(valor);
    return texto.length > 200 ? `${texto.slice(0, 200)}…` : texto;
  }

  _registrarCambioEntidad({ entidadId, accion, campo = '', valorAnterior = '', valorNuevo = '', actor = null } = {}) {
    const escribir = () => {
      if (!ENTIDADES_CON_HISTORIAL.has(this.table)) return;
      const empresaId = this._resolveEmpresaId() || 1;
      const fila = {
        empresa_id: empresaId,
        tipo_entidad: this.table,
        entidad_id: Number(entidadId),
        accion,
        campo: campo || '',
        valor_anterior: this._fmtValorCambio(valorAnterior),
        valor_nuevo: this._fmtValorCambio(valorNuevo),
        usuario_id: actor?.id || null,
        creado_en: new Date().toISOString(),
        correlation_id: correlationIdActual(),
      };
      const prev = this._prepare(
        'SELECT hash_fila FROM entidad_cambios WHERE empresa_id = ? ORDER BY id DESC LIMIT 1',
      ).get(empresaId)?.hash_fila || '';
      const hashFila = hashFilaAuditoria(prev, fila);
      this._prepare(
        `INSERT INTO entidad_cambios (empresa_id, tipo_entidad, entidad_id, accion, campo, valor_anterior, valor_nuevo, usuario_id, creado_en, correlation_id, hash_anterior, hash_fila)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        fila.empresa_id, fila.tipo_entidad, fila.entidad_id, fila.accion, fila.campo,
        fila.valor_anterior, fila.valor_nuevo, fila.usuario_id, fila.creado_en,
        fila.correlation_id, prev, hashFila,
      );
    };
    // El historial nunca debe romper la operación principal. En PG un error
    // capturado dentro de una transacción la deja abortada ("current
    // transaction is aborted") hasta el rollback: con transacción activa se
    // escribe bajo SAVEPOINT para poder revertir solo el historial.
    if (this.db.isTransaction && ENTIDADES_CON_HISTORIAL.has(this.table)) {
      const sp = `sp_hist_${Date.now()}_${Math.floor(Math.random() * 1000000)}`;
      this.db.exec(`SAVEPOINT ${sp}`);
      try {
        escribir();
        this.db.exec(`RELEASE SAVEPOINT ${sp}`);
      } catch {
        try { this.db.exec(`ROLLBACK TO SAVEPOINT ${sp}`); } catch { /* ignore */ }
        try { this.db.exec(`RELEASE SAVEPOINT ${sp}`); } catch { /* ignore */ }
      }
      return;
    }
    try { escribir(); } catch { /* el historial nunca debe romper la operación principal */ }
  }

  _pkRetorno() {
    const pkDeclarada = Object.entries(this.model?.fields || {}).find(([, f]) => f?.primaryKey)?.[0];
    return pkDeclarada || (this.model?.primaryKey === false ? null : this.primaryKey);
  }

  _tieneVersion() {
    return Boolean(this.model?.fields?.version);
  }

  _prepararPayloadCreate(data, actor = null) {
    const payload = this._filterPayload(data);
    if (this._tieneVersion() && payload.version === undefined) payload.version = 1;
    if (this.model?.scopedByEmpresa) {
      // El tenant lo manda el contexto (o el repo withEmpresa), nunca el
      // payload: evita crear registros en otra empresa por inyección.
      const empId = this._resolveEmpresaId();
      if (empId) payload.empresa_id = empId;
      else if (payload.empresa_id === undefined) payload.empresa_id = 1;
    }
    if (this.model?.fields?.custom_fields_json) {
      const cfInput = data?.custom_fields !== undefined ? data.custom_fields : payload.custom_fields_json;
      payload.custom_fields_json = validateAndMergeCustomFieldsForDb(
        this.db,
        this.table,
        '{}',
        cfInput ?? {},
        { partial: false },
      );
    }
    if (this.audit && actor) {
      payload.autor_id = actor.id || null;
      payload.autor_nombre = actor.nombre || actor.username || '';
      payload.actualizado_por_id = actor.id || null;
      payload.actualizado_por_nombre = actor.nombre || actor.username || '';
    }
    return payload;
  }

  create(data, actor = null) {
    const payload = this._prepararPayloadCreate(data, actor);
    const cols = Object.keys(payload);
    if (cols.length === 0) throw new Error(`No hay campos válidos para insertar en ${this.table}`);
    const placeholders = cols.map(() => '?').join(', ');
    // RETURNING en vez de lastInsertRowid:
    // un dialecto menos en la capa central, camino al driver pg (§6).
    // La PK puede no llamarse `id` (ej. sesiones.token): manda la declarada en el modelo.
    const pkRetorno = this._pkRetorno();
    let nuevoId;
    if (pkRetorno) {
      const fila = this._prepare(
        `INSERT INTO ${this.table} (${cols.join(', ')}) VALUES (${placeholders}) RETURNING ${pkRetorno}`)
        .get(...cols.map(c => payload[c]));
      nuevoId = Number(fila?.[pkRetorno]);
    } else {
      const info = this._prepare(
        `INSERT INTO ${this.table} (${cols.join(', ')}) VALUES (${placeholders})`)
        .run(...cols.map(c => payload[c]));
      nuevoId = Number(info.lastInsertRowid);
    }
    this._registrarCambioEntidad({
      entidadId: nuevoId,
      accion: 'creacion',
      campo: payload.estado !== undefined ? 'estado' : '',
      valorNuevo: payload.estado ?? '',
      actor,
    });
    invalidarCatalogoCache(getCurrentDbName(), this.table);
    return nuevoId;
  }

  /**
   * Inserción masiva: misma preparación que create() (columnas, empresa,
   * custom fields y auditoría) en sentencias multi-fila por lote, todo dentro
   * de una única transacción. Devuelve los ids en el orden de entrada.
   */
  insertMany(filas = [], actor = null) {
    if (!Array.isArray(filas) || filas.length === 0) return [];
    return this.transaction(() => {
      const payloads = filas.map((data) => this._prepararPayloadCreate(data, actor));
      const vistas = new Set();
      const cols = [];
      const agregarCol = (col) => {
        if (!vistas.has(col)) { vistas.add(col); cols.push(col); }
      };
      if (this.columns) {
        for (const col of this.columns) {
          if (payloads.some((p) => Object.hasOwn(p, col))) agregarCol(col);
        }
      }
      for (const payload of payloads) Object.keys(payload).forEach(agregarCol);
      if (cols.length === 0) throw new Error(`No hay campos válidos para insertar en ${this.table}`);

      const pkRetorno = this._pkRetorno();
      const ids = [];
      if (!pkRetorno) {
        for (const payload of payloads) {
          const placeholders = cols.map(() => '?').join(', ');
          const info = this._prepare(
            `INSERT INTO ${this.table} (${cols.join(', ')}) VALUES (${placeholders})`)
            .run(...cols.map((c) => (payload[c] === undefined ? null : payload[c])));
          ids.push(Number(info.lastInsertRowid));
        }
      } else {
        const maxParams = 900;
        const filasPorLote = Math.max(1, Math.floor(maxParams / cols.length));
        for (let desde = 0; desde < payloads.length; desde += filasPorLote) {
          const lote = payloads.slice(desde, desde + filasPorLote);
          const valores = lote.map(() => `(${cols.map(() => '?').join(', ')})`).join(', ');
          const params = lote.flatMap((payload) => cols.map((c) => (payload[c] === undefined ? null : payload[c])));
          const filasOut = this._prepare(
            `INSERT INTO ${this.table} (${cols.join(', ')}) VALUES ${valores} RETURNING ${pkRetorno}`)
            .all(...params);
          for (const fila of filasOut) ids.push(Number(fila?.[pkRetorno]));
        }
      }

      payloads.forEach((payload, i) => {
        this._registrarCambioEntidad({
          entidadId: ids[i],
          accion: 'creacion',
          campo: payload.estado !== undefined ? 'estado' : '',
          valorNuevo: payload.estado ?? '',
          actor,
        });
      });
      invalidarCatalogoCache(getCurrentDbName(), this.table);
      return ids;
    });
  }

  update(id, data, actor = null, opciones = {}) {
    const existing = this.findById(id);
    if (!existing) return false;
    const payload = this._filterPayload(data);
    // Concurrencia optimista (§20): si el modelo tiene `version`, toda
    // actualización la incrementa; si el caller declara la esperada
    // (opciones.versionEsperada o data.version), el UPDATE solo aplica si
    // nadie más guardó antes. `version` nunca se setea desde el payload.
    const tieneVersion = this._tieneVersion();
    const versionEsperadaRaw = opciones.versionEsperada ?? opciones.expectedVersion ?? data?.version;
    const versionEsperada = tieneVersion && versionEsperadaRaw !== undefined && versionEsperadaRaw !== null
      ? Number(versionEsperadaRaw)
      : null;
    if (tieneVersion) delete payload.version;
    // empresa_id nunca se mueve por update (scoped ni shared).
    if (this.model?.scopedByEmpresa || this.model?.sharedByEmpresa) {
      delete payload.empresa_id;
    }
    if (this.model?.fields?.custom_fields_json && (data?.custom_fields !== undefined || data?.custom_fields_json !== undefined)) {
      const cfInput = data.custom_fields !== undefined ? data.custom_fields : data.custom_fields_json;
      payload.custom_fields_json = validateAndMergeCustomFieldsForDb(
        this.db,
        this.table,
        existing.custom_fields_json,
        cfInput,
        { partial: true },
      );
    }
    if (this.audit) {
      if (actor) {
        payload.actualizado_por_id = actor.id || null;
        payload.actualizado_por_nombre = actor.nombre || actor.username || '';
      }
      payload.updated_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
    }
    const cols = Object.keys(payload);
    if (cols.length === 0 && !tieneVersion) return true;
    const setSql = [
      ...cols.map(c => `${c} = ?`),
      ...(tieneVersion ? ['version = version + 1'] : []),
    ].join(', ');
    const whereSql = versionEsperada !== null
      ? `${this.primaryKey} = ? AND version = ?`
      : `${this.primaryKey} = ?`;
    const paramsUpdate = [...cols.map(c => payload[c]), Number(id)];
    if (versionEsperada !== null) paramsUpdate.push(versionEsperada);
    const infoUpdate = this._prepare(
      `UPDATE ${this.table} SET ${setSql} WHERE ${whereSql}`)
      .run(...paramsUpdate);
    if (versionEsperada !== null && infoUpdate.changes === 0) {
      const err = new Error('El documento fue modificado por otro usuario: recargá la pantalla y volvé a intentar.');
      err.status = 409;
      err.codigo = 'conflicto_version';
      err.version_actual = Number(existing.version);
      err.version_esperada = versionEsperada;
      throw err;
    }
    if (ENTIDADES_CON_HISTORIAL.has(this.table)) {
      let registrados = 0;
      for (const col of cols) {
        if (registrados >= 20 || CAMPOS_TECNICOS_CAMBIOS.has(col)) continue;
        const anteriorTxt = this._fmtValorCambio(existing[col]);
        const nuevoTxt = this._fmtValorCambio(payload[col]);
        if (anteriorTxt === nuevoTxt) continue;
        this._registrarCambioEntidad({
          entidadId: id,
          accion: col === 'estado' ? 'estado' : 'actualizacion',
          campo: col,
          valorAnterior: existing[col],
          valorNuevo: payload[col],
          actor,
        });
        registrados += 1;
      }
    }
    invalidarCatalogoCache(getCurrentDbName(), this.table);
    return true;
  }

  delete(id) {
    const empId = this._resolveEmpresaId();
    let sql = `DELETE FROM ${this.table} WHERE ${this.primaryKey} = ?`;
    const params = [Number(id)];
    if (empId && this.model?.scopedByEmpresa) {
      sql += ' AND empresa_id = ?';
      params.push(empId);
    }
    const info = this._prepare(sql).run(...params);
    if (info.changes > 0) invalidarCatalogoCache(getCurrentDbName(), this.table);
    return info.changes > 0;
  }

  _empresaWhereClause() {
    const empId = this._resolveEmpresaId();
    if (empId && this.model?.scopedByEmpresa) return { sql: ' AND empresa_id = ?', params: [empId] };
    if (empId && this.model?.sharedByEmpresa) return { sql: ' AND (empresa_id IS NULL OR empresa_id = ?)', params: [empId] };
    return { sql: '', params: [] };
  }

  _assertWritableColumn(columna) {
    if (!/^[a-z_][a-z0-9_]*$/i.test(columna) || (this.columns && !this.columns.includes(columna))) {
      throw new Error(`Columna no escribible para avance atómico: ${columna}`);
    }
  }

  advanceMaxReturning(id, columna, piso) {
    this._assertWritableColumn(columna);
    const emp = this._empresaWhereClause();
    const setUpdated = Boolean(this.columns?.includes('updated_at'));
    const ahora = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const sql = `UPDATE ${this.table} SET ${columna} = ${maximoSql(columna)} + 1${setUpdated ? ', updated_at = ?' : ''} WHERE ${this.primaryKey} = ?${emp.sql} RETURNING ${columna}`;
    const params = setUpdated
      ? [piso, ahora, Number(id), ...emp.params]
      : [piso, Number(id), ...emp.params];
    const fila = this._prepare(sql).get(...params);
    return fila ? Number(fila[columna]) - 1 : null;
  }

  pushMax(id, columna, minimo) {
    this._assertWritableColumn(columna);
    const emp = this._empresaWhereClause();
    const setUpdated = Boolean(this.columns?.includes('updated_at'));
    const ahora = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const sql = `UPDATE ${this.table} SET ${columna} = ${maximoSql(columna)}${setUpdated ? ', updated_at = ?' : ''} WHERE ${this.primaryKey} = ?${emp.sql}`;
    const params = setUpdated
      ? [minimo, ahora, Number(id), ...emp.params]
      : [minimo, Number(id), ...emp.params];
    const info = this._prepare(sql).run(...params);
    return info.changes > 0;
  }

  setArchivado(id, archivado = true, actor = null) {
    return this.update(id, { archivado: archivado ? 1 : 0 }, actor);
  }

  transaction(fn) {
    if (this.db.isTransaction) {
      const sp = `sp_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
      this.db.exec(`SAVEPOINT ${sp}`);
      try {
        const result = fn();
        this.db.exec(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (e) {
        try { this.db.exec(`ROLLBACK TO SAVEPOINT ${sp}`); } catch { /* ignore */ }
        throw e;
      }
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
  }
}
