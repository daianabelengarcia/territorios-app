/**
 * Genera la planilla modelo (public/planilla-modelo-territorios.xlsx) a partir
 * de las listas oficiales de src/data/localidades.ts, con el mismo código que
 * usa la app (src/utils/planillaXlsx.ts).
 *
 *   node scripts/generate-template.js
 *
 * Volver a correrlo si cambian las listas (scripts/update-localidades.js) o las
 * categorías. scripts/test-import.js verifica que el archivo esté al día.
 */
require('./lib/ts-require');
const fs = require('fs');
const path = require('path');
const { plantillaXlsx, NOMBRE_PLANTILLA } = require('../src/utils/planillaXlsx.ts');

const destino = path.join(__dirname, '..', 'public', NOMBRE_PLANTILLA);
fs.mkdirSync(path.dirname(destino), { recursive: true });
const bytes = plantillaXlsx();
fs.writeFileSync(destino, bytes);
console.log(`Planilla modelo: ${path.relative(process.cwd(), destino)} (${(bytes.length / 1024).toFixed(0)} KB)`);
