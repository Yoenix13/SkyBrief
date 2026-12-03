/**
 * Model weather on a regular latitude/longitude lattice, from Open-Meteo.
 *
 * The lattice spacing depends on the zoom (about 9 points across the screen), and points
 * are snapped to a fixed global lattice so panning reuses what was already fetched.
 * Open-Meteo accepts many locations in one request; we send up to CHUNK at a time.
 */

const API = 'https://api.open-meteo.com/v1/forecast';
const CHUNK = 100;
// Open-Meteo's free tier counts every location as one call (10,000 a day per user), so the
// grid stays coarse; bilinear interpolation makes it look smooth anyway.
const MAX_POINTS = 170;
const TTL_MS = 15 * 60_000;
const STEPS = [0.25, 0.5, 1, 1.5, 2, 3, 4, 5, 7.5, 10, 15];

export interface Grid {
  lat0: number;
  lon0: number;
  step: number;
  rows: number;
  cols: number;
  /** One array per variable, row-major from lat0/lon0; NaN where missing. */
  values: Float32Array[];
  /** Model time of the data, unix seconds. */
  time: number | null;
}

interface Point {
  at: number;
  v: number[];
  time: number | null;
}
const cache = new Map<string, Point>();

/** Lattice spacing for a view `lonSpan` degrees wide. */
export function stepFor(lonSpan: number): number {
  const want = lonSpan / 9;
  return STEPS.find((s) => s >= want) ?? STEPS[STEPS.length - 1];
}

/**
 * Values of `vars` over the lattice covering the bounds (plus one step of margin).
 * `onPartial` is called as chunks arrive, so the map fills in progressively.
 */
export async function fetchGrid(
  vars: string[],
  bounds: { south: number; west: number; north: number; east: number },
  signal: AbortSignal,
  onPartial?: (g: Grid) => void,
): Promise<Grid> {
  let step = stepFor(bounds.east - bounds.west);
  const build = () => {
    const lat0 = Math.max(-88, Math.floor(bounds.south / step) * step - step);
    const lat1 = Math.min(88, Math.ceil(bounds.north / step) * step + step);
    const lon0 = Math.floor(bounds.west / step) * step - step;
    const lon1 = Math.ceil(bounds.east / step) * step + step;
    return { lat0, lon0, rows: Math.round((lat1 - lat0) / step) + 1, cols: Math.round((lon1 - lon0) / step) + 1 };
  };
  let box = build();
  while (box.rows * box.cols > MAX_POINTS && step < STEPS[STEPS.length - 1]) {
    step = STEPS[STEPS.indexOf(step) + 1];
    box = build();
  }
  const { lat0, lon0, rows, cols } = box;
  const varKey = vars.join(',');
  const keyOf = (lat: number, lon: number) => `${varKey}|${lat.toFixed(2)}|${(((lon + 540) % 360) - 180).toFixed(2)}`;

  const grid: Grid = {
    lat0,
    lon0,
    step,
    rows,
    cols,
    values: vars.map(() => new Float32Array(rows * cols).fill(NaN)),
    time: null,
  };
  const fill = () => {
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const p = cache.get(keyOf(lat0 + r * step, lon0 + c * step));
        if (!p || Date.now() - p.at > TTL_MS) continue;
        for (let k = 0; k < vars.length; k++) grid.values[k][r * cols + c] = p.v[k];
        grid.time ??= p.time;
      }
  };

  // Points still missing (each lattice point once, even if the view spans the antimeridian).
  const missing = new Map<string, [number, number]>();
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const lat = lat0 + r * step;
      const lon = lon0 + c * step;
      const k = keyOf(lat, lon);
      const p = cache.get(k);
      if (!p || Date.now() - p.at > TTL_MS) missing.set(k, [lat, ((lon + 540) % 360) - 180]);
    }

  fill();
  if (!missing.size) return grid;

  const list = [...missing.entries()];
  let firstError: unknown = null;
  for (let i = 0; i < list.length; i += CHUNK) {
    const part = list.slice(i, i + CHUNK);
    const url =
      `${API}?latitude=${part.map(([, p]) => p[0].toFixed(2)).join(',')}` +
      `&longitude=${part.map(([, p]) => p[1].toFixed(2)).join(',')}` +
      `&current=${varKey}&wind_speed_unit=kn&cell_selection=nearest&timeformat=unixtime`;
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(res.status === 429 ? 'Weather model limit reached for now: try again later' : `Weather model error ${res.status}`);
      const body = (await res.json()) as unknown;
      const arr = (Array.isArray(body) ? body : [body]) as { current?: Record<string, number> }[];
      const now = Date.now();
      arr.forEach((loc, j) => {
        const cur = loc.current;
        if (!cur || !part[j]) return;
        cache.set(part[j][0], { at: now, v: vars.map((v) => (typeof cur[v] === 'number' ? cur[v] : NaN)), time: cur.time ?? null });
      });
      fill();
      onPartial?.(grid);
    } catch (e) {
      if (signal.aborted) throw e;
      firstError ??= e;
    }
  }
  if (cache.size > 20_000) {
    for (const [k, p] of cache) if (Date.now() - p.at > TTL_MS) cache.delete(k);
  }
  if (firstError && grid.time == null) throw firstError;
  return grid;
}

/** Bilinear value at a position (lon may be any wrap), or NaN. */
export function sample(g: Grid, k: number, lat: number, lon: number): number {
  const fr = (lat - g.lat0) / g.step;
  let x = lon;
  while (x < g.lon0) x += 360;
  while (x > g.lon0 + 360) x -= 360;
  const fc = (x - g.lon0) / g.step;
  return bilinear(g.values[k], g.rows, g.cols, fr, fc);
}

export function bilinear(a: Float32Array, rows: number, cols: number, fr: number, fc: number): number {
  if (fr < 0 || fc < 0 || fr > rows - 1 || fc > cols - 1) return NaN;
  const r0 = Math.min(rows - 2, Math.floor(fr));
  const c0 = Math.min(cols - 2, Math.floor(fc));
  const tr = fr - r0;
  const tc = fc - c0;
  const i = r0 * cols + c0;
  const v00 = a[i];
  const v01 = a[i + 1];
  const v10 = a[i + cols];
  const v11 = a[i + cols + 1];
  return (v00 * (1 - tc) + v01 * tc) * (1 - tr) + (v10 * (1 - tc) + v11 * tc) * tr;
}
