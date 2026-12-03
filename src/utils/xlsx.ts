/**
 * Lectura y escritura mínima de archivos .xlsx (Office Open XML) sin
 * dependencias pesadas: solo fflate para el zip. Alcanza para la planilla de
 * actividades: texto, números, fechas, estilos básicos, hojas ocultas y
 * validaciones de datos (listas desplegables y fechas).
 *
 * En la app se carga con import() dinámico y solo en web.
 */
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';

export type CeldaXlsx = string | number | null | undefined;

export interface ValidacionXlsx {
  /** Rango, ej. "C2:C1000" */
  rango: string;
  tipo: 'list' | 'date';
  /** Para list: rango (Listas!$A$2:$A$9) o lista entre comillas. Para date: número de serie */
  formula1: string;
  formula2?: string;
  estiloError?: 'stop' | 'warning' | 'information';
  tituloError?: string;
  mensajeError?: string;
  tituloAyuda?: string;
  mensajeAyuda?: string;
}

export interface HojaXlsx {
  nombre: string;
  filas: CeldaXlsx[][];
  oculta?: boolean;
  /** Ancho de cada columna (en caracteres) */
  anchos?: number[];
  /** Fila 1 como encabezado (negrita, fondo) y congelada */
  encabezado?: boolean;
  /** Columnas (índice desde 0) con formato de fecha DD/MM/AAAA */
  columnasFecha?: number[];
  /** Texto ajustado en todas las celdas */
  ajustarTexto?: boolean;
  /** Filas (índice desde 0) en negrita grande */
  filasTitulo?: number[];
  validaciones?: ValidacionXlsx[];
}

// Estilos (índices en cellXfs de styles.xml)
const E_NORMAL = 0, E_ENCABEZADO = 1, E_FECHA = 2, E_AJUSTE = 3, E_TITULO = 4;

const FECHA_FIJA = new Date(Date.UTC(2026, 0, 1)); // zip reproducible

export function letraColumna(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function indiceColumna(letras: string): number {
  let n = 0;
  for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function xml(s: string): string {
  return s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>
<fonts count="3">
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="14"/><color rgb="FF003366"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF003366"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** Arma el archivo .xlsx (bytes) con las hojas dadas. */
export function escribirXlsx(hojas: HojaXlsx[]): Uint8Array {
  const sst: string[] = [];
  const sstIndice = new Map<string, number>();
  const cadena = (s: string) => {
    let i = sstIndice.get(s);
    if (i === undefined) { i = sst.length; sst.push(s); sstIndice.set(s, i); }
    return i;
  };
  const primeraVisible = hojas.findIndex(h => !h.oculta);

  const archivos: Record<string, Uint8Array> = {};
  hojas.forEach((h, n) => {
    const fechas = new Set(h.columnasFecha ?? []);
    const titulos = new Set(h.filasTitulo ?? []);
    const partes: string[] = [];
    partes.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
      + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">');
    partes.push(`<sheetViews><sheetView workbookViewId="0"${n === primeraVisible ? ' tabSelected="1"' : ''}>`
      + (h.encabezado ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : '')
      + '</sheetView></sheetViews>');
    partes.push('<sheetFormatPr defaultRowHeight="15"/>');
    if (h.anchos?.length) {
      partes.push('<cols>' + h.anchos.map((w, i) => {
        const estilo = fechas.has(i) ? ` style="${E_FECHA}"` : h.ajustarTexto ? ` style="${E_AJUSTE}"` : '';
        return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${estilo}/>`;
      }).join('') + '</cols>');
    }
    partes.push('<sheetData>');
    h.filas.forEach((fila, r) => {
      const celdas: string[] = [];
      fila.forEach((v, c) => {
        if (v === null || v === undefined || v === '') return;
        const ref = `${letraColumna(c)}${r + 1}`;
        let s = E_NORMAL;
        if (h.encabezado && r === 0) s = E_ENCABEZADO;
        else if (titulos.has(r)) s = E_TITULO;
        else if (fechas.has(c) && typeof v === 'number') s = E_FECHA;
        else if (h.ajustarTexto) s = E_AJUSTE;
        const attrS = s ? ` s="${s}"` : '';
        if (typeof v === 'number') celdas.push(`<c r="${ref}"${attrS}><v>${v}</v></c>`);
        else celdas.push(`<c r="${ref}"${attrS} t="s"><v>${cadena(v)}</v></c>`);
      });
      const alto = h.encabezado && r === 0 ? ' ht="30" customHeight="1"' : '';
      partes.push(`<row r="${r + 1}"${alto}>${celdas.join('')}</row>`);
    });
    partes.push('</sheetData>');
    if (h.validaciones?.length) {
      partes.push(`<dataValidations count="${h.validaciones.length}">`);
      for (const v of h.validaciones) {
        const attrs = [
          `type="${v.tipo}"`,
          v.estiloError && v.estiloError !== 'stop' ? `errorStyle="${v.estiloError}"` : '',
          v.tipo === 'date' ? 'operator="between"' : '',
          'allowBlank="1"', 'showInputMessage="1"', 'showErrorMessage="1"',
          v.tituloError ? `errorTitle="${xml(v.tituloError.slice(0, 32))}"` : '',
          v.mensajeError ? `error="${xml(v.mensajeError.slice(0, 225))}"` : '',
          v.tituloAyuda ? `promptTitle="${xml(v.tituloAyuda.slice(0, 32))}"` : '',
          v.mensajeAyuda ? `prompt="${xml(v.mensajeAyuda.slice(0, 255))}"` : '',
          `sqref="${v.rango}"`,
        ].filter(Boolean).join(' ');
        partes.push(`<dataValidation ${attrs}><formula1>${xml(v.formula1)}</formula1>`
          + (v.formula2 ? `<formula2>${xml(v.formula2)}</formula2>` : '') + '</dataValidation>');
      }
      partes.push('</dataValidations>');
    }
    partes.push('<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>');
    partes.push('</worksheet>');
    archivos[`xl/worksheets/sheet${n + 1}.xml`] = strToU8(partes.join(''));
  });

  archivos['xl/sharedStrings.xml'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sst.length}" uniqueCount="${sst.length}">`
    + sst.map(s => `<si><t xml:space="preserve">${xml(s)}</t></si>`).join('')
    + '</sst>');
  archivos['xl/styles.xml'] = strToU8(STYLES);
  archivos['xl/workbook.xml'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
    + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + `<bookViews><workbookView activeTab="${Math.max(0, primeraVisible)}"/></bookViews><sheets>`
    + hojas.map((h, n) => `<sheet name="${xml(h.nombre)}" sheetId="${n + 1}"${h.oculta ? ' state="hidden"' : ''} r:id="rId${n + 1}"/>`).join('')
    + '</sheets></workbook>');
  archivos['xl/_rels/workbook.xml.rels'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + hojas.map((_, n) => `<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n + 1}.xml"/>`).join('')
    + `<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
    + `<Relationship Id="rId${hojas.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`
    + '</Relationships>');
  archivos['_rels/.rels'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
    + '</Relationships>');
  archivos['[Content_Types].xml'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + hojas.map((_, n) => `<Override PartName="/xl/worksheets/sheet${n + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
    + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
    + '</Types>');

  // Orden fijo de las partes ([Content_Types].xml primero) y fecha fija: archivo reproducible
  const orden = ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels',
    'xl/styles.xml', 'xl/sharedStrings.xml', ...hojas.map((_, n) => `xl/worksheets/sheet${n + 1}.xml`)];
  const zip: Record<string, [Uint8Array, { mtime: Date }]> = {};
  for (const nombre of orden) zip[nombre] = [archivos[nombre], { mtime: FECHA_FIJA }];
  return zipSync(zip, { level: 6 });
}

// ── Lectura ───────────────────────────────────────────────────────────────────

function desescapar(s: string): string {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&amp;/g, '&')
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/** Texto de un <si> o <is>: concatena los <t> (sin los de fonética <rPh>) */
function textoRico(x: string): string {
  const sinFonetica = x.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let s = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sinFonetica))) s += m[1] ? desescapar(m[1]) : '';
  return s;
}

function atributo(attrs: string, nombre: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${nombre}="([^"]*)"`).exec(attrs);
  return m ? desescapar(m[1]) : undefined;
}

export interface LibroLeido {
  hojas: { nombre: string; oculta: boolean }[];
  /** Celdas de la hoja elegida (texto; los números como texto) */
  filas: string[][];
  hoja: string;
}

/**
 * Lee un .xlsx y devuelve las celdas de la hoja `preferida` (si existe) o de la
 * primera hoja visible.
 */
export function leerXlsx(bytes: Uint8Array, preferida = 'Carga'): LibroLeido {
  const files = unzipSync(bytes, { filter: f => f.name.startsWith('xl/') });
  const leer = (n: string) => (files[n] ? strFromU8(files[n]) : '');

  const wb = leer('xl/workbook.xml');
  if (!wb) throw new Error('El archivo no es una planilla de Excel válida.');
  const rels = leer('xl/_rels/workbook.xml.rels');
  const destinos = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = atributo(m[1], 'Id'), target = atributo(m[1], 'Target');
    if (id && target) destinos.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  const hojas: { nombre: string; oculta: boolean; ruta: string }[] = [];
  for (const m of wb.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const rid = atributo(m[1], 'r:id') ?? '';
    hojas.push({
      nombre: atributo(m[1], 'name') ?? '',
      oculta: (atributo(m[1], 'state') ?? 'visible') !== 'visible',
      ruta: destinos.get(rid) ?? '',
    });
  }
  if (!hojas.length) throw new Error('La planilla no tiene hojas.');
  const norm = (s: string) => s.trim().toLowerCase();
  const hoja = hojas.find(h => norm(h.nombre) === norm(preferida)) ?? hojas.find(h => !h.oculta) ?? hojas[0];

  const sst: string[] = [];
  for (const m of leer('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)) sst.push(m[1] ? textoRico(m[1]) : '');

  const filas: string[][] = [];
  const xmlHoja = leer(hoja.ruta);
  let rSecuencial = 0;
  for (const mr of xmlHoja.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(atributo(mr[1], 'r') ?? rSecuencial + 1) - 1;
    rSecuencial = r + 1;
    const fila: string[] = [];
    let cSecuencial = 0;
    for (const mc of (mr[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = atributo(mc[1], 'r');
      const c = ref ? indiceColumna(ref.replace(/\d+/g, '')) : cSecuencial;
      cSecuencial = c + 1;
      const t = atributo(mc[1], 't');
      const cuerpo = mc[2] ?? '';
      const v = /<v>([\s\S]*?)<\/v>/.exec(cuerpo)?.[1];
      let valor = '';
      if (t === 's') valor = v !== undefined ? (sst[Number(v)] ?? '') : '';
      else if (t === 'inlineStr') valor = textoRico(cuerpo);
      else if (t === 'b') valor = v === '1' ? 'VERDADERO' : 'FALSO';
      else valor = v !== undefined ? desescapar(v) : '';
      while (fila.length < c) fila.push('');
      fila[c] = valor;
    }
    while (filas.length < r) filas.push([]);
    filas[r] = fila;
  }
  return { hojas: hojas.map(h => ({ nombre: h.nombre, oculta: h.oculta })), filas, hoja: hoja.nombre };
}
