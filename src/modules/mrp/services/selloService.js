import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { domainBus } from '../../../core/eventBus.js';
import { encryptSecret, decryptSecret } from '../../../core/cryptoVault.js';
import { defaultWebauthnService } from '../../base/services/webauthnService.js';
import {
  ALGORITMO_SELLO,
  ESTADOS_SELLO,
  ENTIDADES_SELLABLES,
} from '../../../core/stateMachine.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function valorCanonico(v) {
  if (Array.isArray(v)) return v.map(valorCanonico);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = valorCanonico(v[k]);
    return out;
  }
  if (typeof v === 'number') return Number.isFinite(v) ? round2(v) : 0;
  if (v === undefined) return null;
  return v;
}

/** JSON determinístico: claves ordenadas en profundidad y montos redondeados. */
export function canonicalJson(payload) {
  return JSON.stringify(valorCanonico(payload));
}

export function sha256Hex(texto) {
  return crypto.createHash('sha256').update(String(texto), 'utf8').digest('hex');
}

/** Raíz de Merkle simple sobre hojas texto: SHA-256 por nivel, hex concatenado. */
export function merkleRoot(hojas = []) {
  const limpias = (Array.isArray(hojas) ? hojas : []).map((h) => String(h)).sort();
  if (!limpias.length) return sha256Hex('');
  let nivel = limpias.map((h) => sha256Hex(h));
  while (nivel.length > 1) {
    const siguiente = [];
    for (let i = 0; i < nivel.length; i += 2) {
      const der = nivel[i + 1] || nivel[i];
      siguiente.push(sha256Hex(`${nivel[i]}:${der}`));
    }
    nivel = siguiente;
  }
  return nivel[0];
}

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/**
 * Sellos Ed25519 de integridad para órdenes de producción y recepciones de
 * taller (Fase 0/1 del protocolo de orden firmada). La clave privada vive
 * cifrada con cryptoVault; el sello nunca se actualiza: si el documento
 * cambia, la verificación lo marca Modificado.
 */
export class SelloService {
  constructor(deps = {}) {
    this.selloRepo = deps.selloRepo || new BaseRepository({ model: MODELS.sellos_documento });
    this.claveRepo = deps.claveRepo || new BaseRepository({ model: MODELS.firmante_claves });
    this.ordenRepo = deps.ordenRepo || new BaseRepository({ model: MODELS.ordenes_produccion });
    this.ordenLineaRepo = deps.ordenLineaRepo || new BaseRepository({ model: MODELS.orden_lineas });
    this.ordenEtapaRepo = deps.ordenEtapaRepo || new BaseRepository({ model: MODELS.orden_etapas });
    this.recetaLineaRepo = deps.recetaLineaRepo || new BaseRepository({ model: MODELS.receta_lineas });
    this.operacionRepo = deps.operacionRepo || new BaseRepository({ model: MODELS.operaciones_stock });
    this.operacionLineaRepo = deps.operacionLineaRepo || new BaseRepository({ model: MODELS.operacion_stock_lineas });
    this.comunicacionRepo = deps.comunicacionRepo || new BaseRepository({ model: MODELS.comunicaciones_oficiales });
    this.webauthnService = deps.webauthnService || defaultWebauthnService;
    this.bus = deps.bus || domainBus;
  }

  /** Clave activa de la empresa; la genera (cifrada) la primera vez. Nunca expone la privada. */
  obtenerClave(user = null) {
    const activa = this.claveRepo.query().where('activa', 1).orderBy('id', 'DESC').get();
    if (activa) return activa;
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubB64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const privB64 = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
    const id = this.claveRepo.create({
      clave_publica: pubB64,
      clave_privada_enc: encryptSecret(privB64),
      algoritmo: ALGORITMO_SELLO,
      activa: 1,
    }, user);
    return this.claveRepo.findById(id);
  }

  /** Vista pública de la clave (sin la privada). */
  clavePublica() {
    const c = this.obtenerClave();
    return {
      id: c.id,
      algoritmo: c.algoritmo || ALGORITMO_SELLO,
      clave_publica: c.clave_publica,
      activa: Number(c.activa) === 1,
    };
  }

  payloadOrden(ordenId) {
    const orden = this.ordenRepo.findById(Number(ordenId));
    if (!orden) throw badRequest('La orden indicada no existe.', 404);
    const lineas = this.ordenLineaRepo.query().where('orden_id', orden.id).orderBy('id', 'ASC').all()
      .map((l) => ({ producto_id: Number(l.producto_id), cantidad: round2(l.cantidad) }));
    const etapas = this.ordenEtapaRepo.query().where('orden_id', orden.id).orderBy('orden_num', 'ASC').all()
      .map((e) => ({
        nombre: e.nombre,
        orden_num: Number(e.orden_num),
        taller_id: e.taller_id ? Number(e.taller_id) : null,
        tarifa_unidad: round2(e.tarifa_unidad),
        cantidad_objetivo: round2(e.cantidad_objetivo),
      }));
    const bom = orden.receta_id
      ? this.recetaLineaRepo.query().where('receta_id', Number(orden.receta_id)).orderBy('id', 'ASC').all()
      : [];
    const hojasBom = bom.map((b) => `${b.producto_id}:${round2(b.cantidad)}:${b.udm || ''}`);
    const merkle = merkleRoot(hojasBom);
    return {
      payload: {
        entidad: ENTIDADES_SELLABLES.ORDEN_PRODUCCION,
        algoritmo: ALGORITMO_SELLO,
        codigo: orden.codigo,
        orden_id: Number(orden.id),
        plantilla_id: Number(orden.plantilla_id),
        receta_id: orden.receta_id ? Number(orden.receta_id) : null,
        pedido_id: orden.pedido_id ? Number(orden.pedido_id) : null,
        fecha_inicio: orden.fecha_inicio || '',
        fecha_objetivo: orden.fecha_objetivo || '',
        lineas,
        etapas,
        merkle_root_bom: merkle,
      },
      merkle,
    };
  }

  payloadRecepcionEtapa(etapaId) {
    const etapa = this.ordenEtapaRepo.findById(Number(etapaId));
    if (!etapa) throw badRequest('La etapa indicada no existe.', 404);
    const orden = this.ordenRepo.findById(Number(etapa.orden_id));
    const merkle = merkleRoot([
      `${etapa.orden_id}:${etapa.id}`,
      `${round2(etapa.cantidad_producida)}:${round2(etapa.cantidad_rechazada)}:${round2(etapa.cantidad_merma)}`,
    ]);
    return {
      payload: {
        entidad: ENTIDADES_SELLABLES.ORDEN_ETAPA_RECEPCION,
        algoritmo: ALGORITMO_SELLO,
        orden_codigo: orden?.codigo || '',
        orden_id: Number(etapa.orden_id),
        orden_etapa_id: Number(etapa.id),
        etapa_nombre: etapa.nombre,
        taller_id: etapa.taller_id ? Number(etapa.taller_id) : null,
        cantidad_objetivo: round2(etapa.cantidad_objetivo),
        cantidad_producida: round2(etapa.cantidad_producida),
        cantidad_presentada: round2(etapa.cantidad_presentada),
        cantidad_rechazada: round2(etapa.cantidad_rechazada),
        cantidad_merma: round2(etapa.cantidad_merma),
        fecha_recepcion: etapa.fecha_recepcion || '',
        tarifa_unidad: round2(etapa.tarifa_unidad),
        merkle_root_bom: merkle,
      },
      merkle,
    };
  }

  payloadOperacion(operacionId) {
    const op = this.operacionRepo.findById(Number(operacionId));
    if (!op) throw badRequest('La operación indicada no existe.', 404);
    const lineas = this.operacionLineaRepo.query().where('operacion_id', op.id).orderBy('id', 'ASC').all()
      .map((l) => ({
        producto_id: Number(l.producto_id),
        cantidad: round2(l.cantidad),
        ubicacion_id: l.ubicacion_id ? Number(l.ubicacion_id) : null,
      }));
    const merkle = merkleRoot(lineas.map((l) => `${l.producto_id}:${l.cantidad}:${l.ubicacion_id || ''}`));
    return {
      payload: {
        entidad: ENTIDADES_SELLABLES.OPERACION_STOCK,
        algoritmo: ALGORITMO_SELLO,
        operacion_id: Number(op.id),
        numero: op.numero,
        tipo: op.tipo,
        fecha: op.fecha || '',
        estado: op.estado,
        contacto_id: op.contacto_id ? Number(op.contacto_id) : null,
        orden_etapa_id: op.orden_etapa_id ? Number(op.orden_etapa_id) : null,
        lineas,
        merkle_root_bom: merkle,
      },
      merkle,
    };
  }

  _firmar(payload, user = null) {
    const clave = this.obtenerClave(user);
    const canonico = canonicalJson(payload);
    const hash = sha256Hex(canonico);
    const privadaDer = Buffer.from(decryptSecret(clave.clave_privada_enc), 'base64');
    const privada = crypto.createPrivateKey({ key: privadaDer, format: 'der', type: 'pkcs8' });
    const firma = crypto.sign(null, Buffer.from(canonico, 'utf8'), privada).toString('base64');
    return { clave, hash, firma };
  }

  _payloadPorEntidad(entidadTipo, entidadId) {
    if (entidadTipo === ENTIDADES_SELLABLES.ORDEN_PRODUCCION) return this.payloadOrden(entidadId);
    if (entidadTipo === ENTIDADES_SELLABLES.ORDEN_ETAPA_RECEPCION) return this.payloadRecepcionEtapa(entidadId);
    if (entidadTipo === ENTIDADES_SELLABLES.COMUNICACION_OFICIAL) return this.payloadComunicacion(entidadId);
    return this.payloadOperacion(entidadId);
  }

  _sellar(entidadTipo, entidadId, payload, merkle, user = null, extraFirmante = null) {
    const { clave, hash, firma } = this._firmar(payload, user);
    const existente = this.selloRepo.query()
      .where('entidad_tipo', entidadTipo)
      .where('entidad_id', Number(entidadId))
      .where('payload_hash', hash)
      .get();
    if (existente) {
      // Sello de empresa ya vigente para este payload: la firma del firmante
      // (passkey) se le adjunta sin crear un sello nuevo.
      if (extraFirmante?.credencial_webauthn_id) {
        this.selloRepo.update(existente.id, extraFirmante, user);
        return this.selloRepo.findById(existente.id);
      }
      return existente;
    }
    const id = this.selloRepo.create({
      entidad_tipo: entidadTipo,
      entidad_id: Number(entidadId),
      algoritmo: ALGORITMO_SELLO,
      payload_hash: hash,
      firma,
      clave_publica: clave.clave_publica,
      merkle_root: merkle || '',
      estado: ESTADOS_SELLO.VIGENTE,
      usuario_id: user?.id ? Number(user.id) : null,
      firmante_tipo: extraFirmante?.firmante_tipo || '',
      firmante_id: extraFirmante?.firmante_id || null,
      credencial_webauthn_id: extraFirmante?.credencial_webauthn_id || null,
      webauthn_authenticator_data: extraFirmante?.webauthn_authenticator_data || '',
      webauthn_client_data_json: extraFirmante?.webauthn_client_data_json || '',
      webauthn_signature: extraFirmante?.webauthn_signature || '',
    }, user);
    const sello = this.selloRepo.findById(id);
    try {
      this.bus.emit('orden.sello_creado', {
        selloId: sello.id,
        entidad_tipo: entidadTipo,
        entidad_id: Number(entidadId),
        payload_hash: hash,
        merkle_root: merkle || '',
        user,
      });
    } catch { /* el bus nunca rompe el sellado */ }
    return sello;
  }

  sellarOrden(ordenId, user = null) {
    const { payload, merkle } = this.payloadOrden(ordenId);
    return this._sellar(ENTIDADES_SELLABLES.ORDEN_PRODUCCION, ordenId, payload, merkle, user);
  }

  sellarRecepcionEtapa(etapaId, user = null) {
    const { payload, merkle } = this.payloadRecepcionEtapa(etapaId);
    return this._sellar(ENTIDADES_SELLABLES.ORDEN_ETAPA_RECEPCION, etapaId, payload, merkle, user);
  }

  payloadComunicacion(comunicacionId) {
    const com = this.comunicacionRepo.findById(Number(comunicacionId));
    if (!com) throw badRequest('La comunicación indicada no existe.', 404);
    const merkle = merkleRoot([`${com.asunto}:${com.cuerpo}`]);
    return {
      payload: {
        entidad: ENTIDADES_SELLABLES.COMUNICACION_OFICIAL,
        algoritmo: ALGORITMO_SELLO,
        comunicacion_id: Number(com.id),
        contacto_id: Number(com.contacto_id),
        asunto: com.asunto,
        cuerpo: com.cuerpo,
        enviada_en: com.enviada_en || '',
        merkle_root_bom: merkle,
      },
      merkle,
    };
  }

  /** Sella cualquier entidad con payload ya construido (reusa firma y registro). */
  sellarGenerico(entidadTipo, entidadId, payload, merkle = '', user = null) {
    return this._sellar(entidadTipo, entidadId, payload, merkle, user);
  }

  sellarComunicacion(comunicacionId, user = null) {
    const { payload, merkle } = this.payloadComunicacion(comunicacionId);
    return this._sellar(ENTIDADES_SELLABLES.COMUNICACION_OFICIAL, comunicacionId, payload, merkle, user);
  }

  sellarOperacion(operacionId, user = null) {
    const { payload, merkle } = this.payloadOperacion(operacionId);
    return this._sellar(ENTIDADES_SELLABLES.OPERACION_STOCK, operacionId, payload, merkle, user);
  }

  // Firma del firmante con su passkey: el desafío WebAuthn es el hash del
  // payload, así la assertion queda ligada al documento exacto a sellar.
  opcionesFirmaPasskey({ entidadTipo, entidadId, user = null, req = null } = {}) {
    const { payload } = this._payloadPorEntidad(entidadTipo, entidadId);
    const hash = sha256Hex(canonicalJson(payload));
    const { challengeId, challengeBuf, rpId, origin } = this.webauthnService.crearDesafioFirma({
      usuarioId: Number(user?.id) || 0,
      payloadHashHex: hash,
      req,
    });
    return {
      challengeId,
      payload_hash: hash,
      options: {
        challenge: challengeBuf.toString('base64url'),
        rpId,
        origin,
        timeout: 60000,
        userVerification: 'required',
        allowCredentials: this.webauthnService.credencialesParaPermitir(user?.id),
      },
    };
  }

  firmarConPasskey({ entidadTipo, entidadId, user = null, challengeId, assertion } = {}) {
    const { payload, merkle } = this._payloadPorEntidad(entidadTipo, entidadId);
    const hashEsperado = sha256Hex(canonicalJson(payload));
    const verif = this.webauthnService.verificarAssertionWebauthn({
      challengeId,
      assertion,
      purpose: 'sign',
      requireUV: true,
    });
    if (Number(verif.usuarioId) !== Number(user?.id)) throw badRequest('La firma no pertenece al usuario en sesión.');
    if (String(verif.challengeHex || '').toLowerCase() !== hashEsperado.toLowerCase()) {
      throw badRequest('El documento cambió desde que iniciaste la firma. Volvé a intentarlo.');
    }
    const resp = assertion?.response || {};
    return this._sellar(entidadTipo, entidadId, payload, merkle, user, {
      firmante_tipo: 'usuario',
      firmante_id: Number(user.id),
      credencial_webauthn_id: Number(verif.credencialId),
      webauthn_authenticator_data: String(resp.authenticatorData || ''),
      webauthn_client_data_json: String(resp.clientDataJSON || ''),
      webauthn_signature: String(resp.signature || ''),
    });
  }

  listSellos({ entidad_tipo, entidad_id } = {}) {
    const qb = this.selloRepo.query().orderBy('id', 'DESC');
    if (entidad_tipo) qb.where('entidad_tipo', entidad_tipo);
    if (entidad_id) qb.where('entidad_id', Number(entidad_id));
    return qb.all();
  }

  /** Recomputa el payload actual y valida firma + coincidencia de hash. */
  verificarSello(selloId, user = null) {
    const sello = this.selloRepo.findById(Number(selloId));
    if (!sello) return null;
    const { payload } = this._payloadPorEntidad(sello.entidad_tipo, sello.entidad_id);
    const canonico = canonicalJson(payload);
    const hashActual = sha256Hex(canonico);
    const coincide = hashActual === sello.payload_hash;
    let firmaValida = false;
    try {
      const publica = crypto.createPublicKey({
        key: Buffer.from(sello.clave_publica, 'base64'),
        format: 'der',
        type: 'spki',
      });
      firmaValida = crypto.verify(null, Buffer.from(canonico, 'utf8'), publica, Buffer.from(sello.firma, 'base64'));
    } catch { firmaValida = false; }
    let firmaWebauthnValida = null;
    if (sello.credencial_webauthn_id) {
      firmaWebauthnValida = this.webauthnService.verificarFirmaDeCredencial(Number(sello.credencial_webauthn_id), {
        authenticatorData: sello.webauthn_authenticator_data || '',
        clientDataJSON: sello.webauthn_client_data_json || '',
        signature: sello.webauthn_signature || '',
      });
    }
    const vigente = coincide && firmaValida && firmaWebauthnValida !== false && sello.estado !== ESTADOS_SELLO.REVOCADO;
    if (!vigente && sello.estado === ESTADOS_SELLO.VIGENTE) {
      this.selloRepo.update(sello.id, { estado: ESTADOS_SELLO.MODIFICADO }, user);
    }
    return {
      ...this.selloRepo.findById(sello.id),
      payload_coincide: coincide,
      firma_valida: firmaValida,
      firma_webauthn_valida: firmaWebauthnValida,
      vigente,
      payload_hash_actual: hashActual,
    };
  }

  verificarEntidad(entidadTipo, entidadId, user = null) {
    const sellos = this.listSellos({ entidad_tipo: entidadTipo, entidad_id: entidadId });
    if (!sellos.length) return null;
    return this.verificarSello(sellos[0].id, user);
  }
}

export const defaultSelloService = new SelloService();
