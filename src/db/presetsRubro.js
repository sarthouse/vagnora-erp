import { BaseRepository } from '../core/BaseRepository.js';
import { MODELS } from './models.js';

/**
 * Registro declarativo de presets por rubro (datos puros).
 * La aplicación es idempotente: solo agrega lo que falta por clave/nombre
 * (mismo criterio que seedMissingByKey en seed.js) y nunca borra nada.
 */
export const PRESETS_RUBRO = [
  {
    id: 'generico',
    nombre: 'Genérico (PyME comercial / servicios)',
    descripcion: 'Base comercial neutra para comercio y servicios.',
    unidades: [
      { nombre: 'unidades', grupo: 'Cantidad', factor: 1 },
      { nombre: 'kg', grupo: 'Masa', factor: 1000 },
      { nombre: 'litros', grupo: 'Volumen', factor: 1000 },
      { nombre: 'metros', grupo: 'Longitud', factor: 1000 },
      { nombre: 'm2', grupo: 'Superficie', factor: 10000 },
      { nombre: 'horas', grupo: 'Tiempo', factor: 3600 },
    ],
    categorias: [{ nombre: 'Productos terminados' }, { nombre: 'Servicios' }, { nombre: 'Insumos' }, { nombre: 'Repuestos' }],
    atributos: [],
    etapas_mrp: [
      { nombre: 'Recepción', orden: 1, dias_estimados: 1 },
      { nombre: 'Preparación', orden: 2, dias_estimados: 2 },
      { nombre: 'Entrega', orden: 3, dias_estimados: 1 },
    ],
    apps_recomendadas: ['ventas', 'compras', 'inventario', 'tesoreria'],
  },
  {
    id: 'calzado',
    nombre: 'Calzado',
    descripcion: 'Calzado por talles con unidades de cantidad y etapas de fabricación de calzado.',
    unidades: [
      { nombre: 'pares', grupo: 'Cantidad', factor: 2 },
      { nombre: 'docenas', grupo: 'Cantidad', factor: 12 },
      { nombre: 'centenas', grupo: 'Cantidad', factor: 100 },
      { nombre: 'millares', grupo: 'Cantidad', factor: 1000 },
      { nombre: 'planchas', grupo: 'Cantidad', factor: 1 },
    ],
    categorias: [
      { nombre: 'Cueros' }, { nombre: 'Bases' }, { nombre: 'Plantillas' },
      { nombre: 'Mano de obra' }, { nombre: 'Packaging' }, { nombre: 'Productos terminados' },
    ],
    atributos: [
      ...['35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45'].map((v) => ({ atributo: 'Talle', valor: v })),
    ],
    etapas_mrp: [
      { nombre: 'Cortado', orden: 1, dias_estimados: 3 },
      { nombre: 'Aparado', orden: 2, dias_estimados: 5 },
      { nombre: 'Costura', orden: 3, dias_estimados: 1 },
      { nombre: 'Armado', orden: 4, dias_estimados: 3 },
      { nombre: 'Terminación', orden: 5, dias_estimados: 2 },
    ],
    apps_recomendadas: ['mrp', 'inventario', 'ventas', 'compras'],
  },
  {
    id: 'grafica',
    nombre: 'Gráfica',
    descripcion: 'Imprenta y gráfica: papel por pliego/resma y flujo de preprensa a terminación.',
    unidades: [
      { nombre: 'pliego', grupo: 'Superficie', factor: 1 },
      { nombre: 'resma', grupo: 'Cantidad', factor: 500 },
      { nombre: 'bobina', grupo: 'Cantidad', factor: 1 },
      { nombre: 'kg', grupo: 'Masa', factor: 1000 },
      { nombre: 'unidades', grupo: 'Cantidad', factor: 1 },
    ],
    categorias: [
      { nombre: 'Papel' }, { nombre: 'Tintas' }, { nombre: 'Insumos de impresión' },
      { nombre: 'Terminación' }, { nombre: 'Productos terminados' },
    ],
    atributos: [
      ...['A4', 'A3', 'Oficio', 'Carta'].map((v) => ({ atributo: 'Formato', valor: v })),
      ...['Offset', 'Digital', 'Serigrafía', 'Flexografía'].map((v) => ({ atributo: 'Sistema de impresión', valor: v })),
    ],
    etapas_mrp: [
      { nombre: 'Preprensa', orden: 1, dias_estimados: 2 },
      { nombre: 'Impresión', orden: 2, dias_estimados: 3 },
      { nombre: 'Troquelado', orden: 3, dias_estimados: 2 },
      { nombre: 'Terminación', orden: 4, dias_estimados: 2 },
    ],
    apps_recomendadas: ['mrp', 'inventario', 'ventas', 'compras', 'proyectos'],
  },
  {
    id: 'textil',
    nombre: 'Textil / Indumentaria',
    descripcion: 'Indumentaria por talle y color, con flujo de diseño a terminación.',
    unidades: [
      { nombre: 'unidades', grupo: 'Cantidad', factor: 1 },
      { nombre: 'docenas', grupo: 'Cantidad', factor: 12 },
      { nombre: 'metros', grupo: 'Longitud', factor: 1000 },
      { nombre: 'kg', grupo: 'Masa', factor: 1000 },
      { nombre: 'rollos', grupo: 'Cantidad', factor: 1 },
    ],
    categorias: [
      { nombre: 'Telas' }, { nombre: 'Hilos e insumos' }, { nombre: 'Avíos' },
      { nombre: 'Packaging' }, { nombre: 'Productos terminados' },
    ],
    atributos: [
      ...['XS', 'S', 'M', 'L', 'XL', 'XXL'].map((v) => ({ atributo: 'Talle', valor: v })),
      ...['Negro', 'Blanco', 'Rojo', 'Azul', 'Verde', 'Gris'].map((v) => ({ atributo: 'Color', valor: v })),
    ],
    etapas_mrp: [
      { nombre: 'Diseño', orden: 1, dias_estimados: 3 },
      { nombre: 'Corte', orden: 2, dias_estimados: 2 },
      { nombre: 'Confección', orden: 3, dias_estimados: 4 },
      { nombre: 'Estampa', orden: 4, dias_estimados: 2 },
      { nombre: 'Terminación', orden: 5, dias_estimados: 1 },
    ],
    apps_recomendadas: ['mrp', 'inventario', 'ventas', 'compras', 'flotas'],
  },
  {
    id: 'carpinteria',
    nombre: 'Carpintería / Muebles',
    descripcion: 'Muebles a medida: placas y superficie, con flujo de corte a instalación.',
    unidades: [
      { nombre: 'placa', grupo: 'Cantidad', factor: 1 },
      { nombre: 'm2', grupo: 'Superficie', factor: 10000 },
      { nombre: 'ml', grupo: 'Longitud', factor: 1000 },
      { nombre: 'unidades', grupo: 'Cantidad', factor: 1 },
    ],
    categorias: [
      { nombre: 'Placas y tableros' }, { nombre: 'Herrajes' }, { nombre: 'Madera maciza' },
      { nombre: 'Terminaciones' }, { nombre: 'Productos terminados' },
    ],
    atributos: [
      ...['Melamina', 'MDF', 'Contrchapado', 'Madera maciza'].map((v) => ({ atributo: 'Material', valor: v })),
    ],
    etapas_mrp: [
      { nombre: 'Corte', orden: 1, dias_estimados: 2 },
      { nombre: 'Pegado de cantos', orden: 2, dias_estimados: 1 },
      { nombre: 'Armado', orden: 3, dias_estimados: 3 },
      { nombre: 'Lustrado', orden: 4, dias_estimados: 2 },
      { nombre: 'Instalación', orden: 5, dias_estimados: 1 },
    ],
    apps_recomendadas: ['mrp', 'inventario', 'proyectos', 'ventas', 'compras'],
  },
  {
    id: 'servicio_tecnico',
    nombre: 'Servicio técnico',
    descripcion: 'Reparación y mantenimiento con casos/RMA y caja de mostrador.',
    unidades: [
      { nombre: 'unidades', grupo: 'Cantidad', factor: 1 },
      { nombre: 'horas', grupo: 'Tiempo', factor: 3600 },
      { nombre: 'kit', grupo: 'Cantidad', factor: 1 },
    ],
    categorias: [
      { nombre: 'Repuestos' }, { nombre: 'Herramientas' }, { nombre: 'Servicios técnicos' }, { nombre: 'Accesorios' },
    ],
    atributos: [
      ...['En revisión', 'En reparación', 'Esperando repuesto', 'Listo para entrega'].map((v) => ({ atributo: 'Estado del equipo', valor: v })),
    ],
    etapas_mrp: [
      { nombre: 'Recepción', orden: 1, dias_estimados: 1 },
      { nombre: 'Diagnóstico', orden: 2, dias_estimados: 2 },
      { nombre: 'Reparación', orden: 3, dias_estimados: 3 },
      { nombre: 'Prueba y entrega', orden: 4, dias_estimados: 1 },
    ],
    apps_recomendadas: ['casos', 'pos', 'inventario', 'ventas', 'tesoreria'],
  },
];

export function getPresetRubro(id) {
  const key = String(id || '').trim().toLowerCase();
  if (!key) return null;
  return PRESETS_RUBRO.find((p) => p.id === key) || null;
}

export function listPresetsRubro() {
  return PRESETS_RUBRO.map(({ id, nombre, descripcion, apps_recomendadas }) => ({ id, nombre, descripcion, apps_recomendadas }));
}

/**
 * Aplica un preset sobre la empresa actual sin borrar ni sobrescribir datos:
 * agrega unidades, categorías, atributos y etapas que falten, y suma las
 * apps recomendadas a apps_activas_json. Idempotente.
 */
export function aplicarPresetRubro(presetId, deps = {}) {
  const preset = getPresetRubro(presetId);
  if (!preset) throw new Error(`Preset de rubro no encontrado: ${presetId || '(vacío)'}.`);
  const unidadRepo = deps.unidadRepo || new BaseRepository({ model: MODELS.unidades_medida });
  const categoriaRepo = deps.categoriaRepo || new BaseRepository({ model: MODELS.categorias });
  const varianteRepo = deps.varianteRepo || new BaseRepository({ model: MODELS.variantes });
  const etapaRepo = deps.etapaRepo || new BaseRepository({ model: MODELS.etapas_config });
  const empresaConfigRepo = deps.empresaConfigRepo || new BaseRepository({ model: MODELS.empresa_config });

  const agregados = { unidades: 0, categorias: 0, atributos: 0, etapas: 0 };
  for (const u of preset.unidades || []) {
    if (unidadRepo.query().where('nombre', u.nombre).count() === 0) { unidadRepo.validate(u); unidadRepo.create(u); agregados.unidades++; }
  }
  for (const c of preset.categorias || []) {
    if (categoriaRepo.query().where('nombre', c.nombre).count() === 0) { categoriaRepo.validate(c); categoriaRepo.create(c); agregados.categorias++; }
  }
  for (const v of preset.atributos || []) {
    const existe = varianteRepo.query().where('atributo', v.atributo).where('valor', v.valor).count() > 0;
    if (!existe) { varianteRepo.validate(v); varianteRepo.create(v); agregados.atributos++; }
  }
  for (const e of preset.etapas_mrp || []) {
    if (etapaRepo.query().where('nombre', e.nombre).count() === 0) { etapaRepo.validate(e); etapaRepo.create(e); agregados.etapas++; }
  }

  let apps = [];
  try {
    const cfg = empresaConfigRepo.query().orderBy('id', 'ASC').get();
    if (cfg) {
      let previas = [];
      try { const parsed = JSON.parse(String(cfg.apps_activas_json || '')); if (Array.isArray(parsed)) previas = parsed.map(String); } catch { previas = []; }
      apps = [...new Set([...previas, ...(preset.apps_recomendadas || [])])];
      empresaConfigRepo.update(cfg.id, { apps_activas_json: JSON.stringify(apps) });
    }
  } catch { /* sin config legible: el preset de datos igual queda aplicado */ }

  return { preset: preset.id, agregados, apps_habilitadas: apps };
}
