/**
 * Pruebas de la planilla de actividades (importar / exportar).
 *
 *   node scripts/test-import.js
 *
 * Usa el TypeScript del proyecto para cargar src/utils/*.ts (sin dependencias extra).
 */
require('./lib/ts-require');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const I = require('../src/utils/importCsv.ts');
const U = require('../src/utils/ubicaciones.ts');
const X = require('../src/utils/xlsx.ts');
const P = require('../src/utils/planillaXlsx.ts');
const K = require('../src/utils/categorias.ts');
const { CATEGORIES, CATEGORY_COLORS } = require('../src/types/index.ts');

let ok = 0, fallas = 0;
function test(nombre, fn) {
  try { fn(); ok++; console.log('  ok  ', nombre); }
  catch (e) { fallas++; console.log('  FALLA', nombre, '\n       ', e.message.split('\n').join('\n        ')); }
}

const SIN = { existentes: new Map() };
function fila(v) { return { ...I.filaVacia(), ...v }; }
function analizar(v, ctx = SIN) { return I.analizarFila(fila(v), 'nuevo1', ctx); }
function destino(v) {
  const a = analizar({ categoria: 'Informe', ...v });
  assert.strictEqual(a.estado, 'ok', `estado ${a.estado}: ${a.problemas.map(p => p.mensaje).join(' | ')}`);
  return a;
}
function csv(...lineas) { return lineas.join('\r\n'); }

console.log('\nLectura de CSV');

test('BOM, coma, comillas con comas y saltos de línea', () => {
  const t = '﻿' + csv(
    'ID,Mapa,Provincia,Departamento / Partido,Localidad / Ciudad,Categoría,Fecha,Contacto,Organización,Notas',
    ',,Córdoba,Capital,Córdoba,Informe,01/02/2026,"Pérez, Juan","Org ""X""","línea 1\nlínea 2, con coma"',
  );
  const r = I.leerPlanilla(t);
  assert.strictEqual(r.error, undefined);
  assert.strictEqual(r.filas.length, 1);
  const v = r.filas[0].valores;
  assert.strictEqual(v.contacto, 'Pérez, Juan');
  assert.strictEqual(v.organizacion, 'Org "X"');
  assert.strictEqual(v.notas, 'línea 1\nlínea 2, con coma');
  assert.strictEqual(r.filas[0].linea, 2);
});

test('separador ";" (Excel en castellano) detectado solo', () => {
  const t = csv('Provincia;Departamento / Partido;Localidad / Ciudad;Categoría;Fecha', 'Buenos Aires;Merlo;"Libertad; centro";Informe;3/4/26');
  assert.strictEqual(I.detectarSeparador(t), ';');
  const r = I.leerPlanilla(t);
  assert.strictEqual(r.filas[0].valores.departamento, 'Merlo');
  assert.strictEqual(r.filas[0].valores.localidad, 'Libertad; centro');
});

test('línea "sep=;" de Excel y filas vacías', () => {
  const r = I.leerPlanilla(csv('sep=;', 'Provincia;Categoría', ';', 'Salta;Informe', ''));
  assert.strictEqual(r.filas.length, 1);
  assert.strictEqual(r.filas[0].valores.provincia, 'Salta');
});

test('Windows-1252 (CSV común de Excel) y UTF-16', () => {
  const texto = 'Provincia,Categoría\r\nCórdoba,Relación política';
  const cp = Uint8Array.from([...texto].map(c => c.charCodeAt(0))); // latin1 == cp1252 para estos
  assert.strictEqual(I.decodificarBytes(cp), texto);
  const utf8 = new Uint8Array([0xEF, 0xBB, 0xBF, ...Buffer.from(texto, 'utf8')]);
  assert.strictEqual(I.decodificarBytes(utf8), texto);
  const u16 = new Uint8Array([0xFF, 0xFE, ...Buffer.from(texto, 'utf16le')]);
  assert.strictEqual(I.decodificarBytes(u16), texto);
  assert.deepStrictEqual([...I.base64ABytes(Buffer.from(utf8).toString('base64'))], [...utf8]);
});

test('encabezados con otras grafías y columnas desconocidas', () => {
  const r = I.leerPlanilla(csv('PROVINCIA,partido,localidad,categorias,Extra', 'Buenos Aires,Merlo,Libertad,Informe,x'));
  assert.strictEqual(r.filas[0].valores.departamento, 'Merlo');
  assert.strictEqual(r.filas[0].valores.categoria, 'Informe');
  assert.deepStrictEqual(r.ignoradas, ['Extra']);
});

test('formato de exportación viejo (Partido + Departamento / Partido)', () => {
  const r = I.leerPlanilla(csv('Partido,Departamento / Partido,Localidad / Ciudad,Categoría', 'Merlo,,Libertad,Informe', 'CABA,Comuna 1,,Informe'));
  assert.deepStrictEqual([r.filas[0].valores.provincia, r.filas[0].valores.departamento], ['Buenos Aires', 'Merlo']);
  assert.deepStrictEqual([r.filas[1].valores.provincia, r.filas[1].valores.departamento], ['CABA', 'Comuna 1']);
});

test('sin columna Provincia ni Ubicación: error claro', () => {
  assert.ok(I.leerPlanilla(csv('Nombre,Fecha', 'x,1/1/2026')).error);
});

console.log('\nCruce de nombres');

test('sin tildes ni mayúsculas', () => {
  const a = destino({ provincia: 'CORDOBA', departamento: 'rio cuarto', localidad: 'RIO CUARTO' });
  assert.strictEqual(a.entrada.departamento, 'Río Cuarto');
  assert.strictEqual(a.entrada.localidad, 'Río Cuarto');
});

test('variantes de CABA', () => {
  for (const p of ['CABA', 'C.A.B.A.', 'Capital Federal', 'Ciudad de Buenos Aires', 'Ciudad Autónoma de Buenos Aires']) {
    const a = destino({ provincia: p });
    assert.strictEqual(a.entrada.territoryId, 'caba', p);
    assert.strictEqual(a.entrada.mapType, 'amba', p);
  }
});

test('"Pdo. de Merlo", "Partido de Merlo", "Municipio de Morón"', () => {
  assert.strictEqual(destino({ provincia: 'Bs. As.', departamento: 'Pdo. de Merlo' }).entrada.territoryId, 'merlo');
  assert.strictEqual(destino({ provincia: 'Provincia de Buenos Aires', departamento: 'Partido de Merlo' }).entrada.territoryId, 'merlo');
  assert.strictEqual(destino({ provincia: 'PBA', departamento: 'Municipio de Morón' }).entrada.territoryId, 'moron');
});

test('números en palabras: Nueve de Julio, Veinticinco de Mayo, Tres de Febrero', () => {
  const a = destino({ provincia: 'Buenos Aires', departamento: 'Nueve de Julio' });
  assert.deepStrictEqual([a.entrada.mapType, a.entrada.departamento], ['buenosaires', '9 de Julio']);
  assert.strictEqual(destino({ provincia: 'Buenos Aires', departamento: 'Veinticinco de Mayo' }).entrada.departamento, '25 de Mayo');
  assert.strictEqual(destino({ provincia: 'Buenos Aires', departamento: '3 de Febrero' }).entrada.territoryId, 'tres-de-febrero');
  assert.strictEqual(destino({ provincia: 'Río Negro', departamento: 'Nueve de Julio' }).entrada.departamento, '9 de Julio');
});

test('abreviaturas y nombres de los mapas (Gral. Madariaga, Cnel. Rosales, Pilar)', () => {
  assert.strictEqual(destino({ provincia: 'Buenos Aires', departamento: 'Gral. Madariaga' }).entrada.departamento, 'General Juan Madariaga');
  assert.strictEqual(destino({ provincia: 'Buenos Aires', departamento: 'Cnel. Rosales' }).entrada.departamentoId, '06182');
  assert.strictEqual(destino({ provincia: 'Buenos Aires', departamento: 'Pilar' }).entrada.territoryId, 'partido-del-pilar');
});

test('localidad sin departamento: se completa si es única en la provincia', () => {
  const a = destino({ provincia: 'Buenos Aires', localidad: 'San Antonio de Padua' });
  assert.deepStrictEqual([a.entrada.mapType, a.entrada.territoryId, a.entrada.departamento], ['amba', 'merlo', 'Merlo']);
  const b = destino({ provincia: 'CABA', localidad: 'palermo' });
  assert.deepStrictEqual([b.entrada.departamento, b.entrada.localidad], ['Comuna 14', 'Palermo']);
});

test('localidad en la columna del partido ("Mar del Plata")', () => {
  const a = destino({ provincia: 'Buenos Aires', departamento: 'Mar del Plata' });
  assert.deepStrictEqual([a.entrada.territoryId, a.entrada.localidad], ['general-pueyrredon', 'Mar del Plata']);
  assert.ok(a.avisos.length);
});

test('comuna por número en CABA', () => {
  assert.strictEqual(destino({ provincia: 'CABA', departamento: '14' }).entrada.departamento, 'Comuna 14');
  assert.strictEqual(destino({ provincia: 'CABA', departamento: 'Comuna 01' }).entrada.departamento, 'Comuna 1');
});

test('localidad repetida en la provincia: pide elegir, con sugerencias', () => {
  // "Villa Mercedes" no; buscamos una localidad que exista en dos departamentos de Córdoba
  const { DEPARTAMENTOS, LOCALIDADES } = require('../src/data/localidades.ts');
  const cuenta = new Map();
  for (const d of DEPARTAMENTOS['14']) for (const l of LOCALIDADES[d[0]] ?? []) cuenta.set(l[1], (cuenta.get(l[1]) ?? 0) + 1);
  const repetida = [...cuenta].find(([, n]) => n > 1)[0];
  const a = analizar({ provincia: 'Córdoba', localidad: repetida, categoria: 'Informe' });
  assert.strictEqual(a.estado, 'revisar');
  assert.ok(a.problemas[0].sugerencias.length >= 2, 'sugiere cada una');
  const elegida = a.problemas[0].sugerencias[0];
  const b = analizar({ provincia: 'Córdoba', localidad: repetida, categoria: 'Informe', ...elegida.cambios });
  assert.strictEqual(b.estado, 'ok');
});

test('nombre mal escrito: sugiere los parecidos y la sugerencia lo arregla', () => {
  const a = analizar({ provincia: 'Buenos Aires', departamento: 'Lomas de Zamorra', categoria: 'Informe' });
  assert.strictEqual(a.estado, 'revisar');
  const s = a.problemas.find(p => p.campo === 'departamento').sugerencias[0];
  assert.strictEqual(s.etiqueta, 'Partido de Lomas de Zamora (Buenos Aires)');
  assert.strictEqual(analizar({ provincia: 'Buenos Aires', departamento: 'Lomas de Zamorra', categoria: 'Informe', ...s.cambios }).estado, 'ok');
  const p = analizar({ provincia: 'Cordova', categoria: 'Informe' });
  assert.strictEqual(p.problemas[0].sugerencias[0].etiqueta, 'Provincia de Córdoba');
  const l = analizar({ provincia: 'Buenos Aires', departamento: 'Merlo', localidad: 'Padua', categoria: 'Informe' });
  assert.ok(l.problemas[0].sugerencias.some(x => x.etiqueta === 'San Antonio de Padua (Merlo, Buenos Aires)'));
  // La lista para elegir es la de ubicaciones, y elegir aplica la etiqueta
  const pr = l.problemas[0];
  assert.strictEqual(pr.opciones.length, U.ubicaciones().length);
  assert.deepStrictEqual(pr.alElegir(['x', 'Merlo (Merlo, Buenos Aires)']), I.cambiosUbicacion('Merlo (Merlo, Buenos Aires)'));
  assert.ok(I.levenshtein('merlo', 'merla') === 1);
});

test('falta la provincia: error (rojo) con sugerencias por nombre', () => {
  const a = analizar({ localidad: 'Merlo', categoria: 'Informe' });
  assert.strictEqual(a.estado, 'error');
  const et = a.problemas[0].sugerencias.map(s => s.etiqueta);
  assert.ok(et.includes('Merlo (Merlo, Buenos Aires)') && et.includes('Merlo (Junín, San Luis)'), et.join(' | '));
  assert.strictEqual(analizar({ categoria: 'Informe' }).estado, 'error');
});

console.log('\nRuteo a los mapas');

test('provincia del interior -> Argentina', () => {
  const a = destino({ provincia: 'Córdoba', departamento: 'Capital' });
  assert.deepStrictEqual([a.entrada.mapType, a.entrada.territoryId, a.entrada.territoryName], ['argentina', 'cordoba', 'Córdoba']);
  assert.strictEqual(a.destinoTexto, 'Argentina > Córdoba > Capital');
});

test('CABA -> AMBA (caba)', () => {
  const a = destino({ provincia: 'CABA', localidad: 'Palermo' });
  assert.strictEqual(a.destinoTexto, 'AMBA > CABA > Comuna 14 > Palermo');
});

test('partido del AMBA -> AMBA; otro partido -> Buenos Aires', () => {
  const a = destino({ provincia: 'Buenos Aires', departamento: 'Merlo', localidad: 'Libertad' });
  assert.deepStrictEqual([a.entrada.mapType, a.entrada.territoryId, a.destinoTexto], ['amba', 'merlo', 'AMBA > Merlo > Libertad']);
  const b = destino({ provincia: 'Buenos Aires', departamento: 'Tandil' });
  assert.deepStrictEqual([b.entrada.mapType, b.entrada.territoryId], ['buenosaires', 'tandil']);
  assert.strictEqual(b.entrada.departamentoId, '06791');
});

test('Mapa = Argentina con provincia de Buenos Aires -> mapa Argentina con partido y localidad', () => {
  const a = destino({ mapa: 'Argentina', provincia: 'Buenos Aires', departamento: 'Merlo', localidad: 'Libertad' });
  assert.deepStrictEqual([a.entrada.mapType, a.entrada.territoryId, a.entrada.departamento, a.entrada.localidad],
    ['argentina', 'buenos-aires', 'Merlo', 'Libertad']);
  assert.strictEqual(destino({ mapa: 'argentina', provincia: 'CABA' }).entrada.territoryId, 'ciudad-de-buenos-aires');
});

test('Mapa = Buenos Aires con partido del AMBA se respeta', () => {
  const a = destino({ mapa: 'Buenos Aires', provincia: 'Buenos Aires', departamento: 'Merlo' });
  assert.deepStrictEqual([a.entrada.mapType, a.entrada.territoryId], ['buenosaires', 'merlo']);
});

test('Mapa incompatible: AMBA + Tandil, AMBA + Córdoba, Buenos Aires + CABA, mapa desconocido', () => {
  for (const v of [
    { mapa: 'AMBA', provincia: 'Buenos Aires', departamento: 'Tandil' },
    { mapa: 'AMBA', provincia: 'Córdoba' },
    { mapa: 'Buenos Aires', provincia: 'CABA' },
    { mapa: 'Uruguay', provincia: 'Córdoba' },
  ]) {
    const a = analizar({ categoria: 'Informe', ...v });
    assert.strictEqual(a.estado, 'revisar', JSON.stringify(v));
    assert.ok(a.problemas.some(p => p.campo === 'mapa' && p.sugerencias.length), JSON.stringify(v));
  }
});

test('provincia de Buenos Aires sin partido -> mapa Argentina con aviso', () => {
  for (const cat of ['Visitada con reuniones', 'Centros Juveniles']) {
    const a = analizar({ provincia: 'Buenos Aires', categoria: cat });
    assert.deepStrictEqual([a.estado, a.entrada.mapType, a.entrada.territoryId], ['ok', 'argentina', 'buenos-aires']);
    assert.ok(a.avisos.some(t => /Sin partido/.test(t)));
  }
  // Con Mapa = Buenos Aires o AMBA sí falta el partido
  const b = analizar({ mapa: 'AMBA', provincia: 'Buenos Aires', categoria: 'Informe' });
  assert.ok(b.problemas.some(p => p.campo === 'departamento' && /Falta el partido/.test(p.mensaje)));
});

test('partido con una sola localidad: se completa sola (como en el formulario)', () => {
  const { LOCALIDADES, PARTIDO_GEOREF } = require('../src/data/localidades.ts');
  const unico = Object.entries(PARTIDO_GEOREF).find(([, g]) => (LOCALIDADES[g] ?? []).length === 1);
  if (!unico) return;
  const dep = require('../src/data/localidades.ts').DEPARTAMENTOS['06'].find(d => d[0] === unico[1]);
  const a = destino({ provincia: 'Buenos Aires', departamento: dep[1] });
  assert.strictEqual(a.entrada.localidadId, LOCALIDADES[unico[1]][0][0]);
});

console.log('\nCategorías y fechas');

test('categorías: separador " / ", nombres con "/", varias', () => {
  const a = destino({ provincia: 'CABA', categoria: 'Relación política / Charlas/Actividades / informe' });
  assert.deepStrictEqual(a.entrada.categories, ['Relación política', 'Charlas/Actividades', 'Informe']);
  const b = destino({ provincia: 'Salta', categoria: 'Relación político/institucional, Visitada con reuniones' });
  assert.deepStrictEqual(b.entrada.categories, ['Relación político/institucional', 'Visitada con reuniones']);
});

test('categorías compartidas: cualquiera vale en cualquier mapa', () => {
  assert.strictEqual(CATEGORIES.length, 9);
  assert.strictEqual(new Set(CATEGORIES).size, 9);
  for (const v of [{ provincia: 'Córdoba' }, { provincia: 'CABA' }, { provincia: 'Buenos Aires', departamento: 'Tandil' }]) {
    const a = destino({ ...v, categoria: 'Centros Juveniles / Visitada con reuniones / Relación político/institucional' });
    assert.deepStrictEqual(a.entrada.categories, ['Centros Juveniles', 'Visitada con reuniones', 'Relación político/institucional']);
  }
});

test('categoría desconocida: a revisar, ofrece crearla y sugiere la parecida', () => {
  const a = analizar({ provincia: 'Córdoba', categoria: 'Informe / Talleres' });
  assert.strictEqual(a.estado, 'revisar');
  const p = a.problemas.find(x => x.campo === 'categoria');
  assert.deepStrictEqual(p.categoriasNuevas, ['Talleres']);
  assert.deepStrictEqual(p.categoriasPermitidas, K.categoriasActuales());
  // Un nombre con "/" que no se reconoce queda entero
  assert.deepStrictEqual(I.parsearCategorias('Charlas/Talleres').desconocidas, ['Charlas/Talleres']);
  assert.deepStrictEqual(I.parsearCategorias('Informe/Charlas/Actividades').validas, ['Informe', 'Charlas/Actividades']);
  const b = analizar({ provincia: 'CABA', categoria: 'Relacion politca' });
  assert.strictEqual(b.problemas[0].sugerencias[0].cambios.categoria, 'Relación política');
  assert.strictEqual(analizar({ provincia: 'CABA', categoria: '' }).problemas[0].mensaje, 'Falta la categoría.');
  assert.strictEqual(analizar({ provincia: 'CABA', categoria: 'informe' }).entrada.categories[0], 'Informe');
});

test('fechas válidas', () => {
  assert.strictEqual(I.parsearFecha('15/03/2026'), '2026-03-15');
  assert.strictEqual(I.parsearFecha('5/3/26'), '2026-03-05');
  assert.strictEqual(I.parsearFecha('05-03-2026'), '2026-03-05');
  assert.strictEqual(I.parsearFecha('2026-03-05'), '2026-03-05');
  assert.strictEqual(I.parsearFecha('46096'), '2026-03-15'); // serie de Excel
  assert.strictEqual(I.parsearFecha(''), '');
  assert.strictEqual(I.parsearFecha('29/02/2024'), '2024-02-29');
});

test('fechas inválidas: a revisar', () => {
  for (const f of ['31/02/2026', '13/13/2026', 'mañana', '2026/15/01', '29/02/2025']) {
    assert.strictEqual(I.parsearFecha(f), null, f);
  }
  const a = analizar({ provincia: 'Salta', categoria: 'Informe', fecha: '31/02/2026' });
  assert.deepStrictEqual([a.estado, a.problemas[0].campo], ['revisar', 'fecha']);
});

test('fecha de Excel como número: se muestra DD/MM/AAAA y se guarda AAAA-MM-DD (xlsx y CSV)', () => {
  assert.strictEqual(I.normalizarFechaLeida('46715'), '24/11/2027');
  assert.strictEqual(I.normalizarFechaLeida('46347.75'), '21/11/2026');
  assert.strictEqual(I.normalizarFechaLeida('2026-03-15T00:00:00'), '15/03/2026');
  assert.strictEqual(I.normalizarFechaLeida('15/03/2026'), '15/03/2026');
  // Celda numérica con formato de fecha en un .xlsx
  const bytes = X.escribirXlsx([{ nombre: 'Carga', filas: [['Ubicación', 'Categoría', 'Fecha'], ['CABA', 'Informe', 46715]], columnasFecha: [2] }]);
  const r = I.leerFilasPlanilla(X.leerXlsx(bytes).filas);
  assert.strictEqual(r.filas[0].valores.fecha, '24/11/2027');
  assert.strictEqual(I.analizarFila(r.filas[0].valores, 'x', SIN).entrada.visitDate, '2027-11-24');
  // Texto numérico en un CSV
  const c = I.leerPlanilla(csv('Ubicación,Categoría,Fecha', 'CABA,Informe,46347'));
  assert.strictEqual(c.filas[0].valores.fecha, '21/11/2026');
  assert.strictEqual(I.analizarFila(c.filas[0].valores, 'x', SIN).entrada.visitDate, '2026-11-21');
});

console.log('\nUbicación (lista única)');

const lista = U.ubicaciones();

test('etiquetas únicas, ordenadas, sin guiones como separador', () => {
  const et = lista.map(u => u.etiqueta);
  assert.strictEqual(new Set(et).size, et.length);
  assert.strictEqual(new Set(lista.map(u => U.ubicaciones().indexOf(u))).size, et.length);
  const { normalizar } = require('../src/data/territorioGeo.ts');
  for (let i = 1; i < et.length; i++) assert.ok(normalizar(et[i - 1]) <= normalizar(et[i]), `orden ${et[i - 1]} / ${et[i]}`);
  const { LOCALIDADES, DEPARTAMENTOS } = require('../src/data/localidades.ts');
  const total = 24 + Object.values(DEPARTAMENTOS).flat().length + Object.values(LOCALIDADES).flat().length;
  assert.strictEqual(et.length, total);
  // Nombres oficiales con " - " se conservan; el formato no agrega guiones
  assert.ok(et.some(e => e.startsWith('El Corcovado - El Torreón (')));
});

test('caso Merlo: las dos localidades y el partido', () => {
  const merlo = lista.filter(u => /merlo/i.test(u.etiqueta)).map(u => u.etiqueta);
  for (const e of ['Merlo (Merlo, Buenos Aires)', 'Merlo (Junín, San Luis)', 'Partido de Merlo (Buenos Aires)', 'San Antonio de Padua (Merlo, Buenos Aires)']) {
    assert.ok(merlo.includes(e), e);
  }
  const porNombre = I.buscarUbicacionPorNombre('merlo').map(u => u.etiqueta);
  assert.deepStrictEqual(porNombre.sort(), ['Merlo (Junín, San Luis)', 'Merlo (Merlo, Buenos Aires)', 'Partido de Merlo (Buenos Aires)']);
  const a = analizar({ ubicacion: 'Merlo', categoria: 'Informe' });
  assert.strictEqual(a.estado, 'revisar');
  assert.strictEqual(a.problemas[0].sugerencias.length, 3);
});

test('búsqueda de cada tipo de etiqueta', () => {
  const casos = [
    ['Merlo (Merlo, Buenos Aires)', 'amba', 'merlo', 'Merlo', 'Merlo'],
    ['Merlo (Junín, San Luis)', 'argentina', 'san-luis', 'Junín', 'Merlo'],
    ['Partido de Merlo (Buenos Aires)', 'amba', 'merlo', 'Merlo', ''],
    ['Partido de Tandil (Buenos Aires)', 'buenosaires', 'tandil', 'Tandil', ''],
    ['Palermo (Comuna 14, CABA)', 'amba', 'caba', 'Comuna 14', 'Palermo'],
    ['Comuna 14 (CABA)', 'amba', 'caba', 'Comuna 14', ''],
    ['Departamento Junín (San Luis)', 'argentina', 'san-luis', 'Junín', ''],
    ['Provincia de San Luis', 'argentina', 'san-luis', '', ''],
    ['CABA', 'amba', 'caba', '', ''],
    ['Provincia de Buenos Aires', 'argentina', 'buenos-aires', '', ''],
    ['Ushuaia (Ushuaia, Tierra del Fuego)', 'argentina', 'tierra-del-fuego', 'Ushuaia', 'Ushuaia'],
  ];
  for (const [et, mapa, terr, dep, loc] of casos) {
    assert.ok(U.ubicacionPorEtiqueta(et), `existe ${et}`);
    const a = destino({ ubicacion: et });
    assert.deepStrictEqual([a.entrada.mapType, a.entrada.territoryId, a.entrada.departamento, a.entrada.localidad], [mapa, terr, dep, loc], et);
  }
});

test('todas las etiquetas se encuentran y llegan a un destino (categoría Informe)', () => {
  let n = 0;
  for (const u of lista) {
    assert.strictEqual(U.ubicacionPorEtiqueta(u.etiqueta), u);
    const a = analizar({ ubicacion: u.etiqueta, categoria: 'Informe' });
    assert.strictEqual(a.estado, 'ok', `${u.etiqueta}: ${a.problemas.map(p => p.mensaje).join(' | ')}`);
    // Exportar esa actividad vuelve a dar la misma etiqueta (salvo partidos de una sola localidad, que se completa)
    const vuelta = I.filaDeEntrada(a.entrada).ubicacion;
    const autocompletada = u.tipo === 'departamento' && a.entrada.localidadId;
    assert.strictEqual(vuelta, autocompletada ? U.ubicacionDe(u.provincia[0], null, a.entrada.localidadId).etiqueta : u.etiqueta);
    n++;
  }
  assert.strictEqual(n, lista.length);
});

test('etiqueta escrita a mano (sin tildes, otra forma): se interpreta o se sugiere', () => {
  assert.strictEqual(destino({ ubicacion: 'merlo (merlo, buenos aires)' }).entrada.localidad, 'Merlo');
  assert.strictEqual(destino({ ubicacion: 'Libertad (Pdo. de Merlo, Bs. As.)' }).entrada.localidad, 'Libertad');
  assert.strictEqual(destino({ ubicacion: 'Córdoba' }).entrada.territoryId, 'cordoba');
  const parentesis = lista.find(u => u.localidad && u.localidad[1].includes('('));
  assert.strictEqual(destino({ ubicacion: parentesis.etiqueta }).entrada.localidadId, parentesis.localidad[0]);
  assert.strictEqual(U.descomponerEtiqueta(parentesis.etiqueta).localidad, parentesis.localidad[1]);
});

test('Ubicación y columnas separadas distintas: a revisar con las dos opciones', () => {
  const a = analizar({ ubicacion: 'Merlo (Merlo, Buenos Aires)', provincia: 'Buenos Aires', departamento: 'Merlo', localidad: 'Libertad', categoria: 'Informe' });
  assert.strictEqual(a.estado, 'revisar');
  const [usarUb, usarCols] = a.problemas[0].sugerencias;
  assert.strictEqual(analizar({ ubicacion: 'Merlo (Merlo, Buenos Aires)', provincia: 'Buenos Aires', departamento: 'Merlo', localidad: 'Libertad', categoria: 'Informe', ...usarCols.cambios }).entrada.localidad, 'Libertad');
  assert.strictEqual(analizar({ ubicacion: 'Merlo (Merlo, Buenos Aires)', provincia: 'Buenos Aires', departamento: 'Merlo', localidad: 'Libertad', categoria: 'Informe', ...usarUb.cambios }).entrada.localidad, 'Merlo');
  // Iguales: sin problema
  assert.strictEqual(analizar({ ubicacion: 'Libertad (Merlo, Buenos Aires)', provincia: 'Buenos Aires', departamento: 'Merlo', localidad: 'Libertad', categoria: 'Informe' }).estado, 'ok');
});

console.log('\nIDs, repetidas e ida y vuelta');

function entradaEjemplo(over) {
  return {
    entryId: 'abc123', territoryId: 'merlo', mapType: 'amba', territoryName: 'Merlo',
    categories: ['Relación política', 'Charlas/Actividades'], customCategory: '', visitDate: '2026-03-05',
    contact: 'Juan, "el Tano"', organization: 'Org; con punto y coma', notes: 'Primera línea\nSegunda línea',
    images: ['https://x/storage/v1/object/public/entry-images/u/abc123/1.jpg'],
    departamentoId: '06539', departamento: 'Merlo', localidadId: '0653901005', localidad: 'San Antonio de Padua',
    createdAt: '2026-03-05T12:00:00.000Z', ...over,
  };
}

const guardadas = [
  entradaEjemplo(),
  entradaEjemplo({ entryId: 'e2', mapType: 'argentina', territoryId: 'cordoba', territoryName: 'Córdoba', categories: ['Visitada con reuniones'], departamentoId: '14014', departamento: 'Capital', localidadId: '', localidad: '', images: [] }),
  entradaEjemplo({ entryId: 'e3', mapType: 'buenosaires', territoryId: 'nueve-de-julio', territoryName: 'Nueve de Julio', categories: ['Informe'], departamentoId: '06588', departamento: '9 de Julio', localidadId: '', localidad: '', visitDate: '' }),
  entradaEjemplo({ entryId: 'e4', mapType: 'amba', territoryId: 'caba', territoryName: 'CABA', categories: ['Centros Juveniles'], departamentoId: '02098', departamento: 'Comuna 14', localidadId: '0209801001', localidad: 'Palermo' }),
  entradaEjemplo({ entryId: 'e5', mapType: 'argentina', territoryId: 'buenos-aires', territoryName: 'Buenos Aires', categories: ['Informe'], departamentoId: '06539', departamento: 'Merlo', localidadId: '06539010', localidad: 'Merlo' }),
  entradaEjemplo({ entryId: 'e6', mapType: 'argentina', territoryId: 'salta', territoryName: 'Salta', categories: ['Informe'], departamentoId: '', departamento: '', localidadId: '', localidad: '' }),
  entradaEjemplo({ entryId: 'e7', mapType: 'buenosaires', territoryId: 'merlo', territoryName: 'Merlo', categories: ['Informe'], departamentoId: '06539', departamento: 'Merlo', localidadId: '', localidad: '' }),
  entradaEjemplo({ entryId: 'e8', mapType: 'argentina', territoryId: 'tierra-del-fuego', territoryName: 'Tierra del Fuego, Antártida e Islas del Atlántico Sur', categories: ['Informe'], departamentoId: '94015', departamento: 'Ushuaia', localidadId: '', localidad: '' }),
];
const existentes = new Map(guardadas.map(e => [e.entryId, e]));
// Comuna 14 / Palermo: ids reales
{
  const pal = U.ubicacionPorEtiqueta('Palermo (Comuna 14, CABA)');
  guardadas[3].departamentoId = pal.departamento[0];
  guardadas[3].localidadId = pal.localidad[0];
}

function reimportar(filas) {
  return filas.map((f, i) => I.analizarFila(f.valores, 'n' + i, { existentes }));
}

test('ida y vuelta CSV: exportar -> importar da las mismas actividades (actualiza)', () => {
  const texto = I.csvDeEntradas(guardadas);
  assert.ok(texto.startsWith('﻿ID,Mapa,Ubicación,Provincia,'));
  const r = I.leerPlanilla(texto);
  assert.strictEqual(r.filas.length, guardadas.length);
  reimportar(r.filas).forEach((a, i) => {
    assert.strictEqual(a.estado, 'ok', `fila ${i}: ${a.problemas.map(p => p.mensaje).join(' | ')}`);
    assert.strictEqual(a.accion, 'actualizar');
    assert.deepStrictEqual(a.entrada, guardadas[i]);
  });
});

test('ida y vuelta CSV guardado por Excel en castellano (";" y Windows-1252)', () => {
  const texto = I.csvDeEntradas(guardadas).replace(/^﻿/, '');
  const filas = I.parsearCsv(texto);
  const conPuntoYComa = filas.map(f => f.map(c => (/[";\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(';')).join('\r\n');
  const bytes = Uint8Array.from([...conPuntoYComa].map(c => c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 63));
  const r = I.leerPlanilla(I.decodificarBytes(bytes));
  reimportar(r.filas).forEach((a, i) => assert.deepStrictEqual(a.entrada, guardadas[i]));
});

test('ida y vuelta .xlsx: exportar -> leer -> importar da lo mismo', () => {
  const bytes = P.exportacionXlsx(guardadas);
  const libro = X.leerXlsx(bytes);
  assert.strictEqual(libro.hoja, 'Carga');
  assert.deepStrictEqual(libro.hojas.map(h => [h.nombre, h.oculta]), [['Carga', false], ['Instrucciones', false], ['Listas', true]]);
  const r = I.leerFilasPlanilla(libro.filas);
  assert.strictEqual(r.filas.length, guardadas.length);
  reimportar(r.filas).forEach((a, i) => {
    assert.strictEqual(a.estado, 'ok', a.problemas.map(p => p.mensaje).join(' | '));
    assert.deepStrictEqual(a.entrada, guardadas[i]);
  });
});

test('ID: existente actualiza, desconocido crea con aviso, EJEMPLO marcado, repetido', () => {
  const a = analizar({ id: 'zzz', provincia: 'Salta', categoria: 'Informe' }, { existentes });
  assert.deepStrictEqual([a.accion, a.entrada.entryId], ['crear', 'nuevo1']);
  assert.ok(a.avisos.some(t => /no es de una actividad tuya/.test(t)));
  assert.ok(analizar({ id: 'EJEMPLO', provincia: 'Salta', categoria: 'Informe' }).ejemplo);
  const rep = I.idsRepetidos([fila({ id: 'e2' }), fila({ id: 'e2' }), fila({ id: 'EJEMPLO' }), fila({ id: 'EJEMPLO' })]);
  assert.deepStrictEqual([...rep], [1]);
  const b = I.analizarFila(fila({ id: 'e2', provincia: 'Salta', categoria: 'Informe' }), 'otro', { existentes, ignorarId: true });
  assert.deepStrictEqual([b.accion, b.entrada.entryId], ['crear', 'otro']);
});

test('repetidas: avisa (no bloquea) contra guardadas y dentro del archivo', () => {
  const v = { provincia: 'Salta', categoria: 'Informe', fecha: '05/03/2026', organizacion: 'org; con punto y coma', contacto: 'Juan, "el Tano"' };
  const a = I.analizarFila(fila(v), 'x1', { existentes });
  const b = I.analizarFila(fila(v), 'x2', { existentes });
  const c = I.analizarFila(fila({ ...v, contacto: 'Otro' }), 'x3', { existentes });
  const av = I.avisosRepetidas([a.entrada, b.entrada, c.entrada], [2, 3, 4], existentes);
  assert.ok(/ya hay una actividad igual en Salta/.test(av[0]));
  assert.ok(/fila 2 del archivo/.test(av[1]));
  assert.strictEqual(av[2], undefined);
});

console.log('\nCategorías nuevas');

test('buscar sin tildes ni mayúsculas y validar nombres', () => {
  assert.strictEqual(K.buscarCategoria('  RELACION POLITICA ', CATEGORIES), 'Relación política');
  assert.strictEqual(K.buscarCategoria('charlas / actividades', CATEGORIES), 'Charlas/Actividades');
  assert.strictEqual(K.buscarCategoria('Talleres', CATEGORIES), undefined);
  assert.ok(K.problemaNombreCategoria('a, b'));
  assert.ok(K.problemaNombreCategoria('a / b'));
  assert.ok(K.problemaNombreCategoria('   '));
  assert.strictEqual(K.problemaNombreCategoria('Mesa de gestión'), null);
});

test('colores: los de base no cambian, los nuevos no se repiten', () => {
  for (const c of CATEGORIES) assert.deepStrictEqual(K.colorCategoria(c), CATEGORY_COLORS[c]);
  const usados = Object.values(CATEGORY_COLORS).map(c => c.stroke);
  const nuevos = [];
  for (let i = 0; i < 60; i++) {
    const c = K.elegirColor([...usados, ...nuevos]);
    assert.ok(/^#[0-9A-F]{6}$/.test(c), c);
    assert.ok(!usados.includes(c) && !nuevos.includes(c), `repetido ${c}`);
    nuevos.push(c);
  }
  const col = K.coloresDesde('#AD1457');
  assert.deepStrictEqual([col.stroke, col.chip], ['#AD1457', '#AD1457']);
  assert.ok(/^#[0-9A-F]{6}$/.test(col.fill) && /^#[0-9A-F]{6}$/.test(col.light));
});

test('unir con la base: sin repetidas, las de base primero y con su color', () => {
  const e = K.unirCategorias([
    { name: 'Informe', color: '#000000' },
    { name: 'Mesa de gestión', color: '#AD1457' },
    { name: 'mesa de gestion ', color: '#5D4037' },
    { name: 'Talleres', color: null },
  ]);
  assert.deepStrictEqual(e.lista, [...CATEGORIES, 'Mesa de gestión', 'Talleres']);
  assert.strictEqual(e.colores['Informe'].stroke, CATEGORY_COLORS['Informe'].stroke);
  assert.strictEqual(e.colores['Mesa de gestión'].stroke, '#AD1457');
  assert.notStrictEqual(e.colores['Talleres'].stroke, '#AD1457');
});

test('crear una categoría arregla todas las filas que la usan', () => {
  const filas = [
    fila({ provincia: 'Córdoba', categoria: 'Talleres' }),
    fila({ provincia: 'CABA', categoria: 'Informe / talleres' }),
    fila({ provincia: 'Salta', categoria: 'Otra cosa' }),
  ];
  const antes = filas.map(f => I.analizarFila(f, 'x', SIN));
  assert.deepStrictEqual(antes.map(a => a.estado), ['revisar', 'revisar', 'revisar']);
  let avisos = 0;
  const desuscribir = K.suscribirCategorias(() => avisos++);
  const creada = K.agregarCategoria('Talleres', K.elegirColor(K.coloresUsados()));
  desuscribir();
  assert.strictEqual(creada, 'Talleres');
  assert.strictEqual(avisos, 1);
  assert.strictEqual(K.agregarCategoria('TALLERES', '#000000'), 'Talleres', 'no se duplica');
  const despues = filas.map(f => I.analizarFila(f, 'x', SIN));
  assert.deepStrictEqual(despues.map(a => a.estado), ['ok', 'ok', 'revisar']);
  assert.deepStrictEqual(despues[1].entrada.categories, ['Informe', 'Talleres']);
  // La planilla modelo armada en el momento ya la trae en el desplegable
  const listas = X.leerXlsx(P.plantillaXlsx(), 'Listas').filas.slice(1).map(f => f[1]).filter(Boolean);
  assert.deepStrictEqual(listas, [...CATEGORIES, 'Talleres']);
  // Recargar desde la base conserva la creada aunque todavía no venga
  K.establecerCategorias([]);
  assert.ok(K.categoriasActuales().includes('Talleres'));
});

console.log('\nPlanilla modelo');

test('el archivo publicado (public/) está al día con el generador', () => {
  const publicado = fs.readFileSync(path.join(__dirname, '..', 'public', P.NOMBRE_PLANTILLA));
  assert.ok(Buffer.from(P.plantillaXlsx(CATEGORIES)).equals(publicado), 'correr: node scripts/generate-template.js');
});

test('modelo .xlsx: hojas, encabezados, validaciones y ejemplos que importan bien', () => {
  const bytes = P.plantillaXlsx();
  const libro = X.leerXlsx(bytes);
  assert.deepStrictEqual(libro.filas[0], ['ID', 'Mapa', 'Ubicación', 'Categoría', 'Fecha', 'Contacto', 'Organización', 'Notas']);
  const r = I.leerFilasPlanilla(libro.filas);
  assert.strictEqual(r.filas.length, 3);
  r.filas.forEach(f => {
    const a = I.analizarFila(f.valores, 'x', SIN);
    assert.ok(a.ejemplo);
    assert.strictEqual(a.estado, 'ok', a.problemas.map(p => p.mensaje).join(' | '));
  });
  const { unzipSync, strFromU8 } = require('fflate');
  const z = unzipSync(bytes);
  const hoja = strFromU8(z['xl/worksheets/sheet1.xml']);
  assert.ok(hoja.includes(`<formula1>Listas!$A$2:$A$${lista.length + 1}</formula1>`));
  assert.ok(/type="date"[^>]*sqref="E2:E1000"/.test(hoja));
  assert.ok(/errorStyle="warning"[^>]*sqref="D2:D1000"/.test(hoja));
  const listas = X.leerXlsx(bytes, 'Listas').filas.slice(1).map(f => f[0]).filter(Boolean);
  assert.deepStrictEqual(listas, lista.map(u => u.etiqueta));
});

test('modelo CSV (celular) con las mismas columnas', () => {
  const r = I.leerPlanilla(I.csvPlantilla());
  assert.strictEqual(r.filas.length, 3);
  assert.ok(r.filas.every(f => I.analizarFila(f.valores, 'x', SIN).estado === 'ok'));
});

console.log(`\n${ok} pruebas ok, ${fallas} fallas\n`);
process.exit(fallas ? 1 : 0);
