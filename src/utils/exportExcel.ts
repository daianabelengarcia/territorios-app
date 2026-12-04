import { Platform } from 'react-native';
import { VisitEntry, MapType } from '../types';
import { csvDeEntradas, csvPlantilla, esArchivoExcel, MAPA_LABEL } from './importCsv';

const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function hoy(): string {
  return new Date().toISOString().split('T')[0];
}

/** Descarga en el navegador (web) */
function downloadOnWeb(data: string | Uint8Array, fileName: string, mime: string): void {
  const blob = new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Comparte en móvil (iOS / Android) */
async function shareOnMobile(csv: string, fileName: string): Promise<void> {
  const FileSystem = await import('expo-file-system/legacy');
  const Sharing    = await import('expo-sharing');

  const uri = (FileSystem.cacheDirectory ?? '') + fileName;
  await FileSystem.writeAsStringAsync(uri, csv, { encoding: FileSystem.EncodingType.UTF8 });

  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) throw new Error('El dispositivo no puede compartir archivos.');

  await Sharing.shareAsync(uri, {
    mimeType: 'text/csv',
    dialogTitle: `Exportar`,
    UTI: 'public.comma-separated-values-text',
  });
}

/** Guarda un CSV: descarga en web, compartir en el celular */
export async function guardarCsv(csv: string, fileName: string): Promise<void> {
  if (Platform.OS === 'web') downloadOnWeb(csv, fileName, 'text/csv;charset=utf-8;');
  else await shareOnMobile(csv, fileName);
}

function aplanar(allEntries: Record<string, VisitEntry[]>): VisitEntry[] {
  return Object.values(allEntries).flat();
}

/**
 * Exporta las actividades con el formato de la planilla (ida y vuelta: se puede
 * editar y volver a importar). En web: .xlsx con listas desplegables; en el
 * celular: CSV.
 */
export async function exportToExcel(
  allEntries: Record<string, VisitEntry[]>,
  mapType: MapType | 'todos',
  formato: 'xlsx' | 'csv' = Platform.OS === 'web' ? 'xlsx' : 'csv',
): Promise<void> {
  const label = mapType === 'todos' ? 'Todos' : MAPA_LABEL[mapType].replace(/\s+/g, '');
  const base = `Territorios_${label}_${hoy()}`;
  const entradas = aplanar(allEntries);

  if (formato === 'xlsx' && Platform.OS === 'web') {
    const { exportacionXlsx } = await import('./planillaXlsx');
    downloadOnWeb(exportacionXlsx(entradas), `${base}.xlsx`, MIME_XLSX);
    return;
  }
  await guardarCsv(csvDeEntradas(entradas), `${base}.csv`);
}

/**
 * Planilla modelo. En web se arma en el momento con las categorías actuales
 * (incluye las creadas por los usuarios); si falla, se baja el .xlsx publicado
 * con la app (public/). En el celular: CSV.
 */
export async function descargarPlantilla(formato: 'xlsx' | 'csv' = Platform.OS === 'web' ? 'xlsx' : 'csv'): Promise<void> {
  if (formato === 'xlsx' && Platform.OS === 'web') {
    const { NOMBRE_PLANTILLA, plantillaXlsx } = await import('./planillaXlsx');
    let bytes: Uint8Array | null = null;
    try {
      bytes = plantillaXlsx();
    } catch (e) {
      console.warn('No se pudo armar la planilla modelo; se usa la publicada.', e);
      const res = await fetch(`${process.env.EXPO_BASE_URL ?? ''}/${NOMBRE_PLANTILLA}`);
      const b = res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
      if (!b || !esArchivoExcel(b)) throw new Error('No se pudo descargar la planilla modelo.');
      bytes = b;
    }
    downloadOnWeb(bytes, NOMBRE_PLANTILLA, MIME_XLSX);
    return;
  }
  await guardarCsv(csvPlantilla(), 'planilla-modelo-territorios.csv');
}
