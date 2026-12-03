import type { Plugin, Connect } from 'vite';
import { handleStates, readCredentials } from '../api/opensky/states/all.ts';

/**
 * Serves `/api/opensky/states/all` from `vite dev` and `vite preview`, using the same handler
 * that runs as a Vercel Function in production (api/opensky/states/all.ts).
 */
export function openskyProxy(env: Record<string, string | undefined>): Plugin {
  const middleware: Connect.NextHandleFunction = async (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/states/all' || req.method !== 'GET') return next();

    const response = await handleStates(new Request(`http://localhost/api/opensky${req.url}`), env);
    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.end(Buffer.from(await response.arrayBuffer()));
  };

  return {
    name: 'skybrief:opensky-proxy',
    configureServer(server) {
      server.middlewares.use('/api/opensky', middleware);
      server.config.logger.info(
        `  ✈  OpenSky proxy: ${readCredentials(env) ? 'authenticated (OAuth2 client)' : 'anonymous'}`,
      );
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/opensky', middleware);
    },
  };
}
