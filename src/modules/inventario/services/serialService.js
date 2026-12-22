import { BaseRepository } from '../../../core/BaseRepository.js';
import { MODELS } from '../../../db/models.js';
import { TIPOS_OPERACION_STOCK, CLASES_DOCUMENTO, REFERENCIAS_TIPO } from '../../../core/stateMachine.js';
import { convertUnitFromDb } from '../../base/services/configService.js';

const serialRepo = new BaseRepository({ model: MODELS.stock_seriales });
const ventaLineaSerialRepo = new BaseRepository({ model: MODELS.venta_linea_seriales });
const opLineaRepo = new BaseRepository({ model: MODELS.operacion_stock_lineas });
const productoRepo = new BaseRepository({ model: MODELS.productos });
const ventaRepo = new BaseRepository({ model: MODELS.ventas });
const ventaLineaRepo = new BaseRepository({ model: MODELS.venta_lineas });
const loteRepo = new BaseRepository({ model: MODELS.lotes });

export function parseCodigosSeriales(linea = {}) {
  const crudos = [];
  const fuente = linea.seriales ?? linea.seriales_json ?? linea.seriales_texto ?? '';
  if (Array.isArray(fuente)) crudos.push(...fuente);
  else if (typeof fuente === 'string' && fuente.trim()) {
    const txt = fuente.trim();
    if (txt.startsWith('[')) {
      try {
        const parsed = JSON.parse(txt);
        if (Array.isArray(parsed)) crudos.push(...parsed);
        else crudos.push(txt);
      } catch { crudos.push(txt); }
    } else crudos.push(txt);
  }
  const vistos = new Set();
  const salida = [];
  for (const c of crudos.flatMap(x => String(x ?? '').split(/[\n,;]+/))) {
    const cod = String(c || '').trim().toUpperCase();
    if (!cod) continue;
    if (vistos.has(cod)) throw new Error(`Serie duplicada en la línea: ${cod}`);
    vistos.add(cod);
    salida.push(cod);
  }
  return salida;
}

function infoProductoSerial(productoId) {
  return productoRepo.query('p')
    .select('p.id, p.nombre, pt.udm, pt.requiere_serial, pt.garantia_meses')
    .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .where('p.id', Number(productoId))
    .get() || null;
}

function cantidadBaseEntera(linea, prod) {
  const base = Number(convertUnitFromDb(linea.cantidad, linea.udm || prod.udm, prod.udm).toFixed(4));
  if (!Number.isFinite(base) || Math.abs(base - Math.round(base)) > 0.001) {
    throw new Error(`La cantidad de "${prod.nombre}" en unidad base debe ser un número entero de unidades para cargar series (base ${base}).`);
  }
  return Math.round(base);
}

function esAjusteEgreso(op, linea) {
  if (op.tipo !== TIPOS_OPERACION_STOCK.AJUSTE) return false;
  const dir = String(linea.direccion || '').trim().toLowerCase();
  return dir === 'egreso' || dir === 'salida' || dir === '-' || dir === '-1';
}

function esAjusteIngreso(op, linea) {
  return op.tipo === TIPOS_OPERACION_STOCK.AJUSTE && !esAjusteEgreso(op, linea);
}

export class SerialService {
  constructor(deps = {}) {
    this.serialRepo = deps.serialRepo || serialRepo;
    this.ventaLineaSerialRepo = deps.ventaLineaSerialRepo || ventaLineaSerialRepo;
    this.opLineaRepo = deps.opLineaRepo || opLineaRepo;
    this.productoRepo = deps.productoRepo || productoRepo;
    this.ventaRepo = deps.ventaRepo || ventaRepo;
    this.ventaLineaRepo = deps.ventaLineaRepo || ventaLineaRepo;
    this.loteRepo = deps.loteRepo || loteRepo;
  }

  requiereSerial(productoId) {
    const prod = infoProductoSerial(productoId);
    return Boolean(prod && Number(prod.requiere_serial) === 1);
  }

  _filaPorCodigo(productoId, codigo) {
    return this.serialRepo.query()
      .where('producto_id', Number(productoId))
      .where('codigo', codigo)
      .get() || null;
  }

  _persistirCodigosEnLinea(linea, codigos) {
    linea.seriales = codigos;
    linea.seriales_json = JSON.stringify(codigos);
    if (linea.id) {
      try { this.opLineaRepo.update(linea.id, { seriales_json: JSON.stringify(codigos) }); } catch { /* línea sin persistir aún */ }
    }
  }

  _resolverVentaLineaId({ op, linea, poolPorProducto }) {
    if (op.referencia_tipo !== REFERENCIAS_TIPO.VENTA || !op.referencia_id) return null;
    const clave = Number(linea.producto_id);
    if (!poolPorProducto.has(clave)) {
      const filas = this.ventaLineaRepo.query()
        .select('id', 'producto_id')
        .where('venta_id', Number(op.referencia_id))
        .orderBy('id', 'ASC')
        .all();
      const porProd = new Map();
      for (const f of filas) {
        if (!porProd.has(Number(f.producto_id))) porProd.set(Number(f.producto_id), []);
        porProd.get(Number(f.producto_id)).push(f.id);
      }
      for (const [k, v] of porProd) poolPorProducto.set(k, v);
    }
    const cola = poolPorProducto.get(clave) || [];
    return cola.length ? cola.shift() : null;
  }

  aplicarConfirmacionOperacion({ op, lineas, ubicacionIngreso = null, ubicacionEgreso = null } = {}) {
    const poolPorProducto = new Map();
    for (const linea of lineas || []) {
      const prod = infoProductoSerial(linea.producto_id);
      if (!prod || Number(prod.requiere_serial) !== 1) continue;
      const qty = cantidadBaseEntera(linea, prod);
      let codigos = parseCodigosSeriales(linea);

      const esIngreso = op.tipo === TIPOS_OPERACION_STOCK.RECEPCION
        || op.tipo === TIPOS_OPERACION_STOCK.RECEPCION_COMPRA
        || esAjusteIngreso(op, linea);
      const esEntrega = op.tipo === TIPOS_OPERACION_STOCK.ENTREGA;
      const esMovimientoInterno = op.tipo === TIPOS_OPERACION_STOCK.TRASLADO
        || op.tipo === TIPOS_OPERACION_STOCK.REMITO_TALLER
        || esAjusteEgreso(op, linea);

      // Devolución por NC: las series salen de la venta origen, sin carga manual.
      const esDevolucionNc = esIngreso
        && op.referencia_tipo === REFERENCIAS_TIPO.VENTA
        && op.referencia_id
        && (() => {
          const vta = this.ventaRepo.findById(Number(op.referencia_id));
          return vta && vta.clase_documento === CLASES_DOCUMENTO.NOTA_CREDITO;
        })();
      if (esDevolucionNc && !codigos.length) {
        const ncVenta = this.ventaRepo.findById(Number(op.referencia_id));
        const origenId = ncVenta?.comprobante_origen_id ? Number(ncVenta.comprobante_origen_id) : null;
        if (origenId) {
          const links = this.ventaLineaSerialRepo.query('vls')
            .select('ss.codigo AS codigo, ss.producto_id AS producto_id')
            .innerJoin('stock_seriales', 'ss', 'ss.id', 'vls.serial_id')
            .where('vls.venta_id', origenId)
            .where('ss.producto_id', Number(linea.producto_id))
            .where('ss.estado', 'vendido')
            .orderBy('vls.id', 'ASC')
            .all();
          codigos = links.slice(0, qty).map(l => String(l.codigo || '').trim().toUpperCase()).filter(Boolean);
        }
      }

      if (!codigos.length || codigos.length !== qty) {
        const accion = esIngreso ? 'recepcionar' : 'confirmar la salida de';
        throw new Error(`El producto "${prod.nombre}" requiere series: cargá ${qty} serie(s) para ${accion} esta línea (llegaron ${codigos.length}).`);
      }

      if (esIngreso && !esDevolucionNc) {
        for (const codigo of codigos) {
          const existente = this._filaPorCodigo(linea.producto_id, codigo);
          if (existente) {
            throw new Error(`La serie ${codigo} del producto "${prod.nombre}" ya existe (estado ${existente.estado}). Cada serie ingresa una sola vez.`);
          }
          // Sin fecha manual, el plazo de la plantilla completa la garantía sola.
          let garantiaHasta = String(linea.garantia_hasta || '').trim().slice(0, 10);
          if (!garantiaHasta && Number(prod?.garantia_meses || 0) > 0) {
            const base = new Date(`${String(op.fecha || new Date().toISOString()).slice(0, 10)}T00:00:00Z`);
            if (!Number.isNaN(base.getTime())) {
              base.setUTCMonth(base.getUTCMonth() + Number(prod.garantia_meses));
              garantiaHasta = base.toISOString().slice(0, 10);
            }
          }
          this.serialRepo.create({
            producto_id: Number(linea.producto_id),
            lote_id: linea.lote_id ? Number(linea.lote_id) : null,
            codigo,
            estado: 'en_stock',
            ubicacion_id: ubicacionIngreso ? Number(ubicacionIngreso) : null,
            costo_unitario: Math.max(0, Number(linea.costo_unitario || 0)),
            garantia_hasta: garantiaHasta,
            operacion_ingreso_id: op.id ? Number(op.id) : null,
          });
        }
      } else if (esIngreso && esDevolucionNc) {
        for (const codigo of codigos) {
          const fila = this._filaPorCodigo(linea.producto_id, codigo);
          if (!fila) throw new Error(`La serie ${codigo} devuelta no tiene venta origen registrada.`);
          if (fila.estado !== 'vendido') throw new Error(`La serie ${codigo} devuelta no está vendida (estado ${fila.estado}).`);
          this.serialRepo.update(fila.id, {
            estado: 'devuelto',
            ubicacion_id: ubicacionIngreso ? Number(ubicacionIngreso) : null,
          });
        }
      } else if (esEntrega || esMovimientoInterno) {
        const ubicEsperada = Number(ubicacionEgreso || 0) || null;
        const esAjusteBaja = esAjusteEgreso(op, linea);
        const ventaLineaId = esEntrega ? this._resolverVentaLineaId({ op, linea, poolPorProducto }) : null;
        for (const codigo of codigos) {
          const fila = this._filaPorCodigo(linea.producto_id, codigo);
          if (!fila) throw new Error(`La serie ${codigo} no existe para el producto "${prod.nombre}".`);
          if (!['en_stock', 'devuelto'].includes(fila.estado)) {
            throw new Error(`La serie ${codigo} no está disponible para entregar (estado ${fila.estado}).`);
          }
          if (ubicEsperada && fila.ubicacion_id && Number(fila.ubicacion_id) !== ubicEsperada) {
            throw new Error(`La serie ${codigo} no está en la ubicación de origen indicada.`);
          }
          if (linea.lote_id && fila.lote_id && Number(fila.lote_id) !== Number(linea.lote_id)) {
            throw new Error(`La serie ${codigo} pertenece a otro lote.`);
          }
          if (!linea.lote_id && linea.lote && fila.lote_id) {
            const loteFila = this.loteRepo.findById(fila.lote_id);
            if (loteFila && String(loteFila.codigo || '') !== String(linea.lote)) {
              throw new Error(`La serie ${codigo} pertenece a otro lote.`);
            }
          }
          if (esEntrega) {
            this.serialRepo.update(fila.id, {
              estado: 'vendido',
              ubicacion_id: op.ubicacion_destino_id ? Number(op.ubicacion_destino_id) : fila.ubicacion_id,
            });
            if (op.referencia_id) {
              this.ventaLineaSerialRepo.create({
                venta_id: Number(op.referencia_id),
                venta_linea_id: ventaLineaId,
                serial_id: fila.id,
                codigo,
              });
            }
          } else if (esAjusteBaja) {
            this.serialRepo.update(fila.id, { estado: 'anulado', ubicacion_id: null });
          } else {
            this.serialRepo.update(fila.id, {
              estado: 'en_stock',
              ubicacion_id: op.ubicacion_destino_id ? Number(op.ubicacion_destino_id) : fila.ubicacion_id,
            });
          }
        }
      }

      this._persistirCodigosEnLinea(linea, codigos);
    }
  }

  revertirOperacion({ op, lineas, ubicacionIngreso = null, ubicacionEgreso = null } = {}) {
    for (const linea of lineas || []) {
      const prod = infoProductoSerial(linea.producto_id);
      if (!prod || Number(prod.requiere_serial) !== 1) continue;
      const codigos = parseCodigosSeriales(linea);
      if (!codigos.length) continue;
      const esIngreso = op.tipo === TIPOS_OPERACION_STOCK.RECEPCION
        || op.tipo === TIPOS_OPERACION_STOCK.RECEPCION_COMPRA
        || esAjusteIngreso(op, linea);
      const esEntrega = op.tipo === TIPOS_OPERACION_STOCK.ENTREGA;

      for (const codigo of codigos) {
        const fila = this._filaPorCodigo(linea.producto_id, codigo);
        if (!fila) continue;
        if (esEntrega) {
          if (fila.estado === 'vendido') {
            this.serialRepo.update(fila.id, {
              estado: 'en_stock',
              ubicacion_id: ubicacionEgreso ? Number(ubicacionEgreso) : fila.ubicacion_id,
            });
          }
          if (op.referencia_id) {
            const links = this.ventaLineaSerialRepo.query()
              .where('venta_id', Number(op.referencia_id))
              .where('serial_id', fila.id)
              .all();
            for (const link of links) this.ventaLineaSerialRepo.delete(link.id);
          }
        } else if (esIngreso) {
          if (op.id && Number(fila.operacion_ingreso_id || 0) === Number(op.id)) {
            this.serialRepo.update(fila.id, { estado: 'anulado', ubicacion_id: null });
          } else if (fila.estado === 'devuelto') {
            this.serialRepo.update(fila.id, {
              estado: 'vendido',
              ubicacion_id: ubicacionIngreso ? Number(ubicacionIngreso) : fila.ubicacion_id,
            });
          }
        } else if (fila.estado === 'anulado' && esAjusteEgreso(op, linea)) {
          this.serialRepo.update(fila.id, {
            estado: 'en_stock',
            ubicacion_id: ubicacionEgreso ? Number(ubicacionEgreso) : fila.ubicacion_id,
          });
        } else {
          this.serialRepo.update(fila.id, {
            estado: 'en_stock',
            ubicacion_id: ubicacionEgreso ? Number(ubicacionEgreso) : fila.ubicacion_id,
          });
        }
      }
    }
  }

  listarPorVenta(ventaId) {
    return this.ventaLineaSerialRepo.query('vls')
      .select('vls.id, vls.venta_id, vls.venta_linea_id, vls.serial_id, vls.codigo, ss.estado AS serial_estado, ss.ubicacion_id')
      .innerJoin('stock_seriales', 'ss', 'ss.id', 'vls.serial_id')
      .where('vls.venta_id', Number(ventaId))
      .orderBy('vls.id', 'ASC')
      .all();
  }
}

export const defaultSerialService = new SerialService();
export const parseCodigosSerialesExport = parseCodigosSeriales;
