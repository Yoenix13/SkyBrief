/**
 * GET /api/layout?lat=36.362&lon=120.088  — the ground layout of the airport at a point, from
 * OpenStreetMap (via the Overpass API): runways, taxiways and their names, aprons, terminals,
 * hangars, gates and stands, and holding points.
 *
 * The area is a fixed box around the point (rounded to ~100 m, so nearby requests share a
 * cache entry). The answer is reduced to a compact form and cached here and by Vercel's CDN for
 * a week: airport layouts change rarely and Overpass is a free, shared service.
 *
 * Map data © OpenStreetMap contributors, ODbL. Not for navigation.
 *
 * Kept self-contained (no local imports) so the Vercel builder needs no module resolution.
 */

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const CACHE_S = 7 * 24 * 3600;
/** Half-size of the box, in degrees of latitude (≈ 7 km): covers the biggest airports. */
const HALF_LAT = 0.065;

const LINES = 'runway|taxiway|taxilane|holding_position|stopway';
const AREAS = 'apron|terminal|hangar|helipad|runway|taxiway';
const POINTS = 'gate|parking_position|holding_position|windsock|helipad';

export type LayoutKind =
  | 'runway'
  | 'taxiway'
  | 'taxilane'
  | 'holding_position'
  | 'stopway'
  | 'apron'
  | 'terminal'
  | 'hangar'
  | 'helipad'
  | 'gate'
  | 'parking_position'
  | 'windsock';

/** Coordinates are flat [lat, lon, lat, lon, …] rounded to ~0.1 m. */
export interface LayoutLine {
  k: LayoutKind;
  ref?: string;
  name?: string;
  /** Width in metres, if mapped. */
  w?: number;
  c: number[];
}
export interface LayoutArea {
  k: LayoutKind;
  ref?: string;
  name?: string;
  /** Outer rings, then inner rings (holes) are drawn with even-odd fill. */
  rings: number[][];
}
export interface LayoutPoint {
  k: LayoutKind;
  ref?: string;
  name?: string;
  lat: number;
  lon: number;
}
export interface Layout {
  lat: number;
  lon: number;
  lines: LayoutLine[];
  areas: LayoutArea[];
  points: LayoutPoint[];
}

type Geo = { lat: number; lon: number }[];
interface El {
  type: 'node' | 'way' | 'relation';
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: Geo;
  members?: { type: string; role: string; geometry?: Geo }[];
}

const cache = new Map<string, { at: number; body: string }>();

function json(status: number, body: string, maxAge: number): Response {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': `public, max-age=${Math.min(maxAge, 86400)}, s-maxage=${maxAge}`,
    },
  });
}

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const flat = (g: Geo) => g.flatMap((p) => [r6(p.lat), r6(p.lon)]);
const text = (v: string | undefined) => (v && v.trim() ? v.trim().slice(0, 40) : undefined);

function width(tags: Record<string, string>): number | undefined {
  const m = /^\s*([\d.]+)\s*(m|ft|')?\s*$/.exec(tags.width ?? '');
  if (!m) return undefined;
  const v = parseFloat(m[1]) * (m[2] === 'ft' || m[2] === "'" ? 0.3048 : 1);
  return v > 0 && v < 200 ? Math.round(v * 10) / 10 : undefined;
}

export function compact(lat: number, lon: number, elements: El[]): Layout {
  const out: Layout = { lat, lon, lines: [], areas: [], points: [] };
  for (const e of elements) {
    const t = e.tags ?? {};
    const k = t.aeroway as LayoutKind | undefined;
    if (!k) continue;
    const base = { k, ref: text(t.ref), name: text(t.name) };
    if (e.type === 'node' && e.lat != null && e.lon != null) {
      out.points.push({ ...base, lat: r6(e.lat), lon: r6(e.lon) });
    } else if (e.type === 'way' && e.geometry && e.geometry.length >= 2) {
      const g = e.geometry;
      const closed = g.length > 3 && g[0].lat === g[g.length - 1].lat && g[0].lon === g[g.length - 1].lon;
      const area = closed && (t.area === 'yes' || ['apron', 'terminal', 'hangar', 'helipad'].includes(k));
      if (area) out.areas.push({ ...base, rings: [flat(g)] });
      else if (new RegExp(`^(${LINES})$`).test(k)) out.lines.push({ ...base, w: width(t), c: flat(g) });
      else if (closed) out.areas.push({ ...base, rings: [flat(g)] });
    } else if (e.type === 'relation' && e.members) {
      const outer = e.members.filter((m) => m.type === 'way' && m.geometry && m.role !== 'inner').map((m) => flat(m.geometry!));
      const inner = e.members.filter((m) => m.type === 'way' && m.geometry && m.role === 'inner').map((m) => flat(m.geometry!));
      if (outer.length) out.areas.push({ ...base, rings: [...outer, ...inner] });
    }
  }
  // Drop undefined keys so the JSON stays small.
  return JSON.parse(JSON.stringify(out));
}

export async function handleLayout(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const lat = Math.round(Number(q.get('lat')) * 1000) / 1000;
  const lon = Math.round(Number(q.get('lon')) * 1000) / 1000;
  if (!q.get('lat') || !q.get('lon') || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180)
    return json(400, JSON.stringify({ error: 'bad_request', detail: 'lat, lon of the airport' }), 3600);

  const key = `${lat},${lon}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_S * 1000) return json(200, hit.body, CACHE_S);

  const halfLon = HALF_LAT / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const bbox = `${(lat - HALF_LAT).toFixed(4)},${(lon - halfLon).toFixed(4)},${(lat + HALF_LAT).toFixed(4)},${(lon + halfLon).toFixed(4)}`;
  const query =
    `[out:json][timeout:25];(` +
    `way["aeroway"~"^(${LINES}|${AREAS})$"](${bbox});` +
    `relation["aeroway"~"^(${AREAS})$"](${bbox});` +
    `node["aeroway"~"^(${POINTS})$"](${bbox});` +
    `);out tags geom;`;

  for (const mirror of MIRRORS) {
    try {
      const r = await fetch(mirror, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'SkyBrief/1.0 (airport diagrams)' },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(30_000),
      });
      if (!r.ok) continue;
      const data = (await r.json()) as { elements?: El[] };
      if (!Array.isArray(data.elements)) continue;
      const body = JSON.stringify(compact(lat, lon, data.elements));
      cache.set(key, { at: Date.now(), body });
      if (cache.size > 300) cache.delete(cache.keys().next().value!);
      return json(200, body, CACHE_S);
    } catch {
      /* try the next mirror */
    }
  }
  return json(502, JSON.stringify({ error: 'upstream_unreachable' }), 60);
}

/** Vercel Function entry point. */
export function GET(request: Request): Promise<Response> {
  return handleLayout(request);
}
