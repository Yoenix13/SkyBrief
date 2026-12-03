import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AircraftLayer } from '../map/AircraftLayer';
import type { Aircraft, BBox } from '../types';

interface Props {
  aircraft: Aircraft[];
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
export function MapView({ aircraft, selectedId, onSelect, onViewChange }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<AircraftLayer | null>(null);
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

    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      subdomains: 'abcd',
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a> · Data <a href="https://opensky-network.org">OpenSky Network</a>',
    }).addTo(map);

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const layer = new AircraftLayer((id) => callbacks.current.onSelect(id)).addTo(map);
    layerRef.current = layer;

    const emitView = () => {
      callbacks.current.onViewChange(toBBox(map));
      const c = map.getCenter();
      localStorage.setItem(VIEW_KEY, JSON.stringify({ lat: c.lat, lng: c.lng, zoom: map.getZoom() }));
    };
    map.on('moveend', emitView);
    emitView();

    return () => {
      map.remove();
      layerRef.current = null;
    };
  }, []);

  useEffect(() => layerRef.current?.setAircraft(aircraft), [aircraft]);
  useEffect(() => layerRef.current?.setSelected(selectedId), [selectedId]);

  return <div ref={containerRef} className="map" role="application" aria-label="Live air traffic map" />;
}
