/**
 * Builds the airport data SkyBrief serves from public/data, from OurAirports
 * (https://ourairports.com/data/, public domain).
 *
 *   npm run data:airports            downloads the CSVs and rewrites public/data
 *   npm run data:airports -- <dir>   uses CSVs already in <dir>
 *
 * Output:
 *   airports.json        large + medium airports, loaded at start   { countries, rows }
 *   airports-small.json  small airfields and seaplane bases, loaded when zoomed in
 *   ap/<CC>.json         runways, frequencies and links per country, loaded on click
 *   runways.json         runway geometry for drawing, loaded when zoomed in close
 *                        { r: [lat1, lon1, lat2, lon2, widthFt, kind, …], id: ["09L/27R", …] }
 *                        kind: 0 paved, 1 unpaved, 2 water, +4 = position estimated
 *
 * Row: [ident, icao, iata, name, lat, lon, elevFt, type, country, city, scheduled]
 *   type: 0 large, 1 medium, 2 small, 3 seaplane base. Heliports and closed fields are left out.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const SRC = 'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main';
const OUT = new URL('../public/data/', import.meta.url).pathname;
const TYPES = { large_airport: 0, medium_airport: 1, small_airport: 2, seaplane_base: 3 };

async function load(name) {
  const dir = process.argv[2];
  if (dir) return readFile(join(dir, `${name}.csv`), 'utf8');
  const res = await fetch(`${SRC}/${name}.csv`);
  if (!res.ok) throw new Error(`${name}.csv: HTTP ${res.status}`);
  return res.text();
}

/** Minimal RFC 4180 CSV parser → array of objects keyed by the header row. */
function parse(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (field += '"'), i++;
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') row.push(field), (field = '');
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field), rows.push(row), (row = []), (field = '');
    } else field += c;
  }
  if (field || row.length) row.push(field), rows.push(row);
  const [head, ...body] = rows;
  return body.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const num = (s, dp) => (s === '' ? null : dp == null ? Math.round(Number(s)) : Number(Number(s).toFixed(dp)));

const [airports, runways, freqs, countries, regions] = await Promise.all(
  ['airports', 'runways', 'airport-frequencies', 'countries', 'regions'].map(async (n) => parse(await load(n))),
);

const regionName = Object.fromEntries(regions.map((r) => [r.code, r.name]));
const countryInfo = Object.fromEntries(countries.map((c) => [c.code, { name: c.name, continent: c.continent, n: [0, 0, 0, 0] }]));

const major = [];
const small = [];
const details = {}; // country → ident → details
const kept = new Set();

for (const a of airports) {
  const type = TYPES[a.type];
  if (type === undefined) continue;
  const icao = a.icao_code || a.gps_code || '';
  // Airports in Western Sahara (Laayoune, Dakhla, Smara…) are run by Morocco's airport authority
  // (ONDA) under Morocco's ICAO prefix GM, so SkyBrief lists them under Morocco.
  if (a.iso_country === 'EH') a.iso_country = 'MA';
  const row = [
    a.ident,
    icao === a.ident ? '' : icao,
    a.iata_code,
    a.name,
    num(a.latitude_deg, 4),
    num(a.longitude_deg, 4),
    num(a.elevation_ft),
    type,
    a.iso_country,
    a.municipality,
    a.scheduled_service === 'yes' ? 1 : 0,
  ];
  (type <= 1 ? major : small).push(row);
  kept.add(a.ident);
  countryInfo[a.iso_country] && countryInfo[a.iso_country].n[type]++;
  const d = {};
  const region = regionName[a.iso_region];
  if (region && region !== '(unassigned)') d.region = region;
  if (a.wikipedia_link) d.wiki = a.wikipedia_link;
  if (a.home_link) d.web = a.home_link;
  (details[a.iso_country] ??= {})[a.ident] = d;
}

delete countryInfo.EH; // listed under Morocco above

// Biggest first, so the map draws major airports on top.
major.sort((a, b) => a[7] - b[7] || b[10] - a[10]);

const countryOf = {};
for (const [cc, list] of Object.entries(details)) for (const id of Object.keys(list)) countryOf[id] = cc;

// Runway geometry: exact ends where known; for single-runway fields without them, laid out
// from the field's position, the runway's length and heading (flagged as estimated).
const airportPos = Object.fromEntries(airports.map((a) => [a.ident, [Number(a.latitude_deg), Number(a.longitude_deg)]]));
const openRunways = runways.filter((r) => r.closed !== '1' && countryOf[r.airport_ident]);
const perAirport = {};
for (const r of openRunways) perAirport[r.airport_ident] = (perAirport[r.airport_ident] ?? 0) + 1;
const geo = [];
const geoIds = [];
const surfaceKind = (s) => (/WAT/i.test(s) ? 2 : /ASP|CON|BIT|PEM|TAR|PAV|BRI|MAC|SEAL|HARD/i.test(s) ? 0 : 1);
for (const r of openRunways) {
  let ends = null;
  let est = 0;
  if (r.le_latitude_deg && r.he_latitude_deg) {
    ends = [r.le_latitude_deg, r.le_longitude_deg, r.he_latitude_deg, r.he_longitude_deg].map(Number);
  } else if (perAirport[r.airport_ident] === 1 && r.length_ft) {
    const hdg = r.le_heading_degT !== '' ? Number(r.le_heading_degT) : parseInt(r.le_ident, 10) * 10;
    const pos = airportPos[r.airport_ident];
    if (Number.isFinite(hdg) && pos && Number.isFinite(pos[0])) {
      const halfM = (Number(r.length_ft) * 0.3048) / 2;
      const dLat = (halfM * Math.cos((hdg * Math.PI) / 180)) / 111_320;
      const dLon = (halfM * Math.sin((hdg * Math.PI) / 180)) / (111_320 * Math.cos((pos[0] * Math.PI) / 180));
      ends = [pos[0] - dLat, pos[1] - dLon, pos[0] + dLat, pos[1] + dLon];
      est = 4;
    }
  }
  if (!ends || ends.some((v) => !Number.isFinite(v))) continue;
  geo.push(...ends.map((v) => Number(v.toFixed(5))), num(r.width_ft) ?? 0, surfaceKind(r.surface) + est);
  geoIds.push([r.le_ident, r.he_ident].filter(Boolean).join('/'));
}

for (const r of runways) {
  const cc = countryOf[r.airport_ident];
  if (!cc || r.closed === '1') continue;
  // [leIdent, heIdent, lengthFt, widthFt, surface, lighted, leHeadingTrue]
  (details[cc][r.airport_ident].rw ??= []).push([
    r.le_ident,
    r.he_ident,
    num(r.length_ft),
    num(r.width_ft),
    r.surface,
    r.lighted === '1' ? 1 : 0,
    num(r.le_heading_degT),
  ]);
}
for (const f of freqs) {
  const cc = countryOf[f.airport_ident];
  if (!cc) continue;
  // [type, description, MHz]
  (details[cc][f.airport_ident].fq ??= []).push([f.type, f.description, Number(f.frequency_mhz)]);
}

await rm(join(OUT, 'ap'), { recursive: true, force: true }); // only what this script owns
await mkdir(join(OUT, 'ap'), { recursive: true });
const countriesOut = Object.fromEntries(
  Object.entries(countryInfo).map(([cc, c]) => [cc, [c.name, c.continent, ...c.n]]),
);
await writeFile(join(OUT, 'airports.json'), JSON.stringify({ countries: countriesOut, rows: major }));
await writeFile(join(OUT, 'airports-small.json'), JSON.stringify({ rows: small }));
await writeFile(join(OUT, 'runways.json'), JSON.stringify({ r: geo, id: geoIds }));
for (const [cc, list] of Object.entries(details)) {
  await writeFile(join(OUT, 'ap', `${cc || 'XX'}.json`), JSON.stringify(list));
}
console.log(`airports: ${major.length} major, ${small.length} small, ${Object.keys(details).length} countries, ${geoIds.length} runways drawn`);
