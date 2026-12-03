/**
 * GET /api/adsbfi?lat=..&lon=..&radius=..  — proxy to adsb.fi's open data API.
 *
 * Used when the app runs with VITE_DATA_SOURCE=adsbfi. Deployed as a Vercel Function, and
 * reused by the Cloudflare Worker and the Vite dev server.
 *
 * adsb.fi terms (https://github.com/adsbfi/opendata): personal, non-commercial use only,
 * credit adsb.fi with a link, at most 1 request per second per IP. Excessive invalid
 * requests get the IP blocked for a while. So this proxy:
 *  - validates input before calling adsb.fi, and never forwards a bad request;
 *  - spaces its own upstream calls at least MIN_GAP_MS apart;
 *  - caches each answer for CACHE_MS and shares in-flight requests, so viewers looking at
 *    the same area share one upstream call;
 *  - turns a 429 into the Retry-After header the app already reads.
 *
 * Kept self-contained (no local imports) so the Vercel builder needs no module resolution.
 */

const UPSTREAM = 'https://opendata.adsb.fi/api/v3';
const MAX_RADIUS_NM = 250;
const CACHE_MS = 2_500;
const MIN_GAP_MS = 1_100;

type Entry = { at: number; status: number; body: ArrayBuffer; retryAfter?: number };

const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<Entry>>();
let nextSlot = 0; // earliest time the next upstream call may start
let blockedUntil = 0; // set by a 429, so we stop asking until it passes

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  });
}

async function upstream(lat: string, lon: string, dist: number): Promise<Entry> {
  // Reserve the next free slot, at least MIN_GAP_MS after the previous call.
  const start = Math.max(Date.now(), nextSlot);
  nextSlot = start + MIN_GAP_MS;
  if (start > Date.now()) await sleep(start - Date.now());

  const r = await fetch(`${UPSTREAM}/lat/${lat}/lon/${lon}/dist/${dist}`, {
    headers: { 'user-agent': 'SkyBrief (+https://github.com/Yoenix13/SkyBrief)' },
    signal: AbortSignal.timeout(10_000),
  });
  if (r.status === 429) {
    const retry = Number(r.headers.get('retry-after'));
    const retryAfter = Number.isFinite(retry) && retry > 0 ? retry : 30;
    blockedUntil = Date.now() + retryAfter * 1000;
    return { at: Date.now(), status: 429, body: new ArrayBuffer(0), retryAfter };
  }
  return { at: Date.now(), status: r.ok ? 200 : 502, body: r.ok ? await r.arrayBuffer() : new ArrayBuffer(0) };
}

export async function handleAdsbFi(request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const lat = Number(q.get('lat'));
  const lon = Number(q.get('lon'));
  const radius = Number(q.get('radius'));
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && radius > 0)) {
    return json(400, { error: 'bad_request', detail: 'lat, lon and radius (NM) are required' });
  }

  const wait = Math.ceil((blockedUntil - Date.now()) / 1000);
  if (wait > 0) return json(429, { error: 'rate_limited' }, { 'x-rate-limit-retry-after-seconds': String(wait) });

  // Round so nearby requests share a cache entry (0.1° ≈ 6 NM).
  const rLat = lat.toFixed(1);
  const rLon = lon.toFixed(1);
  const dist = Math.min(MAX_RADIUS_NM, Math.ceil(radius / 5) * 5);
  const key = `${rLat}/${rLon}/${dist}`;

  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return new Response(hit.body, {
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-cache': 'hit' },
    });
  }

  try {
    let pending = inflight.get(key);
    if (!pending) {
      pending = upstream(rLat, rLon, dist).finally(() => inflight.delete(key));
      inflight.set(key, pending);
    }
    const entry = await pending;

    if (entry.status === 429) {
      return json(429, { error: 'rate_limited' }, {
        'x-rate-limit-retry-after-seconds': String(entry.retryAfter ?? 30),
      });
    }
    if (entry.status !== 200) return json(502, { error: 'upstream_error' });

    cache.set(key, entry);
    if (cache.size > 200) {
      for (const [k, v] of cache) if (Date.now() - v.at > CACHE_MS) cache.delete(k);
    }
    return new Response(entry.body, {
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  } catch (err) {
    return json(502, { error: 'upstream_unreachable', detail: String(err) });
  }
}

/** Vercel Function entry point. */
export function GET(request: Request): Promise<Response> {
  return handleAdsbFi(request);
}
