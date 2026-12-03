import { useEffect, useMemo, useRef, useState } from 'react';
import { AIRPORT_TYPE_LABEL, ensureSmall, searchAirports, type Airport } from '../data/airports';
import { airlineForCallsign } from '../data/reference';
import { AirlineLogo, Flag } from './badges';
import { searchPlaces, type PlaceResult } from '../api/place';
import type { Aircraft } from '../types';

/**
 * One box for everything: flights in view (callsign, registration, ICAO hex), airports
 * (ICAO, IATA, name, city) and any place on Earth. Press "/" to focus it.
 */

export type SearchPick =
  | { kind: 'aircraft'; aircraft: Aircraft }
  | { kind: 'airport'; airport: Airport }
  | { kind: 'place'; place: PlaceResult };

interface Props {
  aircraft: Aircraft[];
  onPick: (p: SearchPick) => void;
}

const nf = new Intl.NumberFormat('en-US', { notation: 'compact' });

export function SearchBox({ aircraft, onPick }: Props) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [places, setPlaces] = useState<PlaceResult[]>([]);
  const [smallReady, setSmallReady] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // "/" focuses the search, like many map apps.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Small airfields are only loaded for the map when zoomed in; load them for search on first use.
  useEffect(() => {
    if (open && !smallReady) void ensureSmall().then(() => setSmallReady(true), () => {});
  }, [open, smallReady]);

  // Places come from a web service: wait until typing pauses.
  useEffect(() => {
    const term = q.trim();
    if (term.length < 3) return setPlaces([]);
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      searchPlaces(term, ctrl.signal).then(setPlaces, () => {});
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  const results = useMemo<SearchPick[]>(() => {
    const term = q.trim().toUpperCase();
    if (term.length < 2) return [];
    const flights = aircraft
      .filter(
        (a) =>
          a.callsign?.toUpperCase().startsWith(term) ||
          a.registration?.toUpperCase().replace('-', '').startsWith(term.replace('-', '')) ||
          a.icao24.toUpperCase() === term,
      )
      .slice(0, 4)
      .map((a) => ({ kind: 'aircraft', aircraft: a }) as const);
    const airports = searchAirports(q, 6).map((a) => ({ kind: 'airport', airport: a }) as const);
    const placeHits = places.slice(0, 5).map((p) => ({ kind: 'place', place: p }) as const);
    return [...flights, ...airports, ...placeHits];
    // smallReady: re-run once small airfields are searchable
  }, [q, aircraft, places, smallReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setActive(0), [q]);

  const choose = (r: SearchPick) => {
    onPick(r);
    setOpen(false);
    setQ('');
    input.current?.blur();
  };

  return (
    <div className="search glass" role="search">
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden className="search__icon">
        <path d="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <input
        ref={input}
        value={q}
        placeholder="Search airport, city or flight"
        aria-label="Search airports, cities and flights"
        aria-expanded={open && results.length > 0}
        aria-controls="search-results"
        role="combobox"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setActive((i) => Math.min(results.length - 1, i + 1)));
          else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((i) => Math.max(0, i - 1)));
          else if (e.key === 'Enter' && results[active]) choose(results[active]);
          else if (e.key === 'Escape') (setQ(''), input.current?.blur());
        }}
      />
      <kbd className="search__kbd" aria-hidden>
        /
      </kbd>
      {open && results.length > 0 && (
        <ul className="search__results" id="search-results" role="listbox">
          {results.map((r, i) => (
            <li
              key={i}
              role="option"
              aria-selected={i === active}
              className={`search__item ${i === active ? 'search__item--active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(r);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <Row r={r} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Row({ r }: { r: SearchPick }) {
  if (r.kind === 'aircraft') {
    const a = r.aircraft;
    const al = airlineForCallsign(a.callsign);
    return (
      <>
        <span className="search__kind">
          {al ? <AirlineLogo iata={al.iata} icao={al.icao} name={al.name} size={26} /> : 'FLIGHT'}
        </span>
        <span className="search__main mono">{a.callsign ?? a.icao24.toUpperCase()}</span>
        <span className="search__sub">{[al?.name, a.registration, a.typeCode].filter(Boolean).join(' · ')}</span>
      </>
    );
  }
  if (r.kind === 'airport') {
    const a = r.airport;
    return (
      <>
        <span className="search__kind">{a.type <= 1 ? 'AIRPORT' : 'AIRFIELD'}</span>
        <span className="search__main">
          <b className="mono">{a.iata || a.icao}</b> {a.name}
        </span>
        <span className="search__sub">
          <Flag cc={a.country} /> {[a.city, AIRPORT_TYPE_LABEL[a.type]].filter(Boolean).join(' · ')}
        </span>
      </>
    );
  }
  const p = r.place;
  return (
    <>
      <span className="search__kind">PLACE</span>
      <span className="search__main">{p.name}</span>
      <span className="search__sub">
        <Flag cc={p.countryCode} /> {p.detail}
        {p.population ? ` · pop. ${nf.format(p.population)}` : ''}
      </span>
    </>
  );
}
