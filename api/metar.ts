/**
 * GET /api/metar?ids=LFPG,EGLL  — latest METARs (with TAFs) from aviationweather.gov.
 *
 * aviationweather.gov doesn't allow browsers on other sites to call it (no CORS), hence this
 * proxy. Deployed as a Vercel Function, and reused by the Cloudflare Worker and the Vite dev
 * server. Answers are cached for CACHE_MS; METARs are issued every 30–60 minutes.
 *
 * Kept self-contained (no local imports) so the Vercel builder needs no module resolution.
 */

const UPSTREAM = 'https://aviationweather.gov/api/data/metar';
const CACHE_MS = 2 * 60_000;
const IDS = /^[A-Z0-9]{3,4}(,[A-Z0-9]{3,4}){0,19}$/;

const cache = new Map<string, { at: number; body: string }>();

function json(status: number, body: string, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=60', ...extra },
  });
}

export async function handleMetar(request: Request): Promise<Response> {
  const ids = (new URL(request.url).searchParams.get('ids') ?? '').toUpperCase();
  if (!IDS.test(ids)) return json(400, JSON.stringify({ error: 'bad_request', detail: 'ids=ICAO[,ICAO…] (max 20)' }));

  const hit = cache.get(ids);
  if (hit && Date.now() - hit.at < CACHE_MS) return json(200, hit.body, { 'x-cache': 'hit' });

  try {
    const r = await fetch(`${UPSTREAM}?ids=${ids}&format=json&taf=true&hours=3`, {
      headers: { 'user-agent': 'SkyBrief (+https://github.com/Yoenix13/SkyBrief)' },
      signal: AbortSignal.timeout(10_000),
    });
    // 204 = no reports for these stations.
    const body = r.status === 204 ? '[]' : r.ok ? await r.text() : null;
    if (body == null) return json(502, JSON.stringify({ error: 'upstream_error', status: r.status }));
    cache.set(ids, { at: Date.now(), body });
    if (cache.size > 500) {
      for (const [k, v] of cache) if (Date.now() - v.at > CACHE_MS) cache.delete(k);
    }
    return json(200, body);
  } catch (err) {
    return json(502, JSON.stringify({ error: 'upstream_unreachable', detail: String(err) }));
  }
}

/** Vercel Function entry point. */
export function GET(request: Request): Promise<Response> {
  return handleMetar(request);
}
