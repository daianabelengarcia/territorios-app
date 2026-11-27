/**
 * update-localidades.js
 *
 * Genera src/data/localidades.ts con las listas oficiales de departamentos /
 * partidos / comunas y localidades de cada provincia, a partir del Servicio de
 * Normalizacion de Datos Geograficos de Argentina (Georef, datos.gob.ar,
 * IGN / INDEC, licencia CC BY 4.0).
 *
 * Uso (desde la raiz del proyecto, Node 18+):
 *   node scripts/update-localidades.js
 *   node scripts/update-localidades.js --dir carpeta/con/csv   (usa CSV locales)
 *
 * Detras de un proxy: NODE_USE_ENV_PROXY=1 node scripts/update-localidades.js
 *
 * Orden de fuentes:
 *   1. API oficial: https://apis.datos.gob.ar/georef/api/v2.0/<recurso>.csv
 *   2. Si no responde, copias en GitHub (fijadas por commit):
 *      - infoponia/infoponia maestros/datos/georef_2026-11-18 (provincias y
 *        localidades bajadas de la API oficial el 18/11/2026; ya sin las
 *        "Entidad" que repiten el nombre de otra localidad del mismo depto.)
 *      - JuaniSarmiento/proptech config/georef/departamentos.json (los 529
 *        departamentos oficiales; la copia de infoponia omite 2 sin localidades)
 *
 * Nivel elegido: "localidades" de Georef (localidades simples, componentes de
 * localidades compuestas y entidades, ~3.900). Son pueblos, ciudades y barrios
 * reconocibles (en CABA, los barrios). No se usan "asentamientos" porque suman
 * parajes rurales, estancias y puestos que inflan las listas.
 *
 * Tambien genera el mapeo de los ids de partidos de los mapas de la app
 * (buenosaires-geojson.ts, amba-geojson.ts) a ids de departamento de Georef,
 * y avisa si algun territorio no se pudo emparejar.
 */

const fs   = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT  = path.join(ROOT, 'src', 'data', 'localidades.ts');

const OFICIAL = 'https://apis.datos.gob.ar/georef/api/v2.0/';
const INFOPONIA = 'https://raw.githubusercontent.com/infoponia/infoponia/4872439d9f37a3b49ba13b933f9b219b4395f483/maestros/datos/georef_2026-11-18/';
const PROPTECH_DEPTOS = 'https://raw.githubusercontent.com/JuaniSarmiento/proptech/6459637f4277853b813a699b190948f7a0d84140/config/georef/departamentos.json';

// ─── Utilidades ───────────────────────────────────────────────────────────────

function norm(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** CSV simple con comillas dobles (formato de Georef). */
function parseCSV(text) {
  const rows = [];
  let row = [], cur = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  const [head, ...rest] = rows;
  return rest.map(r => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

// ─── Fuentes ──────────────────────────────────────────────────────────────────

/** Saca las "Entidad" que repiten el nombre de otra localidad del mismo depto. */
function sinEntidadesRepetidas(locs) {
  const reales = new Set(locs.filter(l => l.categoria !== 'Entidad').map(l => l.depto + '|' + norm(l.nombre)));
  return locs.filter(l => !(l.categoria === 'Entidad' && reales.has(l.depto + '|' + norm(l.nombre))));
}

async function desdeOficial() {
  const [p, d, l] = await Promise.all(['provincias', 'departamentos', 'localidades'].map(r => get(`${OFICIAL}${r}.csv`)));
  const prov = parseCSV(p).map(x => ({ id: x.id, nombre: x.nombre }));
  const deps = parseCSV(d).map(x => ({ id: x.id, nombre: x.nombre, prov: x.provincia_id }));
  const locs = sinEntidadesRepetidas(parseCSV(l).map(x => ({
    id: x.id, nombre: x.nombre, depto: x.departamento_id, categoria: x.categoria,
  })));
  return { prov, deps, locs, fuente: `${OFICIAL} (descargado ${new Date().toISOString().slice(0, 10)})` };
}

async function desdeCopias() {
  const [p, l, d] = await Promise.all([get(INFOPONIA + 'provincias.csv'), get(INFOPONIA + 'localidades.csv'), get(PROPTECH_DEPTOS)]);
  return desdeTextos(p, l, d, `Georef v2 (copia del 18/11/2026: ${INFOPONIA} + ${PROPTECH_DEPTOS})`);
}

function desdeTextos(p, l, d, fuente) {
  const prov = parseCSV(p).map(x => ({ id: x.id_georef ?? x.id, nombre: x.nombre }));
  const locs = parseCSV(l).map(x => ({ id: x.id_georef ?? x.id, nombre: x.nombre, depto: x.departamento_id_georef ?? x.departamento_id }));
  const deps = (d.trim().startsWith('[') ? JSON.parse(d) : parseCSV(d))
    .map(x => ({ id: x.id_georef ?? x.id, nombre: x.nombre, prov: x.provincia_id_georef ?? x.provincia_id }));
  return { prov, deps, locs, fuente };
}

function desdeCarpeta(dir) {
  const leer = f => fs.readFileSync(path.join(dir, f), 'utf8');
  const depFile = fs.existsSync(path.join(dir, 'departamentos.json')) ? 'departamentos.json' : 'departamentos.csv';
  return desdeTextos(leer('provincias.csv'), leer('localidades.csv'), leer(depFile), `archivos locales en ${dir}`);
}

// ─── Territorios de la app ────────────────────────────────────────────────────

function territorios(file) {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'data', file), 'utf8');
  const re = /id:\s*'([^']+)',\s*name:\s*'([^']+)'/g;
  const out = []; let m;
  while ((m = re.exec(src))) out.push({ id: m[1], name: m[2] });
  return out;
}

// Nombres de la app que difieren del nombre oficial (normalizados)
const ALIAS = {
  'ciudad de buenos aires': 'ciudad autonoma de buenos aires',
  'caba': 'ciudad autonoma de buenos aires',
  'tierra del fuego': 'tierra del fuego antartida e islas del atlantico sur',
  'coronel rosales': 'coronel de marina leonardo rosales',
  'coronel de marina l rosales': 'coronel de marina leonardo rosales',
  'general madariaga': 'general juan madariaga',
  'nueve de julio': '9 de julio',
  'veinticinco de mayo': '25 de mayo',
  'partido del pilar': 'pilar',
  'tres de febrero': 'tres de febrero',
  'jose c paz': 'jose c paz',
};

function buscar(lista, nombre) {
  const n = norm(nombre);
  const k = ALIAS[n] ?? n;
  return lista.find(x => norm(x.nombre) === k);
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const i = process.argv.indexOf('--dir');
  let data;
  if (i > 0) data = desdeCarpeta(process.argv[i + 1]);
  else {
    try { data = await desdeOficial(); }
    catch (e) {
      console.warn('API oficial no disponible (' + (e.cause?.code ?? e.message) + '), uso las copias en GitHub.');
      data = await desdeCopias();
    }
  }
  const { prov, deps, locs, fuente } = data;
  const cmp = (a, b) => a.nombre.localeCompare(b.nombre, 'es', { numeric: true });
  const errores = [];

  // Provincias de la app -> id Georef
  const provApp = {};
  for (const t of territorios('argentina-geojson.ts')) {
    const p = buscar(prov, t.name);
    if (p) provApp[t.id] = p.id; else errores.push(`provincia ${t.id} (${t.name})`);
  }

  // Departamentos por provincia, localidades por departamento
  const depsPorProv = {};
  for (const d of [...deps].sort(cmp)) (depsPorProv[d.prov] ??= []).push([d.id, d.nombre]);
  const locsPorDep = {};
  for (const l of [...locs].sort(cmp)) (locsPorDep[l.depto] ??= []).push([l.id, l.nombre]);

  // Partidos de los mapas de Bs. As. y AMBA -> id de departamento
  const pba = deps.filter(d => d.prov === '06');
  const partidos = {};
  const mapas = [['buenosaires-geojson.ts', 'buenosaires'], ['amba-geojson.ts', 'amba']];
  for (const [file, mapa] of mapas) {
    for (const t of territorios(file)) {
      if (t.id === 'caba') continue; // CABA se trata como provincia (comunas -> barrios)
      const d = buscar(pba, t.name);
      if (!d) { errores.push(`partido ${mapa}/${t.id} (${t.name})`); continue; }
      if (partidos[t.id] && partidos[t.id] !== d.id) errores.push(`partido ${t.id} con dos ids distintos`);
      partidos[t.id] = d.id;
    }
  }

  const sinLocs = deps.filter(d => !locsPorDep[d.id]).map(d => `${d.id} ${d.nombre}`);
  const huerfanas = locs.filter(l => !deps.some(d => d.id === l.depto)).length;

  const ts = `/**
 * Departamentos / partidos / comunas y localidades oficiales de Argentina.
 * Fuente: Servicio de Normalizacion de Datos Geograficos (Georef, datos.gob.ar,
 * IGN / INDEC), licencia CC BY 4.0. ${fuente}
 * Nivel: "localidades" de Georef (sin asentamientos rurales).
 * Totales: ${prov.length} provincias, ${deps.length} departamentos, ${locs.length} localidades.
 *
 * ARCHIVO GENERADO por scripts/update-localidades.js - no editar a mano.
 */

/** [id Georef, nombre oficial] */
export type GeoItem = [string, string];

/** id de provincia de la app (argentina-geojson.ts) -> id Georef de provincia */
export const PROVINCIA_GEOREF: Record<string, string> = ${JSON.stringify(provApp)};

/** id de partido de la app (buenosaires-geojson.ts / amba-geojson.ts) -> id Georef de departamento */
export const PARTIDO_GEOREF: Record<string, string> = ${JSON.stringify(partidos)};

/** id Georef de provincia -> departamentos (ordenados por nombre) */
export const DEPARTAMENTOS: Record<string, GeoItem[]> = ${JSON.stringify(depsPorProv)};

/** id Georef de departamento -> localidades (ordenadas por nombre) */
export const LOCALIDADES: Record<string, GeoItem[]> = ${JSON.stringify(locsPorDep)};
`;
  fs.writeFileSync(OUT, ts, 'utf8');

  console.log(`Fuente: ${fuente}`);
  console.log(`${prov.length} provincias, ${deps.length} departamentos (PBA ${pba.length}, CABA ${deps.filter(d => d.prov === '02').length}), ${locs.length} localidades`);
  console.log(`Partidos de la app emparejados: ${Object.keys(partidos).length}`);
  if (sinLocs.length) console.log(`Departamentos sin localidades en la fuente: ${sinLocs.join(', ')}`);
  if (huerfanas) console.log(`Localidades con departamento desconocido: ${huerfanas}`);
  console.log(`Escrito ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
  if (errores.length) {
    console.error('SIN EMPAREJAR:\n  ' + errores.join('\n  '));
    process.exit(1);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
