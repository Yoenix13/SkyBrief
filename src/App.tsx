import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapView, type MapFocus, type UserLocation } from './components/MapView';
import { AircraftPanel } from './components/AircraftPanel';
import { AirportPanel } from './components/AirportPanel';
import { PointPanel } from './components/PointPanel';
import { Hud } from './components/Hud';
import { Toolbar, useMapOptions } from './components/Toolbar';
import { SearchBox, type SearchPick } from './components/SearchBox';
import { WeatherLegend } from './components/WeatherLegend';
import { FilterMenu, useTrafficFilter } from './components/FilterMenu';
import { applyFilter } from './lib/filters';
import { recordTrails } from './map/trails';
import { Icon } from './components/icons';

// MapLibre + deck.gl are large: load them only when 3D is switched on.
const Map3D = lazy(() => import('./map3d/Map3D'));
import { useAircraftFeed } from './hooks/useAircraftFeed';
import { useGpsTrack } from './hooks/useGpsTrack';
import { useRoute } from './api/routes';
import { routeWithSchedule, useSchedule } from './api/schedule';
import { useFlightPath } from './api/track';
import type { Airport } from './data/airports';
import type { Aircraft, Selection } from './types';

export default function App() {
  const feed = useAircraftFeed();
  const [filter, setFilter] = useTrafficFilter();
  const [view3d, setView3d] = useState(false);
  const shown = useMemo(() => applyFilter(feed.aircraft, filter), [feed.aircraft, filter]);
  // Trails are recorded for every aircraft, filtered or not.
  useEffect(() => recordTrails(feed.aircraft), [feed.aircraft]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
  const [locating, setLocating] = useState<'idle' | 'busy' | 'error'>('idle');
  const selectedId = selection?.kind === 'aircraft' ? selection.id : null;
  const gps = useGpsTrack();

  // Remember the last known state of the selection so the panel survives the aircraft
  // briefly dropping out of the feed (coverage gaps are common at low altitude).
  const lastKnown = useRef<Aircraft | null>(null);
  const live = useMemo(
    () => (selectedId ? (feed.aircraft.find((a) => a.icao24 === selectedId) ?? null) : null),
    [feed.aircraft, selectedId],
  );
  if (live) lastKnown.current = live;
  const selected = selectedId && lastKnown.current?.icao24 === selectedId ? lastKnown.current : null;

  const close = useCallback(() => setSelection(null), []);
  const usualRoute = useRoute(selected?.callsign ?? null);
  const schedule = useSchedule(selected?.callsign ?? null);
  useFlightPath(selectedId);
  // However far out the map zooms, keep loading the area around the selected flight.
  const pinLat = selected ? Math.round(selected.lat * 10) / 10 : null;
  const pinLon = selected ? Math.round(selected.lon * 10) / 10 : null;
  const setPin = feed.setPin;
  useEffect(() => setPin?.(pinLat == null || pinLon == null ? null : { lat: pinLat, lon: pinLon }), [setPin, pinLat, pinLon]);
  const route = useMemo(() => routeWithSchedule(usualRoute, schedule), [usualRoute, schedule]);
  const { options, toggle, set } = useMapOptions();

  const flyTo = useCallback((lat: number, lon: number, zoom: number) => {
    setFocus((f) => ({ lat, lon, zoom, seq: (f?.seq ?? 0) + 1 }));
  }, []);

  const selectAircraft = useCallback((id: string) => setSelection({ kind: 'aircraft', id }), []);
  const selectAirport = useCallback(
    (airport: Airport) => {
      setSelection({ kind: 'airport', airport });
      flyTo(airport.lat, airport.lon, airport.type <= 1 ? 10 : 12);
    },
    [flyTo],
  );

  const onSearch = useCallback(
    (p: SearchPick) => {
      if (p.kind === 'aircraft') {
        setSelection({ kind: 'aircraft', id: p.aircraft.icao24 });
        flyTo(p.aircraft.lat, p.aircraft.lon, 9);
      } else if (p.kind === 'airport') selectAirport(p.airport);
      else {
        const { lat, lon, name } = p.place;
        setSelection({ kind: 'point', lat, lon, source: 'search', name });
        flyTo(lat, lon, 10);
      }
    },
    [flyTo, selectAirport],
  );

  const locate = useCallback(() => {
    if (!('geolocation' in navigator)) return setLocating('error');
    setLocating('busy');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lon, accuracy } = pos.coords;
        setUserLocation({ lat, lon, accuracyM: accuracy });
        setSelection({ kind: 'point', lat, lon, source: 'gps' });
        flyTo(lat, lon, 9);
        setLocating('idle');
      },
      () => setLocating('error'),
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 },
    );
  }, [flyTo]);

  return (
    <div className="app">
      {view3d ? (
        <Suspense fallback={<div className="map map3d map3d--loading">Loading 3D…</div>}>
          <Map3D
            aircraft={shown}
            selectedId={selectedId}
            focus={focus}
            onPick={(id) => setSelection(id ? { kind: 'aircraft', id } : null)}
            onViewChange={feed.setView}
          />
        </Suspense>
      ) : (
      <MapView
        aircraft={shown}
        coverage={feed.coverage}
        selection={selection}
        selected={selected}
        route={route.status === 'done' ? route.route : null}
        options={options}
        focus={focus}
        userLocation={gps.state === 'off' ? userLocation : null}
        gps={gps.state === 'off' ? null : gps}
        onStopGps={gps.stop}
        onPick={setSelection}
        onViewChange={feed.setView}
      />
      )}
      <Hud
        count={shown.length}
        total={feed.aircraft.length}
        status={feed.status}
        updatedAt={feed.updatedAt}
        nextAt={feed.nextAt}
        areas={feed.areas}
        complete={feed.coverage?.complete ?? true}
        error={feed.error}
      />
      <SearchBox aircraft={feed.aircraft} onPick={onSearch} />
      <Toolbar options={options} onToggle={toggle} onSet={set} onLocate={locate} locating={locating}>
        {!view3d && (
          <button
            className={`tool ${gps.state !== 'off' ? 'tool--on' : ''} ${gps.state === 'error' ? 'tool--error' : ''}`}
            aria-pressed={gps.state !== 'off'}
            title={
              gps.state !== 'off'
                ? 'Stop following my GPS position'
                : 'Taxi mode: follow my GPS position on the airport layout (taxiways, holding points, stands). Not for navigation.'
            }
            onClick={() => (gps.state === 'off' ? gps.start() : gps.stop())}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
              <path d="M12 3l6 16-6-3.5L6 19z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
            </svg>
            <span>Taxi</span>
          </button>
        )}
        <FilterMenu filter={filter} onChange={setFilter} shown={shown.length} total={feed.aircraft.length} />
        <button
          className={`tool ${view3d ? 'tool--on' : ''}`}
          aria-pressed={view3d}
          title={view3d ? 'Back to the flat map' : '3D view: aircraft at their real altitude over terrain'}
          onClick={() => setView3d((v) => !v)}
        >
          <Icon name="cube" size={18} />
          <span>3D</span>
        </button>
      </Toolbar>
      {!view3d && options.wx !== 'off' && (
        <WeatherLegend mode={options.wx} level={options.wxLevel} onLevel={(l) => set('wxLevel', l)} onClose={() => set('wx', 'off')} />
      )}
      {selected && (
        <AircraftPanel key={selected.icao24} aircraft={selected} route={route} schedule={schedule} live={!!live} onClose={close} />
      )}
      {selection?.kind === 'airport' && (
        <AirportPanel
          key={selection.airport.ident}
          airport={selection.airport}
          aircraft={feed.aircraft}
          onSelectAircraft={selectAircraft}
          onShowLayout={view3d ? undefined : () => flyTo(selection.airport.lat, selection.airport.lon, 15)}
          onClose={close}
        />
      )}
      {selection?.kind === 'point' && (
        <PointPanel
          key={`${selection.lat},${selection.lon}`}
          lat={selection.lat}
          lon={selection.lon}
          source={selection.source}
          name={selection.name}
          aircraft={feed.aircraft}
          onSelectAircraft={selectAircraft}
          onSelectAirport={selectAirport}
          onClose={close}
        />
      )}
    </div>
  );
}
