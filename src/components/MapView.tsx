import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AircraftLayer } from '../map/AircraftLayer';
import { AirportLayer } from '../map/AirportLayer';
import { AirportLayoutLayer, type GroundPosition } from '../map/AirportLayoutLayer';
import type { GpsFix, GpsState } from '../hooks/useGpsTrack';
import { TaxiCard } from './TaxiCard';
import { OwnshipLayer } from '../map/OwnshipLayer';
import { DayNight } from '../map/terminator';
import { addBasemap } from '../map/basemap';
import { WeatherLayer } from '../map/WeatherLayer';
import { FirLayer } from '../map/FirLayer';
import { firAt, loadFirs } from '../data/firs';
import { ensureSmall, loadMajorAirports, loadRunwayGeometry, type Airport } from '../data/airports';
import type { Route } from '../api/routes';
import type { MapOptions } from './Toolbar';
import { MapInfo } from './MapInfo';
import type { Aircraft, BBox, CoverageInfo, Selection } from '../types';

/** A request to move the map; `seq` changes for every request, even to the same place. */
export interface MapFocus {
  lat: number;
  lon: number;
  zoom: number;
  seq: number;
}

export interface UserLocation {
  lat: number;
  lon: number;
  accuracyM: number;
}

interface Props {
  aircraft: Aircraft[];
  /** Which part of the view has live data; null = the whole view (box-based sources). */
  coverage: CoverageInfo | null;
  selection: Selection | null;
  /** The selected aircraft and its route, for the route lines. */
  selected: Aircraft | null;
  route: Route | null;
  options: MapOptions;
  focus: MapFocus | null;
  userLocation: UserLocation | null;
  /** Live GPS own-ship (taxi mode), if switched on. */
  gps: { state: GpsState; fix: GpsFix | null; error: string | null } | null;
  onStopGps: () => void;
  /** A click on an aircraft, an airport, or anywhere else (a point briefing). */
  onPick: (s: Selection) => void;
  onViewChange: (view: BBox) => void;
}

const SMALL_AIRPORTS_ZOOM = 8;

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

export function MapView({
  aircraft,
  coverage,
  selection,
  selected,
  route,
  options,
  focus,
  userLocation,
  gps,
  onStopGps,
  onPick,
  onViewChange,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<AircraftLayer | null>(null);
  const airportLayerRef = useRef<AirportLayer | null>(null);
  const dayNightRef = useRef<DayNight | null>(null);
  const markerRef = useRef<L.LayerGroup | null>(null);
  const meRef = useRef<L.LayerGroup | null>(null);
  const layoutRef = useRef<AirportLayoutLayer | null>(null);
  const ownRef = useRef<OwnshipLayer | null>(null);
  const followRef = useRef(true);
  const [following, setFollowing] = useState(true);
  const [ground, setGround] = useState<GroundPosition | null>(null);
  const [map, setMap] = useState<L.Map | null>(null);
  const [zoom, setZoom] = useState(0);
  const airportsOn = useRef(options.airports);
  airportsOn.current = options.airports;
  const mapRef = useRef<L.Map | null>(null);
  const routeRef = useRef<L.LayerGroup | null>(null);
  const weatherRef = useRef<WeatherLayer | null>(null);
  const firRef = useRef<FirLayer | null>(null);
  const basemapRef = useRef<((k: MapOptions['basemap']) => void) | null>(null);
  const callbacks = useRef({ onPick, onViewChange });
  callbacks.current = { onPick, onViewChange };

  useEffect(() => {
    const start = loadView();
    const map = L.map(containerRef.current!, {
      center: [start.lat, start.lng],
      zoom: start.zoom,
      minZoom: 3,
      maxZoom: 19, // close enough to see taxiways and stands (airport layout from zoom 13)
      zoomControl: false,
      worldCopyJump: true,
      preferCanvas: true,
    });

    basemapRef.current = addBasemap(map);

    const airports = new AirportLayer();
    airportLayerRef.current = airports;
    const layout = new AirportLayoutLayer().addTo(map);
    layoutRef.current = layout;
    airports.hideRunways = () => layout.detailed;
    layout.onChange = () => airports.redraw();
    // Dragging the map stops following the GPS position (the card offers to re-centre).
    map.on('dragstart', () => {
      followRef.current = false;
      setFollowing(false);
    });
    const layer = new AircraftLayer().addTo(map);
    layerRef.current = layer;
    mapRef.current = map;
    routeRef.current = L.layerGroup().addTo(map);
    markerRef.current = L.layerGroup().addTo(map);
    meRef.current = L.layerGroup().addTo(map);
    const weather = new WeatherLayer(map);
    weatherRef.current = weather;
    firRef.current = new FirLayer(map);
    dayNightRef.current = new DayNight(map);

    // Airports: the big ones at once, small airfields the first time you zoom in close.
    let major: Airport[] = [];
    let smallLoaded = false;
    loadMajorAirports()
      .then((d) => {
        major = d.airports;
        if (!smallLoaded) airports.setAirports(major);
        layout.refresh(); // airports known now: load the layout if already zoomed in on one
      })
      .catch(() => {});
    const maybeLoadSmall = () => {
      if (smallLoaded || !airportsOn.current || map.getZoom() < SMALL_AIRPORTS_ZOOM) return;
      smallLoaded = true;
      void Promise.all([loadMajorAirports(), ensureSmall()])
        .then(([m, small]) => {
          airports.setAirports([...m.airports, ...small]);
          layout.refresh();
        })
        .catch(() => (smallLoaded = false));
    };
    map.on('zoomend', maybeLoadSmall);
    let runwaysLoaded = false;
    const maybeLoadRunways = () => {
      if (runwaysLoaded || !airportsOn.current || map.getZoom() < 9) return;
      runwaysLoaded = true;
      loadRunwayGeometry()
        .then((g) => airports.setRunways(g))
        .catch(() => (runwaysLoaded = false));
    };
    map.on('zoomend', maybeLoadRunways);
    map.on('zoomend', () => setZoom(map.getZoom()));
    setZoom(map.getZoom());

    // One place decides what a click means: aircraft first, then airport, else the point itself.
    map.on('click', (e: L.LeafletMouseEvent) => {
      const id = layer.pick(e.containerPoint);
      if (id) return callbacks.current.onPick({ kind: 'aircraft', id });
      const ap = airportsOn.current ? airports.hitTest(e.containerPoint) : null;
      if (ap) return callbacks.current.onPick({ kind: 'airport', airport: ap });
      const ll = e.latlng.wrap();
      callbacks.current.onPick({ kind: 'point', lat: ll.lat, lon: ll.lng, source: 'map' });
    });
    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      const ap = airportsOn.current && !layer.hovering ? airports.hitTest(e.containerPoint) : null;
      airports.setHover(ap);
      map.getContainer().style.cursor = layer.hovering || ap ? 'pointer' : '';
      weather.hover(e.containerPoint, e.latlng.wrap());
    });
    map.on('mouseout', () => {
      airports.setHover(null);
      weather.clearHover();
    });
    setMap(map);

    const emitView = () => {
      callbacks.current.onViewChange(toBBox(map));
      const c = map.getCenter();
      localStorage.setItem(VIEW_KEY, JSON.stringify({ lat: c.lat, lng: c.lng, zoom: map.getZoom() }));
    };
    map.on('moveend', emitView);
    emitView();

    return () => {
      firRef.current?.destroy();
      firRef.current = null;
      weatherRef.current?.destroy();
      weatherRef.current = null;
      basemapRef.current = null;
      dayNightRef.current?.disable();
      dayNightRef.current = null;
      airportLayerRef.current = null;
      layoutRef.current = null;
      ownRef.current = null;
      setMap(null);
      map.remove();
      routeRef.current = null;
      layerRef.current = null;
      mapRef.current = null;
    };
  }, []);

  const selectedId = selection?.kind === 'aircraft' ? selection.id : null;
  const selectedAirport = selection?.kind === 'airport' ? selection.airport.ident : null;
  useEffect(() => layerRef.current?.setAircraft(aircraft), [aircraft]);
  useEffect(() => layerRef.current?.setSelected(selectedId), [selectedId]);
  useEffect(() => airportLayerRef.current?.setSelected(selectedAirport), [selectedAirport]);
  useEffect(() => {
    const m = mapRef.current;
    const l = airportLayerRef.current;
    if (!m || !l) return;
    if (options.airports) {
      l.addTo(m);
      m.fire('zoomend'); // load small airfields if already zoomed in
    } else l.remove();
  }, [options.airports]);
  useEffect(() => {
    if (options.dayNight) dayNightRef.current?.enable();
    else dayNightRef.current?.disable();
  }, [options.dayNight]);

  // Fly to a searched place, an airport, or the user's location.
  useEffect(() => {
    if (!focus) return;
    mapRef.current?.flyTo([focus.lat, focus.lon], focus.zoom, { duration: 1.2 });
  }, [focus]);

  // Pin for a point briefing.
  const pointKey = selection?.kind === 'point' ? `${selection.lat},${selection.lon}` : null;
  useEffect(() => {
    const g = markerRef.current;
    if (!g) return;
    g.clearLayers();
    if (selection?.kind !== 'point' || selection.source === 'gps') return;
    L.marker([selection.lat, selection.lon], {
      interactive: false,
      keyboard: false,
      icon: L.divIcon({ className: 'pin', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
    }).addTo(g);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointKey]);

  // "You are here": pulsing dot plus the accuracy circle.
  useEffect(() => {
    const g = meRef.current;
    if (!g) return;
    g.clearLayers();
    if (!userLocation) return;
    const ll: L.LatLngTuple = [userLocation.lat, userLocation.lon];
    if (userLocation.accuracyM < 20_000)
      L.circle(ll, { radius: userLocation.accuracyM, interactive: false, color: '#4cc3ff', weight: 1, opacity: 0.5, fillOpacity: 0.08 }).addTo(g);
    L.marker(ll, {
      interactive: false,
      keyboard: false,
      icon: L.divIcon({ className: 'me', html: '<span></span>', iconSize: [16, 16], iconAnchor: [8, 8] }),
    }).addTo(g);
  }, [userLocation]);
  // GPS own-ship: an arrow pointing along the track (a dot while standing still), the
  // accuracy circle, and the map following it until the user drags the map.
  const fix = gps?.fix ?? null;
  const gpsOn = !!gps && gps.state !== 'off';
  useEffect(() => {
    followRef.current = true;
    setFollowing(true);
  }, [gpsOn]);
  const firstFix = useRef(true);
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    if (!fix) {
      ownRef.current?.remove();
      ownRef.current = null;
      firstFix.current = true;
      setGround(null);
      return;
    }
    const ll: L.LatLngTuple = [fix.lat, fix.lon];
    ownRef.current ??= new OwnshipLayer().addTo(m);
    ownRef.current.set(fix.lat, fix.lon, fix.accuracyM, fix.trackDeg);
    if (firstFix.current) {
      firstFix.current = false;
      m.setView(ll, Math.max(m.getZoom(), 16));
    } else if (followRef.current) m.panTo(ll, { animate: true, duration: 0.5 });
    setGround(layoutRef.current?.describe(fix.lat, fix.lon, fix.trackDeg) ?? null);
  }, [fix]);

  useEffect(() => layerRef.current?.setLiveMotion(options.liveMotion), [options.liveMotion]);
  useEffect(() => layerRef.current?.setLabels(options.labels), [options.labels]);
  useEffect(() => layerRef.current?.setTrails(options.trails), [options.trails]);
  useEffect(() => weatherRef.current?.setMode(options.wx, options.wxLevel), [options.wx, options.wxLevel]);
  useEffect(() => basemapRef.current?.(options.basemap), [options.basemap]);
  useEffect(() => {
    if (options.firs) void firRef.current?.enable();
    else firRef.current?.disable();
  }, [options.firs]);
  // Highlight the FIR of whatever is selected (checked again as the aircraft moves).
  const focusLat = selected?.lat ?? (selection?.kind === 'airport' ? selection.airport.lat : selection?.kind === 'point' ? selection.lat : null);
  const focusLon = selected?.lon ?? (selection?.kind === 'airport' ? selection.airport.lon : selection?.kind === 'point' ? selection.lon : null);
  const focusKey = focusLat == null ? null : `${focusLat.toFixed(2)},${focusLon!.toFixed(2)}`;
  useEffect(() => {
    if (!options.firs) return;
    if (focusLat == null || focusLon == null) return firRef.current?.setHighlight(null);
    void loadFirs().then(() => firRef.current?.setHighlight(firAt(focusLat, focusLon)), () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, options.firs]);

  // Route lines for the selected flight, in neutral white so that colour always means data
  // (the trail): flown part faint, remaining part dashed.
  useEffect(() => {
    const group = routeRef.current;
    if (!group) return;
    group.clearLayers();
    if (!selected || !route) return;
    const here: L.LatLngTuple = [selected.lat, selected.lon];
    const from: L.LatLngTuple = [route.origin.lat, route.origin.lon];
    const to: L.LatLngTuple = [route.destination.lat, route.destination.lon];
    const style = { interactive: false, color: '#e8eef8', weight: 1.5 };
    L.polyline(greatCircle(from, here), { ...style, opacity: 0.22 }).addTo(group);
    L.polyline(greatCircle(here, to), { ...style, opacity: 0.6, dashArray: '2 6' }).addTo(group);
    for (const ap of [route.origin, route.destination]) {
      L.circleMarker([ap.lat, ap.lon], { radius: 4, color: '#e8eef8', weight: 1.5, fillColor: '#05080f', fillOpacity: 1 })
        .bindTooltip(`${ap.iata ?? ap.icao} · ${ap.city || ap.name}`, { permanent: true, direction: 'top', className: 'airport-label', offset: [0, -4] })
        .addTo(group);
    }
  }, [selected?.icao24, selected?.lat, selected?.lon, route]);

  return (
    <>
      <div ref={containerRef} className="map" role="application" aria-label="Live air traffic map" />
      {map && <MapInfo map={map} zoom={zoom} />}
      {gps && gps.state !== 'off' && (
        <TaxiCard
          state={gps.state}
          fix={fix}
          error={gps.error}
          ground={ground}
          following={following}
          onRecentre={() => {
            followRef.current = true;
            setFollowing(true);
            if (fix) mapRef.current?.setView([fix.lat, fix.lon], Math.max(mapRef.current.getZoom(), 16));
          }}
          onStop={onStopGps}
        />
      )}
      {coverage && !coverage.complete && (
        <div className="coverage-hint glass" role="status">
          Zoomed out too far to load every flight at once: showing the busiest areas · zoom in to see all
        </div>
      )}
    </>
  );
}
