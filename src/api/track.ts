import { useEffect } from 'react';
import { mergeHistory } from '../map/trails';

/**
 * The path flown since takeoff for the selected aircraft (via /api/track), merged into its
 * trail so the map shows every turn of the flight, not only what was seen since the page opened.
 */

type Point = [number, number, number, number | null];
const loadedAt = new Map<string, number>();

async function load(hex: string, signal: AbortSignal) {
  const r = await fetch(`/api/track?hex=${hex}`, { signal });
  if (!r.ok) return;
  const d = (await r.json()) as { points?: Point[] };
  if (Array.isArray(d.points)) mergeHistory(hex, d.points);
}

/** Loads the flight path when an aircraft is selected (again at most every 5 minutes). */
export function useFlightPath(hex: string | null) {
  useEffect(() => {
    if (!hex || !/^[0-9a-f]{6}$/.test(hex)) return;
    if (Date.now() - (loadedAt.get(hex) ?? 0) < 5 * 60_000) return;
    const ctrl = new AbortController();
    load(hex, ctrl.signal)
      .then(() => loadedAt.set(hex, Date.now()))
      .catch(() => {});
    return () => ctrl.abort();
  }, [hex]);
}
