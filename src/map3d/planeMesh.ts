/**
 * A small low-poly aircraft for the 3D view, built in code (no model file to license).
 * Units: length 1, nose towards +y (north), wings along x, z up. deck.gl scales it in metres.
 */

type V = [number, number, number];

// Each face is a list of corners, drawn as a fan; every face is also drawn back-to-front so
// the thin wings are visible from below.
const FACES: V[][] = [
  // Fuselage: a long diamond-section body.
  [[0, 0.5, 0], [0.045, 0.3, 0], [0, 0.3, 0.045]],
  [[0, 0.5, 0], [0, 0.3, 0.045], [-0.045, 0.3, 0]],
  [[0, 0.5, 0], [0, 0.3, -0.04], [0.045, 0.3, 0]],
  [[0, 0.5, 0], [-0.045, 0.3, 0], [0, 0.3, -0.04]],
  [[0.045, 0.3, 0], [0.04, -0.4, 0], [0, -0.4, 0.04], [0, 0.3, 0.045]],
  [[-0.045, 0.3, 0], [0, 0.3, 0.045], [0, -0.4, 0.04], [-0.04, -0.4, 0]],
  [[0.045, 0.3, 0], [0, 0.3, -0.04], [0, -0.4, -0.035], [0.04, -0.4, 0]],
  [[-0.045, 0.3, 0], [-0.04, -0.4, 0], [0, -0.4, -0.035], [0, 0.3, -0.04]],
  [[0.04, -0.4, 0], [0, -0.5, 0.02], [0, -0.4, 0.04]],
  [[-0.04, -0.4, 0], [0, -0.4, 0.04], [0, -0.5, 0.02]],
  // Swept wings.
  [[0.04, 0.12, 0], [0.5, -0.12, 0.02], [0.5, -0.2, 0.02], [0.04, -0.08, 0]],
  [[-0.04, 0.12, 0], [-0.04, -0.08, 0], [-0.5, -0.2, 0.02], [-0.5, -0.12, 0.02]],
  // Tailplane.
  [[0.03, -0.34, 0.01], [0.2, -0.46, 0.02], [0.2, -0.5, 0.02], [0.03, -0.44, 0.01]],
  [[-0.03, -0.34, 0.01], [-0.03, -0.44, 0.01], [-0.2, -0.5, 0.02], [-0.2, -0.46, 0.02]],
  // Fin.
  [[0, -0.28, 0.03], [0, -0.48, 0.2], [0, -0.5, 0.2], [0, -0.48, 0.02]],
];

function normal(a: V, b: V, c: V): V {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: V = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

export function planeMesh() {
  const pos: number[] = [];
  const nor: number[] = [];
  const tri = (a: V, b: V, c: V) => {
    const n = normal(a, b, c);
    pos.push(...a, ...b, ...c);
    nor.push(...n, ...n, ...n);
  };
  for (const f of FACES) {
    for (let i = 1; i + 1 < f.length; i++) {
      tri(f[0], f[i], f[i + 1]);
      tri(f[0], f[i + 1], f[i]); // back face
    }
  }
  return {
    positions: { value: new Float32Array(pos), size: 3 },
    normals: { value: new Float32Array(nor), size: 3 },
  };
}
