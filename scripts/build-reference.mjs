/**
 * Builds small reference tables in public/data:
 *   airlines.json     ICAO airline code → [name, IATA, radio callsign, country]
 *                     from OpenFlights (https://openflights.org/data, ODbL), active airlines only
 *   icao-ranges.json  24-bit ICAO address blocks → country of registration
 *                     [[start, end, "FR"], …] from tar1090's table (ICAO Annex 10 Vol III)
 *
 *   npm run data:reference
 */
import { writeFile } from 'node:fs/promises';

const OUT = new URL('../public/data/', import.meta.url).pathname;
const get = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.text();
};

// --- airlines ---------------------------------------------------------------------------
const dat = await get('https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat');
const field = /"((?:[^"\\]|\\.)*)"|\\N|([^,]*)/g;
const airlines = {};
for (const line of dat.split('\n')) {
  if (!line.trim()) continue;
  const cols = [];
  for (const m of line.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)) {
    if (m.index === line.length && m[0] === '') break;
    const v = m[1].startsWith('"') ? m[1].slice(1, -1) : m[1];
    cols.push(v === '\\N' ? '' : v);
  }
  const [, name, , iata, icao, callsign, country, active] = cols;
  if (active !== 'Y' || !/^[A-Z]{3}$/.test(icao ?? '')) continue;
  const clean = (s) => (s && s !== '-' && s !== 'N/A' ? s : '');
  airlines[icao] = [name, /^[A-Z0-9]{2}$/.test(iata) ? iata : '', clean(callsign), clean(country)];
}
void field;
// Current airlines missing from (or marked inactive in) OpenFlights, which is no longer updated.
const SUPPLEMENT = {
  NOZ: ['Norwegian', 'DY', 'NORDIC', 'Norway'],
  NSZ: ['Norwegian Air Sweden', 'D8', 'REDNOSE', 'Sweden'],
  IBK: ['Norwegian Air International', 'D8', 'NORTRANS', 'Ireland'],
  EJU: ['easyJet Europe', 'EC', 'ALPINE', 'Austria'],
  EZS: ['easyJet Switzerland', 'DS', 'TOPSWISS', 'Switzerland'],
  ITY: ['ITA Airways', 'AZ', 'ITARROW', 'Italy'],
  LOG: ['Loganair', 'LM', 'LOGAN', 'United Kingdom'],
  BEL: ['Brussels Airlines', 'SN', 'BEELINE', 'Belgium'],
  RYS: ['Buzz', 'RR', 'MAGIC SUN', 'Poland'],
  RUK: ['Ryanair UK', 'RK', 'BLUE MAX', 'United Kingdom'],
  LDM: ['Lauda Europe', 'OE', 'LAUDA MOTION', 'Malta'],
  WUK: ['Wizz Air UK', 'W9', 'WIZZ GO', 'United Kingdom'],
  WMT: ['Wizz Air Malta', 'W4', 'WIZZ AIR MALTA', 'Malta'],
  EWG: ['Eurowings', 'EW', 'EUROWINGS', 'Germany'],
  CLH: ['Lufthansa CityLine', 'CL', 'HANSALINE', 'Germany'],
  DLA: ['Air Dolomiti', 'EN', 'DOLOMITI', 'Italy'],
  VOE: ['Volotea', 'V7', 'VOLOTEA', 'Spain'],
  TVF: ['Transavia France', 'TO', 'FRANCE SOLEIL', 'France'],
  SXS: ['SunExpress', 'XQ', 'SUNEXPRESS', 'Turkey'],
  PGT: ['Pegasus Airlines', 'PC', 'SUNTURK', 'Turkey'],
  AJA: ['AJet', 'VF', 'ANATOLIAN', 'Turkey'],
  EXS: ['Jet2', 'LS', 'CHANNEX', 'United Kingdom'],
  TOM: ['TUI Airways', 'BY', 'TOMSON', 'United Kingdom'],
  FHY: ['Freebird Airlines', 'FH', 'FREEBIRD', 'Turkey'],
  CTN: ['Croatia Airlines', 'OU', 'CROATIA', 'Croatia'],
  ENT: ['Enter Air', 'E4', 'ENTER', 'Poland'],
  SKW: ['SkyWest Airlines', 'OO', 'SKYWEST', 'United States'],
  RPA: ['Republic Airways', 'YX', 'BRICKYARD', 'United States'],
  ENY: ['Envoy Air', 'MQ', 'ENVOY', 'United States'],
  FFT: ['Frontier Airlines', 'F9', 'FRONTIER FLIGHT', 'United States'],
  NKS: ['Spirit Airlines', 'NK', 'SPIRIT WINGS', 'United States'],
  FDX: ['FedEx', 'FX', 'FEDEX', 'United States'],
  UPS: ['UPS Airlines', '5X', 'UPS', 'United States'],
  GEC: ['Lufthansa Cargo', 'LH', 'LUFTHANSA CARGO', 'Germany'],
  BCS: ['European Air Transport', 'QY', 'EUROTRANS', 'Germany'],
  QFA: ['Qantas', 'QF', 'QANTAS', 'Australia'],
  VIR: ['Virgin Atlantic', 'VS', 'VIRGIN', 'United Kingdom'],
};
for (const [icao, v] of Object.entries(SUPPLEMENT)) airlines[icao] ??= v;
await writeFile(`${OUT}airlines.json`, JSON.stringify(airlines));

// --- ICAO address ranges ----------------------------------------------------------------
const flags = await get('https://raw.githubusercontent.com/wiedehopf/tar1090/master/html/flags.js');
const ranges = [];
for (const m of flags.matchAll(/start:\s*0x([0-9A-Fa-f]+),\s*end:\s*0x([0-9A-Fa-f]+),\s*country:\s*"[^"]*",\s*country_code:\s*"([a-z]{2})"/g)) {
  ranges.push([parseInt(m[1], 16), parseInt(m[2], 16), m[3].toUpperCase()]);
}
ranges.sort((a, b) => a[0] - b[0]);
await writeFile(`${OUT}icao-ranges.json`, JSON.stringify(ranges));

console.log(`airlines: ${Object.keys(airlines).length}, ICAO ranges: ${ranges.length}`);
