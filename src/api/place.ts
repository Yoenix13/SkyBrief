/**
 * Location services, all free, keyless and callable from the browser (CORS):
 *  - Open-Meteo forecast   weather now, winds aloft, sunrise / sunset, time zone
 *  - Open-Meteo geocoding  search cities and places by name
 *  - BigDataCloud          reverse geocoding (which city / country is this point in?)
 */

export interface PlaceWeather {
  timezone: string;
  utcOffsetSec: number;
  elevationM: number | null;
  tempC: number | null;
  dewC: number | null;
  humidity: number | null;
  pressureHpa: number | null;
  windDir: number | null;
  windKt: number | null;
  gustKt: number | null;
  visibilityM: number | null;
  cloudTotal: number | null;
  cloudLow: number | null;
  cloudMid: number | null;
  cloudHigh: number | null;
  weatherCode: number | null;
  precipMm: number | null;
  isDay: boolean | null;
  freezingLevelM: number | null;
  cape: number | null;
  /** Winds and temperature at standard pressure levels, low to high. */
  aloft: { level: string; altFt: number; dir: number | null; kt: number | null; tempC: number | null }[];
  sunrise: string | null; // local ISO time
  sunset: string | null;
}

const LEVELS = [
  { hpa: 850, level: '850 hPa', altFt: 5_000 },
  { hpa: 700, level: '700 hPa', altFt: 10_000 },
  { hpa: 500, level: '500 hPa', altFt: 18_000 },
  { hpa: 300, level: '300 hPa', altFt: 30_000 },
  { hpa: 250, level: '250 hPa', altFt: 34_000 },
];

const CURRENT = [
  'temperature_2m',
  'dew_point_2m',
  'relative_humidity_2m',
  'pressure_msl',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'visibility',
  'cloud_cover',
  'cloud_cover_low',
  'cloud_cover_mid',
  'cloud_cover_high',
  'weather_code',
  'precipitation',
  'is_day',
  'freezing_level_height',
  'cape',
];

const HOURLY = LEVELS.flatMap((l) => [`wind_speed_${l.hpa}hPa`, `wind_direction_${l.hpa}hPa`, `temperature_${l.hpa}hPa`]);

export async function fetchPlaceWeather(lat: number, lon: number, signal?: AbortSignal): Promise<PlaceWeather> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}` +
    `&current=${CURRENT.join(',')}&hourly=${HOURLY.join(',')}&forecast_hours=1` +
    `&daily=sunrise,sunset&forecast_days=1&timezone=auto&wind_speed_unit=kn`;
  const res = await fetch(url, { signal });
  const body = await res.json();
  if (!res.ok || body.error) throw new Error(body.reason ?? `Weather request failed (${res.status})`);
  const c = body.current ?? {};
  const h = body.hourly ?? {};
  const first = (k: string): number | null => (Array.isArray(h[k]) && h[k][0] != null ? h[k][0] : null);
  return {
    timezone: body.timezone,
    utcOffsetSec: body.utc_offset_seconds ?? 0,
    elevationM: body.elevation ?? null,
    tempC: c.temperature_2m ?? null,
    dewC: c.dew_point_2m ?? null,
    humidity: c.relative_humidity_2m ?? null,
    pressureHpa: c.pressure_msl ?? null,
    windDir: c.wind_direction_10m ?? null,
    windKt: c.wind_speed_10m ?? null,
    gustKt: c.wind_gusts_10m ?? null,
    visibilityM: c.visibility ?? null,
    cloudTotal: c.cloud_cover ?? null,
    cloudLow: c.cloud_cover_low ?? null,
    cloudMid: c.cloud_cover_mid ?? null,
    cloudHigh: c.cloud_cover_high ?? null,
    weatherCode: c.weather_code ?? null,
    precipMm: c.precipitation ?? null,
    isDay: c.is_day == null ? null : c.is_day === 1,
    freezingLevelM: c.freezing_level_height ?? null,
    cape: c.cape ?? null,
    aloft: LEVELS.map((l) => ({
      level: l.level,
      altFt: l.altFt,
      dir: first(`wind_direction_${l.hpa}hPa`),
      kt: first(`wind_speed_${l.hpa}hPa`),
      tempC: first(`temperature_${l.hpa}hPa`),
    })),
    sunrise: body.daily?.sunrise?.[0] ?? null,
    sunset: body.daily?.sunset?.[0] ?? null,
  };
}

/** WMO weather interpretation codes, as used by Open-Meteo. */
const WMO: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Freezing fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Dense drizzle',
  56: 'Freezing drizzle',
  57: 'Dense freezing drizzle',
  61: 'Light rain',
  63: 'Rain',
  65: 'Heavy rain',
  66: 'Freezing rain',
  67: 'Heavy freezing rain',
  71: 'Light snow',
  73: 'Snow',
  75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Rain showers',
  81: 'Heavy rain showers',
  82: 'Violent rain showers',
  85: 'Snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with hail',
  99: 'Severe thunderstorm with hail',
};
export const weatherText = (code: number | null) => (code == null ? null : (WMO[code] ?? `Code ${code}`));

export interface PlaceName {
  locality: string | null;
  region: string | null;
  country: string | null;
  countryCode: string | null;
  continent: string | null;
}

export async function reverseGeocode(lat: number, lon: number, signal?: AbortSignal): Promise<PlaceName> {
  const res = await fetch(
    `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&localityLanguage=en`,
    { signal },
  );
  if (!res.ok) throw new Error(`Place lookup failed (${res.status})`);
  const b = await res.json();
  return {
    locality: b.city || b.locality || null,
    region: b.principalSubdivision || null,
    country: b.countryName || null,
    countryCode: b.countryCode || null,
    continent: b.continent || null,
  };
}

export interface PlaceResult {
  name: string;
  detail: string;
  lat: number;
  lon: number;
  countryCode: string;
  population: number | null;
}

export async function searchPlaces(query: string, signal?: AbortSignal): Promise<PlaceResult[]> {
  const res = await fetch(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=6&language=en&format=json`,
    { signal },
  );
  if (!res.ok) return [];
  const b = await res.json();
  return (b.results ?? []).map(
    (r: { name: string; admin1?: string; country?: string; latitude: number; longitude: number; country_code?: string; population?: number }) => ({
      name: r.name,
      detail: [r.admin1, r.country].filter(Boolean).join(', '),
      lat: r.latitude,
      lon: r.longitude,
      countryCode: r.country_code ?? '',
      population: r.population ?? null,
    }),
  );
}

/** Local wall-clock time at a UTC offset, as HH:MM. */
export function localTime(utcOffsetSec: number, now = Date.now()): string {
  return new Date(now + utcOffsetSec * 1000).toISOString().slice(11, 16);
}

export function formatOffset(sec: number): string {
  const sign = sec >= 0 ? '+' : '−';
  const m = Math.abs(sec) / 60;
  return `UTC${sign}${Math.floor(m / 60)}${m % 60 ? `:${String(m % 60).padStart(2, '0')}` : ''}`;
}
