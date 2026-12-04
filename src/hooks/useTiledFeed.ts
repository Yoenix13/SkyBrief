import { useCallback, useEffect, useRef, useState } from 'react';
import { RateLimitError } from '../api/opensky';
import { dataSource } from '../api/source';
import { loadMajorAirports, loaded } from '../data/airports';
import type { Aircraft, BBox, Coverage, CoverageInfo, FeedStatus } from '../types';

/**
 * Live traffic for the whole visible map, from sources that answer per circle (adsb.fi,
 * adsb.lol: at most 250 NM around a point).
 *
 * The world is divided into a fixed grid of cells, each covered by a 250 NM circle. The cells
 * that overlap the view are requested one at a time, `gapMs` apart (adsb.fi allows one request
 * a second), always picking the cell that most needs it: cells never fetched first (nearest
 * the centre first), then the stalest, with on-screen cells counting double. Zoomed in, the
 * one or two cells in view refresh every few seconds; zoomed out, outer cells refresh in turn.
 * Because the grid is fixed, panning back reuses what was already fetched.
 *
 * When the view holds more cells than can be kept fresh (a continent or the world), the busiest
 * cells are chosen rather than the ones nearest the centre: each cell is scored by the airline
 * airports inside it, so zoomed out over Asia the map shows Beijing, Shanghai and Tokyo instead
 * of empty desert or ocean that happens to be in the middle of the screen.
 */

const RADIUS_NM = 250;
const ROW_DEG = 5.4; // ≈ 324 NM between rows; every point stays within 250 NM of a cell centre
const MAX_CELLS = 80; // beyond this the view is too large to cover in reasonable time (≈80 s a round)
const MIN_AGE_MS = 3_000; // don't refresh a cell more often than this
const KEEP_MS = 5 * 60_000; // forget cells not refreshed for this long
const MAX_BACKOFF_MS = 5 * 60_000;

interface Cell extends Coverage {
  key: string;
  /** Overlaps the visible map (not only the margin around it). */
  onScreen: boolean;
}

function columns(i: number) {
  const poleward = Math.min(89, Math.abs(i * ROW_DEG) + ROW_DEG / 2);
  const n = Math.ceil(360 / (ROW_DEG / Math.cos((poleward * Math.PI) / 180)));
  return { n, step: 360 / n };
}

/** How busy each cell is likely to be: large airports count 6, other airline airports 1. */
let busyness: Map<string, number> | null = null;
function busyScore(key: string): number {
  if (!busyness && loaded.major.length) {
    busyness = new Map();
    for (const a of loaded.major) {
      if (a.type > 1 || (!a.scheduled && a.type !== 0)) continue;
      const i = Math.round(a.lat / ROW_DEG);
      const { n, step } = columns(i);
      const j = Math.min(n - 1, Math.floor((a.lon + 180) / step));
      const k = `${i}:${j}`;
      busyness.set(k, (busyness.get(k) ?? 0) + (a.type === 0 ? 6 : 1));
    }
  }
  return busyness?.get(key) ?? 0;
}

/**
 * Grid cells overlapping a box, nearest the box centre first. If there are more than MAX_CELLS,
 * keeps the busiest ones (see busyScore()), busiest first.
 */
/** The grid cell around a point (the one whose centre row and column it falls in). */
function cellAt(lat: number, lon: number): Cell {
  const i = Math.max(-16, Math.min(16, Math.round(lat / ROW_DEG)));
  const { n, step } = columns(i);
  const j = Math.min(n - 1, Math.max(0, Math.floor((lon + 180) / step)));
  return { key: `${i}:${j}`, lat: i * ROW_DEG, lon: -180 + (j + 0.5) * step, radiusNm: RADIUS_NM, onScreen: true };
}

/** Adds the cell of the selected aircraft, so it never drops out however far the map zooms out. */
function withPin(r: { cells: Cell[]; complete: boolean }, pin: { lat: number; lon: number } | null) {
  if (!pin) return r;
  const c = cellAt(pin.lat, pin.lon);
  if (r.cells.some((x) => x.key === c.key)) return r;
  return { cells: [c, ...r.cells.slice(0, r.complete ? r.cells.length : MAX_CELLS - 1)], complete: r.complete };
}

function cellsFor(view: BBox): { cells: Cell[]; complete: boolean } {
  const latPad = (view.lamax - view.lamin) * 0.1;
  const lonPad = (view.lomax - view.lomin) * 0.1;
  const box = {
    lamin: Math.max(-89.9, view.lamin - latPad),
    lamax: Math.min(89.9, view.lamax + latPad),
    lomin: view.lomin - lonPad,
    lomax: view.lomax + lonPad,
  };
  const cLat = (view.lamin + view.lamax) / 2;
  const cLon = (view.lomin + view.lomax) / 2;
  const cells: (Cell & { d: number })[] = [];
  const i0 = Math.floor((box.lamin + ROW_DEG / 2) / ROW_DEG);
  const i1 = Math.ceil((box.lamax - ROW_DEG / 2) / ROW_DEG);
  for (let i = i0; i <= i1; i++) {
    const lat = i * ROW_DEG;
    if (Math.abs(lat) > 90) continue;
    const { n, step } = columns(i);
    const j0 = Math.floor((box.lomin + 180) / step);
    const j1 = Math.floor((box.lomax + 180) / step);
    for (let jj = j0; jj <= j1 && jj - j0 < n; jj++) {
      const j = ((jj % n) + n) % n;
      const lon = -180 + (j + 0.5) * step;
      const unwrapped = -180 + (jj + 0.5) * step;
      const onScreen =
        lat + ROW_DEG / 2 >= view.lamin &&
        lat - ROW_DEG / 2 <= view.lamax &&
        unwrapped + step / 2 >= view.lomin &&
        unwrapped - step / 2 <= view.lomax;
      const dLon = (unwrapped - cLon) * Math.cos((cLat * Math.PI) / 180);
      cells.push({ key: `${i}:${j}`, lat, lon, radiusNm: RADIUS_NM, onScreen, d: Math.hypot(lat - cLat, dLon) });
    }
  }
  cells.sort((a, b) => a.d - b.d);
  if (cells.length <= MAX_CELLS) return { cells, complete: true };
  // Too many to keep fresh: busiest first, leaning toward the centre of the view.
  const ranked = cells
    .map((c) => ({ c, w: (busyScore(c.key) * (c.onScreen ? 1 : 0.5)) / (1 + c.d / 50) }))
    .sort((a, b) => b.w - a.w || a.c.d - b.c.d)
    .slice(0, MAX_CELLS)
    .map((x) => x.c);
  return { cells: ranked, complete: false };
}

export interface TiledFeedState {
  aircraft: Aircraft[];
  coverage: CoverageInfo | null;
  status: FeedStatus;
  updatedAt: number | null;
  /** Areas (circles) currently covering the view. */
  areas: number;
  error: string | null;
}

export function useTiledFeed() {
  const circle = dataSource.circle!;
  const [state, setState] = useState<TiledFeedState>({
    aircraft: [],
    coverage: null,
    status: 'connecting',
    updatedAt: null,
    areas: 0,
    error: null,
  });

  const active = useRef<{ cells: Cell[]; complete: boolean }>({ cells: [], complete: true });
  const data = useRef(new Map<string, { at: number; aircraft: Aircraft[] }>());
  const timer = useRef<number | undefined>(undefined);
  const busy = useRef(false);
  const failures = useRef(0);
  const blockedUntil = useRef(0);
  const ctrl = useRef(new AbortController());

  /** Rebuild the merged list from the cells in view: newest report wins per aircraft. */
  const publish = useCallback((extra: Partial<TiledFeedState> = {}) => {
    const merged = new Map<string, Aircraft>();
    const covered: Coverage[] = [];
    for (const c of active.current.cells) {
      const d = data.current.get(c.key);
      if (!d) continue;
      covered.push(c);
      for (const a of d.aircraft) {
        const prev = merged.get(a.icao24);
        if (!prev || a.lastContact > prev.lastContact) merged.set(a.icao24, a);
      }
    }
    setState((s) => ({
      ...s,
      ...extra,
      aircraft: [...merged.values()],
      areas: active.current.cells.length,
      coverage: { circles: covered, complete: active.current.complete },
    }));
  }, []);

  const tick = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (busy.current || document.hidden) return;
    const now = Date.now();
    if (now < blockedUntil.current) {
      timer.current = window.setTimeout(() => void tickRef.current(), blockedUntil.current - now);
      return;
    }

    // Pick the cell that needs data most.
    let best: Cell | null = null;
    let bestScore = -1;
    for (const c of active.current.cells) {
      const d = data.current.get(c.key);
      const age = d ? now - d.at : Infinity;
      if (age < MIN_AGE_MS) continue;
      const score = age === Infinity ? Infinity : age * (c.onScreen ? 2 : 1);
      if (score > bestScore) {
        best = c;
        bestScore = score;
        if (score === Infinity) break; // cells are sorted in the order to fetch them first
      }
    }
    if (!best) {
      // Everything is fresh: wait for the next cell to reach MIN_AGE_MS.
      let oldest = now;
      for (const c of active.current.cells) oldest = Math.min(oldest, data.current.get(c.key)?.at ?? now);
      timer.current = window.setTimeout(() => void tickRef.current(), Math.max(circle.gapMs, oldest + MIN_AGE_MS - now));
      return;
    }

    busy.current = true;
    const signal = ctrl.current.signal;
    try {
      const res = await circle.fetch(best.lat, best.lon, best.radiusNm, signal);
      if (signal.aborted) return;
      data.current.set(best.key, { at: Date.now(), aircraft: res.aircraft });
      for (const [k, v] of data.current) if (Date.now() - v.at > KEEP_MS) data.current.delete(k);
      failures.current = 0;
      publish({ status: 'live', updatedAt: Date.now(), error: null });
      timer.current = window.setTimeout(() => void tickRef.current(), circle.gapMs);
    } catch (err) {
      if (signal.aborted) return;
      failures.current += 1;
      if (err instanceof RateLimitError) {
        blockedUntil.current = Date.now() + Math.min(err.retryAfterSec * 1000, MAX_BACKOFF_MS);
        setState((s) => ({ ...s, status: 'rate-limited', error: err.message }));
      } else {
        setState((s) => ({
          ...s,
          status: s.updatedAt && Date.now() - s.updatedAt < 30_000 ? 'stale' : 'error',
          error: err instanceof Error ? err.message : String(err),
        }));
      }
      const delay = Math.min(circle.gapMs * 2 ** failures.current, MAX_BACKOFF_MS);
      timer.current = window.setTimeout(() => void tickRef.current(), Math.max(delay, blockedUntil.current - Date.now()));
    } finally {
      if (!signal.aborted) busy.current = false;
    }
  }, [circle, publish]);

  const tickRef = useRef(tick);
  tickRef.current = tick;

  const lastView = useRef<BBox | null>(null);
  const pin = useRef<{ lat: number; lon: number } | null>(null);
  /** Keep the area around this point (the selected aircraft) loaded; null to stop. */
  const setPin = useCallback(
    (p: { lat: number; lon: number } | null) => {
      const before = pin.current ? cellAt(pin.current.lat, pin.current.lon).key : null;
      pin.current = p;
      const after = p ? cellAt(p.lat, p.lon).key : null;
      if (before === after || !lastView.current) return;
      active.current = withPin(cellsFor(lastView.current), p);
      publish();
      if (!busy.current && active.current.cells.some((c) => !data.current.has(c.key))) void tickRef.current();
    },
    [publish],
  );
  const setView = useCallback(
    (view: BBox) => {
      lastView.current = view;
      active.current = withPin(cellsFor(view), pin.current);
      publish();
      // New, never-fetched cells: start right away unless a request is already running.
      if (!busy.current && active.current.cells.some((c) => !data.current.has(c.key))) void tickRef.current();
    },
    [publish],
  );

  useEffect(() => {
    // Fresh controller per mount (React's dev double-mount aborts the first one).
    const c = new AbortController();
    ctrl.current = c;
    busy.current = false;
    if (active.current.cells.length) void tickRef.current();
    // Busy areas are known once the airports have loaded: rank a large view again then.
    loadMajorAirports()
      .then(() => {
        if (!c.signal.aborted && lastView.current && !active.current.complete) active.current = withPin(cellsFor(lastView.current), pin.current);
      })
      .catch(() => {});
    const onVisibility = () => !document.hidden && void tickRef.current();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearTimeout(timer.current);
      c.abort();
    };
  }, []);

  return { ...state, nextAt: null as number | null, setView, setPin };
}
