/**
 * Every airport in the world, from OurAirports (public domain), prepared by
 * scripts/build-airports.mjs into public/data:
 *  - airports.json        large + medium airports (~5,300), loaded at start
 *  - airports-small.json  small airfields and seaplane bases (~44,000), loaded when zoomed in
 *  - ap/<CC>.json         runways, frequencies and links, loaded per country on click
 */

export type AirportType = 0 | 1 | 2 | 3; // large, medium, small, seaplane base

export const AIRPORT_TYPE_LABEL = ['Large airport', 'Medium airport', 'Small airfield', 'Seaplane base'];

export interface Airport {
  ident: string;
  /** ICAO / GPS code; usually the same as ident. */
  icao: string;
  iata: string;
  name: string;
  lat: number;
  lon: number;
  elevFt: number | null;
  type: AirportType;
  country: string;
  city: string;
  scheduled: boolean;
}

export interface Runway {
  le: string;
  he: string;
  lengthFt: number | null;
  widthFt: number | null;
  surface: string;
  lighted: boolean;
  /** True heading of the "le" end, if known. */
  headingT: number | null;
}

export interface Frequency {
  type: string;
  description: string;
  mhz: number;
}

export interface AirportDetails {
  region?: string;
  wiki?: string;
  web?: string;
  runways: Runway[];
  frequencies: Frequency[];
}

export interface Country {
  code: string;
  name: string;
  continent: string;
  /** Number of large, medium, small airports and seaplane bases. */
  counts: [number, number, number, number];
}

type Row = [string, string, string, string, number, number, number | null, AirportType, string, string, 0 | 1];

const BASE = `${import.meta.env.BASE_URL}data/`;

const fromRow = (r: Row): Airport => ({
  ident: r[0],
  icao: r[1] || r[0],
  iata: r[2],
  name: r[3],
  lat: r[4],
  lon: r[5],
  elevFt: r[6],
  type: r[7],
  country: r[8],
  city: r[9],
  scheduled: r[10] === 1,
});

let majorPromise: Promise<{ airports: Airport[]; countries: Record<string, Country> }> | null = null;
let smallPromise: Promise<Airport[]> | null = null;
const detailsCache = new Map<string, Promise<Record<string, unknown>>>();

export function loadMajorAirports() {
  majorPromise ??= fetch(`${BASE}airports.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`airports.json: ${r.status}`);
      return r.json() as Promise<{ countries: Record<string, [string, string, number, number, number, number]>; rows: Row[] }>;
    })
    .then(({ countries, rows }) => ({
      airports: rows.map(fromRow),
      countries: Object.fromEntries(
        Object.entries(countries).map(([code, c]) => [
          code,
          { code, name: c[0], continent: c[1], counts: [c[2], c[3], c[4], c[5]] as Country['counts'] },
        ]),
      ),
    }))
    .catch((e) => {
      majorPromise = null; // allow a retry later
      throw e;
    });
  return majorPromise;
}

export function loadSmallAirports() {
  smallPromise ??= fetch(`${BASE}airports-small.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`airports-small.json: ${r.status}`);
      return r.json() as Promise<{ rows: Row[] }>;
    })
    .then(({ rows }) => rows.map(fromRow))
    .catch((e) => {
      smallPromise = null;
      throw e;
    });
  return smallPromise;
}

/** Already-loaded airports, without waiting (small ones only if they have been fetched). */
export const loaded = { major: [] as Airport[], small: [] as Airport[], countries: {} as Record<string, Country> };
void loadMajorAirports().then((d) => {
  loaded.major = d.airports;
  loaded.countries = d.countries;
}).catch(() => {});
export const ensureSmall = () =>
  loadSmallAirports().then((s) => {
    loaded.small = s;
    return s;
  });

export async function loadAirportDetails(ap: Airport): Promise<AirportDetails> {
  const cc = ap.country || 'XX';
  let p = detailsCache.get(cc);
  if (!p) {
    p = fetch(`${BASE}ap/${cc}.json`).then((r) => (r.ok ? r.json() : {}));
    detailsCache.set(cc, p);
  }
  const all = await p;
  const raw = (all[ap.ident] ?? {}) as {
    region?: string;
    wiki?: string;
    web?: string;
    rw?: [string, string, number | null, number | null, string, 0 | 1, number | null][];
    fq?: [string, string, number][];
  };
  return {
    region: raw.region,
    wiki: raw.wiki,
    web: raw.web,
    runways: (raw.rw ?? []).map((r) => ({
      le: r[0],
      he: r[1],
      lengthFt: r[2],
      widthFt: r[3],
      surface: r[4],
      lighted: r[5] === 1,
      headingT: r[6],
    })),
    frequencies: (raw.fq ?? []).map((f) => ({ type: f[0], description: f[1], mhz: f[2] })),
  };
}

export function findAirport(ident: string): Airport | null {
  return loaded.major.find((a) => a.ident === ident) ?? loaded.small.find((a) => a.ident === ident) ?? null;
}

// ---- geometry --------------------------------------------------------------------------

const toRad = (d: number) => (d * Math.PI) / 180;

export function distanceNm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const a =
    Math.sin(toRad(lat2 - lat1) / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial true bearing from point 1 to point 2, 0–360°. */
export function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const Δλ = toRad(lon2 - lon1);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export interface Nearby {
  airport: Airport;
  distNm: number;
  bearing: number;
}

/** Nearest airports to a point, from whatever is loaded. */
export function nearestAirports(lat: number, lon: number, count = 6, opts: { maxType?: AirportType } = {}): Nearby[] {
  const maxType = opts.maxType ?? 3;
  const pool = maxType >= 2 ? [...loaded.major, ...loaded.small] : loaded.major;
  // Cheap prefilter by degrees before the exact distance.
  const best: Nearby[] = [];
  let worst = Infinity;
  const cosLat = Math.cos(toRad(lat));
  for (const a of pool) {
    if (a.type > maxType) continue;
    const dLat = a.lat - lat;
    let dLon = Math.abs(a.lon - lon);
    if (dLon > 180) dLon = 360 - dLon;
    const approx = Math.sqrt(dLat * dLat + (dLon * cosLat) ** 2) * 60;
    if (best.length >= count && approx > worst * 1.05 + 1) continue;
    const d = distanceNm(lat, lon, a.lat, a.lon);
    if (best.length < count || d < worst) {
      best.push({ airport: a, distNm: d, bearing: bearing(lat, lon, a.lat, a.lon) });
      best.sort((x, y) => x.distNm - y.distNm);
      if (best.length > count) best.pop();
      worst = best[best.length - 1].distNm;
    }
  }
  return best;
}

// ---- search ----------------------------------------------------------------------------

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Airports matching a code (ICAO / IATA) or a word of the name / city, best first. */
export function searchAirports(query: string, limit = 8): Airport[] {
  const q = fold(query.trim());
  if (q.length < 2) return [];
  const Q = q.toUpperCase();
  const scored: { a: Airport; s: number }[] = [];
  for (const list of [loaded.major, loaded.small]) {
    for (const a of list) {
      let s = 0;
      if (a.iata === Q || a.icao === Q || a.ident === Q) s = 100;
      else if (q.length >= 3) {
        const name = fold(a.name);
        const city = fold(a.city);
        if (city === q) s = 60;
        else if (city.startsWith(q) || name.startsWith(q)) s = 40;
        else if (name.includes(q) || city.includes(q)) s = 20;
      }
      if (s) scored.push({ a, s: s + (3 - a.type) * 5 + (a.scheduled ? 3 : 0) });
    }
  }
  return scored
    .sort((x, y) => y.s - x.s)
    .slice(0, limit)
    .map((x) => x.a);
}

/** Flag emoji from a two-letter country code. */
export function flag(cc: string): string {
  if (!/^[A-Z]{2}$/.test(cc)) return '';
  return String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

// ---- runway geometry (for drawing) -----------------------------------------------------

export interface RunwayGeometry {
  /** [lat1, lon1, lat2, lon2, widthFt, kind] per runway; kind 0 paved, 1 unpaved, 2 water, +4 estimated. */
  r: number[];
  /** "09L/27R": designators of the first and second end. */
  id: string[];
}

let runwaysPromise: Promise<RunwayGeometry> | null = null;
export function loadRunwayGeometry() {
  runwaysPromise ??= fetch(`${BASE}runways.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`runways.json: ${r.status}`);
      return r.json() as Promise<RunwayGeometry>;
    })
    .catch((e) => {
      runwaysPromise = null;
      throw e;
    });
  return runwaysPromise;
}
