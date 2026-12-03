# SkyBrief

Live air-traffic picture for pilots: a full-screen dark "glass cockpit" map of aircraft from the
[OpenSky Network](https://opensky-network.org), refreshed every 15 seconds.

- Plane icons rotated to true track, coloured by altitude band
- Click an aircraft → side panel with callsign, altitude / flight level, ground speed, heading and vertical speed
  (plus squawk, with an alert for 7500/7600/7700), and a 3-minute projected track on the map
- Callsign labels at close zoom, hover tooltip, `Esc` closes the panel, bottom sheet on phones

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
```

`npm run build && npm run preview` serves the production build (the OpenSky proxy is included in both).

### OpenSky access

Anonymous access works but has a small daily quota, and a 15-second refresh uses it up quickly. For
sustained use, create an API client in your OpenSky account and copy `.env.example` to `.env`:

```
OPENSKY_CLIENT_ID=...
OPENSKY_CLIENT_SECRET=...
```

(`clientId` / `clientSecret` are accepted too.) The credentials are read only by the server-side
proxy and are never sent to the browser.

### Deploying to Vercel

Import the repo in Vercel (it detects Vite). `api/opensky/states/all.ts` deploys automatically as a
Vercel Function serving `/api/opensky/states/all`, so the app works with no extra setup. Add the two
OpenSky variables under Project → Settings → Environment Variables; without them it runs anonymously.
Variables scoped to Production only are not available to Preview deployments (e.g. pull requests).

**OpenSky blocks requests from AWS, which Vercel Functions run on**, and doesn't let browsers on
other sites read its API directly. So the hosted site fetches through a Cloudflare Worker
(`worker/`) instead:

```bash
cd worker
npx wrangler deploy
npx wrangler secret put OPENSKY_CLIENT_ID
npx wrangler secret put OPENSKY_CLIENT_SECRET
```

Then set `VITE_OPENSKY_BASE` in Vercel to the Worker's URL (e.g.
`https://skybrief-opensky.<your-subdomain>.workers.dev`) and redeploy. Add your site's address to
`ALLOWED_ORIGINS` in `worker/wrangler.toml` if it isn't `https://skybrief-olive.vercel.app`.

On other static hosts, serve `/api/opensky/states/all` from your own backend, or point
`VITE_OPENSKY_BASE` at another endpoint.

## Code structure

```
api/opensky/states/all.ts    OpenSky proxy (OAuth2 token cache, param allow-list); a Vercel Function
worker/                      The same proxy as a Cloudflare Worker, with CORS (used by the hosted site)
server/openskyProxy.ts       Vite plugin that runs the same proxy in dev / preview
src/
  main.tsx, App.tsx          Entry + top-level state (selected aircraft, last-known fallback)
  types.ts                   Aircraft, BBox, FeedStatus
  api/opensky.ts             fetch + parse OpenSky state vectors; RateLimitError on 429
  hooks/useAircraftFeed.ts   15 s polling for the current view (no overlap, backoff, pauses when tab hidden)
  hooks/useNow.ts            1 s ticker for small leaf components (clocks, "last contact")
  map/basemap.ts             Dark basemap (Esri, no key) with OpenStreetMap fallback; VITE_TILE_URL to override
  map/AircraftLayer.ts       Custom Leaflet layer: draws every aircraft on one canvas, hit-tests clicks
  components/MapView.tsx     Creates the Leaflet map once; pushes data into the layer
  components/AircraftPanel.tsx  Selected-aircraft instruments
  components/Hud.tsx         Top status bar + altitude legend
  lib/units.ts               m→ft, m/s→kt/fpm, FL, heading format, altitude colours
  styles.css                 Glass-cockpit theme
```
