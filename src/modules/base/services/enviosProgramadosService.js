import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { ESTADOS_CHEQUE, ESTADOS_TAREA, ESTADOS_VENTA, FRECUENCIAS_FLUJO, ORIGENES_CHEQUE } from '../../../core/stateMachine.js';
import { defaultMailService } from './mailService.js';
import { defaultReportesBiService } from './reportesBiService.js';

/**
 * Envíos programados (§21): tableros, reportes guardados y el resumen del
 * dueño por correo, en horario y frecuencia elegidos por empresa. Cada
 * envío queda registrado como correo más vía `MailService.enviarMail`
 * (con su registro de envío y reintentos propios); si el correo no está
 * configurado, el intento degrada con el mensaje legible de siempre y
 * queda asentado en `ultimo_estado`/`ultimo_detalle` sin romper la cola.
 * La corrida la hace la cola `envios_programados` del worker.
 */

const TIPOS = new Set(['tablero', 'reporte', 'resumen_dueno', 'proyecto']);
const FRECUENCIAS = new Set(['diaria', 'semanal', 'mensual']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FILAS_HTML = 100;

function escHtml(valor) {
  return String(valor ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function fmtM(n) {
  return `$ ${Number(n || 0).toLocaleString('es-AR')}`;
}

function isoDia(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseDestinatarios(raw) {
  let lista = [];
  if (Array.isArray(raw)) lista = raw;
  else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw || '[]');
      lista = Array.isArray(parsed) ? parsed : String(raw).split(/[;,\s]+/);
    } catch {
      lista = String(raw).split(/[;,\s]+/);
    }
  }
  return [...new Set(lista.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
}

function tablaHtml(columnas, filas, maxFilas = MAX_FILAS_HTML) {
  if (!columnas?.length) return '<p>Sin resultados.</p>';
  const head = columnas.map((c) => `<th style="text-align:left;border-bottom:1px solid #ccc;padding:4px 8px">${escHtml(c.label || c.campo)}</th>`).join('');
  const body = (filas || []).slice(0, maxFilas)
    .map((f) => `<tr>${columnas.map((c) => `<td style="border-bottom:1px solid #eee;padding:4px 8px">${escHtml(f[c.campo] ?? '—')}</td>`).join('')}</tr>`)
    .join('');
  return `<table style="border-collapse:collapse;width:100%;font-size:13px;margin:8px 0 16px"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function csvDe(columnas, filas) {
  const celda = (v) => `"${String(v ?? '').replaceAll('"', '""').replaceAll('\n', ' ')}"`;
  const lineas = [
    (columnas || []).map((c) => celda(c.label || c.campo)).join(';'),
    ...(filas || []).map((f) => (columnas || []).map((c) => celda(f[c.campo])).join(';')),
  ];
  return `\uFEFF${lineas.join('\r\n')}`;
}

export class EnviosProgramadosService {
  constructor(deps = {}) {
    this.envioRepo = deps.envioRepo || new BaseRepository({ model: MODELS.envios_programados });
    this.reportesBi = deps.reportesBiService || defaultReportesBiService;
    this.mailService = deps.mailService || defaultMailService;
    this.ventaRepo = deps.ventaRepo || new BaseRepository({ model: MODELS.ventas });
    this.compraRepo = deps.compraRepo || new BaseRepository({ model: MODELS.compras });
    this.chequeRepo = deps.chequeRepo || new BaseRepository({ model: MODELS.cheques });
    this.productoRepo = deps.productoRepo || new BaseRepository({ model: MODELS.productos });
    this.cuentaRepo = deps.cuentaRepo || new BaseRepository({ model: MODELS.cuentas });
    this.proyectoRepo = deps.proyectoRepo || new BaseRepository({ model: MODELS.proyectos });
    this.tareaRepo = deps.tareaRepo || new BaseRepository({ model: MODELS.tareas });
  }

  _normalizar(b = {}, { parcial = false } = {}) {
    const actual = b._actual || {};
    const nombre = String(b.nombre ?? actual.nombre ?? '').trim();
    if (!nombre && !parcial) throw new Error('El envío necesita un nombre.');
    const tipo = String(b.tipo ?? actual.tipo ?? 'resumen_dueno').trim();
    if (!TIPOS.has(tipo)) throw new Error(`Tipo de envío no soportado: ${tipo || '(vacío)'}.`);
    const referenciaId = b.referencia_id !== undefined && b.referencia_id !== null && b.referencia_id !== ''
      ? Math.trunc(Number(b.referencia_id))
      : (actual.referencia_id ?? null);
    if ((tipo === 'tablero' || tipo === 'reporte')) {
      if (!referenciaId) throw new Error('Elegí el tablero o reporte a enviar.');
      const existe = tipo === 'tablero'
        ? this.reportesBi.tableroRepo.findById(referenciaId)
        : this.reportesBi.definicionRepo.findById(referenciaId);
      if (!existe) throw new Error(`El ${tipo === 'tablero' ? 'tablero' : 'reporte'} #${referenciaId} no existe.`);
    }
    if (tipo === 'proyecto') {
      if (!referenciaId) throw new Error('Elegí el proyecto del resumen.');
      if (!this.proyectoRepo.findById(referenciaId)) throw new Error(`El proyecto #${referenciaId} no existe.`);
    }
    const frecuencia = String(b.frecuencia ?? actual.frecuencia ?? 'diaria').trim();
    if (!FRECUENCIAS.has(frecuencia)) throw new Error(`Frecuencia no soportada: ${frecuencia || '(vacía)'}.`);
    const hora = String(b.hora ?? actual.hora ?? '08:00').trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) throw new Error('La hora debe tener formato HH:MM (24 h).');
    const diaSemana = Math.min(7, Math.max(1, Math.trunc(Number(b.dia_semana ?? actual.dia_semana ?? 1) || 1)));
    const diaMes = Math.min(28, Math.max(1, Math.trunc(Number(b.dia_mes ?? actual.dia_mes ?? 1) || 1)));
    const destinatarios = parseDestinatarios(b.destinatarios ?? b.destinatarios_json ?? actual.destinatarios_json);
    if (!destinatarios.length) throw new Error('Indicá al menos un destinatario (email).');
    const invalidos = destinatarios.filter((e) => !EMAIL_RE.test(e));
    if (invalidos.length) throw new Error(`Destinatarios no válidos: ${invalidos.join(', ')}.`);
    return {
      nombre,
      tipo,
      referencia_id: tipo === 'resumen_dueno' ? null : referenciaId,
      frecuencia,
      dia_semana: diaSemana,
      dia_mes: diaMes,
      hora,
      destinatarios_json: JSON.stringify(destinatarios),
      activo: b.activo !== undefined ? (b.activo ? 1 : 0) : (actual.activo !== undefined ? Number(actual.activo) : 1),
    };
  }

  listarEnvios() {
    return this.envioRepo.query().where('activo', 1).orderBy('id', 'DESC').all()
      .map((r) => ({ ...r, destinatarios: parseDestinatarios(r.destinatarios_json) }));
  }

  crearEnvio(b = {}, user = null) {
    const payload = this._normalizar(b || {});
    const id = this.envioRepo.create(payload, user);
    return this.envioRepo.findById(id);
  }

  actualizarEnvio(id, b = {}, user = null) {
    const actual = this.envioRepo.findById(Number(id));
    if (!actual) return null;
    const payload = this._normalizar({ ...(b || {}), _actual: actual }, { parcial: true });
    this.envioRepo.update(Number(id), payload, user);
    return this.envioRepo.findById(Number(id));
  }

  eliminarEnvio(id, user = null) {
    const fila = this.envioRepo.findById(Number(id));
    if (!fila) return false;
    if (Number(fila.activo) === 0) return true;
    this.envioRepo.update(Number(id), { activo: 0 }, user);
    return true;
  }

  /** ¿Corresponde enviar este envío en el momento `ahora`? (una vez por slot). */
  esDebido(fila, ahora = new Date()) {
    if (!fila || Number(fila.activo) === 0) return false;
    const [h, m] = String(fila.hora || '08:00').split(':').map(Number);
    const slot = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), h || 0, m || 0, 0);
    if (ahora < slot) return false;
    if (fila.frecuencia === FRECUENCIAS_FLUJO.SEMANAL) {
      const jsDay = ahora.getDay(); // 0 dom … 6 sáb
      const esperado = Number(fila.dia_semana || 1) % 7; // 1 lun … 7 dom
      if (jsDay !== esperado) return false;
    } else if (fila.frecuencia === FRECUENCIAS_FLUJO.MENSUAL) {
      const diasMes = new Date(ahora.getFullYear(), ahora.getMonth() + 1, 0).getDate();
      if (ahora.getDate() !== Math.min(Number(fila.dia_mes || 1), diasMes)) return false;
    }
    if (fila.ultimo_envio_at) {
      const ultimo = new Date(fila.ultimo_envio_at);
      if (!Number.isNaN(ultimo.getTime()) && ultimo >= slot) return false;
    }
    return true;
  }

  _resumenDueno(ahora) {
    const hoyStr = isoDia(ahora);
    const desde7 = new Date(ahora); desde7.setDate(desde7.getDate() - 6);
    const desde7Str = isoDia(desde7);
    const hasta7 = new Date(ahora); hasta7.setDate(hasta7.getDate() + 7);
    const hasta7Str = isoDia(hasta7);
    const confirmadas = (v) => ['Confirmada', 'Entregada'].includes(String(v.estado || ''));

    const ventasTodas = this.ventaRepo.query().whereBetween('fecha', [desde7Str, hoyStr]).all().filter(confirmadas);
    const ventasHoy = ventasTodas.filter((v) => String(v.fecha).slice(0, 10) === hoyStr);
    const compras7 = this.compraRepo.query().whereBetween('fecha', [desde7Str, hoyStr]).all()
      .filter((c) => String(c.estado || '') === 'Confirmado');
    const cuentas = this.cuentaRepo.query().where('activa', 1).all();
    const saldoCaja = cuentas.reduce((a, c) => a + Number(c.saldo_actual || 0), 0);
    const cheques = this.chequeRepo.query()
      .where('origen', ORIGENES_CHEQUE.TERCEROS).where('estado', ESTADOS_CHEQUE.EN_CARTERA)
      .whereBetween('fecha_pago', [hoyStr, hasta7Str])
      .orderBy('fecha_pago', 'ASC').limit(10).all();
    const stockCritico = this.productoRepo.query().where('activo', 1).limit(2000).all()
      .filter((p) => Number(p.stock_minimo || 0) > 0 && Number(p.stock || 0) <= Number(p.stock_minimo || 0))
      .slice(0, 10);
    const porEntregar = this.ventaRepo.query().where('estado', ESTADOS_VENTA.CONFIRMADA).limit(1000).all();

    const suma = (filas) => filas.reduce((a, v) => a + Number(v.total || 0), 0);
    const linea = (titulo, detalle) => `<li><strong>${escHtml(titulo)}:</strong> ${escHtml(detalle)}</li>`;
    const html = [
      '<h2>Resumen del dueño</h2>',
      '<ul>',
      linea('Ventas de hoy', `${ventasHoy.length} comprobantes por ${fmtM(suma(ventasHoy))}`),
      linea('Ventas últimos 7 días', `${ventasTodas.length} comprobantes por ${fmtM(suma(ventasTodas))}`),
      linea('Compras últimos 7 días', `${compras7.length} comprobantes por ${fmtM(suma(compras7))}`),
      linea('Caja y bancos', `${fmtM(saldoCaja)} en ${cuentas.length} cuenta(s)`),
      linea('Cheques de terceros por vencer (7 días)', `${cheques.length} por ${fmtM(cheques.reduce((a, c) => a + Number(c.monto || 0), 0))}`),
      linea('Stock crítico', `${stockCritico.length} producto(s) en o bajo el mínimo`),
      linea('Ventas confirmadas por entregar', `${porEntregar.length} por ${fmtM(suma(porEntregar))}`),
      '</ul>',
      cheques.length
        ? `<h3>Cheques próximos a vencer</h3><ul>${cheques.map((c) => `<li>${escHtml(c.fecha_pago)} — N° ${escHtml(c.numero)}: ${escHtml(fmtM(c.monto))}</li>`).join('')}</ul>`
        : '',
      stockCritico.length
        ? `<h3>Productos en mínimo</h3><ul>${stockCritico.map((p) => `<li>${escHtml(p.nombre)} (${escHtml(p.sku || '')}): ${Number(p.stock || 0).toLocaleString('es-AR')} / mínimo ${Number(p.stock_minimo || 0).toLocaleString('es-AR')}</li>`).join('')}</ul>`
        : '',
    ].join('\n');

    const texto = [
      'Resumen del dueño',
      `Ventas de hoy: ${ventasHoy.length} comprobantes por ${fmtM(suma(ventasHoy))}`,
      `Ventas últimos 7 días: ${ventasTodas.length} comprobantes por ${fmtM(suma(ventasTodas))}`,
      `Compras últimos 7 días: ${compras7.length} comprobantes por ${fmtM(suma(compras7))}`,
      `Caja y bancos: ${fmtM(saldoCaja)} en ${cuentas.length} cuenta(s)`,
      `Cheques de terceros por vencer (7 días): ${cheques.length} por ${fmtM(cheques.reduce((a, c) => a + Number(c.monto || 0), 0))}`,
      `Stock crítico: ${stockCritico.length} producto(s) en o bajo el mínimo`,
      `Ventas confirmadas por entregar: ${porEntregar.length} por ${fmtM(suma(porEntregar))}`,
      ...cheques.map((c) => `- Cheque ${c.fecha_pago} N° ${c.numero}: ${fmtM(c.monto)}`),
      ...stockCritico.map((p) => `- ${p.nombre}: ${Number(p.stock || 0).toLocaleString('es-AR')} / mínimo ${Number(p.stock_minimo || 0).toLocaleString('es-AR')}`),
    ].join('\n');

    return {
      asunto: `Resumen del dueño — ${hoyStr}`,
      html,
      texto,
      adjuntos: [],
    };
  }

  /** Resumen automático por proyecto (§36.4): avance, próximos vencimientos y presupuesto vs. real. */
  async _resumenProyecto(fila, ahora) {
    const pry = this.proyectoRepo.findById(Number(fila.referencia_id));
    if (!pry) throw new Error('El proyecto del resumen ya no existe.');
    const hoyStr = isoDia(ahora);
    const limite30 = new Date(ahora); limite30.setDate(limite30.getDate() + 30);
    const limite30Str = isoDia(limite30);
    const tareas = this.tareaRepo.query().where('proyecto_id', pry.id).limit(10000).all();
    const abiertas = tareas.filter((t) => !['Completada', 'Cancelada'].includes(String(t.estado || '')));
    const completadas = tareas.filter((t) => t.estado === ESTADOS_TAREA.COMPLETADA).length;
    const avancePct = tareas.length ? Math.round((completadas / tareas.length) * 100) : 0;
    const proximos = abiertas
      .filter((t) => t.fecha_vencimiento && String(t.fecha_vencimiento).slice(0, 10) <= limite30Str)
      .sort((a, b) => String(a.fecha_vencimiento).localeCompare(String(b.fecha_vencimiento)))
      .slice(0, 15);
    let presupuestoTxt = '';
    try {
      const { defaultProyectoService } = await import('../../proyectos/services/proyectoService.js');
      const res = defaultProyectoService.resumenPresupuestoProyecto(pry.id);
      if (res) presupuestoTxt = `Presupuesto: ${fmtM(res.presupuestado)} | Real: ${fmtM(res.real)} | Desviación: ${res.desviacion_pct}%`;
    } catch { /* el resumen sale igual sin el bloque de presupuesto */ }
    const lineasHtml = proximos.map((t) => `<li>${escHtml(t.fecha_vencimiento)} — ${escHtml(t.titulo)}</li>`).join('');
    return {
      asunto: `Proyecto ${pry.nombre} — avance ${avancePct}%`,
      html: `<h2>Proyecto ${escHtml(pry.nombre)}</h2>`
        + `<p>Estado: <strong>${escHtml(pry.estado || '—')}</strong> · Avance: <strong>${avancePct}%</strong> (${completadas}/${tareas.length} tareas completadas)</p>`
        + (presupuestoTxt ? `<p>${escHtml(presupuestoTxt)}</p>` : '')
        + `<h3>Próximos vencimientos (30 días)</h3>${proximos.length ? `<ul>${lineasHtml}</ul>` : '<p>Sin vencimientos próximos.</p>'}`,
      texto: [
        `Proyecto ${pry.nombre} (${pry.estado || '—'}) — avance ${avancePct}% (${completadas}/${tareas.length})`,
        presupuestoTxt,
        'Próximos vencimientos:',
        ...proximos.map((t) => `- ${t.fecha_vencimiento} ${t.titulo}`),
      ].filter(Boolean).join('\n'),
      adjuntos: [],
    };
  }

  /** Arma asunto/cuerpo/adjuntos según el tipo del envío. */
  async _contenido(fila, ahora) {
    if (fila.tipo === 'resumen_dueno') return this._resumenDueno(ahora);
    if (fila.tipo === 'proyecto') return this._resumenProyecto(fila, ahora);

    if (fila.tipo === 'reporte') {
      const def = this.reportesBi.definicionRepo.findById(Number(fila.referencia_id));
      if (!def) throw new Error('El reporte guardado ya no existe.');
      const resultado = this.reportesBi.ejecutarDefinicion(Number(fila.referencia_id), null);
      const titulo = def.nombre || 'Reporte';
      const adjuntos = [{
        nombre: 'reporte.csv',
        mime_type: 'text/csv',
        data_base64: Buffer.from(csvDe(resultado.columnas, resultado.filas), 'utf8').toString('base64'),
      }];
      try {
        const pdf = await this.reportesBi.generarPdfReporte({ titulo, resultado });
        adjuntos.push({
          nombre: pdf.filename,
          mime_type: 'application/pdf',
          data_base64: Buffer.from(pdf.buffer).toString('base64'),
        });
      } catch { /* el PDF es un extra: el CSV y el cuerpo ya salen */ }
      return {
        asunto: `${titulo} — ${isoDia(ahora)}`,
        html: `<h2>${escHtml(titulo)}</h2><p>${resultado.filas.length} fila(s). Van también el CSV y el PDF con el detalle completo.</p>${tablaHtml(resultado.columnas, resultado.filas)}`,
        texto: `${titulo}: ${resultado.filas.length} fila(s). El detalle va en los adjuntos (CSV y PDF).`,
        adjuntos,
      };
    }

    if (fila.tipo === 'tablero') {
      const ej = this.reportesBi.ejecutarTablero(Number(fila.referencia_id), null);
      if (!ej) throw new Error('El tablero ya no existe.');
      const titulo = ej.tablero?.nombre || 'Tablero';
      const seccionesPdf = [];
      const partesHtml = [`<h2>${escHtml(titulo)}</h2>`];
      const lineasTexto = [titulo];
      for (const w of ej.widgets || []) {
        if (w.error) {
          partesHtml.push(`<h3>${escHtml(w.titulo)}</h3><p>No se pudo cargar: ${escHtml(w.error)}</p>`);
          lineasTexto.push(`${w.titulo}: no se pudo cargar (${w.error})`);
          continue;
        }
        if (w.tipo === 'kpi') {
          partesHtml.push(`<h3>${escHtml(w.titulo)}</h3><p><strong>${escHtml(w.valor ?? '—')}</strong></p>`);
          lineasTexto.push(`${w.titulo}: ${w.valor ?? '—'}`);
          seccionesPdf.push({ titulo: w.titulo, columnas: [{ campo: 'valor', label: 'Valor' }], filas: [{ valor: w.valor }] });
        } else {
          partesHtml.push(`<h3>${escHtml(w.titulo)}</h3>${tablaHtml(w.columnas, w.filas, 30)}`);
          lineasTexto.push(`${w.titulo}: ${w.total ?? (w.filas || []).length} fila(s) (detalle en el cuerpo/PDF).`);
          seccionesPdf.push({ titulo: w.titulo, columnas: w.columnas || [], filas: w.filas || [] });
        }
      }
      const adjuntos = [];
      try {
        const pdf = await this.reportesBi.generarPdfSecciones({ titulo, secciones: seccionesPdf });
        adjuntos.push({
          nombre: pdf.filename,
          mime_type: 'application/pdf',
          data_base64: Buffer.from(pdf.buffer).toString('base64'),
        });
      } catch { /* el PDF es un extra */ }
      return {
        asunto: `${titulo} — ${isoDia(ahora)}`,
        html: partesHtml.join('\n'),
        texto: lineasTexto.join('\n'),
        adjuntos,
      };
    }

    throw new Error(`Tipo de envío no soportado: ${fila.tipo}.`);
  }

  /** Envía un envío programado ahora (manual o por cola) y asienta el resultado. */
  async enviarEnvio(id, { ahora = new Date() } = {}) {
    const fila = this.envioRepo.findById(Number(id));
    if (!fila) return null;
    const destinatarios = parseDestinatarios(fila.destinatarios_json);
    let estado = 'fallido';
    let detalle = '';
    let enviados = 0;
    try {
      const contenido = await this._contenido(fila, ahora);
      const asuntoBase = this._conPrefijoAsunto(fila, contenido.asunto);
      for (const email of destinatarios) {
        try {
          await this.mailService.enviarMail({
            destinatario_email: email,
            asunto: asuntoBase,
            cuerpo_html: contenido.html,
            cuerpo_texto: contenido.texto,
            adjuntos: contenido.adjuntos,
          }, null);
          enviados += 1;
        } catch (err) {
          detalle = String(err?.message || err);
        }
      }
      if (enviados > 0 && enviados === destinatarios.length) {
        estado = 'enviado';
        detalle = `${enviados} destinatario(s)`;
      } else if (enviados > 0) {
        estado = 'parcial';
        detalle = `${enviados}/${destinatarios.length} destinatarios. Último error: ${detalle}`;
      } else if (!detalle) {
        detalle = 'Sin destinatarios.';
      }
    } catch (err) {
      estado = 'fallido';
      detalle = String(err?.message || err);
    }
    this.envioRepo.update(fila.id, {
      ultimo_envio_at: ahora.toISOString(),
      ultimo_estado: estado,
      ultimo_detalle: String(detalle || '').slice(0, 500),
    });
    return { id: fila.id, estado, detalle, enviados, fallidos: destinatarios.length - enviados };
  }

  _conPrefijoAsunto(fila, asunto) {
    const nombre = String(fila.nombre || '').trim();
    return nombre && !String(asunto).startsWith(nombre) ? `${nombre} — ${asunto}` : String(asunto);
  }

  /** Cola del worker: procesa los envíos que vencen en este ciclo. */
  async procesarEnviosProgramados({ ahora = new Date() } = {}) {
    const filas = this.envioRepo.query().where('activo', 1).orderBy('id', 'ASC').all()
      .filter((f) => this.esDebido(f, ahora));
    let enviados = 0;
    let fallidos = 0;
    for (const fila of filas) {
      try {
        const r = await this.enviarEnvio(fila.id, { ahora });
        if (r?.estado === 'enviado' || r?.estado === 'parcial') enviados += 1;
        else fallidos += 1;
      } catch {
        fallidos += 1;
      }
    }
    return { procesados: filas.length, enviados, fallidos };
  }
}

export const defaultEnviosProgramadosService = new EnviosProgramadosService();

export const listarEnvios = (...args) => defaultEnviosProgramadosService.listarEnvios(...args);
export const crearEnvio = (...args) => defaultEnviosProgramadosService.crearEnvio(...args);
export const actualizarEnvio = (...args) => defaultEnviosProgramadosService.actualizarEnvio(...args);
export const eliminarEnvio = (...args) => defaultEnviosProgramadosService.eliminarEnvio(...args);
export const procesarEnviosProgramados = (...args) => defaultEnviosProgramadosService.procesarEnviosProgramados(...args);
