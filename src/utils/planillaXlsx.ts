/**
 * Planilla de actividades en Excel (.xlsx): la planilla modelo y la exportación
 * con las mismas listas desplegables. Hojas:
 *   - "Carga": una actividad por fila. Ubicación, Mapa y Categoría con lista
 *     desplegable; Fecha con validación de fecha.
 *   - "Instrucciones": cómo completarla.
 *   - "Listas" (oculta): ubicaciones, categorías y mapas para los desplegables.
 * La lista de ubicaciones sale de ubicaciones.ts (la misma que usa la importación).
 */
import { VisitEntry, Category } from '../types';
import { categoriasActuales } from './categorias';
import {
  Campo, FilaPlanilla, CAMPOS, CAMPOS_PLANTILLA, TITULO_CAMPO, MAPA_LABEL, FILAS_EJEMPLO,
  ID_EJEMPLO, filaDeEntrada, parsearFecha, fechaASerieExcel,
} from './importCsv';
import { ubicaciones } from './ubicaciones';
import { HojaXlsx, CeldaXlsx, ValidacionXlsx, escribirXlsx, letraColumna } from './xlsx';

export const NOMBRE_PLANTILLA = 'planilla-modelo-territorios.xlsx';

/** Filas con validación (como mínimo) */
const FILAS_VALIDADAS = 1000;

const ANCHO: Record<Campo, number> = {
  id: 13, mapa: 13, ubicacion: 48, provincia: 18, departamento: 24, localidad: 24,
  categoria: 34, fecha: 12, contacto: 24, organizacion: 30, notas: 50,
};

const TITULOS = ['Cómo completarla', 'Cómo importarla'];

function instrucciones(cats: Category[]): string[] {
  return [
    'Planilla de carga de actividades - Territorios',
    '',
    'Cómo completarla',
    `1. Cargá una actividad por fila en la hoja "Carga". Las filas de ejemplo (ID = ${ID_EJEMPLO}) no se importan: podés borrarlas.`,
    '2. Ubicación: empezá a escribir el nombre de la ciudad, el barrio o el partido y elegí de la lista. '
      + 'Si el lugar no está en la lista, elegí el partido o departamento (ej. "Partido de Merlo (Buenos Aires)", '
      + '"Departamento Junín (San Luis)", "Comuna 14 (CABA)") o la provincia (ej. "Provincia de San Luis").',
    '3. Hay localidades con el mismo nombre en distintos lugares: mirá el partido y la provincia entre paréntesis '
      + '(ej. "Merlo (Merlo, Buenos Aires)" y "Merlo (Junín, San Luis)").',
    '4. Mapa: dejalo vacío y la app lo elige sola. CABA y los 24 partidos del conurbano van al mapa AMBA; '
      + 'el resto de la provincia de Buenos Aires al mapa Buenos Aires; las demás provincias al mapa Argentina. '
      + 'Completalo solo si querés otro mapa (ej. "Argentina" para cargar algo de Buenos Aires a nivel provincia).',
    '5. Categoría: elegí de la lista (las mismas para todos los mapas). Para poner varias, escribilas separadas '
      + 'con " / " (ej. "Relación política / Informe"); Excel va a avisar que no está en la lista: aceptá igual. '
      + 'Si escribís una categoría que no existe, al importar la app te ofrece crearla.',
    `   Categorías: ${cats.join('  |  ')}`,
    '6. Fecha: DD/MM/AAAA (ej. 15/03/2026).',
    '7. Contacto, Organización y Notas: texto libre.',
    '8. ID: dejalo vacío en las actividades nuevas. Las planillas exportadas desde la app traen el ID: '
      + 'si lo dejás, al importar se actualiza esa actividad en vez de crear otra.',
    '9. En las planillas exportadas también están Provincia, Departamento / Partido y Localidad / Ciudad, '
      + 'solo para leer y ordenar. Si cambiás el lugar, cambiá la Ubicación y borrá esas tres columnas.',
    '',
    'Cómo importarla',
    'En la app: Inicio > Importar / Exportar > Elegir archivo. Antes de guardar vas a ver cada fila con su estado '
      + '(lista, a revisar o con error), dónde va a quedar, y vas a poder corregirla o excluirla.',
    'Se puede subir el .xlsx (desde la web) o un CSV. En Google Sheets: Archivo > Descargar > Microsoft Excel (.xlsx).',
  ];
}

/** Arma las hojas de la planilla con las filas y columnas dadas */
export function hojasPlanilla(filas: FilaPlanilla[], campos: Campo[], categorias: Category[] = categoriasActuales()): HojaXlsx[] {
  const lista = ubicaciones();
  const cats = categorias;
  const mapas = Object.values(MAPA_LABEL);
  const largoListas = Math.max(lista.length, cats.length, mapas.length) + 1;
  const listas: CeldaXlsx[][] = [['Ubicación', 'Categoría', 'Mapa']];
  for (let i = 0; i < largoListas - 1; i++) listas.push([lista[i]?.etiqueta, cats[i], mapas[i]]);

  const iFecha = campos.indexOf('fecha');
  const carga: CeldaXlsx[][] = [campos.map(c => TITULO_CAMPO[c])];
  for (const f of filas) {
    carga.push(campos.map(c => {
      if (c === 'fecha') {
        const iso = parsearFecha(f.fecha);
        return iso ? fechaASerieExcel(iso) : f.fecha;
      }
      return f[c];
    }));
  }

  const ultima = Math.max(FILAS_VALIDADAS, filas.length + 500);
  const rango = (c: Campo) => {
    const l = letraColumna(campos.indexOf(c));
    return `${l}2:${l}${ultima}`;
  };
  const validaciones: ValidacionXlsx[] = [];
  if (campos.includes('ubicacion')) validaciones.push({
    rango: rango('ubicacion'), tipo: 'list',
    formula1: `Listas!$A$2:$A$${lista.length + 1}`,
    tituloError: 'Ubicación no válida',
    mensajeError: 'Elegí una ubicación de la lista. Empezá a escribir el nombre de la ciudad, barrio o partido. Si no está, elegí el partido o departamento.',
    tituloAyuda: 'Ubicación',
    mensajeAyuda: 'Escribí el comienzo del nombre (ej. Merlo) y elegí de la lista. Si el lugar no está, elegí el partido o departamento.',
  });
  if (campos.includes('mapa')) validaciones.push({
    rango: rango('mapa'), tipo: 'list',
    formula1: `Listas!$C$2:$C$${mapas.length + 1}`,
    tituloError: 'Mapa no válido',
    mensajeError: 'Elegí Argentina, Buenos Aires o AMBA, o dejalo vacío para que la app lo elija.',
    tituloAyuda: 'Mapa (opcional)',
    mensajeAyuda: 'Dejalo vacío: la app elige el mapa según la ubicación.',
  });
  if (campos.includes('categoria')) validaciones.push({
    rango: rango('categoria'), tipo: 'list',
    formula1: `Listas!$B$2:$B$${cats.length + 1}`,
    estiloError: 'warning',
    tituloError: 'Categoría',
    mensajeError: 'No está en la lista. Si son varias separadas con " / " o una categoría nueva, aceptá: la app te ofrece crearla al importar.',
    tituloAyuda: 'Categoría',
    mensajeAyuda: 'Elegí de la lista. Para varias, separalas con " / ". Ver la hoja Instrucciones.',
  });
  if (iFecha >= 0) validaciones.push({
    rango: rango('fecha'), tipo: 'date',
    formula1: String(fechaASerieExcel('2000-01-01')),
    formula2: String(fechaASerieExcel('2100-12-31')),
    tituloError: 'Fecha no válida',
    mensajeError: 'Escribí la fecha como DD/MM/AAAA (ej. 15/03/2026).',
  });

  const textos = instrucciones(cats);
  return [
    {
      nombre: 'Carga', filas: carga, encabezado: true,
      anchos: campos.map(c => ANCHO[c]),
      columnasFecha: iFecha >= 0 ? [iFecha] : [],
      validaciones,
    },
    {
      nombre: 'Instrucciones', filas: textos.map(t => [t]),
      anchos: [120], ajustarTexto: true,
      filasTitulo: textos.map((t, i) => (i === 0 || TITULOS.includes(t) ? i : -1)).filter(i => i >= 0),
    },
    { nombre: 'Listas', filas: listas, oculta: true, anchos: [60, 32, 14], encabezado: true },
  ];
}

/** Planilla modelo (.xlsx) con filas de ejemplo y las categorías dadas (por defecto, las actuales) */
export function plantillaXlsx(categorias?: Category[]): Uint8Array {
  return escribirXlsx(hojasPlanilla(FILAS_EJEMPLO, CAMPOS_PLANTILLA, categorias));
}

/** Exportación de actividades (.xlsx), con todas las columnas y los mismos desplegables */
export function exportacionXlsx(entradas: VisitEntry[], categorias?: Category[]): Uint8Array {
  return escribirXlsx(hojasPlanilla(entradas.map(filaDeEntrada), CAMPOS, categorias));
}
