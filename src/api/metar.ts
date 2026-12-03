/** Airport weather (METAR + TAF) via the /api/metar proxy to aviationweather.gov. */

const BASE = (import.meta.env.VITE_METAR_URL as string | undefined) ?? '/api/metar';

export type FlightCategory = 'VFR' | 'MVFR' | 'IFR' | 'LIFR';

export interface Metar {
  station: string;
  name: string;
  /** Unix seconds of the observation. */
  obsTime: number;
  raw: string;
  rawTaf: string | null;
  tempC: number | null;
  dewC: number | null;
  /** Degrees true, or null for variable. */
  windDir: number | null;
  windKt: number | null;
  gustKt: number | null;
  /** Statute miles; "10+" becomes 10. */
  visSm: number | null;
  qnhHpa: number | null;
  clouds: { cover: string; baseFt: number | null }[];
  weather: string | null;
  category: FlightCategory | null;
}

interface RawMetar {
  icaoId: string;
  name?: string;
  obsTime: number;
  rawOb: string;
  rawTaf?: string;
  temp?: number | null;
  dewp?: number | null;
  wdir?: number | string | null;
  wspd?: number | null;
  wgst?: number | null;
  visib?: number | string | null;
  altim?: number | null;
  clouds?: { cover: string; base: number | null }[];
  wxString?: string | null;
  fltCat?: string | null;
}

const cache = new Map<string, { at: number; value: Metar | null }>();
const TTL = 5 * 60_000;

function parse(m: RawMetar): Metar {
  // "10+" (US) and "6+" (converted from 9999, i.e. 10 km or more) both mean "good".
  const vis = typeof m.visib === 'string' ? (m.visib.endsWith('+') ? 10 : parseFloat(m.visib)) : m.visib;
  return {
    station: m.icaoId,
    name: m.name ?? '',
    obsTime: m.obsTime,
    raw: m.rawOb,
    rawTaf: m.rawTaf ?? null,
    tempC: m.temp ?? null,
    dewC: m.dewp ?? null,
    windDir: typeof m.wdir === 'number' ? m.wdir : null,
    windKt: m.wspd ?? null,
    gustKt: m.wgst ?? null,
    visSm: vis != null && Number.isFinite(vis) ? vis : null,
    qnhHpa: m.altim ?? null,
    clouds: (m.clouds ?? []).map((c) => ({ cover: c.cover, baseFt: c.base })),
    weather: m.wxString || null,
    category: (['VFR', 'MVFR', 'IFR', 'LIFR'] as const).find((c) => c === m.fltCat) ?? null,
  };
}

/** Latest METARs for up to 20 stations; stations without a report are left out of the map. */
export async function fetchMetars(ids: string[], signal?: AbortSignal): Promise<Map<string, Metar>> {
  const out = new Map<string, Metar>();
  const want = [...new Set(ids.map((i) => i.toUpperCase()).filter((i) => /^[A-Z0-9]{4}$/.test(i)))];
  const missing: string[] = [];
  for (const id of want) {
    const c = cache.get(id);
    if (c && Date.now() - c.at < TTL) {
      if (c.value) out.set(id, c.value);
    } else missing.push(id);
  }
  if (missing.length) {
    const res = await fetch(`${BASE}?ids=${missing.slice(0, 20).join(',')}`, { signal });
    if (!res.ok) throw new Error(`METAR request failed (${res.status})`);
    const list = (await res.json()) as RawMetar[];
    const latest = new Map<string, RawMetar>();
    for (const m of list) {
      const prev = latest.get(m.icaoId);
      if (!prev || m.obsTime > prev.obsTime) latest.set(m.icaoId, m);
    }
    for (const id of missing.slice(0, 20)) {
      const m = latest.get(id);
      const value = m ? parse(m) : null;
      cache.set(id, { at: Date.now(), value });
      if (value) out.set(id, value);
    }
  }
  return out;
}

export const CATEGORY_COLOR: Record<FlightCategory, string> = {
  VFR: '#3ddc84',
  MVFR: '#4cc3ff',
  IFR: '#ff5a6a',
  LIFR: '#e05cff',
};

export const CATEGORY_HINT: Record<FlightCategory, string> = {
  VFR: 'Visual: ceiling above 3,000 ft and visibility over 5 SM',
  MVFR: 'Marginal VFR: ceiling 1,000–3,000 ft or visibility 3–5 SM',
  IFR: 'Instrument: ceiling 500–1,000 ft or visibility 1–3 SM',
  LIFR: 'Low IFR: ceiling below 500 ft or visibility under 1 SM',
};

const COVER: Record<string, string> = {
  SKC: 'Clear',
  CLR: 'Clear',
  NSC: 'No significant cloud',
  NCD: 'No cloud detected',
  CAVOK: 'CAVOK',
  FEW: 'Few',
  SCT: 'Scattered',
  BKN: 'Broken',
  OVC: 'Overcast',
  OVX: 'Sky obscured',
  VV: 'Vertical visibility',
};

export function describeClouds(m: Metar): string | null {
  if (!m.clouds.length) return null;
  return m.clouds
    .map((c) => `${COVER[c.cover] ?? c.cover}${c.baseFt != null ? ` ${c.baseFt.toLocaleString('en-US')} ft` : ''}`)
    .join(', ');
}

/** Lowest broken / overcast layer, the ceiling pilots plan with. */
export function ceilingFt(m: Metar): number | null {
  const c = m.clouds.find((l) => ['BKN', 'OVC', 'OVX', 'VV'].includes(l.cover) && l.baseFt != null);
  return c?.baseFt ?? null;
}

// ---- worldwide summaries for the weather map ---------------------------------------------

/** One METAR station, summarised for the map. `cat`: 0 VFR, 1 MVFR, 2 IFR, 3 LIFR, −1 unknown. */
export interface Station {
  id: string;
  lat: number;
  lon: number;
  cat: number;
  wdir: number | null;
  wspd: number | null;
  gust: number | null;
  vis: number | null;
  temp: number | null;
  ceil: number | null;
  obs: number;
}

export interface Sigmet {
  hazard: string;
  qualifier: string | null;
  fir: string | null;
  /** Feet. */
  base: number | null;
  top: number | null;
  from: number;
  to: number;
  coords: [number, number][];
  raw: string;
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Weather reports unavailable (${res.status})`);
  return (await res.json()) as T;
}

/** Every METAR station in the world (about 5,000), from the last hour or so. */
export async function fetchStations(signal?: AbortSignal): Promise<Station[]> {
  type Row = [string, number, number, number, number | null, number | null, number | null, number | null, number | null, number | null, number];
  const rows = await getJson<Row[]>(`${BASE}?all=1`, signal);
  return rows.map(([id, lat, lon, cat, wdir, wspd, gust, vis, temp, ceil, obs]) => ({ id, lat, lon, cat, wdir, wspd, gust, vis, temp, ceil, obs }));
}

/** SIGMETs in force now (international and US). */
export function fetchSigmets(signal?: AbortSignal): Promise<Sigmet[]> {
  return getJson<Sigmet[]>(`${BASE}?sigmets=1`, signal);
}
