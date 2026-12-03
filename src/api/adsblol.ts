import type { Aircraft, BBox } from '../types';
import { RateLimitError, type FetchResult } from './opensky';

const BASE = (import.meta.env.VITE_ADSB_URL as string | undefined) ?? '/api/adsb';
export const MAX_RADIUS_NM = 250;

const FT_TO_M = 0.3048;
const KT_TO_MS = 0.514444;
const FPM_TO_MS = 0.00508;

/** The adsb.lol / readsb aircraft fields SkyBrief uses. Feet, knots and ft/min. */
interface AdsbAircraft {
  hex: string;
  flight?: string;
  r?: string; // registration
  t?: string; // ICAO type code
  lat?: number;
  lon?: number;
  alt_baro?: number | 'ground';
  alt_geom?: number;
  gs?: number;
  track?: number;
  true_heading?: number;
  baro_rate?: number;
  geom_rate?: number;
  squawk?: string;
  seen?: number;
  type?: string; // how the position was obtained, e.g. adsb_icao, mlat, tisb_icao
  category?: string;
  ias?: number;
  tas?: number;
  mach?: number;
  wd?: number;
  ws?: number;
  oat?: number;
  tat?: number;
  mag_heading?: number;
  nav_altitude_mcp?: number;
  nav_qnh?: number;
}

function positionSource(type: string | undefined): string | null {
  if (!type) return null;
  if (type.startsWith('adsb')) return 'ADS-B';
  if (type.startsWith('adsr')) return 'ADS-R';
  if (type.startsWith('tisb')) return 'TIS-B';
  if (type === 'mlat') return 'MLAT';
  if (type === 'mode_s') return 'Mode S';
  return type;
}

interface AdsbResponse {
  ac?: AdsbAircraft[];
  now: number; // ms
}

const toRad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in nautical miles. */
function distanceNm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const a =
    Math.sin(toRad(lat2 - lat1) / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.sqrt(a));
}

/** adsb.lol takes a point + radius, so query the circle around the box (capped at 250 NM). */
export async function fetchAdsb(box: BBox, signal?: AbortSignal): Promise<FetchResult> {
  const lat = (box.lamin + box.lamax) / 2;
  const lon = (box.lomin + box.lomax) / 2;
  const radius = Math.min(MAX_RADIUS_NM, Math.max(5, distanceNm(lat, lon, box.lamax, box.lomax)));

  const sep = BASE.includes('?') ? '&' : '?';
  const res = await fetch(`${BASE}${sep}lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}&radius=${Math.ceil(radius)}`, {
    signal,
  });
  if (res.status === 429) {
    const retry = Number(res.headers.get('x-rate-limit-retry-after-seconds'));
    throw new RateLimitError(Number.isFinite(retry) && retry > 0 ? retry : 60);
  }
  if (!res.ok) throw new Error(`adsb.lol request failed (${res.status})`);

  const body = (await res.json()) as AdsbResponse;
  const nowSec = body.now / 1000;
  const aircraft: Aircraft[] = [];
  for (const a of body.ac ?? []) {
    if (a.lat == null || a.lon == null) continue;
    const onGround = a.alt_baro === 'ground';
    const baro = typeof a.alt_baro === 'number' ? a.alt_baro * FT_TO_M : null;
    const rate = a.baro_rate ?? a.geom_rate;
    aircraft.push({
      icao24: a.hex.replace(/^~/, ''),
      callsign: a.flight?.trim() || null,
      originCountry: '',
      registration: a.r || null,
      typeCode: a.t || null,
      lat: a.lat,
      lon: a.lon,
      baroAltitude: baro,
      geoAltitude: a.alt_geom != null ? a.alt_geom * FT_TO_M : null,
      velocity: a.gs != null ? a.gs * KT_TO_MS : null,
      track: a.track ?? a.true_heading ?? null,
      verticalRate: rate != null ? rate * FPM_TO_MS : null,
      onGround,
      squawk: a.squawk ?? null,
      lastContact: nowSec - (a.seen ?? 0),
      dataSource: 'adsb.lol',
      positionSource: positionSource(a.type),
      details: {
        ias: a.ias,
        tas: a.tas,
        mach: a.mach,
        windDir: a.wd,
        windSpeed: a.ws,
        oat: a.oat,
        tat: a.tat,
        trueHeading: a.true_heading,
        magHeading: a.mag_heading,
        selectedAltitude: a.nav_altitude_mcp,
        qnh: a.nav_qnh,
        category: a.category,
      },
    });
  }
  return { time: Math.floor(nowSec), aircraft, coverage: { lat, lon, radiusNm: Math.ceil(radius) } };
}
