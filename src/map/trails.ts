import type { Aircraft } from '../types';

/**
 * Where each aircraft has been since the page opened: positions recorded from every feed
 * update (the free feeds have no history), kept for TRAIL_SECONDS.
 * Positions are stored as normalised Web Mercator (0–1) so drawing is a multiply per point.
 */

const TRAIL_SECONDS = 45 * 60;
const MAX_POINTS = 720;
const FORGET_SECONDS = 10 * 60; // drop aircraft not seen for this long

export interface Trail {
  /** x, y (normalised Mercator), altitude (m, NaN = unknown / ground), time (unix s) per point. */
  pts: number[];
  last: number;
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
    if (n && (Math.abs(t.pts[n - 4] - x) > 0.003 || Math.abs(t.pts[n - 3] - y) > 0.003) && a.lastContact - t.pts[n - 1] < 600) t.pts = [];
    t.pts.push(x, y, a.onGround ? 0 : (a.baroAltitude ?? NaN), a.lastContact);
    // Trim by age and length.
    let cut = 0;
    while (cut < t.pts.length && (t.pts[cut + 3] < now - TRAIL_SECONDS || t.pts.length - cut > MAX_POINTS * 4)) cut += 4;
    if (cut) t.pts.splice(0, cut);
  }
  for (const [id, t] of trails) if (now - t.last > FORGET_SECONDS) trails.delete(id);
  version++;
}

export const getTrail = (icao24: string): Trail | undefined => trails.get(icao24);
export const trailsVersion = () => version;
