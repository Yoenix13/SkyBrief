import { useEffect, useState } from 'react';

/**
 * Departure / destination lookup by callsign, from adsbdb.com (free, no key, allows browsers).
 *
 * The route is the one usually flown under that callsign, not a filed flight plan, so it can
 * be wrong for charters, diversions or reused callsigns. The UI says so.
 */

export interface Airport {
  icao: string;
  iata: string | null;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
}

export interface Route {
  airline: string | null;
  origin: Airport;
  destination: Airport;
  /** 'schedule': today's flight from the airline schedule (AirLabs); otherwise the usual route. */
  source?: 'schedule';
}

interface AdsbdbAirport {
  icao_code: string;
  iata_code: string | null;
  name: string;
  municipality: string;
  country_name: string;
  latitude: number;
  longitude: number;
}

interface AdsbdbResponse {
  response:
    | {
        flightroute?: {
          airline?: { name?: string } | null;
          origin: AdsbdbAirport;
          destination: AdsbdbAirport;
        };
      }
    | string;
}

const airport = (a: AdsbdbAirport): Airport => ({
  icao: a.icao_code,
  iata: a.iata_code || null,
  name: a.name,
  city: a.municipality,
  country: a.country_name,
  lat: a.latitude,
  lon: a.longitude,
});

// One request per callsign per page load: routes don't change mid-flight.
const cache = new Map<string, Promise<Route | null>>();

export function lookupRoute(callsign: string): Promise<Route | null> {
  const key = callsign.trim().toUpperCase();
  let p = cache.get(key);
  if (!p) {
    p = fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(key)}`)
      .then((r) => (r.ok ? (r.json() as Promise<AdsbdbResponse>) : null))
      .then((body) => {
        const fr = body && typeof body.response === 'object' ? body.response.flightroute : undefined;
        return fr ? { airline: fr.airline?.name ?? null, origin: airport(fr.origin), destination: airport(fr.destination) } : null;
      })
      .catch(() => {
        cache.delete(key); // network error: allow a retry later
        return null;
      });
    cache.set(key, p);
  }
  return p;
}

export type RouteState = { status: 'none' } | { status: 'loading' } | { status: 'done'; route: Route | null };

export function useRoute(callsign: string | null): RouteState {
  const [state, setState] = useState<RouteState>({ status: callsign ? 'loading' : 'none' });
  useEffect(() => {
    if (!callsign) {
      setState({ status: 'none' });
      return;
    }
    let alive = true;
    setState({ status: 'loading' });
    lookupRoute(callsign).then((route) => alive && setState({ status: 'done', route }));
    return () => {
      alive = false;
    };
  }, [callsign]);
  return state;
}

/** Great-circle distance in nautical miles. */
export function distanceNm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.sqrt(a));
}
