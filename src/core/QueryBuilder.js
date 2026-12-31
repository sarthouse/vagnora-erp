import { parseCustomFields } from './customFields.js';
import { convertirPlaceholders, expresionJsonSql, valorClaveJson } from '../db/dialect.js';
import { envolverStatement } from '../db/queryStats.js';

const SAFE_IDENT = /^[a-zA-Z_][a-zA-Z0-9_.]*$/;
const ALLOWED_OPS = new Set(['=', '!=', '<>', '<', '<=', '>', '>=', 'LIKE', 'NOT LIKE', 'ILIKE', 'NOT ILIKE', 'IS', 'IS NOT']);
const SYSTEM_COLS = new Set(['id', 'created_at', 'updated_at', 'autor_id', 'autor_nombre', 'actualizado_por_id', 'actualizado_por_nombre']);

function safeIdent(id) {
  const s = String(id || '').trim();
  if (!SAFE_IDENT.test(s)) throw new Error(`Identificador inválido en QueryBuilder: "${s}"`);
  return s;
}

export class QueryBuilder {
  constructor(db, table = null, alias = null, model = null, empresaId = null) {
    this.db = db;
    this._table = table ? safeIdent(table) : null;
    this._alias = alias ? safeIdent(alias) : null;
    this._model = model || null;
    this._empresaId = empresaId !== null && empresaId !== undefined ? Number(empresaId) : null;
    const schemaCols = model?.fields || model?.columns;
    this._allowedCols = schemaCols
      ? new Set([...SYSTEM_COLS, ...Object.keys(schemaCols)])
      : null;
    this._selects = ['*'];
    this._joins = [];
    this._wheres = [];
    this._params = [];
    this._groups = [];
    this._orders = [];
    this._limit = null;
    this._offset = null;
    this._incluirArchivadas = false;
    this._excluirArchivadas = false;
  }

  /** Incluye archivadas en lecturas aunque el modelo sea archivable (escape explícito). */
  incluirArchivadas() {
    this._incluirArchivadas = true;
    this._excluirArchivadas = false;
    return this;
  }

  /** Excluye archivadas aunque el modelo no esté marcado archivable. */
  excluirArchivadas() {
    this._excluirArchivadas = true;
    this._incluirArchivadas = false;
    return this;
  }

  _buildArchivadoScope() {
    if (this._incluirArchivadas) return null;
    const archivablePorModelo = Boolean(this._model?.archivable && this._model?.fields?.archivado);
    if (!archivablePorModelo && !this._excluirArchivadas) return null;
    if (this._alias) return `${this._alias}.archivado IS NOT TRUE`;
    if (this._joins.length) return this._table ? `${this._table}.archivado IS NOT TRUE` : null;
    return 'archivado IS NOT TRUE';
  }

  /** Único punto de prepare: convierte placeholders según el dialecto activo (§6). */
  _prepare(sql) {
    const sqlFinal = convertirPlaceholders(sql);
    return envolverStatement(this.db.prepare(sqlFinal), sqlFinal);
  }

  _safeCol(col) {
    const c = safeIdent(col);
    if (!this._allowedCols) return c;
    if (c.includes('.')) {
      const [prefix, field] = c.split('.');
      if (prefix === this._table || (this._alias && prefix === this._alias)) {
        if (!this._allowedCols.has(field)) {
          throw new Error(`Columna no permitida en ${this._table}: "${c}"`);
        }
      }
      return c;
    }
    if (!this._joins.length && !this._allowedCols.has(c)) {
      throw new Error(`Columna no permitida en ${this._table}: "${c}"`);
    }
    return c;
  }

  from(table, alias = null) {
    this._table = safeIdent(table);
    this._alias = alias ? safeIdent(alias) : null;
    return this;
  }

  select(...cols) {
    const flat = cols.flat().filter(Boolean);
    if (flat.length) this._selects = flat;
    return this;
  }

  leftJoin(table, alias, leftCol, rightCol) {
    this._joins.push(`LEFT JOIN ${safeIdent(table)} ${safeIdent(alias)} ON ${safeIdent(leftCol)} = ${safeIdent(rightCol)}`);
    return this;
  }

  innerJoin(table, alias, leftCol, rightCol) {
    this._joins.push(`INNER JOIN ${safeIdent(table)} ${safeIdent(alias)} ON ${safeIdent(leftCol)} = ${safeIdent(rightCol)}`);
    return this;
  }

  _buildCondition(col, opOrVal, maybeVal) {
    const c = this._safeCol(col);
    if (maybeVal === undefined) {
      if (opOrVal === null) {
        return { clause: `${c} IS NULL`, params: [] };
      }
      return { clause: `${c} = ?`, params: [opOrVal] };
    }
    const op = String(opOrVal).toUpperCase().trim();
    if (!ALLOWED_OPS.has(op)) throw new Error(`Operador SQL no permitido: ${op}`);
    if (maybeVal === null && (op === 'IS' || op === 'IS NOT')) {
      return { clause: `${c} ${op} NULL`, params: [] };
    }
    // LIKE en PG: exige texto a la izquierda (bigint ~~ unknown rompe) y distingue
    // mayúsculas (SQLite no). PG es el único motor: castear a text e ILIKE siempre.
    if (op === 'LIKE' || op === 'ILIKE') return { clause: `(${c})::text ILIKE ?`, params: [maybeVal] };
    if (op === 'NOT LIKE' || op === 'NOT ILIKE') return { clause: `(${c})::text NOT ILIKE ?`, params: [maybeVal] };
    return { clause: `${c} ${op} ?`, params: [maybeVal] };
  }

  where(col, opOrVal, maybeVal) {
    const { clause, params } = this._buildCondition(col, opOrVal, maybeVal);
    this._wheres.push(clause);
    this._params.push(...params);
    return this;
  }

  orWhere(col, opOrVal, maybeVal) {
    const { clause, params } = this._buildCondition(col, opOrVal, maybeVal);
    if (this._wheres.length === 0) {
      this._wheres.push(clause);
    } else {
      const prev = this._wheres.join(' AND ');
      this._wheres = [`(${prev} OR ${clause})`];
    }
    this._params.push(...params);
    return this;
  }

  whereBetween(col, range) {
    const c = this._safeCol(col);
    if (!Array.isArray(range) || range.length !== 2) {
      throw new Error('whereBetween requiere un arreglo [min, max]');
    }
    this._wheres.push(`${c} BETWEEN ? AND ?`);
    this._params.push(range[0], range[1]);
    return this;
  }

  whereJson(jsonCol, key, opOrVal, maybeVal) {
    const c = this._safeCol(jsonCol);
    const k = String(key || '').trim();
    if (!/^[a-z][a-z0-9_]*$/.test(k)) {
      throw new Error(`Clave JSON inválida en QueryBuilder: "${k}"`);
    }
    const expr = expresionJsonSql(c);
    const path = valorClaveJson(k);
    if (maybeVal === undefined) {
      if (opOrVal === null) {
        this._wheres.push(`${expr} IS NULL`);
        this._params.push(path);
      } else {
        this._wheres.push(`${expr} = ?`);
        this._params.push(path, opOrVal);
      }
      return this;
    }
    const op = String(opOrVal).toUpperCase().trim();
    if (!ALLOWED_OPS.has(op)) throw new Error(`Operador SQL no permitido: ${op}`);
    if (maybeVal === null && (op === 'IS' || op === 'IS NOT')) {
      this._wheres.push(`${expr} ${op} NULL`);
      this._params.push(path);
    } else {
      this._wheres.push(`${expr} ${op} ?`);
      this._params.push(path, maybeVal);
    }
    return this;
  }

  whereIn(col, values = []) {
    const c = this._safeCol(col);
    if (!Array.isArray(values) || values.length === 0) {
      this._wheres.push('1 = 0');
      return this;
    }
    this._wheres.push(`${c} IN (${values.map(() => '?').join(', ')})`);
    this._params.push(...values);
    return this;
  }

  whereNotIn(col, values = []) {
    const c = this._safeCol(col);
    if (!Array.isArray(values) || values.length === 0) return this;
    this._wheres.push(`${c} NOT IN (${values.map(() => '?').join(', ')})`);
    this._params.push(...values);
    return this;
  }

  whereNull(col) {
    this._wheres.push(`${this._safeCol(col)} IS NULL`);
    return this;
  }

  whereNotNull(col) {
    this._wheres.push(`${this._safeCol(col)} IS NOT NULL`);
    return this;
  }

  groupBy(...cols) {
    for (const c of cols.flat()) this._groups.push(this._safeCol(c));
    return this;
  }

  orderBy(col, dir = 'ASC') {
    const d = String(dir).toUpperCase().trim();
    if (d !== 'ASC' && d !== 'DESC') {
      throw new Error(`Dirección de orden inválida en QueryBuilder: "${dir}"`);
    }
    this._orders.push(`${this._safeCol(col)} ${d}`);
    return this;
  }

  searchWhere(cols = [], term = '') {
    const clean = String(term || '').trim();
    if (!clean || !Array.isArray(cols) || !cols.length) return this;
    const like = `%${clean}%`;
    const parts = cols.map(c => `(${this._safeCol(c)})::text ILIKE ?`);
    this._wheres.push(`(${parts.join(' OR ')})`);
    for (let i = 0; i < cols.length; i++) this._params.push(like);
    return this;
  }

  limit(n) {
    this._limit = Math.max(0, Number(n) || 0);
    return this;
  }

  offset(n) {
    this._offset = Math.max(0, Number(n) || 0);
    return this;
  }

  _buildEmpresaScope({ includeShared = true } = {}) {
    if (!this._empresaId || !this._model) return null;
    const col = this._joins.length ? `${this._alias || this._table}.empresa_id` : 'empresa_id';
    if (this._model.scopedByEmpresa) {
      return { clause: `${col} = ?`, params: [this._empresaId] };
    }
    if (includeShared && this._model.sharedByEmpresa) {
      return { clause: `(${col} IS NULL OR ${col} = ?)`, params: [this._empresaId] };
    }
    return null;
  }

  toSelectSql() {
    if (!this._table) throw new Error('QueryBuilder requiere tabla (.from)');
    const fromClause = this._alias ? `${this._table} ${this._alias}` : this._table;
    const scope = this._buildEmpresaScope({ includeShared: true });
    const archivadoScope = this._buildArchivadoScope();
    const wheres = [
      ...this._wheres,
      ...(scope ? [scope.clause] : []),
      ...(archivadoScope ? [archivadoScope] : []),
    ];
    const params = scope ? [...this._params, ...scope.params] : [...this._params];
    const parts = [
      `SELECT ${this._selects.join(', ')}`,
      `FROM ${fromClause}`,
    ];
    if (this._joins.length) parts.push(this._joins.join(' '));
    if (wheres.length) parts.push(`WHERE ${wheres.join(' AND ')}`);
    if (this._groups.length) parts.push(`GROUP BY ${this._groups.join(', ')}`);
    if (this._orders.length) parts.push(`ORDER BY ${this._orders.join(', ')}`);
    if (this._limit !== null) parts.push(`LIMIT ${this._limit}`);
    if (this._offset !== null) parts.push(`OFFSET ${this._offset}`);
    return { sql: parts.join(' '), params };
  }

  _hydrate(row) {
    if (row && row.custom_fields_json !== undefined && row.custom_fields === undefined) {
      row.custom_fields = parseCustomFields(row.custom_fields_json);
    }
    return row;
  }

  all() {
    const { sql, params } = this.toSelectSql();
    const rows = this._prepare(sql).all(...params);
    return rows.map(r => this._hydrate(r));
  }

  get() {
    const { sql, params } = this.toSelectSql();
    const row = this._prepare(sql).get(...params) ?? null;
    return this._hydrate(row);
  }

  first() {
    const prevLimit = this._limit;
    this._limit = 1;
    try {
      return this.get();
    } finally {
      this._limit = prevLimit;
    }
  }

  pluck(col) {
    const c = this._safeCol(col);
    const key = c.includes('.') ? c.split('.').pop() : c;
    const prev = this._selects;
    this._selects = [c];
    try {
      return this.all().map(r => r[key]);
    } finally {
      this._selects = prev;
    }
  }

  exists() {
    const prevSelects = this._selects;
    const prevLimit = this._limit;
    this._selects = ['1 as _ok'];
    this._limit = 1;
    try {
      return Boolean(this.get());
    } finally {
      this._selects = prevSelects;
      this._limit = prevLimit;
    }
  }

  count(col = '*') {
    const prevSelects = this._selects;
    const prevOrders = this._orders;
    const prevLimit = this._limit;
    const prevOffset = this._offset;
    this._selects = [`COUNT(${col === '*' ? '*' : safeIdent(col)}) as total`];
    this._orders = [];
    this._limit = null;
    this._offset = null;
    try {
      const row = this.get();
      return Number(row?.total || 0);
    } finally {
      this._selects = prevSelects;
      this._orders = prevOrders;
      this._limit = prevLimit;
      this._offset = prevOffset;
    }
  }

  paginate({ page = 1, pageSize = 50, sortBy = null, sortDir = 'DESC', allowedSortCols = null } = {}) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeSize = Math.min(500, Math.max(1, Number(pageSize) || 50));
    const total = this.count();
    if (sortBy && allowedSortCols && allowedSortCols[sortBy]) {
      this._orders = [];
      this.orderBy(allowedSortCols[sortBy], String(sortDir || 'DESC').toUpperCase() === 'ASC' ? 'ASC' : 'DESC');
    }
    this.limit(safeSize).offset((safePage - 1) * safeSize);
    return { items: this.all(), total, page: safePage, pageSize: safeSize };
  }

  sum(col) {
    const prev = this._selects;
    this._selects = [`COALESCE(SUM(${safeIdent(col)}), 0) as total`];
    const row = this.get();
    this._selects = prev;
    return Number(row?.total || 0);
  }

  insert(data) {
    const keys = Object.keys(data || {}).map(safeIdent);
    if (!keys.length) throw new Error('insert() requiere al menos un campo');
    const pkDeclarada = Object.entries(this._model?.fields || {}).find(([, f]) => f?.primaryKey)?.[0];
    const pk = pkDeclarada || (this._model?.primaryKey === false ? null : safeIdent(this._model?.primaryKey || 'id'));
    if (!pk) {
      const info = this._prepare(`INSERT INTO ${this._table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map(k => data[k]));
      return Number(info.lastInsertRowid);
    }
    const sql = `INSERT INTO ${this._table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) RETURNING ${pk}`;
    const fila = this._prepare(sql).get(...keys.map(k => data[k]));
    return Number(fila?.[pk]);
  }

  /**
   * Inserción masiva en lotes (sentencias multi-fila). Devuelve los ids en
   * el orden de entrada. Cada lote es una sola sentencia (atómica).
   */
  insertMany(filas = []) {
    if (!Array.isArray(filas) || filas.length === 0) return [];
    const keys = Object.keys(filas[0] || {}).map(safeIdent);
    if (!keys.length) throw new Error('insertMany() requiere al menos un campo');
    for (const fila of filas) {
      const otras = Object.keys(fila || {}).map(safeIdent);
      if (otras.length !== keys.length || otras.some((k, i) => k !== keys[i])) {
        throw new Error('insertMany() requiere que todas las filas tengan las mismas columnas');
      }
    }
    const pkDeclarada = Object.entries(this._model?.fields || {}).find(([, f]) => f?.primaryKey)?.[0];
    const pk = pkDeclarada || (this._model?.primaryKey === false ? null : safeIdent(this._model?.primaryKey || 'id'));
    if (!pk) return filas.map((fila) => this.insert(fila));
    const maxParams = 900;
    const filasPorLote = Math.max(1, Math.floor(maxParams / keys.length));
    const ids = [];
    for (let desde = 0; desde < filas.length; desde += filasPorLote) {
      const lote = filas.slice(desde, desde + filasPorLote);
      const valores = lote.map(() => `(${keys.map(() => '?').join(', ')})`).join(', ');
      const params = lote.flatMap((fila) => keys.map((k) => (fila[k] === undefined ? null : fila[k])));
      const sql = `INSERT INTO ${this._table} (${keys.join(', ')}) VALUES ${valores} RETURNING ${pk}`;
      const filasOut = this._prepare(sql).all(...params);
      for (const fila of filasOut) ids.push(Number(fila?.[pk]));
    }
    return ids;
  }

  update(data) {
    const keys = Object.keys(data || {}).map(safeIdent);
    if (!keys.length) return 0;
    const setSql = keys.map(k => `${k} = ?`).join(', ');
    const scope = this._buildEmpresaScope({ includeShared: false });
    const wheres = scope ? [...this._wheres, scope.clause] : this._wheres;
    const params = scope ? [...this._params, ...scope.params] : this._params;
    const whereSql = wheres.length ? ` WHERE ${wheres.join(' AND ')}` : '';
    const sql = `UPDATE ${this._table} SET ${setSql}${whereSql}`;
    const info = this._prepare(sql).run(...keys.map(k => data[k]), ...params);
    return info.changes;
  }

  delete() {
    const scope = this._buildEmpresaScope({ includeShared: false });
    const wheres = scope ? [...this._wheres, scope.clause] : this._wheres;
    const params = scope ? [...this._params, ...scope.params] : this._params;
    const whereSql = wheres.length ? ` WHERE ${wheres.join(' AND ')}` : '';
    const info = this._prepare(`DELETE FROM ${this._table}${whereSql}`).run(...params);
    return info.changes;
  }
}
