import type { Aircraft } from '../types';

/**
 * Where each aircraft has been: positions recorded from every feed update, kept for
 * TRAIL_SECONDS. For the selected aircraft the whole flight since takeoff is added in front
 * (mergeHistory, from /api/track) and then kept in full.
 * Positions are stored as normalised Web Mercator (0–1) so drawing is a multiply per point.
 */

const TRAIL_SECONDS = 45 * 60;
const MAX_POINTS = 720;
const FORGET_SECONDS = 10 * 60; // drop aircraft not seen for this long
const MAX_FULL_POINTS = 8000; // a whole long-haul flight at full resolution

export interface Trail {
  /** x, y (normalised Mercator), altitude (m, NaN = unknown / ground), time (unix s) per point. */
  pts: number[];
  last: number;
  /** Holds the whole flight (history merged in): no trimming by age. */
  full?: boolean;
}

const trails = new Map<string, Trail>();
let version = 0;

const mercY = (lat: number) => {
  const s = Math.sin((Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};

export function recordTrails(list: Aircraft[]) {
  const now = Date.now() / 1000;
  for (const a of list) {
    let t = trails.get(a.icao24);
    if (!t) trails.set(a.icao24, (t = { pts: [], last: 0 }));
    if (a.lastContact <= t.last) continue;
    t.last = a.lastContact;
    const x = (a.lon + 180) / 360;
    const y = mercY(a.lat);
    const n = t.pts.length;
    if (n && Math.abs(t.pts[n - 4] - x) < 1e-7 && Math.abs(t.pts[n - 3] - y) < 1e-7) continue;
    // A jump of more than ~1° between reports is a different flight or a bad position: restart.
    if (n && (Math.abs(t.pts[n - 4] - x) > 0.003 || Math.abs(t.pts[n - 3] - y) > 0.003) && a.lastContact - t.pts[n - 1] < 600) {
      t.pts = [];
      t.full = false;
    }
    t.pts.push(x, y, a.onGround ? 0 : (a.baroAltitude ?? NaN), a.lastContact);
    // Trim by age and length.
    let cut = 0;
    const maxPts = (t.full ? MAX_FULL_POINTS : MAX_POINTS) * 4;
    while (cut < t.pts.length && ((!t.full && t.pts[cut + 3] < now - TRAIL_SECONDS) || t.pts.length - cut > maxPts)) cut += 4;
    if (cut) t.pts.splice(0, cut);
  }
  for (const [id, t] of trails) if (now - t.last > FORGET_SECONDS) trails.delete(id);
  version++;
}

export const getTrail = (icao24: string): Trail | undefined => trails.get(icao24);
export const trailsVersion = () => version;

/**
 * Puts the path flown since takeoff (from /api/track: [unix s, lat, lon, altitude ft | 0 on the
 * ground | null]) in front of what was recorded live, so the trail shows the whole flight.
 */
export function mergeHistory(icao24: string, history: [number, number, number, number | null][]) {
  if (history.length < 2) return;
  let t = trails.get(icao24);
  if (!t) trails.set(icao24, (t = { pts: [], last: 0 }));
  const lastHist = history[history.length - 1][0];
  const pts: number[] = [];
  for (const [time, lat, lon, ft] of history) pts.push((lon + 180) / 360, mercY(lat), ft === 0 ? 0 : ft == null ? NaN : ft * 0.3048, time);
  // Live points newer than the history carry on from it.
  for (let i = 0; i < t.pts.length; i += 4) if (t.pts[i + 3] > lastHist) pts.push(t.pts[i], t.pts[i + 1], t.pts[i + 2], t.pts[i + 3]);
  t.pts = pts.length > MAX_FULL_POINTS * 4 ? pts.slice(pts.length - MAX_FULL_POINTS * 4) : pts;
  t.full = true;
  t.last = Math.max(t.last, lastHist);
  version++;
}
