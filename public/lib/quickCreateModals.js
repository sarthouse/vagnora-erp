import { api, toast } from './api.js';
import { esc } from './format.js';
import { createModal } from './engine/modalEngine.js';

/**
 * Abre modal rápido para crear un Contacto desde cualquier autocompletador o formulario.
 * Si `soloClientes` es true (CRM, Ventas, POS), fuerza es_cliente=1 y oculta roles de proveedor/taller.
 */
export function openQuickCreateContactoModal({
  initialName = '',
  soloClientes = false,
  defaultEsCliente = true,
  defaultEsProveedor = false,
  defaultEsTaller = false,
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (!settled) { settled = true; resolve(val); }
    };

    createModal({
      title: soloClientes ? 'Nuevo Cliente Rápido' : 'Nuevo Contacto Rápido',
      size: 'md',
      bodyHtml: `
        <form id="form-quick-contacto" class="form-grid">
          <label class="full">
            <span>Nombre / Razón Social *</span>
            <input type="text" name="nombre" required value="${esc(initialName)}" placeholder="Ej: Juan Pérez / Empresa SA" />
          </label>
          <label>
            <span>Tipo Doc.</span>
            <select name="tipo_documento">
              <option value="DNI">DNI</option>
              <option value="CUIT">CUIT</option>
            </select>
          </label>
          <label>
            <span>Nro. Documento / CUIT</span>
            <input type="text" name="cuit" placeholder="20-12345678-9 o DNI" />
          </label>
          <label>
            <span>Condición IVA</span>
            <select name="condicion_iva">
              <option value="Consumidor Final">Consumidor Final</option>
              <option value="Responsable Inscripto">Responsable Inscripto</option>
              <option value="Monotributo">Monotributo</option>
              <option value="Exento">Exento</option>
            </select>
          </label>
          <label>
            <span>Teléfono</span>
            <input type="text" name="telefono" placeholder="+54 9 11..." />
          </label>
          <label class="full">
            <span>Email</span>
            <input type="email" name="email" placeholder="cliente@dominio.com" />
          </label>
          ${soloClientes ? '' : `
            <div class="full">
              <span class="muted">Roles</span>
              <div class="toolbar mt-xs">
                <label class="checkbox-row"><input type="checkbox" name="es_cliente" ${defaultEsCliente ? 'checked' : ''} /><span>Cliente</span></label>
                <label class="checkbox-row"><input type="checkbox" name="es_proveedor" ${defaultEsProveedor ? 'checked' : ''} /><span>Proveedor</span></label>
                <label class="checkbox-row"><input type="checkbox" name="es_taller" ${defaultEsTaller ? 'checked' : ''} /><span>Taller</span></label>
              </div>
            </div>
          `}
        </form>
      `,
      footerHtml: `
        <button type="submit" form="form-quick-contacto" class="btn btn-primary">Crear Contacto</button>
        <button type="button" class="btn-secondary" data-close-modal>Cancelar</button>
      `,
      onClose: () => finish(null),
      onMount: (modal, close) => {
        modal.querySelector('#form-quick-contacto')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const fd = new FormData(ev.currentTarget);
          const payload = {
            nombre: String(fd.get('nombre') || '').trim(),
            tipo_documento: String(fd.get('tipo_documento') || 'DNI'),
            cuit: String(fd.get('cuit') || '').trim(),
            condicion_iva: String(fd.get('condicion_iva') || 'Consumidor Final'),
            telefono: String(fd.get('telefono') || '').trim(),
            email: String(fd.get('email') || '').trim(),
            es_cliente: soloClientes ? 1 : (fd.get('es_cliente') === 'on' ? 1 : 0),
            es_proveedor: soloClientes ? 0 : (fd.get('es_proveedor') === 'on' ? 1 : 0),
            es_taller: soloClientes ? 0 : (fd.get('es_taller') === 'on' ? 1 : 0),
          };
          try {
            const res = await api('/api/contactos', { method: 'POST', body: payload });
            toast('Contacto creado');
            finish({ id: res.id, ...payload });
            close();
          } catch (err) {
            toast(err.message || 'No se pudo crear el contacto', true);
          }
        });
      },
    });
  });
}

/**
 * Abre modal rápido para crear un Proyecto desde autocompletadores (tareas, documentos, expedientes, contratos).
 */
export function openQuickCreateProyectoModal({ initialName = '' } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (!settled) { settled = true; resolve(val); }
    };
    const hoy = new Date().toISOString().slice(0, 10);

    createModal({
      title: 'Nuevo Proyecto Rápido',
      size: 'md',
      bodyHtml: `
        <form id="form-quick-proyecto" class="form-grid">
          <label class="full">
            <span>Nombre del Proyecto *</span>
            <input type="text" name="nombre" required value="${esc(initialName)}" placeholder="Ej: Lanzamiento Colección Invierno" />
          </label>
          <label>
            <span>Tipo</span>
            <select name="tipo">
              <option value="interno">Interno</option>
              <option value="cliente">Para Cliente</option>
              <option value="produccion">Producción / Taller</option>
              <option value="servicio">Servicio</option>
            </select>
          </label>
          <label>
            <span>Fecha Inicio</span>
            <input type="date" name="fecha_inicio" value="${hoy}" />
          </label>
        </form>
      `,
      footerHtml: `
        <button type="submit" form="form-quick-proyecto" class="btn btn-primary">Crear Proyecto</button>
        <button type="button" class="btn-secondary" data-close-modal>Cancelar</button>
      `,
      onClose: () => finish(null),
      onMount: (modal, close) => {
        modal.querySelector('#form-quick-proyecto')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const fd = new FormData(ev.currentTarget);
          const payload = {
            nombre: String(fd.get('nombre') || '').trim(),
            tipo: String(fd.get('tipo') || 'interno'),
            fecha_inicio: String(fd.get('fecha_inicio') || hoy),
          };
          try {
            const res = await api('/api/proyectos', { method: 'POST', body: payload });
            toast('Proyecto creado');
            finish({ id: res.id, ...payload });
            close();
          } catch (err) {
            toast(err.message || 'No se pudo crear el proyecto', true);
          }
        });
      },
    });
  });
}

export function buildContactoAutocompleteOnCreate({ soloClientes = false } = {}) {
  return async (query) => {
    const created = await openQuickCreateContactoModal({ initialName: query, soloClientes });
    if (!created?.id) return null;
    return { value: String(created.id), label: created.nombre, raw: created };
  };
}

export function buildProyectoAutocompleteOnCreate() {
  return async (query) => {
    const created = await openQuickCreateProyectoModal({ initialName: query });
    if (!created?.id) return null;
    return { value: String(created.id), label: created.nombre, raw: created };
  };
}
