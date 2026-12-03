import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AircraftLayer } from '../map/AircraftLayer';
import { addBasemap } from '../map/basemap';
import type { Aircraft, BBox, Coverage } from '../types';

interface Props {
  aircraft: Aircraft[];
  /** Circle the data covers (adsb.lol), drawn as a ring; null = the whole view. */
  coverage: Coverage | null;
  selectedId: string | null;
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

export function MapView({ aircraft, coverage, selectedId, onSelect, onViewChange }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<AircraftLayer | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const ringRef = useRef<L.Circle | null>(null);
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
      map.remove();
      layerRef.current = null;
      mapRef.current = null;
      ringRef.current = null;
    };
  }, []);

  useEffect(() => layerRef.current?.setAircraft(aircraft), [aircraft]);
  useEffect(() => layerRef.current?.setSelected(selectedId), [selectedId]);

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
