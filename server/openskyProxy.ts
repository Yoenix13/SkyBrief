import type { Plugin, Connect } from 'vite';

/**
 * Vite plugin that serves `/api/opensky/states/all` from both `vite dev` and `vite preview`.
 *
 * Why a proxy instead of calling OpenSky straight from the browser:
 *  - OAuth2 client credentials (if configured) stay on the server, never in the bundle.
 *  - No CORS surprises.
 *  - Only the bounding-box query params are forwarded, so the endpoint can't be abused
 *    as an open relay.
 */

const UPSTREAM = 'https://opensky-network.org/api/states/all';
const TOKEN_URL =
  'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';
const ALLOWED_PARAMS = ['lamin', 'lomin', 'lamax', 'lomax', 'extended'];
const PASS_HEADERS = ['x-rate-limit-remaining', 'x-rate-limit-retry-after-seconds'];

interface Credentials {
  clientId: string;
  clientSecret: string;
}

function createTokenSource(creds: Credentials | null) {
  let token: string | null = null;
  let expiresAt = 0;
  let inflight: Promise<string | null> | null = null;

  async function refresh(): Promise<string | null> {
    if (!creds) return null;
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
      }),
    });
    if (!res.ok) throw new Error(`OpenSky token request failed: ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    token = body.access_token;
    // Refresh a minute early so a request never goes out with a token about to expire.
    expiresAt = Date.now() + (body.expires_in - 60) * 1000;
    return token;
  }

  return {
    async get(): Promise<string | null> {
      if (!creds) return null;
      if (token && Date.now() < expiresAt) return token;
      inflight ??= refresh().finally(() => (inflight = null));
      return inflight;
    },
    invalidate() {
      token = null;
    },
  };
}

function createMiddleware(creds: Credentials | null): Connect.NextHandleFunction {
  const tokens = createTokenSource(creds);

  return async (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://local');
    if (url.pathname !== '/states/all') return next();

    const upstream = new URL(UPSTREAM);
    for (const key of ALLOWED_PARAMS) {
      const v = url.searchParams.get(key);
      if (v !== null && /^-?\d+(\.\d+)?$/.test(v)) upstream.searchParams.set(key, v);
    }

    try {
      const send = async () => {
        const token = await tokens.get();
        return fetch(upstream, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: AbortSignal.timeout(12_000),
        });
      };
      let r = await send();
      if (r.status === 401 && creds) {
        tokens.invalidate();
        r = await send();
      }

      res.statusCode = r.status;
      res.setHeader('Content-Type', r.headers.get('content-type') ?? 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      for (const h of PASS_HEADERS) {
        const v = r.headers.get(h);
        if (v) res.setHeader(h, v);
      }
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch (err) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'upstream_unreachable', detail: String(err) }));
    }
  };
}

export function openskyProxy(env: Record<string, string>): Plugin {
  const creds =
    env.OPENSKY_CLIENT_ID && env.OPENSKY_CLIENT_SECRET
      ? { clientId: env.OPENSKY_CLIENT_ID, clientSecret: env.OPENSKY_CLIENT_SECRET }
      : null;

  const mount = (middlewares: Connect.Server) =>
    middlewares.use('/api/opensky', createMiddleware(creds));

  return {
    name: 'skybrief:opensky-proxy',
    configureServer(server) {
      mount(server.middlewares);
      server.config.logger.info(
        `  ✈  OpenSky proxy: ${creds ? 'authenticated (OAuth2 client)' : 'anonymous'}`,
      );
    },
    configurePreviewServer(server) {
      mount(server.middlewares);
    },
  };
}
