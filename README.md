# SkyBrief

*A YOENIX Labs project: software engineering for aviation.*

Live air-traffic picture for pilots: a full-screen dark "glass cockpit" map of aircraft from
[adsb.fi](https://adsb.fi) (refreshed every 3 seconds), the [OpenSky Network](https://opensky-network.org)
or [adsb.lol](https://adsb.lol) (every 15 seconds).

- Plane icons rotated to true track, coloured by altitude band
- Click an aircraft → side panel with callsign, altitude / flight level, ground speed, heading and vertical speed
  (plus squawk, with an alert for 7500/7600/7700), and a 3-minute projected track on the map
- Callsign labels at close zoom, hover tooltip, `Esc` closes the panel, bottom sheet on phones
- **Every airport in the world** (~49,000 from OurAirports): major airports at once, small airfields
  as you zoom in. Click one for its METAR / TAF and flight category (VFR, MVFR, IFR, LIFR), the best
  runway for the current wind with head/crosswind, runways, frequencies, traffic nearby, winds
  aloft, local time, sunrise / sunset, and links to charts
- **Click anywhere** (any city, country or patch of ocean) for a location briefing: place name, model
  weather (wind, gusts, visibility, cloud layers, freezing level, convection, icing risk), winds
  aloft from 5,000 ft to FL340, the nearest airports and weather report, traffic overhead, daylight
  and country facts
- **Runways** drawn to scale from zoom 10, coloured by surface, with designators up close
- Airline logos, registration-country flags and aircraft silhouettes by type (airliner,
  wide-body, business jet, light aircraft, helicopter, glider), military flag
- **Weather maps**, each with a legend that explains it, its units, its time and the value under
  the cursor:
  - observed: radar, METAR flight categories (VFR / MVFR / IFR / LIFR) at ~5,000 stations
    worldwide, SIGMETs (thunderstorms, turbulence, icing, volcanic ash…)
  - forecast model, whole world: wind with moving particles and temperature at SFC, FL050, FL100,
    FL180, FL300, FL340, FL390; clouds, precipitation, pressure with isobars, visibility, freezing
    level, thunderstorm potential (CAPE)
  - map styles: dark, satellite, terrain
- **FIR boundaries**, and the FIR (plus upper / lower airspace) of every aircraft, airport and place
- **Filters**: callsign / registration / type, altitude band, kind of aircraft, on the ground,
  military, emergencies (7500 / 7600 / 7700)
- **Trails**: where each aircraft has flown since the page opened, coloured by altitude
- **3D view**: satellite imagery on real terrain under a sky lit by the real sun, 3D buildings,
  runways and airport names; every aircraft as a 3D model of its type (airliner, wide-body,
  business jet, light aircraft, helicopter, glider) at its real altitude, banking and climbing,
  gliding smoothly between updates. **Follow** a flight from behind or ride in the **cockpit**;
  on-screen buttons zoom, tilt and turn the camera
- **Search** airports (ICAO, IATA, name), cities and places, and flights in view; press `/`
- **Locate me**, a **day / night** overlay, live motion between updates
- Zoom level readout with +/−, a scale bar in NM and km, and the coordinates under the cursor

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
api/metar.ts                 aviationweather.gov proxy (no CORS there): METAR / TAF by station, every
                             station worldwide (?all=1), SIGMETs (?sigmets=1); a Vercel Function
worker/                      The same proxies as a Cloudflare Worker, with CORS (backup)
scripts/build-airports.mjs   Turns OurAirports CSVs into public/data (npm run data:airports)
scripts/build-firs.mjs       FIR outlines from the VATSpy Data Project (npm run data:firs)
scripts/build-reference.mjs  Airline table and ICAO address → country ranges (npm run data:reference)
public/data/                 airports.json (major), airports-small.json, ap/<country>.json (runways,
                             frequencies), runways.json (geometry), firs.json, airlines.json, icao-ranges.json
server/openskyProxy.ts       Vite plugin that runs the same proxy in dev / preview
src/
  main.tsx, App.tsx          Entry + top-level state (selection: aircraft / airport / point; search; locate)
  types.ts                   Aircraft, BBox, FeedStatus, Selection
  api/source.ts              Picks the data source (VITE_DATA_SOURCE)
  api/opensky.ts             fetch + parse OpenSky state vectors; RateLimitError on 429
  api/adsblol.ts             fetch + parse adsb.fi / adsb.lol (point + radius), converted to the same units
  api/metar.ts               METAR + TAF client, flight category, ceiling
  api/place.ts               Open-Meteo weather + winds aloft, place search; BigDataCloud reverse geocoding
  data/airports.ts           Airport loading (tiered), search, nearest airports, distance / bearing
  data/firs.ts               FIR loading and point-in-FIR lookup
  data/reference.ts          Airline from callsign, radio callsign, country from ICAO address
  lib/filters.ts             Traffic filter
  weather/modes.ts           Every weather map: explanation, variables, colour scale, legend ticks
  weather/grid.ts            Open-Meteo values on a lattice around the view (cached, chunked)
  weather/store.ts           Weather status and cursor readout for the legend
  hooks/useAsync.ts          Load-on-key-change with abort, for the briefing panels
  hooks/useAircraftFeed.ts   Polling for the current view (3 s adsb.fi, 15 s otherwise) (no overlap, backoff, pauses when tab hidden)
  hooks/useNow.ts            1 s ticker for small leaf components (clocks, "last contact")
  map/basemap.ts             Dark basemap (Esri, no key) with OpenStreetMap fallback; VITE_TILE_URL to override
  map/AircraftLayer.ts       Custom Leaflet layer: draws every aircraft on one canvas, hit-tests clicks
  map/AirportLayer.ts        ~49,000 airports on one canvas (pre-projected), zoom tiers, label collision
  map/terminator.ts          Day / night shading from the sun's position
  map/weather.ts             RainViewer precipitation radar
  map/WeatherLayer.ts        Weather maps: interpolated colour fields, isobars, wind particles, stations, SIGMETs
  map/FirLayer.ts            FIR outlines and labels
  map/trails.ts              Position history per aircraft
  map/shapes.ts              Aircraft silhouettes by type
  map3d/Map3D.tsx            3D view (MapLibre + deck.gl, loaded on demand): sky, motion, follow camera
  map3d/models.ts            3D aircraft models by type, built in code
  components/MapView.tsx     Creates the Leaflet map once; decides what a click means (aircraft, airport, point)
  components/MapInfo.tsx     Zoom level, NM scale bar, cursor coordinates
  components/SearchBox.tsx   Airports, places and flights in one box
  components/AircraftPanel.tsx  Selected-aircraft instruments
  components/AirportPanel.tsx   Airport briefing; PointPanel.tsx: briefing for any point
  components/briefing.tsx    METAR block, runway wind, winds aloft, traffic list, sun and time
  components/Hud.tsx         Top status bar + altitude legend
  lib/units.ts               m→ft, m/s→kt/fpm, FL, heading format, altitude colours
  styles.css                 Glass-cockpit theme
```

## Data sources and credits

Traffic: adsb.fi (personal, non-commercial use). Airports: [OurAirports](https://ourairports.com/data/)
(public domain). METAR / TAF: [aviationweather.gov](https://aviationweather.gov). Model weather and
place search: [Open-Meteo](https://open-meteo.com) (free for non-commercial use). Reverse geocoding:
[BigDataCloud](https://www.bigdatacloud.com). Radar: RainViewer. SIGMETs and station reports:
aviationweather.gov. FIR boundaries: [VATSpy Data Project](https://github.com/vatsimnetwork/vatspy-data-project)
(CC BY-SA 4.0, so `public/data/firs.json` is CC BY-SA 4.0 too). Airlines: OpenFlights. Airline logos:
Kiwi.com. Flags: [flag-icons](https://github.com/lipis/flag-icons). Map: Esri / OpenStreetMap; 3D
imagery: Esri World Imagery; 3D terrain: Mapzen terrain tiles on AWS Open Data; 3D buildings:
[OpenFreeMap](https://openfreemap.org) / OpenStreetMap; 3D rendering: MapLibre GL and deck.gl.

**Not for navigation.** SkyBrief is an awareness tool, not an approved source of flight information.
