import type { Shape } from '../map/shapes';

/**
 * Aircraft models for the 3D view, built in code from simple parts (no model files to license).
 *
 * Units are metres at real size. The nose points to +x, the left wing to +y and up is +z, which
 * is how deck.gl's [pitch, yaw, roll] orientation expects a model. Each type has two meshes:
 * the body (painted white and grey, tinted by the layer) and an accent (the fin), which the
 * view colours by altitude like the 2D legend.
 */

type V = [number, number, number];
type RGB = [number, number, number];

/** Mesh attributes as deck.gl takes them: positions, normals and colours. */
export type Mesh = Record<'positions' | 'normals' | 'colors', { value: Float32Array; size: number }> & Record<string, { value: Float32Array; size: number }>;

const WHITE: RGB = [0.96, 0.97, 0.98];
const GREY: RGB = [0.76, 0.79, 0.83];
const DARK: RGB = [0.34, 0.37, 0.42];
const GLASS: RGB = [0.12, 0.16, 0.22];

class Builder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];

  tri(a: V, b: V, c: V, na: V, nb: V, nc: V, color: RGB) {
    this.pos.push(...a, ...b, ...c);
    this.nor.push(...na, ...nb, ...nc);
    this.col.push(...color, ...color, ...color);
  }

  /** A flat-shaded triangle, wound so its normal points away from `inside`. */
  face(a: V, b: V, c: V, inside: V, color: RGB) {
    let n = cross(sub(b, a), sub(c, a));
    const mid: V = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    if (dot(n, sub(mid, inside)) < 0) {
      [b, c] = [c, b];
      n = [-n[0], -n[1], -n[2]];
    }
    n = norm(n);
    this.tri(a, b, c, n, n, n, color);
  }

  /**
   * A body of revolution along x, smooth-shaded: stations are [x, half-width, half-height,
   * centre height]. Used for fuselages, nacelles, booms.
   */
  tube(stations: [number, number, number, number][], color: RGB, at: V = [0, 0, 0], seg = 14) {
    const ring = (s: [number, number, number, number]) => {
      const pts: V[] = [];
      const ns: V[] = [];
      for (let i = 0; i < seg; i++) {
        const t = (i / seg) * Math.PI * 2;
        const c = Math.cos(t);
        const sn = Math.sin(t);
        pts.push([s[0] + at[0], s[1] * c + at[1], s[2] * sn + s[3] + at[2]]);
        ns.push(norm([0, c / Math.max(s[1], 0.01), sn / Math.max(s[2], 0.01)]));
      }
      return { pts, ns };
    };
    const rings = stations.map(ring);
    for (let r = 0; r + 1 < rings.length; r++) {
      const A = rings[r];
      const B = rings[r + 1];
      for (let i = 0; i < seg; i++) {
        const j = (i + 1) % seg;
        // Wind for outward normals: the tube runs along +x.
        this.tri(A.pts[i], B.pts[j], B.pts[i], A.ns[i], B.ns[j], B.ns[i], color);
        this.tri(A.pts[i], A.pts[j], B.pts[j], A.ns[i], A.ns[j], B.ns[j], color);
      }
    }
    // Close the ends.
    for (const [k, dir] of [[0, -1], [rings.length - 1, 1]] as const) {
      const s = stations[k];
      if (s[1] < 0.02) continue;
      const centre: V = [s[0] + at[0], at[1], s[3] + at[2]];
      const n: V = [dir, 0, 0];
      const R = rings[k].pts;
      for (let i = 0; i < seg; i++) {
        const j = (i + 1) % seg;
        if (dir > 0) this.tri(centre, R[i], R[j], n, n, n, color);
        else this.tri(centre, R[j], R[i], n, n, n, color);
      }
    }
  }

  /**
   * A tapered slab between a root and a tip section (wing, tailplane, fin). Each section is
   * a leading-edge point and a chord along -x; `thick` is the thickness at the root and tip,
   * measured along `up` (z for wings, y for fins).
   */
  panel(rootLE: V, rootChord: number, tipLE: V, tipChord: number, thick: [number, number], color: RGB, up: V = [0, 0, 1]) {
    const off = (p: V, d: number): V => [p[0] + up[0] * d, p[1] + up[1] * d, p[2] + up[2] * d];
    const rTE: V = [rootLE[0] - rootChord, rootLE[1], rootLE[2]];
    const tTE: V = [tipLE[0] - tipChord, tipLE[1], tipLE[2]];
    // Thickest a quarter back from the leading edge, thin at the trailing edge.
    const rMid: V = [rootLE[0] - rootChord * 0.3, rootLE[1], rootLE[2]];
    const tMid: V = [tipLE[0] - tipChord * 0.3, tipLE[1], tipLE[2]];
    const rt = thick[0] / 2;
    const tt = thick[1] / 2;
    const top = [rootLE, off(rMid, rt), rTE, tTE, off(tMid, tt), tipLE] as V[];
    const bot = [rootLE, off(rMid, -rt * 0.6), rTE, tTE, off(tMid, -tt * 0.6), tipLE] as V[];
    const inside: V = [
      (rootLE[0] + tipLE[0]) / 2 - (rootChord + tipChord) / 4,
      (rootLE[1] + tipLE[1]) / 2,
      (rootLE[2] + tipLE[2]) / 2,
    ];
    for (const s of [top, bot]) {
      // Root LE, root mid, root TE / tip TE, tip mid, tip LE: two quads.
      this.face(s[0], s[1], s[4], inside, color);
      this.face(s[0], s[4], s[5], inside, color);
      this.face(s[1], s[2], s[3], inside, color);
      this.face(s[1], s[3], s[4], inside, color);
    }
    // Tip and root caps.
    this.face(top[3], top[4], bot[4], inside, color);
    this.face(top[4], top[5], bot[4], inside, color);
    this.face(top[3], bot[4], bot[3], inside, color);
    this.face(top[0], top[1], bot[1], inside, color);
    this.face(top[1], top[2], bot[1], inside, color);
  }

  /** The same panel on both sides (y mirrored). */
  pair(rootLE: V, rootChord: number, tipLE: V, tipChord: number, thick: [number, number], color: RGB) {
    this.panel(rootLE, rootChord, tipLE, tipChord, thick, color);
    this.panel(flipY(rootLE), rootChord, flipY(tipLE), tipChord, thick, color);
  }

  /** A thin disc in the xy plane: propellers and rotors. */
  disc(c: V, r: number, color: RGB, axis: 'x' | 'z' = 'z', seg = 20) {
    const p = (t: number): V => {
      const a = Math.cos(t) * r;
      const b = Math.sin(t) * r;
      return axis === 'z' ? [c[0] + a, c[1] + b, c[2]] : [c[0], c[1] + a, c[2] + b];
    };
    const up: V = axis === 'z' ? [0, 0, 1] : [1, 0, 0];
    const down: V = [-up[0], -up[1], -up[2]];
    for (let i = 0; i < seg; i++) {
      const a = p((i / seg) * Math.PI * 2);
      const b = p(((i + 1) / seg) * Math.PI * 2);
      this.tri(c, a, b, up, up, up, color);
      this.tri(c, b, a, down, down, down, color);
    }
  }

  mesh(): Mesh {
    return {
      positions: { value: new Float32Array(this.pos), size: 3 },
      normals: { value: new Float32Array(this.nor), size: 3 },
      colors: { value: new Float32Array(this.col), size: 3 },
    };
  }
}

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V): V => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const flipY = (p: V): V => [p[0], -p[1], p[2]];

/** A fuselage: L long, D wide, with a rounded nose and a tail cone that sweeps up. */
function fuselage(b: Builder, L: number, D: number, opts: { nose?: number; tailUp?: number } = {}) {
  const r = D / 2;
  const h = L / 2;
  const up = opts.tailUp ?? r * 0.55;
  const nose = opts.nose ?? 1;
  b.tube(
    [
      [-h, r * 0.12, r * 0.12, up],
      [-h + L * 0.08, r * 0.55, r * 0.6, up * 0.6],
      [-h + L * 0.22, r, r, 0.05 * r],
      [h - L * 0.16 * nose, r, r, 0],
      [h - L * 0.08 * nose, r * 0.86, r * 0.84, -0.06 * r],
      [h - L * 0.03 * nose, r * 0.55, r * 0.5, -0.18 * r],
      [h, r * 0.08, r * 0.08, -0.25 * r],
    ],
    WHITE,
  );
  // Cockpit windows: a dark band on the upper nose.
  const x = h - L * 0.06 * nose;
  b.tube(
    [
      [x - L * 0.012, r * 0.7, r * 0.18, r * 0.52],
      [x + L * 0.018, r * 0.5, r * 0.14, r * 0.38],
    ],
    GLASS,
  );
}

function airliner(heavy: boolean) {
  const b = new Builder();
  const f = new Builder();
  // A320-ish or 777/747-ish proportions.
  const L = heavy ? 66 : 38;
  const D = heavy ? 6.2 : 3.95;
  const span = heavy ? 62 : 35;
  const s = L / 38;
  fuselage(b, L, D);
  const wz = -D * 0.28;
  const rootLE = 3.5 * s;
  const sweep = heavy ? 0.6 : 0.5;
  const tip = span / 2;
  b.pair([rootLE, D * 0.45, wz], 7 * s, [rootLE - tip * sweep, tip, wz + tip * 0.08], 1.6 * s, [0.9 * s, 0.25 * s], GREY);
  // Engines under the wing, ahead of the leading edge.
  const engines = [heavy ? 0.31 : 0.33];
  for (const e of engines) {
    const y = tip * e;
    const x = rootLE - y * sweep + 1.6 * s;
    const R = heavy ? 1.75 : 1.05;
    const z = wz + y * 0.08 - R * 1.1;
    for (const side of [1, -1]) {
      b.tube(
        [
          [x - 4.2 * s, R * 0.55, R * 0.55, 0],
          [x - 2.5 * s, R * 0.95, R * 0.95, 0],
          [x + 0.6 * s, R, R, 0],
          [x + 1.2 * s, R * 0.9, R * 0.9, 0],
        ],
        DARK,
        [0, y * side, z],
        12,
      );
    }
  }
  // Tailplane.
  const tx = -L / 2 + 8 * s;
  b.pair([tx, 0.5 * s, D * 0.18], 4 * s, [tx - 4 * s, (heavy ? 11 : 6.5) * s * (heavy ? 0.9 : 1), D * 0.28], 1.4 * s, [0.45 * s, 0.15 * s], GREY);
  // Fin.
  f.panel([tx + 1.5 * s, 0, D * 0.35], 6.5 * s, [tx - 4.6 * s, 0, D * 0.35 + (heavy ? 9 : 6.2) * s], 2.4 * s, [0.6 * s, 0.25 * s], WHITE, [0, 1, 0]);
  return { body: b.mesh(), accent: f.mesh(), length: L };
}

function bizjet() {
  const b = new Builder();
  const f = new Builder();
  const L = 20;
  const D = 2.2;
  fuselage(b, L, D, { nose: 1.3 });
  b.pair([1.5, D * 0.4, -D * 0.3], 3.6, [-2.8, 9.5, 0.3], 1.2, [0.5, 0.15], GREY);
  // Engines on the rear fuselage.
  for (const side of [1, -1]) {
    b.tube(
      [
        [-7.6, 0.4, 0.4, 0],
        [-6.4, 0.62, 0.62, 0],
        [-4.2, 0.65, 0.65, 0],
        [-3.8, 0.58, 0.58, 0],
      ],
      DARK,
      [0, side * 1.75, D * 0.22],
      12,
    );
  }
  // T-tail.
  f.panel([-6, 0, D * 0.3], 4.2, [-9.4, 0, D * 0.3 + 3.6], 2.2, [0.4, 0.2], WHITE, [0, 1, 0]);
  b.pair([-8.6, 0.1, D * 0.3 + 3.55], 2.1, [-10, 3.6, D * 0.3 + 3.7], 1.0, [0.25, 0.1], GREY);
  return { body: b.mesh(), accent: f.mesh(), length: L };
}

function light() {
  const b = new Builder();
  const f = new Builder();
  const L = 8.3;
  b.tube(
    [
      [-4.4, 0.08, 0.1, 0.35],
      [-2.4, 0.35, 0.4, 0.25],
      [0.2, 0.55, 0.7, 0.05],
      [2.6, 0.55, 0.62, 0],
      [3.5, 0.38, 0.4, -0.05],
      [3.9, 0.12, 0.12, -0.05],
    ],
    WHITE,
  );
  // Windows on the cabin sides and front.
  b.tube(
    [
      [0.6, 0.57, 0.3, 0.35],
      [2.2, 0.57, 0.26, 0.35],
    ],
    GLASS,
  );
  // High, straight wing on the cabin roof.
  b.pair([2.0, 0.3, 0.78], 1.5, [1.9, 5.5, 0.92], 1.2, [0.22, 0.14], WHITE);
  // Tailplane, propeller disc, wheels.
  b.pair([-3.2, 0.1, 0.3], 1.1, [-3.7, 1.7, 0.32], 0.7, [0.12, 0.08], WHITE);
  b.disc([4.0, 0, -0.05], 0.95, DARK, 'x');
  f.panel([-2.6, 0, 0.45], 1.5, [-4.0, 0, 1.75], 0.9, [0.14, 0.1], WHITE, [0, 1, 0]);
  return { body: b.mesh(), accent: f.mesh(), length: L };
}

function heli() {
  const b = new Builder();
  const f = new Builder();
  const L = 12;
  // Cabin pod and tail boom.
  b.tube(
    [
      [-2.2, 0.5, 0.7, 0.3],
      [-0.8, 1.0, 1.05, 0.1],
      [1.2, 1.0, 1.0, 0],
      [2.4, 0.75, 0.75, -0.15],
      [3.0, 0.2, 0.25, -0.25],
    ],
    WHITE,
  );
  b.tube(
    [
      [2.5, 0.68, 0.55, 0.05],
      [3.0, 0.3, 0.25, -0.15],
    ],
    GLASS,
  );
  b.tube(
    [
      [-7.8, 0.12, 0.14, 0.75],
      [-2.0, 0.3, 0.32, 0.45],
    ],
    WHITE,
  );
  // Skids.
  for (const side of [1, -1]) b.tube([[-1.5, 0.06, 0.06, 0], [2.2, 0.06, 0.06, 0]], DARK, [0, side * 0.95, -1.1], 6);
  // Main rotor disc and mast.
  b.tube([[-0.05, 0.12, 0.12, 0], [0.05, 0.12, 0.12, 0]], DARK, [0, 0, 1.2], 6);
  // Main rotor: two crossed blades.
  for (const [x, y] of [[1, 0], [0, 1]]) {
    for (const d of [1, -1]) b.panel([0.18 * y, 0.18 * x, 1.45], 0.36, [d * 5.4 * x + 0.18 * y, d * 5.4 * y + 0.18 * x, 1.45], 0.3, [0.08, 0.05], DARK);
  }
  f.panel([-6.4, 0, 0.8], 1.0, [-7.7, 0, 2.0], 0.8, [0.12, 0.08], WHITE, [0, 1, 0]);
  b.pair([-6.0, 0.1, 0.7], 0.6, [-6.2, 1.1, 0.7], 0.5, [0.1, 0.06], WHITE);
  return { body: b.mesh(), accent: f.mesh(), length: L };
}

function glider() {
  const b = new Builder();
  const f = new Builder();
  const L = 7;
  b.tube(
    [
      [-3.6, 0.07, 0.09, 0.3],
      [-1.0, 0.22, 0.26, 0.12],
      [1.0, 0.33, 0.45, 0],
      [2.6, 0.3, 0.38, -0.02],
      [3.4, 0.08, 0.08, -0.08],
    ],
    WHITE,
  );
  b.tube(
    [
      [0.5, 0.3, 0.2, 0.32],
      [2.4, 0.24, 0.12, 0.24],
    ],
    GLASS,
  );
  b.pair([1.2, 0.25, 0.25], 1.0, [0.9, 7.5, 0.6], 0.45, [0.14, 0.05], WHITE);
  f.panel([-2.8, 0, 0.3], 1.0, [-3.6, 0, 1.4], 0.7, [0.1, 0.06], WHITE, [0, 1, 0]);
  b.pair([-3.1, 0.05, 1.38], 0.6, [-3.4, 1.4, 1.4], 0.4, [0.06, 0.04], WHITE);
  return { body: b.mesh(), accent: f.mesh(), length: L };
}

export interface Model {
  body: Mesh;
  accent: Mesh;
  /** Real length in metres. */
  length: number;
}

let cache: Record<Shape, Model> | null = null;

export function models(): Record<Shape, Model> {
  cache ??= {
    airliner: airliner(false),
    heavy: airliner(true),
    jet: bizjet(),
    light: light(),
    heli: heli(),
    glider: glider(),
  };
  return cache;
}

export const SHAPES: Shape[] = ['airliner', 'heavy', 'jet', 'light', 'heli', 'glider'];
