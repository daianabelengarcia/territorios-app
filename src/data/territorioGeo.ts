import { MapType } from '../types';
import { GeoItem, PROVINCIA_GEOREF, PARTIDO_GEOREF, DEPARTAMENTOS, LOCALIDADES } from './localidades';

export type { GeoItem };

const CABA = '02';
const PBA = '06';

export interface TerritorioGeo {
  /** Lista de departamentos a elegir; null si el departamento ya es el territorio tocado */
  departamentos: GeoItem[] | null;
  /** Departamento fijo (partido tocado en los mapas de Bs. As. / AMBA) */
  departamentoFijo: GeoItem | null;
  labelDepartamento: string;
  labelLocalidad: string;
}

/** Qué selectores de departamento / localidad corresponden a un territorio del mapa. */
export function territorioGeo(mapType: MapType, featureId: string): TerritorioGeo {
  let provId: string | undefined;
  let departamentoFijo: GeoItem | null = null;

  if (mapType === 'argentina') {
    provId = PROVINCIA_GEOREF[featureId];
  } else if (featureId === 'caba') {
    provId = CABA; // CABA dentro del mapa AMBA: comunas y barrios
  } else {
    const depId = PARTIDO_GEOREF[featureId];
    const dep = depId ? (DEPARTAMENTOS[PBA] ?? []).find(d => d[0] === depId) : undefined;
    if (dep) departamentoFijo = dep;
  }

  const esCaba = provId === CABA;
  return {
    departamentos: provId ? (DEPARTAMENTOS[provId] ?? []) : null,
    departamentoFijo,
    labelDepartamento: esCaba ? 'Comuna' : provId === PBA ? 'Partido' : 'Departamento / Partido',
    labelLocalidad: esCaba ? 'Barrio' : 'Localidad / Ciudad',
  };
}

export function localidadesDe(departamentoId: string | undefined | null): GeoItem[] {
  return departamentoId ? (LOCALIDADES[departamentoId] ?? []) : [];
}

/** Normaliza para buscar sin tildes ni mayúsculas. */
export function normalizar(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}
