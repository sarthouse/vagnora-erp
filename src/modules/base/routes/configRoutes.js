import fs from 'node:fs';
import path from 'node:path';
import * as configSvc from '../services/configService.js';
import * as customFieldSvc from '../services/customFieldService.js';
import * as importSvc from '../../exchange/services/importService.js';
import * as jsonExSvc from '../../exchange/services/jsonExchangeService.js';
import * as afipSvc from '../../afip/services/afipService.js';
import * as compRecSvc from '../../afip/services/comprobantesRecibidosService.js';
import * as smtpSvc from '../services/smtpService.js';
import * as apiKeySvc from '../services/apiKeyService.js';
import * as webhookSvc from '../services/webhookService.js';
import * as apiDocsSvc from '../services/apiDocsService.js';
import { saveUploadedImage } from '../services/uploadService.js';
import { requirePasswordConfirmation } from '../../../middlewares/security.js';
import { ENV } from '../../../config/env.js';
import { hasPermission, registrarAccesoUsuario } from '../services/authService.js';
import { defaultDispatchWorkerService } from '../services/dispatchWorkerService.js';
import { defaultDriveBackupService } from '../services/driveBackupService.js';
import { defaultReportesBiService } from '../services/reportesBiService.js';
import { defaultEnviosProgramadosService } from '../services/enviosProgramadosService.js';
import { defaultAuditoriaService } from '../services/auditoriaService.js';
import { defaultContabilidadAvanzadaService } from '../../contabilidad/services/contabilidadAvanzadaService.js';
import { defaultCalendarioFiscalService } from '../../afip/services/calendarioFiscalService.js';
import { defaultConversacionesService } from '../../mensajes/services/conversacionesService.js';
import { defaultCalendarFeedService } from '../../proyectos/services/calendarFeedService.js';
import { defaultDataExchangeService } from '../services/intercambioDatosService.js';
import { defaultS3CompatibleService } from '../services/s3CompatibleService.js';
import { defaultLogisticaProviderService } from '../../flotas/services/logisticaProviderService.js';
import { defaultBackupRestoreService } from '../services/backupRestoreService.js';
import { defaultProveedoresTransaccionalesService } from '../services/proveedoresTransaccionalesService.js';
import { buscarGlobal } from '../services/buscadorService.js';
import { aplicarPresetRubro, listPresetsRubro } from '../../../db/presetsRubro.js';

/** Diagnóstico del entorno: solo flags no sensibles (nunca secretos ni valores de .env). */
function diagnosticoEntorno(req) {
  const protoDetectado = esRequestHttps(req) ? 'https' : 'http';
  const hostDetectado = String(req.headers?.host || '').trim();
  const urlPublica = String(configSvc.getEmpresaConfig()?.url_publica || '').trim();
  return {
    node_env: ENV.NODE_ENV || null,
    cookie_secure: debeUsarCookieSecure(req),
    trust_proxy: ENV.TRUST_PROXY,
    hsts_activo: debeUsarCookieSecure(req),
    db_master_key_configurada: Boolean(ENV.DB_MASTER_KEY),
    url_publica_configurada: urlPublica || null,
    url_detectada: hostDetectado ? `${protoDetectado}://${hostDetectado}` : null,
    dispatch_worker_activo: process.env.DISPATCH_WORKER !== 'off' && Boolean(defaultDispatchWorkerService.timer),
  };
}
import { json, parseBody, parseBinaryBody, createRouter, orNotFound, mountCrud, debeUsarCookieSecure, esRequestHttps } from '../../../routes/http.js';

function withUniqueConflict(fn, msg) {
  try { return fn(); }
  catch (e) {
    if (String(e.message).includes('UNIQUE')) {
      const err = new Error(msg);
      err.status = 409;
      throw err;
    }
    throw e;
  }
}

const router = createRouter()
  // --- EMPRESAS Y CONFIG GENERAL ---
  .get('/api/config/empresas', () => configSvc.listEmpresas())
  .post('/api/config/empresas', ({ body, user }) => {
    const id = configSvc.createEmpresa(body, user);
    return { id, empresa: configSvc.getEmpresaConfig(id) };
  })
  .put('/api/config/empresas/:id', ({ params, body }) => orNotFound(configSvc.updateEmpresa(Number(params.id), body), 'Empresa no encontrada'))
  // Lectura amplia intencional: la consumen vistas no-admin (catálogo, plantillas,
  // etapas, impuestos). getConfig devuelve la empresa sanitizada (sin clave AFIP,
  // tokens TA ni clave SMTP) y el resto son catálogos operativos sin credenciales.
  .get('/api/config', () => configSvc.getConfig())
  .get('/api/config/presets-rubro', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) { const err = new Error('Permiso denegado (sistema.config)'); err.status = 403; throw err; }
    return listPresetsRubro();
  })
  .post('/api/config/aplicar-preset', ({ body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) { const err = new Error('Permiso denegado (sistema.config)'); err.status = 403; throw err; }
    return aplicarPresetRubro(String(body?.preset_id || body?.id || ''), {});
  }, { status: 200 })
  .get('/api/buscar', ({ query, user }) => buscarGlobal({ q: query.get('q') || '', limit: query.get('limit') || 5, user }))
  .get('/api/config/diagnostico-entorno', ({ req, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return diagnosticoEntorno(req);
  })
  .get('/api/config/errores-recientes', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    const dirLogs = ENV.LOG_DIR;
    let archivos = [];
    try {
      archivos = fs.readdirSync(dirLogs).filter((f) => /^error-\d{4}-\d{2}-\d{2}\.log$/.test(f)).sort().slice(-2);
    } catch { archivos = []; }
    const errores = [];
    for (const archivo of archivos) {
      try {
        const ruta = path.join(dirLogs, archivo);
        const stat = fs.statSync(ruta);
        const inicio = Math.max(0, stat.size - 256 * 1024);
        const buf = Buffer.alloc(stat.size - inicio);
        const fd = fs.openSync(ruta, 'r');
        fs.readSync(fd, buf, 0, buf.length, inicio);
        fs.closeSync(fd);
        for (const linea of buf.toString('utf8').split('\n')) {
          const texto = linea.trim();
          if (texto) errores.push({ archivo, linea: texto.slice(0, 500) });
        }
      } catch { /* un archivo ilegible no bloquea el resto */ }
    }
    return { errores: errores.slice(-50).reverse() };
  })

  // --- CATEGORIAS, UNIDADES, VARIANTES, ETAPAS ---
  .get('/api/categorias', () => configSvc.getConfig().categorias || [])
  .post('/api/categorias', ({ body }) => {
    if (!body.nombre?.trim()) throw new Error('El nombre es obligatorio');
    return withUniqueConflict(() => ({
      id: configSvc.createCategoria({ nombre: body.nombre, padre_id: body.padre_id, descripcion: body.descripcion }),
    }), 'Esa categoría ya existe.');
  })
  .put('/api/categorias/:id', ({ params, body }) => {
    if (!body.nombre?.trim()) throw new Error('El nombre es obligatorio');
    return withUniqueConflict(() => {
      orNotFound(configSvc.updateCategoria(Number(params.id), { nombre: body.nombre, padre_id: body.padre_id, descripcion: body.descripcion }), 'Categoría no encontrada');
      return { ok: true };
    }, 'Esa categoría ya existe.');
  })
  .del('/api/categorias/:id', ({ params }) => { configSvc.deleteCategoria(Number(params.id)); return { ok: true }; })

  .get('/api/unidades', () => configSvc.getConfig().unidades || [])
  .post('/api/unidades', ({ body }) => {
    if (!body.nombre?.trim() || !body.grupo?.trim()) throw new Error('Nombre y grupo son obligatorios');
    return withUniqueConflict(() => ({ id: configSvc.createUnidad(body) }), 'Esa unidad ya existe.');
  })
  .put('/api/unidades/:id', ({ params, body }) => { configSvc.updateUnidad(Number(params.id), body); return { ok: true }; })
  .del('/api/unidades/:id', ({ params }) => { configSvc.deleteUnidad(Number(params.id)); return { ok: true }; })

  .get('/api/variantes', () => configSvc.getConfig().variantes || [])
  .post('/api/variantes/seed-talles', () => { configSvc.seedTallesVariantes(); return { ok: true }; }, { status: 200 })
  .post('/api/variantes', ({ body }) => {
    if (!body.atributo?.trim() || !body.valor?.trim()) throw new Error('Atributo y valor son obligatorios');
    return withUniqueConflict(() => ({ id: configSvc.createVariante(body) }), 'Esa variante ya existe.');
  })
  .del('/api/variantes/atributo/:attr', ({ params }) => { configSvc.deleteVarianteAtributo(decodeURIComponent(params.attr)); return { ok: true }; })
  .del('/api/variantes/:id', ({ params }) => { configSvc.deleteVariante(Number(params.id)); return { ok: true }; })

  .post('/api/etapas', ({ body }) => {
    if (!body.nombre?.trim()) throw new Error('El nombre de la etapa es obligatorio');
    return withUniqueConflict(() => ({ id: configSvc.createEtapa(body) }), 'Esa etapa ya existe.');
  })
  .put('/api/etapas/:id', ({ params, body }) => { orNotFound(configSvc.updateEtapa(Number(params.id), body), 'Etapa no encontrada'); return { ok: true }; })
  .del('/api/etapas/:id', ({ params }) => { configSvc.deleteEtapa(Number(params.id)); return { ok: true }; })

  // --- PUNTOS DE VENTA, CAIs, TIPOS COMPROBANTE, SECUENCIAS ---
  .get('/api/config/puntos-venta/cais', ({ query }) => {
    const pvId = query.get('punto_venta_id');
    return configSvc.listPuntoVentaCais(pvId ? Number(pvId) : null);
  })
  .post('/api/config/puntos-venta/cais', ({ body }) => ({ id: configSvc.savePuntoVentaCai(body) }))
  .put('/api/config/puntos-venta/cais/:id', ({ params, body }) => {
    const id = orNotFound(configSvc.savePuntoVentaCai({ ...body, id: Number(params.id) }), 'CAI no encontrado');
    return { ok: true, id };
  })
  .del('/api/config/puntos-venta/cais/:id', ({ params }) => { configSvc.deletePuntoVentaCai(Number(params.id)); return { ok: true }; })

  .get('/api/puntos-venta', () => configSvc.listPuntosVenta())
  .post('/api/puntos-venta', ({ body }) => withUniqueConflict(() => ({ id: configSvc.createPuntoVenta(body) }), 'Ya existe un punto de venta con ese número.'))
  .put('/api/puntos-venta/:id', ({ params, body }) => withUniqueConflict(() => {
    orNotFound(configSvc.updatePuntoVenta(Number(params.id), body), 'Punto de venta no encontrado');
    return { ok: true };
  }, 'Ya existe un punto de venta con ese número.'))
  .del('/api/puntos-venta/:id', ({ params }) => { configSvc.deletePuntoVenta(Number(params.id)); return { ok: true }; })

  .get('/api/secuencias/siguiente', ({ query }) => {
    const pv = query.get('pv') ?? query.get('punto_venta');
    return configSvc.getNextNumeroDocumento(query.get('tipo') || '', pv, { code: query.get('code') || null });
  })
  .get('/api/config/tipos-comprobante', ({ query }) => configSvc.listTiposComprobante({
    activo: query.get('activo') ?? undefined,
    clase: query.get('clase') || undefined,
    ambito: query.get('ambito') || undefined,
  }))
  .post('/api/config/tipos-comprobante', ({ body }) => withUniqueConflict(() => ({ id: configSvc.createTipoComprobante(body) }), 'Ya existe un tipo de comprobante con ese código.'))
  .put('/api/config/tipos-comprobante/:id', ({ params, body }) => {
    orNotFound(configSvc.updateTipoComprobante(Number(params.id), body), 'Tipo de comprobante no encontrado');
    return { ok: true };
  })

  .get('/api/empresa', () => configSvc.getEmpresaConfig())
  .put('/api/empresa', ({ body }) => configSvc.updateEmpresaConfig(body))

  // --- BACKUPS LOCALES + GOOGLE DRIVE (gate sistema.config) ---
  .get('/api/config/google-drive', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultDriveBackupService.getConfig();
  })
  .put('/api/config/google-drive', ({ body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultDriveBackupService.saveConfig(body || {}, user);
  })
  .get('/api/config/google-drive/oauth/url', ({ query, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return { url: defaultDriveBackupService.getOAuthUrl({ scopesExtra: query.get('feature') ? [query.get('feature')] : [] }) };
  })
  .get('/api/config/google-drive/oauth/callback', async ({ query, res, user }) => {
    const code = query.get('code');
    if (!code) {
      const err = new Error('Falta el parámetro code de Google');
      err.status = 400;
      throw err;
    }
    await defaultDriveBackupService.exchangeCode(code, user);
    res.writeHead(302, { Location: '/configuracion' });
    res.end();
    return undefined;
  })
  .post('/api/config/google-drive/disconnect', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultDriveBackupService.disconnect(user);
  })
  .post('/api/config/backups/generar', async ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return await defaultDriveBackupService.generarBackup({ user });
  }, { status: 200 })
  .get('/api/config/calendario-feeds', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultCalendarFeedService.listFeeds();
  })
  .post('/api/config/calendario-feeds', ({ body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultCalendarFeedService.createFeed(body || {}, user);
  }, { status: 201 })
  .post('/api/config/calendario-feeds/:id/rotar', ({ params, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return orNotFound(defaultCalendarFeedService.rotateFeed(Number(params.id), user), 'Feed no encontrado');
  }, { status: 200 })
  .post('/api/config/calendario-feeds/:id/revocar', ({ params, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return { ok: orNotFound(defaultCalendarFeedService.revokeFeed(Number(params.id), user) ? true : null, 'Feed no encontrado') };
  }, { status: 200 })
  .get('/api/config/proveedores-transaccionales', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultProveedoresTransaccionalesService.getConfig();
  })
  .put('/api/config/proveedores-transaccionales', ({ body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultProveedoresTransaccionalesService.saveConfig(body || {}, user);
  })
  .post('/api/config/proveedores-transaccionales/verificar', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultProveedoresTransaccionalesService.verificarEstado();
  }, { status: 200 })
  .get('/api/config/logistica/lista', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultLogisticaProviderService.listConfigs();
  })
  .del('/api/config/logistica', ({ query, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return orNotFound(defaultLogisticaProviderService.deleteConfig(query.get('proveedor') || ''), 'Configuración logística no encontrada');
  })
  .get('/api/config/logistica', ({ query, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultLogisticaProviderService.getConfig(query.get('proveedor') || 'correo_argentino');
  })
  .put('/api/config/logistica', ({ body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultLogisticaProviderService.saveConfig(body?.proveedor || 'correo_argentino', body || {}, user);
  })
  .get('/api/config/s3', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultS3CompatibleService.getConfig();
  })
  .put('/api/config/s3', ({ body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultS3CompatibleService.saveConfig(body || {}, user);
  })
  .post('/api/config/s3/probar', async ({ body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    // Prueba con la config guardada o con la del body (sin persistir).
    if (body?.endpoint) defaultS3CompatibleService.saveConfig(body, user);
    return defaultS3CompatibleService.probarConexion(null);
  }, { status: 200 })
  .get('/api/config/s3/backups', async ({ query, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultS3CompatibleService.listBackupsS3({ limit: query.get('limit') || 20 });
  })
  .post('/api/config/backups/:id/verificar', async ({ params, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return orNotFound(await defaultBackupRestoreService.verificarRestoreRegistro(Number(params.id)), 'Respaldo no encontrado');
  }, { status: 200 })
  .get('/api/config/backups/:id/descargar', async ({ req, params, res, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    // Sin step-up por contraseña (decisión costo/beneficio en contexto
    // local-first mono-operador, §20), pero la descarga queda auditada:
    // quién, cuándo y desde dónde se llevó el respaldo completo.
    try {
      registrarAccesoUsuario({
        usuario_id: user?.id ? Number(user.id) : null,
        empresa_id: user?.empresa_id ? Number(user.empresa_id) : null,
        email_intento: user?.email || user?.username || '',
        evento: 'descarga_respaldo',
        ip: String(req?.headers?.['x-forwarded-for'] || req?.socket?.remoteAddress || '').split(',')[0].trim(),
        user_agent: String(req?.headers?.['user-agent'] || ''),
        motivo_fallo: `respaldo_${Number(params.id)}`,
      });
    } catch { /* la auditoría nunca bloquea la descarga */ }
    const descarga = await defaultBackupRestoreService.descargarRegistro(Number(params.id));
    if (!descarga) { json(res, 404, { error: 'Respaldo no encontrado' }); return; }
    const nombre = String(descarga.archivo_nombre || 'respaldo.zip').replace(/["\r\n]/g, '');
    res.writeHead(200, {
      'Content-Type': nombre.endsWith('.enc') ? 'application/octet-stream' : 'application/zip',
      'Content-Disposition': `attachment; filename="${nombre}"`,
      'Content-Length': descarga.buffer.length,
    });
    res.end(descarga.buffer);
  })
  .post('/api/config/backups/:id/restaurar', async ({ req, res, params, body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'restaurar un respaldo' })) return;
    if (body?.confirmar !== true) {
      const err = new Error('La restauración requiere confirmación explícita (confirmar: true).');
      err.status = 400;
      throw err;
    }
    return orNotFound(
      await defaultBackupRestoreService.restaurarRegistro(Number(params.id), { nombreDestino: body?.nombre_destino || '' }),
      'Respaldo no encontrado',
    );
  }, { status: 200 })
  .get('/api/config/backups/drills', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultBackupRestoreService.listarRestoreDrills();
  })
  .post('/api/config/backups/drill', async ({ req, res, body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    if (requirePasswordConfirmation(req, res, user, body || {}, { actionLabel: 'ejecutar un ensayo de recuperación (restore drill)' })) return;
    return defaultBackupRestoreService.ejecutarRestoreDrill();
  }, { status: 200 })
  .get('/api/config/auditoria/verificar', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultAuditoriaService.verificarCadena();
  })
  .get('/api/config/auditoria/exportar', ({ query, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultAuditoriaService.exportarCadena({ limite: query.get('limit') || 1000 });
  })
  .get('/api/config/estado-operativo', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultBackupRestoreService.getEstadoOperativo({
      workerStatusFn: () => defaultDispatchWorkerService.getStatus(),
      presupuestosFn: () => defaultContabilidadAvanzadaService.detectarDesviosPresupuesto({}),
      vencimientosFn: () => defaultCalendarioFiscalService.detectarVencimientosProximos({}),
      turnFn: () => defaultConversacionesService.saludTurnCache(),
    });
  })
  .get('/api/config/backups', ({ query, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultDriveBackupService.listRegistros({ limit: query.get('limit') || 50 });
  })
  .get('/api/config/bi/fuentes', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultReportesBiService.listarFuentes(user);
  })
  .post('/api/config/bi/ejecutar', ({ body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultReportesBiService.ejecutar(body || {}, user);
  }, { status: 200 })
  .get('/api/config/bi/definiciones', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultReportesBiService.listarDefiniciones(user);
  })
  .post('/api/config/bi/definiciones', ({ body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultReportesBiService.guardarDefinicion(body || {}, user);
  }, { status: 201 })
  .post('/api/config/bi/definiciones/:id/ejecutar', ({ params, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return orNotFound(defaultReportesBiService.ejecutarDefinicion(Number(params.id), user), 'Definición no encontrada');
  }, { status: 200 })
  .del('/api/config/bi/definiciones/:id', ({ params, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return { ok: orNotFound(defaultReportesBiService.eliminarDefinicion(Number(params.id), user) ? true : null, 'Definición no encontrada') };
  })
  .get('/api/config/bi/tableros', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultReportesBiService.listarTableros(user);
  })
  .post('/api/config/bi/tableros', ({ body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultReportesBiService.guardarTablero(body || {}, user);
  }, { status: 201 })
  .post('/api/config/bi/tableros/panel-dueno', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultReportesBiService.asegurarPanelDueno(user);
  }, { status: 201 })
  .post('/api/config/bi/tableros/:id/ejecutar', ({ params, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return orNotFound(defaultReportesBiService.ejecutarTablero(Number(params.id), user), 'Tablero no encontrado');
  }, { status: 200 })
  .post('/api/config/bi/tableros/:id/widgets', ({ params, body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return orNotFound(defaultReportesBiService.agregarWidgetTablero(Number(params.id), body || {}, user), 'Tablero no encontrado');
  }, { status: 200 })
  .del('/api/config/bi/tableros/:id', ({ params, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return { ok: orNotFound(defaultReportesBiService.eliminarTablero(Number(params.id), user) ? true : null, 'Tablero no encontrado') };
  })
  .post('/api/config/bi/exportar-pdf', async ({ body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    const resultado = defaultReportesBiService.ejecutar(body || {}, user);
    const pdf = await defaultReportesBiService.generarPdfReporte({
      titulo: String(body?.titulo || 'Reporte'),
      resultado,
    });
    return { filename: pdf.filename, mime_type: 'application/pdf', data_base64: Buffer.from(pdf.buffer).toString('base64') };
  }, { status: 200 })
  .get('/api/config/bi/envios', ({ user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultEnviosProgramadosService.listarEnvios();
  })
  .post('/api/config/bi/envios', ({ body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return defaultEnviosProgramadosService.crearEnvio(body || {}, user);
  }, { status: 201 })
  .put('/api/config/bi/envios/:id', ({ params, body, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return orNotFound(defaultEnviosProgramadosService.actualizarEnvio(Number(params.id), body || {}, user), 'Envío programado no encontrado');
  }, { status: 200 })
  .del('/api/config/bi/envios/:id', ({ params, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return { ok: orNotFound(defaultEnviosProgramadosService.eliminarEnvio(Number(params.id), user) ? true : null, 'Envío programado no encontrado') };
  })
  .post('/api/config/bi/envios/:id/enviar', async ({ params, user }) => {
    if (user && !hasPermission(user, 'sistema.config')) {
      const err = new Error('Permiso denegado (sistema.config)');
      err.status = 403;
      throw err;
    }
    return orNotFound(await defaultEnviosProgramadosService.enviarEnvio(Number(params.id)), 'Envío programado no encontrado');
  }, { status: 200 })

  // --- IMPORTACION CSV / JSON / XLSX ---
  .post('/api/importar/contactos', ({ body }) => importSvc.importContactos(importSvc.resolverFilasImportacion(body), {}, { dryRun: Boolean(body.dryRun) }), { status: 200, maxBytes: 12e6 })
  .post('/api/importar/proveedores', ({ body }) => importSvc.importContactos(importSvc.resolverFilasImportacion(body), { es_proveedor: true }, { dryRun: Boolean(body.dryRun) }), { status: 200, maxBytes: 12e6 })
  .post('/api/importar/productos', ({ body }) => importSvc.importProductos(importSvc.resolverFilasImportacion(body), { dryRun: Boolean(body.dryRun) }), { status: 200, maxBytes: 12e6 })
  .post('/api/importar/recetas', ({ body }) => importSvc.importRecetas(importSvc.resolverFilasImportacion(body), { dryRun: Boolean(body.dryRun) }), { status: 200, maxBytes: 12e6 })
  .post('/api/importar/clientes', ({ body }) => importSvc.importContactos(importSvc.resolverFilasImportacion(body), { es_cliente: true }, { dryRun: Boolean(body.dryRun) }), { status: 200, maxBytes: 12e6 })
  .get('/api/importar/plantilla/:entity', ({ params, res }) => {
    const buf = importSvc.plantillaImportacionXlsx(params.entity);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="plantilla_${params.entity}.xlsx"`,
    });
    res.end(buf);
  })

  .get('/api/intercambio/entidades', () => defaultDataExchangeService.listEntidades())
  .get('/api/intercambio/:entidad/plantilla', ({ params }) => defaultDataExchangeService.getTemplate(params.entidad))
  .get('/api/intercambio/:entidad/exportar', ({ params }) => defaultDataExchangeService.exportar(params.entidad))
  .post('/api/intercambio/:entidad/importar', ({ params, body }) => defaultDataExchangeService.importar(params.entidad, body || {}, { dryRun: Boolean(body?.dryRun) }), { status: 200 })
  .post('/api/intercambio/:entidad/previsualizar', ({ params, body }) => defaultDataExchangeService.previsualizar(params.entidad, body || {}), { status: 200 })
  .get('/api/json/entidades', () => jsonExSvc.listExchangeEntities())
  .get('/api/json/plantilla/:entity', ({ params }) => jsonExSvc.getTemplateJson(params.entity))
  .get('/api/json/exportar/:entity', ({ params, query, res }) => {
    if (String(query.get('formato') || '').toLowerCase() === 'xlsx') {
      const buf = jsonExSvc.exportEntityXlsx(params.entity);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${params.entity}_${new Date().toISOString().slice(0, 10)}.xlsx"`,
      });
      res.end(buf);
      return undefined;
    }
    return jsonExSvc.exportEntityJson(params.entity);
  })
  .post('/api/json/importar/:entity', ({ params, query, body }) => {
    const mode = query.get('mode') || body?.mode || 'upsert';
    const dryRun = query.get('dryRun') === '1' || query.get('dryRun') === 'true' || Boolean(body?.dryRun);
    return jsonExSvc.importEntityJson(params.entity, body, { mode, dryRun });
  }, { status: 200, maxBytes: 10e6 })

  // --- AFIP / ARCA ---
  .get('/api/afip/config', () => afipSvc.getAfipStatus())
  .post('/api/afip/generar-keys', ({ req, res, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'generar claves criptográficas AFIP' })) return;
    return afipSvc.generarAfipKeys({ cn: body.cn || 'vagnora' });
  }, { status: 200 })
  .get('/api/afip/csr/download', ({ res }) => {
    const csr = afipSvc.getAfipCsr();
    res.writeHead(200, {
      'Content-Type': 'application/pkcs10',
      'Content-Disposition': 'attachment; filename="afip_solicitud.csr"',
    });
    res.end(csr);
  })
  .get('/api/afip/crt/download', ({ res }) => {
    const crt = afipSvc.getAfipCrt();
    res.writeHead(200, {
      'Content-Type': 'application/x-x509-ca-cert',
      'Content-Disposition': 'attachment; filename="afip_certificado.crt"',
    });
    res.end(crt);
  })
  .post('/api/afip/subir-crt', ({ req, res, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'cargar certificado AFIP' })) return;
    return afipSvc.guardarAfipCertificado(body.crt || '');
  }, { status: 200 })
  .put('/api/afip/entorno', ({ req, res, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'cambiar entorno AFIP' })) return;
    return afipSvc.setAfipEntorno(body.entorno);
  })
  .get('/api/afip/estado', async () => {
    try { return await afipSvc.checkEstadoAfip(); }
    catch (e) { e.status = 502; throw e; }
  })
  .post('/api/afip/test-wsfe', async () => {
    try {
      const r = await afipSvc.checkEstadoAfip();
      if (r?.wsfe_error) { const e = new Error(r.wsfe_error); e.status = 502; throw e; }
      return { mensaje: 'Conexión WSAA/WSFEv1 exitosa' };
    } catch (e) { e.status = 502; throw e; }
  }, { status: 200 })
  .get('/api/afip/parametros/verificar', async () => {
    try { return await afipSvc.verificarParametrosAfip(); }
    catch (e) { e.status = 502; throw e; }
  })
  .get('/api/afip/vencimientos', ({ query }) => afipSvc.getVencimientosAfip({ dias: Number(query.get('dias') || 30) }))
  .get('/api/afip/comprobantes-recibidos', ({ query }) => compRecSvc.listComprobantesRecibidos({
    estado: query.get('estado') || '',
    desde: query.get('desde') || '',
    hasta: query.get('hasta') || '',
  }))
  .post('/api/afip/comprobantes-recibidos/importar', ({ body }) => compRecSvc.importarComprobantesRecibidos({
    csvText: body.csvText || body.contenido || '',
    archivo_base64: body.archivo_base64 || '',
  }), { status: 200, maxBytes: 12e6 })
  .put('/api/afip/comprobantes-recibidos/:id/vincular', ({ params, body, user }) => compRecSvc.vincularComprobanteRecibido(Number(params.id), body || {}, user))
  .put('/api/afip/comprobantes-recibidos/:id/ignorar', ({ params, user }) => compRecSvc.ignorarComprobanteRecibido(Number(params.id), user))
  .post('/api/afip/comprobantes-recibidos/:id/crear-compra', ({ params, body, user }) => compRecSvc.crearCompraDesdeComprobanteRecibido(Number(params.id), body || {}, user), { status: 200 })
  .post('/api/afip/comprobantes-recibidos/:id/constatar', ({ params }) => compRecSvc.constatarComprobanteRecibido(Number(params.id)), { status: 200 })
  .get('/api/afip/padron/:cuit', ({ params }) => afipSvc.consultarPadronAfip(params.cuit))
  .get('/api/afip/xml/:id/download', ({ res, params, query }) => {
    const log = orNotFound(afipSvc.getAfipXmlLogById(Number(params.id)), 'Registro XML no encontrado');
    const parte = query.get('parte') === 'req' ? 'req' : 'res';
    const xml = orNotFound(parte === 'req' ? log.request_xml : log.response_xml, 'XML vacío');
    const fname = `${log.entorno}_${log.servicio}_${log.operacion}_${log.id}_${parte}.xml`;
    res.writeHead(200, {
      'Content-Type': 'application/xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fname}"`,
    });
    res.end(xml);
  })
  .get('/api/afip/xml/:id', ({ params }) => orNotFound(afipSvc.getAfipXmlLogById(Number(params.id)), 'Registro XML no encontrado'))
  .get('/api/afip/xml', ({ query }) => afipSvc.listAfipXmlLogs({
    entidad_tipo: query.get('entidad_tipo') || undefined,
    entidad_id: query.get('entidad_id') || undefined,
    entorno: query.get('entorno') || undefined,
  }))

  .post('/api/config/smtp/test', ({ body }) => smtpSvc.testSmtpConnection(body, { testTo: body.test_to || '' }), { status: 200 })

  // --- REST API KEYS (solo administradores) ---
  .get('/api/api-keys', ({ user }) => {
    if (!user?.es_admin) throw Object.assign(new Error('Solo los administradores pueden gestionar API Keys.'), { status: 403 });
    return apiKeySvc.listApiKeys();
  })
  .post('/api/api-keys', ({ req, res, body, user }) => {
    if (!user?.es_admin) throw Object.assign(new Error('Solo los administradores pueden gestionar API Keys.'), { status: 403 });
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'crear API Key' })) return;
    return apiKeySvc.createApiKey(body, user);
  })
  .post('/api/api-keys/:id/rotar', ({ req, res, params, body, user }) => {
    if (!user?.es_admin) throw Object.assign(new Error('Solo los administradores pueden gestionar API Keys.'), { status: 403 });
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'rotar API Key' })) return;
    return orNotFound(apiKeySvc.rotateApiKey(Number(params.id), user), 'API Key no encontrada');
  }, { status: 200 })
  .put('/api/api-keys/:id', ({ params, body, user }) => {
    if (!user?.es_admin) throw Object.assign(new Error('Solo los administradores pueden gestionar API Keys.'), { status: 403 });
    orNotFound(apiKeySvc.updateApiKey(Number(params.id), body, user), 'API Key no encontrada');
    return { ok: true };
  })
  .del('/api/api-keys/:id', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'eliminar la API Key' })) return;
    if (!user?.es_admin) throw Object.assign(new Error('Solo los administradores pueden gestionar API Keys.'), { status: 403 });
    orNotFound(apiKeySvc.deleteApiKey(Number(params.id), user), 'API Key no encontrada');
    return { ok: true };
  })

  // --- WEBHOOKS SALIENTES ---
  .get('/api/webhooks', () => webhookSvc.listWebhooks())
  .post('/api/webhooks', ({ req, res, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'crear Webhook' })) return;
    return webhookSvc.createWebhook(body, user);
  })
  .post('/api/webhooks/:id/rotar-secret', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'rotar secreto de Webhook' })) return;
    return orNotFound(webhookSvc.rotateWebhookSecret(Number(params.id), user), 'Webhook no encontrado');
  }, { status: 200 })
  .post('/api/webhooks/:id/test', ({ params }) => webhookSvc.testWebhook(Number(params.id)), { status: 200 })
  .get('/api/webhooks/:id/deliveries', ({ params, query }) => webhookSvc.listWebhookDeliveries(Number(params.id), { limit: query.get('limit') || 50 }))
  .post('/api/webhooks/deliveries/:deliveryId/retry', ({ params }) => orNotFound(webhookSvc.retryWebhookDelivery(Number(params.deliveryId)), 'Entrega no encontrada'), { status: 200 })
  .put('/api/webhooks/:id', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'actualizar el Webhook' })) return;
    orNotFound(webhookSvc.updateWebhook(Number(params.id), body, user), 'Webhook no encontrado');
    return { ok: true };
  })
  .del('/api/webhooks/:id', ({ req, res, params, body, user }) => {
    if (requirePasswordConfirmation(req, res, user, body, { actionLabel: 'eliminar el Webhook' })) return;
    orNotFound(webhookSvc.deleteWebhook(Number(params.id), user), 'Webhook no encontrada');
    return { ok: true };
  })

  // --- DOCUMENTACIÓN API & OPENAPI ---
  .get('/api/integraciones/docs', ({ req }) => {
    const urlPublica = String(configSvc.getEmpresaConfig()?.url_publica || '').trim().replace(/\/+$/, '');
    const proto = req.headers['x-forwarded-proto'] || 'http';
    const host = req.headers.host || 'localhost:3000';
    return apiDocsSvc.getIntegracionesDocs({ baseUrl: urlPublica || `${proto}://${host}` });
  })
  .get('/api/docs/openapi.json', ({ req }) => {
    const urlPublica = String(configSvc.getEmpresaConfig()?.url_publica || '').trim().replace(/\/+$/, '');
    const proto = req.headers['x-forwarded-proto'] || 'http';
    const host = req.headers.host || 'localhost:3000';
    return apiDocsSvc.buildOpenApiSpec({ baseUrl: urlPublica || `${proto}://${host}` });
  });

mountCrud(router, '/api/secuencias', {
  list: (query) => configSvc.listSecuencias({ dominio: query.get('dominio') || undefined }),
  create: (body) => configSvc.createSecuencia(body),
  update: (id, body) => configSvc.updateSecuencia(id, body),
  remove: (id) => configSvc.deleteSecuencia(id),
  notFoundMsg: 'Secuencia no encontrada',
});

mountCrud(router, '/api/impuestos', {
  list: (query) => configSvc.listImpuestos({
    aplica_a: query.get('aplica_a') || undefined,
    tipo: query.get('tipo') || undefined,
    solo_activos: query.get('solo_activos') === '1',
  }),
  create: (body) => configSvc.createImpuesto(body),
  update: (id, body) => configSvc.updateImpuesto(id, body),
  remove: (id) => configSvc.deleteImpuesto(id),
  notFoundMsg: 'Impuesto no encontrado',
});

mountCrud(router, '/api/custom-fields', {
  list: (query) => customFieldSvc.listCustomFieldDefs({ entidad: query.get('entidad') || null, soloActivos: query.get('activos') === '1' }),
  create: (body) => customFieldSvc.createCustomFieldDef(body),
  update: (id, body) => customFieldSvc.updateCustomFieldDef(id, body),
  remove: (id) => customFieldSvc.deleteCustomFieldDef(id),
  notFoundMsg: 'Campo personalizado no encontrado',
});

const dispatch = router.handler();

export async function handleConfigRoutes(req, res, pathname, user = null) {
  if (pathname === '/api/uploads/imagen' && req.method === 'POST') {
    try {
      const maxBytesImagen = configSvc.getAdjuntoMaxBytes(user?.empresa_id || null);
      const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (contentType.startsWith('image/')) {
        const buffer = await parseBinaryBody(req, maxBytesImagen);
        json(res, 201, saveUploadedImage({ buffer, mimeType: contentType, maxBytes: maxBytesImagen }));
      } else {
        const b = await parseBody(req, maxBytesImagen * 2 + 2 * 1024 * 1024);
        json(res, 201, saveUploadedImage({ dataUrl: b?.dataUrl || '', maxBytes: maxBytesImagen }));
      }
    } catch (e) {
      json(res, e.status || 400, { error: e.message || 'Error al subir imagen' });
    }
    return true;
  }
  if (pathname === '/api/config/backups/restaurar-archivo' && req.method === 'POST') {
    try {
      if (user && !hasPermission(user, 'sistema.config')) throw Object.assign(new Error('Permiso denegado (sistema.config)'), { status: 403 });
      const urlReq = new URL(req.url || '/', 'http://localhost');
      if (urlReq.searchParams.get('confirmar') !== '1') throw Object.assign(new Error('La restauración requiere confirmación explícita (?confirmar=1).'), { status: 400 });
      if (requirePasswordConfirmation(req, res, user, {}, { actionLabel: 'restaurar una base desde un archivo de respaldo' })) return true;
      const buffer = await parseBinaryBody(req, 256 * 1024 * 1024);
      const resultado = defaultBackupRestoreService.restaurarDesdeBuffer(buffer, {
        nombreDestino: urlReq.searchParams.get('nombre_destino') || '',
        origenArchivo: urlReq.searchParams.get('archivo') || 'archivo subido',
      });
      json(res, 200, resultado);
    } catch (e) {
      json(res, e.status || 400, { error: e.message || 'No se pudo restaurar el archivo' });
    }
    return true;
  }
  return dispatch(req, res, pathname, user);
}
