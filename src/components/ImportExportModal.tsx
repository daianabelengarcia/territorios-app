import React, { useMemo, useRef, useState } from 'react';
import {
  Modal, View, Text, TouchableOpacity, StyleSheet, Platform, ScrollView,
  FlatList, TextInput, ActivityIndicator, KeyboardAvoidingView, useWindowDimensions,
} from 'react-native';

import { VisitEntry, MapType, Category } from '../types';
import { useCategorias, crearCategoria } from '../storage/categories';
import { colorCategoria, claveCategoria } from '../utils/categorias';
import { getAllEntries, saveEntry, generateEntryId } from '../storage/database';
import {
  FilaPlanilla, AnalisisFila, Problema, analizarFila, avisosRepetidas, idsRepetidos,
  parsearCategorias,
} from '../utils/importCsv';
import { elegirYLeerPlanilla } from '../utils/leerArchivoPlanilla';
import { exportToExcel, descargarPlantilla } from '../utils/exportExcel';
import { avisarCambioEntradas } from '../utils/entriesEvents';
import SearchableSelect from './SearchableSelect';

const C = {
  primary:   '#003366',
  secondary: '#0055A5',
  white:     '#FFFFFF',
  text:      '#1A2C45',
  muted:     '#6B87A8',
  border:    '#C8D8EA',
  bg:        '#F0F4FA',
  ok:        '#2E7D32', okBg: '#E8F5E9',
  warn:      '#B26A00', warnBg: '#FFF8E1',
  err:       '#C62828', errBg: '#FFEBEE',
  off:       '#90A4AE', offBg: '#F3F5F7',
};

const MAPAS: MapType[] = ['argentina', 'buenosaires', 'amba'];

interface FilaEstado {
  key: string;
  linea: number;
  raw: FilaPlanilla;
  idNuevo: string;
  excluida: boolean;
}

interface Resultado {
  creadas: number;
  actualizadas: number;
  fallidas: { linea: number; motivo: string }[];
}

interface Props {
  visible: boolean;
  onClose: () => void;
}

type Paso = 'inicio' | 'cargando' | 'revision' | 'guardando' | 'resultado';
type Filtro = 'todas' | 'problemas' | 'ok';

export default function ImportExportModal({ visible, onClose }: Props) {
  const { width } = useWindowDimensions();
  const esWeb = Platform.OS === 'web';
  const ancho = esWeb && width >= 768;

  const [paso, setPaso] = useState<Paso>('inicio');
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState('');
  const [archivo, setArchivo] = useState('');
  const [ignoradas, setIgnoradas] = useState<string[]>([]);
  const [filas, setFilas] = useState<FilaEstado[]>([]);
  const [existentes, setExistentes] = useState<Map<string, VisitEntry>>(new Map());
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const [progreso, setProgreso] = useState({ hechas: 0, total: 0 });
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const cache = useRef(new Map<string, AnalisisFila>());
  const { lista: categorias } = useCategorias();
  const listaAnalizada = useRef<Category[]>(categorias);
  const [filtroCategoria, setFiltroCategoria] = useState<string | null>(null);
  const [creando, setCreando] = useState<string | null>(null);

  // ── Análisis (se recalcula solo la fila que cambia) ─────────────────────────
  const analisis = useMemo(() => {
    // Si cambió la lista de categorías (se creó una), se vuelve a analizar todo
    if (listaAnalizada.current !== categorias) { cache.current.clear(); listaAnalizada.current = categorias; }
    const repetidos = idsRepetidos(filas.map(f => f.raw));
    const res = filas.map((f, i) => {
      const ignorarId = repetidos.has(i);
      const k = JSON.stringify([f.raw, f.idNuevo, ignorarId]);
      let a = cache.current.get(k);
      if (!a) {
        a = analizarFila(f.raw, f.idNuevo, { existentes, ignorarId, categorias });
        if (ignorarId) a = { ...a, avisos: [...a.avisos, 'El ID ya aparece en otra fila del archivo: esta se crea como nueva.'] };
        cache.current.set(k, a);
      }
      return a;
    });
    const rep = avisosRepetidas(
      res.map((a, i) => (!filas[i].excluida && a.estado === 'ok' ? a.entrada : undefined)),
      filas.map(f => f.linea),
      existentes,
    );
    return res.map((a, i) => (rep[i] ? { ...a, avisos: [...a.avisos, rep[i]!] } : a));
  }, [filas, existentes, categorias]);

  const cuentas = useMemo(() => {
    const c = { ok: 0, revisar: 0, error: 0, excluidas: 0, avisos: 0 };
    analisis.forEach((a, i) => {
      if (filas[i].excluida) { c.excluidas++; return; }
      c[a.estado]++;
      if (a.estado === 'ok' && a.avisos.length) c.avisos++;
    });
    return c;
  }, [analisis, filas]);

  /** Categorías que no existen, con cuántas filas (incluidas) las usan */
  const nuevas = useMemo(() => {
    const m = new Map<string, { nombre: string; filas: number }>();
    analisis.forEach((a, i) => {
      if (filas[i].excluida) return;
      for (const p of a.problemas) for (const n of p.categoriasNuevas ?? []) {
        const k = claveCategoria(n);
        const x = m.get(k) ?? { nombre: n, filas: 0 };
        x.filas++;
        m.set(k, x);
      }
    });
    return [...m.entries()].map(([clave, x]) => ({ clave, ...x }));
  }, [analisis, filas]);

  const usaCategoriaNueva = (a: AnalisisFila, clave: string) =>
    a.problemas.some(p => (p.categoriasNuevas ?? []).some(n => claveCategoria(n) === clave));

  const visibles = useMemo(() => filas
    .map((f, i) => ({ f, a: analisis[i] }))
    .filter(({ f, a }) =>
      filtroCategoria ? !f.excluida && usaCategoriaNueva(a, filtroCategoria)
        : filtro === 'todas' ? true
        : filtro === 'ok' ? !f.excluida && a.estado === 'ok'
        : !f.excluida && (a.estado !== 'ok' || a.avisos.length > 0)),
  [filas, analisis, filtro, filtroCategoria]);

  // ── Acciones ─────────────────────────────────────────────────────────────────
  function reiniciar() {
    setPaso('inicio'); setError(''); setFilas([]); setResultado(null); setFiltroCategoria(null);
    setArchivo(''); setIgnoradas([]); setFiltro('todas'); cache.current.clear();
  }

  function cerrar() {
    if (paso === 'guardando') return;
    reiniciar();
    onClose();
  }

  async function conOcupado(etiqueta: string, fn: () => Promise<void>) {
    setError(''); setOcupado(etiqueta);
    try { await fn(); } catch (e: any) { setError(e?.message ?? 'Error inesperado.'); }
    finally { setOcupado(''); }
  }

  async function cargarExistentes(): Promise<Map<string, VisitEntry>> {
    const porMapa = await Promise.all(MAPAS.map(m => getAllEntries(m)));
    const mapa = new Map<string, VisitEntry>();
    for (const grupo of porMapa) for (const lista of Object.values(grupo)) for (const e of lista) mapa.set(e.entryId, e);
    return mapa;
  }

  async function exportarTodo(formato: 'xlsx' | 'csv') {
    await conOcupado(`exportar-${formato}`, async () => {
      const todas = await cargarExistentes();
      if (!todas.size) throw new Error('No hay actividades guardadas para exportar.');
      await exportToExcel({ todas: [...todas.values()] }, 'todos', formato);
    });
  }

  async function elegirArchivo() {
    setError('');
    let leido;
    try {
      leido = await elegirYLeerPlanilla();
    } catch (e: any) {
      setError(e?.message ?? 'No se pudo leer el archivo.');
      return;
    }
    if (!leido) return;
    if (leido.lectura.error) { setError(leido.lectura.error); return; }
    if (!leido.lectura.filas.length) { setError('La planilla no tiene filas con datos.'); return; }

    setPaso('cargando');
    try {
      const ex = await cargarExistentes();
      cache.current.clear();
      setExistentes(ex);
      setArchivo(leido.nombre);
      setIgnoradas(leido.lectura.ignoradas);
      setFilas(leido.lectura.filas.map((f, i) => ({
        key: `${i}-${f.linea}`,
        linea: f.linea,
        raw: f.valores,
        idNuevo: generateEntryId() + i.toString(36),
        excluida: f.valores.id.trim().toUpperCase() === 'EJEMPLO',
      })));
      setFiltro('todas');
      setPaso('revision');
    } catch (e: any) {
      setError(e?.message ?? 'No se pudieron cargar tus actividades.');
      setPaso('inicio');
    }
  }

  /** Crea una categoría nueva (solo cuando el usuario lo pide): arregla todas las filas que la usan */
  async function crearCategoriaNueva(nombre: string) {
    if (creando) return;
    setError(''); setCreando(claveCategoria(nombre));
    try {
      await crearCategoria(nombre);
      setFiltroCategoria(null);
    } catch (e: any) {
      setError(`No se pudo crear la categoría "${nombre}": ${e?.message ?? 'error inesperado'}`);
    } finally {
      setCreando(null);
    }
  }

  function cambiarFila(key: string, cambios: Partial<FilaPlanilla>) {
    setFilas(prev => prev.map(f => (f.key === key ? { ...f, raw: { ...f.raw, ...cambios } } : f)));
  }

  function alternarExcluida(key: string) {
    setFilas(prev => prev.map(f => (f.key === key ? { ...f, excluida: !f.excluida } : f)));
  }

  function excluirConProblemas() {
    setFilas(prev => prev.map((f, i) => (analisis[i].estado !== 'ok' ? { ...f, excluida: true } : f)));
  }

  async function importar() {
    const aGuardar = filas
      .map((f, i) => ({ f, a: analisis[i] }))
      .filter(({ f, a }) => !f.excluida && a.estado === 'ok' && a.entrada);
    if (!aGuardar.length) return;

    setPaso('guardando');
    setProgreso({ hechas: 0, total: aGuardar.length });
    const res: Resultado = { creadas: 0, actualizadas: 0, fallidas: [] };
    const base = Date.now();
    const LOTE = 4;
    for (let i = 0; i < aGuardar.length; i += LOTE) {
      const lote = aGuardar.slice(i, i + LOTE);
      await Promise.all(lote.map(async ({ f, a }, j) => {
        const entrada: VisitEntry = {
          ...a.entrada!,
          createdAt: a.entrada!.createdAt || new Date(base + i + j).toISOString(),
        };
        try {
          await saveEntry(entrada);
          if (a.accion === 'actualizar') res.actualizadas++; else res.creadas++;
        } catch (e: any) {
          res.fallidas.push({ linea: f.linea, motivo: e?.message ?? 'Error al guardar' });
        }
      }));
      setProgreso({ hechas: Math.min(i + LOTE, aGuardar.length), total: aGuardar.length });
    }
    res.fallidas.sort((x, y) => x.linea - y.linea);
    setResultado(res);
    setPaso('resultado');
    if (res.creadas || res.actualizadas) avisarCambioEntradas();
  }

  // ── Render ───────────────────────────────────────────────────────────────────
  const titulo = paso === 'revision' ? 'Revisar importación'
    : paso === 'guardando' ? 'Importando…'
    : paso === 'resultado' ? 'Importación terminada'
    : 'Importar / Exportar planilla';

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={cerrar}>
      <KeyboardAvoidingView style={[styles.overlay, ancho && styles.overlayAncho]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={paso === 'inicio' ? cerrar : undefined} />
        <View style={[styles.sheet, ancho && styles.sheetAncho]}>
          <View style={styles.header}>
            {paso === 'revision' && (
              <TouchableOpacity style={styles.backBtn} onPress={reiniciar}>
                <Text style={styles.backBtnText}>‹ Volver</Text>
              </TouchableOpacity>
            )}
            <View style={{ flex: 1 }}>
              <Text style={styles.headerLabel}>ACTIVIDADES</Text>
              <Text style={styles.headerTitle} numberOfLines={1}>{titulo}</Text>
            </View>
            {paso !== 'guardando' && (
              <TouchableOpacity style={styles.closeBtn} onPress={cerrar}>
                <Text style={styles.closeBtnText}>✕</Text>
              </TouchableOpacity>
            )}
          </View>

          {!!error && (
            <View style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View>
          )}

          {paso === 'inicio' && (
            <Inicio
              esWeb={esWeb}
              ocupado={ocupado}
              categorias={categorias}
              onPlantilla={() => conOcupado('plantilla', () => descargarPlantilla())}
              onElegir={elegirArchivo}
              onExportar={exportarTodo}
            />
          )}

          {paso === 'cargando' && (
            <View style={styles.centro}>
              <ActivityIndicator size="large" color={C.primary} />
              <Text style={styles.centroText}>Leyendo la planilla y tus actividades…</Text>
            </View>
          )}

          {paso === 'revision' && (
            <>
              <View style={styles.resumen}>
                <Text style={styles.archivo} numberOfLines={1}>📄 {archivo}  ·  {filas.length} fila{filas.length !== 1 ? 's' : ''}</Text>
                <View style={styles.contadores}>
                  <Contador n={cuentas.ok} label="Listas" color={C.ok} bg={C.okBg} />
                  <Contador n={cuentas.revisar} label="A revisar" color={C.warn} bg={C.warnBg} />
                  <Contador n={cuentas.error} label="Con error" color={C.err} bg={C.errBg} />
                  <Contador n={cuentas.excluidas} label="Excluidas" color={C.off} bg={C.offBg} />
                </View>
                {cuentas.avisos > 0 && (
                  <Text style={styles.avisoResumen}>⚠ {cuentas.avisos} fila{cuentas.avisos !== 1 ? 's' : ''} lista{cuentas.avisos !== 1 ? 's' : ''} con avisos (posibles repetidas u otros): se importan igual.</Text>
                )}
                {nuevas.length > 0 && (
                  <View style={styles.nuevasBox}>
                    <Text style={styles.nuevasTitulo}>
                      {nuevas.length === 1 ? '1 categoría nueva' : `${nuevas.length} categorías nuevas`}: {nuevas.map(n => n.nombre).join(', ')}
                    </Text>
                    {nuevas.map(n => (
                      <View key={n.clave} style={styles.nuevaFila}>
                        <Text style={styles.nuevaNombre} numberOfLines={1}>"{n.nombre}" ({n.filas} fila{n.filas !== 1 ? 's' : ''})</Text>
                        <TouchableOpacity
                          style={[styles.nuevaBtn, !!creando && { opacity: 0.6 }]}
                          onPress={() => crearCategoriaNueva(n.nombre)}
                          disabled={!!creando}
                        >
                          {creando === n.clave
                            ? <ActivityIndicator size="small" color={C.white} />
                            : <Text style={styles.nuevaBtnText}>Crear</Text>}
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.nuevaBtnSec, filtroCategoria === n.clave && styles.filtroActivo]}
                          onPress={() => setFiltroCategoria(filtroCategoria === n.clave ? null : n.clave)}
                        >
                          <Text style={[styles.nuevaBtnSecText, filtroCategoria === n.clave && styles.filtroTextActivo]}>Revisar</Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                    <Text style={styles.nuevasNota}>Crear la suma a la lista de todos (en todos los mapas). Revisar muestra esas filas para cambiarlas por una existente.</Text>
                  </View>
                )}
                {ignoradas.length > 0 && (
                  <Text style={styles.avisoResumen}>Columnas que no se usan: {ignoradas.join(', ')}</Text>
                )}
                <View style={styles.filtros}>
                  {([['todas', 'Todas'], ['problemas', 'Con problemas o avisos'], ['ok', 'Listas']] as [Filtro, string][]).map(([f, l]) => (
                    <TouchableOpacity key={f} style={[styles.filtro, !filtroCategoria && filtro === f && styles.filtroActivo]} onPress={() => { setFiltro(f); setFiltroCategoria(null); }}>
                      <Text style={[styles.filtroText, !filtroCategoria && filtro === f && styles.filtroTextActivo]}>{l}</Text>
                    </TouchableOpacity>
                  ))}
                  {(cuentas.revisar + cuentas.error) > 0 && (
                    <TouchableOpacity style={styles.filtro} onPress={excluirConProblemas}>
                      <Text style={styles.filtroText}>Excluir las que tienen problemas</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              <FlatList
                data={visibles}
                keyExtractor={x => x.f.key}
                style={styles.lista}
                contentContainerStyle={{ padding: 12, paddingBottom: 24 }}
                keyboardShouldPersistTaps="handled"
                initialNumToRender={15}
                renderItem={({ item }) => (
                  <TarjetaFila
                    fila={item.f}
                    analisis={item.a}
                    categorias={categorias}
                    creando={creando}
                    onCrearCategoria={crearCategoriaNueva}
                    onCambiar={c => cambiarFila(item.f.key, c)}
                    onExcluir={() => alternarExcluida(item.f.key)}
                  />
                )}
                ListEmptyComponent={<Text style={styles.vacio}>No hay filas para mostrar con este filtro.</Text>}
              />

              <View style={styles.pie}>
                {(cuentas.revisar + cuentas.error) > 0 && (
                  <Text style={styles.pieNota}>Las filas a revisar o con error no se importan: corregilas o excluilas.</Text>
                )}
                <TouchableOpacity
                  style={[styles.btnPrimario, !cuentas.ok && styles.btnDeshabilitado]}
                  onPress={importar}
                  disabled={!cuentas.ok}
                >
                  <Text style={styles.btnPrimarioText}>Importar {cuentas.ok} fila{cuentas.ok !== 1 ? 's' : ''}</Text>
                </TouchableOpacity>
              </View>
            </>
          )}

          {paso === 'guardando' && (
            <View style={styles.centro}>
              <ActivityIndicator size="large" color={C.primary} />
              <Text style={styles.centroText}>Guardando {progreso.hechas} de {progreso.total}…</Text>
              <View style={styles.barra}>
                <View style={[styles.barraLlena, { width: `${progreso.total ? (100 * progreso.hechas) / progreso.total : 0}%` }]} />
              </View>
            </View>
          )}

          {paso === 'resultado' && resultado && (
            <ScrollView contentContainerStyle={{ padding: 20 }}>
              <View style={styles.contadores}>
                <Contador n={resultado.creadas} label="Creadas" color={C.ok} bg={C.okBg} />
                <Contador n={resultado.actualizadas} label="Actualizadas" color={C.secondary} bg="#E3F2FD" />
                <Contador n={resultado.fallidas.length} label="Fallaron" color={C.err} bg={C.errBg} />
              </View>
              {resultado.fallidas.length > 0 && (
                <View style={{ marginTop: 16 }}>
                  <Text style={styles.seccion}>No se guardaron</Text>
                  {resultado.fallidas.map(x => (
                    <Text key={x.linea} style={styles.fallida}>Fila {x.linea}: {x.motivo}</Text>
                  ))}
                </View>
              )}
              <Text style={[styles.nota, { marginTop: 16 }]}>Los mapas ya muestran las actividades importadas.</Text>
              <TouchableOpacity style={[styles.btnPrimario, { marginTop: 16 }]} onPress={cerrar}>
                <Text style={styles.btnPrimarioText}>Listo</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btnSecundario} onPress={reiniciar}>
                <Text style={styles.btnSecundarioText}>Importar otro archivo</Text>
              </TouchableOpacity>
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ─── Pantalla inicial ─────────────────────────────────────────────────────────
function Inicio({ esWeb, ocupado, categorias, onPlantilla, onElegir, onExportar }: {
  esWeb: boolean;
  categorias: Category[];
  ocupado: string;
  onPlantilla: () => void;
  onElegir: () => void;
  onExportar: (formato: 'xlsx' | 'csv') => void;
}) {
  const Boton = ({ id, texto, onPress, primario }: { id: string; texto: string; onPress: () => void; primario?: boolean }) => (
    <TouchableOpacity
      style={[primario ? styles.btnPrimario : styles.btnSecundario, !!ocupado && { opacity: 0.6 }]}
      onPress={onPress}
      disabled={!!ocupado}
    >
      {ocupado === id
        ? <ActivityIndicator size="small" color={primario ? C.white : C.secondary} />
        : <Text style={primario ? styles.btnPrimarioText : styles.btnSecundarioText}>{texto}</Text>}
    </TouchableOpacity>
  );

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <View style={styles.paso}>
        <Text style={styles.pasoTitulo}>1. Descargá la planilla modelo</Text>
        <Text style={styles.nota}>
          {esWeb
            ? 'Planilla de Excel con listas desplegables (funciona también en Google Sheets y LibreOffice). Trae 3 filas de ejemplo e instrucciones.'
            : 'Desde el celular se descarga en CSV. Para la planilla de Excel con listas desplegables usá la app en la computadora.'}
        </Text>
        <Boton id="plantilla" texto={esWeb ? '⬇  Descargar planilla modelo (.xlsx)' : '⬇  Descargar planilla modelo (CSV)'} onPress={onPlantilla} primario />
      </View>

      <View style={styles.paso}>
        <Text style={styles.pasoTitulo}>2. Completala</Text>
        <Text style={styles.item}>• <Text style={styles.negrita}>Ubicación:</Text> empezá a escribir la ciudad, el barrio o el partido y elegí de la lista. Ej.: "Merlo (Merlo, Buenos Aires)", "Merlo (Junín, San Luis)", "Partido de Merlo (Buenos Aires)", "Palermo (Comuna 14, CABA)", "Provincia de San Luis". Si el lugar no está, elegí el partido o departamento.</Text>
        <Text style={styles.item}>• <Text style={styles.negrita}>Mapa:</Text> dejalo vacío. CABA y los 24 partidos del conurbano van a AMBA; el resto de la provincia de Buenos Aires al mapa Buenos Aires; las demás provincias al mapa Argentina.</Text>
        <Text style={styles.item}>• <Text style={styles.negrita}>Categoría:</Text> una o varias separadas con " / ". Son las mismas en todos los mapas. Si la planilla trae una que no existe, al importar podés crearla.</Text>
        <CategoriasMapa titulo="Categorías" cats={categorias} />
        <Text style={styles.item}>• <Text style={styles.negrita}>Fecha:</Text> DD/MM/AAAA. Contacto, Organización y Notas: texto libre.</Text>
        <Text style={styles.item}>• <Text style={styles.negrita}>ID:</Text> vacío en las actividades nuevas. Si subís una planilla exportada, las filas con ID actualizan esa actividad.</Text>
        <Text style={styles.item}>• También se aceptan columnas separadas <Text style={styles.negrita}>Provincia</Text>, <Text style={styles.negrita}>Departamento / Partido</Text> y <Text style={styles.negrita}>Localidad / Ciudad</Text> (escritas a mano o de un CSV): la app busca los nombres oficiales y te sugiere los parecidos.</Text>
      </View>

      <View style={styles.paso}>
        <Text style={styles.pasoTitulo}>3. Subila</Text>
        <Text style={styles.nota}>
          {esWeb
            ? 'Archivo .xlsx o CSV (separado por comas o punto y coma). Desde Google Sheets: Archivo > Descargar > Microsoft Excel (.xlsx).'
            : 'Desde el celular: archivo CSV (en Excel: Guardar como > "CSV UTF-8"). Para subir .xlsx usá la app en la computadora.'}
          {' '}Antes de guardar vas a revisar cada fila.
        </Text>
        <Boton id="elegir" texto={esWeb ? '⬆  Elegir archivo (.xlsx o .csv)' : '⬆  Elegir archivo CSV'} onPress={onElegir} primario />
      </View>

      <View style={styles.paso}>
        <Text style={styles.pasoTitulo}>Exportar todo</Text>
        <Text style={styles.nota}>
          Todas tus actividades de los tres mapas, con el mismo formato: se pueden editar y volver a subir.
        </Text>
        {esWeb && <Boton id="exportar-xlsx" texto="📤  Exportar todo (.xlsx)" onPress={() => onExportar('xlsx')} />}
        <Boton id="exportar-csv" texto="📤  Exportar todo (CSV)" onPress={() => onExportar('csv')} />
      </View>
    </ScrollView>
  );
}

function CategoriasMapa({ titulo, cats }: { titulo: string; cats: Category[] }) {
  return (
    <View style={styles.catsMapa}>
      <Text style={styles.catsTitulo}>{titulo}</Text>
      <View style={styles.chips}>
        {cats.map(c => (
          <View key={c} style={[styles.chip, { backgroundColor: colorCategoria(c).light, borderColor: colorCategoria(c).stroke }]}>
            <Text style={[styles.chipText, { color: colorCategoria(c).chip }]}>{c}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function Contador({ n, label, color, bg }: { n: number; label: string; color: string; bg: string }) {
  return (
    <View style={[styles.contador, { backgroundColor: bg }]}>
      <Text style={[styles.contadorN, { color }]}>{n}</Text>
      <Text style={[styles.contadorLabel, { color }]}>{label}</Text>
    </View>
  );
}

// ─── Tarjeta de una fila ──────────────────────────────────────────────────────
function TarjetaFila({ fila, analisis, categorias, creando, onCrearCategoria, onCambiar, onExcluir }: {
  fila: FilaEstado;
  analisis: AnalisisFila;
  categorias: Category[];
  creando: string | null;
  onCrearCategoria: (nombre: string) => void;
  onCambiar: (c: Partial<FilaPlanilla>) => void;
  onExcluir: () => void;
}) {
  const { raw } = fila;
  const estado = fila.excluida ? 'excluida' : analisis.estado;
  const col = estado === 'ok' ? [C.ok, C.okBg] : estado === 'revisar' ? [C.warn, C.warnBg]
    : estado === 'error' ? [C.err, C.errBg] : [C.off, C.offBg];
  const etiquetaEstado = estado === 'ok' ? (analisis.accion === 'actualizar' ? 'Lista · actualiza' : 'Lista · nueva')
    : estado === 'revisar' ? 'A revisar' : estado === 'error' ? 'Error'
    : analisis.ejemplo ? 'Ejemplo (excluida)' : 'Excluida';
  const lugarOriginal = raw.ubicacion || [raw.provincia, raw.departamento, raw.localidad].filter(Boolean).join(', ');
  const detalle = [raw.categoria, raw.fecha, raw.organizacion, raw.contacto].filter(Boolean).join('  ·  ');

  return (
    <View style={[styles.tarjeta, fila.excluida && { opacity: 0.7 }]}>
      <View style={[styles.tarjetaBarra, { backgroundColor: col[0] }]} />
      <View style={styles.tarjetaCuerpo}>
        <View style={styles.tarjetaFila1}>
          <Text style={styles.tarjetaLinea}>Fila {fila.linea}</Text>
          <View style={[styles.badge, { backgroundColor: col[1] }]}>
            <Text style={[styles.badgeText, { color: col[0] }]}>{etiquetaEstado}</Text>
          </View>
          <View style={{ flex: 1 }} />
          <TouchableOpacity onPress={onExcluir} hitSlop={8}>
            <Text style={styles.excluir}>{fila.excluida ? 'Incluir' : 'Excluir'}</Text>
          </TouchableOpacity>
        </View>

        {analisis.destinoTexto
          ? <Text style={styles.destino}>📍 {analisis.destinoTexto}</Text>
          : <Text style={styles.lugarOriginal}>📍 {lugarOriginal || '(sin ubicación)'}</Text>}
        {!!detalle && <Text style={styles.detalle} numberOfLines={2}>{detalle}</Text>}
        {analisis.ejemplo && fila.excluida && (
          <Text style={styles.aviso}>Fila de ejemplo de la planilla modelo: no se importa salvo que la incluyas.</Text>
        )}

        {!fila.excluida && analisis.problemas.map((p, i) => (
          <ArregloProblema
            key={`${p.campo}-${i}`} problema={p} raw={raw} categorias={categorias}
            creando={creando} onCrearCategoria={onCrearCategoria} onCambiar={onCambiar}
          />
        ))}
        {!fila.excluida && analisis.avisos.map((t, i) => (
          <Text key={i} style={styles.aviso}>⚠ {t}</Text>
        ))}
      </View>
    </View>
  );
}

function ArregloProblema({ problema: p, raw, categorias, creando, onCrearCategoria, onCambiar }: {
  problema: Problema;
  raw: FilaPlanilla;
  categorias: Category[];
  creando: string | null;
  onCrearCategoria: (nombre: string) => void;
  onCambiar: (c: Partial<FilaPlanilla>) => void;
}) {
  const color = p.grave ? C.err : C.warn;
  const seleccion = p.categoriasPermitidas ? parsearCategorias(raw.categoria, categorias).validas : [];

  return (
    <View style={[styles.problema, { borderLeftColor: color }]}>
      <Text style={[styles.problemaText, { color }]}>{p.mensaje}</Text>

      {p.sugerencias.length > 0 && (
        <View style={styles.chips}>
          {p.sugerencias.map(s => (
            <TouchableOpacity key={s.etiqueta} style={styles.sugerencia} onPress={() => onCambiar(s.cambios)}>
              <Text style={styles.sugerenciaText}>{s.etiqueta}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {p.opciones && p.alElegir && (
        <View style={{ marginTop: 6 }}>
          <SearchableSelect
            title={p.tituloOpciones ?? 'Elegir'}
            placeholder="Buscar en la lista…"
            options={p.opciones}
            value={null}
            onChange={item => { if (item) onCambiar(p.alElegir!(item)); }}
          />
        </View>
      )}

      {(p.categoriasNuevas ?? []).map(n => (
        <TouchableOpacity
          key={n}
          style={[styles.crearCat, !!creando && { opacity: 0.6 }]}
          onPress={() => onCrearCategoria(n)}
          disabled={!!creando}
        >
          {creando === claveCategoria(n)
            ? <ActivityIndicator size="small" color={C.white} />
            : <Text style={styles.crearCatText}>+ Crear categoría "{n}" e importar</Text>}
        </TouchableOpacity>
      ))}

      {p.categoriasPermitidas && (
        <View style={styles.chips}>
          {categorias.map(c => {
            const activa = seleccion.includes(c);
            const cc = colorCategoria(c);
            return (
              <TouchableOpacity
                key={c}
                style={[styles.chip, activa ? { backgroundColor: cc.fill, borderColor: cc.stroke } : { backgroundColor: C.white, borderColor: C.border }]}
                onPress={() => {
                  const nueva = activa ? seleccion.filter(x => x !== c) : [...seleccion, c];
                  onCambiar({ categoria: nueva.join(' / ') });
                }}
              >
                <Text style={[styles.chipText, { color: activa ? cc.chip : C.muted }]}>{activa ? '✓ ' : ''}{c}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {p.campo === 'fecha' && (
        <TextInput
          style={styles.input}
          value={raw.fecha}
          onChangeText={t => onCambiar({ fecha: t })}
          placeholder="DD/MM/AAAA"
          placeholderTextColor={C.muted}
          keyboardType={Platform.OS === 'web' ? 'default' : 'numbers-and-punctuation'}
        />
      )}
    </View>
  );
}

// ─── Estilos ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  overlay:      { flex: 1, justifyContent: 'flex-end' },
  overlayAncho: { justifyContent: 'center', alignItems: 'center' },
  backdrop:     { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,20,50,0.5)' },
  sheet: {
    backgroundColor: C.white,
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    height: '92%', paddingTop: 14,
    elevation: 20, shadowColor: '#000', shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.15, shadowRadius: 16,
  },
  sheetAncho: { width: '92%', maxWidth: 920, height: '90%', borderRadius: 20 },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: '#EEF2F8',
  },
  headerLabel: { fontSize: 9, fontWeight: '700', color: C.secondary, letterSpacing: 1.5, marginBottom: 2 },
  headerTitle: { fontSize: 18, fontWeight: '800', color: C.primary },
  backBtn: { paddingHorizontal: 4, paddingVertical: 4 },
  backBtnText: { fontSize: 16, color: C.secondary, fontWeight: '600' },
  closeBtn: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#EEF2F8', alignItems: 'center', justifyContent: 'center' },
  closeBtnText: { fontSize: 13, color: C.muted, fontWeight: '600' },

  errorBox: { margin: 12, marginBottom: 0, padding: 12, borderRadius: 10, backgroundColor: C.errBg },
  errorText: { color: C.err, fontSize: 13, fontWeight: '600' },

  paso: { backgroundColor: C.bg, borderRadius: 14, padding: 14, marginBottom: 12 },
  pasoTitulo: { fontSize: 15, fontWeight: '800', color: C.primary, marginBottom: 6 },
  nota: { fontSize: 12, color: C.muted, lineHeight: 18, marginBottom: 8 },
  item: { fontSize: 13, color: C.text, lineHeight: 19, marginBottom: 6 },
  negrita: { fontWeight: '700' },
  catsMapa: { marginLeft: 12, marginBottom: 8 },
  catsTitulo: { fontSize: 11, fontWeight: '700', color: C.muted, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  chip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 14, borderWidth: 1.5 },
  chipText: { fontSize: 12, fontWeight: '600' },

  btnPrimario: {
    backgroundColor: C.primary, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 16,
    alignItems: 'center', marginTop: 4,
  },
  btnPrimarioText: { color: C.white, fontSize: 15, fontWeight: '700' },
  btnSecundario: {
    borderWidth: 1.5, borderColor: C.secondary, borderRadius: 12, paddingVertical: 11, paddingHorizontal: 16,
    alignItems: 'center', marginTop: 8, backgroundColor: C.white,
  },
  btnSecundarioText: { color: C.secondary, fontSize: 14, fontWeight: '700' },
  btnDeshabilitado: { opacity: 0.45 },

  centro: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  centroText: { marginTop: 12, fontSize: 14, color: C.text },
  barra: { width: '80%', height: 8, borderRadius: 4, backgroundColor: C.bg, marginTop: 14, overflow: 'hidden' },
  barraLlena: { height: 8, backgroundColor: C.secondary },

  resumen: { paddingHorizontal: 12, paddingTop: 10, borderBottomWidth: 1, borderBottomColor: '#EEF2F8' },
  archivo: { fontSize: 12, color: C.muted, marginBottom: 8 },
  contadores: { flexDirection: 'row', gap: 8 },
  contador: { flex: 1, borderRadius: 10, paddingVertical: 8, alignItems: 'center' },
  contadorN: { fontSize: 20, fontWeight: '800' },
  contadorLabel: { fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  avisoResumen: { fontSize: 12, color: C.warn, marginTop: 8 },
  filtros: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingVertical: 10 },
  filtro: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 16, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.white },
  filtroActivo: { backgroundColor: C.primary, borderColor: C.primary },
  filtroText: { fontSize: 12, fontWeight: '600', color: C.muted },
  filtroTextActivo: { color: C.white },

  lista: { flex: 1 },
  vacio: { textAlign: 'center', color: C.muted, padding: 24 },
  tarjeta: {
    flexDirection: 'row', backgroundColor: C.white, borderRadius: 12, marginBottom: 10, overflow: 'hidden',
    borderWidth: 1, borderColor: '#E3EAF3',
  },
  tarjetaBarra: { width: 5 },
  tarjetaCuerpo: { flex: 1, padding: 12 },
  tarjetaFila1: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  tarjetaLinea: { fontSize: 12, fontWeight: '800', color: C.primary },
  badge: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontSize: 11, fontWeight: '700' },
  excluir: { fontSize: 12, fontWeight: '700', color: C.secondary },
  destino: { fontSize: 14, fontWeight: '700', color: C.text },
  lugarOriginal: { fontSize: 14, color: C.muted },
  detalle: { fontSize: 12, color: C.muted, marginTop: 3 },
  aviso: { fontSize: 12, color: C.warn, marginTop: 6 },

  problema: { marginTop: 8, paddingLeft: 10, borderLeftWidth: 3 },
  problemaText: { fontSize: 13, fontWeight: '600' },
  sugerencia: {
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 14,
    backgroundColor: '#E3F2FD', borderWidth: 1, borderColor: '#90CAF9',
  },
  sugerenciaText: { fontSize: 12, color: C.secondary, fontWeight: '600' },
  input: {
    marginTop: 6, backgroundColor: C.bg, borderWidth: 1.5, borderColor: C.border, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 8, fontSize: 14, color: C.text, maxWidth: 220,
  },

  nuevasBox: { backgroundColor: C.warnBg, borderRadius: 10, padding: 10, marginTop: 8 },
  nuevasTitulo: { fontSize: 13, fontWeight: '700', color: C.warn, marginBottom: 6 },
  nuevaFila: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  nuevaNombre: { flex: 1, fontSize: 13, color: C.text },
  nuevaBtn: { backgroundColor: C.primary, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 6, minWidth: 64, alignItems: 'center' },
  nuevaBtnText: { color: C.white, fontSize: 12, fontWeight: '700' },
  nuevaBtnSec: { borderWidth: 1.5, borderColor: C.border, backgroundColor: C.white, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 5 },
  nuevaBtnSecText: { color: C.muted, fontSize: 12, fontWeight: '700' },
  nuevasNota: { fontSize: 11, color: C.muted },
  crearCat: {
    alignSelf: 'flex-start', marginTop: 6, backgroundColor: C.primary, borderRadius: 14,
    paddingHorizontal: 12, paddingVertical: 6, minWidth: 120, alignItems: 'center',
  },
  crearCatText: { color: C.white, fontSize: 12, fontWeight: '700' },

  pie: { padding: 12, borderTopWidth: 1, borderTopColor: '#EEF2F8' },
  pieNota: { fontSize: 12, color: C.muted, marginBottom: 6, textAlign: 'center' },
  seccion: { fontSize: 13, fontWeight: '800', color: C.primary, marginBottom: 6 },
  fallida: { fontSize: 13, color: C.err, marginBottom: 4 },
});
