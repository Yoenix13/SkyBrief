# SkyBrief

*A YOENIX Labs project: software engineering for aviation.*

Live air-traffic picture for pilots: a full-screen dark "glass cockpit" map of aircraft from
[adsb.fi](https://adsb.fi) (refreshed every 3 seconds), the [OpenSky Network](https://opensky-network.org)
or [adsb.lol](https://adsb.lol) (every 15 seconds).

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

**OpenSky blocks requests from cloud hosts** (Vercel, Cloudflare) and doesn't let browsers on
other sites read its API, so the hosted site uses [adsb.fi](https://adsb.fi) instead. In Vercel,
set **`VITE_DATA_SOURCE` = `adsbfi`** and redeploy. `api/adsbfi.ts` deploys as a Vercel Function
serving `/api/adsbfi`. adsb.fi allows 1 request per second per server IP with no daily cap, so the
app refreshes every 3 s; the proxy spaces its own calls at least 1.1 s apart, caches answers for
2.5 s and shares in-flight requests between viewers. adsb.fi's open data is for **personal,
non-commercial use only** and must be credited with a link (shown in the map's attribution).

The older adsb.lol source is still available: set `VITE_DATA_SOURCE` = `adsblol`. `api/adsb.ts` deploys as a Vercel Function
serving `/api/adsb`. adsb.lol allows about 500 requests a day per server IP, shared by every
visitor; the proxy caches answers for 10 s so viewers of the same area share requests. It covers a
circle of up to 250 NM around the map centre.

`worker/` holds the same proxies as a Cloudflare Worker (`/adsbfi`, `/adsb` and `/states/all`), a
backup if a feed ever blocks Vercel: set `VITE_ADSBFI_URL` to `https://<worker>.workers.dev/adsbfi`.

On other static hosts, serve `/api/opensky/states/all` from your own backend, or point
`VITE_OPENSKY_BASE` at another endpoint.

## Code structure

```
api/opensky/states/all.ts    OpenSky proxy (OAuth2 token cache, param allow-list); a Vercel Function
api/adsbfi.ts                adsb.fi proxy: 1.1 s spacing, 2.5 s cache; a Vercel Function
api/adsb.ts                  adsb.lol proxy with a 10 s cache; a Vercel Function
worker/                      Both proxies as a Cloudflare Worker, with CORS (backup)
server/openskyProxy.ts       Vite plugin that runs the same proxy in dev / preview
src/
  main.tsx, App.tsx          Entry + top-level state (selected aircraft, last-known fallback)
  types.ts                   Aircraft, BBox, FeedStatus
  api/source.ts              Picks the data source (VITE_DATA_SOURCE)
  api/opensky.ts             fetch + parse OpenSky state vectors; RateLimitError on 429
  api/adsblol.ts             fetch + parse adsb.fi / adsb.lol (point + radius), converted to the same units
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
