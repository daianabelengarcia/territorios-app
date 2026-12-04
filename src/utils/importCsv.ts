/**
 * Planilla unificada de actividades (CSV): formato, lectura, cruce con las
 * listas oficiales (Georef) y armado de las entradas a guardar.
 *
 * Todo es puro (sin React Native ni Supabase) para poder probarlo con Node:
 * ver scripts/test-import.js.
 */
import {
  VisitEntry, MapType, Category,
} from '../types';
import {
  categoriasActuales, claveCategoria, limpiarNombreCategoria, problemaNombreCategoria,
} from './categorias';
import { GeoItem, PROVINCIA_GEOREF, PARTIDO_GEOREF, DEPARTAMENTOS, LOCALIDADES } from '../data/localidades';
import { normalizar } from '../data/territorioGeo';
import argentinaGeoJSON from '../data/argentina-geojson';
import buenosAiresGeoJSON from '../data/buenosaires-geojson';
import ambaGeoJSON from '../data/amba-geojson';
import {
  PROVINCIAS, ID_CABA_ARG, ID_PBA_ARG, CABA_GEOREF, PBA_GEOREF, Ubicacion,
  ubicaciones, opcionesUbicacion, ubicacionPorEtiqueta, ubicacionPorClave, ubicacionDe,
  descomponerEtiqueta,
} from './ubicaciones';

export { PROVINCIAS };

// ── Formato ───────────────────────────────────────────────────────────────────

export type Campo =
  | 'id' | 'mapa' | 'ubicacion' | 'provincia' | 'departamento' | 'localidad'
  | 'categoria' | 'fecha' | 'contacto' | 'organizacion' | 'notas';

export type FilaPlanilla = Record<Campo, string>;

/** Columnas de la exportación (ida y vuelta), en orden */
export const CAMPOS: Campo[] = [
  'id', 'mapa', 'ubicacion', 'provincia', 'departamento', 'localidad',
  'categoria', 'fecha', 'contacto', 'organizacion', 'notas',
];

/** Columnas de la planilla modelo: una sola columna de lugar (Ubicación) */
export const CAMPOS_PLANTILLA: Campo[] = [
  'id', 'mapa', 'ubicacion', 'categoria', 'fecha', 'contacto', 'organizacion', 'notas',
];

/** Encabezado de cada columna */
export const TITULO_CAMPO: Record<Campo, string> = {
  id: 'ID',
  mapa: 'Mapa',
  ubicacion: 'Ubicación',
  provincia: 'Provincia',
  departamento: 'Departamento / Partido',
  localidad: 'Localidad / Ciudad',
  categoria: 'Categoría',
  fecha: 'Fecha',
  contacto: 'Contacto',
  organizacion: 'Organización',
  notas: 'Notas',
};

export const COLUMNAS: string[] = CAMPOS.map(c => TITULO_CAMPO[c]);

export const MAPA_LABEL: Record<MapType, string> = {
  argentina:   'Argentina',
  buenosaires: 'Buenos Aires',
  amba:        'AMBA',
};

/** Valor de la columna ID que marca las filas de ejemplo de la planilla modelo */
export const ID_EJEMPLO = 'EJEMPLO';

export function filaVacia(): FilaPlanilla {
  return {
    id: '', mapa: '', ubicacion: '', provincia: '', departamento: '', localidad: '',
    categoria: '', fecha: '', contacto: '', organizacion: '', notas: '',
  };
}

// ── Datos geográficos de la app ──────────────────────────────────────────────

const NOMBRE_ARG: Record<string, string> = {};
for (const f of argentinaGeoJSON.features) NOMBRE_ARG[f.properties.id] = f.properties.name;
const NOMBRE_BA: Record<string, string> = {};
for (const f of buenosAiresGeoJSON.features) NOMBRE_BA[f.properties.id] = f.properties.name;
const NOMBRE_AMBA: Record<string, string> = {};
for (const f of ambaGeoJSON.features) NOMBRE_AMBA[f.properties.id] = f.properties.name;

/** id Georef de departamento -> id de partido en los mapas Buenos Aires / AMBA */
const PARTIDO_POR_GEOREF: Record<string, string> = {};
for (const [appId, georef] of Object.entries(PARTIDO_GEOREF)) PARTIDO_POR_GEOREF[georef] = appId;

/** ids Georef de los 24 partidos del AMBA (según amba-geojson.ts) */
const AMBA_GEOREF = new Set(
  ambaGeoJSON.features
    .map(f => PARTIDO_GEOREF[f.properties.id as string])
    .filter(Boolean),
);

/** Partidos del AMBA como lista oficial [id Georef, nombre] */
export const PARTIDOS_AMBA: GeoItem[] =
  (DEPARTAMENTOS[PBA_GEOREF] ?? []).filter(d => AMBA_GEOREF.has(d[0]));

/** Nombres alternativos de provincias */
const ALIAS_PROVINCIA: Record<string, string[]> = {
  [ID_CABA_ARG]: [
    'CABA', 'C.A.B.A.', 'Capital Federal', 'Ciudad de Buenos Aires',
    'Ciudad Autónoma de Buenos Aires', 'Ciudad Autonoma', 'Ciudad Autónoma de Bs. As.',
  ],
  [ID_PBA_ARG]: ['Buenos Aires', 'PBA', 'Provincia de Buenos Aires', 'Bs. As.'],
  'tierra-del-fuego': ['Tierra del Fuego', 'Tierra del Fuego, Antártida e Islas del Atlántico Sur'],
};

/** Nombres alternativos de partidos bonaerenses (id Georef -> nombres) */
const ALIAS_DEPARTAMENTO: Record<string, string[]> = {
  '06182': ['Coronel Rosales'],
  '06315': ['General Madariaga', 'Madariaga'],
  '06638': ['Partido del Pilar'],
  '06357': ['Pueyrredón'],
};
// Los nombres de los mapas también valen (ej. "General Madariaga")
for (const [appId, georef] of Object.entries(PARTIDO_GEOREF)) {
  const n = NOMBRE_BA[appId] ?? NOMBRE_AMBA[appId];
  if (n) (ALIAS_DEPARTAMENTO[georef] ??= []).push(n);
}

// ── Normalización y parecido ─────────────────────────────────────────────────

const NUMEROS: Record<string, string> = {
  uno: '1', primero: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5', seis: '6',
  siete: '7', ocho: '8', nueve: '9', diez: '10', once: '11', doce: '12', trece: '13',
  catorce: '14', quince: '15', veinte: '20', veinticinco: '25', treinta: '30',
};

const ABREVIATURAS: Record<string, string> = {
  gral: 'general', pte: 'presidente', pres: 'presidente', cnel: 'coronel',
  tte: 'teniente', dr: 'doctor', gdor: 'gobernador', cmte: 'comandante',
  sgto: 'sargento', sta: 'santa', sto: 'santo', pto: 'puerto', cdad: 'ciudad',
  ing: 'ingeniero', av: 'avenida',
};

/** Clave de comparación: sin tildes, minúsculas, sin puntuación, números en cifras. */
export function clave(s: string): string {
  let t = normalizar(s ?? '')
    .replace(/[º°ª]/g, ' ')
    .replace(/[.,;:'"´`’‘()\[\]\-_/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  t = t.split(' ').map(w => NUMEROS[w] ?? ABREVIATURAS[w] ?? w).join(' ');
  t = t.replace(/\b(\d+)(ro|ero|er|do|to|vo|no|mo)\b/g, '$1'); // 1ro, 2do, 9no
  t = t.replace(/\b0+(\d)/g, '$1');                             // Comuna 01
  t = t.replace(/\bbs as\b|\bbsas\b|\bbs aires\b/g, 'buenos aires');
  return t;
}

const compacta = (k: string) => k.replace(/ /g, '');

const PREFIJO_PROVINCIA = /^(provincia|pcia|prov|pvcia) (de |del )?/;
const PREFIJO_DEPTO = /^(partido|pdo|municipio|municipalidad|departamento|depto|dpto|dto|distrito) (de |del )?/;

function claveProvincia(s: string): string {
  return compacta(clave(s).replace(PREFIJO_PROVINCIA, ''));
}
function claveDepto(s: string, provGeoref?: string): string {
  let k = clave(s).replace(PREFIJO_DEPTO, '');
  if (provGeoref === CABA_GEOREF) {
    const m = /^(?:c|com|comuna)? ?(\d+)$/.exec(k);
    if (m) k = `comuna ${m[1]}`;
  }
  return compacta(k);
}
function claveLocalidad(s: string): string {
  return compacta(clave(s).replace(/^(localidad|ciudad de|barrio) /, ''));
}

/** Distancia de Levenshtein (edición) */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[b.length];
}

interface Candidato<T> { claves: string[]; item: T }

/** Busca coincidencias exactas (por clave) y, si no hay, los nombres más parecidos. */
function buscar<T>(
  candidatos: Candidato<T>[], k: string, max = 5,
): { exactos: T[]; parecidos: T[] } {
  const exactos: T[] = [];
  for (const c of candidatos) if (c.claves.includes(k)) exactos.push(c.item);
  if (exactos.length || !k) return { exactos, parecidos: [] };

  const puntajes: { item: T; d: number }[] = [];
  for (const c of candidatos) {
    let mejor = Infinity;
    for (const ck of c.claves) {
      let d = levenshtein(k, ck);
      // "contiene" cuenta como bastante parecido
      if (k.length >= 4 && ck.length >= 4 && (ck.includes(k) || k.includes(ck))) {
        d = Math.min(d, 1.5 + Math.abs(ck.length - k.length) / 100);
      }
      mejor = Math.min(mejor, d);
    }
    const tope = Math.max(2, Math.floor(k.length * 0.34));
    if (mejor <= tope) puntajes.push({ item: c.item, d: mejor });
  }
  puntajes.sort((a, b) => a.d - b.d);
  return { exactos, parecidos: puntajes.slice(0, max).map(p => p.item) };
}

// Índices (se arman una sola vez, a pedido)

const candProvincias: Candidato<GeoItem>[] = PROVINCIAS.map(p => ({
  item: p,
  claves: [...new Set([p[1], NOMBRE_ARG[p[0]], ...(ALIAS_PROVINCIA[p[0]] ?? [])].map(claveProvincia))],
}));

const cacheDeptos: Record<string, Candidato<GeoItem>[]> = {};
function candDeptos(prov: string): Candidato<GeoItem>[] {
  return cacheDeptos[prov] ??= (DEPARTAMENTOS[prov] ?? []).map(d => ({
    item: d,
    claves: [...new Set([d[1], ...(ALIAS_DEPARTAMENTO[d[0]] ?? [])].map(n => claveDepto(n, prov)))],
  }));
}

interface LocDep { loc: GeoItem; dep: GeoItem }
const cacheLocsDep: Record<string, Candidato<GeoItem>[]> = {};
function candLocalidades(dep: string): Candidato<GeoItem>[] {
  return cacheLocsDep[dep] ??= (LOCALIDADES[dep] ?? []).map(l => ({ item: l, claves: [claveLocalidad(l[1])] }));
}
const cacheLocsProv: Record<string, Candidato<LocDep>[]> = {};
function candLocalidadesProv(prov: string): Candidato<LocDep>[] {
  return cacheLocsProv[prov] ??= (DEPARTAMENTOS[prov] ?? []).flatMap(dep =>
    (LOCALIDADES[dep[0]] ?? []).map(loc => ({ item: { loc, dep }, claves: [claveLocalidad(loc[1])] })));
}

/** Búsqueda por nombre en todas las ubicaciones del país (ej. "Merlo" -> las dos Merlo y el partido) */
let candNombres: Candidato<Ubicacion>[] | null = null;
export function buscarUbicacionPorNombre(texto: string, max = 8): Ubicacion[] {
  candNombres ??= ubicaciones().map(u => {
    const nombre = u.localidad?.[1] ?? u.departamento?.[1] ?? u.provincia[1];
    return { item: u, claves: [claveLocalidad(nombre)] };
  });
  const r = buscar(candNombres, claveLocalidad(texto), max);
  return r.exactos.length ? r.exactos.slice(0, max) : r.parecidos;
}

export function buscarProvincia(s: string) {
  return buscar(candProvincias, claveProvincia(s));
}
export function buscarDepartamento(prov: string, s: string) {
  return buscar(candDeptos(prov), claveDepto(s, prov));
}

// ── Lectura del archivo ──────────────────────────────────────────────────────

const CP1252: Record<number, number> = {
  0x80: 0x20AC, 0x82: 0x201A, 0x83: 0x0192, 0x84: 0x201E, 0x85: 0x2026, 0x86: 0x2020,
  0x87: 0x2021, 0x88: 0x02C6, 0x89: 0x2030, 0x8A: 0x0160, 0x8B: 0x2039, 0x8C: 0x0152,
  0x8E: 0x017D, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201C, 0x94: 0x201D, 0x95: 0x2022,
  0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02DC, 0x99: 0x2122, 0x9A: 0x0161, 0x9B: 0x203A,
  0x9C: 0x0153, 0x9E: 0x017E, 0x9F: 0x0178,
};

function utf8Estricto(b: Uint8Array, desde: number): string | null {
  const cps: number[] = [];
  let i = desde;
  while (i < b.length) {
    const c = b[i];
    let cp: number, n: number;
    if (c < 0x80) { cp = c; n = 0; }
    else if (c >= 0xC2 && c <= 0xDF) { cp = c & 0x1F; n = 1; }
    else if (c >= 0xE0 && c <= 0xEF) { cp = c & 0x0F; n = 2; }
    else if (c >= 0xF0 && c <= 0xF4) { cp = c & 0x07; n = 3; }
    else return null;
    if (i + n >= b.length + (n ? 0 : 1)) return null;
    for (let k = 1; k <= n; k++) {
      const cc = b[i + k];
      if (cc === undefined || (cc & 0xC0) !== 0x80) return null;
      cp = (cp << 6) | (cc & 0x3F);
    }
    if ((n === 2 && cp < 0x800) || (n === 3 && (cp < 0x10000 || cp > 0x10FFFF))) return null;
    cps.push(cp);
    i += n + 1;
  }
  let s = '';
  for (let k = 0; k < cps.length; k += 4096) s += String.fromCodePoint(...cps.slice(k, k + 4096));
  return s;
}

/**
 * Pasa los bytes del archivo a texto. UTF-8 (con o sin BOM), UTF-16 con BOM
 * ("Texto Unicode" de Excel) y, si no es UTF-8 válido, Windows-1252 (el "CSV"
 * común de Excel en castellano).
 */
export function decodificarBytes(b: Uint8Array): string {
  if (b.length >= 2 && b[0] === 0xFF && b[1] === 0xFE) {
    let s = '';
    for (let i = 2; i + 1 < b.length; i += 2) s += String.fromCharCode(b[i] | (b[i + 1] << 8));
    return s;
  }
  if (b.length >= 2 && b[0] === 0xFE && b[1] === 0xFF) {
    let s = '';
    for (let i = 2; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
    return s;
  }
  const bom = b.length >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF;
  const utf8 = utf8Estricto(b, bom ? 3 : 0);
  if (utf8 !== null) return utf8;
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(CP1252[b[i]] ?? b[i]);
  return s;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Base64 -> bytes (para leer archivos en el celular) */
export function base64ABytes(s: string): Uint8Array {
  const limpio = s.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((limpio.length * 3) / 4));
  let buf = 0, bits = 0, j = 0;
  for (let i = 0; i < limpio.length; i++) {
    buf = (buf << 6) | B64.indexOf(limpio[i]);
    bits += 6;
    if (bits >= 8) { bits -= 8; out[j++] = (buf >> bits) & 0xFF; }
  }
  return out.slice(0, j);
}

/** Detecta si los bytes son un Excel (.xlsx es un zip "PK", .xls viejo empieza con D0 CF) */
export function esArchivoExcel(b: Uint8Array): boolean {
  return (b.length > 3 && b[0] === 0x50 && b[1] === 0x4B && b[2] === 0x03 && b[3] === 0x04)
    || (b.length > 3 && b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0);
}

/** Separador más probable mirando la primera línea (fuera de comillas). */
export function detectarSeparador(texto: string): string {
  const cuenta: Record<string, number> = { ',': 0, ';': 0, '\t': 0 };
  let comillas = false;
  for (const ch of texto) {
    if (ch === '"') comillas = !comillas;
    else if (!comillas && (ch === '\n' || ch === '\r')) break;
    else if (!comillas && ch in cuenta) cuenta[ch]++;
  }
  let mejor = ',';
  for (const s of [';', '\t']) if (cuenta[s] > cuenta[mejor]) mejor = s;
  return mejor;
}

/** CSV -> filas de celdas. Respeta comillas, "" escapadas y saltos de línea dentro de celdas. */
export function parsearCsv(textoOriginal: string, separador?: string): string[][] {
  let texto = textoOriginal.replace(/^﻿/, '');
  const sep = /^sep=(.)\r?\n/i.exec(texto);
  if (sep) texto = texto.slice(sep[0].length);
  const d = separador ?? (sep ? sep[1] : detectarSeparador(texto));

  const filas: string[][] = [];
  let fila: string[] = [];
  let celda = '';
  let comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (comillas) {
      if (ch === '"') {
        if (texto[i + 1] === '"') { celda += '"'; i++; }
        else comillas = false;
      } else celda += ch;
    } else if (ch === '"' && celda === '') {
      comillas = true;
    } else if (ch === d) {
      fila.push(celda); celda = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      fila.push(celda); celda = '';
      filas.push(fila); fila = [];
    } else celda += ch;
  }
  if (celda !== '' || fila.length) { fila.push(celda); filas.push(fila); }
  return filas;
}

/** Encabezado (normalizado, sin espacios) -> campo */
const ENCABEZADOS: Record<string, Campo> = {
  id: 'id', codigo: 'id',
  mapa: 'mapa',
  ubicacion: 'ubicacion', ubicacionbuscar: 'ubicacion', lugar: 'ubicacion',
  provincia: 'provincia', jurisdiccion: 'provincia',
  departamentopartido: 'departamento', departamento: 'departamento', partidodepartamento: 'departamento',
  departamentopartidocomuna: 'departamento', comuna: 'departamento', municipio: 'departamento',
  localidadciudad: 'localidad', localidad: 'localidad', ciudad: 'localidad',
  localidadbarrio: 'localidad', barrio: 'localidad',
  categoria: 'categoria', categorias: 'categoria',
  fecha: 'fecha', fechadevisita: 'fecha',
  contacto: 'contacto', contactos: 'contacto',
  organizacion: 'organizacion', organizaciones: 'organizacion', institucion: 'organizacion',
  notas: 'notas', nota: 'notas', observaciones: 'notas',
};

export interface FilaLeida {
  /** Número de fila en la planilla (el encabezado es la 1) */
  linea: number;
  valores: FilaPlanilla;
}

export interface LecturaPlanilla {
  filas: FilaLeida[];
  error?: string;
  /** Columnas del archivo que no se reconocieron (se ignoran) */
  ignoradas: string[];
}

/** Lee el texto CSV de la planilla y devuelve las filas con sus valores por campo. */
export function leerPlanilla(texto: string): LecturaPlanilla {
  return leerFilasPlanilla(parsearCsv(texto));
}

/** Igual que leerPlanilla pero desde celdas ya separadas (ej. de un .xlsx). */
export function leerFilasPlanilla(filas: string[][]): LecturaPlanilla {
  const esVacia = (f: string[]) => f.every(c => !c.trim());
  const iEnc = filas.findIndex(f => !esVacia(f));
  if (iEnc < 0) return { filas: [], ignoradas: [], error: 'El archivo está vacío.' };

  const enc = filas[iEnc].map(h => compacta(clave(h)));
  const tieneDepto = enc.some(h => ENCABEZADOS[h] === 'departamento');
  const indices: Partial<Record<Campo, number>> = {};
  let iPartidoViejo = -1;
  const ignoradas: string[] = [];
  enc.forEach((h, i) => {
    if (h === 'partido') {
      // Exportaciones viejas: "Partido" era el territorio y había otra columna "Departamento / Partido"
      if (tieneDepto) iPartidoViejo = i; else indices.departamento ??= i;
      return;
    }
    const campo = ENCABEZADOS[h];
    if (campo && indices[campo] === undefined) indices[campo] = i;
    else if (h) ignoradas.push(filas[iEnc][i].trim());
  });

  if (indices.provincia === undefined && indices.ubicacion === undefined && iPartidoViejo < 0) {
    return {
      filas: [], ignoradas,
      error: 'No se encontró la columna "Ubicación" ni la columna "Provincia". La primera fila tiene que tener los encabezados de la planilla modelo.',
    };
  }

  const leidas: FilaLeida[] = [];
  for (let r = iEnc + 1; r < filas.length; r++) {
    const f = filas[r];
    const v = filaVacia();
    for (const c of CAMPOS) {
      const i = indices[c];
      if (i !== undefined) v[c] = String(f[i] ?? '').trim();
    }
    if (iPartidoViejo >= 0) {
      const p = (f[iPartidoViejo] ?? '').trim();
      const esCaba = p && buscarProvincia(p).exactos[0]?.[0] === ID_CABA_ARG;
      if (!v.provincia && p) v.provincia = esCaba ? 'CABA' : 'Buenos Aires';
      if (!v.departamento && p && !esCaba) v.departamento = p;
    }
    // Fecha guardada como número de serie de Excel (celda de fecha): se muestra como DD/MM/AAAA
    v.fecha = normalizarFechaLeida(v.fecha);
    if (CAMPOS.every(c => c === 'id' || !v[c])) continue; // fila vacía
    leidas.push({ linea: r + 1, valores: v });
  }
  return { filas: leidas, ignoradas };
}

// ── Mapa, categorías y fecha ─────────────────────────────────────────────────

/** Valor de la columna Mapa -> tipo de mapa; null = vacío (automático); undefined = no se reconoce */
export function parsearMapa(s: string): MapType | null | undefined {
  const k = compacta(clave(s));
  if (!k || k === 'auto' || k === 'automatico') return null;
  if (['argentina', 'republicaargentina', 'pais', 'nacional', 'mapaargentina'].includes(k)) return 'argentina';
  if (['buenosaires', 'provinciadebuenosaires', 'pba', 'mapabuenosaires', 'provincia', 'bonaerense'].includes(k)) return 'buenosaires';
  if (['amba', 'granbuenosaires', 'gba', 'conurbano', 'mapaamba', 'areametropolitana'].includes(k)) return 'amba';
  return undefined;
}

export interface CategoriasLeidas {
  validas: Category[];
  /** Nombres que no están en la lista (posibles categorías nuevas) */
  desconocidas: string[];
}

/**
 * Lee la columna Categoría contra la lista compartida. Separador oficial " / ";
 * también acepta "," ";" "|" o "/" sin espacios entre categorías conocidas
 * (ej. "Informe/Charlas/Actividades"). Un nombre con "/" que no se reconoce
 * queda entero como posible categoría nueva (ej. "Charlas/Talleres").
 */
export function parsearCategorias(s: string, lista: Category[] = categoriasActuales()): CategoriasLeidas {
  const res: CategoriasLeidas = { validas: [], desconocidas: [] };
  const porClave = new Map(lista.map(c => [claveCategoria(c), c]));
  const conocida = (t: string) => porClave.get(claveCategoria(t));
  const agregar = (c: Category) => { if (!res.validas.includes(c)) res.validas.push(c); };
  const piezas = (s ?? '').split(/\s+\/\s+|[,;|\n]/).map(limpiarNombreCategoria).filter(Boolean);
  for (const pieza of piezas) {
    const entera = conocida(pieza);
    if (entera) { agregar(entera); continue; }
    // "A/B/C" sin espacios: se prueba armar categorías conocidas (algunas tienen "/")
    const tokens = pieza.split('/').map(t => t.trim()).filter(Boolean);
    const halladas: Category[] = [];
    let todas = tokens.length > 1;
    for (let i = 0; todas && i < tokens.length; i++) {
      const par = i + 1 < tokens.length ? conocida(tokens[i] + '/' + tokens[i + 1]) : undefined;
      if (par) { halladas.push(par); i++; continue; }
      const sola = conocida(tokens[i]);
      if (sola) halladas.push(sola); else todas = false;
    }
    if (todas) halladas.forEach(agregar);
    else if (!res.desconocidas.some(d => claveCategoria(d) === claveCategoria(pieza))) res.desconocidas.push(pieza);
  }
  return res;
}

const claveCat = (s: string) => compacta(clave(s));

/** La categoría de la lista más parecida a un texto (o null) */
function categoriaParecida(texto: string, lista: Category[]): Category | null {
  const r = buscar(lista.map(c => ({ item: c, claves: [claveCat(c)] })), claveCat(texto), 1);
  return r.parecidos[0] ?? null;
}

/**
 * Fecha de la planilla -> 'AAAA-MM-DD'. Acepta DD/MM/AAAA, D/M/AA, DD-MM-AAAA,
 * DD.MM.AAAA, AAAA-MM-DD y el número de serie de Excel. Vacía -> ''. Inválida -> null.
 */
export function parsearFecha(s: string): string | null {
  const t = (s ?? '').trim();
  if (!t) return '';
  // Número de serie de Excel (fecha guardada como número en un .xlsx)
  if (/^\d{5}(\.\d+)?$/.test(t)) {
    const n = Math.floor(+t);
    if (n < 20000 || n > 80000) return null;
    return new Date((n - 25569) * 86400000).toISOString().slice(0, 10);
  }
  let d: number, m: number, y: number;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(t);
  if (r) { y = +r[1]; m = +r[2]; d = +r[3]; }
  else {
    r = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2}|\d{4})$/.exec(t);
    if (!r) return null;
    d = +r[1]; m = +r[2]; y = +r[3];
    if (r[3].length === 2) y += 2000;
  }
  if (m < 1 || m > 12 || d < 1 || y < 1900 || y > 2100) return null;
  const diasMes = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > diasMes) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Si la fecha leída es un número de serie de Excel (ej. "46096" o "46096.5")
 * o una fecha ISO con hora, la pasa a DD/MM/AAAA; si no, la deja igual.
 */
export function normalizarFechaLeida(s: string): string {
  const t = (s ?? '').trim();
  // Número de serie ("46096", "46096.5") o fecha ISO de algunas planillas ("2026-03-15T00:00:00")
  if (!/^\d{5}(\.\d+)?$/.test(t) && !/^\d{4}-\d{2}-\d{2}T/.test(t)) return s;
  const iso = parsearFecha(t);
  return iso ? formatearFecha(iso) : s;
}

/** 'AAAA-MM-DD' -> número de serie de Excel */
export function fechaASerieExcel(iso: string): number | null {
  const r = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return r ? Date.UTC(+r[1], +r[2] - 1, +r[3]) / 86400000 + 25569 : null;
}

export function formatearFecha(iso: string): string {
  if (!iso) return '';
  const r = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return r ? `${r[3]}/${r[2]}/${r[1]}` : iso;
}

// ── Análisis de una fila ─────────────────────────────────────────────────────

export interface Sugerencia {
  etiqueta: string;
  cambios: Partial<FilaPlanilla>;
}

export interface Problema {
  campo: 'mapa' | 'ubicacion' | 'provincia' | 'departamento' | 'localidad' | 'categoria' | 'fecha';
  mensaje: string;
  sugerencias: Sugerencia[];
  /** Lista completa para elegir con buscador */
  opciones?: GeoItem[];
  tituloOpciones?: string;
  /** Qué cambia al elegir una opción de la lista */
  alElegir?: (item: GeoItem) => Partial<FilaPlanilla>;
  /** Para categoría: la lista compartida, para elegir */
  categoriasPermitidas?: Category[];
  /** Para categoría: nombres que no existen y se pueden crear */
  categoriasNuevas?: string[];
  /** Grave = error (rojo); si no, "a revisar" (amarillo) */
  grave?: boolean;
}

export interface Destino {
  mapType: MapType;
  territoryId: string;
  territoryName: string;
  departamento: GeoItem | null;
  localidad: GeoItem | null;
}

export interface AnalisisFila {
  estado: 'ok' | 'revisar' | 'error';
  problemas: Problema[];
  avisos: string[];
  destino?: Destino;
  /** Texto "Mapa > Territorio > Localidad" */
  destinoTexto?: string;
  entrada?: VisitEntry;
  accion?: 'crear' | 'actualizar';
  /** Fila de ejemplo de la planilla modelo */
  ejemplo: boolean;
}

export interface ContextoAnalisis {
  /** Actividades ya guardadas, por entryId (todos los mapas) */
  existentes: Map<string, VisitEntry>;
  /** Si es true, se ignora el ID de la fila (ej. ID repetido en el archivo) */
  ignorarId?: boolean;
  /** Categorías válidas (por defecto, las actuales) */
  categorias?: Category[];
}

function etiquetaDestino(d: Destino): string {
  const partes = [MAPA_LABEL[d.mapType], d.territoryName];
  const esPartido = d.mapType !== 'argentina' && d.territoryId !== 'caba';
  if (d.departamento && !esPartido) partes.push(d.departamento[1]);
  if (d.localidad) partes.push(d.localidad[1]);
  return partes.join(' > ');
}

/** Cambios que aplica elegir una ubicación: se usa la etiqueta y se vacían las columnas separadas */
export function cambiosUbicacion(etiqueta: string): Partial<FilaPlanilla> {
  return { ubicacion: etiqueta, provincia: '', departamento: '', localidad: '' };
}

/** Problema de lugar: se arregla eligiendo una ubicación de la lista única */
function problemaLugar(
  campo: Problema['campo'], mensaje: string, sugeridas: (Ubicacion | undefined)[], grave = false,
): Problema {
  const vistas = new Set<string>();
  const sugerencias: Sugerencia[] = [];
  for (const u of sugeridas) {
    if (!u || vistas.has(u.clave)) continue;
    vistas.add(u.clave);
    sugerencias.push({ etiqueta: u.etiqueta, cambios: cambiosUbicacion(u.etiqueta) });
  }
  return {
    campo, mensaje, grave, sugerencias: sugerencias.slice(0, 8),
    opciones: opcionesUbicacion(), tituloOpciones: 'Ubicación',
    alElegir: item => cambiosUbicacion(item[1]),
  };
}

const ubLoc = (l: GeoItem) => ubicacionPorClave(`L:${l[0]}`);
const ubDep = (d: GeoItem) => ubicacionPorClave(`D:${d[0]}`);

interface Lugar {
  prov: GeoItem | null;
  dep: GeoItem | null;
  loc: GeoItem | null;
  problemas: Problema[];
  avisos: string[];
}

/** Cruza provincia / departamento / localidad escritos a mano con las listas oficiales. */
function resolverColumnas(provTxt: string, depTxt: string, locTxt: string): Lugar {
  const res: Lugar = { prov: null, dep: null, loc: null, problemas: [], avisos: [] };
  const depRaw = depTxt.trim();
  const locRaw = locTxt.trim();

  if (!provTxt.trim()) {
    const nombre = locRaw || depRaw;
    res.problemas.push(problemaLugar(
      'provincia',
      nombre ? `Falta la provincia de "${nombre}". Elegí la ubicación.` : 'Falta la ubicación (provincia).',
      nombre ? buscarUbicacionPorNombre(nombre) : [], true,
    ));
    return res;
  }
  const rp = buscarProvincia(provTxt);
  if (!rp.exactos.length) {
    res.problemas.push(problemaLugar(
      'provincia', `Provincia desconocida: "${provTxt.trim()}".`,
      rp.parecidos.map(p => ubicacionDe(p[0])),
    ));
    return res;
  }
  const prov = res.prov = rp.exactos[0];
  const provGeoref = PROVINCIA_GEOREF[prov[0]];
  const nombreDepto = prov[0] === ID_CABA_ARG ? 'la comuna' : prov[0] === ID_PBA_ARG ? 'el partido' : 'el departamento';

  if (depRaw) {
    const r = buscarDepartamento(provGeoref, depRaw);
    if (r.exactos.length) res.dep = r.exactos[0];
    else {
      // ¿Escribieron una localidad en la columna del partido? (ej. "Mar del Plata")
      const comoLoc = locRaw ? null : buscar(candLocalidadesProv(provGeoref), claveLocalidad(depRaw));
      const deps = comoLoc ? new Set(comoLoc.exactos.map(x => x.dep[0])) : new Set<string>();
      if (comoLoc && comoLoc.exactos.length && deps.size === 1) {
        res.dep = comoLoc.exactos[0].dep;
        res.loc = comoLoc.exactos[0].loc;
        res.avisos.push(`"${depRaw}" se tomó como localidad de ${res.dep[1]}.`);
      } else {
        res.problemas.push(problemaLugar(
          'departamento', `No se encontró ${nombreDepto} "${depRaw}" en ${prov[1]}.`,
          [...r.parecidos.map(ubDep), ...(comoLoc?.exactos ?? []).map(x => ubLoc(x.loc))],
        ));
        return res;
      }
    }
  }

  if (locRaw && !res.loc) {
    const k = claveLocalidad(locRaw);
    if (res.dep) {
      const dep = res.dep;
      const r = buscar(candLocalidades(dep[0]), k);
      if (r.exactos.length) res.loc = r.exactos[0];
      else {
        const enOtros = buscar(candLocalidadesProv(provGeoref), k).exactos;
        res.problemas.push(problemaLugar(
          'localidad',
          `"${locRaw}" no está en ${dep[1]}`
            + (enOtros.length ? ` (sí en ${[...new Set(enOtros.map(x => x.dep[1]))].join(', ')}).` : '.'),
          [...r.parecidos.map(ubLoc), ...enOtros.map(x => ubLoc(x.loc)), ubDep(dep)],
        ));
      }
    } else {
      // Sin departamento: se busca en toda la provincia
      const r = buscar(candLocalidadesProv(provGeoref), k);
      const deps = [...new Map(r.exactos.map(x => [x.dep[0], x.dep])).values()];
      if (deps.length === 1) {
        res.dep = deps[0];
        res.loc = r.exactos[0].loc;
      } else if (deps.length > 1) {
        res.problemas.push(problemaLugar(
          'departamento', `Hay "${locRaw}" en varios lugares de ${prov[1]}: elegí cuál.`,
          r.exactos.map(x => ubLoc(x.loc)),
        ));
      } else {
        res.problemas.push(problemaLugar(
          'localidad', `No se encontró la localidad "${locRaw}" en ${prov[1]}.`,
          r.parecidos.map(x => ubLoc(x.loc)),
        ));
      }
    }
  }
  return res;
}

/** Resuelve el lugar de la fila: primero la columna Ubicación, si no las columnas separadas. */
function resolverLugar(raw: FilaPlanilla): Lugar {
  const ubTxt = raw.ubicacion.trim();
  if (!ubTxt) return resolverColumnas(raw.provincia, raw.departamento, raw.localidad);

  const u = ubicacionPorEtiqueta(ubTxt);
  if (u) {
    const res: Lugar = { prov: u.provincia, dep: u.departamento, loc: u.localidad, problemas: [], avisos: [] };
    // ¿Las columnas separadas (si están) dicen otra cosa? (ej. se editó Localidad y no Ubicación)
    const provGeoref = PROVINCIA_GEOREF[u.provincia[0]];
    const p = raw.provincia.trim(), d = raw.departamento.trim(), l = raw.localidad.trim();
    const difiere =
      (p && buscarProvincia(p).exactos[0]?.[0] !== u.provincia[0])
      || (d && buscarDepartamento(provGeoref, d).exactos[0]?.[0] !== u.departamento?.[0])
      || (l && claveLocalidad(l) !== claveLocalidad(u.localidad?.[1] ?? ''));
    if (difiere) {
      res.problemas.push({
        campo: 'ubicacion',
        mensaje: `La Ubicación ("${u.etiqueta}") no coincide con Provincia / Departamento / Localidad (${[p, d, l].filter(Boolean).join(', ')}).`,
        sugerencias: [
          { etiqueta: `Usar Ubicación: ${u.etiqueta}`, cambios: cambiosUbicacion(u.etiqueta) },
          { etiqueta: 'Usar Provincia / Departamento / Localidad', cambios: { ubicacion: '' } },
        ],
        opciones: opcionesUbicacion(), tituloOpciones: 'Ubicación',
        alElegir: item => cambiosUbicacion(item[1]),
      });
    }
    return res;
  }

  if (raw.provincia.trim()) {
    const res = resolverColumnas(raw.provincia, raw.departamento, raw.localidad);
    res.avisos.push(`La Ubicación "${ubTxt}" no está en la lista: se usaron Provincia / Departamento / Localidad.`);
    return res;
  }

  const partes = descomponerEtiqueta(ubTxt);
  if (partes) return resolverColumnas(partes.provincia, partes.departamento, partes.localidad);

  const prov = buscarProvincia(ubTxt).exactos[0];
  if (prov) return { prov, dep: null, loc: null, problemas: [], avisos: [] };

  return {
    prov: null, dep: null, loc: null, avisos: [],
    problemas: [problemaLugar(
      'ubicacion', `"${ubTxt}" no está en la lista de ubicaciones: elegí la que corresponde.`,
      buscarUbicacionPorNombre(ubTxt),
    )],
  };
}

/**
 * Analiza una fila: a qué mapa / territorio va, qué no coincide y cómo arreglarlo.
 * @param idNuevo  ID a usar si la fila crea una actividad nueva (estable por fila).
 */
export function analizarFila(raw: FilaPlanilla, idNuevo: string, ctx: ContextoAnalisis): AnalisisFila {
  const problemas: Problema[] = [];
  const avisos: string[] = [];
  const ejemplo = clave(raw.id) === clave(ID_EJEMPLO);

  // ── Mapa pedido ──
  const mapaPedido = parsearMapa(raw.mapa);
  if (mapaPedido === undefined) {
    problemas.push({
      campo: 'mapa',
      mensaje: `Mapa desconocido: "${raw.mapa}". Usá Argentina, Buenos Aires o AMBA, o dejalo vacío.`,
      sugerencias: [
        { etiqueta: 'Automático', cambios: { mapa: '' } },
        ...(['argentina', 'buenosaires', 'amba'] as MapType[]).map(m => ({ etiqueta: MAPA_LABEL[m], cambios: { mapa: MAPA_LABEL[m] } })),
      ],
    });
  }

  // ── Lugar ──
  const lugar = resolverLugar(raw);
  problemas.push(...lugar.problemas);
  avisos.push(...lugar.avisos);
  const { prov, dep } = lugar;
  let loc = lugar.loc;
  const lugarOk = !!prov && !lugar.problemas.length;

  const esCaba = prov?.[0] === ID_CABA_ARG;
  const esPba = prov?.[0] === ID_PBA_ARG;

  // ── Mapa de destino ──
  let mapa: MapType | null = mapaPedido ?? null;
  if (mapaPedido === null && prov) {
    if (esCaba) mapa = 'amba';
    else if (esPba) {
      if (dep) mapa = AMBA_GEOREF.has(dep[0]) ? 'amba' : 'buenosaires';
      else {
        // Provincia de Buenos Aires sin partido: va al mapa Argentina (nivel provincia)
        mapa = 'argentina';
        avisos.push('Sin partido: se carga en el mapa Argentina (provincia de Buenos Aires).');
      }
    } else mapa = 'argentina';
  }

  let destino: Destino | undefined;
  const faltaPartido = () => problemas.push({
    ...problemaLugar(
      'departamento',
      mapa === 'amba' ? 'Falta el partido del AMBA.'
        : mapa === 'buenosaires' ? 'Falta el partido: el mapa Buenos Aires va por partido.'
        : 'Falta el partido. Elegilo o cargala en el mapa Argentina (nivel provincia).',
      (mapa === 'amba' ? PARTIDOS_AMBA : []).map(ubDep),
    ),
    ...(mapaPedido === null
      ? { sugerencias: [{ etiqueta: 'Cargar en el mapa Argentina (nivel provincia)', cambios: { mapa: MAPA_LABEL.argentina } }] }
      : {}),
  });

  if (prov && lugarOk && mapaPedido !== undefined) {
    if (mapa === 'argentina') {
      destino = { mapType: 'argentina', territoryId: prov[0], territoryName: NOMBRE_ARG[prov[0]] ?? prov[1], departamento: dep, localidad: loc };
    } else if (mapa === 'buenosaires') {
      if (!esPba) {
        problemas.push({
          campo: 'mapa',
          mensaje: `El mapa Buenos Aires es solo para partidos de la provincia de Buenos Aires (la fila es de ${prov[1]}).`,
          sugerencias: [
            { etiqueta: 'Automático', cambios: { mapa: '' } },
            { etiqueta: esCaba ? 'AMBA' : 'Argentina', cambios: { mapa: esCaba ? 'AMBA' : 'Argentina' } },
          ],
        });
      } else if (!dep) {
        faltaPartido();
      } else {
        const tid = PARTIDO_POR_GEOREF[dep[0]];
        destino = { mapType: 'buenosaires', territoryId: tid, territoryName: NOMBRE_BA[tid] ?? dep[1], departamento: dep, localidad: loc };
      }
    } else if (mapa === 'amba') {
      if (esCaba) {
        destino = { mapType: 'amba', territoryId: 'caba', territoryName: NOMBRE_AMBA.caba ?? 'CABA', departamento: dep, localidad: loc };
      } else if (!esPba) {
        problemas.push({
          campo: 'mapa',
          mensaje: `El mapa AMBA solo incluye CABA y los partidos del conurbano (la fila es de ${prov[1]}).`,
          sugerencias: [
            { etiqueta: 'Automático', cambios: { mapa: '' } },
            { etiqueta: 'Argentina', cambios: { mapa: 'Argentina' } },
          ],
        });
      } else if (!dep) {
        faltaPartido();
      } else if (!AMBA_GEOREF.has(dep[0])) {
        problemas.push({
          campo: 'mapa',
          mensaje: `${dep[1]} no es parte del AMBA.`,
          sugerencias: [
            { etiqueta: 'Mapa Buenos Aires', cambios: { mapa: 'Buenos Aires' } },
            { etiqueta: 'Automático', cambios: { mapa: '' } },
          ],
        });
      } else {
        const tid = PARTIDO_POR_GEOREF[dep[0]];
        destino = { mapType: 'amba', territoryId: tid, territoryName: NOMBRE_AMBA[tid] ?? dep[1], departamento: dep, localidad: loc };
      }
    } else {
      faltaPartido();
    }
  }

  // Igual que en el formulario: si el partido tiene una sola localidad, se completa sola
  if (destino && destino.mapType !== 'argentina' && destino.territoryId !== 'caba' && destino.departamento && !destino.localidad) {
    const lista = LOCALIDADES[destino.departamento[0]] ?? [];
    if (lista.length === 1) destino.localidad = loc = lista[0];
  }

  // ── Categorías (una sola lista para todos los mapas) ──
  const lista = ctx.categorias ?? categoriasActuales();
  const cats = parsearCategorias(raw.categoria, lista);
  if (!raw.categoria.trim()) {
    problemas.push({
      campo: 'categoria', mensaje: 'Falta la categoría.', sugerencias: [], categoriasPermitidas: lista,
    });
  } else if (cats.desconocidas.length) {
    const corregidas = [...cats.validas];
    for (const m of cats.desconocidas) {
      const p = categoriaParecida(m, lista);
      if (p && !corregidas.includes(p)) corregidas.push(p);
    }
    const nuevas = cats.desconocidas.filter(n => !problemaNombreCategoria(n));
    problemas.push({
      campo: 'categoria',
      mensaje: cats.desconocidas.length === 1
        ? `La categoría "${cats.desconocidas[0]}" no existe: elegí otra o creala.`
        : `Las categorías ${cats.desconocidas.map(m => `"${m}"`).join(', ')} no existen: elegí otras o crealas.`,
      sugerencias: corregidas.length > cats.validas.length
        ? [{ etiqueta: corregidas.join(' / '), cambios: { categoria: corregidas.join(' / ') } }]
        : [],
      categoriasPermitidas: lista,
      categoriasNuevas: nuevas,
    });
  }

  // ── Fecha ──
  const fecha = parsearFecha(raw.fecha);
  if (fecha === null) {
    problemas.push({
      campo: 'fecha',
      mensaje: `Fecha no válida: "${raw.fecha}". Usá DD/MM/AAAA.`,
      sugerencias: [{ etiqueta: 'Dejar sin fecha', cambios: { fecha: '' } }],
    });
  }

  const cerrar = (): AnalisisFila => ({
    estado: problemas.some(p => p.grave) ? 'error' : 'revisar',
    problemas, avisos, ejemplo,
    destino, destinoTexto: destino ? etiquetaDestino(destino) : undefined,
  });

  if (!destino || problemas.length) return cerrar();

  // ── Entrada ──
  const id = raw.id.trim();
  const existente = ctx.ignorarId ? undefined : ctx.existentes.get(id);
  if (id && !existente && !ejemplo && !ctx.ignorarId) {
    avisos.push(`El ID "${id}" no es de una actividad tuya: se va a crear una nueva.`);
  }
  const entrada: VisitEntry = {
    entryId:        existente?.entryId ?? idNuevo,
    territoryId:    destino.territoryId,
    mapType:        destino.mapType,
    territoryName:  destino.territoryName,
    categories:     cats.validas,
    customCategory: existente?.customCategory ?? '',
    visitDate:      fecha ?? '',
    contact:        raw.contacto.trim(),
    organization:   raw.organizacion.trim(),
    notes:          raw.notas.trim(),
    images:         existente?.images ?? [],
    departamentoId: destino.departamento?.[0] ?? '',
    departamento:   destino.departamento?.[1] ?? '',
    localidadId:    destino.localidad?.[0] ?? '',
    localidad:      destino.localidad?.[1] ?? '',
    createdAt:      existente?.createdAt ?? '',
  };
  return {
    estado: 'ok', problemas, avisos, destino, destinoTexto: etiquetaDestino(destino),
    entrada, accion: existente ? 'actualizar' : 'crear', ejemplo,
  };
}

/** Clave para detectar repetidas: territorio, fecha, organización y contacto */
function claveRepetida(e: VisitEntry): string {
  return [e.mapType, e.territoryId, e.visitDate, clave(e.organization), clave(e.contact)].join('|');
}

/**
 * Avisos de posibles repetidas (no bloquean). `entradas[i]` es la entrada de la
 * fila i (o undefined si no está lista o se excluyó). Devuelve un aviso por fila.
 */
export function avisosRepetidas(
  entradas: (VisitEntry | undefined)[],
  lineas: number[],
  existentes: Map<string, VisitEntry>,
): (string | undefined)[] {
  const guardadas = new Map<string, VisitEntry>();
  for (const e of existentes.values()) guardadas.set(claveRepetida(e), e);
  const vistas = new Map<string, number>();
  return entradas.map((e, i) => {
    if (!e) return undefined;
    const k = claveRepetida(e);
    const previa = vistas.get(k);
    if (previa !== undefined) return `Parece repetida: es igual a la fila ${lineas[previa]} del archivo.`;
    vistas.set(k, i);
    const g = guardadas.get(k);
    if (g && g.entryId !== e.entryId) return `Parece repetida: ya hay una actividad igual en ${g.territoryName} (misma fecha, organización y contacto).`;
    return undefined;
  });
}

/** Índices de filas cuyo ID ya apareció antes en el archivo (se crean como nuevas) */
export function idsRepetidos(filas: FilaPlanilla[]): Set<number> {
  const vistos = new Set<string>();
  const rep = new Set<number>();
  filas.forEach((f, i) => {
    const id = f.id.trim();
    if (!id || clave(id) === clave(ID_EJEMPLO)) return;
    if (vistos.has(id)) rep.add(i); else vistos.add(id);
  });
  return rep;
}

// ── Escritura (exportar y planilla modelo) ───────────────────────────────────

function esc(val: string): string {
  if (!val) return '';
  if (/[",;\n\r]/.test(val)) return `"${val.replace(/"/g, '""')}"`;
  return val;
}

/** Fila de planilla para una actividad guardada (ida y vuelta) */
export function filaDeEntrada(e: VisitEntry): FilaPlanilla {
  const esCaba = e.mapType === 'amba' && e.territoryId === 'caba';
  const esPartido = e.mapType !== 'argentina' && !esCaba;
  const provId = e.mapType === 'argentina' ? e.territoryId : esCaba ? ID_CABA_ARG : ID_PBA_ARG;
  // En las actividades viejas de partidos no se guardaba el departamento: se usa el partido del mapa
  const depId = e.departamentoId || (esPartido ? PARTIDO_GEOREF[e.territoryId] ?? '' : '');
  const u = ubicacionDe(provId, depId, e.localidadId);
  return {
    id:           e.entryId,
    mapa:         MAPA_LABEL[e.mapType] ?? '',
    ubicacion:    u?.etiqueta ?? '',
    provincia:    PROVINCIAS.find(p => p[0] === provId)?.[1] ?? e.territoryName,
    departamento: e.departamento || (esPartido ? (u?.departamento?.[1] ?? e.territoryName) : ''),
    localidad:    e.localidad ?? '',
    categoria:    (e.categories ?? []).join(' / '),
    fecha:        formatearFecha(e.visitDate),
    contacto:     e.contact ?? '',
    organizacion: e.organization ?? '',
    notas:        e.notes ?? '',
  };
}

/** Arma el CSV (UTF-8 con BOM, separado por comas) */
export function generarCsv(filas: FilaPlanilla[], campos: Campo[] = CAMPOS): string {
  const lineas = [campos.map(c => esc(TITULO_CAMPO[c])).join(',')];
  for (const f of filas) lineas.push(campos.map(c => esc(f[c] ?? '')).join(','));
  // BOM para que Excel abra los acentos correctamente
  return '﻿' + lineas.join('\r\n');
}

export function csvDeEntradas(entradas: VisitEntry[]): string {
  return generarCsv(entradas.map(filaDeEntrada));
}

/** Filas de ejemplo de la planilla modelo (ID = EJEMPLO: no se importan) */
export const FILAS_EJEMPLO: FilaPlanilla[] = [
  {
    ...filaVacia(), id: ID_EJEMPLO, ubicacion: 'Río Cuarto (Río Cuarto, Córdoba)',
    categoria: 'Visitada con reuniones', fecha: '15/03/2026', contacto: 'María Pérez',
    organizacion: 'Universidad Nacional de Río Cuarto',
    notas: 'EJEMPLO: borrá esta fila (va al mapa Argentina > Córdoba)',
  },
  {
    ...filaVacia(), id: ID_EJEMPLO, ubicacion: 'Mar del Plata (General Pueyrredón, Buenos Aires)',
    categoria: 'Relación política / Charlas/Actividades', fecha: '02/04/2026', contacto: 'Juan Gómez',
    organizacion: 'Concejo Deliberante',
    notas: 'EJEMPLO: borrá esta fila (va al mapa Buenos Aires > General Pueyrredón)',
  },
  {
    ...filaVacia(), id: ID_EJEMPLO, ubicacion: 'Palermo (Comuna 14, CABA)',
    categoria: 'Centros Juveniles', fecha: '20/05/2026', contacto: 'Ana López',
    organizacion: 'Centro cultural del barrio',
    notas: 'EJEMPLO: borrá esta fila (va al mapa AMBA > CABA)',
  },
];

export function csvPlantilla(): string {
  return generarCsv(FILAS_EJEMPLO, CAMPOS_PLANTILLA);
}
