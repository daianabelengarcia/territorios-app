import { Platform } from 'react-native';
import {
  LecturaPlanilla, leerPlanilla, leerFilasPlanilla, decodificarBytes, base64ABytes, esArchivoExcel,
} from './importCsv';

export interface ArchivoLeido {
  nombre: string;
  lectura: LecturaPlanilla;
}

/** Elige el archivo: <input type="file"> oculto en web */
function elegirEnWeb(): Promise<{ nombre: string; bytes: Uint8Array } | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    input.style.display = 'none';
    input.onchange = async () => {
      const f = input.files?.[0];
      input.remove();
      if (!f) { resolve(null); return; }
      try { resolve({ nombre: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }); }
      catch (e) { reject(e); }
    };
    input.addEventListener('cancel', () => { input.remove(); resolve(null); });
    document.body.appendChild(input);
    input.click();
  });
}

/** Elige el archivo en el celular (expo-document-picker) */
async function elegirEnCelular(): Promise<{ nombre: string; bytes: Uint8Array } | null> {
  const DocumentPicker = await import('expo-document-picker');
  const FileSystem = await import('expo-file-system/legacy');
  const res = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  const b64 = await FileSystem.readAsStringAsync(a.uri, { encoding: FileSystem.EncodingType.Base64 });
  return { nombre: a.name ?? 'archivo', bytes: base64ABytes(b64) };
}

/** Pasa los bytes del archivo a filas de la planilla (CSV en todos lados, .xlsx solo en web) */
export async function interpretarArchivo(nombre: string, bytes: Uint8Array): Promise<LecturaPlanilla> {
  if (/\.(numbers|ods)$/i.test(nombre)) {
    throw new Error('Ese formato no se puede leer. Guardalo como .xlsx o como CSV.');
  }
  if (esArchivoExcel(bytes)) {
    if (bytes[0] === 0xD0) {
      throw new Error('Es un Excel del formato viejo (.xls). Abrilo y guardalo como "Libro de Excel (.xlsx)" o como "CSV UTF-8".');
    }
    if (Platform.OS !== 'web') {
      throw new Error('Desde el celular solo se pueden subir archivos CSV. Para subir el .xlsx usá la app en la computadora, o guardalo como "CSV UTF-8".');
    }
    // Solo en web: el lector de .xlsx se carga recién acá
    const { leerXlsx } = await import('./xlsx');
    const libro = leerXlsx(bytes, 'Carga');
    return leerFilasPlanilla(libro.filas);
  }
  return leerPlanilla(decodificarBytes(bytes));
}

/** Abre el selector de archivos y lee la planilla. null si se canceló. */
export async function elegirYLeerPlanilla(): Promise<ArchivoLeido | null> {
  const archivo = Platform.OS === 'web' ? await elegirEnWeb() : await elegirEnCelular();
  if (!archivo) return null;
  return { nombre: archivo.nombre, lectura: await interpretarArchivo(archivo.nombre, archivo.bytes) };
}
