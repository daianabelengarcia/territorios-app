/**
 * Lista única de "ubicaciones" para la planilla: una etiqueta por provincia,
 * por departamento / partido / comuna y por localidad / barrio, todas sacadas
 * de las listas oficiales (Georef). La usan la planilla modelo
 * (scripts/generate-template.js), la importación y la exportación, así nunca
 * difieren.
 *
 * Formato de las etiquetas (sin guiones como separador, porque hay nombres
 * oficiales que tienen " - "):
 *   Localidad:     "Merlo (Merlo, Buenos Aires)", "Palermo (Comuna 14, CABA)"
 *   Departamento:  "Partido de Merlo (Buenos Aires)", "Comuna 14 (CABA)",
 *                  "Departamento Junín (San Luis)"
 *   Provincia:     "Provincia de San Luis", "Provincia de Buenos Aires", "CABA"
 * Si dos etiquetas quedaran iguales se agrega el id Georef al final: " [id]".
 */
import { GeoItem, PROVINCIA_GEOREF, DEPARTAMENTOS, LOCALIDADES } from '../data/localidades';
import { normalizar } from '../data/territorioGeo';
import argentinaGeoJSON from '../data/argentina-geojson';

export const ID_CABA_ARG = 'ciudad-de-buenos-aires';
export const ID_PBA_ARG = 'buenos-aires';
export const CABA_GEOREF = '02';
export const PBA_GEOREF = '06';

/** Nombre corto de cada provincia (id del mapa Argentina -> nombre) */
function nombreCorto(id: string, nombre: string): string {
  if (id === ID_CABA_ARG) return 'CABA';
  if (id === 'tierra-del-fuego') return 'Tierra del Fuego';
  return nombre;
}

/** [id de provincia en el mapa Argentina, nombre corto] */
export const PROVINCIAS: GeoItem[] = argentinaGeoJSON.features.map(f => [
  f.properties.id as string,
  nombreCorto(f.properties.id as string, f.properties.name as string),
]);

export type TipoUbicacion = 'provincia' | 'departamento' | 'localidad';

export interface Ubicacion {
  /** 'P:<id provincia>' | 'D:<id Georef depto>' | 'L:<id Georef localidad>' */
  clave: string;
  etiqueta: string;
  tipo: TipoUbicacion;
  provincia: GeoItem;          // [id mapa Argentina, nombre corto]
  departamento: GeoItem | null; // [id Georef, nombre oficial]
  localidad: GeoItem | null;    // [id Georef, nombre oficial]
}

function etiquetaDepto(provId: string, prov: string, dep: string): string {
  if (provId === ID_CABA_ARG) return `${dep} (CABA)`;
  if (provId === ID_PBA_ARG) return `Partido de ${dep} (Buenos Aires)`;
  return `Departamento ${dep} (${prov})`;
}

const ordenar = (a: string, b: string) => {
  const na = normalizar(a), nb = normalizar(b);
  return na < nb ? -1 : na > nb ? 1 : a < b ? -1 : a > b ? 1 : 0;
};

let cache: { lista: Ubicacion[]; porClave: Map<string, Ubicacion>; porEtiqueta: Map<string, Ubicacion> } | null = null;

function construir() {
  const lista: Ubicacion[] = [];
  for (const provincia of PROVINCIAS) {
    const [provId, prov] = provincia;
    lista.push({
      clave: `P:${provId}`, tipo: 'provincia', provincia, departamento: null, localidad: null,
      etiqueta: provId === ID_CABA_ARG ? 'CABA' : `Provincia de ${prov}`,
    });
    for (const departamento of DEPARTAMENTOS[PROVINCIA_GEOREF[provId]] ?? []) {
      lista.push({
        clave: `D:${departamento[0]}`, tipo: 'departamento', provincia, departamento, localidad: null,
        etiqueta: etiquetaDepto(provId, prov, departamento[1]),
      });
      for (const localidad of LOCALIDADES[departamento[0]] ?? []) {
        lista.push({
          clave: `L:${localidad[0]}`, tipo: 'localidad', provincia, departamento, localidad,
          etiqueta: `${localidad[1]} (${departamento[1]}, ${prov})`,
        });
      }
    }
  }
  // Etiquetas repetidas: se desambiguan con el id Georef
  const cuenta = new Map<string, number>();
  for (const u of lista) cuenta.set(u.etiqueta, (cuenta.get(u.etiqueta) ?? 0) + 1);
  for (const u of lista) {
    if ((cuenta.get(u.etiqueta) ?? 0) > 1) u.etiqueta += ` [${u.clave.slice(2)}]`;
  }
  lista.sort((a, b) => ordenar(a.etiqueta, b.etiqueta));
  const porClave = new Map(lista.map(u => [u.clave, u]));
  const porEtiqueta = new Map<string, Ubicacion>();
  for (const u of lista) porEtiqueta.set(u.etiqueta, u);
  for (const u of lista) {
    const k = claveEtiqueta(u.etiqueta);
    if (!porEtiqueta.has(k)) porEtiqueta.set(k, u);
  }
  return { lista, porClave, porEtiqueta };
}

/** Clave tolerante para comparar etiquetas (sin tildes, mayúsculas ni espacios de más) */
function claveEtiqueta(s: string): string {
  return '~' + normalizar(s).replace(/\s+/g, ' ').replace(/\s*([(),\[\]])\s*/g, '$1');
}

/** Todas las ubicaciones, ordenadas por etiqueta */
export function ubicaciones(): Ubicacion[] {
  return (cache ??= construir()).lista;
}

/** Etiquetas como opciones [clave, etiqueta] para el selector con buscador */
let opciones: GeoItem[] | null = null;
export function opcionesUbicacion(): GeoItem[] {
  return opciones ??= ubicaciones().map(u => [u.clave, u.etiqueta]);
}

/** Busca una etiqueta exacta (tolera tildes, mayúsculas y espacios) */
export function ubicacionPorEtiqueta(etiqueta: string): Ubicacion | undefined {
  const c = (cache ??= construir());
  const t = (etiqueta ?? '').trim();
  return c.porEtiqueta.get(t) ?? c.porEtiqueta.get(claveEtiqueta(t));
}

export function ubicacionPorClave(clave: string): Ubicacion | undefined {
  return (cache ??= construir()).porClave.get(clave);
}

/** La ubicación más precisa para provincia / departamento / localidad (ids) */
export function ubicacionDe(provId: string, depId?: string | null, locId?: string | null): Ubicacion | undefined {
  return (locId ? ubicacionPorClave(`L:${locId}`) : undefined)
    ?? (depId ? ubicacionPorClave(`D:${depId}`) : undefined)
    ?? ubicacionPorClave(`P:${provId}`);
}

/**
 * Descompone un texto con forma de etiqueta (aunque no sea exacta) en sus partes,
 * para cruzarlo como si fueran columnas separadas.
 *   "X (Dep, Prov)" -> localidad X, departamento Dep, provincia Prov
 *   "Partido de X (Prov)" / "Departamento X (Prov)" / "Comuna N (CABA)" -> departamento
 *   "X (Prov)" -> localidad X en la provincia
 *   "Provincia de X" -> provincia
 */
export function descomponerEtiqueta(texto: string):
  { provincia: string; departamento: string; localidad: string } | null {
  const t = (texto ?? '').trim().replace(/\s*\[[^\]]*\]\s*$/, '');
  const m = /^(.*\S)\s*\(([^()]*)\)$/.exec(t);
  if (!m) {
    const p = /^provincia de (.+)$/i.exec(t);
    return p ? { provincia: p[1].trim(), departamento: '', localidad: '' } : null;
  }
  const cabeza = m[1].trim();
  const partes = m[2].split(',').map(s => s.trim()).filter(Boolean);
  if (partes.length >= 2) {
    return { localidad: cabeza, departamento: partes[0], provincia: partes.slice(1).join(', ') };
  }
  if (partes.length === 1) {
    const esDepto = /^(partido|departamento|depto|dpto|comuna)\b/i.test(normalizar(cabeza));
    return esDepto
      ? { provincia: partes[0], departamento: cabeza, localidad: '' }
      : { provincia: partes[0], departamento: '', localidad: cabeza };
  }
  return null;
}
