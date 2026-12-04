import { useEffect, useState } from 'react';
import { findAirport, loaded } from '../data/airports';
import type { Route, RouteState } from './routes';

/**
 * Flight schedule (times, delays, gates) from the /api/schedule proxy (AirLabs). Asked only for
 * airline callsigns, once per callsign per 15 minutes, and not at all once the server says it
 * has no key or has run out of requests.
 */

/** One end of the flight. Times are Unix seconds (UTC); delays in minutes. Same shape as api/schedule.ts. */
export interface Leg {
  icao: string | null;
  iata: string | null;
  terminal: string | null;
  gate: string | null;
  baggage?: string | null;
  scheduled: number | null;
  estimated: number | null;
  actual: number | null;
  scheduledLocal: string | null;
  delay: number | null;
}

export interface Schedule {
  flight: string;
  flightIata: string | null;
  status: string | null;
  dep: Leg;
  arr: Leg;
  delayed: number | null;
  updated: number;
}

const FLIGHT = /^[A-Z]{3}[0-9]{1,4}[A-Z]{0,2}$/;
const TTL = 15 * 60_000;
const URL_BASE = import.meta.env.VITE_SCHEDULE_URL ?? '/api/schedule';

const cache = new Map<string, { at: number; p: Promise<Schedule | null> }>();
/** Set when the service is not configured or out of quota: stop asking this session. */
let off = false;

export function lookupSchedule(callsign: string): Promise<Schedule | null> {
  const key = callsign.trim().toUpperCase();
  if (off || !FLIGHT.test(key)) return Promise.resolve(null);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.p;
  const p = fetch(`${URL_BASE}?flight=${key}`)
    .then(async (r) => {
      if (r.ok) return (await r.json()) as Schedule;
      if (r.status === 503 || r.status === 429) off = true;
      return null;
    })
    .catch(() => {
      cache.delete(key);
      return null;
    });
  cache.set(key, { at: Date.now(), p });
  return p;
}

export type ScheduleState = { status: 'none' | 'loading' } | { status: 'done'; schedule: Schedule | null };

export function useSchedule(callsign: string | null): ScheduleState {
  const [state, setState] = useState<ScheduleState>({ status: 'none' });
  useEffect(() => {
    const key = callsign?.trim().toUpperCase() ?? '';
    if (!FLIGHT.test(key) || off) {
      setState({ status: 'none' });
      return;
    }
    let alive = true;
    setState({ status: 'loading' });
    void lookupSchedule(key).then((schedule) => alive && setState({ status: 'done', schedule }));
    return () => {
      alive = false;
    };
  }, [callsign]);
  return state;
}

function airportOf(code: string | null): Route['origin'] | null {
  if (!code) return null;
  const a = findAirport(code) ?? loaded.major.find((x) => x.icao === code) ?? null;
  return a ? { icao: a.icao || a.ident, iata: a.iata || null, name: a.name, city: a.city, country: a.country, lat: a.lat, lon: a.lon } : null;
}

/**
 * The route to show: today's departure and arrival from the airline schedule when known (it
 * beats the "usual route" for charters, diversions and reused callsigns), else the usual route.
 */
export function routeWithSchedule(route: RouteState, schedule: ScheduleState): RouteState {
  const s = schedule.status === 'done' ? schedule.schedule : null;
  const origin = airportOf(s?.dep.icao ?? null);
  const destination = airportOf(s?.arr.icao ?? null);
  if (!origin || !destination) return route;
  const airline = route.status === 'done' ? (route.route?.airline ?? null) : null;
  return { status: 'done', route: { airline, origin, destination, source: 'schedule' } };
}
