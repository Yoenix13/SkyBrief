import { useCallback, useMemo, useRef, useState } from 'react';
import { MapView } from './components/MapView';
import { AircraftPanel } from './components/AircraftPanel';
import { Hud } from './components/Hud';
import { Toolbar, useMapOptions } from './components/Toolbar';
import { useAircraftFeed } from './hooks/useAircraftFeed';
import { useRoute } from './api/routes';
import type { Aircraft } from './types';

export default function App() {
  const feed = useAircraftFeed();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Remember the last known state of the selection so the panel survives the aircraft
  // briefly dropping out of the feed (coverage gaps are common at low altitude).
  const lastKnown = useRef<Aircraft | null>(null);
  const live = useMemo(
    () => (selectedId ? (feed.aircraft.find((a) => a.icao24 === selectedId) ?? null) : null),
    [feed.aircraft, selectedId],
  );
  if (live) lastKnown.current = live;
  const selected = selectedId && lastKnown.current?.icao24 === selectedId ? lastKnown.current : null;

  const close = useCallback(() => setSelectedId(null), []);
  const route = useRoute(selected?.callsign ?? null);
  const { options, toggle } = useMapOptions();
  const [radarTime, setRadarTime] = useState<number | null>(null);

  return (
    <div className="app">
      <MapView
        aircraft={feed.aircraft}
        coverage={feed.coverage}
        selectedId={selectedId}
        selected={selected}
        route={route.status === 'done' ? route.route : null}
        options={options}
        onRadarTime={setRadarTime}
        onSelect={setSelectedId}
        onViewChange={feed.setView}
      />
      <Hud
        count={feed.aircraft.length}
        status={feed.status}
        updatedAt={feed.updatedAt}
        nextAt={feed.nextAt}
        error={feed.error}
      />
      <Toolbar options={options} onToggle={toggle} radarTime={radarTime} />
      {selected && (
        <AircraftPanel key={selected.icao24} aircraft={selected} route={route} live={!!live} onClose={close} />
      )}
    </div>
  );
}
