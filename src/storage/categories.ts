import { useSyncExternalStore } from 'react';
import { supabase } from '../lib/supabase';
import {
  EstadoCategorias, estadoCategorias, suscribirCategorias, establecerCategorias, agregarCategoria,
  buscarCategoria, categoriasActuales, limpiarNombreCategoria, problemaNombreCategoria,
  elegirColor, coloresUsados,
} from '../utils/categorias';

/*
 * Tabla compartida por todos los usuarios: ver
 * supabase/migrations/20261203120000_categories.sql
 * Si la tabla no existe o no hay conexión, la app sigue con las 9 de base.
 */

let cargando: Promise<void> | null = null;

/** Carga las categorías de Supabase (se llama al entrar a la app). */
export function cargarCategorias(): Promise<void> {
  return cargando ??= (async () => {
    try {
      const { data, error } = await supabase
        .from('categories')
        .select('name, color, created_at')
        .order('created_at', { ascending: true });
      if (error) { console.warn('No se pudieron cargar las categorías:', error.message); return; }
      establecerCategorias(data ?? []);
    } catch (e: any) {
      console.warn('No se pudieron cargar las categorías:', e?.message);
    } finally {
      cargando = null;
    }
  })();
}

/**
 * Crea una categoría nueva (compartida) y devuelve su nombre. Si ya existe una
 * igual (sin importar tildes ni mayúsculas), devuelve esa sin crear nada.
 */
export async function crearCategoria(nombre: string): Promise<string> {
  const problema = problemaNombreCategoria(nombre);
  if (problema) throw new Error(problema);
  const limpio = limpiarNombreCategoria(nombre);
  const existente = buscarCategoria(limpio, categoriasActuales());
  if (existente) return existente;

  const color = elegirColor(coloresUsados());
  const { error } = await supabase.from('categories').insert({ name: limpio, color });
  if (error) {
    // La creó otra persona recién: se recarga y se usa esa
    if (error.code === '23505') {
      await cargarCategorias();
      const ya = buscarCategoria(limpio, categoriasActuales());
      if (ya) return ya;
    }
    if (error.code === '42P01' || (/categories/.test(error.message ?? '') && /exist|schema cache/i.test(error.message ?? ''))) {
      throw new Error('Falta crear la tabla de categorías en la base de datos.');
    }
    throw new Error(error.message || 'No se pudo crear la categoría.');
  }
  return agregarCategoria(limpio, color);
}

/** Categorías actuales; el componente se vuelve a dibujar cuando se agrega una. */
export function useCategorias(): EstadoCategorias {
  return useSyncExternalStore(suscribirCategorias, estadoCategorias, estadoCategorias);
}
