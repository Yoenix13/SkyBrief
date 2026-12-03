/**
 * GET /api/opensky/states/all — proxy to OpenSky's state-vector endpoint.
 *
 * Deployed as a Vercel Function (this file's path is its URL), and reused by the Vite
 * dev/preview server through server/openskyProxy.ts, so local and production behave the same.
 *
 * Why a proxy instead of calling OpenSky straight from the browser:
 *  - OAuth2 client credentials stay on the server, never in the JS bundle.
 *  - No CORS surprises.
 *  - Only the bounding-box query params are forwarded, so it can't be used as an open relay.
 *
 * Kept self-contained (no local imports) so the Vercel builder needs no module resolution.
 */

const UPSTREAM = 'https://opensky-network.org/api/states/all';
const TOKEN_URL =
  'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';
const ALLOWED_PARAMS = ['lamin', 'lomin', 'lamax', 'lomax', 'extended'];
const PASS_HEADERS = ['content-type', 'x-rate-limit-remaining', 'x-rate-limit-retry-after-seconds'];

type Env = Record<string, string | undefined>;

interface Credentials {
  clientId: string;
  clientSecret: string;
}

/** Accepts OPENSKY_CLIENT_ID / OPENSKY_CLIENT_SECRET, or the shorter clientId / clientSecret. */
export function readCredentials(env: Env): Credentials | null {
  const clientId = env.OPENSKY_CLIENT_ID || env.clientId;
  const clientSecret = env.OPENSKY_CLIENT_SECRET || env.clientSecret;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

// Module-level cache: survives between requests on a warm server / function instance.
let cachedToken: { key: string; token: string; expiresAt: number } | null = null;
let inflightToken: Promise<string> | null = null;

async function getToken(creds: Credentials): Promise<string> {
  if (cachedToken && cachedToken.key === creds.clientId && Date.now() < cachedToken.expiresAt) {
    return cachedToken.token;
  }
  inflightToken ??= (async () => {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`OpenSky token request failed (${res.status})`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    // Refresh a minute early so a request never goes out with a token about to expire.
    cachedToken = {
      key: creds.clientId,
      token: body.access_token,
      expiresAt: Date.now() + (body.expires_in - 60) * 1000,
    };
    return body.access_token;
  })().finally(() => (inflightToken = null));
  return inflightToken;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

export async function handleStates(request: Request, env: Env): Promise<Response> {
  const incoming = new URL(request.url);
  const upstream = new URL(UPSTREAM);
  for (const key of ALLOWED_PARAMS) {
    const v = incoming.searchParams.get(key);
    if (v !== null && /^-?\d+(\.\d+)?$/.test(v)) upstream.searchParams.set(key, v);
  }

  const creds = readCredentials(env);
  const send = async () => {
    let auth: Record<string, string> = {};
    if (creds) {
      try {
        auth = { Authorization: `Bearer ${await getToken(creds)}` };
      } catch {
        // Bad or unreachable credentials: fall back to anonymous rather than show nothing.
      }
    }
    return fetch(upstream, { headers: auth, signal: AbortSignal.timeout(12_000) });
  };

  try {
    let r = await send();
    if (r.status === 401 && creds) {
      cachedToken = null; // token revoked or expired early: get a fresh one once
      r = await send();
    }
    const headers = new Headers({ 'cache-control': 'no-store' });
    for (const h of PASS_HEADERS) {
      const v = r.headers.get(h);
      if (v) headers.set(h, v);
    }
    return new Response(await r.arrayBuffer(), { status: r.status, headers });
  } catch (err) {
    return json(502, { error: 'upstream_unreachable', detail: String(err) });
  }
}

/** Vercel Function entry point. */
export function GET(request: Request): Promise<Response> {
  return handleStates(request, process.env);
}
