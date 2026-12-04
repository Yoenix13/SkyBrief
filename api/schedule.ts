/**
 * GET /api/schedule?flight=BAW32  — schedule of a flight from AirLabs (airlabs.co): scheduled,
 * estimated and actual departure / arrival times, delays, terminals, gates and baggage belt.
 *
 * The AirLabs key is read from the AIRLABS_API_KEY environment variable on the server and is
 * never sent to the browser. The free plan allows 1,000 requests a month, so:
 *  - the app asks only when a flight's panel is opened, and only for airline callsigns;
 *  - answers are cached here for CACHE_MS and by Vercel's CDN (s-maxage), shared by all viewers;
 *  - each server instance stops asking after DAILY_CAP requests a day.
 *
 * Kept self-contained (no local imports) so the Vercel builder needs no module resolution.
 */

const UPSTREAM = 'https://airlabs.co/api/v9/flight';
const CACHE_MS = 20 * 60_000;
const DAILY_CAP = 40;
/** Airline flights: three-letter ICAO airline code + flight number (+ optional letters). */
const FLIGHT = /^[A-Z]{3}[0-9]{1,4}[A-Z]{0,2}$/;

export interface Schedule {
  flight: string;
  flightIata: string | null;
  status: string | null;
  dep: Leg;
  arr: Leg;
  /** Minutes late at departure / arrival (from AirLabs), null if on time or unknown. */
  delayed: number | null;
  updated: number;
}

interface Leg {
  icao: string | null;
  iata: string | null;
  terminal: string | null;
  gate: string | null;
  baggage?: string | null;
  /** Unix seconds (UTC). */
  scheduled: number | null;
  estimated: number | null;
  actual: number | null;
  /** Scheduled local time at the airport, "HH:MM". */
  scheduledLocal: string | null;
  delay: number | null;
}

type Raw = Record<string, unknown>;

const cache = new Map<string, { at: number; status: number; body: string }>();
let day = '';
let used = 0;

function json(status: number, body: string, maxAge: number): Response {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'application/json',
      // Browsers keep it a few minutes; Vercel's CDN shares it between every viewer.
      'cache-control': `public, max-age=${Math.min(maxAge, 300)}, s-maxage=${maxAge}`,
    },
  });
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const hhmm = (v: unknown) => {
  const s = str(v);
  return s && /\d{2}:\d{2}$/.test(s) ? s.slice(-5) : null;
};

function leg(r: Raw, p: 'dep' | 'arr'): Leg {
  return {
    icao: str(r[`${p}_icao`]),
    iata: str(r[`${p}_iata`]),
    terminal: str(r[`${p}_terminal`]),
    gate: str(r[`${p}_gate`]),
    ...(p === 'arr' ? { baggage: str(r.arr_baggage) } : {}),
    scheduled: num(r[`${p}_time_ts`]),
    estimated: num(r[`${p}_estimated_ts`]),
    actual: num(r[`${p}_actual_ts`]),
    scheduledLocal: hhmm(r[`${p}_time`]),
    delay: num(r[`${p}_delayed`]),
  };
}

export function parseSchedule(flight: string, r: Raw): Schedule {
  return {
    flight,
    flightIata: str(r.flight_iata),
    status: str(r.status),
    dep: leg(r, 'dep'),
    arr: leg(r, 'arr'),
    delayed: num(r.delayed),
    updated: Math.floor(Date.now() / 1000),
  };
}

export async function handleSchedule(request: Request, key = process.env.AIRLABS_API_KEY): Promise<Response> {
  const flight = (new URL(request.url).searchParams.get('flight') ?? '').trim().toUpperCase();
  if (!FLIGHT.test(flight)) return json(400, JSON.stringify({ error: 'bad_request', detail: 'flight=ICAO callsign, e.g. BAW32' }), 3600);
  if (!key) return json(503, JSON.stringify({ error: 'not_configured' }), 600);

  const hit = cache.get(flight);
  if (hit && Date.now() - hit.at < CACHE_MS) return json(hit.status, hit.body, Math.round((CACHE_MS - (Date.now() - hit.at)) / 1000));

  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) (day = today), (used = 0);
  if (used >= DAILY_CAP) return json(429, JSON.stringify({ error: 'daily_limit' }), 900);
  used++;

  const remember = (status: number, body: string) => {
    cache.set(flight, { at: Date.now(), status, body });
    if (cache.size > 1000) for (const [k, v] of cache) if (Date.now() - v.at > CACHE_MS) cache.delete(k);
    return json(status, body, CACHE_MS / 1000);
  };

  try {
    const url = `${UPSTREAM}?flight_icao=${flight}&api_key=${encodeURIComponent(key)}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const body = (await r.json().catch(() => null)) as { response?: Raw; error?: { code?: string; message?: string } } | null;
    if (body?.error) {
      // Never pass upstream text through unchecked: it could echo the request (and the key).
      const code = String(body.error.code ?? 'upstream_error').replace(/[^a-z_]/gi, '').slice(0, 40);
      const quota = /limit|quota|exceed/i.test(code);
      if (quota) return json(429, JSON.stringify({ error: 'quota' }), 3600);
      return remember(404, JSON.stringify({ error: 'not_found', code }));
    }
    const res = body?.response;
    if (!r.ok || !res || typeof res !== 'object' || Array.isArray(res) || !Object.keys(res).length) {
      return r.ok ? remember(404, JSON.stringify({ error: 'not_found' })) : json(502, JSON.stringify({ error: 'upstream_error', status: r.status }), 60);
    }
    return remember(200, JSON.stringify(parseSchedule(flight, res)));
  } catch {
    return json(502, JSON.stringify({ error: 'upstream_unreachable' }), 60);
  }
}

/** Vercel Function entry point. */
export function GET(request: Request): Promise<Response> {
  return handleSchedule(request);
}
