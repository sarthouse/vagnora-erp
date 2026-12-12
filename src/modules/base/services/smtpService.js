import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import { BaseRepository } from '../../../core/BaseRepository.js';
import { getActiveEmpresaId } from '../../../core/empresaContext.js';
import { decryptSecret } from '../../../core/cryptoVault.js';
import { MODELS } from '../../../db/models.js';

const defaultEmpresasRepo = new BaseRepository({ model: MODELS.empresas });
const defaultEmpresaRepo = new BaseRepository({ model: MODELS.empresa_config });

function encodeHeaderUtf8(value) {
  const s = String(value || '').replace(/[\r\n]+/g, ' ').trim();
  if (!s) return '';
  if (/^[\x20-\x7E]*$/.test(s)) return s;
  return `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
}

function sanitizeAddress(addr) {
  const clean = String(addr || '').replace(/[\r\n<>]/g, '').trim();
  if (!clean || !clean.includes('@')) {
    throw new Error(`Dirección de correo inválida: ${addr || '(vacía)'}`);
  }
  return clean;
}

function formatFromHeader(name, email) {
  const addr = sanitizeAddress(email);
  const label = encodeHeaderUtf8(name);
  return label ? `${label} <${addr}>` : `<${addr}>`;
}

function dotStuff(raw) {
  return String(raw || '')
    .replace(/\r?\n/g, '\r\n')
    .replace(/(^|\r\n)\./g, '$1..');
}

function buildMimeMessage({ fromName, fromEmail, toList, subject, text, html, attachments = [] }) {
  const dateHeader = new Date().toUTCString();
  const messageId = `<${crypto.randomUUID()}@vanguard.local>`;
  const headers = [
    `From: ${formatFromHeader(fromName, fromEmail)}`,
    `To: ${toList.map(a => `<${a}>`).join(', ')}`,
    `Subject: ${encodeHeaderUtf8(subject || '(Sin asunto)')}`,
    `Date: ${dateHeader}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
  ];

  const hasText = Boolean(text);
  const hasHtml = Boolean(html);
  const validAttachments = Array.isArray(attachments) ? attachments.filter(a => a && a.filename && a.content !== undefined) : [];

  const buildBodyPart = () => {
    if (hasText && hasHtml) {
      const altBoundary = `alt_${crypto.randomBytes(8).toString('hex')}`;
      return [
        `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
        '',
        `--${altBoundary}`,
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        Buffer.from(String(text), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
        `--${altBoundary}`,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        Buffer.from(String(html), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
        `--${altBoundary}--`,
      ].join('\r\n');
    }
    if (hasHtml) {
      return [
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        Buffer.from(String(html), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
      ].join('\r\n');
    }
    return [
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(String(text || ''), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
    ].join('\r\n');
  };

  if (validAttachments.length === 0) {
    return `${headers.join('\r\n')}\r\n${buildBodyPart()}\r\n`;
  }

  const mixBoundary = `mix_${crypto.randomBytes(8).toString('hex')}`;
  const parts = [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${mixBoundary}"`,
    '',
    `--${mixBoundary}`,
    buildBodyPart(),
  ];

  for (const att of validAttachments) {
    const filename = String(att.filename).replace(/["\r\n]/g, '_');
    const contentType = att.contentType || 'application/octet-stream';
    const buf = Buffer.isBuffer(att.content) ? att.content : Buffer.from(String(att.content), 'utf8');
    parts.push(
      `--${mixBoundary}`,
      `Content-Type: ${contentType}; name="${filename}"`,
      `Content-Disposition: attachment; filename="${filename}"`,
      'Content-Transfer-Encoding: base64',
      '',
      buf.toString('base64').replace(/(.{76})/g, '$1\r\n'),
    );
  }
  parts.push(`--${mixBoundary}--`, '');
  return parts.join('\r\n');
}

class SmtpProtocolClient {
  constructor({ host, port, secure = 'starttls', timeoutMs = 12000, connectFn = null, upgradeTlsFn = null }) {
    this.host = host;
    this.port = Number(port || 587);
    this.secure = secure || 'starttls';
    this.timeoutMs = timeoutMs;
    this.connectFn = connectFn;
    this.upgradeTlsFn = upgradeTlsFn;
    this.socket = null;
    this._buffer = '';
    this._pending = null;
  }

  _attachSocket(sock) {
    this.socket = sock;
    this._buffer = '';
    sock.setEncoding?.('utf8');
    sock.on('data', (chunk) => {
      this._buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      this._tryResolveResponse();
    });
    sock.on('error', (err) => {
      if (this._pending) {
        const { reject, timer } = this._pending;
        this._pending = null;
        clearTimeout(timer);
        reject(err);
      }
    });
    sock.on('close', () => {
      if (this._pending) {
        const { reject, timer } = this._pending;
        this._pending = null;
        clearTimeout(timer);
        reject(new Error('Conexión SMTP cerrada inesperadamente'));
      }
    });
  }

  _tryResolveResponse() {
    if (!this._pending) return;
    const lines = this._buffer.split(/\r?\n/);
    // Keep trailing incomplete line in buffer
    const completeCount = lines.length - 1;
    if (completeCount <= 0) return;

    const collected = [];
    for (let i = 0; i < completeCount; i++) {
      const line = lines[i];
      if (!line) continue;
      collected.push(line);
      const m = line.match(/^(\d{3})([ -])(.*)$/);
      if (m && m[2] === ' ') {
        const consumed = lines.slice(0, i + 1).join('\n').length + 1;
        this._buffer = this._buffer.slice(consumed);
        const pending = this._pending;
        this._pending = null;
        clearTimeout(pending.timer);
        pending.resolve({ code: Number(m[1]), lines: collected, message: collected.join(' | ') });
        return;
      }
    }
  }

  readResponse() {
    if (this._pending) throw new Error('Lectura SMTP concurrente no soportada');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this._pending) {
          this._pending = null;
          reject(new Error(`Timeout esperando respuesta SMTP (${this.host}:${this.port})`));
        }
      }, this.timeoutMs);
      this._pending = { resolve, reject, timer };
      this._tryResolveResponse();
    });
  }

  async command(cmd, expectedCodes = [250]) {
    if (!this.socket) throw new Error('Socket SMTP no conectado');
    const wait = this.readResponse();
    this.socket.write(`${cmd}\r\n`);
    const resp = await wait;
    if (!expectedCodes.includes(resp.code)) {
      throw new Error(`SMTP error (${resp.code}) tras '${cmd.split(' ')[0]}': ${resp.message}`);
    }
    return resp;
  }

  async connect() {
    await new Promise((resolve, reject) => {
      let settled = false;
      const onErr = (err) => { if (!settled) { settled = true; reject(err); } };
      if (this.connectFn) {
        try {
          const custom = this.connectFn({ host: this.host, port: this.port, tls: this.secure === 'tls' });
          this._attachSocket(custom);
          custom.once?.('error', onErr);
          settled = true;
          resolve(custom);
        } catch (err) {
          onErr(err);
        }
        return;
      }
      const s = this.secure === 'tls'
        ? tls.connect({ host: this.host, port: this.port, servername: this.host, rejectUnauthorized: true })
        : net.connect({ host: this.host, port: this.port });
      this._attachSocket(s);
      s.once('error', onErr);
      s.once(this.secure === 'tls' ? 'secureConnect' : 'connect', () => {
        if (!settled) { settled = true; resolve(s); }
      });
    });

    const greeting = await this.readResponse();
    if (greeting.code !== 220) {
      throw new Error(`Saludo SMTP inesperado (${greeting.code}): ${greeting.message}`);
    }

    let ehlo = await this.command('EHLO vanguard.local', [250]);
    if (this.secure === 'starttls') {
      await this.command('STARTTLS', [220]);
      const upgraded = await new Promise((resolve, reject) => {
        if (this.upgradeTlsFn) {
          try {
            resolve(this.upgradeTlsFn(this.socket, { host: this.host, port: this.port }));
          } catch (err) {
            reject(err);
          }
          return;
        }
        const tlsSock = tls.connect({ socket: this.socket, servername: this.host, rejectUnauthorized: true });
        tlsSock.once('error', reject);
        tlsSock.once('secureConnect', () => resolve(tlsSock));
      });
      this.socket.removeAllListeners?.('data');
      this.socket.removeAllListeners?.('error');
      this.socket.removeAllListeners?.('close');
      this._attachSocket(upgraded);
      ehlo = await this.command('EHLO vanguard.local', [250]);
    }
    return ehlo;
  }

  async authenticate(user, pass, ehloLines = []) {
    if (!user && !pass) return;
    const caps = ehloLines.join(' ').toUpperCase();
    if (caps.includes('PLAIN') || !caps.includes('LOGIN')) {
      const token = Buffer.from(`\0${user}\0${pass}`, 'utf8').toString('base64');
      await this.command(`AUTH PLAIN ${token}`, [235]);
      return;
    }
    await this.command('AUTH LOGIN', [334]);
    await this.command(Buffer.from(String(user), 'utf8').toString('base64'), [334]);
    await this.command(Buffer.from(String(pass), 'utf8').toString('base64'), [235]);
  }

  async close() {
    if (!this.socket) return;
    try {
      await this.command('QUIT', [221, 250]);
    } catch { /* ignore close errors */ }
    try {
      this.socket.end?.();
      this.socket.destroy?.();
    } catch { /* ignore */ }
    this.socket = null;
  }
}

export class SmtpService {
  constructor({ empresasRepo = defaultEmpresasRepo, empresaRepo = defaultEmpresaRepo, connectFn = null, upgradeTlsFn = null } = {}) {
    this.empresasRepo = empresasRepo;
    this.empresaRepo = empresaRepo;
    this.connectFn = connectFn;
    this.upgradeTlsFn = upgradeTlsFn;
  }

  getRawConfig(empresaId = null) {
    const empId = Number(empresaId || getActiveEmpresaId() || 1);
    const row = this.empresasRepo.findById(empId) || (empId === 1 ? this.empresaRepo.findById(1) : null) || {};
    return {
      empresa_id: empId,
      smtp_enabled: Boolean(Number(row.smtp_enabled || 0)),
      smtp_host: String(row.smtp_host || '').trim(),
      smtp_port: Number(row.smtp_port || 587),
      smtp_secure: ['starttls', 'tls', 'none'].includes(row.smtp_secure) ? row.smtp_secure : 'starttls',
      smtp_user: String(row.smtp_user || '').trim(),
      smtp_pass: decryptSecret(String(row.smtp_pass || '')),
      smtp_from_name: String(row.smtp_from_name || row.nombre_fantasia || row.razon_social || 'Vagnora ERP').trim(),
      smtp_from_email: String(row.smtp_from_email || row.smtp_user || row.email || '').trim(),
    };
  }

  resolveConfig(override = null, empresaId = null) {
    const saved = this.getRawConfig(empresaId);
    if (!override) return saved;
    const rawPass = override.smtp_pass;
    const keepSavedPass = rawPass === undefined || rawPass === '' || String(rawPass).includes('••••');
    return {
      ...saved,
      ...override,
      smtp_enabled: override.smtp_enabled !== undefined ? Boolean(Number(override.smtp_enabled)) : saved.smtp_enabled,
      smtp_host: String(override.smtp_host ?? saved.smtp_host).trim(),
      smtp_port: Number(override.smtp_port ?? saved.smtp_port ?? 587),
      smtp_secure: ['starttls', 'tls', 'none'].includes(override.smtp_secure) ? override.smtp_secure : saved.smtp_secure,
      smtp_user: String(override.smtp_user ?? saved.smtp_user).trim(),
      smtp_pass: keepSavedPass ? saved.smtp_pass : String(rawPass),
      smtp_from_name: String(override.smtp_from_name ?? saved.smtp_from_name).trim(),
      smtp_from_email: String(override.smtp_from_email ?? saved.smtp_from_email).trim(),
    };
  }

  isConfigured(empresaId = null) {
    const cfg = this.getRawConfig(empresaId);
    return cfg.smtp_enabled && Boolean(cfg.smtp_host) && Boolean(cfg.smtp_from_email);
  }

  async testConnection(override = null, { testTo = '', empresaId = null } = {}) {
    const cfg = this.resolveConfig(override, empresaId);
    if (!cfg.smtp_host) throw new Error('Ingresá el servidor SMTP (host)');
    if (!cfg.smtp_port || cfg.smtp_port < 1 || cfg.smtp_port > 65535) throw new Error('Puerto SMTP inválido');

    const client = new SmtpProtocolClient({
      host: cfg.smtp_host,
      port: cfg.smtp_port,
      secure: cfg.smtp_secure,
      connectFn: this.connectFn,
      upgradeTlsFn: this.upgradeTlsFn,
    });

    try {
      const ehlo = await client.connect();
      await client.authenticate(cfg.smtp_user, cfg.smtp_pass, ehlo.lines);
      if (testTo) {
        const fromEmail = sanitizeAddress(cfg.smtp_from_email || cfg.smtp_user);
        const toList = [sanitizeAddress(testTo)];
        await client.command(`MAIL FROM:<${fromEmail}>`, [250]);
        await client.command(`RCPT TO:<${toList[0]}>`, [250, 251]);
        await client.command('DATA', [354]);
        const mime = buildMimeMessage({
          fromName: cfg.smtp_from_name,
          fromEmail,
          toList,
          subject: 'Prueba de conexión SMTP · Vagnora ERP',
          text: 'La configuración SMTP de Vagnora ERP funciona correctamente.',
          html: '<p>La configuración SMTP de <strong>Vagnora ERP</strong> funciona correctamente.</p>',
        });
        const resp = await client.command(`${dotStuff(mime)}\r\n.`, [250]);
        await client.close();
        return { ok: true, message: `Correo de prueba enviado (${resp.code})`, sent: true };
      }
      await client.close();
      return { ok: true, message: 'Conexión y autenticación SMTP exitosas', sent: false };
    } catch (err) {
      await client.close();
      throw err;
    }
  }

  async sendMail({ to, subject, text = '', html = '', attachments = [], configOverride = null, empresaId = null }) {
    const cfg = this.resolveConfig(configOverride, empresaId);
    if (!cfg.smtp_enabled && !configOverride) {
      throw new Error('El envío SMTP no está habilitado para esta empresa');
    }
    if (!cfg.smtp_host) throw new Error('Falta configurar el servidor SMTP (host)');

    const rawTo = Array.isArray(to) ? to : String(to || '').split(',');
    const toList = rawTo.map(s => sanitizeAddress(s));
    const fromEmail = sanitizeAddress(cfg.smtp_from_email || cfg.smtp_user);

    const client = new SmtpProtocolClient({
      host: cfg.smtp_host,
      port: cfg.smtp_port,
      secure: cfg.smtp_secure,
      connectFn: this.connectFn,
      upgradeTlsFn: this.upgradeTlsFn,
    });

    try {
      const ehlo = await client.connect();
      await client.authenticate(cfg.smtp_user, cfg.smtp_pass, ehlo.lines);
      await client.command(`MAIL FROM:<${fromEmail}>`, [250]);
      for (const rcpt of toList) {
        await client.command(`RCPT TO:<${rcpt}>`, [250, 251]);
      }
      await client.command('DATA', [354]);
      const mime = buildMimeMessage({
        fromName: cfg.smtp_from_name,
        fromEmail,
        toList,
        subject,
        text,
        html,
        attachments,
      });
      const resp = await client.command(`${dotStuff(mime)}\r\n.`, [250]);
      await client.close();
      return { ok: true, response: resp.message, to: toList };
    } catch (err) {
      await client.close();
      throw err;
    }
  }
}

export const defaultSmtpService = new SmtpService();
export const isSmtpConfigured = (...args) => defaultSmtpService.isConfigured(...args);
export const testSmtpConnection = (...args) => defaultSmtpService.testConnection(...args);
export const sendSmtpMail = (...args) => defaultSmtpService.sendMail(...args);
