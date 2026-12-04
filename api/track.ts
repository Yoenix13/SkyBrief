/**
 * GET /api/track?hex=4ca7b5  — the path an aircraft has flown on its current flight, from
 * takeoff to now, every turn included. The live feeds only give the current position, so this
 * asks the services that keep history, first one that answers wins:
 *
 *  1. adsb.lol and airplanes.live: full-resolution traces of the day (tar1090 "trace_full" plus
 *     "trace_recent"), cut to the current flight;
 *  2. the OpenSky Network's track of the flight (if OPENSKY_CLIENT_ID / _SECRET are set).
 *
 * Answers are cached for a minute here and by Vercel's CDN.
 * Kept self-contained (no local imports) so the Vercel builder needs no module resolution.
 */

const HEX = /^[0-9a-f]{6}$/;
const CACHE_MS = 60_000;
/** A gap this long between reports means a different flight. */
const GAP_S = 30 * 60;
const MAX_POINTS = 4000;

const TRACE_HOSTS = ['https://adsb.lol', 'https://globe.airplanes.live'];
const OPENSKY_TOKEN = 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';

/** [unix s, lat, lon, altitude ft (0 on the ground, null unknown)] */
export type TrackPoint = [number, number, number, number | null];
export interface Track {
  hex: string;
  source: string;
  points: TrackPoint[];
}

const cache = new Map<string, { at: number; status: number; body: string }>();
let token: { value: string; until: number } | null = null;

function json(status: number, body: string, maxAge: number): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${maxAge}, s-maxage=${maxAge}` },
  });
}

/** JSON that may come gzip-compressed without a Content-Encoding header (tar1090 does that). */
async function readJson(r: Response): Promise<unknown> {
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
  }
  return JSON.parse(new TextDecoder().decode(buf));
}

/** The last flight in a list of points (oldest first): from its takeoff (or a long gap) to the end. */
export function currentFlight(pts: TrackPoint[]): TrackPoint[] {
  let end = pts.length - 1;
  if (end < 1) return pts;
  // If it has landed and is taxiing in, keep the flight that just landed.
  while (end > 0 && pts[end][3] === 0 && pts[end][0] - pts[end - 1][0] < GAP_S) end--;
  let start = end;
  while (start > 0) {
    const prev = pts[start - 1];
    if (pts[start][0] - prev[0] > GAP_S) break;
    if (prev[3] === 0) {
      // Keep a little of the takeoff roll (the last ground points before lift-off).
      let s = start - 1;
      while (s > 0 && pts[s - 1][3] === 0 && pts[start][0] - pts[s - 1][0] < 120) s--;
      start = s;
      break;
    }
    start--;
  }
  return pts.slice(start);
}

/** Fewer points where the path is straight, all of them in turns (keeps ≤ MAX_POINTS). */
function thin(pts: TrackPoint[]): TrackPoint[] {
  if (pts.length <= MAX_POINTS) return pts;
  const step = pts.length / MAX_POINTS;
  const out: TrackPoint[] = [];
  for (let i = 0; i < pts.length; i += step) out.push(pts[Math.floor(i)]);
  out[out.length - 1] = pts[pts.length - 1];
  return out;
}

type TraceFile = { timestamp?: number; trace?: unknown[][] };

function fromTrace(f: TraceFile | null): TrackPoint[] {
  if (!f || typeof f.timestamp !== 'number' || !Array.isArray(f.trace)) return [];
  const out: TrackPoint[] = [];
  for (const p of f.trace) {
    const [dt, lat, lon, alt] = p;
    if (typeof dt !== 'number' || typeof lat !== 'number' || typeof lon !== 'number') continue;
    out.push([Math.round(f.timestamp + dt), Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5, alt === 'ground' ? 0 : typeof alt === 'number' ? Math.max(1, alt) : null]);
  }
  return out;
}

async function fromTraceHost(host: string, hex: string): Promise<TrackPoint[] | null> {
  const dir = `${host}/data/traces/${hex.slice(-2)}`;
  const get = async (name: string) => {
    const r = await fetch(`${dir}/${name}_${hex}.json`, {
      headers: { 'user-agent': 'SkyBrief/1.0 (flight path)', accept: 'application/json', referer: `${host}/` },
      signal: AbortSignal.timeout(8000),
    });
    return r.ok ? ((await readJson(r)) as TraceFile) : null;
  };
  const [full, recent] = await Promise.all([get('trace_full').catch(() => null), get('trace_recent').catch(() => null)]);
  const a = fromTrace(full);
  const b = fromTrace(recent);
  if (!a.length && !b.length) return null;
  const last = a.length ? a[a.length - 1][0] : -Infinity;
  return [...a, ...b.filter((p) => p[0] > last)];
}

async function openskyToken(): Promise<string | null> {
  const id = process.env.OPENSKY_CLIENT_ID || process.env.clientId;
  const secret = process.env.OPENSKY_CLIENT_SECRET || process.env.clientSecret;
  if (!id || !secret) return null;
  if (token && Date.now() < token.until) return token.value;
  const r = await fetch(OPENSKY_TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) return null;
  const t = (await r.json()) as { access_token?: string; expires_in?: number };
  if (!t.access_token) return null;
  token = { value: t.access_token, until: Date.now() + ((t.expires_in ?? 1800) - 60) * 1000 };
  return token.value;
}

async function fromOpenSky(hex: string): Promise<TrackPoint[] | null> {
  const bearer = await openskyToken();
  const r = await fetch(`https://opensky-network.org/api/tracks/all?icao24=${hex}&time=0`, {
    headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) return null;
  const d = (await r.json()) as { path?: [number, number | null, number | null, number | null, number | null, boolean][] };
  const out: TrackPoint[] = [];
  for (const [t, lat, lon, altM, , ground] of d.path ?? []) {
    if (lat == null || lon == null) continue;
    out.push([t, lat, lon, ground ? 0 : altM == null ? null : Math.max(1, Math.round(altM * 3.28084))]);
  }
  return out.length ? out : null;
}

export async function handleTrack(request: Request): Promise<Response> {
  const hex = (new URL(request.url).searchParams.get('hex') ?? '').trim().toLowerCase();
  if (!HEX.test(hex)) return json(400, JSON.stringify({ error: 'bad_request', detail: 'hex=ICAO 24-bit address' }), 3600);

  const hit = cache.get(hex);
  if (hit && Date.now() - hit.at < CACHE_MS) return json(hit.status, hit.body, 60);
  const remember = (status: number, body: string) => {
    cache.set(hex, { at: Date.now(), status, body });
    if (cache.size > 2000) cache.delete(cache.keys().next().value!);
    return json(status, body, 60);
  };

  const sources: [string, () => Promise<TrackPoint[] | null>][] = [
    ...TRACE_HOSTS.map((h): [string, () => Promise<TrackPoint[] | null>] => [new URL(h).hostname.replace(/^globe\./, ''), () => fromTraceHost(h, hex)]),
    ['opensky-network.org', () => fromOpenSky(hex)],
  ];
  for (const [source, get] of sources) {
    try {
      const pts = await get();
      if (!pts || pts.length < 2) continue;
      // Only a recent flight counts: the newest point must be from the last 20 minutes.
      if (Date.now() / 1000 - pts[pts.length - 1][0] > 20 * 60) continue;
      const track: Track = { hex, source, points: thin(currentFlight(pts)) };
      return remember(200, JSON.stringify(track));
    } catch {
      /* next source */
    }
  }
  return remember(404, JSON.stringify({ error: 'not_found' }));
}

/** Vercel Function entry point. */
export function GET(request: Request): Promise<Response> {
  return handleTrack(request);
}
