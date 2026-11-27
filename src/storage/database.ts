import { supabase } from '../lib/supabase';
import { VisitEntry, MapType, Article } from '../types';
import { Platform } from 'react-native';

/*
 * SQL para agregar imágenes a visit_entries (ejecutar en Supabase SQL editor):
 *
 * ALTER TABLE visit_entries ADD COLUMN IF NOT EXISTS images TEXT;
 *
 * Crear bucket en Supabase Storage:
 *   - Nombre: entry-images
 *   - Public: false (privado: las fotos se ven con links temporales firmados)
 * Luego en Storage → Policies, agregar:
 *   CREATE POLICY "Users manage own images" ON storage.objects
 *     FOR ALL USING (auth.uid()::text = (storage.foldername(name))[1]);
 */

/*
 * Departamento / localidad oficiales (Georef): ver
 * supabase/migrations/20261126120000_departamento_localidad.sql
 */

/*
 * SQL para crear la tabla articles en Supabase:
 *
 * CREATE TABLE articles (
 *   article_id  TEXT PRIMARY KEY,
 *   user_id     UUID REFERENCES auth.users(id),
 *   title       TEXT NOT NULL,
 *   link        TEXT,
 *   body        TEXT,
 *   created_at  TIMESTAMPTZ DEFAULT NOW()
 * );
 * ALTER TABLE articles ENABLE ROW LEVEL SECURITY;
 * CREATE POLICY "Users manage own articles" ON articles
 *   FOR ALL USING (auth.uid() = user_id);
 */


// ── Imágenes privadas ────────────────────────────────────────────────────────
// El bucket es privado. En la base se guarda siempre la URL "canónica"
// (.../object/public/entry-images/<ruta>) como identificador estable, y para
// mostrar se piden links firmados que vencen.

const BUCKET = 'entry-images';
const RUTA = /\/storage\/v1\/object\/(?:public|sign)\/entry-images\/([^?]+)/;
const VIGENCIA = 60 * 60 * 12; // 12 horas

function rutaDeImagen(url: string): string | null {
  const m = RUTA.exec(url);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Devuelve la URL canónica (sin token) para guardar en la base. */
function urlCanonica(url: string): string {
  const ruta = rutaDeImagen(url);
  return ruta ? supabase.storage.from(BUCKET).getPublicUrl(ruta).data.publicUrl : url;
}

/** Cambia las URLs guardadas por links firmados para poder mostrarlas. */
async function firmarImagenes(urls: string[]): Promise<Map<string, string>> {
  const rutas = [...new Set(urls.map(rutaDeImagen).filter(Boolean) as string[])];
  const mapa = new Map<string, string>();
  if (!rutas.length) return mapa;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(rutas, VIGENCIA);
  if (error) { console.error('Error al firmar imágenes:', error.message); return mapa; }
  for (const d of data ?? []) if (d.path && d.signedUrl) mapa.set(d.path, d.signedUrl);
  return mapa;
}

export function generateEntryId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/**
 * Sube una imagen a Supabase Storage y devuelve un link firmado para mostrarla.
 * @param uri  En web: Data URL o blob URL. En mobile: file:// URI.
 * @param entryId  ID de la entrada (usado como carpeta).
 */
export async function uploadImage(uri: string, entryId: string): Promise<string> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('No autenticado');

  // En web la uri es blob:https://... y no trae extensión: se usa jpg
  const cand = uri.split('.').pop()?.split('?')[0]?.toLowerCase() ?? '';
  const ext = /^[a-z0-9]{2,5}$/.test(cand) ? cand : 'jpg';
  const filename = `${user.id}/${entryId}/${Date.now()}.${ext}`;

  let blob: Blob;

  if (Platform.OS === 'web') {
    // En web la uri puede ser un blob: o data: URL
    const res = await fetch(uri);
    blob = await res.blob();
  } else {
    // En mobile fetch() puede leer file:// URIs en Expo
    const res = await fetch(uri);
    blob = await res.blob();
  }

  const { error } = await supabase.storage
    .from('entry-images')
    .upload(filename, blob, { contentType: blob.type || 'image/jpeg', upsert: false });

  if (error) throw error;

  const { data, error: errFirma } = await supabase.storage.from(BUCKET).createSignedUrl(filename, VIGENCIA);
  if (errFirma || !data) throw errFirma ?? new Error('No se pudo firmar la imagen');
  return data.signedUrl;
}

/** Guarda (agrega o actualiza) una entrada en Supabase */
export async function saveEntry(entry: VisitEntry): Promise<void> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('No autenticado');

  const fila: Record<string, unknown> = {
    entry_id:       entry.entryId,
    user_id:        user.id,
    territory_id:   entry.territoryId,
    map_type:       entry.mapType,
    territory_name: entry.territoryName,
    category:       entry.categories.join(','),
    custom_category: entry.customCategory,
    visit_date:     entry.visitDate,
    contact:        entry.contact,
    organization:   entry.organization,
    notes:          entry.notes,
    images:         (entry.images ?? []).map(urlCanonica).join(','),
    created_at:     entry.createdAt,
    departamento_id: entry.departamentoId || null,
    departamento:    entry.departamento || null,
    localidad_id:    entry.localidadId || null,
    localidad:       entry.localidad || null,
  };

  let { error } = await supabase.from('visit_entries').upsert(fila, { onConflict: 'entry_id' });

  // Si todavía no se corrió la migración de departamento/localidad, guardar sin esas columnas
  if (error && error.code === 'PGRST204' && /departamento|localidad/.test(error.message ?? '')) {
    console.warn('Faltan las columnas departamento/localidad en visit_entries: se guarda sin ellas.');
    const { departamento_id, departamento, localidad_id, localidad, ...resto } = fila;
    ({ error } = await supabase.from('visit_entries').upsert(resto, { onConflict: 'entry_id' }));
  }

  if (error) throw error;
}

/** Elimina una entrada por su ID */
export async function deleteEntry(
  _mapType: MapType,
  _territoryId: string,
  entryId: string
): Promise<void> {
  const { error } = await supabase
    .from('visit_entries')
    .delete()
    .eq('entry_id', entryId);
  if (error) throw error;
}

/** Devuelve todas las entradas de un mapa, agrupadas por territorio */
export async function getAllEntries(
  mapType: MapType
): Promise<Record<string, VisitEntry[]>> {
  const { data, error } = await supabase
    .from('visit_entries')
    .select('*')
    .eq('map_type', mapType)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error al cargar entradas:', error.message);
    return {};
  }

  const guardadas = (data ?? []).flatMap(row =>
    row.images ? (row.images as string).split(',').map((s: string) => s.trim()).filter(Boolean) : []);
  const firmadas = await firmarImagenes(guardadas);
  const paraMostrar = (url: string) => firmadas.get(rutaDeImagen(url) ?? '') ?? url;

  const result: Record<string, VisitEntry[]> = {};
  for (const row of data ?? []) {
    const entry: VisitEntry = {
      entryId:        row.entry_id,
      territoryId:    row.territory_id,
      mapType:        row.map_type,
      territoryName:  row.territory_name,
      // Decode comma-separated string → array; handle legacy single-value rows
      categories:     row.category
        ? (row.category as string).split(',').map((s: string) => s.trim()).filter(Boolean) as any
        : [],
      customCategory: row.custom_category,
      visitDate:      row.visit_date,
      contact:        row.contact,
      organization:   row.organization,
      notes:          row.notes,
      images:         row.images
        ? (row.images as string).split(',').map((s: string) => s.trim()).filter(Boolean).map(paraMostrar)
        : [],
      createdAt:      row.created_at,
      // Columnas nuevas: pueden no existir o venir en null en filas viejas
      departamentoId: row.departamento_id ?? '',
      departamento:   row.departamento ?? '',
      localidadId:    row.localidad_id ?? '',
      localidad:      row.localidad ?? '',
    };
    if (!result[entry.territoryId]) result[entry.territoryId] = [];
    result[entry.territoryId].push(entry);
  }
  return result;
}

// ── Artículos ────────────────────────────────────────────────────────────────

export async function saveArticle(article: Article): Promise<void> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('No autenticado');

  const { error } = await supabase.from('articles').upsert({
    article_id: article.articleId,
    user_id:    user.id,
    title:      article.title,
    link:       article.link,
    body:       article.body,
    created_at: article.createdAt,
  }, { onConflict: 'article_id' });

  if (error) throw error;
}

export async function deleteArticle(articleId: string): Promise<void> {
  const { error } = await supabase
    .from('articles')
    .delete()
    .eq('article_id', articleId);
  if (error) throw error;
}

export async function getAllArticles(): Promise<Article[]> {
  const { data, error } = await supabase
    .from('articles')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error al cargar artículos:', error.message);
    return [];
  }

  return (data ?? []).map(row => ({
    articleId: row.article_id,
    title:     row.title,
    link:      row.link ?? '',
    body:      row.body ?? '',
    createdAt: row.created_at,
  }));
}
