import { shapeFor, type Shape } from '../map/shapes';
import type { Aircraft } from '../types';

/** Which aircraft the map shows. */
export interface TrafficFilter {
  /** Altitude band in feet; max ≥ MAX_FT means "no upper limit". */
  minFt: number;
  maxFt: number;
  kinds: Shape[];
  /** Show aircraft on the ground. */
  ground: boolean;
  onlyMilitary: boolean;
  /** Only squawks 7500 (hijack), 7600 (radio failure), 7700 (emergency). */
  onlyEmergency: boolean;
  /** Callsign prefix, registration or ICAO type, e.g. "BAW", "A388", "F-G". */
  text: string;
}

export const MAX_FT = 45_000;
export const ALL_KINDS: Shape[] = ['airliner', 'heavy', 'jet', 'light', 'heli', 'glider'];
export const KIND_LABEL: Record<Shape, string> = {
  heavy: 'Wide-body',
  airliner: 'Airliner',
  jet: 'Business / regional',
  light: 'Light aircraft',
  heli: 'Helicopter',
  glider: 'Glider',
};

export const DEFAULT_FILTER: TrafficFilter = {
  minFt: 0,
  maxFt: MAX_FT,
  kinds: ALL_KINDS,
  ground: true,
  onlyMilitary: false,
  onlyEmergency: false,
  text: '',
};

const EMERGENCY = new Set(['7500', '7600', '7700']);

/** Number of settings that differ from "show everything". */
export function activeFilters(f: TrafficFilter): number {
  return (
    (f.minFt > 0 || f.maxFt < MAX_FT ? 1 : 0) +
    (f.kinds.length < ALL_KINDS.length ? 1 : 0) +
    (f.ground ? 0 : 1) +
    (f.onlyMilitary ? 1 : 0) +
    (f.onlyEmergency ? 1 : 0) +
    (f.text.trim() ? 1 : 0)
  );
}

export function applyFilter(list: Aircraft[], f: TrafficFilter): Aircraft[] {
  if (!activeFilters(f)) return list;
  const minM = f.minFt * 0.3048;
  const maxM = f.maxFt >= MAX_FT ? Infinity : f.maxFt * 0.3048;
  const kinds = new Set(f.kinds);
  const terms = f.text
    .toUpperCase()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((t) => t.replace('-', ''));
  return list.filter((a) => {
    if (a.onGround) {
      if (!f.ground) return false;
    } else {
      const alt = a.baroAltitude ?? a.geoAltitude;
      if (alt != null && (alt < minM || alt > maxM)) return false;
      if (alt == null && (f.minFt > 0 || f.maxFt < MAX_FT)) return false;
    }
    if (!kinds.has(shapeFor(a))) return false;
    if (f.onlyMilitary && !a.military) return false;
    if (f.onlyEmergency && !(a.squawk && EMERGENCY.has(a.squawk))) return false;
    if (terms.length) {
      const cs = a.callsign?.toUpperCase() ?? '';
      const reg = a.registration?.toUpperCase().replace('-', '') ?? '';
      const type = a.typeCode?.toUpperCase() ?? '';
      const hex = a.icao24.toUpperCase();
      if (!terms.some((t) => cs.startsWith(t) || reg.startsWith(t) || type.startsWith(t) || hex === t)) return false;
    }
    return true;
  });
}
