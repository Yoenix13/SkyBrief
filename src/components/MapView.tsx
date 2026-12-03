import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AircraftLayer } from '../map/AircraftLayer';
import { addBasemap } from '../map/basemap';
import { WeatherRadar } from '../map/weather';
import type { Route } from '../api/routes';
import type { MapOptions } from './Toolbar';
import type { Aircraft, BBox, Coverage } from '../types';

interface Props {
  aircraft: Aircraft[];
  /** Circle the data covers (adsb.lol), drawn as a ring; null = the whole view. */
  coverage: Coverage | null;
  selectedId: string | null;
  /** The selected aircraft and its route, for the route lines. */
  selected: Aircraft | null;
  route: Route | null;
  options: MapOptions;
  onRadarTime: (unixSec: number | null) => void;
  onSelect: (icao24: string | null) => void;
  onViewChange: (view: BBox) => void;
}

const VIEW_KEY = 'skybrief:view';
const DEFAULT_VIEW = { lat: 48.5, lng: 8.5, zoom: 6 };

function loadView() {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null');
    if (v && Number.isFinite(v.lat) && Number.isFinite(v.lng) && Number.isFinite(v.zoom)) return v;
  } catch {
    /* ignore */
  }
  return DEFAULT_VIEW;
}

function toBBox(map: L.Map): BBox {
  const b = map.getBounds();
  return {
    lamin: Math.max(-90, b.getSouth()),
    lamax: Math.min(90, b.getNorth()),
    lomin: Math.max(-180, b.getWest()),
    lomax: Math.min(180, b.getEast()),
  };
}

/**
 * Owns the Leaflet map imperatively. React only pushes data in via the layer's setters,
 * so a 15-second data refresh never re-creates the map or touches tile layers.
 */
const NM_TO_M = 1852;

/** True when part of the visible map lies outside the covered circle. */
function viewExceeds(map: L.Map, c: Coverage): boolean {
  const b = map.getBounds();
  const r = c.radiusNm * NM_TO_M * 1.02;
  return [b.getNorthWest(), b.getNorthEast(), b.getSouthWest(), b.getSouthEast()].some(
    (corner) => map.distance(corner, [c.lat, c.lon]) > r,
  );
}

/** Points along the great circle between two positions, so long routes curve correctly. */
function greatCircle(a: L.LatLngTuple, b: L.LatLngTuple, steps = 64): L.LatLngTuple[] {
  const r = Math.PI / 180;
  const [φ1, λ1, φ2, λ2] = [a[0] * r, a[1] * r, b[0] * r, b[1] * r];
  const d = 2 * Math.asin(Math.sqrt(Math.sin((φ2 - φ1) / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin((λ2 - λ1) / 2) ** 2));
  if (d < 1e-6) return [a, b];
  const pts: L.LatLngTuple[] = [];
  let prevLon = a[1];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2);
    const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2);
    const z = A * Math.sin(φ1) + B * Math.sin(φ2);
    let lon = Math.atan2(y, x) / r;
    while (lon - prevLon > 180) lon -= 360; // keep the line continuous across the antimeridian
    while (lon - prevLon < -180) lon += 360;
    prevLon = lon;
    pts.push([Math.atan2(z, Math.sqrt(x * x + y * y)) / r, lon]);
  }
  return pts;
}

export function MapView({ aircraft, coverage, selectedId, selected, route, options, onRadarTime, onSelect, onViewChange }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<AircraftLayer | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const ringRef = useRef<L.Circle | null>(null);
  const routeRef = useRef<L.LayerGroup | null>(null);
  const weatherRef = useRef<WeatherRadar | null>(null);
  const radarCb = useRef(onRadarTime);
  radarCb.current = onRadarTime;
  const coverageRef = useRef(coverage);
  coverageRef.current = coverage;
  const [outsideCoverage, setOutsideCoverage] = useState(false);
  const callbacks = useRef({ onSelect, onViewChange });
  callbacks.current = { onSelect, onViewChange };

  useEffect(() => {
    const start = loadView();
    const map = L.map(containerRef.current!, {
      center: [start.lat, start.lng],
      zoom: start.zoom,
      minZoom: 3,
      maxZoom: 14,
      zoomControl: false,
      worldCopyJump: true,
      preferCanvas: true,
    });

    addBasemap(map);

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const layer = new AircraftLayer((id) => callbacks.current.onSelect(id)).addTo(map);
    layerRef.current = layer;
    mapRef.current = map;
    routeRef.current = L.layerGroup().addTo(map);
    weatherRef.current = new WeatherRadar(map, (t) => radarCb.current(t));

    const emitView = () => {
      callbacks.current.onViewChange(toBBox(map));
      const c = map.getCenter();
      localStorage.setItem(VIEW_KEY, JSON.stringify({ lat: c.lat, lng: c.lng, zoom: map.getZoom() }));
    };
    map.on('moveend', emitView);
    map.on('moveend', () => {
      const c = coverageRef.current;
      setOutsideCoverage(!!c && viewExceeds(map, c));
    });
    emitView();

    return () => {
      weatherRef.current?.disable();
      weatherRef.current = null;
      map.remove();
      routeRef.current = null;
      layerRef.current = null;
      mapRef.current = null;
      ringRef.current = null;
    };
  }, []);

  useEffect(() => layerRef.current?.setAircraft(aircraft), [aircraft]);
  useEffect(() => layerRef.current?.setSelected(selectedId), [selectedId]);
  useEffect(() => layerRef.current?.setLiveMotion(options.liveMotion), [options.liveMotion]);
  useEffect(() => layerRef.current?.setLabels(options.labels), [options.labels]);
  useEffect(() => {
    if (options.weather) void weatherRef.current?.enable();
    else weatherRef.current?.disable();
  }, [options.weather]);

  // Route lines for the selected flight: flown part faint, remaining part dashed.
  useEffect(() => {
    const group = routeRef.current;
    if (!group) return;
    group.clearLayers();
    if (!selected || !route) return;
    const here: L.LatLngTuple = [selected.lat, selected.lon];
    const from: L.LatLngTuple = [route.origin.lat, route.origin.lon];
    const to: L.LatLngTuple = [route.destination.lat, route.destination.lon];
    const style = { interactive: false, color: '#36e3c4', weight: 1.5 };
    L.polyline(greatCircle(from, here), { ...style, opacity: 0.3 }).addTo(group);
    L.polyline(greatCircle(here, to), { ...style, opacity: 0.75, dashArray: '2 6' }).addTo(group);
    for (const ap of [route.origin, route.destination]) {
      L.circleMarker([ap.lat, ap.lon], { radius: 4, color: '#36e3c4', weight: 1.5, fillColor: '#05080f', fillOpacity: 1 })
        .bindTooltip(`${ap.iata ?? ap.icao} · ${ap.city || ap.name}`, { permanent: true, direction: 'top', className: 'airport-label', offset: [0, -4] })
        .addTo(group);
    }
  }, [selected?.icao24, selected?.lat, selected?.lon, route]);

  // Dashed ring around the area the data covers, plus a hint when the view goes beyond it.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!coverage) {
      ringRef.current?.remove();
      ringRef.current = null;
      setOutsideCoverage(false);
      return;
    }
    const center: L.LatLngExpression = [coverage.lat, coverage.lon];
    const radius = coverage.radiusNm * NM_TO_M;
    if (ringRef.current) ringRef.current.setLatLng(center).setRadius(radius);
    else
      ringRef.current = L.circle(center, {
        radius,
        interactive: false,
        color: '#36e3c4',
        opacity: 0.55,
        weight: 1.5,
        dashArray: '6 8',
        fill: false,
      }).addTo(map);
    setOutsideCoverage(viewExceeds(map, coverage));
  }, [coverage]);

  return (
    <>
      <div ref={containerRef} className="map" role="application" aria-label="Live air traffic map" />
      {outsideCoverage && coverage && (
        <div className="coverage-hint glass" role="status">
          Showing traffic within {coverage.radiusNm} NM of the map centre · zoom in or pan to look elsewhere
        </div>
      )}
    </>
  );
}
