/**
 * GET /api/adsb?lat=..&lon=..&radius=..  — proxy to adsb.lol's "aircraft near a point" API.
 *
 * Used when the app runs with VITE_DATA_SOURCE=adsblol (the hosted site: OpenSky blocks
 * Vercel's and Cloudflare's servers). Deployed as a Vercel Function, and reused by the
 * Cloudflare Worker and the Vite dev server.
 *
 *  - adsb.lol doesn't allow browsers on other sites to call it (no CORS), hence a proxy.
 *  - adsb.lol allows ~500 requests per day per IP, shared by every visitor of the site, so
 *    answers are cached for CACHE_MS: viewers looking at the same area share one request.
 *  - Its 429 is translated to the same Retry-After header the app already reads for OpenSky.
 *
 * Kept self-contained (no local imports) so the Vercel builder needs no module resolution.
 */

const UPSTREAM = 'https://api.adsb.lol/v2/point';
const MAX_RADIUS_NM = 250;
const CACHE_MS = 10_000;

const cache = new Map<string, { at: number; status: number; body: ArrayBuffer }>();

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  });
}

export async function handleAdsb(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const lat = Number(q.get('lat'));
  const lon = Number(q.get('lon'));
  const radius = Number(q.get('radius'));
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && radius > 0)) {
    return json(400, { error: 'bad_request', detail: 'lat, lon and radius (NM) are required' });
  }

  // Round so nearby requests share a cache entry (0.1° ≈ 6 NM).
  const rLat = lat.toFixed(1);
  const rLon = lon.toFixed(1);
  const rRad = Math.min(MAX_RADIUS_NM, Math.ceil(radius / 5) * 5);
  const key = `${rLat}/${rLon}/${rRad}`;

  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return new Response(hit.body, {
      status: hit.status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-cache': 'hit' },
    });
  }

  try {
    const r = await fetch(`${UPSTREAM}/${rLat}/${rLon}/${rRad}`, {
      headers: { 'user-agent': 'SkyBrief (+https://github.com/Yoenix13/SkyBrief)' },
      signal: AbortSignal.timeout(12_000),
    });

    if (r.status === 429) {
      const reset = Number(r.headers.get('x-ratelimit-reset'));
      return json(429, { error: 'rate_limited' }, {
        'x-rate-limit-retry-after-seconds': String(Number.isFinite(reset) && reset > 0 ? reset : 60),
      });
    }
    if (!r.ok) return json(502, { error: 'upstream_error', status: r.status });

    const body = await r.arrayBuffer();
    cache.set(key, { at: Date.now(), status: 200, body });
    if (cache.size > 200) {
      for (const [k, v] of cache) if (Date.now() - v.at > CACHE_MS) cache.delete(k);
    }
    const headers: Record<string, string> = { 'content-type': 'application/json', 'cache-control': 'no-store' };
    const remaining = r.headers.get('x-ratelimit-remaining');
    if (remaining) headers['x-rate-limit-remaining'] = remaining;
    return new Response(body, { status: 200, headers });
  } catch (err) {
    return json(502, { error: 'upstream_unreachable', detail: String(err) });
  }
}

/** Vercel Function entry point. */
export function GET(request: Request): Promise<Response> {
  return handleAdsb(request);
}
