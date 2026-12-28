import test from 'node:test';
import assert from 'node:assert/strict';

import { pasoDe, valorTrasStep, expandirColumnasStepper } from '../public/lib/engine/sheetSteps.js';

test('Stepper de grilla: paso efectivo y valor tras sumar/restar con clamp', () => {
  assert.equal(pasoDe({ step: 2 }), 2);
  assert.equal(pasoDe({ step: 0.01 }), 0.01);
  assert.equal(pasoDe({}), 1);
  assert.equal(pasoDe({ step: 0 }), 1);
  assert.equal(pasoDe(null), 1);

  // Cantidades enteras
  assert.equal(valorTrasStep({ step: 1, min: 0 }, 0, 1), 1);
  assert.equal(valorTrasStep({ step: 1, min: 0 }, 0, -1), 0);
  assert.equal(valorTrasStep({ step: 1, min: 0 }, 5, -1), 4);
  // Alt = ×10 lo aplica el caller multiplicando dir
  assert.equal(valorTrasStep({ step: 1, min: 0 }, 5, 10), 15);
  assert.equal(valorTrasStep({ step: 2, max: 10 }, 9, 1), 10);
  // Importes decimales: sin error de punto flotante
  assert.equal(valorTrasStep({ step: 0.01 }, 0.1, 1), 0.11);
  assert.equal(valorTrasStep({ step: 0.1 }, 0.2, -1), 0.1);
  // Valores no numéricos cuentan como 0
  assert.equal(valorTrasStep({ step: 1 }, '', 1), 1);
  assert.equal(valorTrasStep({ step: 1 }, null, -1), -1);
});

test('Stepper de grilla: la expansión inserta columna de acciones separada tras la numérica', () => {
  const cols = expandirColumnasStepper([
    { key: 'sku', label: 'Código', type: 'readonly' },
    { key: 'variante', label: 'Variante', type: 'readonly' },
    { key: 'cantidad', label: 'Cantidad', type: 'number', step: 1, stepper: true },
    { key: 'importe', label: 'Importe', type: 'number', step: 0.01 },
  ]);
  assert.deepEqual(cols.map(c => c.key), ['sku', 'variante', 'cantidad', '__step_cantidad', 'importe']);
  const accion = cols[3];
  assert.equal(accion.__stepperFor, 'cantidad');
  assert.equal(accion.label, 'Acciones');
  assert.equal(accion.type, 'readonly');
  assert.equal(accion.resizable, false);
  // La numérica conserva su identidad (el stepper ya no va inline)
  assert.equal(cols[2].stepper, true);

  // Label configurable y sin stepper queda igual
  const custom = expandirColumnasStepper([
    { key: 'precio', label: 'Precio', type: 'number', stepper: true, stepperLabel: 'Ajuste' },
  ]);
  assert.equal(custom[1].label, 'Ajuste');
  assert.equal(custom[1].__stepperFor, 'precio');
  const sinStepper = expandirColumnasStepper([{ key: 'x', label: 'X', type: 'number' }]);
  assert.equal(sinStepper.length, 1);
  // Stepper en columna no numérica no expande
  const texto = expandirColumnasStepper([{ key: 't', label: 'T', type: 'text', stepper: true }]);
  assert.equal(texto.length, 1);
});
