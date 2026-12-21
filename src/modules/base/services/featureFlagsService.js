import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { defaultModuleRegistry } from '../../../core/moduleRegistry.js';

/**
 * Características por módulo (opt-in por empresa): el manifiesto declara
 * cada feature con su default; el estado efectivo vive en `features_json`
 * con claves `<modulo>.<feature>`. Compatibilidad: la columna legada
 * `fichajes_habilitados` manda solo si la clave namespaced no existe.
 */
export class FeatureFlagsService {
  constructor(deps = {}) {
    this.empresaCfgRepo = deps.empresaCfgRepo || new BaseRepository({ model: MODELS.empresa_config });
    this.empresasRepo = deps.empresasRepo || new BaseRepository({ model: MODELS.empresas });
    this.registry = deps.registry || defaultModuleRegistry;
  }

  _filaConfig() {
    try { return this.empresaCfgRepo.query().where('id', 1).get() || null; } catch { return null; }
  }

  _mapaFeatures(row) {
    try {
      const parsed = JSON.parse(row?.features_json || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
  }

  featureEnabled(moduleId, key) {
    const definicion = this.registry.manifests.get(String(moduleId))?.features?.find((f) => f.key === key);
    const porDefecto = definicion ? definicion.default !== false : true;
    const row = this._filaConfig();
    const mapa = this._mapaFeatures(row);
    const ns = `${moduleId}.${key}`;
    if (Object.prototype.hasOwnProperty.call(mapa, ns)) return Boolean(mapa[ns]);
    const columnaLegada = this._columnaLegada(moduleId, key);
    if (columnaLegada && row && row[columnaLegada] !== null && row[columnaLegada] !== undefined) {
      return Number(row[columnaLegada]) === 1;
    }
    return porDefecto;
  }

  _columnaLegada(moduleId, key) {
    if (moduleId === 'rrhh' && key === 'fichajes') return 'fichajes_habilitados';
    if (moduleId === 'ventas' && key === 'catalogo_publico') return 'catalogo_publico_habilitado';
    if (moduleId === 'ventas' && key === 'presentaciones') return 'usa_presentaciones_ventas';
    return null;
  }

  /** Igual que featureEnabled pero leyendo el mapa/columna de una empresa concreta. */
  featureEnabledParaEmpresa(empresaId, moduleId, key) {
    const definicion = this.registry.manifests.get(String(moduleId))?.features?.find((f) => f.key === key);
    const porDefecto = definicion ? definicion.default !== false : true;
    let emp = null;
    try { emp = this.empresasRepo.findById(Number(empresaId)); } catch { emp = null; }
    if (!emp) return this.featureEnabled(moduleId, key);
    const mapa = this._mapaFeatures(emp);
    const ns = `${moduleId}.${key}`;
    if (Object.prototype.hasOwnProperty.call(mapa, ns)) return Boolean(mapa[ns]);
    const columnaLegada = this._columnaLegada(moduleId, key);
    if (columnaLegada && emp[columnaLegada] !== null && emp[columnaLegada] !== undefined) {
      return Number(emp[columnaLegada]) === 1;
    }
    return porDefecto;
  }

  setFeatureEnabled(moduleId, key, enabled, user = null) {
    const manifest = this.registry.manifests.get(String(moduleId));
    if (!manifest) throw new Error(`Módulo "${moduleId}" no encontrado.`);
    const definicion = (manifest.features || []).find((f) => f.key === key);
    if (!definicion) throw new Error(`La característica "${moduleId}.${key}" no existe en el manifiesto.`);
    const row = this._filaConfig();
    if (!row) throw new Error('Configuración de empresa no encontrada.');
    const mapa = this._mapaFeatures(row);
    mapa[`${moduleId}.${key}`] = Boolean(enabled);
    this.empresaCfgRepo.update(row.id, { features_json: JSON.stringify(mapa) }, user);
    try {
      const emp1 = this.empresasRepo.findById(1);
      if (emp1) this.empresasRepo.update(1, { features_json: JSON.stringify(mapa) }, user);
    } catch { /* el espejo en empresas es best-effort */ }
    return { module_id: String(moduleId), key: String(key), enabled: this.featureEnabled(moduleId, key) };
  }

  listFeatureStates() {
    const out = [];
    for (const mod of this.registry.topoSort()) {
      for (const f of mod.features || []) {
        out.push({
          module_id: mod.id,
          module_name: mod.name,
          key: f.key,
          label: f.label,
          default: f.default !== false,
          enabled: this.featureEnabled(mod.id, f.key),
        });
      }
    }
    return out;
  }
}

export const defaultFeatureFlagsService = new FeatureFlagsService();
export const featureEnabled = (...args) => defaultFeatureFlagsService.featureEnabled(...args);
export const setFeatureEnabled = (...args) => defaultFeatureFlagsService.setFeatureEnabled(...args);
export const listFeatureStates = (...args) => defaultFeatureFlagsService.listFeatureStates(...args);
export const featureEnabledParaEmpresa = (...args) => defaultFeatureFlagsService.featureEnabledParaEmpresa(...args);
