import { ORIGENES_FICHAJE, TIPOS_FICHAJE } from '../../../core/stateMachine.js';
import { verifyPassword } from '../../base/services/authService.js';
import { featureEnabled } from '../../base/services/featureFlagsService.js';

function errorEstado(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function minutosDeHora(hhmm) {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Fichajes y control horario (admin, kiosco PIN y entrada automática al
 * login), extraído de NominaService. Autocontenido sobre empleadoRepo y
 * fichajeRepo del host.
 */
export class NominaFichajesService {
  constructor(host) {
    this.host = host;
    this.empleadoRepo = host.empleadoRepo;
    this.fichajeRepo = host.fichajeRepo;
  }

  estadoFichajes() {
    return { habilitado: featureEnabled('rrhh', 'fichajes') };
  }

  ficharEmpleado(empleadoId, b = {}, user = null) {
    const emp = this.empleadoRepo.findById(Number(empleadoId));
    if (!emp) return null;
    if (!this.estadoFichajes().habilitado) {
      throw new Error('El registro de fichajes está desactivado en la configuración de la empresa.');
    }
    if (Number(emp.activo) === 0 || String(emp.fecha_baja || '').trim()) {
      throw new Error('El empleado está dado de baja: no puede fichar.');
    }
    const tipo = String(b.tipo || TIPOS_FICHAJE.ENTRADA);
    if (!Object.values(TIPOS_FICHAJE).includes(tipo)) throw new Error(`Tipo de fichaje inválido: ${tipo}.`);
    const fechaHora = String(b.fecha_hora || new Date().toISOString()).slice(0, 19);
    const id = this.fichajeRepo.create({
      empleado_id: emp.id,
      tipo,
      fecha_hora: fechaHora,
      origen: Object.values(ORIGENES_FICHAJE).includes(b.origen) ? b.origen : ORIGENES_FICHAJE.ADMIN,
      notas: String(b.notas || '').trim(),
      creado_en: new Date().toISOString(),
    }, user);
    return this.fichajeRepo.findById(id);
  }

  /** Horas trabajadas por día desde pares entrada→salida menos pausas. */
  calcularHorasPorDia(fichajes = []) {
    const ordenados = [...fichajes].sort((a, b2) => String(a.fecha_hora).localeCompare(String(b2.fecha_hora)));
    const porDia = new Map();
    let entrada = null;
    let pausaInicio = null;
    const tocar = (dia) => {
      if (!porDia.has(dia)) porDia.set(dia, { fecha: dia, minutos_trabajados: 0, minutos_pausa: 0, abierto: false });
      return porDia.get(dia);
    };
    for (const f of ordenados) {
      const dia = String(f.fecha_hora || '').slice(0, 10);
      if (!dia) continue;
      const t = new Date(f.fecha_hora).getTime();
      if (f.tipo === 'entrada') { entrada = t; tocar(dia).abierto = true; }
      else if (f.tipo === 'pausa_inicio') { pausaInicio = t; }
      else if (f.tipo === 'pausa_fin' && pausaInicio !== null) {
        tocar(dia).minutos_pausa += Math.max(0, Math.round((t - pausaInicio) / 60000));
        pausaInicio = null;
      } else if (f.tipo === 'salida' && entrada !== null) {
        const filaDia = tocar(dia);
        filaDia.minutos_trabajados += Math.max(0, Math.round((t - entrada) / 60000)) - filaDia.minutos_pausa;
        filaDia.abierto = false;
        entrada = null;
      }
    }
    return [...porDia.values()].map((r) => ({
      ...r,
      minutos_trabajados: Math.max(0, r.minutos_trabajados),
      horas_trabajadas: Math.round((Math.max(0, r.minutos_trabajados) / 60) * 100) / 100,
    })).sort((a, b2) => a.fecha.localeCompare(b2.fecha));
  }

  listFichajesEmpleado(empleadoId, { desde = null, hasta = null } = {}) {
    const emp = this.empleadoRepo.findById(Number(empleadoId));
    if (!emp) return null;
    const qb = this.fichajeRepo.query().where('empleado_id', emp.id).orderBy('fecha_hora', 'ASC');
    if (desde) qb.where('fecha_hora', '>=', `${String(desde).slice(0, 10)}T00:00:00`);
    if (hasta) qb.where('fecha_hora', '<=', `${String(hasta).slice(0, 10)}T23:59:59`);
    const fichajes = qb.all();
    return { empleado_id: emp.id, fichajes, resumen: this.calcularHorasPorDia(fichajes) };
  }

  /** Busca un empleado activo por legajo o por CUIL (solo dígitos). */
  _buscarEmpleadoPorIdentificador(identificador) {
    const ident = String(identificador || '').trim();
    if (!ident) return null;
    const digitos = ident.replace(/\D/g, '');
    return this.empleadoRepo.query().all().find((e) => String(e.legajo || '').trim() === ident
      || (digitos && String(e.cuil || '').replace(/\D/g, '') === digitos)) || null;
  }

  /**
   * Fichaje de kiosco: valida legajo/CUIL + PIN (scrypt, sin usuario ERP)
   * y registra entrada/salida con origen kiosco reutilizando ficharEmpleado.
   */
  ficharConPinKiosco(b = {}) {
    const emp = this._buscarEmpleadoPorIdentificador(b.identificador);
    if (!emp) throw errorEstado('No se encontró un empleado con ese legajo o CUIL.', 401);
    if (Number(emp.activo) === 0 || String(emp.fecha_baja || '').trim()) {
      throw errorEstado('El empleado está dado de baja: no puede fichar.', 403);
    }
    if (!emp.pin_hash) throw errorEstado('El empleado no tiene PIN de fichaje configurado.', 401);
    if (!verifyPassword(String(b.pin || ''), emp.pin_hash)) {
      throw errorEstado('PIN incorrecto.', 401);
    }
    const tipo = String(b.tipo || TIPOS_FICHAJE.ENTRADA);
    return this.ficharEmpleado(emp.id, {
      tipo,
      fecha_hora: b.fecha_hora,
      origen: ORIGENES_FICHAJE.KIOSCO,
      notas: String(b.notas || '').trim(),
    }, null);
  }

  /**
   * Entrada automática al iniciar sesión (opt-in por empresa): ficha solo si
   * no hay una jornada abierta (entrada sin salida posterior, de cualquier
   * origen). Nunca bloquea el login: ante cualquier problema devuelve null.
   */
  ficharEntradaAutoLogin(empleadoId, user = null) {
    try {
      if (!this.estadoFichajes().habilitado) return null;
      const emp = this.empleadoRepo.findById(Number(empleadoId));
      if (!emp || Number(emp.activo) === 0 || String(emp.fecha_baja || '').trim()) return null;
      const fichajes = this.fichajeRepo.query().where('empleado_id', emp.id).orderBy('fecha_hora', 'ASC').all();
      let abierta = false;
      for (const f of fichajes) {
        if (f.tipo === TIPOS_FICHAJE.ENTRADA) abierta = true;
        else if (f.tipo === TIPOS_FICHAJE.SALIDA) abierta = false;
      }
      if (abierta) return null;
      return this.ficharEmpleado(emp.id, {
        tipo: TIPOS_FICHAJE.ENTRADA,
        origen: ORIGENES_FICHAJE.LOGIN,
        notas: 'Automática al iniciar sesión',
      }, user);
    } catch {
      return null;
    }
  }

  /** Reporte de control horario agrupado por empleado y día, con llegada tarde. */
  getControlHorarioPeriodo({ periodo = '', desde = null, hasta = null, empleado_id = null } = {}) {
    let d = desde ? String(desde).slice(0, 10) : null;
    let h = hasta ? String(hasta).slice(0, 10) : null;
    const per = String(periodo || '').trim();
    if (!d && /^\d{4}-\d{2}$/.test(per)) {
      d = `${per}-01`;
      const ultimo = new Date(Date.UTC(Number(per.slice(0, 4)), Number(per.slice(5, 7)), 0)).getUTCDate();
      h = `${per}-${String(ultimo).padStart(2, '0')}`;
    }
    const qb = this.fichajeRepo.query().orderBy('fecha_hora', 'ASC');
    if (d) qb.where('fecha_hora', '>=', `${d}T00:00:00`);
    if (h) qb.where('fecha_hora', '<=', `${h}T23:59:59`);
    if (empleado_id) qb.where('empleado_id', Number(empleado_id));
    const fichajes = qb.all();
    const porEmpleado = new Map();
    for (const f of fichajes) {
      if (!porEmpleado.has(Number(f.empleado_id))) porEmpleado.set(Number(f.empleado_id), []);
      porEmpleado.get(Number(f.empleado_id)).push(f);
    }
    const filas = [];
    for (const [empId, lista] of porEmpleado.entries()) {
      const emp = this.empleadoRepo.findById(empId);
      if (!emp) continue;
      const resumenPorDia = new Map(this.calcularHorasPorDia(lista).map((r) => [r.fecha, r]));
      const entradasPorDia = new Map();
      const salidasPorDia = new Map();
      for (const f of lista) {
        const dia = String(f.fecha_hora || '').slice(0, 10);
        if (f.tipo === TIPOS_FICHAJE.ENTRADA && !entradasPorDia.has(dia)) entradasPorDia.set(dia, f.fecha_hora);
        if (f.tipo === TIPOS_FICHAJE.SALIDA) salidasPorDia.set(dia, f.fecha_hora);
      }
      const limiteMin = minutosDeHora(emp.hora_entrada_esperada);
      const tolerancia = Math.max(0, Number(emp.tolerancia_minutos ?? 10) || 0);
      for (const [fecha, resumen] of resumenPorDia.entries()) {
        const primeraEntrada = entradasPorDia.get(fecha) || '';
        const minutosEntrada = minutosDeHora(String(primeraEntrada).slice(11, 16));
        const minutosTarde = (limiteMin !== null && minutosEntrada !== null)
          ? Math.max(0, minutosEntrada - limiteMin - tolerancia)
          : 0;
        filas.push({
          empleado_id: emp.id,
          legajo: emp.legajo || '',
          empleado_nombre: `${emp.apellido || ''} ${emp.nombre || ''}`.trim(),
          fecha,
          primera_entrada: primeraEntrada ? String(primeraEntrada).slice(11, 16) : '',
          ultima_salida: salidasPorDia.has(fecha) ? String(salidasPorDia.get(fecha)).slice(11, 16) : '',
          minutos_pausa: resumen.minutos_pausa || 0,
          minutos_trabajados: resumen.minutos_trabajados || 0,
          horas_trabajadas: resumen.horas_trabajadas || 0,
          minutos_tarde: minutosTarde,
          llegada_tarde: minutosTarde > 0,
        });
      }
    }
    filas.sort((a, b2) => a.empleado_nombre.localeCompare(b2.empleado_nombre) || a.fecha.localeCompare(b2.fecha));
    return {
      desde: d || '', hasta: h || '', periodo: per,
      filas,
      totales: {
        dias: filas.length,
        minutos_tardanza: filas.reduce((s, f) => s + f.minutos_tarde, 0),
        llegadas_tarde: filas.filter((f) => f.llegada_tarde).length,
        horas_trabajadas: Math.round(filas.reduce((s, f) => s + Number(f.horas_trabajadas || 0), 0) * 100) / 100,
      },
    };
  }
}
