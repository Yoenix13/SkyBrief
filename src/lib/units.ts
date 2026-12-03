// Aviation unit conversions + display formatting. OpenSky is SI; pilots read ft / kt / fpm.

export const M_TO_FT = 3.28084;
export const MS_TO_KT = 1.943844;
export const MS_TO_FPM = 196.8504;

export const toFeet = (m: number) => m * M_TO_FT;
export const toKnots = (ms: number) => ms * MS_TO_KT;
export const toFpm = (ms: number) => ms * MS_TO_FPM;

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export function formatAltitude(m: number | null, onGround: boolean): string {
  if (onGround) return 'GND';
  if (m == null) return '—';
  return `${nf.format(Math.round(toFeet(m) / 25) * 25)} ft`;
}

/** Flight level for altitudes above a typical transition altitude. */
export function formatFlightLevel(m: number | null, onGround: boolean): string | null {
  if (onGround || m == null) return null;
  const ft = toFeet(m);
  if (ft < 5000) return null;
  return `FL${String(Math.round(ft / 100)).padStart(3, '0')}`;
}

export function formatSpeed(ms: number | null): string {
  return ms == null ? '—' : `${nf.format(toKnots(ms))} kt`;
}

export function formatHeading(deg: number | null): string {
  if (deg == null) return '—';
  const d = Math.round(deg) % 360;
  return `${String(d === 0 ? 360 : d).padStart(3, '0')}°`;
}

export function formatVerticalRate(ms: number | null): string {
  if (ms == null) return '—';
  const fpm = Math.round(toFpm(ms) / 50) * 50;
  if (fpm === 0) return 'LEVEL';
  return `${fpm > 0 ? '+' : '−'}${nf.format(Math.abs(fpm))} fpm`;
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compassPoint = (deg: number) => COMPASS[Math.round(deg / 45) % 8];

export function formatCoord(v: number, pos: string, neg: string): string {
  return `${Math.abs(v).toFixed(3)}° ${v >= 0 ? pos : neg}`;
}

export const EMERGENCY_SQUAWKS: Record<string, string> = {
  '7500': 'HIJACK',
  '7600': 'RADIO FAILURE',
  '7700': 'EMERGENCY',
};

/** Colour by altitude band — same scale drives map icons and the panel accent. */
export function altitudeColor(m: number | null, onGround: boolean): string {
  if (onGround) return '#8a94a6';
  if (m == null) return '#c9d3e3';
  const ft = toFeet(m);
  if (ft < 3000) return '#ffb547'; // low / pattern
  if (ft < 10000) return '#a6f15b'; // approach / departure
  if (ft < 25000) return '#36e3c4'; // climb / descent
  if (ft < 36000) return '#4cc3ff'; // cruise
  return '#b58cff'; // high cruise
}

export const ALTITUDE_LEGEND = [
  { label: 'GND', color: '#8a94a6' },
  { label: '<3k', color: '#ffb547' },
  { label: '<10k', color: '#a6f15b' },
  { label: '<25k', color: '#36e3c4' },
  { label: '<36k', color: '#4cc3ff' },
  { label: '36k+', color: '#b58cff' },
];
