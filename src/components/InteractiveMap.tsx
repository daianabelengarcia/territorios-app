import React, { useState, useEffect, useRef } from 'react';
import {
  View, StyleSheet, ActivityIndicator, Text,
  PanResponder, TouchableOpacity, Platform,
} from 'react-native';
import Svg, { Path, G, Text as SvgText } from 'react-native-svg';
import { GeoJSONFeatureCollection, GeoFeature, VisitEntry, Category } from '../types';
import { colorCategoria, buscarCategoria } from '../utils/categorias';
import { useCategorias } from '../storage/categories';
import { projectFeatureCollection } from '../utils/geoProjection';

const NO_DATA      = { fill: '#D4E4F7', stroke: '#88AACC' };
const FILTERED_OUT = { fill: '#E8EFF6', stroke: '#C0CDD8' };

interface Props {
  geojson: GeoJSONFeatureCollection;
  width: number;
  height: number;
  entries: Record<string, VisitEntry[]>;
  activeFilter: Category | null;
  onFeaturePress: (feature: GeoFeature) => void;
  showLabels?: boolean;
}

// ─── Colores ──────────────────────────────────────────────────────────────────
function getFeatureColor(
  id: string,
  entries: Record<string, VisitEntry[]>,
  activeFilter: Category | null,
  categoriasConocidas: Category[],
): { fill: string; stroke: string } {
  const list = entries[id] ?? [];
  if (list.length === 0) return NO_DATA;

  if (activeFilter) {
    const match = list.filter(e => (e.categories ?? []).includes(activeFilter));
    return match.length > 0
      ? { fill: colorCategoria(activeFilter).fill, stroke: colorCategoria(activeFilter).stroke }
      : FILTERED_OUT;
  }

  // Sin filtro: color de la primera categoría VÁLIDA de la entrada más reciente
  const latest = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const firstCat = latest.categories?.find(cat => !!buscarCategoria(cat, categoriasConocidas));
  if (!firstCat) return NO_DATA;
  const col = colorCategoria(firstCat);
  return { fill: col.fill, stroke: col.stroke };
}

// ─── Hit testing ──────────────────────────────────────────────────────────────
function pointInRing(px: number, py: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function ringArea(ring: number[][]): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
    s += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(s) / 2;
}

function findFeatureAt(px: number, py: number, features: GeoFeature[]) {
  const hits = features.filter(f => f.svgRings?.some(r => pointInRing(px, py, r)));
  if (!hits.length) return undefined;
  return hits.sort((a, b) => ringArea(a.svgRings?.[0] ?? []) - ringArea(b.svgRings?.[0] ?? []))[0];
}

// ─── ViewBox ──────────────────────────────────────────────────────────────────
interface VB { x: number; y: number; w: number; h: number }

// ─── Component ────────────────────────────────────────────────────────────────
export default function InteractiveMap({
  geojson, width, height, entries, activeFilter, onFeaturePress, showLabels = false,
}: Props) {
  // Se vuelve a dibujar cuando cambian las categorías (colores de las nuevas)
  const { lista: categoriasConocidas } = useCategorias();
  const [features, setFeatures] = useState<GeoFeature[]>([]);
  const [loading, setLoading]   = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [vb, setVb]             = useState<VB>({ x: 0, y: 0, w: width, h: height });
  const [tooltip, setTooltip]   = useState<{ name: string; x: number; y: number } | null>(null);

  const vbRef       = useRef<VB>(vb);
  const featuresRef = useRef<GeoFeature[]>([]);
  const onPressRef  = useRef(onFeaturePress);
  const widthRef    = useRef(width);
  const heightRef   = useRef(height);

  useEffect(() => { featuresRef.current = features; }, [features]);
  useEffect(() => { onPressRef.current  = onFeaturePress; }, [onFeaturePress]);
  useEffect(() => {
    widthRef.current  = width;
    heightRef.current = height;
    const nv: VB = { x: 0, y: 0, w: width, h: height };
    vbRef.current = nv;
    setVb(nv);
  }, [width, height]);

  const geojsonRef = useRef(geojson);
  useEffect(() => {
    if (!width || !height) return;
    geojsonRef.current = geojson;
    setLoading(true);
    setErrorMsg(null);
    const t = setTimeout(() => {
      try {
        const result = projectFeatureCollection(geojsonRef.current, width, height, 16);
        if (!result?.length) setErrorMsg('No se encontraron territorios en los datos.');
        else setFeatures(result);
      } catch (e: any) { setErrorMsg(String(e?.message ?? e)); }
      setLoading(false);
    }, 50);
    return () => clearTimeout(t);
  }, [geojson, width, height]);

  // ─── Web mouse + touch handlers ─────────────────────────────────────────────
  const isWeb = Platform.OS === 'web';
  const webMouse   = useRef({ dragging: false, startX: 0, startY: 0, lastX: 0, lastY: 0 });
  const webPinch   = useRef({ active: false, dist: 0 });
  const webTouchTap = useRef({ startX: 0, startY: 0, time: 0, hadPinch: false });

  const webHandlers = isWeb ? ({
    // ── Mouse wheel zoom ────────────────────────────────────────────────────
    onWheel: (e: any) => {
      e.preventDefault?.();
      const W = widthRef.current, H = heightRef.current;
      const cv = vbRef.current;
      const factor = e.deltaY > 0 ? 1.2 : 0.833;
      const rect = e.currentTarget?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
      const mx = (e.clientX ?? 0) - rect.left;
      const my = (e.clientY ?? 0) - rect.top;
      const newW = Math.max(W / 12, Math.min(W, cv.w * factor));
      const newH = newW * (H / W);
      const vx = cv.x + (mx / W) * cv.w;
      const vy = cv.y + (my / H) * cv.h;
      const nv: VB = {
        x: Math.max(0, Math.min(W - newW, vx - (mx / W) * newW)),
        y: Math.max(0, Math.min(H - newH, vy - (my / H) * newH)),
        w: newW, h: newH,
      };
      vbRef.current = nv;
      setVb(nv);
    },
    // ── Mouse drag ──────────────────────────────────────────────────────────
    onMouseDown: (e: any) => {
      webMouse.current = { dragging: true, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY };
    },
    onMouseMove: (e: any) => {
      const rect = e.currentTarget?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
      const W = widthRef.current, H = heightRef.current;
      const cv = vbRef.current;
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      if (webMouse.current.dragging) {
        const dx = e.clientX - webMouse.current.lastX;
        const dy = e.clientY - webMouse.current.lastY;
        webMouse.current.lastX = e.clientX;
        webMouse.current.lastY = e.clientY;
        if (cv.w >= W * 0.99) return;
        const nv: VB = {
          ...cv,
          x: Math.max(0, Math.min(W - cv.w, cv.x - (dx / W) * cv.w)),
          y: Math.max(0, Math.min(H - cv.h, cv.y - (dy / H) * cv.h)),
        };
        vbRef.current = nv;
        setVb(nv);
        setTooltip(null);
      } else {
        // Hover: hit-test para tooltip
        const svgX = cv.x + (mouseX / W) * cv.w;
        const svgY = cv.y + (mouseY / H) * cv.h;
        const hit = findFeatureAt(svgX, svgY, featuresRef.current);
        if (hit) {
          setTooltip({ name: hit.name, x: mouseX, y: mouseY });
        } else {
          setTooltip(null);
        }
      }
    },
    onMouseUp: (e: any) => {
      const dx = Math.abs(e.clientX - webMouse.current.startX);
      const dy = Math.abs(e.clientY - webMouse.current.startY);
      webMouse.current.dragging = false;
      if (dx < 8 && dy < 8) {
        const rect = e.currentTarget?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
        const W = widthRef.current, H = heightRef.current;
        const cv = vbRef.current;
        const svgX = cv.x + ((e.clientX - rect.left) / W) * cv.w;
        const svgY = cv.y + ((e.clientY - rect.top)  / H) * cv.h;
        const hit = findFeatureAt(svgX, svgY, featuresRef.current);
        if (hit) onPressRef.current(hit);
      }
    },
    onMouseLeave: () => { webMouse.current.dragging = false; setTooltip(null); },

    // ── Touch (mobile browser) ──────────────────────────────────────────────
    onTouchStart: (e: any) => {
      e.preventDefault?.();
      const ts = e.touches;
      webTouchTap.current = {
        startX: ts[0].clientX,
        startY: ts[0].clientY,
        time: Date.now(),
        hadPinch: false,
      };
      if (ts.length >= 2) {
        webPinch.current = {
          active: true,
          dist: Math.hypot(ts[1].clientX - ts[0].clientX, ts[1].clientY - ts[0].clientY),
        };
        webTouchTap.current.hadPinch = true;
      } else {
        webPinch.current.active = false;
        webMouse.current = { dragging: true, startX: ts[0].clientX, startY: ts[0].clientY, lastX: ts[0].clientX, lastY: ts[0].clientY };
      }
    },
    onTouchMove: (e: any) => {
      e.preventDefault?.();
      const ts = e.touches;
      const W = widthRef.current, H = heightRef.current;
      const cv = vbRef.current;

      if (ts.length >= 2) {
        webTouchTap.current.hadPinch = true;
        webPinch.current.active = true;
        const newDist = Math.hypot(ts[1].clientX - ts[0].clientX, ts[1].clientY - ts[0].clientY);
        const s = webPinch.current.dist > 0 ? webPinch.current.dist / newDist : 1;
        webPinch.current.dist = newDist;
        const rect = (e.currentTarget as any)?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
        const midX = (ts[0].clientX + ts[1].clientX) / 2 - rect.left;
        const midY = (ts[0].clientY + ts[1].clientY) / 2 - rect.top;
        const newW = Math.max(W / 12, Math.min(W, cv.w * s));
        const newH = newW * (H / W);
        const vx = cv.x + (midX / W) * cv.w;
        const vy = cv.y + (midY / H) * cv.h;
        const nv: VB = {
          x: Math.max(0, Math.min(W - newW, vx - (midX / W) * newW)),
          y: Math.max(0, Math.min(H - newH, vy - (midY / H) * newH)),
          w: newW, h: newH,
        };
        vbRef.current = nv;
        setVb(nv);
      } else if (ts.length === 1 && !webPinch.current.active) {
        const dx = ts[0].clientX - webMouse.current.lastX;
        const dy = ts[0].clientY - webMouse.current.lastY;
        webMouse.current.lastX = ts[0].clientX;
        webMouse.current.lastY = ts[0].clientY;
        if (cv.w < W * 0.99) {
          const nv: VB = {
            ...cv,
            x: Math.max(0, Math.min(W - cv.w, cv.x - (dx / W) * cv.w)),
            y: Math.max(0, Math.min(H - cv.h, cv.y - (dy / H) * cv.h)),
          };
          vbRef.current = nv;
          setVb(nv);
        }
      }
    },
    onTouchEnd: (e: any) => {
      e.preventDefault?.();
      if (e.touches.length < 2) webPinch.current.active = false;
      if (e.touches.length === 0) {
        webMouse.current.dragging = false;
        const elapsed = Date.now() - webTouchTap.current.time;
        if (!webTouchTap.current.hadPinch && elapsed < 400) {
          const ct = e.changedTouches;
          const dx = Math.abs(ct[0].clientX - webTouchTap.current.startX);
          const dy = Math.abs(ct[0].clientY - webTouchTap.current.startY);
          if (dx < 10 && dy < 10) {
            const rect = (e.currentTarget as any)?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
            const W = widthRef.current, H = heightRef.current;
            const cv = vbRef.current;
            const svgX = cv.x + ((ct[0].clientX - rect.left) / W) * cv.w;
            const svgY = cv.y + ((ct[0].clientY - rect.top)  / H) * cv.h;
            const hit = findFeatureAt(svgX, svgY, featuresRef.current);
            if (hit) onPressRef.current(hit);
          }
        }
      }
    },
  } as any) : {};

  // ─── Gesture refs (mobile native) ───────────────────────────────────────────
  const pinch = useRef({ dist: 0, wasActive: false });
  const pan   = useRef({ lastX: 0, lastY: 0 });
  const tap   = useRef({ startX: 0, startY: 0, startTime: 0 });

  const pr = useRef(PanResponder.create({
    onStartShouldSetPanResponder:  () => true,
    onMoveShouldSetPanResponder:   () => true,
    onShouldBlockNativeResponder:  () => true,

    onPanResponderGrant: (e) => {
      const ts = e.nativeEvent.touches;
      pinch.current = { dist: 0, wasActive: false };
      tap.current = {
        startX: ts[0]?.locationX ?? 0,
        startY: ts[0]?.locationY ?? 0,
        startTime: Date.now(),
      };
      if (ts.length >= 2) {
        pinch.current.dist = Math.hypot(ts[1].pageX - ts[0].pageX, ts[1].pageY - ts[0].pageY);
        pinch.current.wasActive = true;
      } else {
        pan.current = { lastX: ts[0].pageX, lastY: ts[0].pageY };
      }
    },

    onPanResponderMove: (e) => {
      const ts = e.nativeEvent.touches;
      const W  = widthRef.current, H = heightRef.current;
      const cv = vbRef.current;

      if (ts.length >= 2) {
        pinch.current.wasActive = true;
        const newDist = Math.hypot(ts[1].pageX - ts[0].pageX, ts[1].pageY - ts[0].pageY);
        const s = pinch.current.dist > 0 ? newDist / pinch.current.dist : 1;
        pinch.current.dist = newDist;

        const midSX = (ts[0].locationX + ts[1].locationX) / 2;
        const midSY = (ts[0].locationY + ts[1].locationY) / 2;
        const midVX = cv.x + (midSX / W) * cv.w;
        const midVY = cv.y + (midSY / H) * cv.h;

        const newW = Math.max(W / 10, Math.min(W, cv.w / s));
        const newH = newW * (H / W);
        const newX = Math.max(0, Math.min(W - newW, midVX - (midSX / W) * newW));
        const newY = Math.max(0, Math.min(H - newH, midVY - (midSY / H) * newH));

        const nv: VB = { x: newX, y: newY, w: newW, h: newH };
        vbRef.current = nv;
        setVb(nv);
        pan.current = { lastX: ts[0].pageX, lastY: ts[0].pageY };

      } else if (ts.length === 1 && !pinch.current.wasActive) {
        const dx = ts[0].pageX - pan.current.lastX;
        const dy = ts[0].pageY - pan.current.lastY;
        pan.current = { lastX: ts[0].pageX, lastY: ts[0].pageY };
        if (cv.w < W * 0.99) {
          const nv: VB = {
            ...cv,
            x: Math.max(0, Math.min(W - cv.w, cv.x - (dx / W) * cv.w)),
            y: Math.max(0, Math.min(H - cv.h, cv.y - (dy / H) * cv.h)),
          };
          vbRef.current = nv;
          setVb(nv);
        }
      }
    },

    onPanResponderRelease: (e) => {
      const elapsed = Date.now() - tap.current.startTime;
      const ct = e.nativeEvent.changedTouches;
      if (pinch.current.wasActive) return;
      if (ct.length === 1 && elapsed < 400) {
        const { locationX, locationY } = ct[0];
        const dX = Math.abs(locationX - tap.current.startX);
        const dY = Math.abs(locationY - tap.current.startY);
        if (dX < 14 && dY < 14) {
          const W  = widthRef.current, H = heightRef.current;
          const cv = vbRef.current;
          const svgX = cv.x + (locationX / W) * cv.w;
          const svgY = cv.y + (locationY / H) * cv.h;
          const hit  = findFeatureAt(svgX, svgY, featuresRef.current);
          if (hit) setTimeout(() => onPressRef.current(hit), 80);
        }
      }
    },
  })).current;

  // ─── Render ──────────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <View style={[styles.center, { width, height }]}>
        <ActivityIndicator size="large" color="#003366" />
        <Text style={styles.loadingText}>Cargando mapa…</Text>
      </View>
    );
  }
  if (errorMsg || !features.length) {
    return (
      <View style={[styles.center, { width, height }]}>
        <Text style={styles.errorText}>⚠️ {errorMsg ?? 'Sin datos de mapa.'}</Text>
      </View>
    );
  }

  const isZoomed = vb.w < width * 0.95;

  return (
    <View
      style={[
        { width, height, backgroundColor: '#EEF4FB', borderRadius: 12 },
        isWeb ? { userSelect: 'none', cursor: isZoomed ? 'grab' : 'default', touchAction: 'none' } as any : {},
      ]}
      {...(isWeb ? webHandlers : pr.panHandlers)}
    >
      <Svg width={width} height={height} viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}>
        {features.map((feature, idx) => {
          const { fill, stroke } = getFeatureColor(feature.id, entries, activeFilter, categoriasConocidas);
          return (
            <G key={`${feature.id}-${idx}`}>
              <Path
                d={feature.path}
                fill={fill}
                stroke={stroke}
                strokeWidth={isZoomed ? 0.6 : 1.2}
                strokeLinejoin="round"
              />
              {showLabels && (
                <SvgText
                  x={feature.centroid[0]}
                  y={feature.centroid[1]}
                  fontSize={isZoomed ? 5 : 7}
                  fill="#1A2C45"
                  textAnchor="middle"
                  alignmentBaseline="middle"
                  fontWeight="500"
                  pointerEvents="none"
                >
                  {feature.name.length > 12 ? feature.name.substring(0, 11) + '…' : feature.name}
                </SvgText>
              )}
            </G>
          );
        })}
      </Svg>

      {isWeb && tooltip && (
        <View
          pointerEvents="none"
          style={[
            styles.tooltip,
            {
              left: tooltip.x + 14,
              top: tooltip.y - 36,
            },
          ]}
        >
          <Text style={styles.tooltipText}>{tooltip.name}</Text>
        </View>
      )}

      {isZoomed && (
        <TouchableOpacity
          style={styles.resetBtn}
          onPress={() => {
            const nv: VB = { x: 0, y: 0, w: widthRef.current, h: heightRef.current };
            vbRef.current = nv;
            setVb(nv);
          }}
        >
          <Text style={styles.resetBtnText}>⊙</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// ─── Legend ───────────────────────────────────────────────────────────────────
import { Text as RNText } from 'react-native';

interface LegendProps {
  categories: Category[];
}

export function MapLegendNative({ categories }: LegendProps) {
  return (
    <View style={styles.legend}>
      <View style={styles.legendItem}>
        <View style={[styles.legendSwatch, { backgroundColor: NO_DATA.fill, borderColor: NO_DATA.stroke }]} />
        <RNText style={styles.legendLabel}>Sin actividades</RNText>
      </View>
      {categories.map(cat => {
        const col = colorCategoria(cat);
        return (
          <View key={cat} style={styles.legendItem}>
            <View style={[styles.legendSwatch, { backgroundColor: col.fill, borderColor: col.stroke }]} />
            <RNText style={styles.legendLabel}>{cat}</RNText>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#EEF4FB', borderRadius: 12 },
  loadingText: { marginTop: 10, fontSize: 13, color: '#003366' },
  errorText: { fontSize: 13, color: '#CC0000', textAlign: 'center', paddingHorizontal: 16 },
  tooltip: {
    position: 'absolute',
    backgroundColor: 'rgba(10, 30, 60, 0.88)',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    maxWidth: 220,
    zIndex: 100,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  tooltipText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  resetBtn: {
    position: 'absolute', top: 8, right: 8,
    backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 20,
    width: 36, height: 36, alignItems: 'center', justifyContent: 'center',
  },
  resetBtnText: { color: '#FFF', fontSize: 20, lineHeight: 22 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendSwatch: { width: 14, height: 14, borderRadius: 3, borderWidth: 1.5 },
  legendLabel: { fontSize: 11, color: '#1A2C45', fontWeight: '500' },
});
