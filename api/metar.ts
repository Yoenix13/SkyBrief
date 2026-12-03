/**
 * GET /api/metar?ids=LFPG,EGLL  — latest METARs (with TAFs) from aviationweather.gov.
 * GET /api/metar?all=1          — every station in the world, summarised (for the map).
 * GET /api/metar?sigmets=1      — current SIGMETs (international + US), summarised.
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

const UA = { 'user-agent': 'SkyBrief (+https://github.com/Yoenix13/SkyBrief)' };
const SUMMARY_MS = 5 * 60_000;
const summaries = new Map<string, { at: number; body: Promise<string> }>();

/** Cached summary built by `build`; concurrent callers share one upstream request. */
async function summary(key: string, build: () => Promise<string>): Promise<Response> {
  let hit = summaries.get(key);
  if (!hit || Date.now() - hit.at > SUMMARY_MS) {
    hit = { at: Date.now(), body: build() };
    summaries.set(key, hit);
    hit.body.catch(() => summaries.delete(key));
  }
  try {
    return json(200, await hit.body, { 'cache-control': 'public, max-age=120' });
  } catch (err) {
    return json(502, JSON.stringify({ error: 'upstream_unreachable', detail: String(err) }));
  }
}

/** Minimal CSV line splitter (fields may be quoted). */
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') (cur += '"'), i++;
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') (out.push(cur), (cur = ''));
    else cur += c;
  }
  out.push(cur);
  return out;
}

const CATS = ['VFR', 'MVFR', 'IFR', 'LIFR'];
const num = (s: string | undefined) => (s == null || s === '' ? null : Number.isFinite(+s) ? +s : null);

/**
 * All stations from the aviationweather.gov cache file, one row each:
 * [id, lat, lon, category 0–3 (−1 unknown), windDir, windKt, gustKt, visSm, tempC, ceilingFt, obsUnix]
 */
async function allStations(): Promise<string> {
  const r = await fetch('https://aviationweather.gov/data/cache/metars.cache.csv.gz', { headers: UA, signal: AbortSignal.timeout(20_000) });
  if (!r.ok || !r.body) throw new Error(`upstream ${r.status}`);
  // Some fetch implementations already decompress; check the gzip magic bytes.
  const buf = new Uint8Array(await r.arrayBuffer());
  const text =
    buf[0] === 0x1f && buf[1] === 0x8b
      ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
      : new TextDecoder().decode(buf);
  const lines = text.split('\n');
  const head = splitCsv(lines[0]);
  const col = (n: string) => head.indexOf(n);
  const [ID, LAT, LON, TIME, T, WD, WS, WG, VIS, CAT] = [
    'station_id', 'latitude', 'longitude', 'observation_time', 'temp_c', 'wind_dir_degrees', 'wind_speed_kt', 'wind_gust_kt', 'visibility_statute_mi', 'flight_category',
  ].map(col);
  const cover = head.flatMap((h, i) => (h === 'sky_cover' ? [i] : []));
  const rows = new Map<string, unknown[]>();
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const f = splitCsv(lines[i]);
    const lat = num(f[LAT]);
    const lon = num(f[LON]);
    if (lat == null || lon == null || lat < -90 || lon < -180) continue; // -99.99 = unknown position
    const obs = Math.round(Date.parse(f[TIME]) / 1000);
    const prev = rows.get(f[ID]);
    if (prev && (prev[10] as number) >= obs) continue;
    let ceil: number | null = null;
    for (const c of cover) {
      if (/^(BKN|OVC|OVX)$/.test(f[c] ?? '')) {
        const base = f[c] === 'OVX' ? 0 : num(f[c + 1]);
        if (base != null && (ceil == null || base < ceil)) ceil = base;
      }
    }
    const vis = f[VIS]?.endsWith('+') ? 10 : num(f[VIS]);
    rows.set(f[ID], [f[ID], +lat.toFixed(3), +lon.toFixed(3), CATS.indexOf(f[CAT]), num(f[WD]), num(f[WS]), num(f[WG]), vis, num(f[T]), ceil, obs]);
  }
  return JSON.stringify([...rows.values()]);
}

/**
 * SIGMETs, one object each: hazard, qualifier, FIR, base/top (ft), validity, polygon, raw text.
 * International SIGMETs plus US SIGMETs (convective, turbulence, icing…).
 */
async function sigmets(): Promise<string> {
  const get = (path: string) =>
    fetch(`https://aviationweather.gov/api/data/${path}?format=json`, { headers: UA, signal: AbortSignal.timeout(15_000) }).then((r) =>
      r.status === 204 ? [] : r.ok ? (r.json() as Promise<Record<string, unknown>[]>) : Promise.reject(new Error(`upstream ${r.status}`)),
    );
  const [intl, us] = await Promise.all([get('isigmet'), get('airsigmet').catch(() => [])]);
  type Pt = { lat: number; lon: number };
  const out = [
    ...intl.map((s) => ({
      hazard: s.hazard,
      qualifier: s.qualifier ?? null,
      fir: s.firName ?? s.firId ?? null,
      base: s.base ?? null,
      top: s.top ?? null,
      from: s.validTimeFrom,
      to: s.validTimeTo,
      coords: ((s.coords as Pt[] | undefined) ?? []).map((c) => [c.lat, c.lon]),
      raw: s.rawSigmet,
    })),
    ...us
      .filter((s) => s.airSigmetType === 'SIGMET')
      .map((s) => ({
        hazard: s.hazard === 'CONVECTIVE' ? 'TS' : s.hazard,
        qualifier: s.severity != null ? `severity ${s.severity}` : null,
        fir: 'United States',
        base: s.altitudeLow1 ?? null,
        top: s.altitudeHi1 ?? null,
        from: s.validTimeFrom,
        to: s.validTimeTo,
        coords: ((s.coords as Pt[] | undefined) ?? []).map((c) => [c.lat, c.lon]),
        raw: s.rawAirSigmet,
      })),
  ].filter((s) => s.coords.length >= 3);
  return JSON.stringify(out);
}

export async function handleMetar(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  if (params.get('all') === '1') return summary('all', allStations);
  if (params.get('sigmets') === '1') return summary('sigmets', sigmets);
  const ids = (params.get('ids') ?? '').toUpperCase();
  if (!IDS.test(ids)) return json(400, JSON.stringify({ error: 'bad_request', detail: 'ids=ICAO[,ICAO…] (max 20)' }));

  const hit = cache.get(ids);
  if (hit && Date.now() - hit.at < CACHE_MS) return json(200, hit.body, { 'x-cache': 'hit' });

  try {
    const r = await fetch(`${UPSTREAM}?ids=${ids}&format=json&taf=true&hours=3`, {
      headers: UA,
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
