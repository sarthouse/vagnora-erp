import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { TIPOS_PRODUCTO, TIPOS_CONTACTO, TIPOS_PLAN_CUENTA } from '../../../core/stateMachine.js';
import { sanitizeRichHtml } from '../../../core/sanitize.js';
import { getJurisdiccionByProvincia } from '../../../../public/lib/jurisdicciones.js';
import { canonicalizeCondicionIva, normalizeRegimenIibb } from '../../afip/services/fiscalRules.js';
import { createPlantilla } from '../../inventario/services/productoService.js';
import { getPlantillasConMovimientos } from '../../inventario/services/inventarioService.js';
import { createReceta, addRecetaEtapa, addRecetaLinea } from '../../mrp/services/recetaService.js';
import { createProductoProveedor, updateProductoProveedor } from '../../comercial/services/condicionesComercialesService.js';
import { readXlsxRowsFromBuffer, writeXlsxBuffer, filasToObjects } from '../../../core/xlsxEngine.js';

const categoriaRepo = new BaseRepository({ model: MODELS.categorias });
const varianteRepo = new BaseRepository({ model: MODELS.variantes });
const unidadRepo = new BaseRepository({ model: MODELS.unidades_medida });
const planCuentaRepo = new BaseRepository({ model: MODELS.plan_cuentas });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const productoProveedorRepo = new BaseRepository({ model: MODELS.producto_proveedores });
const recetaRepo = new BaseRepository({ model: MODELS.recetas });
const recetaEtapaRepo = new BaseRepository({ model: MODELS.receta_etapas });
const recetaLineaRepo = new BaseRepository({ model: MODELS.receta_lineas });
const asientoLineaRepo = new BaseRepository({ model: MODELS.asiento_lineas });

const MAX_EXCHANGE_ITEMS = 5000;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

class DryRunRollback extends Error {
  constructor(result) {
    super('DRY_RUN_ROLLBACK');
    this.result = result;
  }
}

function stripDangerousKeys(val) {
  if (Array.isArray(val)) return val.map(stripDangerousKeys);
  if (val && typeof val === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(val)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      clean[k] = stripDangerousKeys(v);
    }
    return clean;
  }
  return val;
}

function parseJsonSafe(raw, fallback) {
  try {
    return stripDangerousKeys(JSON.parse(raw));
  } catch {
    return fallback;
  }
}

function normStr(v) {
  return String(v ?? '').trim();
}

function buildExchangeContext() {
  const categorias = categoriaRepo.findAll();
  const categoriasByNombre = new Map(categorias.map(c => [normStr(c.nombre).toLowerCase(), c]));

  const unidades = unidadRepo.findAll();
  const unidadesByNombre = new Map(unidades.map(u => [normStr(u.nombre).toLowerCase(), u]));

  const variantes = varianteRepo.findAll();
  const variantesByKey = new Map(
    variantes.map(v => [`${normStr(v.atributo).toLowerCase()}::${normStr(v.valor).toLowerCase()}`, v]),
  );

  const cuentas = planCuentaRepo.findAll();
  const cuentasByCodigo = new Map(cuentas.map(c => [normStr(c.codigo), c]));
  const cuentasConAsientos = new Set(
    asientoLineaRepo.query().select('DISTINCT plan_cuenta_id as plan_cuenta_id').all()
      .map(r => Number(r.plan_cuenta_id))
      .filter(Boolean),
  );

  const contactos = contactoRepo.findAll();
  const contactosByCuit = new Map();
  const contactosByEmail = new Map();
  const contactosByNombre = new Map();
  for (const c of contactos) {
    const cd = String(c.cuit || '').replace(/\D+/g, '');
    if (cd) contactosByCuit.set(cd, c);
    const em = normStr(c.email).toLowerCase();
    if (em) contactosByEmail.set(em, c);
    const nm = normStr(c.nombre).toLowerCase();
    if (nm) contactosByNombre.set(nm, c);
  }

  const plantillas = plantillaRepo.findAll();
  const plantillasByCodigo = new Map();
  const plantillasByNombre = new Map();
  for (const pt of plantillas) {
    const cod = normStr(pt.codigo).toLowerCase();
    if (cod) plantillasByCodigo.set(cod, pt);
    const nm = normStr(pt.nombre).toLowerCase();
    if (nm) plantillasByNombre.set(nm, pt);
  }
  const plantillasConMov = getPlantillasConMovimientos();

  const productos = productoRepo.findAll();
  const productosByPlantilla = new Map();
  const productosBySku = new Map();
  const productosByNombre = new Map();
  for (const p of productos) {
    if (!productosByPlantilla.has(p.plantilla_id)) productosByPlantilla.set(p.plantilla_id, []);
    productosByPlantilla.get(p.plantilla_id).push(p);
    const sku = normStr(p.sku || p.codigo).toLowerCase();
    if (sku) productosBySku.set(sku, p);
    const nm = normStr(p.nombre).toLowerCase();
    if (nm) productosByNombre.set(nm, p);
  }

  const recetas = recetaRepo.findAll();
  const recetasByKey = new Map(
    recetas.map(r => [`${r.plantilla_id}::${normStr(r.nombre).toLowerCase()}`, r]),
  );

  return {
    categoriasByNombre,
    unidadesByNombre,
    variantesByKey,
    cuentasByCodigo,
    cuentasConAsientos,
    contactosByCuit,
    contactosByEmail,
    contactosByNombre,
    plantillasByCodigo,
    plantillasByNombre,
    plantillasConMov,
    productosByPlantilla,
    productosBySku,
    productosByNombre,
    recetasByKey,
  };
}

function findOrCreateCategoria(nombre, ctx) {
  const n = normStr(nombre);
  if (!n) return null;
  const key = n.toLowerCase();
  const found = ctx.categoriasByNombre.get(key);
  if (found) return found.id;
  const id = categoriaRepo.create({ nombre: n });
  ctx.categoriasByNombre.set(key, { id, nombre: n });
  return id;
}

function findOrCreateUnidad(nombre, ctx) {
  const n = normStr(nombre) || 'unidades';
  const key = n.toLowerCase();
  const found = ctx.unidadesByNombre.get(key);
  if (found) return found.id;
  const id = unidadRepo.create({ nombre: n, tipo: 'unidad', factor: 1 });
  ctx.unidadesByNombre.set(key, { id, nombre: n });
  return id;
}

function resolveContactoProveedor(pv, ctx) {
  const cuitDigits = String(pv?.proveedor_cuit || pv?.cuit || '').replace(/\D+/g, '');
  const pvNombre = normStr(pv?.proveedor_nombre || pv?.proveedor || pv?.contacto_nombre);
  if (!cuitDigits && !pvNombre) return { contacto: null, cuitDigits, pvNombre };
  const contacto = (cuitDigits && ctx.contactosByCuit.get(cuitDigits))
    || (pvNombre && ctx.contactosByNombre.get(pvNombre.toLowerCase()))
    || null;
  return { contacto, cuitDigits, pvNombre };
}

function resolveDefaultProveedorForPlantilla(item, ctx) {
  const explicit = resolveContactoProveedor(item, ctx);
  if (explicit.cuitDigits || explicit.pvNombre) {
    if (!explicit.contacto) throw new Error(`Proveedor no encontrado: "${explicit.pvNombre || item.proveedor_cuit}"`);
    return {
      proveedor_id: explicit.contacto.id,
      lead_time_dias: item.lead_time_dias !== undefined ? Math.max(0, Number(item.lead_time_dias) || 0) : null,
    };
  }
  const provs = Array.isArray(item.proveedores) ? item.proveedores : [];
  if (!provs.length) {
    return {
      proveedor_id: null,
      lead_time_dias: item.lead_time_dias !== undefined ? Math.max(0, Number(item.lead_time_dias) || 0) : null,
    };
  }
  const sorted = provs
    .slice()
    .sort((a, b) => {
      const actA = a?.activo === false || a?.activo === 0 ? 1 : 0;
      const actB = b?.activo === false || b?.activo === 0 ? 1 : 0;
      if (actA !== actB) return actA - actB;
      return Number(a?.prioridad ?? 1) - Number(b?.prioridad ?? 1);
    });
  const primary = sorted[0];
  const { contacto } = resolveContactoProveedor(primary, ctx);
  return {
    proveedor_id: contacto?.id || null,
    lead_time_dias: item.lead_time_dias !== undefined
      ? Math.max(0, Number(item.lead_time_dias) || 0)
      : Math.max(0, Number(primary?.lead_time_dias ?? 0)),
  };
}

function syncProductoProveedores(plantillaId, proveedores, ctx) {
  if (!Array.isArray(proveedores) || proveedores.length === 0) return;
  const existingRows = productoProveedorRepo.findWhere({ plantilla_id: Number(plantillaId) });
  for (const pv of proveedores) {
    const { contacto, cuitDigits, pvNombre } = resolveContactoProveedor(pv, ctx);
    if (!cuitDigits && !pvNombre) throw new Error('Falta proveedor_nombre en línea de proveedor');
    if (!contacto) throw new Error(`Proveedor no encontrado: "${pvNombre || pv.proveedor_cuit}"`);

    const skus = Array.isArray(pv.variante_skus) ? pv.variante_skus : [];
    const productoIds = skus
      .map(s => ctx.productosBySku.get(normStr(s).toLowerCase())?.id)
      .filter(Boolean);

    const codigoProv = normStr(pv.codigo_proveedor);
    const match = existingRows.find(r =>
      Number(r.contacto_id) === Number(contacto.id)
      && (!codigoProv || !r.codigo_proveedor || normStr(r.codigo_proveedor) === codigoProv),
    );

    const payload = {
      plantilla_id: Number(plantillaId),
      contacto_id: contacto.id,
      producto_ids: productoIds,
      codigo_proveedor: codigoProv,
      precio: Number(pv.precio ?? 0),
      moneda: normStr(pv.moneda) || 'ARS',
      cantidad_minima: Number(pv.cantidad_minima ?? 1),
      multiplo_compra: Math.max(1, Number(pv.multiplo_compra ?? 1)),
      lead_time_dias: Number(pv.lead_time_dias ?? 0),
      prioridad: Number(pv.prioridad ?? 1),
      activo: pv.activo !== undefined ? (pv.activo ? 1 : 0) : 1,
    };

    if (match) {
      updateProductoProveedor(match.id, payload);
      Object.assign(match, payload);
    } else {
      const id = createProductoProveedor(payload);
      existingRows.push({ id, ...payload });
    }
  }
}

const REGISTRY = {
  categorias: {
    label: 'Categorías',
    description: 'Rubros de productos e insumos',
    template: [
      { nombre: 'Bases', descripcion: 'Suelas y bases', se_fabrica: 0, se_compra: 1, se_vende: 0 },
      { nombre: 'Calzado Terminado', descripcion: 'Producto final', se_fabrica: 1, se_compra: 0, se_vende: 1 },
    ],
    exportItems: () => categoriaRepo.findAll().map(c => ({
      nombre: c.nombre,
      descripcion: c.descripcion || '',
      se_fabrica: Number(c.se_fabrica || 0),
      se_compra: Number(c.se_compra || 0),
      se_vende: Number(c.se_vende || 0),
    })),
    importItem: (item, { mode, ctx }) => {
      const nombre = normStr(item.nombre);
      if (!nombre) throw new Error('Falta nombre de categoría');
      const key = nombre.toLowerCase();
      const existing = ctx.categoriasByNombre.get(key);
      const data = {
        nombre,
        descripcion: normStr(item.descripcion),
        se_fabrica: item.se_fabrica ? 1 : 0,
        se_compra: item.se_compra ? 1 : 0,
        se_vende: item.se_vende ? 1 : 0,
      };
      if (existing) {
        if (mode === 'skip_existing') return 'skipped';
        categoriaRepo.validate(data, { partial: true });
        categoriaRepo.update(existing.id, data);
        Object.assign(existing, data);
        return 'updated';
      }
      categoriaRepo.validate(data);
      const id = categoriaRepo.create(data);
      ctx.categoriasByNombre.set(key, { id, ...data });
      return 'created';
    },
  },

  variantes: {
    label: 'Variantes',
    description: 'Atributos y valores (ej. Talle, Color)',
    template: [
      { atributo: 'Talle', valor: '35', abreviatura: '35' },
      { atributo: 'Color', valor: 'Negro', abreviatura: 'NEG' },
    ],
    exportItems: () => varianteRepo.findAll().map(v => ({
      atributo: v.atributo,
      valor: v.valor,
      abreviatura: v.abreviatura || '',
    })),
    importItem: (item, { mode, ctx }) => {
      const atributo = normStr(item.atributo);
      const valor = normStr(item.valor);
      if (!atributo || !valor) throw new Error('Falta atributo o valor');
      const key = `${atributo.toLowerCase()}::${valor.toLowerCase()}`;
      const existing = ctx.variantesByKey.get(key);
      const data = { atributo, valor, abreviatura: normStr(item.abreviatura) };
      if (existing) {
        if (mode === 'skip_existing') return 'skipped';
        varianteRepo.validate(data, { partial: true });
        varianteRepo.update(existing.id, data);
        Object.assign(existing, data);
        return 'updated';
      }
      varianteRepo.validate(data);
      const id = varianteRepo.create(data);
      ctx.variantesByKey.set(key, { id, ...data });
      return 'created';
    },
  },

  cuentas_contables: {
    label: 'Plan de Cuentas',
    description: 'Cuentas contables jerárquicas por código',
    template: [
      { codigo: '5.1.01', nombre: 'Costo de Mercadería Vendida', tipo: TIPOS_PLAN_CUENTA.EGRESO, imputable: 1, padre_codigo: '5.1', activa: 1 },
    ],
    exportItems: () => {
      const all = planCuentaRepo.findAll();
      const byId = new Map(all.map(c => [c.id, c]));
      return all.map(c => ({
        codigo: c.codigo,
        nombre: c.nombre,
        tipo: c.tipo,
        naturaleza: c.naturaleza || 'deudora',
        imputable: Number(c.imputable ?? 1),
        padre_codigo: c.padre_id ? (byId.get(c.padre_id)?.codigo || '') : '',
        activa: Number(c.activa ?? 1),
      }));
    },
    importItem: (item, { mode, ctx }) => {
      const codigo = normStr(item.codigo);
      const nombre = normStr(item.nombre);
      if (!codigo || !nombre) throw new Error('Falta código o nombre de cuenta');
      const tipo = normStr(item.tipo) || 'egreso';
      const defaultNat = (tipo === 'ingreso' || tipo === 'pasivo' || tipo === 'patrimonio') ? 'acreedora' : 'deudora';
      const padre = item.padre_codigo ? ctx.cuentasByCodigo.get(normStr(item.padre_codigo)) : null;
      const existing = ctx.cuentasByCodigo.get(codigo);
      const data = {
        codigo,
        nombre,
        tipo,
        naturaleza: normStr(item.naturaleza) || defaultNat,
        imputable: item.imputable !== undefined ? (item.imputable ? 1 : 0) : 1,
        padre_id: padre?.id || null,
        activo: (item.activo ?? item.activa) !== undefined ? ((item.activo ?? item.activa) ? 1 : 0) : 1,
      };
      if (existing) {
        if (mode === 'skip_existing') return 'skipped';
        if (ctx.cuentasConAsientos.has(Number(existing.id)) && existing.naturaleza && data.naturaleza !== existing.naturaleza) {
          throw new Error(`No se puede cambiar la naturaleza de la cuenta "${codigo}" porque tiene asientos registrados`);
        }
        planCuentaRepo.validate(data, { partial: true });
        planCuentaRepo.update(existing.id, data);
        Object.assign(existing, data);
        return 'updated';
      }
      planCuentaRepo.validate(data);
      const id = planCuentaRepo.create(data);
      ctx.cuentasByCodigo.set(codigo, { id, ...data });
      return 'created';
    },
    afterImport: (items, ctx) => {
      for (const item of items) {
        const pc = ctx.cuentasByCodigo.get(normStr(item.codigo));
        const padreCod = normStr(item.padre_codigo);
        if (pc && padreCod && !pc.padre_id) {
          const padre = ctx.cuentasByCodigo.get(padreCod);
          if (padre && padre.id !== pc.id) {
            planCuentaRepo.update(pc.id, { padre_id: padre.id });
            pc.padre_id = padre.id;
          }
        }
      }
    },
  },

  contactos: {
    label: 'Contactos',
    description: 'Clientes, proveedores y talleres',
    template: [
      {
        nombre: 'Proveedor Ejemplo SA',
        cuit: '30-12345678-9',
        condicion_iva: 'Responsable Inscripto',
        iibb_numero: '901-123456-7',
        regimen_iibb: 'convenio_multilateral',
        email: 'ventas@ejemplo.com',
        telefono: '11-5555-0000',
        direccion: 'Av. Siempreviva 742',
        localidad: 'CABA',
        provincia: 'CABA',
        banco: 'Galicia',
        cbu_cvu: '0070012345678901234567',
        alias: 'PROVEEDOR.EJEMPLO',
        observaciones: 'Proveedor principal de insumos',
        es_cliente: 0,
        es_proveedor: 1,
        es_taller: 0,
        categoria: 'Insumos / Productos',
        tipo_contacto: TIPOS_CONTACTO.PRINCIPAL,
        subcontactos: [
          { nombre: 'Administración Ejemplo', tipo_contacto: TIPOS_CONTACTO.FACTURACION, contacto_nombre: 'Administración', email: 'facturacion@ejemplo.com', telefono: '11-5555-0001' },
        ],
      },
    ],
    exportItems: () => {
      const all = contactoRepo.findAll();
      const childrenByParent = new Map();
      for (const c of all) {
        if (c.parent_id) {
          const pid = Number(c.parent_id);
          if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
          childrenByParent.get(pid).push(c);
        }
      }
      const mapContacto = (c) => ({
        nombre: c.nombre,
        cuit: c.cuit || '',
        condicion_iva: c.condicion_iva || 'Consumidor Final',
        iibb_numero: c.iibb_numero || '',
        regimen_iibb: c.regimen_iibb || '',
        categoria: c.categoria || '',
        tipo_contacto: c.tipo_contacto || 'principal',
        contacto_nombre: c.contacto_nombre || '',
        email: c.email || '',
        telefono: c.telefono || '',
        direccion: c.direccion || '',
        localidad: c.localidad || '',
        provincia: c.provincia || '',
        codigo_postal: c.codigo_postal || '',
        banco: c.banco || '',
        cbu_cvu: c.cbu_cvu || '',
        alias: c.alias || '',
        titular_cuenta: c.titular_cuenta || '',
        es_cliente: Number(c.es_cliente || 0),
        es_proveedor: Number(c.es_proveedor || 0),
        es_taller: Number(c.es_taller || 0),
        es_empleado: Number(c.es_empleado || 0),
        observaciones: c.observaciones || c.notas || '',
        custom_fields: parseJsonSafe(c.custom_fields_json, {}),
      });
      return all.filter(c => !c.parent_id).map(c => {
        const subs = (childrenByParent.get(Number(c.id)) || []).map(mapContacto);
        return {
          ...mapContacto(c),
          ...(subs.length ? { subcontactos: subs } : {}),
        };
      });
    },
    importItem: (item, { mode, ctx }) => {
      const upsertSingle = (rec, forcedParentId = null) => {
        const nombre = normStr(rec.nombre);
        if (!nombre) throw new Error('Falta nombre de contacto');
        const cuit = normStr(rec.cuit);
        const cuitDigits = cuit.replace(/\D+/g, '');
        const emailNorm = normStr(rec.email).toLowerCase();
        const existing = (cuitDigits && ctx.contactosByCuit.get(cuitDigits))
          || (emailNorm && ctx.contactosByEmail.get(emailNorm))
          || ctx.contactosByNombre.get(nombre.toLowerCase());
        const rawProvincia = normStr(rec.provincia);
        const jurisRaw = normStr(rec.jurisdiccion_codigo);
        const jurMatch = getJurisdiccionByProvincia(rawProvincia || jurisRaw);
        const tipoRaw = normStr(rec.tipo_contacto).toLowerCase();
        const tipo_contacto = ['principal', 'contacto', 'entrega', 'facturacion'].includes(tipoRaw)
          ? tipoRaw
          : (forcedParentId ? 'contacto' : 'principal');

        let parent_id = forcedParentId;
        if (!parent_id && rec.contacto_padre) {
          const pRef = normStr(rec.contacto_padre);
          const pDigits = pRef.replace(/\D+/g, '');
          const pRec = (pDigits && ctx.contactosByCuit.get(pDigits)) || ctx.contactosByNombre.get(pRef.toLowerCase());
          if (pRec) parent_id = pRec.id;
        }

        const data = {
          nombre,
          cuit,
          condicion_iva: canonicalizeCondicionIva(normStr(rec.condicion_iva)),
          jurisdiccion_codigo: jurisRaw || jurMatch?.codigo || '',
          iibb_numero: normStr(rec.iibb_numero),
          regimen_iibb: normalizeRegimenIibb(normStr(rec.regimen_iibb)),
          categoria: normStr(rec.categoria || rec.rubro),
          tipo_contacto,
          contacto_nombre: normStr(rec.contacto_nombre),
          ...(parent_id !== null ? { parent_id } : {}),
          email: normStr(rec.email),
          telefono: normStr(rec.telefono),
          direccion: normStr(rec.direccion),
          localidad: normStr(rec.localidad),
          provincia: jurMatch ? jurMatch.nombre : rawProvincia,
          codigo_postal: normStr(rec.codigo_postal),
          banco: normStr(rec.banco),
          cbu_cvu: normStr(rec.cbu_cvu),
          alias: normStr(rec.alias),
          titular_cuenta: normStr(rec.titular_cuenta),
          es_cliente: rec.es_cliente ? 1 : 0,
          es_proveedor: rec.es_proveedor ? 1 : 0,
          es_taller: rec.es_taller ? 1 : 0,
          es_empleado: rec.es_empleado ? 1 : 0,
          observaciones: normStr(rec.observaciones ?? rec.notas),
          ...(rec.custom_fields !== undefined ? { custom_fields: rec.custom_fields } : {}),
        };
        let targetId;
        let status;
        if (existing) {
          if (mode === 'skip_existing') {
            targetId = existing.id;
            status = 'skipped';
          } else {
            contactoRepo.validate(data, { partial: true });
            contactoRepo.update(existing.id, data);
            Object.assign(existing, data);
            if (cuitDigits) ctx.contactosByCuit.set(cuitDigits, existing);
            if (emailNorm) ctx.contactosByEmail.set(emailNorm, existing);
            ctx.contactosByNombre.set(nombre.toLowerCase(), existing);
            targetId = existing.id;
            status = 'updated';
          }
        } else {
          contactoRepo.validate(data);
          targetId = contactoRepo.create(data);
          const newRec = { id: targetId, ...data };
          if (cuitDigits) ctx.contactosByCuit.set(cuitDigits, newRec);
          if (emailNorm) ctx.contactosByEmail.set(emailNorm, newRec);
          ctx.contactosByNombre.set(nombre.toLowerCase(), newRec);
          status = 'created';
        }
        return { targetId, status };
      };

      const { targetId, status } = upsertSingle(item, null);
      if (Array.isArray(item.subcontactos)) {
        for (const sub of item.subcontactos) {
          upsertSingle(sub, targetId);
        }
      }
      return status;
    },
  },

  productos: {
    label: 'Productos (Plantillas y Variantes)',
    description: 'Plantillas con sus variantes, precios, costos y categorías',
    template: [
      {
        nombre: 'Zapatilla Demo',
        codigo: 'ZAP-DEMO',
        categoria: 'Calzado Terminado',
        unidad: 'pares',
        precio_base: 45000,
        costo_base: 22000,
        se_fabrica: 1,
        se_compra: 0,
        se_vende: 1,
        variantes: [
          { sku: 'ZAP-DEMO-38', costo: 22000, precio: 45000, combinacion: { Talle: '38' } },
          { sku: 'ZAP-DEMO-39', costo: 22000, precio: 45000, combinacion: { Talle: '39' } },
        ],
        proveedores: [
          {
            proveedor_nombre: 'Proveedor Ejemplo SA',
            codigo_proveedor: 'PROV-ZAP-01',
            precio: 21500,
            moneda: 'ARS',
            cantidad_minima: 10,
            multiplo_compra: 10,
            lead_time_dias: 7,
            prioridad: 1,
            activo: 1,
          },
        ],
      },
    ],
    exportItems: () => {
      const cats = new Map(categoriaRepo.findAll().map(c => [c.id, c.nombre]));
      const uoms = new Map(unidadRepo.findAll().map(u => [u.id, u.nombre]));
      const ctas = new Map(planCuentaRepo.findAll().map(c => [c.id, c.codigo]));
      const contactos = new Map(contactoRepo.findAll().map(c => [c.id, c]));
      const allProds = productoRepo.findAll();
      const prodById = new Map(allProds.map(p => [Number(p.id), p]));
      const provsByPlantilla = new Map();
      const allProdProvs = productoProveedorRepo.findAll();
      for (const pp of allProdProvs) {
        const ptId = Number(pp.plantilla_id || prodById.get(Number(pp.producto_id))?.plantilla_id || 0);
        if (!ptId) continue;
        if (!provsByPlantilla.has(ptId)) provsByPlantilla.set(ptId, []);
        provsByPlantilla.get(ptId).push(pp);
      }
      return plantillaRepo.findAll().map(pt => ({
        nombre: pt.nombre,
        codigo: pt.codigo || '',
        categoria: cats.get(pt.categoria_id) || '',
        unidad: uoms.get(pt.unidad_id) || 'unidades',
        descripcion: pt.descripcion || '',
        precio_base: Number(pt.precio_base || 0),
        costo_base: Number(pt.costo_base || 0),
        stock_minimo: Number(pt.stock_minimo || 0),
        se_fabrica: Number(pt.se_fabrica || 0),
        se_compra: Number(pt.se_compra || 0),
        se_vende: Number(pt.se_vende || 0),
        proveedor_nombre: pt.proveedor_id ? (contactos.get(pt.proveedor_id)?.nombre || '') : '',
        lead_time_dias: Number(pt.lead_time_dias || 0),
        cuenta_venta_codigo: pt.cuenta_venta_id ? (ctas.get(pt.cuenta_venta_id) || '') : '',
        cuenta_compra_codigo: pt.cuenta_compra_id ? (ctas.get(pt.cuenta_compra_id) || '') : '',
        custom_fields: parseJsonSafe(pt.custom_fields_json, {}),
        variantes: allProds
          .filter(p => Number(p.plantilla_id) === Number(pt.id))
          .map(p => ({
            nombre: p.nombre,
            sku: p.sku || p.codigo || '',
            codigo_barras: p.codigo_barras || '',
            costo: Number(p.costo || 0),
            precio: Number(p.precio || 0),
            stock_minimo: Number(p.stock_minimo || 0),
            combinacion: parseJsonSafe(p.combinacion_json, {}),
            custom_fields: parseJsonSafe(p.custom_fields_json, {}),
          })),
        proveedores: (provsByPlantilla.get(Number(pt.id)) || []).map(pp => {
          const ct = contactos.get(pp.contacto_id);
          const ids = parseJsonSafe(pp.producto_ids_json, []);
          const allIds = ids.length ? ids : (pp.producto_id ? [pp.producto_id] : []);
          const varianteSkus = allIds
            .map(pid => prodById.get(Number(pid)))
            .map(p => p?.sku || p?.codigo || '')
            .filter(Boolean);
          return {
            proveedor_nombre: ct?.nombre || '',
            proveedor_cuit: ct?.cuit || '',
            codigo_proveedor: pp.codigo_proveedor || '',
            precio: Number(pp.precio || 0),
            moneda: pp.moneda || 'ARS',
            cantidad_minima: Number(pp.cantidad_minima ?? 1),
            multiplo_compra: Math.max(1, Number(pp.multiplo_compra ?? 1)),
            lead_time_dias: Number(pp.lead_time_dias || 0),
            prioridad: Number(pp.prioridad || 1),
            activo: Number(pp.activo ?? 1),
            ...(varianteSkus.length ? { variante_skus: varianteSkus } : {}),
          };
        }),
      }));
    },
    importItem: (item, { mode, ctx }) => {
      const nombre = normStr(item.nombre);
      if (!nombre) throw new Error('Falta nombre de plantilla');
      const catId = findOrCreateCategoria(item.categoria || 'General', ctx);
      const uomId = findOrCreateUnidad(item.unidad || 'unidades', ctx);
      const codigoNorm = normStr(item.codigo).toLowerCase();
      const existing = (codigoNorm && ctx.plantillasByCodigo.get(codigoNorm))
        || ctx.plantillasByNombre.get(nombre.toLowerCase());
      if (existing && mode === 'skip_existing') return 'skipped';

      const ctaV = item.cuenta_venta_codigo ? (ctx.cuentasByCodigo.get(normStr(item.cuenta_venta_codigo))?.id || null) : null;
      const ctaC = item.cuenta_compra_codigo ? (ctx.cuentasByCodigo.get(normStr(item.cuenta_compra_codigo))?.id || null) : null;
      const defProv = resolveDefaultProveedorForPlantilla(item, ctx);

      if (existing) {
        if (item.tipo && ctx.plantillasConMov.has(Number(existing.id)) && existing.tipo && item.tipo !== existing.tipo) {
          throw new Error(`No se puede cambiar el tipo estructural ("${existing.tipo}" -> "${item.tipo}") de una plantilla con movimientos`);
        }
        const updData = {
          nombre,
          codigo: normStr(item.codigo),
          categoria_id: catId,
          unidad_id: uomId,
          descripcion: sanitizeRichHtml(normStr(item.descripcion)),
          precio_base: Number(item.precio_base || 0),
          costo_base: Number(item.costo_base || 0),
          stock_minimo: Number(item.stock_minimo || 0),
          se_fabrica: item.se_fabrica ? 1 : 0,
          se_compra: item.se_compra ? 1 : 0,
          se_vende: item.se_vende ? 1 : 0,
          proveedor_id: defProv.proveedor_id ?? existing.proveedor_id ?? null,
          lead_time_dias: defProv.lead_time_dias ?? existing.lead_time_dias ?? 0,
          cuenta_venta_id: ctaV || existing.cuenta_venta_id || null,
          cuenta_compra_id: ctaC || existing.cuenta_compra_id || null,
          ...(item.custom_fields !== undefined ? { custom_fields: item.custom_fields } : {}),
        };
        plantillaRepo.validate(updData, { partial: true });
        plantillaRepo.update(existing.id, updData);
        Object.assign(existing, updData);
        const existingVars = ctx.productosByPlantilla.get(existing.id) || [];
        for (const v of (Array.isArray(item.variantes) ? item.variantes : [])) {
          const comboKey = JSON.stringify(v.combinacion || {});
          const varRow = existingVars.find(
            p => (v.sku && normStr(p.sku) === normStr(v.sku)) || p.combinacion_json === comboKey,
          );
          if (varRow) {
            const patch = {
              costo: Number(v.costo ?? item.costo_base ?? varRow.costo),
              precio: Number(v.precio ?? item.precio_base ?? varRow.precio),
              sku: normStr(v.sku) || varRow.sku,
              codigo_barras: normStr(v.codigo_barras) || varRow.codigo_barras,
              stock_minimo: Number(v.stock_minimo ?? varRow.stock_minimo ?? 0),
            };
            productoRepo.update(varRow.id, patch);
            Object.assign(varRow, patch);
          } else {
            const newVarData = {
              plantilla_id: existing.id,
              nombre: normStr(v.nombre) || `${nombre}${Object.values(v.combinacion || {}).length ? ` (${Object.values(v.combinacion).join(' · ')})` : ''}`,
              sku: normStr(v.sku),
              codigo: normStr(v.sku),
              codigo_barras: normStr(v.codigo_barras),
              costo: Number(v.costo ?? item.costo_base ?? 0),
              precio: Number(v.precio ?? item.precio_base ?? 0),
              stock_minimo: Number(v.stock_minimo || 0),
              combinacion_json: comboKey,
            };
            const vid = productoRepo.create(newVarData);
            const vRec = { id: vid, ...newVarData };
            existingVars.push(vRec);
            ctx.productosByPlantilla.set(existing.id, existingVars);
            if (newVarData.sku) ctx.productosBySku.set(newVarData.sku.toLowerCase(), vRec);
          }
        }
        if (!Array.isArray(item.variantes) || !item.variantes.length) {
          const unicas = ctx.productosByPlantilla.get(existing.id) || [];
          if (unicas.length === 1) {
            const patchUnica = {};
            if (Number(item.costo_base || 0) > 0) patchUnica.costo = Number(item.costo_base);
            if (Number(item.precio_base || 0) > 0) patchUnica.precio = Number(item.precio_base);
            if (Object.keys(patchUnica).length) {
              productoRepo.update(unicas[0].id, patchUnica);
              Object.assign(unicas[0], patchUnica);
            }
          }
        }
        syncProductoProveedores(existing.id, item.proveedores, ctx);
        return 'updated';
      }

      const atributos = [];
      const attrMap = new Map();
      for (const v of (Array.isArray(item.variantes) ? item.variantes : [])) {
        for (const [k, val] of Object.entries(v.combinacion || {})) {
          if (!attrMap.has(k)) attrMap.set(k, new Set());
          attrMap.get(k).add(String(val));
        }
      }
      for (const [atributo, vals] of attrMap.entries()) {
        atributos.push({ atributo, valores: Array.from(vals) });
      }

      const res = createPlantilla({
        nombre,
        codigo: normStr(item.codigo),
        categoria_id: catId,
        unidad_id: uomId,
        descripcion: sanitizeRichHtml(normStr(item.descripcion)),
        precio_base: Number(item.precio_base || 0),
        costo_base: Number(item.costo_base || 0),
        stock_minimo: Number(item.stock_minimo || 0),
        se_fabrica: Boolean(item.se_fabrica),
        se_compra: Boolean(item.se_compra),
        se_vende: Boolean(item.se_vende),
        proveedor_id: defProv.proveedor_id,
        lead_time_dias: defProv.lead_time_dias ?? 0,
        cuenta_venta_id: ctaV,
        cuenta_compra_id: ctaC,
        atributos,
      });

      if (res?.plantilla_id) {
        const ptRec = { id: res.plantilla_id, nombre, codigo: normStr(item.codigo), tipo: TIPOS_PRODUCTO.ALMACENABLE };
        if (codigoNorm) ctx.plantillasByCodigo.set(codigoNorm, ptRec);
        ctx.plantillasByNombre.set(nombre.toLowerCase(), ptRec);

        const createdVars = productoRepo.where('plantilla_id', res.plantilla_id).all();
        ctx.productosByPlantilla.set(res.plantilla_id, createdVars);
        for (const v of createdVars) {
          const sku = normStr(v.sku || v.codigo).toLowerCase();
          if (sku) ctx.productosBySku.set(sku, v);
          ctx.productosByNombre.set(normStr(v.nombre).toLowerCase(), v);
        }

        if (Array.isArray(item.variantes)) {
          for (const v of item.variantes) {
            const combo = v.combinacion || {};
            const match = createdVars.find(p => {
              const pc = parseJsonSafe(p.combinacion_json, {});
              return Object.entries(combo).every(([k, val]) => String(pc[k] || '') === String(val));
            });
            if (match) {
              const patch = {
                costo: Number(v.costo ?? item.costo_base ?? 0),
                precio: Number(v.precio ?? item.precio_base ?? 0),
                sku: normStr(v.sku) || match.sku,
                codigo_barras: normStr(v.codigo_barras) || '',
                stock_minimo: Number(v.stock_minimo || 0),
              };
              productoRepo.update(match.id, patch);
              Object.assign(match, patch);
              if (patch.sku) ctx.productosBySku.set(patch.sku.toLowerCase(), match);
            }
          }
        }
        syncProductoProveedores(res.plantilla_id, item.proveedores, ctx);
      }
      return 'created';
    },
  },

  recetas: {
    label: 'Recetas (BoM)',
    description: 'Recetas completas con etapas, insumos y variantes aplicadas',
    template: [
      {
        nombre: 'Receta Zapatilla Demo',
        referencia: 'BOM-001',
        plantilla_nombre: 'Zapatilla Demo',
        activa: 1,
        notas: 'Especificación general',
        etapas: [
          { orden: 1, nombre: 'Cortado', dias_estimados: 2, costo_unidad: 500 },
          { orden: 2, nombre: 'Armado', dias_estimados: 3, costo_unidad: 800 },
        ],
        lineas: [
          { producto_nombre: 'Base Demo (38)', etapa_nombre: 'Armado', coeficiente: 1, udm_receta: 'unidades', variantes: ['Talle: 38'] },
        ],
      },
    ],
    exportItems: () => {
      const pts = new Map(plantillaRepo.findAll().map(pt => [pt.id, pt.nombre]));
      const prods = new Map(productoRepo.findAll().map(p => [p.id, p]));
      const contactos = new Map(contactoRepo.findAll().map(c => [c.id, c.nombre]));
      const ctas = new Map(planCuentaRepo.findAll().map(c => [c.id, c.codigo]));

      const etapasByReceta = new Map();
      const allEtapas = recetaEtapaRepo.query().orderBy('orden', 'ASC').all();
      for (const e of allEtapas) {
        if (!etapasByReceta.has(e.receta_id)) etapasByReceta.set(e.receta_id, []);
        etapasByReceta.get(e.receta_id).push(e);
      }
      const lineasByReceta = new Map();
      const allLineas = recetaLineaRepo.query().orderBy('id', 'ASC').all();
      for (const l of allLineas) {
        if (!lineasByReceta.has(l.receta_id)) lineasByReceta.set(l.receta_id, []);
        lineasByReceta.get(l.receta_id).push(l);
      }

      return recetaRepo.findAll().map(r => {
        const etapas = etapasByReceta.get(r.id) || [];
        const etapaById = new Map(etapas.map(e => [e.id, e.nombre]));
        const lineas = lineasByReceta.get(r.id) || [];
        const prodCab = r.producto_id ? prods.get(r.producto_id) : null;

        return {
          nombre: r.nombre,
          referencia: r.referencia || '',
          plantilla_nombre: pts.get(r.plantilla_id) || '',
          producto_sku: prodCab?.sku || prodCab?.codigo || '',
          activa: Number(r.activa ?? 1),
          notas: r.notas || '',
          ficha_tecnica_html: r.ficha_tecnica_html || '',
          etapas: etapas.map(e => ({
            orden: Number(e.orden || 1),
            nombre: e.nombre,
            descripcion: e.descripcion || '',
            dias_estimados: Number(e.dias_estimados || 0),
            costo_unidad: Number(e.costo_unidad || 0),
            taller_nombre: e.taller_id ? (contactos.get(e.taller_id) || '') : '',
            cuenta_codigo: e.plan_cuenta_id ? (ctas.get(e.plan_cuenta_id) || '') : '',
          })),
          lineas: lineas.map(l => {
            const ins = prods.get(l.producto_id);
            return {
              producto_sku: ins?.sku || ins?.codigo || '',
              producto_nombre: ins?.nombre || '',
              etapa_nombre: l.receta_etapa_id ? (etapaById.get(l.receta_etapa_id) || '') : '',
              coeficiente: Number(l.coeficiente || 0),
              udm_receta: l.udm_receta || 'unidades',
              variantes: parseJsonSafe(l.variantes_json, []),
            };
          }),
        };
      });
    },
    importItem: (item, { mode, ctx }) => {
      const nombre = normStr(item.nombre);
      const ptNombre = normStr(item.plantilla_nombre);
      if (!nombre || !ptNombre) throw new Error('Falta nombre o plantilla_nombre');
      const pt = ctx.plantillasByNombre.get(ptNombre.toLowerCase());
      if (!pt) throw new Error(`Plantilla de producto no encontrada: "${ptNombre}"`);

      const recKey = `${pt.id}::${nombre.toLowerCase()}`;
      const existing = ctx.recetasByKey.get(recKey);
      if (existing && mode === 'skip_existing') return 'skipped';

      const prodCab = item.producto_sku
        ? ctx.productosBySku.get(normStr(item.producto_sku).toLowerCase()) || null
        : null;

      let recetaId;
      const safeFichaHtml = sanitizeRichHtml(item.ficha_tecnica_html || '');
      if (existing) {
        recetaRepo.update(existing.id, {
          referencia: normStr(item.referencia),
          producto_id: prodCab?.id || null,
          activa: item.activa !== undefined ? (item.activa ? 1 : 0) : 1,
          notas: normStr(item.notas),
          ficha_tecnica_html: safeFichaHtml,
        });
        recetaId = existing.id;
        recetaLineaRepo.query().where('receta_id', recetaId).delete();
        recetaEtapaRepo.query().where('receta_id', recetaId).delete();
      } else {
        recetaId = createReceta({
          plantilla_id: pt.id,
          producto_id: prodCab?.id || null,
          nombre,
          referencia: normStr(item.referencia),
          activa: item.activa !== undefined ? Boolean(item.activa) : true,
          notas: normStr(item.notas),
          ficha_tecnica_html: safeFichaHtml,
        });
        ctx.recetasByKey.set(recKey, { id: recetaId, plantilla_id: pt.id, nombre });
      }

      const etapaIdByNombre = new Map();
      for (const et of (Array.isArray(item.etapas) ? item.etapas : [])) {
        const taller = et.taller_nombre ? ctx.contactosByNombre.get(normStr(et.taller_nombre).toLowerCase()) : null;
        const cta = et.cuenta_codigo ? ctx.cuentasByCodigo.get(normStr(et.cuenta_codigo)) : null;
        const etId = addRecetaEtapa(recetaId, {
          nombre: et.nombre,
          descripcion: et.descripcion || '',
          orden: Number(et.orden || 1),
          dias_estimados: Number(et.dias_estimados || 0),
          costo_unidad: Number(et.costo_unidad || 0),
          taller_id: taller?.id || null,
          plan_cuenta_id: cta?.id || null,
        });
        etapaIdByNombre.set(normStr(et.nombre).toLowerCase(), etId);
      }

      for (const l of (Array.isArray(item.lineas) ? item.lineas : [])) {
        const ins = (l.producto_sku && ctx.productosBySku.get(normStr(l.producto_sku).toLowerCase()))
          || (l.producto_nombre && ctx.productosByNombre.get(normStr(l.producto_nombre).toLowerCase()));
        if (!ins) throw new Error(`Insumo no encontrado: "${l.producto_nombre || l.producto_sku}"`);
        const etapaId = l.etapa_nombre ? (etapaIdByNombre.get(normStr(l.etapa_nombre).toLowerCase()) || null) : null;
        addRecetaLinea(recetaId, {
          producto_id: ins.id,
          receta_etapa_id: etapaId,
          coeficiente: Number(l.coeficiente || 1),
          udm_receta: l.udm_receta || 'unidades',
          variantes: Array.isArray(l.variantes) ? l.variantes : [],
          emparejar_variante: 0,
        });
      }

      return existing ? 'updated' : 'created';
    },
  },
};

export function listExchangeEntities() {
  return Object.entries(REGISTRY).map(([key, def]) => ({
    key,
    label: def.label,
    description: def.description,
  }));
}

export function getTemplateJson(entidad) {
  const def = REGISTRY[entidad];
  if (!def) throw new Error(`Entidad no soportada: ${entidad}`);
  return {
    schema: 'vanguard.export.v1',
    entidad,
    template: true,
    items: def.template,
  };
}

export function exportEntityJson(entidad) {
  const def = REGISTRY[entidad];
  if (!def) throw new Error(`Entidad no soportada: ${entidad}`);
  const items = def.exportItems();
  return {
    schema: 'vanguard.export.v1',
    entidad,
    exported_at: new Date().toISOString(),
    count: items.length,
    items,
  };
}

/** Filas planas (encabezados + valores) para exportar una entidad como XLSX. */
export function exportEntityRows(entidad) {
  const def = REGISTRY[entidad];
  if (!def) throw new Error(`Entidad no soportada: ${entidad}`);
  const items = def.exportItems();
  const headers = [];
  for (const it of items) {
    for (const k of Object.keys(it)) {
      if (!headers.includes(k)) headers.push(k);
    }
  }
  const rows = items.map(it => headers.map(h => {
    const v = it[h];
    if (v && typeof v === 'object') return JSON.stringify(v);
    return v ?? '';
  }));
  return { headers, rows };
}

/** Buffer XLSX del respaldo de una entidad (hoja única, valores planos). */
export function exportEntityXlsx(entidad) {
  const { headers, rows } = exportEntityRows(entidad);
  return writeXlsxBuffer([headers, ...rows], { sheetName: entidad });
}

export function importEntityJson(entidad, payload, { mode = 'upsert', dryRun = false } = {}) {
  const def = REGISTRY[entidad];
  if (!def) throw new Error(`Entidad no soportada: ${entidad}`);
  const safePayload = stripDangerousKeys(payload);
  let items = Array.isArray(safePayload) ? safePayload : (Array.isArray(safePayload?.items) ? safePayload.items : null);
  if (!items && safePayload?.archivo_base64) {
    const filas = readXlsxRowsFromBuffer(Buffer.from(String(safePayload.archivo_base64), 'base64'));
    items = filasToObjects(filas);
  }
  if (!items) throw new Error('El JSON debe contener un array "items" o ser un array de registros.');
  if (items.length > MAX_EXCHANGE_ITEMS) {
    throw new Error(`Límite máximo de ${MAX_EXCHANGE_ITEMS} registros por lote excedido.`);
  }

  const result = { entidad, mode, total: items.length, created: 0, updated: 0, skipped: 0, errors: [] };
  try {
    return categoriaRepo.transaction(() => {
      const ctx = buildExchangeContext();
      items.forEach((item, idx) => {
        try {
          const status = def.importItem(item, { mode, ctx });
          if (status === 'created') result.created++;
          else if (status === 'updated') result.updated++;
          else result.skipped++;
        } catch (err) {
          if (dryRun) {
            result.errors.push({ fila: idx + 1, campo: 'registro', motivo: err.message });
          } else {
            const abortErr = new Error(`Importación JSON abortada (rollback completo) — Registro #${idx + 1}: ${err.message}`);
            abortErr.statusCode = 400;
            throw abortErr;
          }
        }
      });
      if (typeof def.afterImport === 'function') {
        def.afterImport(items, ctx);
      }
      if (dryRun) {
        throw new DryRunRollback({ ok: result.errors.length === 0, dryRun: true, ...result });
      }
      return result;
    });
  } catch (err) {
    if (err instanceof DryRunRollback) return err.result;
    throw err;
  }
}

export class JsonExchangeService {
  constructor(deps = {}) {
    this.exportEntityJsonFn = deps.exportEntityJson || exportEntityJson;
    this.importEntityJsonFn = deps.importEntityJson || importEntityJson;
  }

  exportEntityJson(entidad) {
    return this.exportEntityJsonFn(entidad);
  }

  importEntityJson(entidad, payload, opts = {}) {
    return this.importEntityJsonFn(entidad, payload, opts);
  }
}

export const defaultJsonExchangeService = new JsonExchangeService();
