import { useEffect, useState } from 'react';

/**
 * Small reference tables (public/data, built by scripts/build-reference.mjs):
 *  - airlines: ICAO airline code → name, IATA code, radio callsign, country
 *  - ICAO 24-bit address blocks → country of registration
 */

export interface Airline {
  icao: string;
  name: string;
  iata: string;
  /** Radio telephony callsign, e.g. "SPEEDBIRD" for British Airways. */
  callsign: string;
  country: string;
}

const BASE = `${import.meta.env.BASE_URL}data/`;
let airlines: Record<string, [string, string, string, string]> = {};
let ranges: [number, number, string][] = [];
let ready = false;
const listeners = new Set<() => void>();

const loading = Promise.all([
  fetch(`${BASE}airlines.json`).then((r) => (r.ok ? r.json() : {})),
  fetch(`${BASE}icao-ranges.json`).then((r) => (r.ok ? r.json() : [])),
])
  .then(([a, r]) => {
    airlines = a;
    ranges = r;
  })
  .catch(() => {})
  .finally(() => {
    ready = true;
    listeners.forEach((l) => l());
  });

/** Re-render once the tables have loaded. */
export function useReference(): boolean {
  const [, bump] = useState(0);
  useEffect(() => {
    if (ready) return;
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    void loading;
    return () => void listeners.delete(l);
  }, []);
  return ready;
}

/** Airline flying a callsign like "BAW123" (three letters, then a digit). */
export function airlineForCallsign(callsign: string | null | undefined): Airline | null {
  const m = callsign?.match(/^([A-Z]{3})\d/);
  if (!m) return null;
  const a = airlines[m[1]];
  return a ? { icao: m[1], name: a[0], iata: a[1], callsign: a[2], country: a[3] } : null;
}

/** "BAW123" → "SPEEDBIRD 123", how the flight is called on the radio. */
export function radioCallsign(callsign: string | null | undefined): string | null {
  const al = airlineForCallsign(callsign);
  if (!al?.callsign || !callsign) return null;
  return `${al.callsign} ${callsign.slice(3)}`;
}

/** Country of registration from the aircraft's 24-bit ICAO address (hex). */
export function countryForAddress(hex: string): string | null {
  const v = parseInt(hex, 16);
  if (!Number.isFinite(v)) return null;
  // Blocks nest (e.g. Bermuda inside the UK's block): take the smallest one that matches.
  let best: string | null = null;
  let bestSize = Infinity;
  for (const [s, e, cc] of ranges) {
    if (v >= s && v <= e && e - s < bestSize) {
      best = cc;
      bestSize = e - s;
    }
  }
  return best;
}
