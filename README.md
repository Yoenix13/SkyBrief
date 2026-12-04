<div align="center">

<img src="docs/logo.svg" width="88" alt="SkyBrief logo">

# SkyBrief

**Live air traffic, weather and airspace for pilots, in 2D and 3D.**

*A YOENIX Labs project: software engineering for aviation.*

[**Open the live app →**](https://skybrief-olive.vercel.app)

![React](https://img.shields.io/badge/React_19-20232a?logo=react&logoColor=61dafb)
![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite_8-646cff?logo=vite&logoColor=white)
![Leaflet](https://img.shields.io/badge/Leaflet-199900?logo=leaflet&logoColor=white)
![MapLibre](https://img.shields.io/badge/MapLibre_GL-396cb2?logo=maplibre&logoColor=white)
![deck.gl](https://img.shields.io/badge/deck.gl-0b1220)
![Vercel](https://img.shields.io/badge/Vercel-000000?logo=vercel&logoColor=white)
![Data: adsb.fi](https://img.shields.io/badge/traffic-adsb.fi-36e3c4)

<img src="docs/screenshots/demo.webp" width="880" alt="SkyBrief: live traffic over East Asia loading busiest areas first, then a Japan Airlines departure from Tokyo Haneda selected, its trail growing as it climbs, then the 3D follow camera behind it">

<sub>East Asia loading busiest areas first · JAL521 picked from the search · five minutes of its climb out of Haneda in time-lapse, the trail coloured by altitude · then the 3D <b>Follow</b> camera behind it. Recorded from the app with real data.</sub>

</div>

---

## Highlights

| | |
|---|---|
| ✈️ **Every aircraft, live** | Thousands of flights refreshed every 3 seconds, gliding smoothly between updates, coloured by altitude; zoomed out, the busiest areas load first |
| 🧭 **Exact flight path** | The selected flight's trail with every turn, coloured by the altitude flown, and a grey line to its departure and destination |
| 🛰️ **Realistic 3D** | Satellite imagery on real terrain, a sky lit by the real sun, 3D buildings, runways and a 3D model for each type of aircraft |
| 🎥 **Follow & cockpit cameras** | Chase any flight from behind or ride in the cockpit; drag to look around |
| 🌦️ **Aviation weather** | Radar, METAR flight categories, SIGMETs, wind and temperature at flight levels, clouds, isobars, icing, thunderstorms, each with a legend that explains it |
| 🛬 **49,000 airports** | METAR / TAF, best runway for the wind, frequencies, charts, traffic nearby |
| 🚕 **Airport diagrams + GPS taxi** | Zoom in on any airport for taxiways, signs, holding points, aprons and stands; follow your own GPS position on them |
| 🗺️ **Airspace** | FIR / UIR boundaries, and the FIR of every flight, airport and place |
| 📍 **Brief anywhere** | Click any point on Earth for a weather and winds-aloft briefing |
| 🔎 **Find & filter** | Search airports, places and flights; filter by altitude, type, military, emergencies |

## Screenshots

### 3D view

<table>
<tr>
<td width="50%"><img src="docs/screenshots/3d-follow.jpg" alt="Follow camera behind a Skymark Boeing 737 over the mountains west of Tokyo"><br><sub><b>Follow camera.</b> Chasing a Skymark 737 from Tokyo Haneda to Kobe, with its trail in the air.</sub></td>
<td width="50%"><img src="docs/screenshots/3d-overview.jpg" alt="Tokyo Bay in 3D with live traffic, airport names and altitude lines"><br><sub><b>Overview.</b> Tokyo Bay with live traffic, airport names and a line from each aircraft to the ground.</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/3d-airport.jpg" alt="Tokyo Haneda airport in 3D with runways drawn on the ground and aircraft at the gates"><br><sub><b>Airports in 3D.</b> Haneda with runways drawn on the ground and aircraft at the gates.</sub></td>
<td><img src="docs/screenshots/3d-cockpit.jpg" alt="Cockpit view from an airliner over Japan"><br><sub><b>Cockpit view.</b> The pilot's view from the selected flight, with the sky at the real time of day.</sub></td>
</tr>
</table>

### Live map

<table>
<tr>
<td width="50%"><img src="docs/screenshots/flight-path.jpg" alt="Japan Airlines JAL521 climbing out of Tokyo Haneda with its trail curving over Tokyo Bay, coloured by altitude"><br><sub><b>Flight path.</b> JAL521 out of Haneda: the trail curves over Tokyo Bay, green to teal as it climbs; the grey line runs to Sapporo.</sub></td>
<td width="50%"><img src="docs/screenshots/traffic-wide.jpg" alt="Europe at zoom 4 with over 2,000 live aircraft"><br><sub><b>Wide views.</b> Over 2,000 aircraft across Europe: zoomed out, the busiest areas are loaded first.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/map.jpg" alt="Dark map of the Benelux and western Germany full of live traffic coloured by altitude"><br><sub><b>Live traffic.</b> Every aircraft over western Europe, coloured by altitude band, with callsigns and airports.</sub></td>
<td width="50%"><img src="docs/screenshots/flight.jpg" alt="British Airways flight from Hong Kong to London Heathrow selected, with route, altitude, speed and track"><br><sub><b>Flight details.</b> Route, progress, instruments, airline and aircraft for a British Airways A35K into Heathrow.</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/airport.jpg" alt="London Heathrow briefing panel with METAR, TAF, best runway for the wind"><br><sub><b>Airport briefing.</b> Heathrow METAR and TAF, flight category, and the best runway for the wind.</sub></td>
<td><img src="docs/screenshots/categories.jpg" alt="Europe with thousands of airport weather reports coloured VFR, MVFR, IFR, LIFR"><br><sub><b>Flight categories.</b> About 5,000 airport weather reports worldwide, coloured VFR / MVFR / IFR / LIFR.</sub></td>
</tr>
<tr>
<td colspan="2"><img src="docs/screenshots/firs.jpg" alt="FIR boundaries over Europe with codes and names"><br><sub><b>Airspace.</b> Flight Information Region boundaries with their codes and names.</sub></td>
</tr>
</table>

## All features

<details open>
<summary><b>Traffic</b></summary>

- Live aircraft from [adsb.fi](https://adsb.fi) (every 3 s), the [OpenSky Network](https://opensky-network.org)
  or [adsb.lol](https://adsb.lol) (every 15 s), across the whole visible map; zoomed out to a
  continent, the busiest areas (by airline airports) load first
- Icons rotated to true track and coloured by altitude band, moving smoothly between updates
- Click an aircraft for callsign, route, altitude / flight level, ground speed, heading, vertical
  speed, squawk (with an alert for 7500 / 7600 / 7700), airline logo, registration-country flag
  and aircraft type, plus a 3-minute projected track
- **Schedule** from [AirLabs](https://airlabs.co): scheduled, estimated and actual departure and
  arrival times, delays, terminals, gates and baggage belt
- **Flight path**: the selected flight's exact path, every turn and holding pattern included,
  coloured by the altitude flown; from takeoff when the OpenSky Network has the flight's track,
  otherwise from when SkyBrief first saw it. The thin grey line to the airports is the route.
  The selected flight's area keeps loading however far you zoom out
- **Trails**: where every aircraft has flown since the page opened, coloured by altitude
- **Filters**: callsign / registration / type, altitude band, kind of aircraft, on the ground,
  military, emergencies
</details>

<details open>
<summary><b>3D view</b></summary>

- Satellite imagery on real terrain under a sky lit by the real sun: day, golden hour, dusk, night
- 3D buildings close up, runways drawn on the ground, airport names
- A 3D model for each type of aircraft (airliner, wide-body, business jet, light aircraft,
  helicopter, glider) at its real altitude, climbing, descending and banking in turns
- **Follow** a flight from behind or ride in the **cockpit**: drag to look around, scroll for
  distance, `Esc` to stop
- On-screen buttons to zoom, tilt, turn and point north
</details>

<details open>
<summary><b>Airports and places</b></summary>

- **Every airport in the world** (~49,000 from OurAirports): METAR / TAF and flight category, the
  best runway for the current wind with head / crosswind, runways, frequencies, traffic nearby,
  winds aloft, local time, sunrise / sunset, and links to charts
- **Runways** drawn to scale from zoom 10, coloured by surface, with designators up close
- **Airport diagram** from zoom 13 (or *Airport diagram* in the airport panel), from OpenStreetMap:
  taxiways at their real width with yellow centrelines and black-and-yellow location signs,
  runways with red designator signs, holding points, aprons, terminals and hangars, gates and
  stands, windsocks; zoom up to 19
- **Taxi mode**: follows your device's GPS on the diagram with an own-ship arrow, ground speed,
  track and GPS accuracy; says which taxiway, runway or stand you are on, warns of a holding point
  or runway ahead, and flashes red when on a runway. *A situational-awareness aid only, not for
  navigation: OpenStreetMap data is volunteer-made and may be incomplete or out of date.*
- **Click anywhere** (a city, a country, the open ocean) for a briefing: place name, model weather
  (wind, gusts, visibility, cloud layers, freezing level, convection, icing risk), winds aloft from
  5,000 ft to FL340, the nearest airports and their weather, traffic overhead, daylight
</details>

<details open>
<summary><b>Weather and airspace</b></summary>

Each weather map has a legend that explains it, its units, its time and the value under the cursor.

- Observed: radar, METAR flight categories (VFR / MVFR / IFR / LIFR) at ~5,000 stations worldwide,
  SIGMETs (thunderstorms, turbulence, icing, volcanic ash…)
- Forecast model, whole world: wind with moving particles and temperature at SFC, FL050, FL100,
  FL180, FL300, FL340 and FL390; clouds, precipitation, pressure with isobars, visibility,
  freezing level, thunderstorm potential (CAPE)
- **FIR boundaries**, and the FIR (plus upper / lower airspace) of every aircraft, airport and place
- Map styles: dark, satellite, terrain; **day / night** overlay
</details>

<details open>
<summary><b>Getting around</b></summary>

- **Search** airports (ICAO, IATA, name), cities and places, and flights in view; press `/`
- **Locate me**; zoom level with +/−, a scale bar in NM and km, and the coordinates under the cursor
- Works on phones, with a bottom sheet for details
</details>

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

### Flight schedules (AirLabs)

Set **`AIRLABS_API_KEY`** (a free key from [airlabs.co](https://airlabs.co)) in `.env` or in Vercel's
environment variables. `api/schedule.ts` deploys as a Vercel Function serving `/api/schedule` and keeps
the key on the server. The free plan allows 1,000 requests a month, so the app asks only when a flight
panel is opened, only for airline callsigns, and answers are cached for 20 minutes (in the function and
on Vercel's CDN, shared by every viewer). Without a key the schedule card simply doesn't appear.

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
api/schedule.ts              AirLabs flight schedule proxy (key server-side, 20 min cache); a Vercel Function
api/track.ts                 Flight path since takeoff (OpenSky tracks API, cut to the current flight); a Vercel Function
api/layout.ts                Airport ground layout from OpenStreetMap (Overpass), compacted, cached a week; a Vercel Function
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
  api/schedule.ts            Flight schedule client (AirLabs, via /api/schedule)
  api/track.ts               Loads the selected flight's path since takeoff into its trail
  api/metar.ts               METAR + TAF client, flight category, ceiling
  api/place.ts               Open-Meteo weather + winds aloft, place search; BigDataCloud reverse geocoding
  data/airports.ts           Airport loading (tiered), search, nearest airports, distance / bearing
  data/firs.ts               FIR loading and point-in-FIR lookup
  data/airportLayout.ts      Airport layout client (via /api/layout)
  data/reference.ts          Airline from callsign, radio callsign, country from ICAO address
  lib/filters.ts             Traffic filter
  weather/modes.ts           Every weather map: explanation, variables, colour scale, legend ticks
  weather/grid.ts            Open-Meteo values on a lattice around the view (cached, chunked)
  weather/store.ts           Weather status and cursor readout for the legend
  hooks/useAsync.ts          Load-on-key-change with abort, for the briefing panels
  hooks/useAircraftFeed.ts   Polling for the current view (3 s adsb.fi, 15 s otherwise) (no overlap, backoff, pauses when tab hidden)
  hooks/useTiledFeed.ts      Traffic for large views in 250 NM cells, busiest first when there are too many
  hooks/useGpsTrack.ts       Continuous device GPS for taxi mode (speed and track, also from movement)
  hooks/useNow.ts            1 s ticker for small leaf components (clocks, "last contact")
  map/basemap.ts             Dark basemap (Esri, no key) with OpenStreetMap fallback; VITE_TILE_URL to override
  map/AircraftLayer.ts       Custom Leaflet layer: draws every aircraft on one canvas, hit-tests clicks
  map/AirportLayer.ts        ~49,000 airports on one canvas (pre-projected), zoom tiers, label collision
  map/AirportLayoutLayer.ts  Airport diagram (taxiways, signs, holding points, stands) and "where am I on it"
  map/OwnshipLayer.ts        GPS own-ship arrow and accuracy circle
  map/terminator.ts          Day / night shading from the sun's position
  map/weather.ts             RainViewer precipitation radar
  map/WeatherLayer.ts        Weather maps: interpolated colour fields, isobars, wind particles, stations, SIGMETs
  map/FirLayer.ts            FIR outlines and labels
  map/trails.ts              Position history per aircraft
  map/trailColors.ts         Trail colours (by altitude)
  map/shapes.ts              Aircraft silhouettes by type
  map3d/Map3D.tsx            3D view (MapLibre + deck.gl, loaded on demand): sky, motion, follow camera
  map3d/models.ts            3D aircraft models by type, built in code
  components/MapView.tsx     Creates the Leaflet map once; decides what a click means (aircraft, airport, point)
  components/MapInfo.tsx     Zoom level, NM scale bar, cursor coordinates
  components/SearchBox.tsx   Airports, places and flights in one box
  components/AircraftPanel.tsx  Selected-aircraft instruments
  components/AirportPanel.tsx   Airport briefing; PointPanel.tsx: briefing for any point
  components/briefing.tsx    METAR block, runway wind, winds aloft, traffic list, sun and time
  components/TaxiCard.tsx    Taxi mode card: GS, track, taxiway / runway / stand, warnings
  components/Hud.tsx         Top status bar + altitude legend
  lib/units.ts               m→ft, m/s→kt/fpm, FL, heading format, altitude colours
  styles.css                 Glass-cockpit theme
```

## Data sources and credits

Traffic: adsb.fi (personal, non-commercial use). Flight schedules: [AirLabs](https://airlabs.co). Airports: [OurAirports](https://ourairports.com/data/)
(public domain). Airport layouts: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL), via the Overpass API. METAR / TAF: [aviationweather.gov](https://aviationweather.gov). Model weather and
place search: [Open-Meteo](https://open-meteo.com) (free for non-commercial use). Reverse geocoding:
[BigDataCloud](https://www.bigdatacloud.com). Radar: RainViewer. SIGMETs and station reports:
aviationweather.gov. FIR boundaries: [VATSpy Data Project](https://github.com/vatsimnetwork/vatspy-data-project)
(CC BY-SA 4.0, so `public/data/firs.json` is CC BY-SA 4.0 too). Airlines: OpenFlights. Airline logos:
Kiwi.com. Flags: [flag-icons](https://github.com/lipis/flag-icons). Map: Esri / OpenStreetMap; 3D
imagery: Esri World Imagery; 3D terrain: Mapzen terrain tiles on AWS Open Data; 3D buildings:
[OpenFreeMap](https://openfreemap.org) / OpenStreetMap; 3D rendering: MapLibre GL and deck.gl.

**Not for navigation.** SkyBrief is an awareness tool, not an approved source of flight information.
