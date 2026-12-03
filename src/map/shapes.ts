import type { Aircraft } from '../types';

/**
 * Map silhouettes by kind of aircraft, all in a 32×32 box with the nose pointing north.
 * The kind comes from the transponder's emitter category (DO-260B) and the ICAO type code.
 */

export type Shape = 'airliner' | 'heavy' | 'jet' | 'light' | 'heli' | 'glider';

const AIRLINER =
  'M16 1.5c1.1 0 1.8 1.2 1.8 2.8v7.4l11.2 6.4v2.8l-11.2-3.4v6.9l3.1 2.4v2.3L16 27.6l-4.9 1.5v-2.3l3.1-2.4v-6.9L3 20.9v-2.8l11.2-6.4V4.3c0-1.6.7-2.8 1.8-2.8z';
const HEAVY =
  'M16 .6c1.4 0 2.3 1.5 2.3 3.4v6.8l12.6 7.4v3.2l-12.6-3.8v7.1l3.8 2.8v2.5L16 28.9l-6.1 1.5v-2.5l3.8-2.8v-7.1L1.1 21.8v-3.2l12.6-7.4V4c0-1.9.9-3.4 2.3-3.4zM6.2 16.2h2.2v3.4H6.2zM10.6 13.6h2.2V17h-2.2zM19.2 13.6h2.2V17h-2.2zM23.6 16.2h2.2v3.4h-2.2z';
const LIGHT = 'M15 2.5h2l.7 7.5H30v3.2H17.6l-.5 9.3h4.4v2.8h-11v-2.8h4.4l-.5-9.3H2v-3.2h12.3z';
const GLIDER = 'M15.2 4.5h1.6l.5 9.7H31.5v1.7H17.2l-.3 9.6h3.3v1.9h-8.4v-1.9h3.3l-.3-9.6H.5v-1.7h14.2z';
const HELI_BODY = 'M16 5.5c2.4 0 4 2.6 4 6.2 0 3.1-1.4 5.6-3.1 6.4v9.4h3.4v1.8h-8.6v-1.8h3.4v-9.4C13.4 17.3 12 14.8 12 11.7c0-3.6 1.6-6.2 4-6.2z';

const paths = new Map<Shape, Path2D>();
const path = (s: Shape) => {
  let p = paths.get(s);
  if (!p) {
    p = new Path2D(
      s === 'heavy' ? HEAVY : s === 'light' ? LIGHT : s === 'glider' ? GLIDER : s === 'heli' ? HELI_BODY : AIRLINER,
    );
    paths.set(s, p);
  }
  return p;
};

/** Relative icon size per kind, so a glider doesn't look like an A380. */
export const SHAPE_SCALE: Record<Shape, number> = {
  heavy: 1.22,
  airliner: 1,
  jet: 0.86,
  light: 0.78,
  heli: 0.85,
  glider: 0.9,
};

const HELI = /^(EC\d|AS3|AS5|AS6|B0[56]|B4[0-3]|B2|R22|R44|R66|A1[0-6]9|AW\d|S76|S92|H60|H47|H64|H53|H1[2-7][05]|EH10|NH90|MI\d|BK17|CH4|UH1|AH\d|LYNX|PUMA|EXPL|GAZL|ALO|EN28|EN48|MD5|MD6|K226)/;
const GLID = /^(GLID|ASK|DG\d|LS\d|DUOD|ARCP|VENT|NIMB|JS1|ASW|ASH|ASG|DISC|ULAC)/;
const HEAVY_TYPES = /^(A33|A34|A35|A38|B74|B76|B77|B78|IL96|IL76|C17|A124|AN22|A400|MD11|DC10|B52|KC10|KC46|K35R|C5M|A3ST|BLCF|E3TF|E6)/;

const memo = new WeakMap<Aircraft, Shape>();

/** Kind of aircraft, worked out once per report (drawing runs ~20 times a second). */
export function shapeFor(a: Aircraft): Shape {
  let s = memo.get(a);
  if (!s) memo.set(a, (s = classify(a)));
  return s;
}

function classify(a: Aircraft): Shape {
  const cat = a.details?.category;
  const t = a.typeCode ?? '';
  if (cat === 'A7' || HELI.test(t)) return 'heli';
  if (cat === 'B1' || GLID.test(t)) return 'glider';
  if (cat === 'A5' || HEAVY_TYPES.test(t)) return 'heavy';
  if (cat === 'A1' || cat === 'B4') return 'light';
  if (cat === 'A2' || cat === 'A6') return 'jet';
  return 'airliner';
}

const SPRITE_PX = 64; // rasterised large, then drawn scaled down: crisp on HiDPI
const cache = new Map<string, HTMLCanvasElement>();

/** Pre-rendered sprite for a kind and colour, with a dark outline for contrast. */
export function sprite(shape: Shape, color: string): HTMLCanvasElement {
  const key = `${shape}|${color}`;
  let c = cache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = SPRITE_PX;
  const ctx = c.getContext('2d')!;
  ctx.scale(SPRITE_PX / 32, SPRITE_PX / 32);
  ctx.lineJoin = 'round';
  if (shape === 'heli') {
    // Rotor disc.
    ctx.beginPath();
    ctx.arc(16, 11.5, 10.5, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(3,6,12,0.7)';
    ctx.stroke();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.75;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  const p = path(shape === 'jet' ? 'airliner' : shape);
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = 'rgba(3,6,12,0.9)';
  ctx.stroke(p);
  ctx.fillStyle = color;
  ctx.fill(p);
  cache.set(key, c);
  return c;
}
