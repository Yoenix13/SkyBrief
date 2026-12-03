import { useCallback, useEffect, useRef, useState } from 'react';
import { RateLimitError } from '../api/opensky';
import { dataSource } from '../api/source';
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
 */

const RADIUS_NM = 250;
const ROW_DEG = 5.4; // ≈ 324 NM between rows; every point stays within 250 NM of a cell centre
const MAX_CELLS = 40; // beyond this the view is too large to cover in reasonable time
const MIN_AGE_MS = 3_000; // don't refresh a cell more often than this
const KEEP_MS = 5 * 60_000; // forget cells not refreshed for this long
const MAX_BACKOFF_MS = 5 * 60_000;

interface Cell extends Coverage {
  key: string;
  /** Overlaps the visible map (not only the margin around it). */
  onScreen: boolean;
}

/** Grid cells overlapping a box, nearest the box centre first. */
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
    const poleward = Math.min(89, Math.abs(lat) + ROW_DEG / 2);
    const n = Math.ceil(360 / (ROW_DEG / Math.cos((poleward * Math.PI) / 180)));
    const step = 360 / n;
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
  return { cells: cells.slice(0, MAX_CELLS), complete: cells.length <= MAX_CELLS };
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
        if (score === Infinity) break; // cells are sorted nearest-first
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

  const setView = useCallback(
    (view: BBox) => {
      active.current = cellsFor(view);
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
    const onVisibility = () => !document.hidden && void tickRef.current();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearTimeout(timer.current);
      c.abort();
    };
  }, []);

  return { ...state, nextAt: null as number | null, setView };
}
