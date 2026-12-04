/**
 * Categorías compartidas por todos los mapas: las 9 de base (types/index.ts)
 * más las que crean los usuarios (tabla "categories" de Supabase).
 *
 * Este archivo es puro (sin Supabase ni React) para poder probarlo con Node.
 * Guarda el estado en memoria y avisa a los que se suscriben; la carga y el
 * alta en Supabase están en src/storage/categories.ts.
 */
import { Category, CategoryColors, CATEGORIES, CATEGORY_COLORS } from '../types';
import { normalizar } from '../data/territorioGeo';

/** Colores (trazo) para categorías nuevas, distintos de los de base */
export const PALETA_NUEVAS: string[] = [
  '#AD1457', '#5D4037', '#455A64', '#558B2F', '#00695C',
  '#283593', '#827717', '#0277BD', '#4527A0', '#9C6B00',
  '#C2185B', '#37474F',
];

const GRIS: CategoryColors = { fill: '#D4E4F7', stroke: '#88AACC', chip: '#88AACC', light: '#EEF4FB' };

/** Clave para comparar nombres de categoría: sin tildes, mayúsculas ni espacios de más */
export function claveCategoria(s: string): string {
  return normalizar(s ?? '').replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ');
}

/** Limpia un nombre escrito por el usuario (espacios de más). */
export function limpiarNombreCategoria(s: string): string {
  return (s ?? '').replace(/\s+/g, ' ').trim();
}

/** Por qué un nombre no sirve como categoría (o null si sirve). */
export function problemaNombreCategoria(s: string): string | null {
  const n = limpiarNombreCategoria(s);
  if (!n) return 'Escribí un nombre.';
  if (n.length > 60) return 'El nombre es muy largo (máximo 60 letras).';
  if (/[,;|]/.test(n)) return 'El nombre no puede tener comas, punto y coma ni "|".';
  if (/\s\/\s/.test(n)) return 'El nombre no puede tener " / " (es el separador de categorías).';
  return null;
}

/** La categoría de la lista que coincide con el nombre (sin importar tildes ni mayúsculas) */
export function buscarCategoria(nombre: string, lista: string[]): string | undefined {
  const k = claveCategoria(nombre);
  return lista.find(c => claveCategoria(c) === k);
}

function hexARgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mezclarConBlanco(hex: string, t: number): string {
  const rgb = hexARgb(hex)!;
  return '#' + rgb.map(c => Math.round(c + (255 - c) * t).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** Juego de colores (relleno, trazo, chip, fondo claro) a partir del color de trazo */
export function coloresDesde(hex: string): CategoryColors {
  if (!hexARgb(hex)) return GRIS;
  const stroke = hex.toUpperCase();
  return { fill: mezclarConBlanco(stroke, 0.45), stroke, chip: stroke, light: mezclarConBlanco(stroke, 0.9) };
}

function hslAHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * c).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
}

/** Elige un color de trazo que no esté usado: primero la paleta, después tonos calculados. */
export function elegirColor(usados: string[]): string {
  const usadosSet = new Set(usados.map(u => (u ?? '').toUpperCase()));
  for (const c of PALETA_NUEVAS) if (!usadosSet.has(c)) return c;
  for (let i = 0; i < 720; i++) {
    const c = hslAHex((i * 137.508) % 360, 0.65, 0.32 + (Math.floor(i / 12) % 3) * 0.06);
    if (!usadosSet.has(c)) return c;
  }
  return '#607D8B';
}

// ── Estado en memoria ─────────────────────────────────────────────────────────

export interface FilaCategoria { name: string; color?: string | null }

export interface EstadoCategorias {
  lista: Category[];
  colores: Record<string, CategoryColors>;
}

/** Une las de base con las de la base de datos (sin repetir, las de base primero) */
export function unirCategorias(filas: FilaCategoria[]): EstadoCategorias {
  const lista: Category[] = [...CATEGORIES];
  const colores: Record<string, CategoryColors> = { ...CATEGORY_COLORS };
  for (const f of filas) {
    const nombre = limpiarNombreCategoria(f.name);
    if (!nombre || buscarCategoria(nombre, lista)) continue;
    lista.push(nombre);
    colores[nombre] = coloresDesde(f.color || elegirColor(Object.values(colores).map(c => c.stroke)));
  }
  return { lista, colores };
}

let estado: EstadoCategorias = unirCategorias([]);
const oyentes = new Set<() => void>();

export function estadoCategorias(): EstadoCategorias {
  return estado;
}

/** Todas las categorías (las de base y las creadas) */
export function categoriasActuales(): Category[] {
  return estado.lista;
}

/** Colores de una categoría (gris si no se conoce) */
export function colorCategoria(nombre: string | null | undefined): CategoryColors {
  if (!nombre) return GRIS;
  return estado.colores[nombre] ?? estado.colores[buscarCategoria(nombre, estado.lista) ?? ''] ?? GRIS;
}

/** Trazos ya usados (para elegir el color de una nueva) */
export function coloresUsados(): string[] {
  return Object.values(estado.colores).map(c => c.stroke);
}

/** Reemplaza el estado con las filas de la base (se mantienen las de base) */
export function establecerCategorias(filas: FilaCategoria[]): void {
  // Las que se crearon en esta sesión y todavía no vinieron de la base se conservan
  const extra = estado.lista
    .filter(c => !CATEGORIES.includes(c))
    .map(c => ({ name: c, color: estado.colores[c]?.stroke }));
  estado = unirCategorias([...filas, ...extra]);
  oyentes.forEach(o => o());
}

/** Agrega una categoría ya guardada (o devuelve la que coincide) */
export function agregarCategoria(nombre: string, color: string): Category {
  const existente = buscarCategoria(nombre, estado.lista);
  if (existente) return existente;
  const n = limpiarNombreCategoria(nombre);
  estado = {
    lista: [...estado.lista, n],
    colores: { ...estado.colores, [n]: coloresDesde(color) },
  };
  oyentes.forEach(o => o());
  return n;
}

export function suscribirCategorias(o: () => void): () => void {
  oyentes.add(o);
  return () => { oyentes.delete(o); };
}
