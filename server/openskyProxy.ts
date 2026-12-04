import type { Plugin, Connect } from 'vite';
import { handleStates, readCredentials } from '../api/opensky/states/all.ts';
import { handleAdsb } from '../api/adsb.ts';
import { handleAdsbFi } from '../api/adsbfi.ts';
import { handleMetar } from '../api/metar.ts';
import { handleSchedule } from '../api/schedule.ts';
import { handleLayout } from '../api/layout.ts';
import { handleTrack } from '../api/track.ts';

/**
 * Serves `/api/opensky/states/all` from `vite dev` and `vite preview`, using the same handler
 * that runs as a Vercel Function in production (api/opensky/states/all.ts).
 */
export function openskyProxy(env: Record<string, string | undefined>): Plugin {
  const send = async (res: Parameters<Connect.NextHandleFunction>[1], response: Response) => {
    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.end(Buffer.from(await response.arrayBuffer()));
  };

  const middleware: Connect.NextHandleFunction = async (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/states/all' || req.method !== 'GET') return next();
    await send(res, await handleStates(new Request(`http://localhost/api/opensky${req.url}`), env));
  };

  // adsb.lol proxy (used with VITE_DATA_SOURCE=adsblol).
  const adsb: Connect.NextHandleFunction = async (req, res, next) => {
    if (req.method !== 'GET') return next();
    await send(res, await handleAdsb(new Request(`http://localhost/api/adsb${req.url}`)));
  };

  // adsb.fi proxy (used with VITE_DATA_SOURCE=adsbfi).
  const adsbfi: Connect.NextHandleFunction = async (req, res, next) => {
    if (req.method !== 'GET') return next();
    await send(res, await handleAdsbFi(new Request(`http://localhost/api/adsbfi${req.url}`)));
  };

  // METAR / TAF proxy (aviationweather.gov).
  const metar: Connect.NextHandleFunction = async (req, res, next) => {
    if (req.method !== 'GET') return next();
    await send(res, await handleMetar(new Request(`http://localhost/api/metar${req.url}`)));
  };

  // Flight schedules (AirLabs); the key stays on the server.
  const schedule: Connect.NextHandleFunction = async (req, res, next) => {
    if (req.method !== 'GET') return next();
    await send(res, await handleSchedule(new Request(`http://localhost/api/schedule${req.url}`), env.AIRLABS_API_KEY));
  };

  // Airport ground layouts (OpenStreetMap via Overpass).
  const layout: Connect.NextHandleFunction = async (req, res, next) => {
    if (req.method !== 'GET') return next();
    await send(res, await handleLayout(new Request(`http://localhost/api/layout${req.url}`)));
  };

  // Flight path since takeoff (adsb.lol / airplanes.live traces, OpenSky tracks).
  const track: Connect.NextHandleFunction = async (req, res, next) => {
    if (req.method !== 'GET') return next();
    await send(res, await handleTrack(new Request(`http://localhost/api/track${req.url}`)));
  };

  return {
    name: 'skybrief:opensky-proxy',
    configureServer(server) {
      server.middlewares.use('/api/opensky', middleware);
      server.middlewares.use('/api/adsbfi', adsbfi);
      server.middlewares.use('/api/metar', metar);
      server.middlewares.use('/api/schedule', schedule);
      server.middlewares.use('/api/layout', layout);
      server.middlewares.use('/api/track', track);
      server.middlewares.use('/api/adsb', adsb);
      server.config.logger.info(
        `  ✈  OpenSky proxy: ${readCredentials(env) ? 'authenticated (OAuth2 client)' : 'anonymous'}`,
      );
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/opensky', middleware);
      server.middlewares.use('/api/adsbfi', adsbfi);
      server.middlewares.use('/api/metar', metar);
      server.middlewares.use('/api/schedule', schedule);
      server.middlewares.use('/api/layout', layout);
      server.middlewares.use('/api/track', track);
      server.middlewares.use('/api/adsb', adsb);
    },
  };
}
