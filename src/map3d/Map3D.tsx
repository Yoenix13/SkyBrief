import { useCallback, useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { StyleSpecification, SkySpecification, CameraOptions } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { AmbientLight, LightingEffect, _SunLight as SunLight, type Layer } from '@deck.gl/core';
import { LineLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { SimpleMeshLayer } from '@deck.gl/mesh-layers';
import { models, SHAPES } from './models';
import { shapeFor, type Shape } from '../map/shapes';
import { getTrail, trailsVersion } from '../map/trails';
import { getTrailColorMode, segmentColor } from '../map/trailColors';
import { subsolarPoint } from '../map/terminator';
import { loadMajorAirports, loadRunwayGeometry, type Airport } from '../data/airports';
import { dataSource } from '../api/source';
import type { Aircraft, BBox } from '../types';

/**
 * 3D view: satellite imagery on real terrain under a sky lit by the real sun, 3D buildings
 * close up, runways and airport names, and every aircraft as a 3D model of its type at its
 * reported altitude. Aircraft glide between position reports (dead reckoning, with any
 * correction blended in), and the selected flight can be followed from behind or from the
 * cockpit. Loaded only when 3D is switched on.
 */

interface Props {
  aircraft: Aircraft[];
  selectedId: string | null;
  /** Fly here when it changes (search, airport, locate me). */
  focus: { lat: number; lon: number; zoom: number; seq: number } | null;
  onPick: (icao24: string | null) => void;
  onViewChange: (b: BBox) => void;
}

type Follow = 'off' | 'chase' | 'cockpit';

const VIEW_KEY = 'skybrief:view';
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
/** OpenFreeMap: free OpenStreetMap vector tiles with building heights, no key needed. */
const BUILDINGS = 'https://tiles.openfreemap.org/planet';
const RAD = Math.PI / 180;
const M_PER_DEG = 111_320;
/** Minimum on-screen length of each type, in pixels, so distant traffic stays visible. */
const MIN_PX: Record<Shape, number> = { airliner: 30, heavy: 38, jet: 24, light: 20, heli: 22, glider: 20 };
const MODELS = models();
/** Labels and markers are drawn over the terrain rather than hidden by hills in front. */
const ON_TOP = { depthCompare: 'always' as const, depthWriteEnabled: false };

/**
 * 3D buildings, added once the map has loaded: they come from a separate service, and a
 * source that fails while the style loads would hold up the whole map.
 */
function addBuildings(map: maplibregl.Map) {
  if (map.getSource('buildings')) return;
  map.addSource('buildings', {
    type: 'vector',
    url: BUILDINGS,
    attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  });
  map.addLayer(BUILDING_LAYER);
}

const BUILDING_LAYER: maplibregl.FillExtrusionLayerSpecification = {
  id: 'buildings',
  type: 'fill-extrusion',
  source: 'buildings',
  'source-layer': 'building',
  minzoom: 13,
  paint: {
    'fill-extrusion-color': '#e4ded4',
    'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
    'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
    'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, 0.92],
    'fill-extrusion-vertical-gradient': true,
  },
};

function style(): StyleSpecification {
  const dem = { type: 'raster-dem' as const, tiles: [TERRAIN], encoding: 'terrarium' as const, tileSize: 256, maxzoom: 11 };
  return {
    version: 8,
    sources: {
      imagery: {
        type: 'raster',
        tiles: [`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`],
        tileSize: 256,
        maxzoom: 19,
        attribution: `Imagery &copy; Esri, Maxar, Earthstar Geographics · Terrain Mapzen / AWS Open Data · ${dataSource.attribution}`,
      },
      labels: { type: 'raster', tiles: [`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`], tileSize: 256, maxzoom: 16 },
      terrain: dem,
      shade: dem,
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#0b1a2c' } },
      { id: 'imagery', type: 'raster', source: 'imagery', paint: { 'raster-contrast': 0.06, 'raster-saturation': 0.08 } },
      {
        id: 'shade',
        type: 'hillshade',
        source: 'shade',
        paint: { 'hillshade-exaggeration': 0.12, 'hillshade-shadow-color': '#0a0f1a', 'hillshade-highlight-color': '#ffffff' },
      },
      { id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.9 } },
    ],
    terrain: { source: 'terrain', exaggeration: 1 },
    sky: skyFor(30),
  };
}

// ---- sun and sky ------------------------------------------------------------------------

/** Sun elevation and azimuth (degrees, azimuth clockwise from north) seen from a point. */
function sunAt(lat: number, lon: number, ms: number) {
  const s = subsolarPoint(ms);
  const p = lat * RAD;
  const d = s.lat * RAD;
  const h = (lon - s.lon) * RAD;
  const el = Math.asin(Math.sin(p) * Math.sin(d) + Math.cos(p) * Math.cos(d) * Math.cos(h)) / RAD;
  const az = Math.atan2(-Math.cos(d) * Math.sin(h), Math.sin(d) * Math.cos(p) - Math.cos(d) * Math.sin(p) * Math.cos(h)) / RAD;
  return { el, az: (az + 360) % 360 };
}

type RGBA = [number, number, number];
type RGBA4 = [number, number, number, number];
const hex = (h: string): RGBA => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgb = (c: RGBA) => `rgb(${c.map(Math.round).join(',')})`;

/** Sky colours at sun elevations of -12°, -6°, 2° and 10° and above: night, dusk, golden hour, day. */
const SKY_STOPS: { el: number; sky: string; horizon: string; fog: string; light: number }[] = [
  { el: -12, sky: '#03070f', horizon: '#0d1830', fog: '#0a1222', light: 0.42 },
  { el: -6, sky: '#14284c', horizon: '#6a5876', fog: '#26324c', light: 0.55 },
  { el: 2, sky: '#3a6aa8', horizon: '#f2b37c', fog: '#d9c3ad', light: 0.85 },
  { el: 10, sky: '#4d8fd8', horizon: '#c4ddf3', fog: '#d4e2ee', light: 1 },
];

function skyStop(el: number) {
  const s = SKY_STOPS;
  if (el <= s[0].el) return { ...s[0], t: 0 };
  for (let i = 1; i < s.length; i++) {
    if (el <= s[i].el) {
      const t = (el - s[i - 1].el) / (s[i].el - s[i - 1].el);
      const mix = (a: string, b: string) => rgb(hex(a).map((v, k) => v + (hex(b)[k] - v) * t) as RGBA);
      return {
        sky: mix(s[i - 1].sky, s[i].sky),
        horizon: mix(s[i - 1].horizon, s[i].horizon),
        fog: mix(s[i - 1].fog, s[i].fog),
        light: s[i - 1].light + (s[i].light - s[i - 1].light) * t,
      };
    }
  }
  return s[s.length - 1];
}

function skyFor(el: number): SkySpecification {
  const c = skyStop(el);
  return {
    'sky-color': c.sky,
    'horizon-color': c.horizon,
    'fog-color': c.fog,
    'sky-horizon-blend': 0.7,
    'horizon-fog-blend': 0.6,
    'fog-ground-blend': 0.65,
  };
}

// ---- aircraft motion --------------------------------------------------------------------

interface Item {
  a: Aircraft;
  shape: Shape;
  /** Position drawn this frame: lon, lat, metres above sea level. */
  p: [number, number, number];
  /** Model orientation: pitch, yaw, roll (deck.gl, degrees). */
  o: [number, number, number];
  /** Ground elevation under the aircraft, metres. */
  ground: number;
  /** Offset from the old drawn position to the new report, faded out after an update. */
  corr: [number, number, number];
  corrAt: number;
}

const altOf = (a: Aircraft) => a.geoAltitude ?? a.baroAltitude ?? 0;
const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** Dead-reckoned position of an aircraft at `now` (ms). */
function extrapolate(a: Aircraft, ground: number, now: number, out: [number, number, number]) {
  const dt = Math.min(60, Math.max(0, now / 1000 - a.lastContact));
  const v = a.velocity ?? 0;
  const moving = !a.onGround || v > 3;
  const d = moving ? v * dt : 0;
  const tr = (a.track ?? 0) * RAD;
  const lat = a.lat + (d * Math.cos(tr)) / M_PER_DEG;
  out[0] = a.lon + (d * Math.sin(tr)) / (M_PER_DEG * Math.max(0.05, Math.cos(a.lat * RAD)));
  out[1] = lat;
  out[2] = a.onGround ? ground : Math.max(ground, altOf(a) + (a.verticalRate ?? 0) * Math.min(dt, 30));
  return out;
}

/** Move a point a distance (m) along a bearing (deg). */
function offset(lon: number, lat: number, bearing: number, m: number): [number, number] {
  const b = bearing * RAD;
  return [lon + (m * Math.sin(b)) / (M_PER_DEG * Math.cos(lat * RAD)), lat + (m * Math.cos(b)) / M_PER_DEG];
}

const altitudeRgb = (a: Aircraft): [number, number, number] => {
  if (a.onGround) return [150, 158, 172];
  const ft = altOf(a) * 3.28084;
  if (ft < 3000) return [255, 181, 71];
  if (ft < 10000) return [196, 232, 90];
  if (ft < 25000) return [54, 227, 196];
  if (ft < 36000) return [76, 195, 255];
  return [180, 140, 255];
};

function loadView() {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '');
    if (Number.isFinite(v.lat) && Number.isFinite(v.lng) && Number.isFinite(v.zoom)) return v as { lat: number; lng: number; zoom: number };
  } catch {
    /* first visit */
  }
  return { lat: 50, lng: 5, zoom: 6 };
}

/** Runway outlines as GeoJSON rectangles, so MapLibre drapes them on the terrain. */
async function runwayGeoJson(): Promise<GeoJSON.FeatureCollection> {
  const g = await loadRunwayGeometry();
  const features: GeoJSON.Feature[] = [];
  for (let i = 0; i < g.r.length; i += 6) {
    const [la1, lo1, la2, lo2, wFt, kind] = g.r.slice(i, i + 6);
    if ((kind & 3) === 2) continue; // water
    const k = Math.cos(((la1 + la2) / 2) * RAD);
    const dx = (lo2 - lo1) * k;
    const dy = la2 - la1;
    const len = Math.hypot(dx, dy);
    if (!len) continue;
    const half = ((wFt || 100) * 0.3048) / 2 / M_PER_DEG;
    const nx = (-dy / len) * half;
    const ny = (dx / len) * half;
    const ring = [
      [lo1 + nx / k, la1 + ny],
      [lo2 + nx / k, la2 + ny],
      [lo2 - nx / k, la2 - ny],
      [lo1 - nx / k, la1 - ny],
      [lo1 + nx / k, la1 + ny],
    ];
    features.push({
      type: 'Feature',
      properties: { paved: (kind & 3) === 0 ? 1 : 0 },
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
    features.push({
      type: 'Feature',
      properties: { centre: 1, paved: (kind & 3) === 0 ? 1 : 0 },
      geometry: { type: 'LineString', coordinates: [[lo1, la1], [lo2, la2]] },
    });
  }
  return { type: 'FeatureCollection', features };
}

// ---- component ---------------------------------------------------------------------------

export default function Map3D({ aircraft, selectedId, focus, onPick, onViewChange }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [follow, setFollowState] = useState<Follow>('off');
  const [bearing, setBearing] = useState(0);
  const cb = useRef({ onPick, onViewChange });
  cb.current = { onPick, onViewChange };

  // Everything the animation loop reads lives in refs, so frames never wait for React.
  const s = useRef({
    items: [] as Item[],
    byShape: Object.fromEntries(SHAPES.map((k) => [k, []])) as unknown as Record<Shape, Item[]>,
    byId: new Map<string, Item>(),
    airborne: [] as Item[],
    dataVersion: 0,
    selectedId: null as string | null,
    airports: [] as Airport[],
    airportsInView: [] as Airport[],
    follow: 'off' as Follow,
    orbitYaw: 0,
    orbitPitch: 12,
    chaseDist: 300,
    camYaw: null as number | null,
    blendFrom: null as null | { at: number; center: maplibregl.LngLat; zoom: number; pitch: number; bearing: number; elevation: number },
    lighting: null as LightingEffect | null,
    /** Everyone but the selected flight, which is drawn on its own; rebuilt when either changes. */
    others: { key: '', byShape: {} as Record<Shape, Item[]>, airborne: [] as Item[] },
  });

  const setFollow = useCallback((f: Follow) => {
    const st = s.current;
    const map = mapRef.current;
    if (!map) return;
    const was = st.follow;
    st.follow = f;
    setFollowState(f);
    const handlers = [map.dragPan, map.dragRotate, map.scrollZoom, map.touchZoomRotate, map.keyboard, map.doubleClickZoom, map.touchPitch];
    if (f !== 'off') {
      handlers.forEach((h) => h.disable());
      map.setCenterClampedToGround(false);
      const it = st.selectedId ? st.byId.get(st.selectedId) : undefined;
      if (it && was === 'off') {
        st.orbitYaw = 0;
        st.orbitPitch = f === 'chase' ? 12 : 0;
        st.chaseDist = MODELS[it.shape].length * 7;
        st.camYaw = null;
      }
      if (f === 'cockpit') st.orbitPitch = 0;
      const c = map.getCenter();
      st.blendFrom = { at: performance.now(), center: c, zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), elevation: map.getCenterElevation() };
    } else if (was !== 'off') {
      handlers.forEach((h) => h.enable());
      map.setCenterClampedToGround(true);
      st.blendFrom = null;
      map.easeTo({ pitch: Math.min(map.getPitch(), 65), zoom: Math.min(map.getZoom(), 13), duration: 900 });
    }
  }, []);

  // ---- map, overlay and animation loop
  useEffect(() => {
    const v = loadView();
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: container.current!,
        style: style(),
        center: [v.lng, v.lat],
        zoom: Math.max(4, v.zoom + 0.5),
        pitch: 60,
        bearing: -15,
        maxPitch: 85,
        attributionControl: { compact: true, customAttribution: 'SkyBrief by YOENIX Labs' },
      });
    } catch {
      setError('3D needs WebGL, which this browser or device does not provide.');
      return;
    }
    mapRef.current = map;
    const st = s.current;
    // Buildings come from a separate free service; if it is unreachable the rest still works.
    map.on('error', (e) => {
      if ((e as { sourceId?: string }).sourceId === 'buildings') return;
      console.warn('3D map:', e.error?.message ?? e);
    });

    st.lighting = new LightingEffect({
      ambient: new AmbientLight({ color: [255, 255, 255], intensity: 0.9 }),
      sun: new SunLight({ timestamp: Date.now(), color: [255, 250, 240], intensity: 1.6 }),
    });
    const overlay = new MapboxOverlay({
      interleaved: true,
      layers: [],
      effects: [st.lighting],
      getCursor: ({ isHovering }) => (isHovering ? 'pointer' : 'grab'),
      onClick: (info) => {
        const it = info.object as Item | undefined;
        if (it?.a?.icao24) cb.current.onPick(it.a.icao24);
      },
    });
    map.addControl(overlay);
    overlayRef.current = overlay;
    if (import.meta.env.DEV) Object.assign(window, { __map3d: { map, overlay, st } });

    // Sun, sky and lights for the time of day where the camera looks.
    const updateSun = () => {
      const c = map.getCenter();
      const sun = sunAt(c.lat, c.lng, Date.now());
      const sky = skyStop(sun.el);
      map.setSky(skyFor(sun.el));
      map.setLight({ anchor: 'map', position: [1.5, sun.az, Math.min(88, Math.max(10, 90 - sun.el))], intensity: 0.35 * sky.light + 0.15 });
      if (map.getLayer('imagery')) map.setPaintProperty('imagery', 'raster-brightness-max', 0.35 + 0.65 * sky.light);
      const day = Math.max(0, Math.min(1, (sun.el + 4) / 14));
      st.lighting = new LightingEffect({
        ambient: new AmbientLight({ color: [255, 255, 255], intensity: 0.75 + 0.15 * day }),
        sun: new SunLight({ timestamp: Date.now(), color: [255, 246, 232], intensity: 1.7 * day }),
      });
      overlay.setProps({ effects: [st.lighting] });
    };

    // View changes: report the area to the feed (debounced while the camera keeps moving).
    let emitTimer = 0;
    let lastSun = 0;
    const emit = () => {
      const b = map.getBounds();
      const c = map.getCenter();
      const span = Math.min(40, b.getEast() - b.getWest());
      cb.current.onViewChange({
        lamin: Math.max(-85, Math.max(b.getSouth(), c.lat - span / 2)),
        lamax: Math.min(85, Math.min(b.getNorth(), c.lat + span / 2)),
        lomin: Math.max(b.getWest(), c.lng - span / 2),
        lomax: Math.min(b.getEast(), c.lng + span / 2),
      });
      localStorage.setItem(VIEW_KEY, JSON.stringify({ lat: c.lat, lng: c.lng, zoom: Math.max(3, Math.min(14, map.getZoom() - 0.5)) }));
      // Airports in view: large ones from zoom 6, medium from 8.5.
      const z = map.getZoom();
      const pad = 0.3 * (b.getEast() - b.getWest());
      st.airportsInView =
        z < 5.5
          ? []
          : st.airports
              .filter((a) => (a.type === 0 || (a.type === 1 && z >= 8.5)) && a.lat > b.getSouth() - pad && a.lat < b.getNorth() + pad && a.lon > b.getWest() - pad && a.lon < b.getEast() + pad)
              .slice(0, 150);
      if (Date.now() - lastSun > 60_000) {
        lastSun = Date.now();
        updateSun();
      }
    };
    const scheduleEmit = () => {
      clearTimeout(emitTimer);
      emitTimer = window.setTimeout(emit, st.follow === 'off' ? 150 : 800);
    };
    map.on('moveend', scheduleEmit);
    // The place-name tiles are pictures: they turn with the map and read upside down when the
    // camera faces south, so fade them out then (and while following, where they are noise).
    let labelsShown = true;
    const updateLabels = () => {
      const show = st.follow === 'off' && Math.abs(map.getBearing()) < 75;
      if (show === labelsShown || !map.getLayer('labels')) return;
      labelsShown = show;
      map.setPaintProperty('labels', 'raster-opacity', show ? 0.9 : 0);
    };
    map.on('rotate', () => {
      setBearing(map.getBearing());
      updateLabels();
    });
    map.once('style.load', () => {
      lastSun = 0;
      emit();
      addBuildings(map);
      void loadMajorAirports().then(({ airports }) => {
        st.airports = airports.filter((a) => a.type <= 1).sort((a, b) => a.type - b.type);
        emit();
      });
      void runwayGeoJson().then((data) => {
        if (!mapRef.current || map.getSource('runways')) return;
        map.addSource('runways', { type: 'geojson', data });
        const before = map.getLayer('labels') ? 'labels' : undefined;
        map.addLayer(
          {
            id: 'runways',
            type: 'fill',
            source: 'runways',
            minzoom: 9,
            filter: ['!', ['has', 'centre']],
            paint: { 'fill-color': ['case', ['==', ['get', 'paved'], 1], '#34383f', '#6b6450'], 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 12, 0.92] },
          },
          before,
        );
        map.addLayer(
          {
            id: 'runway-edges',
            type: 'line',
            source: 'runways',
            minzoom: 11,
            filter: ['!', ['has', 'centre']],
            paint: { 'line-color': '#f4f4f0', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.5, 16, 2], 'line-opacity': 0.85 },
          },
          before,
        );
        map.addLayer(
          {
            id: 'runway-centre',
            type: 'line',
            source: 'runways',
            minzoom: 12.5,
            filter: ['all', ['has', 'centre'], ['==', ['get', 'paved'], 1]],
            paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 12.5, 0.6, 17, 2.5], 'line-dasharray': [6, 6], 'line-opacity': 0.9 },
          },
          before,
        );
      });
    });

    // ---- the frame loop
    let raf = 0;
    let lastFrame = performance.now();
    const trail = { id: '', version: -1, mode: '', path: [] as [number, number, number][], colors: [] as RGBA4[] };

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const t = performance.now();
      const dtFrame = Math.min(0.1, (t - lastFrame) / 1000);
      // Heavy traffic: 30 frames a second is plenty unless the camera is following.
      if (st.items.length > 4000 && st.follow === 'off' && t - lastFrame < 30) return;
      lastFrame = t;
      const now = Date.now();
      for (const it of st.items) {
        extrapolate(it.a, it.ground, now, it.p);
        const k = 1 - (now - it.corrAt) / 1500;
        if (k > 0) {
          const e = k * k * (3 - 2 * k);
          it.p[0] += it.corr[0] * e;
          it.p[1] += it.corr[1] * e;
          it.p[2] += it.corr[2] * e;
        }
      }
      const sel = st.selectedId ? st.byId.get(st.selectedId) : undefined;
      if (st.follow !== 'off') {
        if (sel) followCamera(sel, t, dtFrame);
        else setFollow('off');
      }
      updateLabels();
      draw(sel);
    };

    const followCamera = (it: Item, t: number, dt: number) => {
      const [lon, lat, alt] = it.p;
      const track = it.a.track ?? 0;
      // Turn the camera with the aircraft, smoothly.
      st.camYaw = st.camYaw == null ? track : st.camYaw + wrap180(track - st.camYaw) * (1 - Math.exp(-dt * 2.5));
      const yaw = st.camYaw + st.orbitYaw;
      // The camera looks at a point (the aircraft, or straight ahead from the cockpit) from a
      // distance; MapLibre takes that as a centre with an elevation, a pitch and a zoom.
      let look: [number, number, number];
      let dist: number;
      let pitch: number;
      if (st.follow === 'cockpit') {
        const down = Math.max(5, Math.min(50, 4 - st.orbitPitch));
        const [nx, ny] = offset(lon, lat, track, MODELS[it.shape].length * 0.42);
        dist = 1500;
        const [cx, cy] = offset(nx, ny, yaw, dist * Math.cos(down * RAD));
        look = [cx, cy, alt + 2.5 - dist * Math.sin(down * RAD)];
        pitch = 90 - down;
      } else {
        dist = st.chaseDist;
        // Keep the camera above the ground behind the aircraft.
        const [bx, by] = offset(lon, lat, yaw + 180, dist * Math.cos(st.orbitPitch * RAD));
        const ground = map.queryTerrainElevation([bx, by]) ?? 0;
        const minEl = Math.asin(Math.max(-1, Math.min(1, (ground + 20 - alt) / dist))) / RAD;
        pitch = 90 - Math.max(st.orbitPitch, minEl, 3);
        look = [lon, lat, alt];
      }
      const px = map.getCanvas().clientHeight * 1.5; // camera-to-centre distance in pixels (default field of view)
      const zoom = Math.log2((2 * Math.PI * 6_378_137 * Math.cos(look[1] * RAD) * px) / (512 * dist));
      let target: CameraOptions & { elevation?: number } = { center: [look[0], look[1]], elevation: look[2], zoom, pitch, bearing: yaw };
      const from = st.blendFrom;
      if (from) {
        const k = Math.min(1, (t - from.at) / 1800);
        const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
        const c = maplibregl.LngLat.convert(target.center!);
        target = {
          center: [from.center.lng + (c.lng - from.center.lng) * e, from.center.lat + (c.lat - from.center.lat) * e],
          zoom: from.zoom + (target.zoom! - from.zoom) * e,
          pitch: from.pitch + (target.pitch! - from.pitch) * e,
          bearing: from.bearing + wrap180(target.bearing! - from.bearing) * e,
          elevation: from.elevation + ((target.elevation ?? 0) - from.elevation) * e,
        };
        if (k >= 1) st.blendFrom = null;
      }
      try {
        map.jumpTo(target);
      } catch (e) {
        if (import.meta.env.DEV) console.warn('follow camera', JSON.stringify(target), String(e));
      }
    };

    const draw = (sel: Item | undefined) => {
      const z = map.getZoom();
      const lat = map.getCenter().lat;
      const mpp = (78_271.5 * Math.cos(lat * RAD)) / 2 ** z;
      const frameNo = performance.now();
      const selId = st.selectedId;
      const cockpit = st.follow === 'cockpit';
      const layers: Layer[] = [];

      const key = `${st.dataVersion}|${selId}`;
      if (st.others.key !== key) {
        const byShape = {} as Record<Shape, Item[]>;
        for (const k of SHAPES) byShape[k] = st.byShape[k].filter((d) => d !== sel);
        st.others = { key, byShape, airborne: st.airborne.filter((d) => d !== sel) };
      }
      const others = st.others;
      const following = st.follow !== 'off';

      // A thin line from each aircraft down to the ground, to read heights at a glance.
      layers.push(
        new LineLayer<Item>({
          id: 'stalks',
          data: others.airborne,
          getSourcePosition: (d) => d.p,
          getTargetPosition: (d) => [d.p[0], d.p[1], d.ground],
          getColor: (d) => [...altitudeRgb(d.a), 70],
          getWidth: 1,
          updateTriggers: { getSourcePosition: frameNo, getTargetPosition: frameNo, getColor: key },
        }),
      );
      if (sel && !following && !sel.a.onGround) {
        layers.push(
          new LineLayer<Item>({
            id: 'stalk-selected',
            data: [sel],
            getSourcePosition: (d) => d.p,
            getTargetPosition: (d) => [d.p[0], d.p[1], d.ground],
            getColor: [255, 214, 90, 200],
            getWidth: 2,
            updateTriggers: { getSourcePosition: frameNo, getTargetPosition: frameNo },
          }),
        );
      }

      // Trail of the selected flight, in the air, ending at the aircraft.
      if (sel) {
        const tr = getTrail(sel.a.icao24);
        const ver = trailsVersion();
        const mode = getTrailColorMode();
        if (trail.id !== sel.a.icao24 || trail.version !== ver || trail.mode !== mode) {
          trail.id = sel.a.icao24;
          trail.version = ver;
          trail.mode = mode;
          trail.path = [];
          trail.colors = [];
          if (tr)
            for (let i = 0, prevLon = NaN; i < tr.pts.length; i += 4) {
              const y = Math.PI * (1 - 2 * tr.pts[i + 1]);
              const alt = tr.pts[i + 2];
              // Keep longitudes continuous across the date line.
              let lon = tr.pts[i] * 360 - 180;
              if (prevLon === prevLon) {
                while (lon - prevLon > 180) lon -= 360;
                while (lon - prevLon < -180) lon += 360;
              }
              prevLon = lon;
              trail.path.push([lon, Math.atan(Math.sinh(y)) / RAD, alt === alt ? alt : 0]);
              // Coloured like the 2D trail (by altitude).
              trail.colors.push([...hex(segmentColor(mode, tr.pts, i)), 255]);
            }
        }
        const alpha = following ? 140 : 235;
        const colors = trail.colors.map((c): RGBA4 => [c[0], c[1], c[2], alpha]);
        colors.push(colors.length ? colors[colors.length - 1] : [255, 214, 90, alpha]);
        layers.push(
          new PathLayer<{ path: [number, number, number][]; colors: RGBA4[] }>({
            id: 'trail',
            data: [{ path: [...trail.path, [sel.p[0], sel.p[1], sel.p[2]]], colors }],
            getPath: (d) => d.path,
            getColor: (d) => d.colors as unknown as RGBA4,
            getWidth: following ? 2 : 3,
            widthUnits: 'pixels',
            widthMinPixels: 2,
            capRounded: true,
            jointRounded: true,
          }),
        );
      }

      const material = { ambient: 0.45, diffuse: 0.7, shininess: 40, specularColor: [70, 70, 70] as [number, number, number] };
      const meshes = (id: string, shape: Shape, data: Item[], body: [number, number, number, number] | null, trigger: unknown) => {
        const m = MODELS[shape];
        const common = {
          data,
          sizeScale: Math.max(1, (MIN_PX[shape] * mpp) / m.length),
          getPosition: (d: Item) => d.p,
          getOrientation: (d: Item) => d.o,
          pickable: true,
          material,
        };
        layers.push(
          new SimpleMeshLayer<Item>({
            ...common,
            id: `body-${id}`,
            mesh: m.body,
            getColor: body ?? [255, 255, 255, 255],
            updateTriggers: { getPosition: frameNo, getOrientation: trigger },
          }),
          new SimpleMeshLayer<Item>({
            ...common,
            id: `fin-${id}`,
            mesh: m.accent,
            getColor: (d) => [...altitudeRgb(d.a), 255],
            updateTriggers: { getPosition: frameNo, getOrientation: trigger, getColor: trigger },
          }),
        );
      };
      for (const shape of SHAPES) if (others.byShape[shape].length) meshes(shape, shape, others.byShape[shape], null, key);
      // The selected flight in gold; hidden from the cockpit, where the camera sits inside it.
      if (sel && !cockpit) meshes('selected', sel.shape, [sel], [255, 222, 120, 255], `${key}|${sel.shape}`);

      // Callsigns: always for the selected flight, for everyone when zoomed in.
      const labelled = sel && !cockpit ? [sel] : [];
      const many = z >= 8 && others.airborne.length < 300 ? others.airborne : [];
      layers.push(
        new TextLayer<Item>({
          id: 'labels',
          data: many.length ? [...many, ...labelled] : labelled,
          getPosition: (d) => d.p,
          getText: (d) => d.a.callsign ?? d.a.icao24.toUpperCase(),
          getSize: (d) => (d === sel ? 14 : 11),
          getColor: (d) => (d === sel ? [255, 222, 120, 255] : [240, 245, 252, 235]),
          getPixelOffset: [0, -24],
          fontFamily: 'JetBrains Mono, ui-monospace, monospace',
          fontWeight: 600,
          outlineWidth: 3,
          outlineColor: [3, 6, 12, 230],
          fontSettings: { sdf: true },
          billboard: true,
          parameters: ON_TOP,
          updateTriggers: { getPosition: frameNo, getSize: selId, getColor: selId },
        }),
      );

      // Airports: a marker and the code (and the name closer in) on the ground.
      const aps = st.airportsInView;
      if (aps.length) {
        const elev = (a: Airport) => (a.elevFt ?? 0) * 0.3048 + 30;
        layers.push(
          new ScatterplotLayer<Airport>({
            id: 'airport-dots',
            data: aps,
            getPosition: (a) => [a.lon, a.lat, elev(a)],
            getRadius: (a) => (a.type === 0 ? 6 : 4.5),
            parameters: ON_TOP,
            radiusUnits: 'pixels',
            billboard: true,
            getFillColor: [255, 255, 255, 240],
            getLineColor: [20, 120, 220, 255],
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 2,
          }),
          new TextLayer<Airport>({
            id: 'airport-names',
            data: aps,
            getPosition: (a) => [a.lon, a.lat, elev(a)],
            getText: (a) => (z >= 9.5 ? `${a.iata || a.icao}  ${a.name}` : a.iata || a.icao),
            getSize: (a) => (a.type === 0 ? 14 : 12),
            parameters: ON_TOP,
            getColor: [255, 255, 255, 245],
            getPixelOffset: [0, 14],
            getAlignmentBaseline: 'top',
            fontFamily: 'Inter, system-ui, sans-serif',
            fontWeight: 600,
            outlineWidth: 3,
            outlineColor: [0, 0, 0, 200],
            fontSettings: { sdf: true },
            characterSet: 'auto',
            billboard: true,
            updateTriggers: { getText: z >= 9.5 },
          }),
        );
      }
      overlay.setProps({ layers });
    };

    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(emitTimer);
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
  }, [setFollow]);

  // ---- new positions: update the items, keeping what is on screen continuous
  useEffect(() => {
    const st = s.current;
    const map = mapRef.current;
    const now = Date.now();
    const prev = st.byId;
    const byId = new Map<string, Item>();
    const items: Item[] = [];
    const byShape = Object.fromEntries(SHAPES.map((k) => [k, []])) as unknown as Record<Shape, Item[]>;
    const airborne: Item[] = [];
    const tmp: [number, number, number] = [0, 0, 0];
    for (const a of aircraft) {
      const old = prev.get(a.icao24);
      const shape = shapeFor(a);
      let ground = old?.ground ?? 0;
      if (map && (a.onGround || !old || Math.abs(old.a.lat - a.lat) + Math.abs(old.a.lon - a.lon) > 0.05)) {
        try {
          ground = map.queryTerrainElevation([a.lon, a.lat]) ?? ground;
        } catch {
          /* terrain not ready yet */
        }
      }
      const it: Item = old ?? { a, shape, p: [0, 0, 0], o: [0, 0, 0], ground, corr: [0, 0, 0], corrAt: 0 };
      if (old && old.a !== a) {
        // Blend from where the aircraft is drawn now to where the new report puts it.
        extrapolate(a, ground, now, tmp);
        const dLon = old.p[0] - tmp[0];
        const dLat = old.p[1] - tmp[1];
        const jump = Math.hypot(dLat, dLon * Math.cos(a.lat * RAD)) * M_PER_DEG;
        if (jump < 5000) {
          it.corr = [dLon, dLat, old.p[2] - tmp[2]];
          it.corrAt = now;
        }
      }
      // Pitch from the climb angle, bank from the rate of turn since the last report.
      const v = a.velocity ?? 0;
      const vr = a.verticalRate ?? 0;
      let roll = old ? old.o[2] * 0.5 : 0;
      if (old && old.a !== a && old.a.track != null && a.track != null && a.lastContact > old.a.lastContact && !a.onGround) {
        const rate = wrap180(a.track - old.a.track) / (a.lastContact - old.a.lastContact);
        roll = Math.max(-30, Math.min(30, Math.atan((v * rate * RAD) / 9.81) / RAD));
      }
      const pitch = a.onGround || v < 20 ? 0 : Math.max(-15, Math.min(18, Math.atan2(vr, v) / RAD));
      it.a = a;
      it.shape = shape;
      it.ground = ground;
      it.o = [-pitch, 90 - (a.track ?? 0), roll];
      if (!old) extrapolate(a, ground, now, it.p);
      byId.set(a.icao24, it);
      items.push(it);
      byShape[shape].push(it);
      if (!a.onGround) airborne.push(it);
    }
    st.byId = byId;
    st.items = items;
    st.byShape = byShape;
    st.airborne = airborne;
    st.dataVersion++;
  }, [aircraft]);

  useEffect(() => {
    s.current.selectedId = selectedId;
    if (!selectedId && s.current.follow !== 'off') setFollow('off');
    else if (selectedId && s.current.follow !== 'off') {
      // Switching flights while following: glide over to the new one.
      const map = mapRef.current;
      if (map) {
        s.current.camYaw = null;
        s.current.blendFrom = { at: performance.now(), center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), elevation: map.getCenterElevation() };
      }
    }
  }, [selectedId, setFollow]);

  // Fly to a searched flight, airport or place; skip the focus that was current on opening.
  const firstFocus = useRef(focus?.seq);
  useEffect(() => {
    if (!focus || focus.seq === firstFocus.current) return;
    setFollow('off');
    mapRef.current?.flyTo({ center: [focus.lon, focus.lat], zoom: focus.zoom + 0.5, pitch: 60, duration: 1600 });
  }, [focus, setFollow]);

  // ---- follow-mode input: drag to look around, wheel to move closer or further, Esc to stop
  useEffect(() => {
    const el = container.current;
    if (!el || follow === 'off') return;
    const st = s.current;
    let drag: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      drag = { x: e.clientX, y: e.clientY };
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      st.orbitYaw = wrap180(st.orbitYaw - (e.clientX - drag.x) * 0.3);
      st.orbitPitch = Math.max(st.follow === 'cockpit' ? -40 : 2, Math.min(st.follow === 'cockpit' ? 0 : 75, st.orbitPitch + (e.clientY - drag.y) * 0.2));
      drag = { x: e.clientX, y: e.clientY };
    };
    const up = () => {
      drag = null;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (st.follow === 'chase') st.chaseDist = Math.max(25, Math.min(40_000, st.chaseDist * Math.exp(e.deltaY * 0.0015)));
    };
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      el.removeEventListener('wheel', wheel);
    };
  }, [follow]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && s.current.follow !== 'off') setFollow('off');
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [setFollow]);

  // ---- on-screen controls (they steer the follow camera while following)
  const zoomBy = (d: number) => {
    const st = s.current;
    if (st.follow === 'chase') st.chaseDist = Math.max(25, Math.min(40_000, st.chaseDist * (d > 0 ? 0.6 : 1.6)));
    else if (st.follow === 'off') mapRef.current?.easeTo({ zoom: mapRef.current.getZoom() + d, duration: 300 });
  };
  const tiltBy = (d: number) => {
    const st = s.current;
    if (st.follow === 'chase') st.orbitPitch = Math.max(2, Math.min(75, st.orbitPitch - d));
    else if (st.follow === 'cockpit') st.orbitPitch = Math.max(-40, Math.min(0, st.orbitPitch + d / 2));
    else mapRef.current?.easeTo({ pitch: Math.max(0, Math.min(85, mapRef.current.getPitch() + d)), duration: 300 });
  };
  const turnBy = (d: number) => {
    const st = s.current;
    if (st.follow !== 'off') st.orbitYaw = wrap180(st.orbitYaw + d);
    else mapRef.current?.easeTo({ bearing: mapRef.current.getBearing() + d, duration: 300 });
  };
  const reset = () => {
    const st = s.current;
    if (st.follow !== 'off') {
      st.orbitYaw = 0;
      st.orbitPitch = st.follow === 'chase' ? 12 : 0;
    } else mapRef.current?.easeTo({ bearing: 0, pitch: 60, duration: 600 });
  };

  const hasSel = selectedId != null && !error;

  return (
    <>
      <div ref={container} className={`map map3d${follow !== 'off' ? ' map3d--follow' : ''}`} role="application" aria-label="3D air traffic map" />
      {error ? (
        <div className="map3d__hint glass" role="alert">
          {error}
        </div>
      ) : (
        <>
          <div className="map3d__controls glass" role="toolbar" aria-label="3D camera">
            <button type="button" onClick={() => zoomBy(1)} title={follow === 'chase' ? 'Closer' : 'Zoom in'} aria-label="Zoom in">
              <Glyph d="M12 5v14M5 12h14" />
            </button>
            <button type="button" onClick={() => zoomBy(-1)} title={follow === 'chase' ? 'Further' : 'Zoom out'} aria-label="Zoom out">
              <Glyph d="M5 12h14" />
            </button>
            <span className="map3d__sep" />
            <button type="button" onClick={() => tiltBy(10)} title="Tilt towards the horizon" aria-label="Tilt up">
              <Glyph d="M4 18h16M7 14l5-8 5 8" />
            </button>
            <button type="button" onClick={() => tiltBy(-10)} title="Tilt towards a top view" aria-label="Tilt down">
              <Glyph d="M4 18h16M7 8l5 6 5-6" />
            </button>
            <button type="button" onClick={() => turnBy(-30)} title="Turn left" aria-label="Turn left">
              <Glyph d="M9 7H5V3M5.6 7A8 8 0 1 1 4 13" />
            </button>
            <button type="button" onClick={() => turnBy(30)} title="Turn right" aria-label="Turn right">
              <Glyph d="M15 7h4V3M18.4 7A8 8 0 1 0 20 13" />
            </button>
            <button type="button" onClick={reset} title={follow === 'off' ? 'North up' : 'Back behind the aircraft'} aria-label="Reset view">
              <svg viewBox="0 0 24 24" width="18" height="18" style={{ transform: `rotate(${follow === 'off' ? -bearing : 0}deg)` }} aria-hidden="true">
                <path d="M12 3l4 9h-8z" fill="#ff6b5b" />
                <path d="M12 21l-4-9h8z" fill="currentColor" opacity="0.6" />
              </svg>
            </button>
          </div>

          {hasSel ? (
            <div className="map3d__follow glass" role="group" aria-label="Follow the selected flight">
              <span className="map3d__follow-label">Camera</span>
              <button type="button" className={follow === 'off' ? 'on' : ''} aria-pressed={follow === 'off'} onClick={() => setFollow('off')}>
                Free
              </button>
              <button type="button" className={follow === 'chase' ? 'on' : ''} aria-pressed={follow === 'chase'} onClick={() => setFollow('chase')}>
                Follow
              </button>
              <button type="button" className={follow === 'cockpit' ? 'on' : ''} aria-pressed={follow === 'cockpit'} onClick={() => setFollow('cockpit')}>
                Cockpit
              </button>
              {follow !== 'off' && <span className="map3d__follow-hint">drag to look around · scroll for distance · Esc to stop</span>}
            </div>
          ) : (
            <div className="map3d__hint glass">
              Click an aircraft to follow it · <b>drag</b> to move · <b>right-drag</b> to turn and tilt · <b>scroll</b> to zoom
            </div>
          )}
        </>
      )}
    </>
  );
}

function Glyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
