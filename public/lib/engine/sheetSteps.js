// Helpers puros del stepper numérico del motor de grillas: paso efectivo,
// valor tras sumar/restar (con clamp min/max) y expansión de columnas con
// una columna sintética de acciones (−/+) separada de la celda numérica.

export function pasoDe(col) {
  const s = Number(col?.step);
  return Number.isFinite(s) && s !== 0 ? Math.abs(s) : 1;
}

export function valorTrasStep(col, actual, dir = 1) {
  const cur = Number(actual) || 0;
  const mult = Number(dir) || 0;
  let next = Math.round((cur + mult * pasoDe(col)) * 1e6) / 1e6;
  if (col?.min !== undefined && col?.min !== null) next = Math.max(Number(col.min), next);
  if (col?.max !== undefined && col?.max !== null) next = Math.min(Number(col.max), next);
  return next;
}

// Inserta, tras cada columna numérica con `stepper: true`, una columna
// sintética de solo lectura con los botones −/+. La columna sintética lleva
// `__stepperFor` (key de la columna numérica destino) y nunca es editable.
export function expandirColumnasStepper(columns) {
  const out = [];
  for (const col of columns || []) {
    out.push(col);
    if (col?.stepper && col.type === 'number') {
      out.push({
        key: `__step_${col.key}`,
        label: col.stepperLabel || 'Acciones',
        type: 'readonly',
        align: 'center',
        nowrap: true,
        width: col.stepperWidth || 92,
        resizable: false,
        __stepperFor: col.key,
        __stepperLabel: col.label || '',
      });
    }
  }
  return out;
}
