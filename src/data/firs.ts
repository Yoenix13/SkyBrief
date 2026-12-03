import { useEffect, useState } from 'react';

/**
 * Flight Information Regions (FIRs), from public/data/firs.json (built by
 * scripts/build-firs.mjs from the VATSpy Data Project, CC BY-SA 4.0).
 *
 * A FIR is the airspace one air traffic control centre is responsible for. Above it, the
 * upper airspace (UIR) has the same outline in most of the world.
 */

export interface Fir {
  id: string;
  name: string;
  oceanic: boolean;
  label: [number, number];
  /** Rings as flat [lat, lon, lat, lon, …] lists. */
  rings: number[][];
  /** Bounding box: south, west, north, east. */
  box: [number, number, number, number];
}

type Row = [string, string, 0 | 1, number, number, number[][]];

let promise: Promise<Fir[]> | null = null;
let loaded: Fir[] = [];

export function loadFirs(): Promise<Fir[]> {
  promise ??= fetch(`${import.meta.env.BASE_URL}data/firs.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`firs.json: ${r.status}`);
      return r.json() as Promise<{ f: Row[] }>;
    })
    .then(({ f }) => {
      loaded = f.map(([id, name, oceanic, lat, lon, rings]) => {
        let s = 90;
        let w = 1e9;
        let n = -90;
        let e = -1e9;
        for (const r of rings)
          for (let i = 0; i < r.length; i += 2) {
            s = Math.min(s, r[i]);
            n = Math.max(n, r[i]);
            w = Math.min(w, r[i + 1]);
            e = Math.max(e, r[i + 1]);
          }
        return { id, name, oceanic: oceanic === 1 || /oceanic/i.test(name), label: [lat, lon], rings, box: [s, w, n, e] };
      });
      return loaded;
    })
    .catch((e) => {
      promise = null;
      throw e;
    });
  return promise;
}

function inRing(r: number[], lat: number, lon: number): boolean {
  let hit = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const yi = r[i];
    const xi = r[i + 1];
    const yj = r[j];
    const xj = r[j + 1];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * The FIR containing a point, from whatever is loaded (null if none / not loaded yet).
 * Where outlines overlap (the source has a few nested sectors), the smallest one wins.
 */
export function firAt(lat: number, lon: number): Fir | null {
  let best: Fir | null = null;
  let bestArea = Infinity;
  for (const f of loaded) {
    const area = (f.box[2] - f.box[0]) * (f.box[3] - f.box[1]);
    if (area >= bestArea) continue;
    for (const x of [lon, lon + 360, lon - 360]) {
      if (lat < f.box[0] || lat > f.box[2] || x < f.box[1] || x > f.box[3]) continue;
      if (f.rings.some((r) => inRing(r, lat, x))) {
        best = f;
        bestArea = area;
        break;
      }
    }
  }
  return best;
}

/** "London FIR", "Shanwick Oceanic". */
export const firLabel = (f: Fir) => (f.oceanic ? f.name : `${f.name} FIR`);

/** FIR at a position, re-evaluated once the boundaries have loaded. */
export function useFir(lat: number | null, lon: number | null): Fir | null {
  const [ready, setReady] = useState(loaded.length > 0);
  useEffect(() => {
    if (!ready) void loadFirs().then(() => setReady(true), () => {});
  }, [ready]);
  return ready && lat != null && lon != null ? firAt(lat, lon) : null;
}
