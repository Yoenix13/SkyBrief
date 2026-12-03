import type { Aircraft, BBox, Coverage } from '../types';

const BASE = (import.meta.env.VITE_OPENSKY_BASE as string | undefined) ?? '/api/opensky';

/** Raw OpenSky state vector: a positional array (see OpenSky REST docs). */
type StateVector = [
  icao24: string,
  callsign: string | null,
  originCountry: string,
  timePosition: number | null,
  lastContact: number,
  longitude: number | null,
  latitude: number | null,
  baroAltitude: number | null,
  onGround: boolean,
  velocity: number | null,
  trueTrack: number | null,
  verticalRate: number | null,
  sensors: number[] | null,
  geoAltitude: number | null,
  squawk: string | null,
  spi: boolean,
  positionSource: number,
];

interface StatesResponse {
  time: number;
  states: StateVector[] | null;
}

export class RateLimitError extends Error {
  constructor(public retryAfterSec: number) {
    super(`OpenSky rate limit — retry in ${retryAfterSec}s`);
  }
}

export interface FetchResult {
  time: number;
  aircraft: Aircraft[];
  /** Set when the source only covers a circle (adsb.lol); absent = the whole requested box. */
  coverage?: Coverage;
}

export async function fetchStates(bbox: BBox | null, signal?: AbortSignal): Promise<FetchResult> {
  const params = new URLSearchParams();
  if (bbox) {
    for (const [k, v] of Object.entries(bbox)) params.set(k, v.toFixed(2));
  }
  const qs = params.toString();
  const res = await fetch(`${BASE}/states/all${qs ? `?${qs}` : ''}`, { signal });

  if (res.status === 429) {
    const retry = Number(res.headers.get('x-rate-limit-retry-after-seconds'));
    throw new RateLimitError(Number.isFinite(retry) && retry > 0 ? retry : 60);
  }
  if (!res.ok) throw new Error(`OpenSky request failed (${res.status})`);

  const body = (await res.json()) as StatesResponse;
  return { time: body.time, aircraft: parseStates(body.states ?? []) };
}

const OPENSKY_POSITION_SOURCE: Record<number, string> = { 0: 'ADS-B', 1: 'ASTERIX', 2: 'MLAT', 3: 'FLARM' };

function parseStates(states: StateVector[]): Aircraft[] {
  const out: Aircraft[] = [];
  for (const s of states) {
    const lon = s[5];
    const lat = s[6];
    if (lat == null || lon == null) continue; // no position → can't plot it
    const callsign = s[1]?.trim();
    out.push({
      icao24: s[0],
      callsign: callsign || null,
      originCountry: s[2],
      lastContact: s[4],
      lon,
      lat,
      baroAltitude: s[7],
      onGround: s[8],
      velocity: s[9],
      track: s[10],
      verticalRate: s[11],
      geoAltitude: s[13],
      squawk: s[14],
      dataSource: 'OpenSky Network',
      positionSource: OPENSKY_POSITION_SOURCE[s[16]] ?? null,
    });
  }
  return out;
}
