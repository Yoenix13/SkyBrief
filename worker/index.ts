/**
 * Cloudflare Worker: OpenSky, adsb.lol and adsb.fi proxy (a backup for the Vercel Functions).
 *
 * OpenSky blocks requests from AWS (where Vercel Functions run) and doesn't allow browsers
 * on other sites to read its API directly (CORS), so the deployed app fetches through this
 * Worker instead. It reuses the same handler as the Vercel Function and the Vite dev server,
 * and adds CORS headers for the origins listed in ALLOWED_ORIGINS.
 *
 * Secrets (set with `wrangler secret put`, never committed):
 *   OPENSKY_CLIENT_ID, OPENSKY_CLIENT_SECRET
 */
import { handleStates } from '../api/opensky/states/all.ts';
import { handleAdsb } from '../api/adsb.ts';
import { handleAdsbFi } from '../api/adsbfi.ts';
import { handleMetar } from '../api/metar.ts';

interface Env {
  ALLOWED_ORIGINS?: string; // comma-separated
  OPENSKY_CLIENT_ID?: string;
  OPENSKY_CLIENT_SECRET?: string;
  [key: string]: string | undefined;
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  const ok = origin && (allowed.includes(origin) || /^http:\/\/localhost:\d+$/.test(origin));
  return ok
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, OPTIONS', Vary: 'Origin' }
    : { Vary: 'Origin' };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const routes: Record<string, () => Promise<Response>> = {
      '/states/all': () => handleStates(request, env), // OpenSky
      '/adsb': () => handleAdsb(request), // adsb.lol
      '/adsbfi': () => handleAdsbFi(request), // adsb.fi
      '/metar': () => handleMetar(request), // aviationweather.gov
    };
    const route = routes[url.pathname];
    if (request.method !== 'GET' || !route) {
      return new Response('Not found', { status: 404, headers: cors });
    }

    const res = await route();
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(cors)) headers.set(k, v);
    headers.set('Access-Control-Expose-Headers', 'x-rate-limit-remaining, x-rate-limit-retry-after-seconds');
    return new Response(res.body, { status: res.status, headers });
  },
};
