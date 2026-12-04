import { useSyncExternalStore } from 'react';
import { altitudeColor, ALTITUDE_LEGEND } from '../lib/units';

/**
 * What the colour of a flight's trail means: the altitude flown there, the ground speed, or
 * whether the aircraft was climbing, level or descending. Speed and climb rate are worked out
 * from consecutive recorded positions. Shared by the 2D map, the 3D view and the panel legend.
 */

export type TrailColorMode = 'altitude' | 'speed' | 'vertical';

export const TRAIL_MODES: { id: TrailColorMode; label: string; hint: string }[] = [
  { id: 'altitude', label: 'Altitude', hint: 'Colour shows the altitude flown at each point (same scale as the aircraft icons)' },
  { id: 'speed', label: 'Speed', hint: 'Colour shows the ground speed at each point' },
  { id: 'vertical', label: 'Climb / descent', hint: 'Colour shows whether the aircraft was climbing, level or descending' },
];

const SPEED: { below: number; color: string; label: string }[] = [
  { below: 150, color: '#ffb547', label: '<150' },
  { below: 250, color: '#a6f15b', label: '<250' },
  { below: 350, color: '#36e3c4', label: '<350' },
  { below: 450, color: '#4cc3ff', label: '<450' },
  { below: Infinity, color: '#b58cff', label: '450+' },
];

const CLIMB = '#5be37a';
const LEVEL = '#4cc3ff';
const DESCEND = '#ffb547';
/** Within ±300 ft/min counts as level. */
const LEVEL_FPM = 300;

export function trailLegend(mode: TrailColorMode): { items: { label: string; color: string }[]; unit: string } {
  if (mode === 'speed') return { items: SPEED.map((s) => ({ label: s.label, color: s.color })), unit: 'kt' };
  if (mode === 'vertical')
    return {
      items: [
        { label: 'Climbing', color: CLIMB },
        { label: 'Level', color: LEVEL },
        { label: 'Descending', color: DESCEND },
      ],
      unit: '',
    };
  return { items: ALTITUDE_LEGEND, unit: 'ft' };
}

const EARTH = 40_075_016.686; // metres around the equator

/**
 * Colour of the trail segment that starts at point k of a trail (x, y normalised Mercator,
 * altitude m, time s per point; see trails.ts). Rates use the points either side, so one noisy
 * report doesn't flicker the colour.
 */
export function segmentColor(mode: TrailColorMode, pts: number[], k: number): string {
  const alt = pts[k + 2];
  if (mode === 'altitude') return altitudeColor(alt === alt ? alt : null, alt === 0);
  const a = Math.max(0, k - 4);
  const b = Math.min(pts.length - 4, k + 4);
  const dt = pts[b + 3] - pts[a + 3];
  if (b <= a || dt <= 0) return '#c9d3e3';
  if (mode === 'speed') {
    const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * pts[k + 1])));
    const dx = (pts[b] - pts[a]) * EARTH;
    const dy = (pts[b + 1] - pts[a + 1]) * EARTH;
    const kt = ((Math.hypot(dx, dy) * Math.cos(lat)) / dt) * 1.943844;
    return (SPEED.find((s) => kt < s.below) ?? SPEED[SPEED.length - 1]).color;
  }
  const za = pts[a + 2];
  const zb = pts[b + 2];
  if (za !== za || zb !== zb) return '#c9d3e3';
  const fpm = ((zb - za) / dt) * 196.85;
  return fpm > LEVEL_FPM ? CLIMB : fpm < -LEVEL_FPM ? DESCEND : LEVEL;
}

// ---- the chosen mode, remembered between visits ------------------------------------------

const KEY = 'skybrief:trailColor';
try {
  localStorage.removeItem(KEY);
} catch {
  /* private mode */
}
// The panel no longer offers a choice: trails are coloured by altitude, matching the aircraft
// icons and the legend at the bottom of the map. The other modes stay for a possible switch.
let mode: TrailColorMode = 'altitude';
const listeners = new Set<() => void>();

export const getTrailColorMode = () => mode;

export function setTrailColorMode(m: TrailColorMode) {
  if (m === mode) return;
  mode = m;
  try {
    localStorage.setItem(KEY, m);
  } catch {
    /* private mode */
  }
  listeners.forEach((l) => l());
}

export function onTrailColorMode(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useTrailColorMode(): TrailColorMode {
  return useSyncExternalStore(onTrailColorMode, getTrailColorMode);
}
