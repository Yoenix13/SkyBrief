#!/usr/bin/env node
/**
 * Builds public/data/firs.json: Flight Information Region (FIR) outlines for the map.
 *
 * Source: the VATSpy Data Project (https://github.com/vatsimnetwork/vatspy-data-project),
 * licensed CC BY-SA 4.0, so public/data/firs.json is CC BY-SA 4.0 too. The outlines follow the
 * real-world FIRs; sub-sectors (ids with a dash) are left out.
 *
 *   node scripts/build-firs.mjs            download and build
 *   node scripts/build-firs.mjs <dir>      build from Boundaries.geojson + VATSpy.dat in <dir>
 *
 * Output: { f: [[id, name, oceanic 0|1, labelLat, labelLon, [ring, ...]], ...] }
 * where each ring is a flat [lat, lon, lat, lon, ...] list, simplified to ~2 km.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = 'https://raw.githubusercontent.com/vatsimnetwork/vatspy-data-project/master';
const TOLERANCE = 0.02; // degrees

async function load(name) {
  const dir = process.argv[2];
  if (dir) return readFile(join(dir, name), 'utf8');
  const r = await fetch(`${SRC}/${name}`);
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return r.text();
}

/** Douglas–Peucker on [lon, lat] points. */
function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [x1, y1] = pts[a];
    const [x2, y2] = pts[b];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1e-12;
    let best = -1;
    let bestD = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / len;
      if (d > bestD) (bestD = d), (best = i);
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Readable FIR name: "Langen Radar" → "Langen". */
const cleanName = (n) =>
  n
    .split(' - ')
    .at(-1)
    .replace(/\s*\([^)]*FL\d+[^)]*\)/i, '')
    .replace(/\s+(Radar|Radio|Control|Center|Centre|ACC|Information|Info|Approach)$/i, '')
    .trim();

const geo = JSON.parse(await load('Boundaries.geojson'));
const dat = await load('VATSpy.dat');

// Names from the [FIRs] section: prefer the entry without a callsign prefix (the main one).
const names = new Map();
const rawNames = new Map();
let section = '';
for (const line of dat.split(/\r?\n/)) {
  if (line.startsWith('[')) section = line;
  if (section !== '[FIRs]' || !line || line.startsWith(';') || line.startsWith('[')) continue;
  const [icao, name, prefix, boundary] = line.split('|');
  const id = boundary || icao;
  // Best name: the FIR's own entry (code = boundary id), without a sector callsign prefix.
  const score = (icao === id ? 2 : 0) + (prefix ? 0 : 1);
  if (!names.has(id) || score > names.get(id).score) {
    names.set(id, { name: cleanName(name), score });
    rawNames.set(id, name);
  }
}

function ringsOf(f) {
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const rings = [];
  for (const poly of polys) {
    // A closed ring starts and ends on the same point: simplify each half on its own.
    const r = poly[0];
    const mid = Math.floor(r.length / 2);
    const ring = [...simplify(r.slice(0, mid + 1), TOLERANCE).slice(0, -1), ...simplify(r.slice(mid), TOLERANCE)];
    if (ring.length < 4) continue;
    rings.push(ring.flatMap(([lon, lat]) => [+lat.toFixed(3), +lon.toFixed(3)]));
  }
  return rings;
}

const australia = {};
const NOT_A_FIR = /\bTMA\b|FIS only|Military|\d{3}\.\d|Approach|Terminal/i;
const skipped = [];
const out = [];
const seen = new Set();
for (const f of geo.features) {
  const p = f.properties;
  if (p.id.includes('-') || seen.has(p.id)) continue;
  seen.add(p.id);
  // VATSIM groupings and sectors that are not real FIRs: non-ICAO ids (ADR, NAT, UKR…),
  // "…XX" placeholders, and sector names (TMA, FIS only, military, radio frequencies…).
  const raw = rawNames.get(p.id) ?? '';
  // Australia is split into sectors only: merge them into the Melbourne and Brisbane FIRs.
  const au = /^Y/.test(p.id) && /^(Melbourne|Brisbane)/.exec(raw);
  if (au) {
    const id = au[1] === 'Melbourne' ? 'YMMM' : 'YBBB';
    if (!australia[id]) australia[id] = { name: au[1], rings: [] };
    australia[id].rings.push(...ringsOf(f));
    continue;
  }
  if (!/^[A-Z]{4}$/.test(p.id) || /XX$/.test(p.id) || NOT_A_FIR.test(raw)) {
    skipped.push(p.id);
    continue;
  }
  const rings = ringsOf(f);
  if (!rings.length) continue;
  out.push([p.id, names.get(p.id)?.name ?? p.id, p.oceanic === '1' ? 1 : 0, +(+p.label_lat).toFixed(2), +(+p.label_lon).toFixed(2), rings]);
}
const AU_LABEL = { YMMM: [-31, 128], YBBB: [-21, 144] };
for (const [id, { name, rings }] of Object.entries(australia)) out.push([id, name, 0, ...AU_LABEL[id], rings]);
out.sort((a, b) => (a[0] < b[0] ? -1 : 1));

await mkdir(join(ROOT, 'public/data'), { recursive: true });
const json = JSON.stringify({
  source: 'VATSpy Data Project (github.com/vatsimnetwork/vatspy-data-project), CC BY-SA 4.0',
  f: out,
});
await writeFile(join(ROOT, 'public/data/firs.json'), json);
console.log(`left out ${skipped.length} groupings / sectors: ${skipped.join(' ')}`);
console.log(`firs.json: ${out.length} FIRs, ${(json.length / 1024).toFixed(0)} KB`);
