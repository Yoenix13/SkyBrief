import { useCallback, useEffect, useRef, useState } from 'react';
import { RateLimitError } from '../api/opensky';
import { dataSource } from '../api/source';
import type { Aircraft, BBox, CoverageInfo, FeedStatus } from '../types';
import { useTiledFeed } from './useTiledFeed';

/** How often to poll: depends on the source's rate limit (3 s for adsb.fi, 15 s otherwise). */
export const REFRESH_MS = dataSource.refreshMs;
const MAX_BACKOFF_MS = 5 * 60_000;
const VIEW_DEBOUNCE_MS = 400;

export interface FeedState {
  aircraft: Aircraft[];
  coverage: CoverageInfo | null;
  areas: number;
  status: FeedStatus;
  /** Wall-clock ms of the last successful update. */
  updatedAt: number | null;
  /** Wall-clock ms when the next request is scheduled. */
  nextAt: number | null;
  error: string | null;
}

const contains = (outer: BBox | null, inner: BBox) =>
  outer === null || // null = whole world
  (inner.lamin >= outer.lamin &&
    inner.lamax <= outer.lamax &&
    inner.lomin >= outer.lomin &&
    inner.lomax <= outer.lomax);

/**
 * Polls the live-traffic source (OpenSky, adsb.lol or adsb.fi) every REFRESH_MS for the current map view.
 *  - setTimeout chain (not setInterval) so requests never overlap.
 *  - Refetches immediately if the user pans/zooms outside the last fetched area.
 *  - Pauses while the tab is hidden (saves API quota) and catches up on return.
 *  - Honours 429 Retry-After and backs off exponentially on other errors.
 */
function useBoxFeed() {
  const [state, setState] = useState<FeedState>({
    aircraft: [],
    coverage: null,
    areas: 0,
    status: 'connecting',
    updatedAt: null,
    nextAt: null,
    error: null,
  });

  const viewRef = useRef<BBox | null>(null);
  const fetchedBoxRef = useRef<BBox | null | undefined>(undefined); // undefined = never fetched
  const pendingBoxRef = useRef<BBox | null | undefined>(undefined); // box of the in-flight request
  const timerRef = useRef<number | undefined>(undefined);
  const debounceRef = useRef<number | undefined>(undefined);
  const abortRef = useRef<AbortController | null>(null);
  const failuresRef = useRef(0);
  const lastSuccessRef = useRef(0);

  const schedule = useCallback((delay: number) => {
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => void runRef.current(), delay);
    setState((s) => ({ ...s, nextAt: Date.now() + delay }));
  }, []);

  const run = useCallback(async () => {
    const view = viewRef.current;
    if (!view) return;
    if (document.hidden) {
      window.clearTimeout(timerRef.current);
      setState((s) => ({ ...s, nextAt: null }));
      return; // resumed by the visibilitychange listener
    }

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const box = dataSource.queryBox(view);
    pendingBoxRef.current = box;

    try {
      const { aircraft } = await dataSource.fetch(box, ctrl.signal);
      if (ctrl.signal.aborted) return;
      pendingBoxRef.current = undefined;
      fetchedBoxRef.current = box;
      failuresRef.current = 0;
      lastSuccessRef.current = Date.now();
      setState((s) => ({
        ...s,
        aircraft,
        status: 'live',
        updatedAt: Date.now(),
        error: null,
      }));
      schedule(REFRESH_MS);
    } catch (err) {
      if (ctrl.signal.aborted) return;
      pendingBoxRef.current = undefined;
      failuresRef.current += 1;
      const stale = Date.now() - lastSuccessRef.current > REFRESH_MS * 3;
      if (err instanceof RateLimitError) {
        setState((s) => ({ ...s, status: 'rate-limited', error: err.message }));
        schedule(Math.min(err.retryAfterSec * 1000, MAX_BACKOFF_MS));
      } else {
        setState((s) => ({
          ...s,
          status: s.updatedAt && !stale ? 'stale' : 'error',
          error: err instanceof Error ? err.message : String(err),
        }));
        schedule(Math.min(REFRESH_MS * 2 ** failuresRef.current, MAX_BACKOFF_MS));
      }
    }
  }, [schedule]);

  // Stable indirection so timers always call the latest `run`.
  const runRef = useRef(run);
  runRef.current = run;

  /** Called by the map on load and after every pan/zoom. */
  const setView = useCallback((view: BBox) => {
    viewRef.current = view;
    // Already have (or are fetching) data for this area? Then the regular 15 s tick suffices.
    const isCovered = (box: BBox | null | undefined) => box !== undefined && contains(box, view);
    if (isCovered(pendingBoxRef.current) || isCovered(fetchedBoxRef.current)) return;
    const first = fetchedBoxRef.current === undefined && pendingBoxRef.current === undefined;
    window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => void runRef.current(), first ? 0 : VIEW_DEBOUNCE_MS);
  }, []);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) return;
      const age = Date.now() - lastSuccessRef.current;
      if (age >= REFRESH_MS) void runRef.current();
      else schedule(REFRESH_MS - age);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearTimeout(timerRef.current);
      window.clearTimeout(debounceRef.current);
      abortRef.current?.abort();
      pendingBoxRef.current = undefined;
    };
  }, [schedule]);

  return { ...state, setView };
}

/**
 * Live traffic for the map view. Circle-based sources (adsb.fi, adsb.lol) cover the view with
 * several circles (useTiledFeed); box-based sources (OpenSky) take the whole view at once.
 * The choice is fixed at build time, so the hook order never changes.
 */
export const useAircraftFeed: () => FeedState & {
  setView: (v: BBox) => void;
  /** Keep the area around a point (the selected aircraft) loaded; box feeds ignore it. */
  setPin?: (p: { lat: number; lon: number } | null) => void;
} = dataSource.circle
  ? useTiledFeed
  : useBoxFeed;
