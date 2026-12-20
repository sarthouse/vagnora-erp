import * as contactoSvc from '../services/contactoService.js';
import { getContactoCondiciones } from '../../comercial/services/condicionesComercialesService.js';
import { createRouter, mountCrud, orNotFound, parsePaginationParams, parseCustomFieldFilters, parseBoolParam } from '../../../routes/http.js';

const router = createRouter();

router.post('/api/contactos/:id/geocodificar', async ({ params }) =>
  orNotFound(await contactoSvc.geocodificarContacto(Number(params.id)), 'Contacto no encontrado'), { status: 200 });

router.get('/api/contactos/:id/condiciones', ({ params }) =>
  orNotFound(getContactoCondiciones(Number(params.id)), 'Contacto no encontrado'));

// Categorías de contactos: antes del CRUD para que /:id no las capture.
router.get('/api/contactos/categorias', () => contactoSvc.listCategoriasContactos());
router.post('/api/contactos/categorias', ({ body }) => ({ id: contactoSvc.createCategoriaContacto(body || {})?.id }), { status: 200 });
router.put('/api/contactos/categorias/:id', ({ params, body }) =>
  orNotFound(contactoSvc.updateCategoriaContacto(Number(params.id), body || {}), 'Categoría de contactos no encontrada'));
router.del('/api/contactos/categorias/:id', ({ params }) =>
  orNotFound(contactoSvc.deleteCategoriaContacto(Number(params.id)), 'Categoría de contactos no encontrada'));

mountCrud(router, '/api/contactos', {
  list: (qs) => contactoSvc.listContactos({
    es_proveedor: parseBoolParam(qs.get('es_proveedor')),
    es_cliente: parseBoolParam(qs.get('es_cliente')),
    es_taller: parseBoolParam(qs.get('es_taller')),
    search: qs.get('search') || undefined,
    pagination: parsePaginationParams(qs),
    customFields: parseCustomFieldFilters(qs),
  }),
  get: (id) => contactoSvc.getContactoById(id),
  create: (b) => contactoSvc.createContacto(b),
  update: (id, b) => contactoSvc.updateContacto(id, b),
  remove: (id) => contactoSvc.deleteContacto(id),
  notFoundMsg: 'Contacto no encontrado',
});

export const handleContactosRoutes = router.handler();
