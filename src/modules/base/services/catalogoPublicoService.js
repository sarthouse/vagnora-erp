import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { CARACTERES_DOCUMENTO, ESTADOS_VENTA } from '../../../core/stateMachine.js';
import { featureEnabledParaEmpresa } from './featureFlagsService.js';

function noEncontrado(slug) {
  const err = new Error(`Catálogo no encontrado: ${slug}`);
  err.status = 404;
  return err;
}

/**
 * Catálogo público por slug (Etapa 1): solo lectura y pedido de presupuesto.
 * Los servicios de otros módulos se importan de forma perezosa para no
 * crear ciclos base<->inventario/comercial/ventas en el grafo de módulos.
 */
export class CatalogoPublicoService {
  constructor(deps = {}) {
    this.empresasRepo = deps.empresasRepo || new BaseRepository({ model: MODELS.empresas });
    this.empresaConfigRepo = deps.empresaConfigRepo || new BaseRepository({ model: MODELS.empresa_config });
    this.plantillaRepo = deps.plantillaRepo || new BaseRepository({ model: MODELS.producto_plantillas });
    this.productoRepo = deps.productoRepo || new BaseRepository({ model: MODELS.productos });
    this.contactoRepo = deps.contactoRepo || new BaseRepository({ model: MODELS.contactos });
  }

  /** Resuelve la empresa dueña del slug y valida que el catálogo esté habilitado. */
  resolverEmpresaCatalogo(slug) {
    const buscado = String(slug || '').trim().toLowerCase();
    if (!buscado) throw noEncontrado(slug);
    let empresa = this.empresasRepo.query().where('catalogo_slug', buscado).get();
    if (!empresa) {
      const cfg = this.empresaConfigRepo.query().where('catalogo_slug', buscado).get();
      if (cfg) empresa = this.empresasRepo.findById(cfg.id) || cfg;
    }
    if (!empresa || !featureEnabledParaEmpresa(empresa.id, 'ventas', 'catalogo_publico')) throw noEncontrado(slug);
    return empresa;
  }

  async getCatalogoPublico(slug) {
    const empresa = this.resolverEmpresaCatalogo(slug);
    const { listProductos } = await import('../../inventario/services/productoService.js');
    const { resolverPrecioLista } = await import('../../comercial/services/condicionesComercialesService.js');
    const publicarPorPlantilla = new Map(
      this.plantillaRepo.query().where('publicar_en_catalogo', 1).all().map((p) => [Number(p.id), p]),
    );
    const listaId = empresa.catalogo_lista_precio_id ? Number(empresa.catalogo_lista_precio_id) : null;
    const productos = listProductos()
      .filter((p) => publicarPorPlantilla.has(Number(p.plantilla_id)) && Number(p.activo) !== 0)
      .map((p) => {
        let precio = null;
        if (listaId) {
          try {
            const res = resolverPrecioLista({ lista_precio_id: listaId, producto_id: p.id, cantidad: 1 });
            precio = res?.precio_unitario ?? null;
          } catch { precio = null; }
        }
        return {
          id: p.id,
          nombre: p.nombre || '',
          sku: p.sku || '',
          codigo_barras: p.codigo_barras || '',
          udm: p.udm || 'unidades',
          precio,
          imagen_url: p.imagen_url || '',
        };
      });
    return {
      empresa: {
        nombre: empresa.nombre_fantasia || empresa.razon_social || 'Tienda',
        slug: empresa.catalogo_slug || String(slug),
        mostrar_precios: Boolean(listaId),
      },
      productos,
    };
  }

  async _contactoParaPresupuesto({ nombre, email, telefono }) {
    const { createContacto } = await import('../../contactos/services/contactoService.js');
    const emailNorm = String(email || '').trim().toLowerCase();
    let contacto = emailNorm
      ? this.contactoRepo.query().where('email', emailNorm).get()
      : null;
    if (!contacto) {
      const id = createContacto({
        nombre: String(nombre || emailNorm || 'Cliente del catálogo').trim(),
        email: emailNorm,
        telefono: String(telefono || '').trim(),
        es_cliente: 1,
      });
      contacto = this.contactoRepo.findById(typeof id === 'object' ? id.id : id);
    }
    return contacto;
  }

  /**
   * Pedido de presupuesto desde el catálogo público: reutiliza el flujo de
   * ventas en estado Presupuesto, acotado a la empresa del slug.
   */
  async solicitarPresupuestoCatalogo(slug, body = {}) {
    this.resolverEmpresaCatalogo(slug);
    const { createVenta } = await import('../../ventas/services/ventaService.js');
    const nombre = String(body.nombre || '').trim();
    const email = String(body.email || '').trim();
    const items = Array.isArray(body.items) ? body.items : [];
    if (!nombre && !email) throw new Error('Indicá tu nombre o email para poder responderte.');
    if (!items.length) throw new Error('Agregá al menos un producto al pedido.');
    const publicar = new Set(
      this.plantillaRepo.query().where('publicar_en_catalogo', 1).all().map((p) => Number(p.id)),
    );
    const lineas = [];
    for (const it of items) {
      const productoId = Number(it?.producto_id || 0);
      const cantidad = Number(it?.cantidad || 0);
      if (!productoId || !(cantidad > 0)) throw new Error('Cada ítem necesita un producto válido y cantidad mayor a 0.');
      const prod = this.productoRepo.findById(productoId);
      if (!prod || !publicar.has(Number(prod.plantilla_id))) {
        throw new Error('Uno de los productos ya no está publicado en el catálogo.');
      }
      lineas.push({ producto_id: productoId, cantidad });
    }
    const contacto = await this._contactoParaPresupuesto({ nombre, email, telefono: body.telefono });
    const notas = [
      String(body.notas || '').trim(),
      `Pedido desde el catálogo público${email ? ` · ${email}` : ''}${body.telefono ? ` · Tel ${String(body.telefono).trim()}` : ''}`,
    ].filter(Boolean).join('\n');
    const id = createVenta({
      contacto_id: contacto.id,
      caracter: CARACTERES_DOCUMENTO.INTERNO,
      tipo_comprobante: 'FX',
      estado: ESTADOS_VENTA.PRESUPUESTO,
      observaciones: notas,
      lineas,
    }, null);
    return { id, estado: ESTADOS_VENTA.PRESUPUESTO };
  }
}

export const defaultCatalogoPublicoService = new CatalogoPublicoService();
export const getCatalogoPublico = (...args) => defaultCatalogoPublicoService.getCatalogoPublico(...args);
export const solicitarPresupuestoCatalogo = (...args) => defaultCatalogoPublicoService.solicitarPresupuestoCatalogo(...args);
export const resolverEmpresaCatalogo = (...args) => defaultCatalogoPublicoService.resolverEmpresaCatalogo(...args);
