/**
 * ModuleRegistry — Equivalente ligero a INSTALLED_APPS para Monolito Modular.
 * Registra manifiestos de módulos/apps, valida dependencias acíclicas (DAG),
 * resuelve orden topológico y expone proveedores/listeners/workers/rutas.
 */

export const MODULE_KINDS = Object.freeze({
  CORE: 'core',
  BASE: 'base',
  APP: 'app',
});

export class ModuleRegistry {
  constructor() {
    this.manifests = new Map();
    this.providers = new Map();
  }

  register(manifest) {
    if (!manifest || !manifest.id) {
      throw new Error('Todo módulo debe declarar un id único.');
    }
    const id = String(manifest.id).trim();
    const kind = manifest.kind || MODULE_KINDS.APP;
    if (!Object.values(MODULE_KINDS).includes(kind)) {
      throw new Error(`Tipo de módulo inválido para "${id}": ${kind}`);
    }
    const normalized = {
      id,
      name: manifest.name || id,
      description: manifest.description || '',
      category: manifest.category || 'General',
      kind,
      defaultEnabled: manifest.defaultEnabled !== false,
      features: Array.isArray(manifest.features)
        ? manifest.features.map((f) => ({ key: String(f.key), label: String(f.label || f.key), default: f.default !== false }))
        : [],
      requires: Array.isArray(manifest.requires) ? [...manifest.requires] : [],
      tables: Array.isArray(manifest.tables) ? [...manifest.tables] : Object.keys(manifest.models || {}),
      models: manifest.models || {},
      permissions: Array.isArray(manifest.permissions) ? [...manifest.permissions] : [],
      aclRules: Array.isArray(manifest.aclRules) ? [...manifest.aclRules] : [],
      routes: typeof manifest.routes === 'function' ? manifest.routes : null,
      routePrefixes: Array.isArray(manifest.routePrefixes) ? [...manifest.routePrefixes] : [],
      registerListeners: typeof manifest.registerListeners === 'function' ? manifest.registerListeners : null,
      registerProviders: typeof manifest.registerProviders === 'function' ? manifest.registerProviders : null,
      startWorkers: typeof manifest.startWorkers === 'function' ? manifest.startWorkers : null,
    };
    this.manifests.set(id, normalized);
    return normalized;
  }

  registerProvider(key, impl) {
    this.providers.set(String(key), impl);
  }

  getProvider(key, fallback = null) {
    return this.providers.has(String(key)) ? this.providers.get(String(key)) : fallback;
  }

  /** Devuelve todas las reglas ACL declaradas por los módulos registrados. */
  getAclRules() {
    const out = [];
    for (const mod of this.manifests.values()) {
      for (const rule of mod.aclRules) out.push(rule);
    }
    return out;
  }

  validateGraph() {
    const state = new Map(); // 0/undefined = unvisited, 1 = visiting, 2 = visited
    const stack = [];

    const visit = (id) => {
      const st = state.get(id);
      if (st === 2) return;
      if (st === 1) {
        const cycle = [...stack.slice(stack.indexOf(id)), id].join(' -> ');
        throw new Error(`Dependencia circular detectada entre módulos: ${cycle}`);
      }
      const mod = this.manifests.get(id);
      if (!mod) throw new Error(`Módulo requerido no registrado: ${id}`);

      state.set(id, 1);
      stack.push(id);
      for (const dep of mod.requires) {
        if (!this.manifests.has(dep)) {
          throw new Error(`El módulo "${id}" requiere "${dep}", pero no está registrado.`);
        }
        visit(dep);
      }
      stack.pop();
      state.set(id, 2);
    };

    for (const id of this.manifests.keys()) {
      visit(id);
    }
    return true;
  }

  topoSort() {
    this.validateGraph();
    const visited = new Set();
    const sorted = [];

    const dfs = (id) => {
      if (visited.has(id)) return;
      visited.add(id);
      const mod = this.manifests.get(id);
      for (const dep of mod.requires) dfs(dep);
      sorted.push(mod);
    };

    for (const id of this.manifests.keys()) dfs(id);
    return sorted;
  }

  getEnabledIds(installedAppsCsv = process.env.INSTALLED_APPS) {
    const sorted = this.topoSort();
    const csvTrim = String(installedAppsCsv || '').trim();
    if (csvTrim === '*') {
      return new Set(sorted.map(m => m.id));
    }
    if (!csvTrim) {
      const enabled = new Set();
      const addWithDepsDefault = (id) => {
        if (enabled.has(id)) return;
        const mod = this.manifests.get(id);
        if (!mod) return;
        for (const dep of mod.requires) addWithDepsDefault(dep);
        enabled.add(id);
      };
      for (const mod of sorted) {
        if (mod.kind !== MODULE_KINDS.APP || mod.defaultEnabled !== false) {
          addWithDepsDefault(mod.id);
        }
      }
      return enabled;
    }
    const requested = new Set(
      String(installedAppsCsv)
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
    );
    const enabled = new Set();
    const addWithDeps = (id) => {
      if (enabled.has(id)) return;
      const mod = this.manifests.get(id);
      if (!mod) return;
      for (const dep of mod.requires) addWithDeps(dep);
      enabled.add(id);
    };
    for (const mod of sorted) {
      if (mod.kind !== MODULE_KINDS.APP || requested.has(mod.id)) {
        addWithDeps(mod.id);
      }
    }
    return enabled;
  }

  isEnabled(id, enabledSet = null) {
    const set = enabledSet || this.getEnabledIds();
    return set.has(String(id));
  }

  bootProviders(enabledSet = null) {
    const enabled = enabledSet || this.getEnabledIds();
    for (const mod of this.topoSort()) {
      if (enabled.has(mod.id) && mod.registerProviders) {
        mod.registerProviders(this);
      }
    }
  }

  bootListeners(bus, enabledSet = null) {
    const enabled = enabledSet || this.getEnabledIds();
    for (const mod of this.topoSort()) {
      if (enabled.has(mod.id) && mod.registerListeners) {
        mod.registerListeners(bus, this);
      }
    }
  }

  startAllWorkers(enabledSet = null) {
    const enabled = enabledSet || this.getEnabledIds();
    for (const mod of this.topoSort()) {
      if (enabled.has(mod.id) && mod.startWorkers) {
        mod.startWorkers(this);
      }
    }
  }

  getRequiredByMap() {
    const rev = new Map();
    for (const m of this.manifests.values()) rev.set(m.id, []);
    for (const m of this.manifests.values()) {
      for (const dep of m.requires) {
        if (rev.has(dep)) rev.get(dep).push(m.id);
      }
    }
    return rev;
  }

  computeToggledApps(currentEnabledSet, targetId, enable, { cascade = false } = {}) {
    const mod = this.manifests.get(String(targetId));
    if (!mod) throw new Error(`Módulo "${targetId}" no encontrado.`);
    if (mod.kind !== MODULE_KINDS.APP && !enable) {
      throw new Error(`El módulo "${mod.name}" es parte del núcleo base y no se puede desactivar.`);
    }

    const next = new Set(currentEnabledSet);
    const changed = [];

    if (enable) {
      const addWithDeps = (id) => {
        if (next.has(id)) return;
        const m = this.manifests.get(id);
        if (!m) return;
        for (const dep of m.requires) addWithDeps(dep);
        next.add(id);
        changed.push(id);
      };
      addWithDeps(mod.id);
      return { enabledSet: next, changed };
    }

    const rev = this.getRequiredByMap();
    const activeDependents = (rev.get(mod.id) || []).filter(depId => next.has(depId));
    if (activeDependents.length > 0 && !cascade) {
      const names = activeDependents.map(id => this.manifests.get(id)?.name || id).join(', ');
      throw new Error(`No se puede desactivar "${mod.name}" porque es requerida por: ${names}.`);
    }

    const removeWithDependents = (id) => {
      if (!next.has(id)) return;
      const m = this.manifests.get(id);
      if (m && m.kind !== MODULE_KINDS.APP) return;
      for (const depId of (rev.get(id) || [])) {
        removeWithDependents(depId);
      }
      next.delete(id);
      changed.push(id);
    };
    removeWithDependents(mod.id);
    return { enabledSet: next, changed };
  }

  listManifests(enabledSet = null) {
    const enabled = enabledSet || this.getEnabledIds();
    const rev = this.getRequiredByMap();
    return this.topoSort().map(m => ({
      id: m.id,
      name: m.name,
      description: m.description,
      category: m.category,
      kind: m.kind,
      requires: m.requires,
      requiredBy: rev.get(m.id) || [],
      tables: m.tables,
      enabled: enabled.has(m.id),
      routePrefixes: m.routePrefixes,
      permissions: m.permissions,
      features: m.features || [],
    }));
  }
}

export const defaultModuleRegistry = new ModuleRegistry();
