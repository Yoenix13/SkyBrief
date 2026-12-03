import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { LineLayer, PathLayer, TextLayer } from '@deck.gl/layers';
import { SimpleMeshLayer } from '@deck.gl/mesh-layers';
import { planeMesh } from './planeMesh';
import { getTrail, trailsVersion } from '../map/trails';
import { dataSource } from '../api/source';
import type { BasemapKind } from '../map/basemap';
import type { Aircraft, BBox } from '../types';

/**
 * 3D view: a tilted MapLibre map on real terrain, with every aircraft drawn as a small
 * 3D plane at its reported altitude, a line down to the ground below it, and the selected
 * flight's trail in the air. Loaded only when 3D is switched on.
 */

interface Props {
  aircraft: Aircraft[];
  selectedId: string | null;
  basemap: BasemapKind;
  /** Fly here when it changes (search, airport, locate me). */
  focus: { lat: number; lon: number; zoom: number; seq: number } | null;
  onPick: (icao24: string | null) => void;
  onViewChange: (b: BBox) => void;
}

const VIEW_KEY = 'skybrief:view';
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const MESH = planeMesh();

const tiles = (url: string) => ({ type: 'raster' as const, tiles: [url], tileSize: 256, maxzoom: 16 });

function style(kind: BasemapKind): StyleSpecification {
  const base =
    kind === 'satellite'
      ? `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`
      : kind === 'terrain'
        ? `${ESRI}/Elevation/World_Hillshade_Dark/MapServer/tile/{z}/{y}/{x}`
        : `${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`;
  const labels =
    kind === 'satellite'
      ? `${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`
      : `${ESRI}/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`;
  const dem = { type: 'raster-dem' as const, tiles: [TERRAIN], encoding: 'terrarium' as const, tileSize: 256, maxzoom: 14 };
  return {
    version: 8,
    sources: {
      base: { ...tiles(base), attribution: `Tiles &copy; Esri · Terrain Mapzen / AWS Open Data · ${dataSource.attribution}` },
      labels: tiles(labels),
      terrain: dem,
      shade: dem,
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#05080f' } },
      { id: 'base', type: 'raster', source: 'base', paint: kind === 'satellite' ? { 'raster-brightness-max': 0.75 } : {} },
      {
        id: 'shade',
        type: 'hillshade',
        source: 'shade',
        paint: {
          'hillshade-exaggeration': kind === 'satellite' ? 0.15 : 0.45,
          'hillshade-shadow-color': '#000000',
          'hillshade-highlight-color': '#55657e',
          'hillshade-accent-color': '#0b1220',
        },
      },
      { id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.85 } },
    ],
    terrain: { source: 'terrain', exaggeration: 1 },
    sky: {
      'sky-color': '#0a1830',
      'horizon-color': '#1c3354',
      'fog-color': '#0b1424',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.7,
      'fog-ground-blend': 0.8,
    },
  };
}

/** Same colours as the 2D altitude legend, as RGB. */
function altitudeRgb(a: Aircraft): [number, number, number] {
  if (a.onGround) return [138, 148, 166];
  const ft = (a.baroAltitude ?? a.geoAltitude ?? 0) * 3.28084;
  if (ft < 3000) return [255, 181, 71];
  if (ft < 10000) return [196, 232, 90];
  if (ft < 25000) return [54, 227, 196];
  if (ft < 36000) return [76, 195, 255];
  return [180, 140, 255];
}

const altM = (a: Aircraft) => (a.onGround ? 0 : (a.geoAltitude ?? a.baroAltitude ?? 0));

function loadView() {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '');
    if (Number.isFinite(v.lat) && Number.isFinite(v.lng) && Number.isFinite(v.zoom)) return v as { lat: number; lng: number; zoom: number };
  } catch {
    /* first visit */
  }
  return { lat: 50, lng: 5, zoom: 6 };
}

export default function Map3D({ aircraft, selectedId, basemap, focus, onPick, onViewChange }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const [zoom, setZoom] = useState(() => loadView().zoom);
  const [error, setError] = useState<string | null>(null);
  const cb = useRef({ onPick, onViewChange });
  cb.current = { onPick, onViewChange };

  useEffect(() => {
    const v = loadView();
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: container.current!,
        style: style(basemap),
        center: [v.lng, v.lat],
        // A tilted camera shows more of the horizon: start a little closer than the 2D map.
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
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    const overlay = new MapboxOverlay({ interleaved: true, layers: [] });
    map.addControl(overlay);
    overlayRef.current = overlay;

    const emit = () => {
      const b = map.getBounds();
      const c = map.getCenter();
      setZoom(map.getZoom());
      // Tilted views reach the horizon: limit the area asked of the feed to a sensible box.
      const span = Math.min(40, b.getEast() - b.getWest());
      cb.current.onViewChange({
        lamin: Math.max(-85, Math.max(b.getSouth(), c.lat - span / 2)),
        lamax: Math.min(85, Math.min(b.getNorth(), c.lat + span / 2)),
        lomin: Math.max(b.getWest(), c.lng - span / 2),
        lomax: Math.min(b.getEast(), c.lng + span / 2),
      });
      localStorage.setItem(VIEW_KEY, JSON.stringify({ lat: c.lat, lng: c.lng, zoom: Math.max(3, map.getZoom() - 0.5) }));
    };
    map.on('moveend', emit);
    map.once('load', emit);
    return () => {
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
    // Basemap changes are applied below without rebuilding the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fly to a searched flight, airport or place; skip the focus that was current on opening.
  const firstFocus = useRef(focus?.seq);
  useEffect(() => {
    if (!focus || focus.seq === firstFocus.current) return;
    mapRef.current?.flyTo({ center: [focus.lon, focus.lat], zoom: focus.zoom, pitch: 60, duration: 1500 });
  }, [focus]);

  const styled = useRef(basemap);
  useEffect(() => {
    if (styled.current === basemap) return; // the map was created with this style
    styled.current = basemap;
    mapRef.current?.setStyle(style(basemap));
  }, [basemap]);

  // Plane size in metres, so the planes stay about 28 px long whatever the zoom.
  const lat = mapRef.current?.getCenter().lat ?? 45;
  const sizeM = (28 * 156_543 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
  const selected = useMemo(() => aircraft.find((a) => a.icao24 === selectedId) ?? null, [aircraft, selectedId]);
  const version = trailsVersion();

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    const airborne = aircraft.filter((a) => !a.onGround);
    const trail = selectedId ? getTrail(selectedId) : undefined;
    const trailPath: [number, number, number][] = [];
    if (trail) {
      for (let i = 0; i < trail.pts.length; i += 4) {
        const lon = trail.pts[i] * 360 - 180;
        const y = Math.PI * (1 - 2 * trail.pts[i + 1]);
        const la = (Math.atan(Math.sinh(y)) * 180) / Math.PI;
        const alt = trail.pts[i + 2];
        trailPath.push([lon, la, alt === alt ? alt : 0]);
      }
      if (selected) trailPath.push([selected.lon, selected.lat, altM(selected)]);
    }
    overlay.setProps({
      getCursor: ({ isHovering }) => (isHovering ? 'pointer' : 'grab'),
      onClick: (info) => {
        const a = info.object as Aircraft | undefined;
        if (a?.icao24) cb.current.onPick(a.icao24);
      },
      layers: [
        new LineLayer<Aircraft>({
          id: 'stalks',
          data: airborne,
          getSourcePosition: (a) => [a.lon, a.lat, altM(a)],
          getTargetPosition: (a) => [a.lon, a.lat, 0],
          getColor: (a) => [...altitudeRgb(a), a.icao24 === selectedId ? 200 : 45],
          getWidth: (a) => (a.icao24 === selectedId ? 2 : 1),
          updateTriggers: { getColor: selectedId, getWidth: selectedId },
        }),
        new PathLayer({
          id: 'trail',
          data: trailPath.length > 1 ? [{ path: trailPath }] : [],
          getPath: (d: { path: [number, number, number][] }) => d.path,
          getColor: [54, 227, 196, 220],
          getWidth: 3,
          widthUnits: 'pixels',
          capRounded: true,
          jointRounded: true,
        }),
        new SimpleMeshLayer<Aircraft>({
          id: 'planes',
          data: aircraft,
          mesh: MESH,
          sizeScale: sizeM,
          getPosition: (a) => [a.lon, a.lat, altM(a)],
          // Yaw turns counter-clockwise from east; the mesh points north.
          getOrientation: (a) => [0, -(a.track ?? 0), 0],
          getColor: (a) => (a.icao24 === selectedId ? [255, 255, 255] : altitudeRgb(a)),
          getScale: (a) => (a.icao24 === selectedId ? [1.6, 1.6, 1.6] : [1, 1, 1]),
          pickable: true,
          material: { ambient: 0.55, diffuse: 0.6, shininess: 24, specularColor: [80, 90, 110] },
          updateTriggers: { getColor: selectedId, getScale: selectedId },
        }),
        new TextLayer<Aircraft>({
          id: 'labels',
          data: selected ? [selected] : zoom >= 8 && airborne.length < 250 ? airborne : [],
          getPosition: (a) => [a.lon, a.lat, altM(a)],
          getText: (a) => a.callsign ?? a.icao24.toUpperCase(),
          getSize: 12,
          getColor: [235, 242, 252, 230],
          getPixelOffset: [0, -18],
          fontFamily: 'JetBrains Mono, ui-monospace, monospace',
          fontWeight: 600,
          outlineWidth: 3,
          outlineColor: [3, 6, 12, 220],
          fontSettings: { sdf: true },
          billboard: true,
        }),
      ],
    });
  }, [aircraft, selectedId, selected, sizeM, zoom, version]);

  return (
    <>
      <div ref={container} className="map map3d" role="application" aria-label="3D air traffic map" />
      {error ? (
        <div className="map3d__hint glass" role="alert">
          {error}
        </div>
      ) : (
        <div className="map3d__hint glass">
          3D · drag to pan · <b>right-drag</b> or <b>Ctrl-drag</b> to tilt and turn · altitudes to scale
        </div>
      )}
    </>
  );
}
