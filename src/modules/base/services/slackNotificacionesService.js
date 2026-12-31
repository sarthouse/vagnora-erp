import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_NOTIFICACION_SALIENTE, ESTADOS_VENTA } from '../../../core/stateMachine.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { formatearMensajeSlack } from './webhookService.js';
import { fmtMoneyAr } from '../../../core/print/printLayout.js';
import crypto from 'node:crypto';

export const SLACK_FETCH_TIMEOUT_MS = 10000;
export const SLACK_EVENTS = [
  'venta.confirmada',
  'crm.oportunidad_ganada',
  'orden.completada',
  'orden.etapa_taller_asignada',
  'orden.etapa_terminada',
  'orden.etapa_completada',
  'nomina.confirmada',
  'caja.cerrada',
  'presupuesto.decision',
  'afip.error_emision',
  'caso.cerrado',
  'mp.pago_en_revision',
  'backup.error',
  'backup.ok',
  'sistema.alerta',
];
const BACKOFF_MINUTOS = [5, 30, 120, 360, 720];

function enmascarar(row) {
  if (!row) return row;
  const tiene = Boolean(String(row.webhook_url_enc || '').trim());
  const tieneSigning = Boolean(String(row.signing_secret_enc || '').trim());
  return {
    ...row,
    webhook_url_enc: tiene ? '********' : '',
    signing_secret_enc: tieneSigning ? '********' : '',
    has_webhook_url: tiene,
    has_signing_secret: tieneSigning,
  };
}

/**
 * Verificación de firma Slack v2018: HMAC-SHA256 sobre
 * `v0:{timestamp}:{rawBody}` con el signing secret, comparación constante
 * y ventana anti-replay de 5 minutos.
 */
export function verificarFirmaSlack({ secret = '', timestamp = '', rawBody = '', signature = '', ahoraSeg = null } = {}) {
  const sec = String(secret || '').trim();
  const ts = String(timestamp || '').trim();
  const sig = String(signature || '').trim();
  if (!sec || !ts || !sig) return false;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) return false;
  const ahora = ahoraSeg === null || ahoraSeg === undefined ? Math.floor(Date.now() / 1000) : Number(ahoraSeg);
  if (Math.abs(ahora - tsNum) > 300) return false;
  const esperado = `v0=${crypto.createHmac('sha256', sec).update(`v0:${ts}:${rawBody}`).digest('hex')}`;
  const a = Buffer.from(esperado);
  const b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function bloqueSlack(texto) {
  return {
    response_type: 'ephemeral',
    blocks: [{ type: 'section', text: { type: 'mrkdwn', text: String(texto || '').slice(0, 2900) } }],
  };
}

function montoDelEvento(data = {}) {
  const candidatos = [
    data.total, data.monto, data.valor_estimado, data.valor,
    data.venta?.total, data.compra?.total, data.oportunidad?.valor_estimado,
    data.oportunidad?.monto, data.liquidacion?.total, data.liquidacion?.total_neto,
    data.pago?.monto, data.sesion?.diferencia_arqueo,
  ];
  for (const c of candidatos) {
    const n = Number(c);
    if (Number.isFinite(n) && c !== undefined && c !== null && c !== '') return n;
  }
  return null;
}

export function renderPlantilla(plantilla, vars = {}) {
  return String(plantilla || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, clave) => {
    const valor = vars?.[clave];
    return valor === undefined || valor === null ? '' : String(valor);
  });
}

function construirVars(evento, data = {}, monto = null) {
  const d = data && typeof data === 'object' ? data : {};
  const venta = d.venta || {};
  const compra = d.compra || {};
  const orden = d.orden || {};
  const etapa = d.etapa || {};
  const op = d.oportunidad || {};
  const liq = d.liquidacion || {};
  const sesion = d.sesion || {};
  const money = (n) => (n === null || n === undefined || n === '' ? '' : fmtMoneyAr(Number(n) || 0));
  const vars = {
    evento,
    numero: venta.numero || compra.numero || orden.codigo || orden.numero || d.numero || '',
    codigo: orden.codigo || orden.numero || '',
    cliente: venta.cliente_nombre || venta.contacto_nombre || compra.proveedor_nombre || compra.contacto_nombre || op.contacto_nombre || d.nombre || '',
    proveedor: compra.proveedor_nombre || compra.contacto_nombre || '',
    total: monto !== null ? money(monto) : '',
    monto: monto !== null ? money(monto) : '',
    titulo: op.titulo || op.nombre || '',
    valor: money(op.valor_estimado ?? op.monto ?? null),
    etapa: etapa.nombre || etapa.etapa_nombre || '',
    taller: d.taller_nombre || etapa.taller_nombre || '',
    link_portal: d.enlace_taller || '',
    periodo: liq.periodo || '',
    mensaje: d.mensaje || d.error || d.ultimo_error || '',
    diferencia: money(sesion.diferencia_arqueo ?? null),
    esperado: money(sesion.saldo_esperado_efectivo ?? null),
    contado: money(sesion.saldo_contado_efectivo ?? null),
    decision: d.decision || '',
    tipo_comprobante: d.tipo_comprobante || '',
  };
  // Nómina: solo totales, nunca detalle por empleado.
  if (evento === 'nomina.confirmada') {
    vars.total_neto = money(liq.total_neto ?? null);
    vars.total = money(liq.total_neto ?? liq.total ?? null);
    vars.monto = vars.total;
    vars.cliente = '';
    vars.numero = '';
  }
  return vars;
}

function rutaFicha(evento, data = {}) {
  if (evento === 'venta.confirmada' && data.venta?.id) return `/ventas/${data.venta.id}`;
  if (evento === 'presupuesto.decision' && data.presupuesto_id) return `/ventas/${data.presupuesto_id}`;
  if (evento === 'crm.oportunidad_ganada' && data.oportunidad?.id) return `/crm/oportunidades/${data.oportunidad.id}`;
  if ((evento === 'orden.completada' || evento === 'orden.etapa_taller_asignada' || evento === 'orden.etapa_terminada' || evento === 'orden.etapa_completada') && data.orden?.id) return `/ordenes/${data.orden.id}`;
  return '';
}

function payloadSeguro(data = {}) {
  const copia = { ...(data && typeof data === 'object' ? data : {}) };
  if (copia.user) copia.user = { id: copia.user.id || null, nombre: copia.user.nombre || '' };
  // Nómina: nunca persistir detalle por empleado en la cola de notificaciones.
  if (Array.isArray(copia.recibos)) delete copia.recibos;
  return copia;
}

function formatearTexto(evento, data = {}) {
  if (evento === 'nomina.confirmada') {
    const liq = data.liquidacion || {};
    const partes = [':busts_in_silhouette: Nómina liquidada', liq.periodo || ''].filter(Boolean);
    const neto = Number(liq.total_neto ?? liq.total ?? 0);
    if (neto > 0) partes.push(`neto ${fmtMoneyAr(neto)}`);
    return partes.join(' · ');
  }
  return formatearMensajeSlack(evento, data);
}

/**
 * Notificaciones salientes a Slack (§16 Fase 1): el listener de eventos solo
 * encola en `notificaciones_salientes`; el worker compartido despacha con
 * timeout y reintentos acotados. La URL del webhook vive cifrada con
 * cryptoVault y nunca sale en claro por la API ni en logs.
 */
export class SlackNotificacionesService {
  constructor({
    webhookRepo = new BaseRepository({ model: MODELS.slack_webhooks }),
    reglaRepo = new BaseRepository({ model: MODELS.slack_reglas }),
    notifRepo = new BaseRepository({ model: MODELS.notificaciones_salientes }),
    empresaRepo = new BaseRepository({ model: MODELS.empresas }),
    productoRepo = new BaseRepository({ model: MODELS.productos }),
    stockQuantRepo = new BaseRepository({ model: MODELS.stock_quants }),
    cajaSesionRepo = new BaseRepository({ model: MODELS.caja_sesiones }),
    ventaRepo = new BaseRepository({ model: MODELS.ventas }),
    casoRepo = new BaseRepository({ model: MODELS.casos }),
    pedidoRepo = new BaseRepository({ model: MODELS.requerimientos }),
    backupRegistroRepo = new BaseRepository({ model: MODELS.backup_registros }),
    ubicacionRepo = new BaseRepository({ model: MODELS.ubicaciones }),
    fetchFn = fetch,
  } = {}) {
    this.webhookRepo = webhookRepo;
    this.reglaRepo = reglaRepo;
    this.notifRepo = notifRepo;
    this.empresaRepo = empresaRepo;
    this.productoRepo = productoRepo;
    this.stockQuantRepo = stockQuantRepo;
    this.cajaSesionRepo = cajaSesionRepo;
    this.ventaRepo = ventaRepo;
    this.casoRepo = casoRepo;
    this.pedidoRepo = pedidoRepo;
    this.backupRegistroRepo = backupRegistroRepo;
    this.ubicacionRepo = ubicacionRepo;
    this.fetchFn = fetchFn;
  }

  listWebhooks() {
    return this.webhookRepo.query().all().map(enmascarar);
  }

  getWebhook(id) {
    const row = this.webhookRepo.findById(Number(id));
    return row ? enmascarar(row) : null;
  }

  saveWebhook(body = {}, user = null) {
    const urlPlano = String(body.webhook_url_enc || body.webhook_url || '').trim();
    const esMascara = !urlPlano || urlPlano === '********';
    const signingPlano = String(body.signing_secret_enc || body.signing_secret || '').trim();
    const esMascaraSigning = !signingPlano || signingPlano === '********';
    const payload = {
      nombre: String(body.nombre || '').trim(),
      canal_default: String(body.canal_default || '').trim(),
      activa: body.activa === undefined ? 1 : (body.activa ? 1 : 0),
      es_default: body.es_default ? 1 : 0,
    };
    let id;
    if (body.id) {
      const actual = this.webhookRepo.findById(Number(body.id));
      if (!actual) return null;
      if (!esMascara) payload.webhook_url_enc = encryptSecret(urlPlano);
      if (!esMascaraSigning) payload.signing_secret_enc = encryptSecret(signingPlano);
      this.webhookRepo.update(Number(body.id), payload, user);
      id = Number(body.id);
    } else {
      payload.webhook_url_enc = esMascara ? '' : encryptSecret(urlPlano);
      payload.signing_secret_enc = esMascaraSigning ? '' : encryptSecret(signingPlano);
      id = this.webhookRepo.create(payload, user);
    }
    if (Number(payload.es_default) === 1) {
      for (const otro of this.webhookRepo.query().all()) {
        if (otro.id !== id && Number(otro.es_default) === 1) this.webhookRepo.update(otro.id, { es_default: 0 }, user);
      }
    }
    return this.getWebhook(id);
  }

  deleteWebhook(id, user = null) {
    const row = this.webhookRepo.findById(Number(id));
    if (!row) return false;
    this.webhookRepo.delete(Number(id), user);
    return true;
  }

  listReglas({ evento = null } = {}) {
    const qb = this.reglaRepo.query();
    if (evento) qb.where('evento', evento);
    return qb.all();
  }

  saveRegla(body = {}, user = null) {
    const payload = {
      evento: String(body.evento || '').trim(),
      webhook_id: Number(body.webhook_id || 0) || null,
      canal_destino: String(body.canal_destino || '').trim(),
      plantilla: String(body.plantilla ?? ''),
      umbral_monto: Math.max(0, Number(body.umbral_monto) || 0),
      activa: body.activa === undefined ? 1 : (body.activa ? 1 : 0),
    };
    if (body.id) {
      const actual = this.reglaRepo.findById(Number(body.id));
      if (!actual) return null;
      this.reglaRepo.update(Number(body.id), payload, user);
      return this.reglaRepo.findById(Number(body.id));
    }
    const id = this.reglaRepo.create(payload, user);
    return this.reglaRepo.findById(id);
  }

  deleteRegla(id, user = null) {
    if (!this.reglaRepo.findById(Number(id))) return false;
    this.reglaRepo.delete(Number(id), user);
    return true;
  }

  listNotificaciones({ estado = null, evento = null, limit = 100 } = {}) {
    const qb = this.notifRepo.query();
    if (estado) qb.where('estado', estado);
    if (evento) qb.where('evento', evento);
    return qb.limit(Math.min(500, Math.max(1, Number(limit) || 100))).all();
  }

  encolarPorEvento(empresaId, evento, data = {}) {
    const empId = Number(empresaId) || 1;
    const reglas = this.reglaRepo.query()
      .where('evento', evento)
      .where('activa', 1)
      .all()
      .filter((r) => Number(r.empresa_id) === empId);
    if (!reglas.length) return { encoladas: 0 };

    const monto = montoDelEvento(data);
    const empresa = this.empresaRepo.findById(empId);
    const urlPublica = String(empresa?.url_publica || '').trim().replace(/\/+$/, '');
    const ruta = rutaFicha(evento, data);
    const textoDefault = formatearTexto(evento, data);
    const vars = construirVars(evento, data, monto);

    let encoladas = 0;
    for (const regla of reglas) {
      const webhook = regla.webhook_id ? this.webhookRepo.findById(Number(regla.webhook_id)) : null;
      if (!webhook || Number(webhook.activa) !== 1) continue;
      const umbral = Number(regla.umbral_monto) || 0;
      if (umbral > 0 && (monto === null || monto < umbral)) continue;
      let texto = String(regla.plantilla || '').trim()
        ? renderPlantilla(regla.plantilla, vars)
        : textoDefault;
      if (urlPublica && ruta) texto = `${texto} · ${urlPublica}${ruta}`;
      this.notifRepo.create({
        canal_tipo: 'slack',
        webhook_id: webhook.id,
        evento,
        canal_destino: String(regla.canal_destino || webhook.canal_default || '').trim(),
        texto,
        payload_json: JSON.stringify(payloadSeguro(data)),
        estado: ESTADOS_NOTIFICACION_SALIENTE.PENDIENTE,
        intentos: 0,
        max_intentos: 5,
        proximo_intento_at: '',
        ultimo_error: '',
        enviado_at: '',
      });
      encoladas += 1;
    }
    return { encoladas };
  }

  _reprogramar(row, mensajeError, user = null) {
    const intentos = Number(row.intentos || 0) + 1;
    const maxIntentos = Math.max(1, Number(row.max_intentos) || 5);
    const errorCorto = String(mensajeError || 'Error de envío').slice(0, 500);
    if (intentos >= maxIntentos) {
      this.notifRepo.update(row.id, {
        estado: 'Error', intentos, ultimo_error: errorCorto, proximo_intento_at: '',
      }, user);
      return 'Error';
    }
    const minutos = BACKOFF_MINUTOS[Math.min(intentos - 1, BACKOFF_MINUTOS.length - 1)];
    this.notifRepo.update(row.id, {
      estado: ESTADOS_NOTIFICACION_SALIENTE.PENDIENTE,
      intentos,
      ultimo_error: errorCorto,
      proximo_intento_at: new Date(Date.now() + minutos * 60000).toISOString(),
    }, user);
    return 'Pendiente';
  }

  async procesarPendientes({ limit = 20, user = null, soloId = null } = {}) {
    const ahoraIso = new Date().toISOString();
    let rows = this.notifRepo.query().where('estado', ESTADOS_NOTIFICACION_SALIENTE.PENDIENTE).orderBy('id', 'ASC').all();
    if (soloId) rows = rows.filter((r) => r.id === Number(soloId));
    rows = rows.filter((r) =>
      Number(r.intentos || 0) < Number(r.max_intentos || 5)
      && (!r.proximo_intento_at || String(r.proximo_intento_at) <= ahoraIso),
    ).slice(0, Math.max(1, Number(limit) || 20));

    let enviados = 0;
    let fallidos = 0;
    for (const row of rows) {
      const webhook = row.webhook_id ? this.webhookRepo.findById(Number(row.webhook_id)) : null;
      if (!webhook || Number(webhook.activa) !== 1 || !String(webhook.webhook_url_enc || '').trim()) {
        this._reprogramar(row, 'Webhook de Slack no configurado o inactivo.', user);
        fallidos += 1;
        continue;
      }
      let url = '';
      try { url = decryptSecret(webhook.webhook_url_enc); } catch { url = ''; }
      if (!url) {
        this._reprogramar(row, 'No se pudo descifrar la URL del webhook.', user);
        fallidos += 1;
        continue;
      }
      const body = { text: row.texto };
      if (row.canal_destino) body.channel = row.canal_destino;
      try {
        const res = await this.fetchFn(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(SLACK_FETCH_TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`Slack respondió HTTP ${res.status}`);
        this.notifRepo.update(row.id, {
          estado: 'Enviado', ultimo_error: '', enviado_at: new Date().toISOString(), proximo_intento_at: '',
        }, user);
        enviados += 1;
      } catch (err) {
        this._reprogramar(row, err?.message || 'Error de envío a Slack', user);
        fallidos += 1;
      }
    }
    return { procesados: rows.length, enviados, fallidos };
  }

  /** Webhooks con signing secret que verifican la firma (empresa actual). */
  webhooksQueVerifican(rawBody, timestamp, signature) {
    const filas = this.webhookRepo.query().all().filter((w) => String(w.signing_secret_enc || '').trim());
    const validos = [];
    for (const w of filas) {
      let secreto = '';
      try { secreto = decryptSecret(w.signing_secret_enc); } catch { secreto = ''; }
      if (secreto && verificarFirmaSlack({ secret: secreto, timestamp, rawBody, signature })) validos.push(w);
    }
    return validos;
  }

  _stockDeProducto(productoId) {
    // Solo ubicaciones físicas: las virtuales espejan el movimiento en negativo.
    const fisicas = new Set(this.ubicacionRepo.query().whereIn('tipo', ['interna', 'dedicada']).all().map((u) => Number(u.id)));
    return this.stockQuantRepo.query()
      .where('producto_id', Number(productoId))
      .all()
      .filter((q) => fisicas.has(Number(q.ubicacion_id)))
      .reduce((s2, q) => s2 + Math.max(0, Number(q.cantidad || 0) - Number(q.cantidad_reservada || 0)), 0);
  }

  /** Comandos de solo lectura de Slack (§16 Fase 2), respuesta Block Kit. */
  ejecutarComando(texto = '') {
    const limpio = String(texto || '').trim();
    const [verbo = '', ...resto] = limpio.split(/\s+/);
    const arg = resto.join(' ');
    if (verbo === 'stock') {
      if (!arg) return bloqueSlack(':mag: Uso: `/vagnora stock <término>` (busca por nombre o SKU).');
      const term = arg.toLowerCase();
      const filas = this.productoRepo.query().all()
        .filter((p) => String(p.nombre || '').toLowerCase().includes(term) || String(p.sku || '').toLowerCase().includes(term))
        .slice(0, 10);
      if (!filas.length) return bloqueSlack(`:mag: Sin productos que coincidan con “${arg}”.`);
      const lineas = filas.map((p) => `• ${p.nombre || p.sku || `#${p.id}`} — stock ${this._stockDeProducto(p.id)}`);
      return bloqueSlack(`*Stock para “${arg}”:*\n${lineas.join('\n')}`);
    }
    if (verbo === 'caja') {
      const hoy = new Date().toISOString().slice(0, 10);
      const sesionesAbiertas = this.cajaSesionRepo.query().where('estado', 'Abierta').count();
      const ventasHoy = this.ventaRepo.query().where('external_source', 'pos').where('fecha', hoy).all()
        .filter((v) => v.estado !== ESTADOS_VENTA.ANULADA);
      const totalHoy = ventasHoy.reduce((s2, v) => s2 + Number(v.total || 0), 0);
      const pendientesCaE = this.ventaRepo.query().where('pendiente_factura', 1).where('external_source', 'pos').all()
        .filter((v) => !v.facturado_por_id && v.estado !== ESTADOS_VENTA.ANULADA).length;
      return bloqueSlack(`:cash_register: *Caja de hoy:* ${ventasHoy.length} venta(s) POS por ${fmtMoneyAr(totalHoy)} · sesiones abiertas: ${sesionesAbiertas} · pendientes de CAE: ${pendientesCaE}`);
    }
    if (verbo === 'pendientes') {
      const casosAbiertos = this.casoRepo.query().whereIn('estado', ['Abierto', 'En análisis', 'En curso']).count();
      const pedidosSinEntregar = this.pedidoRepo.query().all()
        .filter((p) => !['Entregado', 'Entregada', 'Cancelado', 'Cancelada'].includes(String(p.estado || ''))).length;
      const ultimoBackup = this.backupRegistroRepo.query().where('estado', 'ok').orderBy('id', 'DESC').get();
      const backupTxt = ultimoBackup?.creado_en ? `último backup OK ${String(ultimoBackup.creado_en).slice(0, 16).replace('T', ' ')}` : 'sin backups OK todavía';
      return bloqueSlack(`:warning: *Pendientes:* casos abiertos: ${casosAbiertos} · pedidos sin entregar: ${pedidosSinEntregar} · ${backupTxt}`);
    }
    return bloqueSlack(':wave: Comandos disponibles: `/vagnora stock <término>`, `/vagnora caja`, `/vagnora pendientes`.');
  }

  async probarWebhook(id, user = null) {
    const webhook = this.webhookRepo.findById(Number(id));
    if (!webhook) return null;
    const notifId = this.notifRepo.create({
      canal_tipo: 'slack',
      webhook_id: webhook.id,
      evento: 'webhook.test',
      canal_destino: String(webhook.canal_default || '').trim(),
      texto: formatearMensajeSlack('webhook.test', {}),
      payload_json: '{}',
      estado: ESTADOS_NOTIFICACION_SALIENTE.PENDIENTE,
      intentos: 0,
      max_intentos: 5,
      proximo_intento_at: '',
      ultimo_error: '',
      enviado_at: '',
    }, user);
    const res = await this.procesarPendientes({ limit: 1, soloId: notifId, user });
    return { notificacion: this.notifRepo.findById(notifId), ...res };
  }
}

export const defaultSlackNotificacionesService = new SlackNotificacionesService();
