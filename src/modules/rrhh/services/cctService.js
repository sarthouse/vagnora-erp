import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';

export const convenioCctRepo = new BaseRepository({ model: MODELS.convenios_cct });
export const cctCategoriaRepo = new BaseRepository({ model: MODELS.cct_categorias });

const round2 = (v) => Number(Number(v || 0).toFixed(2));
const rangoVigencia = (desde, hasta) => [
  String(desde || '').slice(0, 7) || '0000-00',
  String(hasta || '').slice(0, 7) || '9999-99',
];

function mkCodigo(nombre) {
  const paren = String(nombre || '').match(/\(([^)]+)\)/);
  if (paren) return paren[1].trim().toUpperCase().slice(0, 20);
  const slug = String(nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toUpperCase().slice(0, 20);
  return slug || 'CCT';
}

function assertSinSolape({ convenioId, codigo, desde, hasta, excludeId = null }) {
  const [d1, h1] = rangoVigencia(desde, hasta);
  const candidatas = cctCategoriaRepo.query()
    .where('convenio_id', Number(convenioId))
    .all()
    .filter(c => Number(c.activo ?? 1) === 1
      && Number(c.id) !== Number(excludeId || 0)
      && String(c.codigo || '') === String(codigo || ''));
  for (const c of candidatas) {
    const [d2, h2] = rangoVigencia(c.vigencia_desde, c.vigencia_hasta);
    if (d1 <= h2 && d2 <= h1) {
      throw new Error(`La categoría ${codigo || c.nombre} ya tiene una escala vigente entre ${c.vigencia_desde || '…'} y ${c.vigencia_hasta || '…'}.`);
    }
  }
}

export class CctService {
  constructor({ convenios = convenioCctRepo, categorias = cctCategoriaRepo } = {}) {
    this.convenios = convenios;
    this.categorias = categorias;
  }

  listConvenios() {
    const convs = this.convenios.query().orderBy('nombre', 'ASC').all();
    const cats = this.categorias.query().orderBy('vigencia_desde', 'ASC').all();
    const porConvenio = new Map();
    for (const c of cats) {
      const arr = porConvenio.get(Number(c.convenio_id)) || [];
      arr.push(c);
      porConvenio.set(Number(c.convenio_id), arr);
    }
    return convs.map(cv => ({ ...cv, categorias: porConvenio.get(Number(cv.id)) || [] }));
  }

  getConvenio(id) {
    const conv = this.convenios.findById(Number(id));
    if (!conv) return null;
    return {
      ...conv,
      categorias: this.categorias.query().where('convenio_id', Number(id)).orderBy('vigencia_desde', 'ASC').all(),
    };
  }

  createConvenio(b = {}, user = null) {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw new Error('El nombre del convenio es obligatorio.');
    const payload = {
      codigo: String(b.codigo || mkCodigo(nombre)).trim().toUpperCase(),
      nombre,
      sindicato: String(b.sindicato || '').trim(),
      norma_homologatoria: String(b.norma_homologatoria || '').trim(),
      codigo_afip: String(b.codigo_afip || '').trim(),
      vigencia_desde: String(b.vigencia_desde || '').slice(0, 7),
      vigencia_hasta: String(b.vigencia_hasta || '').slice(0, 7),
      modo_dias_licencia: ['corridos', 'habiles'].includes(String(b.modo_dias_licencia || '')) ? String(b.modo_dias_licencia) : 'corridos',
      activo: b.activo === undefined ? 1 : (Number(b.activo) ? 1 : 0),
    };
    if (payload.vigencia_hasta && payload.vigencia_desde && payload.vigencia_hasta < payload.vigencia_desde) {
      throw new Error('La vigencia hasta no puede ser anterior a la vigencia desde.');
    }
    this.convenios.validate(payload);
    const id = this.convenios.create(payload, user);
    return this.getConvenio(id);
  }

  updateConvenio(id, b = {}, user = null) {
    const ex = this.convenios.findById(Number(id));
    if (!ex) return false;
    const patch = {};
    for (const k of ['codigo', 'nombre', 'sindicato', 'norma_homologatoria', 'codigo_afip']) {
      if (b[k] !== undefined) patch[k] = String(b[k] || '').trim();
    }
    if (b.vigencia_desde !== undefined) patch.vigencia_desde = String(b.vigencia_desde || '').slice(0, 7);
    if (b.vigencia_hasta !== undefined) patch.vigencia_hasta = String(b.vigencia_hasta || '').slice(0, 7);
    if (b.modo_dias_licencia !== undefined) {
      patch.modo_dias_licencia = ['corridos', 'habiles'].includes(String(b.modo_dias_licencia || '')) ? String(b.modo_dias_licencia) : 'corridos';
    }
    if (b.activo !== undefined) patch.activo = Number(b.activo) ? 1 : 0;
    const desde = patch.vigencia_desde ?? ex.vigencia_desde ?? '';
    const hasta = patch.vigencia_hasta ?? ex.vigencia_hasta ?? '';
    if (hasta && desde && hasta < desde) throw new Error('La vigencia hasta no puede ser anterior a la vigencia desde.');
    this.convenios.validate(patch, { partial: true });
    return this.convenios.update(Number(id), patch, user);
  }

  deleteConvenio(id) {
    return this.convenios.delete(Number(id));
  }

  createCategoria(b = {}, user = null) {
    const convenioId = Number(b.convenio_id || 0);
    if (!convenioId || !this.convenios.findById(convenioId)) throw new Error('Convenio no encontrado.');
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw new Error('El nombre de la categoría es obligatorio.');
    const payload = {
      convenio_id: convenioId,
      codigo: String(b.codigo || '').trim().toUpperCase(),
      nombre,
      sueldo_basico: Math.max(0, Number(b.sueldo_basico || 0)),
      adicionales_pct: Math.max(0, Number(b.adicionales_pct || 0)),
      vigencia_desde: String(b.vigencia_desde || '').slice(0, 7),
      vigencia_hasta: String(b.vigencia_hasta || '').slice(0, 7),
      activo: b.activo === undefined ? 1 : (Number(b.activo) ? 1 : 0),
    };
    if (payload.vigencia_hasta && payload.vigencia_desde && payload.vigencia_hasta < payload.vigencia_desde) {
      throw new Error('La vigencia hasta no puede ser anterior a la vigencia desde.');
    }
    assertSinSolape({ convenioId, codigo: payload.codigo, desde: payload.vigencia_desde, hasta: payload.vigencia_hasta });
    this.categorias.validate(payload);
    const id = this.categorias.create(payload, user);
    return this.categorias.findById(id);
  }

  updateCategoria(id, b = {}, user = null) {
    const ex = this.categorias.findById(Number(id));
    if (!ex) return false;
    const patch = {};
    if (b.codigo !== undefined) patch.codigo = String(b.codigo || '').trim().toUpperCase();
    if (b.nombre !== undefined) patch.nombre = String(b.nombre || '').trim();
    if (b.sueldo_basico !== undefined) patch.sueldo_basico = Math.max(0, Number(b.sueldo_basico || 0));
    if (b.adicionales_pct !== undefined) patch.adicionales_pct = Math.max(0, Number(b.adicionales_pct || 0));
    if (b.vigencia_desde !== undefined) patch.vigencia_desde = String(b.vigencia_desde || '').slice(0, 7);
    if (b.vigencia_hasta !== undefined) patch.vigencia_hasta = String(b.vigencia_hasta || '').slice(0, 7);
    if (b.activo !== undefined) patch.activo = Number(b.activo) ? 1 : 0;
    const desde = patch.vigencia_desde ?? ex.vigencia_desde ?? '';
    const hasta = patch.vigencia_hasta ?? ex.vigencia_hasta ?? '';
    if (hasta && desde && hasta < desde) throw new Error('La vigencia hasta no puede ser anterior a la vigencia desde.');
    assertSinSolape({
      convenioId: ex.convenio_id,
      codigo: patch.codigo ?? ex.codigo ?? '',
      desde,
      hasta,
      excludeId: ex.id,
    });
    this.categorias.validate(patch, { partial: true });
    return this.categorias.update(Number(id), patch, user);
  }

  deleteCategoria(id) {
    return this.categorias.delete(Number(id));
  }

  /** Escala vigente de una categoría (o del convenio) en un período YYYY-MM. */
  resolverEscala({ categoria_id = null, convenio_id = null, periodo = '' } = {}) {
    const per = String(periodo || '').slice(0, 7);
    let rows = [];
    if (categoria_id) {
      const cat = this.categorias.findById(Number(categoria_id));
      if (!cat) return null;
      // La FK puede apuntar a una vigencia vieja: buscar la fila vigente de
      // la misma categoría lógica (convenio + código, o convenio + nombre).
      const hermanas = this.categorias.query().where('convenio_id', Number(cat.convenio_id)).all();
      rows = hermanas.filter(c => (cat.codigo
        ? String(c.codigo || '') === String(cat.codigo)
        : String(c.nombre || '') === String(cat.nombre || '')));
      if (!rows.length) rows = [cat];
    } else if (convenio_id) {
      rows = this.categorias.query().where('convenio_id', Number(convenio_id)).all();
    } else {
      return null;
    }
    const vigentes = rows
      .filter(c => Number(c.activo ?? 1) === 1)
      .filter(c => {
        const [d, h] = rangoVigencia(c.vigencia_desde, c.vigencia_hasta);
        return !per || (d <= per && per <= h);
      })
      .sort((a, b) => String(b.vigencia_desde || '').localeCompare(String(a.vigencia_desde || '')));
    return vigentes[0] || null;
  }

  validarBasico({ categoria_id = null, sueldo_basico = 0, periodo = '' } = {}) {
    const escala = this.resolverEscala({ categoria_id, periodo });
    if (!escala) return { ok: true, escala: null, mensaje: '' };
    const basico = Number(sueldo_basico || 0);
    const piso = Number(escala.sueldo_basico || 0);
    if (basico > 0 && basico < piso - 0.005) {
      return {
        ok: false,
        escala,
        mensaje: `El sueldo básico ($${basico.toLocaleString('es-AR')}) está por debajo de la escala CCT vigente ($${piso.toLocaleString('es-AR')}) para ${escala.nombre}.`,
      };
    }
    return { ok: true, escala, mensaje: '' };
  }

  costoHoraCategoria(categoria_id, periodo = '') {
    const escala = this.resolverEscala({ categoria_id, periodo });
    return escala ? round2(Number(escala.sueldo_basico || 0) / 200) : 0;
  }

  nombresParaFk({ convenio_id = null, categoria_id = null } = {}) {
    const categoria = categoria_id ? this.categorias.findById(Number(categoria_id)) : null;
    const convenioId = categoria?.convenio_id || convenio_id;
    const convenio = convenioId ? this.convenios.findById(Number(convenioId)) : null;
    return {
      convenio_cct_id: convenio?.id || null,
      categoria_cct_id: categoria?.id || null,
      convenio_cct: convenio?.nombre || '',
      categoria_laboral: categoria?.nombre || '',
    };
  }
}

export const defaultCctService = new CctService();

export const listConvenios = (...args) => defaultCctService.listConvenios(...args);
export const getConvenio = (...args) => defaultCctService.getConvenio(...args);
export const createConvenio = (...args) => defaultCctService.createConvenio(...args);
export const updateConvenio = (...args) => defaultCctService.updateConvenio(...args);
export const deleteConvenio = (...args) => defaultCctService.deleteConvenio(...args);
export const createCategoria = (...args) => defaultCctService.createCategoria(...args);
export const updateCategoria = (...args) => defaultCctService.updateCategoria(...args);
export const deleteCategoria = (...args) => defaultCctService.deleteCategoria(...args);
export const resolverEscalaCct = (opts) => defaultCctService.resolverEscala(opts);
export const costoHoraCategoria = (...args) => defaultCctService.costoHoraCategoria(...args);
