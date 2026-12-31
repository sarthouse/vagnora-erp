import { BaseRepository } from '../../../core/BaseRepository.js';
import {
  TIPOS_OPERACION_STOCK,
  REFERENCIAS_TIPO,
  ESTADOS_OP_STOCK,
  ESTADOS_COMPRA,
  ESTADOS_ORDEN,
  ESTADOS_VENTA,
  ESTADOS_OC,
} from '../../../core/stateMachine.js';
import { convertUnitFromDb } from '../../base/services/configService.js';
import { MODELS } from '../../../db/models.js';
import { defaultModuleRegistry } from '../../../core/moduleRegistry.js';
import {
  movimientoStockRepo,
  isInternalTipo,
  getInventarioResumen,
} from './stockQuantHelper.js';

const ordenRepo = new BaseRepository({ table: 'ordenes_produccion' });
const ordenEtapaRepo = new BaseRepository({ table: 'orden_etapas' });
const ordenLineaRepo = new BaseRepository({ table: 'orden_lineas' });
const recetaLineaRepo = new BaseRepository({ table: 'receta_lineas' });
const operacionStockRepo = new BaseRepository({ table: 'operaciones_stock' });
const compraRepo = new BaseRepository({ table: 'compras' });

function addDaysStockIso(iso, days) {
  if (!iso || typeof iso !== 'string') return new Date().toISOString().slice(0, 10);
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + (Number(days) || 0)));
  return dt.toISOString().slice(0, 10);
}

function buildStockPeriods(granularidad = 'semana', histCount = 4, proyCount = 6, hoyIso = new Date().toISOString().slice(0, 10)) {
  const periods = [];
  const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  if (granularidad === 'mes') {
    const [y, m] = hoyIso.split('-').map(Number);
    const curYm = hoyIso.slice(0, 7);
    for (let i = -histCount; i <= proyCount; i++) {
      const dt = new Date(Date.UTC(y, m - 1 + i, 1));
      const py = dt.getUTCFullYear();
      const pm = dt.getUTCMonth() + 1;
      const key = `${py}-${String(pm).padStart(2, '0')}`;
      const start = `${key}-01`;
      const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
      const end = `${key}-${String(lastDay).padStart(2, '0')}`;
      periods.push({
        key,
        label: `${monthNames[pm - 1]} ${py}`,
        sublabel: i < 0 ? 'Histórico' : i === 0 ? 'Mes Actual' : 'Proyectado',
        kind: i < 0 ? 'historico' : i === 0 ? 'actual' : 'proyectado',
        start,
        end,
        isCurrent: key === curYm,
      });
    }
    return periods;
  }

  const [y, m, d] = hoyIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const offsetToMonday = (dt.getUTCDay() + 6) % 7;
  const curMonday = new Date(Date.UTC(y, m - 1, d - offsetToMonday));
  const fmt = (x) => `${String(x.getUTCDate()).padStart(2, '0')}/${String(x.getUTCMonth() + 1).padStart(2, '0')}`;

  for (let i = -histCount; i <= proyCount; i++) {
    const mon = new Date(Date.UTC(curMonday.getUTCFullYear(), curMonday.getUTCMonth(), curMonday.getUTCDate() + i * 7));
    const sun = new Date(Date.UTC(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate() + 6));
    const key = mon.toISOString().slice(0, 10);
    periods.push({
      key,
      label: `${fmt(mon)} – ${fmt(sun)}`,
      sublabel: i < 0 ? 'Histórico' : i === 0 ? 'Semana Actual' : `Sem +${i}`,
      kind: i < 0 ? 'historico' : i === 0 ? 'actual' : 'proyectado',
      start: key,
      end: sun.toISOString().slice(0, 10),
      isCurrent: i === 0,
    });
  }
  return periods;
}

export function getFlujoStockMatriz({
  granularidad = 'semana',
  hist_periodos = 4,
  proy_periodos = 6,
  producto_id = null,
  categoria = null,
  rol = null,
} = {}) {
  const histCount = Math.max(1, Math.min(12, Number(hist_periodos) || 4));
  const proyCount = Math.max(1, Math.min(16, Number(proy_periodos) || 6));
  const hoyIso = new Date().toISOString().slice(0, 10);
  const periods = buildStockPeriods(granularidad, histCount, proyCount, hoyIso);
  const firstStart = periods[0].start;
  const lastEnd = periods[periods.length - 1].end;
  const curPeriod = periods.find(p => p.isCurrent) || periods[0];

  const allProds = getInventarioResumen();
  const filteredProds = allProds.filter(p => {
    if (producto_id && Number(p.id) !== Number(producto_id)) return false;
    if (categoria && p.categoria !== categoria) return false;
    if (rol === 'insumos' && Number(p.se_compra) !== 1) return false;
    if (rol === 'fabricados' && Number(p.se_fabrica) !== 1) return false;
    return true;
  });

  const prodIds = new Set(filteredProds.map(p => Number(p.id)));
  const prodMap = new Map(filteredProds.map(p => [Number(p.id), p]));

  const rowDefs = [
    { id: 'stock_inicial', label: 'Stock Inicial', type: 'balance_start' },
    { id: 'entradas_total', label: '(+) Entradas', type: 'group_in', children: ['in_reales', 'in_compras_proy', 'in_produccion_proy'] },
    { id: 'in_reales', label: 'Entradas Confirmadas', type: 'item_in', parent: 'entradas_total' },
    { id: 'in_compras_proy', label: 'Recepciones Pendientes', type: 'item_in', parent: 'entradas_total' },
    { id: 'in_produccion_proy', label: 'Producción Prevista', type: 'item_in', parent: 'entradas_total' },
    { id: 'salidas_total', label: '(-) Salidas', type: 'group_out', children: ['out_reales', 'out_consumo_op_proy', 'out_entregas_proy'] },
    { id: 'out_reales', label: 'Salidas Confirmadas', type: 'item_out', parent: 'salidas_total' },
    { id: 'out_consumo_op_proy', label: 'Consumo de Producción', type: 'item_out', parent: 'salidas_total' },
    { id: 'out_entregas_proy', label: 'Entregas Pendientes', type: 'item_out', parent: 'salidas_total' },
    { id: 'flujo_neto', label: '(=) Variación Neta', type: 'net' },
    { id: 'stock_final', label: '(=) Stock Final', type: 'balance_end' },
  ];

  const values = {};
  const details = {};
  for (const r of rowDefs) {
    values[r.id] = {};
    details[r.id] = {};
    for (const p of periods) {
      values[r.id][p.key] = 0;
      details[r.id][p.key] = [];
    }
  }

  const prodPeriodNet = new Map();
  const prodPeriodDetails = new Map();
  const prodAfterFirstDelta = new Map();

  for (const p of filteredProds) {
    const pNet = {};
    const pDet = {};
    for (const per of periods) {
      pNet[per.key] = 0;
      pDet[per.key] = [];
    }
    prodPeriodNet.set(p.id, pNet);
    prodPeriodDetails.set(p.id, pDet);
    prodAfterFirstDelta.set(p.id, 0);
  }

  const findHistPeriodKey = (fecha) => {
    const f = String(fecha || hoyIso).slice(0, 10);
    const match = periods.find(p => f >= p.start && f <= p.end);
    return match ? match.key : null;
  };

  const findProyPeriodKey = (fecha) => {
    const f = String(fecha || hoyIso).slice(0, 10);
    if (f < hoyIso) return curPeriod.key;
    const match = periods.find(p => f >= p.start && f <= p.end);
    if (match) return match.kind === 'historico' ? curPeriod.key : match.key;
    return null;
  };

  const movs = movimientoStockRepo.query('ms')
    .select('ms.*, p.nombre as producto_nombre, pt.udm, uo.tipo as origen_tipo, ud.tipo as destino_tipo')
    .innerJoin('productos', 'p', 'p.id', 'ms.producto_id')
    .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
    .leftJoin('ubicaciones', 'uo', 'uo.id', 'ms.ubicacion_origen_id')
    .leftJoin('ubicaciones', 'ud', 'ud.id', 'ms.ubicacion_destino_id')
    .where('ms.fecha', '>=', firstStart)
    .orderBy('ms.fecha', 'ASC')
    .orderBy('ms.id', 'ASC')
    .all();

  for (const m of movs) {
    const pid = Number(m.producto_id);
    if (!prodIds.has(pid)) continue;
    const oInt = isInternalTipo(m.origen_tipo);
    const dInt = isInternalTipo(m.destino_tipo);
    if (oInt && dInt) continue;

    let signed = Number(m.cantidad || 0);
    if (oInt && !dInt && signed > 0) signed = -signed;
    if (!oInt && dInt && signed < 0) signed = Math.abs(signed);
    if (Math.abs(signed) < 0.0001) continue;

    prodAfterFirstDelta.set(pid, (prodAfterFirstDelta.get(pid) || 0) + signed);

    const pk = findHistPeriodKey(m.fecha);
    if (!pk) continue;

    const pInfo = prodMap.get(pid);
    const itemDetail = {
      fecha: m.fecha,
      origen: `Real (${m.tipo})`,
      contraparte: pInfo?.nombre || m.producto_nombre,
      concepto: m.nota || `Mov. #${m.id} (${pInfo?.udm || m.udm})`,
      monto: Number(signed.toFixed(4)),
    };

    prodPeriodNet.get(pid)[pk] = Number((prodPeriodNet.get(pid)[pk] + signed).toFixed(4));
    prodPeriodDetails.get(pid)[pk].push(itemDetail);

    if (signed > 0) {
      values.in_reales[pk] = Number((values.in_reales[pk] + signed).toFixed(4));
      details.in_reales[pk].push(itemDetail);
    } else {
      const absQ = Math.abs(signed);
      values.out_reales[pk] = Number((values.out_reales[pk] + absQ).toFixed(4));
      details.out_reales[pk].push(itemDetail);
    }
  }

  const opsBorrador = operacionStockRepo.query('os')
    .select("os.id, os.numero, os.fecha, os.tipo, os.referencia_tipo, os.referencia_id, COALESCE(co.nombre, '') as contacto_nombre, osl.producto_id, osl.cantidad")
    .innerJoin('operacion_stock_lineas', 'osl', 'osl.operacion_id', 'os.id')
    .leftJoin('contactos', 'co', 'co.id', 'os.contacto_id')
    .where('os.estado', ESTADOS_OP_STOCK.BORRADOR)
    .whereIn('os.tipo', [TIPOS_OPERACION_STOCK.RECEPCION, TIPOS_OPERACION_STOCK.RECEPCION_COMPRA, TIPOS_OPERACION_STOCK.ENTREGA, 'entrega_venta'])
    .all();

  const comprasConRecepcionBorrador = new Set();
  for (const op of opsBorrador) {
    if (op.referencia_tipo === REFERENCIAS_TIPO.COMPRA && op.referencia_id) {
      comprasConRecepcionBorrador.add(Number(op.referencia_id));
    }
    const pid = Number(op.producto_id);
    if (!prodIds.has(pid)) continue;
    const qty = Number(op.cantidad || 0);
    if (qty <= 0) continue;
    const pInfo = prodMap.get(pid);
    const leadDays = (op.tipo === TIPOS_OPERACION_STOCK.RECEPCION || op.tipo === TIPOS_OPERACION_STOCK.RECEPCION_COMPRA) ? Number(pInfo?.lead_time_dias || 0) : 0;
    const estDate = addDaysStockIso(op.fecha || hoyIso, leadDays);
    if (estDate > lastEnd) continue;
    const pk = findProyPeriodKey(estDate);
    if (!pk) continue;

    const isIn = op.tipo === TIPOS_OPERACION_STOCK.RECEPCION || op.tipo === TIPOS_OPERACION_STOCK.RECEPCION_COMPRA;
    const signed = isIn ? qty : -qty;
    const itemDetail = {
      fecha: estDate,
      vencido: estDate < hoyIso,
      origen: isIn ? 'Recepción Pendiente' : 'Entrega Pendiente',
      contraparte: pInfo?.nombre || '-',
      concepto: `${op.numero || '#' + op.id}${op.contacto_nombre ? ' · ' + op.contacto_nombre : ''}`,
      monto: Number(signed.toFixed(4)),
    };

    prodPeriodNet.get(pid)[pk] = Number((prodPeriodNet.get(pid)[pk] + signed).toFixed(4));
    prodPeriodDetails.get(pid)[pk].push(itemDetail);

    if (isIn) {
      values.in_compras_proy[pk] = Number((values.in_compras_proy[pk] + qty).toFixed(4));
      details.in_compras_proy[pk].push(itemDetail);
    } else {
      values.out_entregas_proy[pk] = Number((values.out_entregas_proy[pk] + qty).toFixed(4));
      details.out_entregas_proy[pk].push(itemDetail);
    }
  }

  const comprasBorrador = compraRepo.query('c')
    .select("c.id, c.numero, c.fecha, COALESCE(co.nombre, '') as proveedor_nombre, cl.producto_id, cl.cantidad")
    .innerJoin('compra_lineas', 'cl', 'cl.compra_id', 'c.id')
    .leftJoin('contactos', 'co', 'co.id', 'c.contacto_id')
    .where('c.estado', ESTADOS_COMPRA.BORRADOR)
    .whereNotNull('cl.producto_id')
    .all();

  for (const cb of comprasBorrador) {
    if (comprasConRecepcionBorrador.has(Number(cb.id))) continue;
    const pid = Number(cb.producto_id);
    if (!prodIds.has(pid)) continue;
    const qty = Number(cb.cantidad || 0);
    if (qty <= 0) continue;
    const pInfo = prodMap.get(pid);
    const estDate = addDaysStockIso(cb.fecha || hoyIso, Number(pInfo?.lead_time_dias || 0));
    if (estDate > lastEnd) continue;
    const pk = findProyPeriodKey(estDate);
    if (!pk) continue;

    const itemDetail = {
      fecha: estDate,
      vencido: estDate < hoyIso,
      origen: 'OC Borrador',
      contraparte: pInfo?.nombre || '-',
      concepto: `Compra ${cb.numero || '#' + cb.id}${cb.proveedor_nombre ? ' · ' + cb.proveedor_nombre : ''}`,
      monto: Number(qty.toFixed(4)),
    };
    prodPeriodNet.get(pid)[pk] = Number((prodPeriodNet.get(pid)[pk] + qty).toFixed(4));
    prodPeriodDetails.get(pid)[pk].push(itemDetail);
    values.in_compras_proy[pk] = Number((values.in_compras_proy[pk] + qty).toFixed(4));
    details.in_compras_proy[pk].push(itemDetail);
  }

  const ordenesActivas = ordenRepo.query('op')
    .select('op.*')
    .whereIn('op.estado', [ESTADOS_ORDEN.PLANIFICADA, ESTADOS_ORDEN.EN_PROCESO])
    .all();

  for (const op of ordenesActivas) {
    const rawOpLineas = ordenLineaRepo.query('ol')
      .select('ol.*, p.nombre as producto_nombre, p.combinacion_json')
      .innerJoin('productos', 'p', 'p.id', 'ol.producto_id')
      .where('ol.orden_id', op.id)
      .all();
    const ingresosOp = movimientoStockRepo.query('ms')
      .select('ms.producto_id, ms.cantidad')
      .where('ms.referencia_tipo', REFERENCIAS_TIPO.ORDEN_PRODUCCION)
      .where('ms.referencia_id', op.id)
      .where('ms.tipo', 'ingreso_produccion')
      .all();
    const ingresadaMap = new Map();
    for (const ing of ingresosOp) {
      ingresadaMap.set(Number(ing.producto_id), (ingresadaMap.get(Number(ing.producto_id)) || 0) + Number(ing.cantidad || 0));
    }
    const opLineas = rawOpLineas.map(ol => ({
      ...ol,
      ingresada: ingresadaMap.get(Number(ol.producto_id)) || 0,
    }));

    const fechaObj = op.fecha_objetivo || addDaysStockIso(op.fecha_inicio || hoyIso, 7);
    if (fechaObj <= lastEnd) {
      const pkObj = findProyPeriodKey(fechaObj);
      if (pkObj) {
        for (const ol of opLineas) {
          const pid = Number(ol.producto_id);
          if (!prodIds.has(pid)) continue;
          const pend = Number(Math.max(0, Number(ol.cantidad || 0) - Number(ol.ingresada || 0)).toFixed(4));
          if (pend <= 0) continue;
          const pInfo = prodMap.get(pid);
          const itemDetail = {
            fecha: fechaObj,
            vencido: fechaObj < hoyIso,
            origen: 'Fin OP Previsto',
            contraparte: pInfo?.nombre || ol.producto_nombre,
            concepto: `Orden ${op.codigo} (${op.estado})`,
            monto: pend,
          };
          prodPeriodNet.get(pid)[pkObj] = Number((prodPeriodNet.get(pid)[pkObj] + pend).toFixed(4));
          prodPeriodDetails.get(pid)[pkObj].push(itemDetail);
          values.in_produccion_proy[pkObj] = Number((values.in_produccion_proy[pkObj] + pend).toFixed(4));
          details.in_produccion_proy[pkObj].push(itemDetail);
        }
      }
    }

    const etapasPend = ordenEtapaRepo.query()
      .where('orden_id', op.id)
      .where('stock_consumido', 0)
      .orderBy('orden_num', 'ASC')
      .orderBy('id', 'ASC')
      .all();
    if (!etapasPend.length) continue;

    const {
      applicableQtyForLine = (_ol, qty) => Number(qty || 0),
      getActiveRecetaForPlantilla = () => null,
    } = defaultModuleRegistry.getProvider('produccion.receta') || {};
    const {
      resolveVariantForPlantilla = () => null,
    } = defaultModuleRegistry.getProvider('produccion.variantes') || {};
    const recetaId = op.receta_id || getActiveRecetaForPlantilla(op.plantilla_id)?.id;
    if (!recetaId) continue;

    const rLineas = recetaLineaRepo.query('rl')
      .select('rl.*, p.plantilla_id as prod_plantilla_id, pt.udm')
      .innerJoin('productos', 'p', 'p.id', 'rl.producto_id')
      .innerJoin('v_plantillas', 'pt', 'pt.id', 'p.plantilla_id')
      .where('rl.receta_id', recetaId)
      .where('pt.tipo', '!=', 'servicio')
      .all();

    for (const l of rLineas) {
      let targetEtapa = null;
      if (l.receta_etapa_id) {
        targetEtapa = etapasPend.find(e => Number(e.receta_etapa_id) === Number(l.receta_etapa_id));
        if (!targetEtapa) continue;
      } else if (l.etapa_id) {
        targetEtapa = etapasPend.find(e => Number(e.etapa_id) === Number(l.etapa_id));
        if (!targetEtapa) continue;
      } else {
        targetEtapa = etapasPend[0];
      }

      const fechaConsumo = targetEtapa?.fecha_inicio_est || op.fecha_inicio || hoyIso;
      if (fechaConsumo > lastEnd) continue;
      const pkCons = findProyPeriodKey(fechaConsumo);
      if (!pkCons) continue;

      let vars = [];
      try { vars = JSON.parse(l.variantes_json || '[]'); } catch { vars = []; }
      const conv = convertUnitFromDb(l.coeficiente, l.udm_receta || l.udm, l.udm);

      if (Number(l.emparejar_variante) === 1 && l.prod_plantilla_id) {
        for (const ol of opLineas) {
          const pares = applicableQtyForLine(ol, ol.cantidad, vars);
          if (pares <= 0) continue;
          let combo = {};
          try { combo = JSON.parse(ol.combinacion_json || '{}'); } catch { combo = {}; }
          const matched = resolveVariantForPlantilla(l.prod_plantilla_id, combo);
          const insId = Number(matched ? matched.id : l.producto_id);
          if (!prodIds.has(insId)) continue;
          const reqQty = Number((conv * pares).toFixed(4));
          if (reqQty <= 0) continue;
          const pInfo = prodMap.get(insId);
          const itemDetail = {
            fecha: fechaConsumo,
            vencido: fechaConsumo < hoyIso,
            origen: `Consumo OP (${targetEtapa?.nombre || 'Etapa'})`,
            contraparte: pInfo?.nombre || '-',
            concepto: `Orden ${op.codigo}`,
            monto: -reqQty,
          };
          prodPeriodNet.get(insId)[pkCons] = Number((prodPeriodNet.get(insId)[pkCons] - reqQty).toFixed(4));
          prodPeriodDetails.get(insId)[pkCons].push(itemDetail);
          values.out_consumo_op_proy[pkCons] = Number((values.out_consumo_op_proy[pkCons] + reqQty).toFixed(4));
          details.out_consumo_op_proy[pkCons].push(itemDetail);
        }
      } else {
        const insId = Number(l.producto_id);
        if (!prodIds.has(insId)) continue;
        let pares = 0;
        for (const ol of opLineas) pares += applicableQtyForLine(ol, ol.cantidad, vars);
        if (pares <= 0) continue;
        const reqQty = Number((conv * pares).toFixed(4));
        if (reqQty <= 0) continue;
        const pInfo = prodMap.get(insId);
        const itemDetail = {
          fecha: fechaConsumo,
          vencido: fechaConsumo < hoyIso,
          origen: `Consumo OP (${targetEtapa?.nombre || 'Etapa'})`,
          contraparte: pInfo?.nombre || '-',
          concepto: `Orden ${op.codigo}`,
          monto: -reqQty,
        };
        prodPeriodNet.get(insId)[pkCons] = Number((prodPeriodNet.get(insId)[pkCons] - reqQty).toFixed(4));
        prodPeriodDetails.get(insId)[pkCons].push(itemDetail);
        values.out_consumo_op_proy[pkCons] = Number((values.out_consumo_op_proy[pkCons] + reqQty).toFixed(4));
        details.out_consumo_op_proy[pkCons].push(itemDetail);
      }
    }
  }

  const stockActualTotal = Number(filteredProds.reduce((s, p) => s + Number(p.stock || 0), 0).toFixed(4));
  const deltaTotalDesdeInicio = Number(Array.from(prodAfterFirstDelta.values()).reduce((s, v) => s + v, 0).toFixed(4));
  let runningStock = Number((stockActualTotal - deltaTotalDesdeInicio).toFixed(4));

  const totals = {};
  for (const r of rowDefs) totals[r.id] = 0;
  totals.stock_inicial = runningStock;

  for (const p of periods) {
    const pk = p.key;
    values.stock_inicial[pk] = Number(runningStock.toFixed(4));

    const inTotal = Number((
      values.in_reales[pk] +
      values.in_compras_proy[pk] +
      values.in_produccion_proy[pk]
    ).toFixed(4));
    values.entradas_total[pk] = inTotal;
    details.entradas_total[pk] = [
      ...details.in_reales[pk],
      ...details.in_compras_proy[pk],
      ...details.in_produccion_proy[pk],
    ];

    const outTotal = Number((
      values.out_reales[pk] +
      values.out_consumo_op_proy[pk] +
      values.out_entregas_proy[pk]
    ).toFixed(4));
    values.salidas_total[pk] = outTotal;
    details.salidas_total[pk] = [
      ...details.out_reales[pk],
      ...details.out_consumo_op_proy[pk],
      ...details.out_entregas_proy[pk],
    ];

    const neto = Number((inTotal - outTotal).toFixed(4));
    values.flujo_neto[pk] = neto;
    details.flujo_neto[pk] = [...details.entradas_total[pk], ...details.salidas_total[pk]];

    runningStock = Number((runningStock + neto).toFixed(4));
    values.stock_final[pk] = runningStock;
  }

  for (const r of rowDefs) {
    if (r.id === 'stock_inicial') continue;
    if (r.id === 'stock_final') {
      totals[r.id] = runningStock;
      continue;
    }
    totals[r.id] = Number(periods.reduce((s, p) => s + (Number(values[r.id][p.key]) || 0), 0).toFixed(4));
  }

  const productRows = [];
  let quiebresProyectados = 0;

  for (const prod of filteredProds) {
    const pid = Number(prod.id);
    const pOpen = Number((Number(prod.stock || 0) - (prodAfterFirstDelta.get(pid) || 0)).toFixed(4));
    let pRun = pOpen;
    const pValues = {};
    const pNetByPer = prodPeriodNet.get(pid);
    const pDetByPer = prodPeriodDetails.get(pid);
    let minProjected = pRun;

    for (const per of periods) {
      pRun = Number((pRun + (pNetByPer[per.key] || 0)).toFixed(4));
      pValues[per.key] = pRun;
      if (per.kind !== 'historico' && pRun < minProjected) {
        minProjected = pRun;
      }
    }
    const minReq = Number(prod.stock_minimo || 0);
    const tieneQuiebre = minProjected < 0 || (minReq > 0 && minProjected <= minReq);
    if (tieneQuiebre) quiebresProyectados++;

    productRows.push({
      id: `prod_${pid}`,
      producto_id: pid,
      label: `${prod.nombre} (${prod.udm || 'un.'})`,
      categoria: prod.categoria,
      udm: prod.udm || 'unidades',
      stock_actual: Number(prod.stock || 0),
      stock_minimo: minReq,
      tiene_quiebre: tieneQuiebre,
      type: tieneQuiebre ? 'net' : 'neutral',
      values: pValues,
      details: pDetByPer,
      total: pRun,
    });
  }

  const stockMinimoRef = Number(filteredProds.reduce((s, p) => s + Number(p.stock_minimo || 0), 0).toFixed(4));

  const chartSeries = periods.map(p => ({
    key: p.key,
    label: p.label,
    sublabel: p.sublabel,
    kind: p.kind,
    isCurrent: p.isCurrent,
    entradas: values.entradas_total[p.key],
    salidas: values.salidas_total[p.key],
    neto: values.flujo_neto[p.key],
    saldo: values.stock_final[p.key],
    minimo: stockMinimoRef,
  }));

  return {
    granularidad,
    hoy: hoyIso,
    producto_seleccionado: producto_id ? (prodMap.get(Number(producto_id)) || null) : null,
    resumen: {
      productos_analizados: filteredProds.length,
      stock_apertura: totals.stock_inicial,
      stock_actual: stockActualTotal,
      entradas_proyectadas: Number(periods.filter(p => p.kind !== 'historico').reduce((s, p) => s + values.in_compras_proy[p.key] + values.in_produccion_proy[p.key], 0).toFixed(4)),
      salidas_proyectadas: Number(periods.filter(p => p.kind !== 'historico').reduce((s, p) => s + values.out_consumo_op_proy[p.key] + values.out_entregas_proy[p.key], 0).toFixed(4)),
      stock_final_proyectado: runningStock,
      stock_minimo_ref: stockMinimoRef,
      quiebres_proyectados: quiebresProyectados,
    },
    periods,
    rows: rowDefs.map(r => ({
      ...r,
      values: values[r.id],
      details: details[r.id],
      total: totals[r.id],
    })),
    product_rows: productRows,
    chart_series: chartSeries,
  };
}

/** Pronóstico de ventas: promedio semanal por plantilla sobre las últimas N semanas de ventas confirmadas. */
const snapshotRepo = new BaseRepository({ model: MODELS.stock_disponibilidad_diaria });

/**
 * Foto de disponibilidad del día por producto (upsert). Se llama al arrancar
 * el servidor y al consultar el pronóstico: sin scheduler, el primer acceso
 * del día deja la foto y los días sin acceso simplemente no tienen foto
 * (la velocidad des-censurada exige mínimos y si no, cae al promedio).
 */
export function capturarFotoDisponibilidadHoy() {
  try {
    const hoy = new Date().toISOString().slice(0, 10);
    const ya = snapshotRepo.query().select('producto_id').where('fecha', hoy).limit(1).get();
    if (ya) return 0;
    const resumen = getInventarioResumen();
    snapshotRepo.transaction(() => {
      for (const prod of resumen) {
        snapshotRepo.upsert({ producto_id: Number(prod.id), fecha: hoy }, { disponible: Number(prod.stock_disponible || 0) });
      }
    });
    return resumen.length;
  } catch {
    return 0;
  }
}

function canalDeVenta(v) {
  const src = String(v?.external_source || '').trim().toLowerCase();
  if (src === 'woocommerce' || Number(v?.woo_id || 0) > 0) return 'woocommerce';
  if (src === 'mercadolibre' || Number(v?.meli_order_id || 0) > 0) return 'mercadolibre';
  if (src === 'pos') return 'pos';
  return 'interna';
}

export function getProyeccionVentas({ semanas = 12, proyectar = 4, canal = 'todos', objetivo_dias = 45, lote_base = 1 } = {}) {
  const semanasNum = Math.max(1, Math.min(52, Number(semanas) || 12));
  const proyNum = Math.max(1, Math.min(12, Number(proyectar) || 4));
  const objetivoDias = Math.max(1, Math.min(365, Number(objetivo_dias) || 45));
  const loteBase = Math.max(1, Math.min(1000, Math.round(Number(lote_base) || 1)));
  const canalSel = ['todos', 'woocommerce', 'mercadolibre', 'pos', 'interna'].includes(String(canal || 'todos'))
    ? String(canal || 'todos') : 'todos';
  capturarFotoDisponibilidadHoy();
  const hoy = new Date();
  const desdeDate = new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate() - semanasNum * 7));
  const desdeIso = desdeDate.toISOString().slice(0, 10);
  const hoyIso = hoy.toISOString().slice(0, 10);
  const lunesDe = (isoFecha) => {
    const d = new Date(`${String(isoFecha || '').slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return desdeIso;
    const corr = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - corr);
    return d.toISOString().slice(0, 10);
  };
  const lunesUltima = lunesDe(hoyIso);

  const ventaRepo = new BaseRepository({ model: MODELS.ventas });
  const lineaRepo = new BaseRepository({ model: MODELS.venta_lineas });
  const ventas = ventaRepo.query().where('fecha', '>=', desdeIso).all()
    .filter((v) => [ESTADOS_VENTA.CONFIRMADA, ESTADOS_VENTA.ENTREGADA].includes(String(v.estado || '')))
    .filter((v) => canalSel === 'todos' || canalDeVenta(v) === canalSel);
  const ventaPorId = new Map(ventas.map((v) => [Number(v.id), v]));
  if (!ventaPorId.size) {
    return { semanas: semanasNum, proyectar: proyNum, desde: desdeIso, canal: canalSel, filas: [], total_promedio_semanal: 0 };
  }

  const nombrePlantilla = new Map(new BaseRepository({ model: MODELS.producto_plantillas }).query().select('id', 'nombre').all().map((x) => [Number(x.id), x.nombre || '']));
  const nombreProducto = new Map(new BaseRepository({ model: MODELS.productos }).query().select('id', 'nombre', 'plantilla_id').all().map((x) => [Number(x.id), x]));
  const resumenPorProducto = new Map(getInventarioResumen().map((x) => [Number(x.id), x]));

  // Fotos de disponibilidad en ventana, por producto: días con foto, vendibles y primer fecha.
  const fotosPorProducto = new Map();
  try {
    for (const f of snapshotRepo.query().select('producto_id, fecha, disponible').where('fecha', '>=', desdeIso).all()) {
      const pid = Number(f.producto_id);
      if (!fotosPorProducto.has(pid)) fotosPorProducto.set(pid, { diasFoto: 0, diasVendibles: 0, desde: String(f.fecha).slice(0, 10) });
      const acc = fotosPorProducto.get(pid);
      acc.diasFoto += 1;
      if (Number(f.disponible || 0) > 0.0001) acc.diasVendibles += 1;
      if (String(f.fecha).slice(0, 10) < acc.desde) acc.desde = String(f.fecha).slice(0, 10);
    }
  } catch { /* sin tabla de fotos todavia: todo cae al promedio calendario */ }

  // En camino por producto: OCs no canceladas con pendiente + produccion en curso pendiente.
  const enCaminoPorProducto = new Map();
  const sumarEnCamino = (pid, cant) => {
    if (cant > 0) enCaminoPorProducto.set(Number(pid), (enCaminoPorProducto.get(Number(pid)) || 0) + cant);
  };
  try {
    const ocLineaRepo = new BaseRepository({ model: MODELS.orden_compra_lineas });
    const ocRepoLocal = new BaseRepository({ model: MODELS.ordenes_compra });
    const ocVivas = new Set(ocRepoLocal.query().select('id, estado').all()
      .filter((o) => [ESTADOS_OC.ENVIADA, ESTADOS_OC.RECIBIDA_PARCIAL, ESTADOS_OC.FACTURADA].includes(String(o.estado || '')))
      .map((o) => Number(o.id)));
    if (ocVivas.size) {
      for (const l of ocLineaRepo.query().whereIn('orden_compra_id', [...ocVivas]).all()) {
        sumarEnCamino(l.producto_id, Math.max(0, Number(l.cantidad || 0) - Number(l.cantidad_recibida || 0)));
      }
    }
    const ordenesActivas = ordenRepo.query().select('id, estado').whereIn('estado', [ESTADOS_ORDEN.PLANIFICADA, ESTADOS_ORDEN.EN_PROCESO]).all();
    if (ordenesActivas.length) {
      const ordenIds = ordenesActivas.map((o) => Number(o.id));
      const pedidasPorOrden = new Map();
      for (const l of ordenLineaRepo.query().select('orden_id, producto_id, cantidad').whereIn('orden_id', ordenIds).all()) {
        const oid = Number(l.orden_id);
        if (!pedidasPorOrden.has(oid)) pedidasPorOrden.set(oid, new Map());
        pedidasPorOrden.get(oid).set(Number(l.producto_id), Number(l.cantidad || 0));
      }
      const moveRepoLocal = new BaseRepository({ table: 'operaciones_stock' });
      const lineaOpRepo = new BaseRepository({ table: 'operacion_stock_lineas' });
      const ops = moveRepoLocal.query()
        .select('id, referencia_id')
        .where('referencia_tipo', REFERENCIAS_TIPO.ORDEN)
        .whereIn('referencia_id', ordenIds)
        .where('tipo', TIPOS_OPERACION_STOCK.RECEPCION)
        .where('estado', ESTADOS_OP_STOCK.CONFIRMADO)
        .all();
      const opAOrden = new Map(ops.map((x) => [Number(x.id), Number(x.referencia_id)]));
      const ingresadaPorOrden = new Map();
      if (opAOrden.size) {
        for (const l of lineaOpRepo.query().whereIn('operacion_id', [...opAOrden.keys()]).all()) {
          const oid = opAOrden.get(Number(l.operacion_id));
          if (!oid) continue;
          if (!ingresadaPorOrden.has(oid)) ingresadaPorOrden.set(oid, new Map());
          const mapa = ingresadaPorOrden.get(oid);
          const pid = Number(l.producto_id);
          mapa.set(pid, (mapa.get(pid) || 0) + Number(l.cantidad || 0));
        }
      }
      for (const oid of ordenIds) {
        const pedidas = pedidasPorOrden.get(oid);
        if (!pedidas) continue;
        const ingresada = ingresadaPorOrden.get(oid) || new Map();
        for (const [pid, cant] of pedidas) sumarEnCamino(pid, Math.max(0, cant - (ingresada.get(pid) || 0)));
      }
    }
  } catch { /* en camino es informativo: si falla, el sugerido usa solo disponible */ }

  const velocidadPorProducto = new Map();
  const datosProducto = (pid) => {
    if (!velocidadPorProducto.has(pid)) {
      velocidadPorProducto.set(pid, { qtyTotal: 0, qtyFoto: 0, ultimaSemana: 0 });
    }
    return velocidadPorProducto.get(pid);
  };

  const porClave = new Map();
  for (const l of lineaRepo.query().where('tipo_linea', 'producto').all()) {
    const venta = ventaPorId.get(Number(l.venta_id));
    if (!venta) continue;
    const cantidad = Number(l.cantidad || 0);
    if (!(cantidad > 0)) continue;
    const fechaVenta = String(venta.fecha || '').slice(0, 10);
    const pid = Number(l.producto_id || 0);
    const datos = datosProducto(pid);
    datos.qtyTotal += cantidad;
    const foto = fotosPorProducto.get(pid);
    if (foto && fechaVenta >= foto.desde) datos.qtyFoto += cantidad;
    if (lunesDe(fechaVenta) === lunesUltima) datos.ultimaSemana += cantidad;

    const clave = l.plantilla_id ? `plt:${Number(l.plantilla_id)}` : `prod:${pid}`;
    if (!porClave.has(clave)) {
      const prod = nombreProducto.get(pid);
      porClave.set(clave, {
        clave,
        plantilla_id: l.plantilla_id ? Number(l.plantilla_id) : (prod?.plantilla_id ? Number(prod.plantilla_id) : null),
        nombre: (l.plantilla_id ? nombrePlantilla.get(Number(l.plantilla_id)) : null) || prod?.nombre || l.descripcion || 'Producto',
        total: 0,
        ultima_semana: 0,
        velocidadDiaria: 0,
        diasVendibles: 0,
        diasFoto: 0,
        modo: 'promedio',
        variantes: new Map(),
      });
    }
    const fila = porClave.get(clave);
    fila.total += cantidad;
    if (lunesDe(fechaVenta) === lunesUltima) fila.ultima_semana += cantidad;
    if (!fila.variantes.has(pid)) {
      fila.variantes.set(pid, { producto_id: pid, nombre: nombreProducto.get(pid)?.nombre || l.descripcion || `Producto #${pid}`, qtyTotal: 0 });
    }
    fila.variantes.get(pid).qtyTotal += cantidad;
  }

  const diasCalendario = semanasNum * 7;
  for (const fila of porClave.values()) {
    let velocidad = 0;
    let diasVendibles = 0;
    let diasFoto = 0;
    let desensurada = false;
    let spikePromocional = false;
    const variantesOut = [];
    for (const [pid, vdet] of fila.variantes.entries()) {
      const datos = datosProducto(pid);
      const foto = fotosPorProducto.get(pid);
      const resumen = resumenPorProducto.get(pid);
      const disponible = Number(resumen?.stock_disponible || 0);
      const enCamino = enCaminoPorProducto.get(pid) || 0;
      const leadDias = Math.max(0, Number(resumen?.lead_time_dias || 0));
      diasVendibles = Math.max(diasVendibles, foto?.diasVendibles || 0);
      diasFoto = Math.max(diasFoto, foto?.diasFoto || 0);
      // Spike promocional: la última semana concentra al menos el 40% de la
      // ventana; se la excluye de la velocidad para no proyectar el pico.
      const esSpike = datos.qtyTotal > 0
        && (datos.qtyTotal - datos.ultimaSemana) >= 10
        && datos.ultimaSemana >= datos.qtyTotal * 0.4;
      let velProd;
      if (foto && foto.diasFoto >= 14 && foto.diasVendibles >= 7) {
        velProd = esSpike
          ? Math.max(0, datos.qtyFoto - datos.ultimaSemana) / Math.max(1, foto.diasVendibles - 7)
          : datos.qtyFoto / foto.diasVendibles;
        desensurada = true;
      } else {
        velProd = esSpike
          ? Math.max(0, datos.qtyTotal - datos.ultimaSemana) / Math.max(1, diasCalendario - 7)
          : datos.qtyTotal / diasCalendario;
      }
      if (esSpike) spikePromocional = true;
      velocidad += velProd;
      const sugeridoBruto = velProd > 0
        ? Math.max(0, Math.ceil(velProd * (objetivoDias + leadDias)) - Math.ceil(disponible + enCamino))
        : 0;
      const sugerido = sugeridoBruto > 0 ? Math.ceil(sugeridoBruto / loteBase) * loteBase : 0;
      variantesOut.push({
        producto_id: pid,
        nombre: vdet.nombre,
        cantidad_total: Number(datos.qtyTotal.toFixed(2)),
        velocidad_diaria: Number(velProd.toFixed(4)),
        disponible: Number(disponible.toFixed(2)),
        en_camino: Number(enCamino.toFixed(2)),
        lead_time_dias: leadDias,
        sugerido,
        dias_vendibles: foto?.diasVendibles || 0,
        dias_foto: foto?.diasFoto || 0,
        spike_promocional: esSpike,
      });
    }
    fila.velocidadDiaria = velocidad;
    fila.diasVendibles = diasVendibles;
    fila.diasFoto = diasFoto;
    fila.modo = desensurada ? 'des-censurada' : 'promedio';
    fila.spikePromocional = spikePromocional;
    fila.confianza = diasFoto >= 30 ? 'Alta' : (diasFoto >= 14 ? 'Media' : 'Baja');
    fila.variantes = variantesOut.sort((a, b) => b.sugerido - a.sugerido);
    fila.sugerido_total = variantesOut.reduce((acc, v) => acc + v.sugerido, 0);
    fila.en_camino_total = variantesOut.reduce((acc, v) => acc + v.en_camino, 0);
    fila.disponible_total = variantesOut.reduce((acc, v) => acc + v.disponible, 0);
  }

  const filas = [...porClave.values()]
    .map((f) => ({
      clave: f.clave,
      plantilla_id: f.plantilla_id,
      nombre: f.nombre,
      cantidad_total: Number(f.total.toFixed(2)),
      promedio_semanal: Number((f.velocidadDiaria * 7).toFixed(2)),
      proyectar_cantidad: Number((f.velocidadDiaria * 7 * proyNum).toFixed(2)),
      ultima_semana: Number(f.ultima_semana.toFixed(2)),
      velocidad_diaria: Number(f.velocidadDiaria.toFixed(4)),
      modo_velocidad: f.modo,
      spike_promocional: Boolean(f.spikePromocional),
      confianza: f.confianza,
      dias_vendibles: f.diasVendibles,
      dias_foto: f.diasFoto,
      disponible_total: Number(f.disponible_total.toFixed(2)),
      en_camino_total: Number(f.en_camino_total.toFixed(2)),
      sugerido_total: f.sugerido_total,
      variantes: f.variantes,
    }))
    .sort((a, b) => b.promedio_semanal - a.promedio_semanal);
  return {
    semanas: semanasNum,
    proyectar: proyNum,
    desde: desdeIso,
    canal: canalSel,
    objetivo_dias: objetivoDias,
    lote_base: loteBase,
    filas,
    total_promedio_semanal: Number(filas.reduce((acc, f) => acc + f.promedio_semanal, 0).toFixed(2)),
  };
}

/**
 * Cuadro simple de mando de stock: por categoría, cada ítem (plantilla/
 * modelo) con sus variantes y el total disponible del ítem. Incluye solo
 * variantes con algún movimiento en existencias (físico, disponible o
 * reservado distinto de cero), para que el cuadro sea el resumen usable
 * en pantalla, en imagen y por el bot de Conversaciones.
 */
export function getCuadroStock() {
  const filas = getInventarioResumen()
    .filter((p) => Number(p.stock_fisico || 0) !== 0 || Number(p.stock_disponible || 0) !== 0 || Number(p.stock_reservado || 0) !== 0);
  const round2 = (n) => Number(Number(n || 0).toFixed(2));
  const topePorProducto = new Map();
  try {
    for (const r of new BaseRepository({ table: 'productos' }).query().select('id, tope_preventa').all()) {
      topePorProducto.set(Number(r.id), Math.max(0, Math.round(Number(r.tope_preventa || 0))));
    }
  } catch { /* sin columna de tope todavia: todo en cero */ }
  const enCaminoPorProducto = new Map();
  try {
    const ocVivas = new Set(new BaseRepository({ model: MODELS.ordenes_compra }).query().select('id, estado').all()
      .filter((o) => [ESTADOS_OC.ENVIADA, ESTADOS_OC.RECIBIDA_PARCIAL, ESTADOS_OC.FACTURADA].includes(String(o.estado || '')))
      .map((o) => Number(o.id)));
    if (ocVivas.size) {
      for (const l of new BaseRepository({ model: MODELS.orden_compra_lineas }).query().whereIn('orden_compra_id', [...ocVivas]).all()) {
        const pend = Math.max(0, Number(l.cantidad || 0) - Number(l.cantidad_recibida || 0));
        if (pend > 0) enCaminoPorProducto.set(Number(l.producto_id), (enCaminoPorProducto.get(Number(l.producto_id)) || 0) + pend);
      }
    }
    for (const o of ordenRepo.query().select('id, estado').whereIn('estado', [ESTADOS_ORDEN.PLANIFICADA, ESTADOS_ORDEN.EN_PROCESO]).all()) {
      const pedidas = new Map(ordenLineaRepo.query().select('producto_id, cantidad').where('orden_id', o.id).all().map((l) => [Number(l.producto_id), Number(l.cantidad || 0)]));
      const moveRepoLocal = new BaseRepository({ table: 'operaciones_stock' });
      const lineaOpRepo = new BaseRepository({ table: 'operacion_stock_lineas' });
      const opIds = moveRepoLocal.query().select('id').where('referencia_tipo', REFERENCIAS_TIPO.ORDEN).where('referencia_id', o.id).where('tipo', TIPOS_OPERACION_STOCK.RECEPCION).where('estado', ESTADOS_OP_STOCK.CONFIRMADO).all().map((x) => Number(x.id));
      const ingresada = new Map();
      if (opIds.length) {
        for (const l of lineaOpRepo.query().whereIn('operacion_id', opIds).all()) {
          ingresada.set(Number(l.producto_id), (ingresada.get(Number(l.producto_id)) || 0) + Number(l.cantidad || 0));
        }
      }
      for (const [pid, cant] of pedidas) {
        const pend = Math.max(0, cant - (ingresada.get(pid) || 0));
        if (pend > 0) enCaminoPorProducto.set(pid, (enCaminoPorProducto.get(pid) || 0) + pend);
      }
    }
  } catch { /* en camino es informativo */ }

  // Combinación por variante desde la tabla de variantes (fuente indexable);
  // el JSON del producto queda como respaldo si la fila no está sincronizada.
  const comboPorProducto = new Map();
  try {
    for (const r of new BaseRepository({ table: 'producto_variantes' }).query('pv')
      .select('pv.producto_id, v.atributo, v.valor')
      .innerJoin('variantes', 'v', 'v.id', 'pv.variante_id')
      .all()) {
      const pid = Number(r.producto_id);
      if (!comboPorProducto.has(pid)) comboPorProducto.set(pid, {});
      comboPorProducto.get(pid)[String(r.atributo)] = String(r.valor);
    }
  } catch { /* sin join de variantes: se usa el JSON de cada producto */ }

  const porCategoria = new Map();
  for (const p of filas) {
    const categoria = String(p.categoria || '').trim() || 'Sin categoría';
    if (!porCategoria.has(categoria)) porCategoria.set(categoria, new Map());
    const items = porCategoria.get(categoria);
    const itemKey = Number(p.plantilla_id || 0) || `prod:${p.id}`;
    if (!items.has(itemKey)) {
      items.set(itemKey, {
        plantilla_id: p.plantilla_id ? Number(p.plantilla_id) : null,
        item: String(p.plantilla_nombre || p.nombre || `Producto #${p.id}`),
        variantes: [],
        total: 0,
      });
    }
    const item = items.get(itemKey);
    let combinacion = comboPorProducto.get(Number(p.id)) || {};
    if (!Object.keys(combinacion).length) {
      try { combinacion = typeof p.combinacion_json === 'string' ? JSON.parse(p.combinacion_json || '{}') : (p.combinacion_json || {}); } catch { combinacion = {}; }
    }
    item.variantes.push({
      producto_id: Number(p.id),
      nombre: String(p.nombre || ''),
      sku: String(p.sku || ''),
      disponible: round2(p.stock_disponible),
      fisico: round2(p.stock_fisico),
      reservado: round2(p.stock_reservado),
      stock_minimo: round2(p.stock_minimo),
      tope_preventa: topePorProducto.get(Number(p.id)) || 0,
      en_camino: round2(enCaminoPorProducto.get(Number(p.id)) || 0),
      combinacion,
    });
    item.total = round2(item.total + Number(p.stock_disponible || 0));
  }
  const categorias = [...porCategoria.entries()]
    .map(([categoria, itemsMap]) => {
      const items = [...itemsMap.values()]
        .map((it) => ({ ...it, variantes: it.variantes.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) }))
        .sort((a, b) => a.item.localeCompare(b.item, 'es'));
      return {
        categoria,
        items,
        total: round2(items.reduce((acc, it) => acc + it.total, 0)),
        variantes_total: items.reduce((acc, it) => acc + it.variantes.length, 0),
      };
    })
    .sort((a, b) => {
      if (a.categoria === 'Sin categoría') return 1;
      if (b.categoria === 'Sin categoría') return -1;
      return a.categoria.localeCompare(b.categoria, 'es');
    });
  // Matrices por escala de talles: filas = modelo (+ resto de atributos),
  // columnas = valores del eje de talle, celdas = disponible (+ en camino / tope).
  const ORDEN_TALLE = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'UNICO', 'ÚNICO'];
  const ordenarTalles = (valores) => {
    const lista = [...valores];
    const todosNumericos = lista.every((v) => /^\d+(?:[.,]\d+)?$/.test(String(v).trim()));
    if (todosNumericos) return lista.sort((a, b) => Number(String(a).replace(',', '.')) - Number(String(b).replace(',', '.')));
    const peso = (v) => {
      const i = ORDEN_TALLE.indexOf(String(v).trim().toUpperCase());
      return i >= 0 ? i : 50;
    };
    return lista.sort((a, b) => peso(a) - peso(b) || String(a).localeCompare(String(b), 'es', { numeric: true }));
  };
  const matricesPorClave = new Map();
  for (const cat of categorias) {
    for (const item of cat.items) {
      const clavesAttr = [...new Set(item.variantes.flatMap((v) => Object.keys(v.combinacion || {})))];
      const attrTalle = clavesAttr.find((k) => /talle|size|medida/i.test(k)) || (clavesAttr.length === 1 ? clavesAttr[0] : null);
      const tallesItem = ordenarTalles(new Set(item.variantes.map((v) => attrTalle ? String(v.combinacion[attrTalle] ?? 'Único') : 'Único')));
      const firmaEscala = tallesItem.join('·');
      const claveMatriz = `${cat.categoria}|${attrTalle || 'sin-eje'}|${firmaEscala}`;
      if (!matricesPorClave.has(claveMatriz)) {
        matricesPorClave.set(claveMatriz, {
          categoria: cat.categoria,
          eje: attrTalle || 'Único',
          talles: tallesItem,
          filas: new Map(),
          total_fisico: 0,
        });
      }
      const matriz = matricesPorClave.get(claveMatriz);
      for (const t of tallesItem) if (!matriz.talles.includes(t)) matriz.talles.push(t);
      matriz.talles = ordenarTalles(new Set(matriz.talles));
      for (const v of item.variantes) {
        const resto = Object.entries(v.combinacion || {})
          .filter(([k]) => k !== attrTalle)
          .sort(([a], [b]) => a.localeCompare(b, 'es'))
          .map(([, val]) => String(val))
          .filter(Boolean)
          .join(' · ');
        const etiquetaFila = resto ? `${item.item} (${resto})` : item.item;
        const claveFila = `${item.plantilla_id}|${resto}`;
        if (!matriz.filas.has(claveFila)) matriz.filas.set(claveFila, { etiqueta: etiquetaFila, celdas: {}, total: 0 });
        const fila = matriz.filas.get(claveFila);
        const talle = attrTalle ? String(v.combinacion[attrTalle] ?? 'Único') : 'Único';
        fila.celdas[talle] = {
          producto_id: v.producto_id,
          disponible: v.disponible,
          en_camino: v.en_camino,
          tope_preventa: v.tope_preventa,
          stock_minimo: v.stock_minimo,
        };
        fila.total = round2(fila.total + v.disponible);
        matriz.total_fisico = round2(matriz.total_fisico + v.disponible);
      }
    }
  }
  const matrices = [...matricesPorClave.values()]
    .map((m) => ({ ...m, filas: [...m.filas.values()].sort((a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es')) }))
    .sort((a, b) => a.categoria.localeCompare(b.categoria, 'es') || a.eje.localeCompare(b.eje, 'es'));

  return {
    categorias,
    matrices,
    total_general: round2(categorias.reduce((acc, c) => acc + c.total, 0)),
    items_total: categorias.reduce((acc, c) => acc + c.items.length, 0),
    variantes_total: categorias.reduce((acc, c) => acc + c.variantes_total, 0),
  };
}
