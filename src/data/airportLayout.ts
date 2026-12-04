/**
 * Ground layout of airports (runways, taxiways, aprons, terminals, gates, holding points) from
 * OpenStreetMap, through /api/layout (api/layout.ts), which caches every airport for a week.
 * Loaded when the map is zoomed in close to an airport. Not for navigation.
 */

export type LayoutKind =
  | 'runway'
  | 'taxiway'
  | 'taxilane'
  | 'holding_position'
  | 'stopway'
  | 'apron'
  | 'terminal'
  | 'hangar'
  | 'helipad'
  | 'gate'
  | 'parking_position'
  | 'windsock';

/** Coordinates are flat [lat, lon, lat, lon, …]. */
export interface LayoutLine {
  k: LayoutKind;
  ref?: string;
  name?: string;
  w?: number;
  c: number[];
}
export interface LayoutArea {
  k: LayoutKind;
  ref?: string;
  name?: string;
  rings: number[][];
}
export interface LayoutPoint {
  k: LayoutKind;
  ref?: string;
  name?: string;
  lat: number;
  lon: number;
}
export interface Layout {
  lat: number;
  lon: number;
  lines: LayoutLine[];
  areas: LayoutArea[];
  points: LayoutPoint[];
}

const layouts = new Map<string, Promise<Layout>>();
const failedAt = new Map<string, number>();

/** The layout around an airport's reference point (one request per airport, then cached). */
export function loadLayout(ident: string, lat: number, lon: number): Promise<Layout> {
  const hit = layouts.get(ident);
  if (hit) return hit;
  if (Date.now() - (failedAt.get(ident) ?? 0) < 60_000) return Promise.reject(new Error('layout unavailable'));
  const p = fetch(`/api/layout?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`)
    .then((r) => {
      if (!r.ok) throw new Error(`layout ${r.status}`);
      return r.json() as Promise<Layout>;
    })
    .catch((e) => {
      layouts.delete(ident);
      failedAt.set(ident, Date.now());
      throw e;
    });
  layouts.set(ident, p);
  return p;
}

/** Name of a taxiway as shown on signs: its ref ("A", "B2"), else its name. */
export const taxiName = (l: { ref?: string; name?: string }) => l.ref ?? l.name?.replace(/^taxiway\s+/i, '') ?? null;
