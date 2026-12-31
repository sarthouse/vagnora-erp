import test from 'node:test';
import assert from 'node:assert/strict';

import { withIsolatedDb } from './helpers/isolatedDb.js';
import { BaseRepository } from '../src/core/BaseRepository.js';
import { MODELS } from '../src/db/models.js';
import { runWithEmpresa } from '../src/core/empresaContext.js';
import * as authSvc from '../src/modules/base/services/authService.js';
import * as prodSvc from '../src/modules/inventario/services/productoService.js';
import * as opStockSvc from '../src/modules/inventario/services/operacionStockService.js';
import * as posSvc from '../src/modules/pos/services/posService.js';
import { defaultPortalService } from '../src/modules/base/services/portalService.js';
import { updateEmpresaConfig } from '../src/modules/base/services/configService.js';

const accesoRepo = new BaseRepository({ model: MODELS.usuarios_accesos });
const empresaRepo = new BaseRepository({ model: MODELS.empresas });
const grupoRepo = new BaseRepository({ model: MODELS.grupos });
const usuarioRepo = new BaseRepository({ model: MODELS.usuarios });
const cuentaRepo = new BaseRepository({ model: MODELS.cuentas });
const ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const contactoRepo = new BaseRepository({ model: MODELS.contactos });
const plantillaRepo = new BaseRepository({ model: MODELS.producto_plantillas });
const pedidoRepo = new BaseRepository({ model: MODELS.requerimientos });

const reqFalso = (cookie = '') => ({
  headers: { cookie, 'user-agent': 'test-agent', 'x-forwarded-for': '1.2.3.4' },
  socket: { remoteAddress: '1.2.3.4' },
});

// ── Bloque 1 · §7a Accesos de usuarios ──

test('El login exitoso y fallido, el logout y el cambio de empresa quedan registrados sin guardar la contrasena', async () => {
  await withIsolatedDb(async () => {
    authSvc.setupInitialAdmin({ username: 'admin_acc', nombre: 'Admin Acc', password: 'Password123!' });
    const uid = authSvc.createUsuario({
      username: 'cajero_acc', nombre: 'Cajero Acc', email: 'cajero@ejemplo.com', password: 'ClaveSegura123',
    });

    // Login fallido: password invalida (usuario existe).
    assert.throws(() => authSvc.login({ username: 'cajero_acc', password: 'mala-clave' }, reqFalso()), /inválidos/);
    // Login fallido: usuario inexistente (usuario_id null).
    assert.throws(() => authSvc.login({ username: 'fantasma', password: 'loquesea123' }, reqFalso()), /inválidos/);
    // Login fallido: credenciales faltantes.
    assert.throws(() => authSvc.login({ username: '', password: '' }, reqFalso()), /obligatorios/);

    const { token } = authSvc.login({ username: 'cajero_acc', password: 'ClaveSegura123' }, reqFalso());
    const reqSesion = reqFalso(`calc_sid=${token}`);

    const emp2Id = empresaRepo.create({ razon_social: 'Sucursal Acc' });
    new BaseRepository({ model: MODELS.usuario_empresas }).create({ usuario_id: uid, empresa_id: emp2Id });
    authSvc.switchEmpresa(reqSesion, emp2Id);
    authSvc.logout(reqSesion);

    const filas = accesoRepo.query().orderBy('id', 'ASC').all();
    const eventos = filas.map((f) => f.evento);
    assert.ok(eventos.includes('login_ok'));
    assert.equal(eventos.filter((e) => e === 'login_fallido').length, 3);
    assert.ok(eventos.includes('logout'));
    assert.ok(eventos.includes('cambio_empresa'));

    const fallidoInexistente = filas.find((f) => f.motivo_fallo === 'usuario_inexistente');
    assert.equal(fallidoInexistente.usuario_id, null);
    assert.equal(fallidoInexistente.empresa_id, null, 'el fallido sin sesion no lleva empresa');
    const fallidoPassword = filas.find((f) => f.motivo_fallo === 'password_invalida');
    assert.equal(Number(fallidoPassword.usuario_id), Number(uid));

    const cambio = filas.find((f) => f.evento === 'cambio_empresa');
    assert.equal(Number(cambio.empresa_id), Number(emp2Id));

    const todoJson = JSON.stringify(filas);
    assert.ok(!todoJson.includes('ClaveSegura123') && !todoJson.includes('mala-clave'), 'nunca se guarda la contrasena');
    assert.ok(filas.every((f) => f.creado_en && f.ip === '1.2.3.4' && f.user_agent === 'test-agent'));

    // ultimo_acceso_en en la ficha/listado y aislamiento por usuario.
    const listados = authSvc.listUsuarios();
    const este = listados.find((u) => Number(u.id) === Number(uid));
    assert.ok(este.ultimo_acceso_en, 'ultimo_acceso_en presente tras el login_ok');
    assert.ok(authSvc.ultimoAccesoEn(uid));
    assert.equal(authSvc.listarAccesosUsuarios({ usuario_id: uid }).total, filas.filter((f) => Number(f.usuario_id) === Number(uid)).length);
  });
});

// ── Bloque 2 · §14 Descuento maximo POS ──

function setupPosConGrupo(descuentoMaxGrupo) {
  const cajaId = cuentaRepo.create({ nombre: 'Caja Bloque2', tipo: 'caja', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
  const bancoId = cuentaRepo.create({ nombre: 'Banco Bloque2', tipo: 'banco', moneda: 'ARS', saldo_inicial: 0, activa: 1 });
  const ubiId = ubicacionRepo.create({ codigo: 'LOC-B2', nombre: 'Local B2', tipo: 'interna' });
  const pltId = prodSvc.createPlantilla({ nombre: 'Casco B2', codigo: 'CAS-B2', tipo: 'almacenable', se_vende: 1, udm: 'unidades' });
  const prod = productoRepo.query().where('plantilla_id', pltId).get();
  productoRepo.update(prod.id, { sku: 'CAS-B2', precio: 10000 });
  opStockSvc.createOperacionStock({
    tipo: 'ingreso', ubicacion_destino_id: ubiId, estado: 'Confirmado',
    lineas: [{ producto_id: prod.id, cantidad: 20 }],
  });
  const grupoId = grupoRepo.create({
    nombre: 'Cajeros B2', descripcion: '', permisos_json: '["ventas.ver"]', es_admin: 0,
    descuento_max_pos_pct: descuentoMaxGrupo,
  });
  const sesion = posSvc.abrirSesionPos({ cuenta_id: cajaId, ubicacion_id: ubiId, saldo_inicial: 0 });
  return { cajaId, bancoId, ubiId, prod, grupoId, sesion };
}

const venderConDescuento = (ctx, descuentoPct, user) => posSvc.procesarVentaPos({
  caja_sesion_id: ctx.sesion.id,
  caracter: 'interno',
  tipo_comprobante: 'FX',
  lineas: [{ producto_id: ctx.prod.id, cantidad: 1, precio_unitario: 10000, descuento_pct: descuentoPct, alicuota_iva: 21 }],
  pagos: [{ cuenta_id: ctx.cajaId, metodo: 'Efectivo', monto: Math.round(10000 * (1 - descuentoPct / 100)) }],
}, user);

test('POS: descuento dentro del tope del grupo se permite y por encima se rechaza con 403', async () => {
  await withIsolatedDb(async () => {
    const ctx = setupPosConGrupo(10);
    const uidCajero = authSvc.createUsuario({
      username: 'cajero_b2', nombre: 'Cajero B2', password: 'ClaveSegura123', grupo_id: ctx.grupoId,
    });
    const cajero = { id: uidCajero, username: 'cajero_b2', grupo_id: ctx.grupoId, es_admin: false, permisos: ['ventas.ver'] };

    const svc = posSvc.defaultPosService;
    assert.equal(svc._topeDescuentoPos(cajero), 10);

    const ok = await venderConDescuento(ctx, 5, cajero);
    assert.ok(ok.venta?.id || ok.venta_id || ok.id, 'venta dentro del tope creada');

    let error = null;
    try {
      await venderConDescuento(ctx, 20, cajero);
    } catch (err) {
      error = err;
    }
    assert.ok(error, 'el descuento por encima del tope se rechaza');
    assert.equal(error.status, 403);
    assert.match(error.message, /supera el máximo permitido para tu rol \(10%\)/);
  });
});

test('POS: sin tope de grupo usa el default de empresa; admin/supervisor sin tope', async () => {
  await withIsolatedDb(async () => {
    const ctx = setupPosConGrupo(null);
    const svc = posSvc.defaultPosService;

    const sinGrupo = { id: 902, username: 'sin_grupo', grupo_id: ctx.grupoId, es_admin: false, permisos: [] };
    assert.equal(svc._topeDescuentoPos(sinGrupo), null, 'sin tope definido no hay restriccion');

    updateEmpresaConfig({ pos_descuento_max_pct: 15 });
    assert.equal(svc._topeDescuentoPos(sinGrupo), 15, 'cae al default de empresa cuando el grupo no define tope');

    const admin = { id: 1, username: 'admin', es_admin: true, permisos: ['*'] };
    assert.equal(svc._topeDescuentoPos(admin), null, 'admin/supervisor no tiene tope');

    const contexto = svc.getContextoPos(admin);
    assert.equal(contexto.pos_config.descuento_max_pos_pct, null);
    const contextoCajero = svc.getContextoPos(sinGrupo);
    assert.equal(contextoCajero.pos_config.descuento_max_pos_pct, 15);
  });
});

// ── Bloque 3 · §5 Fase 1 Pedidos desde Mi portal ──

function setupPortalPedido() {
  const pltId = prodSvc.createPlantilla({
    nombre: 'Bota Portal', codigo: 'BP-01', tipo: 'almacenable', se_vende: 1, se_fabrica: 1, udm: 'unidades',
  });
  const prod = productoRepo.query().where('plantilla_id', pltId).get();
  productoRepo.update(prod.id, { sku: 'BP-40' });
  const ctoId = contactoRepo.create({ nombre: 'Cliente Portal A', es_cliente: 1, email: 'a@portal.test' });
  const ctoOtroId = contactoRepo.create({ nombre: 'Cliente Portal B', es_cliente: 1, email: 'b@portal.test' });
  const userA = { id: 801, username: 'cliente_a', email: 'a@portal.test', contacto_id: ctoId, es_admin: false, permisos: ['portal.acceder'] };
  const userB = { id: 802, username: 'cliente_b', email: 'b@portal.test', contacto_id: ctoOtroId, es_admin: false, permisos: ['portal.acceder'] };
  return { pltId, prod, ctoId, ctoOtroId, userA, userB };
}

test('Portal: el cliente crea un pedido en Solicitado y solo ve los suyos', async () => {
  await withIsolatedDb(async () => {
    const { pltId, prod, ctoId, ctoOtroId, userA, userB } = setupPortalPedido();

    const creado = await defaultPortalService.crearMiPedido(userA, {
      plantilla_id: pltId,
      contacto_id: ctoOtroId, // debe ignorarse: manda la sesión
      observaciones: 'Para el local',
      lineas: [{ producto_id: prod.id, cantidad: 3 }],
    });
    assert.equal(creado.estado, 'Solicitado');
    const fila = pedidoRepo.findById(creado.id);
    assert.equal(Number(fila.contacto_id), Number(ctoId), 'el contacto sale de la sesión, no del body');
    assert.equal(creado.cantidad_total, 3);

    const mios = defaultPortalService.listMisPedidos(userA);
    assert.equal(mios.length, 1);
    assert.equal(mios[0].estado, 'Solicitado');

    const deOtro = defaultPortalService.listMisPedidos(userB);
    assert.equal(deOtro.length, 0, 'aislamiento entre clientes');

    // Producto de otra plantilla: rechazado.
    const otra = setupPortalPedidoPlantillaAjena(pltId);
    await assert.rejects(
      () => defaultPortalService.crearMiPedido(userA, { plantilla_id: pltId, lineas: [{ producto_id: otra, cantidad: 1 }] }),
      /no pertenece al modelo elegido/,
    );
  });
});

function setupPortalPedidoPlantillaAjena(plantillaPropiaId) {
  const pltId = prodSvc.createPlantilla({
    nombre: 'Otro Modelo', codigo: 'OM-01', tipo: 'almacenable', se_vende: 1, se_fabrica: 1, udm: 'unidades',
  });
  const prod = productoRepo.query().where('plantilla_id', pltId).get();
  assert.notEqual(pltId, plantillaPropiaId);
  return prod.id;
}

test('Portal: Mis remitos lista operaciones propias con etiqueta y excluye ajustes', async () => {
  await withIsolatedDb(async () => {
    const { ctoId, userA, userB, prod } = setupPortalPedido();
    const ubiId = ubicacionRepo.create({ codigo: 'LOC-PORTAL', nombre: 'Local Portal', tipo: 'interna' });
    const destinoId = ubicacionRepo.create({ codigo: 'CLI-PORTAL', nombre: 'Cliente Portal A', tipo: 'dedicada', parent_id: ubiId });
    opStockSvc.createOperacionStock({
      tipo: 'recepcion', fecha: '2026-11-30', estado: 'Confirmado',
      ubicacion_destino_id: ubiId,
      lineas: [{ producto_id: prod.id, cantidad: 5 }],
    });

    opStockSvc.createOperacionStock({
      tipo: 'entrega', fecha: '2026-12-01', estado: 'Confirmado', contacto_id: ctoId,
      ubicacion_origen_id: ubiId, ubicacion_destino_id: destinoId,
      lineas: [{ producto_id: prod.id, cantidad: 1 }],
    });
    if (!ubicacionRepo.query().where('codigo', 'VIRT-AJUSTE').get()) {
      ubicacionRepo.create({ codigo: 'VIRT-AJUSTE', nombre: 'Virtual Ajustes', tipo: 'virtual' });
    }
    opStockSvc.createOperacionStock({
      tipo: 'ajuste', fecha: '2026-12-02', estado: 'Confirmado', contacto_id: ctoId, motivo: 'Conteo de prueba',
      ubicacion_id: ubiId, direccion: '+',
      lineas: [{ producto_id: prod.id, cantidad: 1 }],
    });

    const remitos = await defaultPortalService.listMisRemitos(userA);
    assert.ok(remitos.length >= 1, 'al menos la entrega aparece');
    assert.ok(remitos.every((r) => r.tipo !== 'ajuste'), 'los ajustes nunca aparecen en Mis remitos');
    assert.ok(remitos.some((r) => r.etiqueta === 'Entrega'));

    const remitosOtro = await defaultPortalService.listMisRemitos(userB);
    assert.ok(remitosOtro.every((r) => !remitos.some((m) => m.id === r.id)), 'sin remitos del otro cliente');
  });
});
