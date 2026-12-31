#!/usr/bin/env node
/**
 * Crea (si falta) la plantilla PG compartida de la suite de tests: un
 * solo initDb por corrida en vez de uno por proceso/archivo. La usan
 * tests/helpers/isolatedDb.js (TEST_PG_TEMPLATE, default testtplshared)
 * y el step previo de CI, que le pasa un nombre único por run.
 */
import { asegurarPlantillaPg } from '../tests/helpers/isolatedDb.js';
import { closeAllConnections } from '../src/db.js';

const nombre = asegurarPlantillaPg();
console.log(`Plantilla PG de tests lista: ${nombre}`);
closeAllConnections();
process.exit(0);
