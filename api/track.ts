/**
 * GET /api/track?hex=4ca7b5  — the path an aircraft has flown on its current flight, from
 * takeoff to now, every turn included. The live feeds only give the current position, so this
 * asks the OpenSky Network's tracks API (its official API; with OPENSKY_CLIENT_ID / _SECRET
 * set it uses the account's token and quota), cut to the current flight.
 *
 * The trace files behind the adsb.lol and airplanes.live maps are not used: those services
 * reserve them for people viewing their maps and block automated clients.
 *
 * Answers are cached for a minute here and by Vercel's CDN.
 * Kept self-contained (no local imports) so the Vercel builder needs no module resolution.
 */

const HEX = /^[0-9a-f]{6}$/;
const CACHE_MS = 60_000;
/** A gap this long between reports means a different flight. */
const GAP_S = 30 * 60;
const MAX_POINTS = 4000;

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

  const sources: [string, () => Promise<TrackPoint[] | null>][] = [['opensky-network.org', () => fromOpenSky(hex)]];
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
