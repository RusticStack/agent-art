// H5 proof painter (development time): a perspective camera with a stated vertical field of view
// and a near plane (triangles clipped against it, not dropped), flat shading, one tone per facet.
// Used for the first-person frame: the camera at the eye, looking along the aim.
import type { Tile, V3 } from "../P7.1/render.ts";

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export interface Camera {
  at: V3;
  look: V3;
  up: V3;
  /** Vertical field of view, degrees. */
  fov: number;
  near: number;
}

/** Renders triangles through a perspective camera; w x h pixels. */
export function perspective(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  cam: Camera,
  w: number,
  h: number,
  colour: (face: number) => V3,
): Tile {
  const f = norm(cam.look);
  const r = norm(cross(f, cam.up));
  const u = cross(r, f);
  const focal = h / 2 / Math.tan((cam.fov * Math.PI) / 360);
  const img = new Uint8Array(w * h * 3);
  for (let i = 0; i < img.length; i += 3)
    ((img[i] = 205), (img[i + 1] = 214), (img[i + 2] = 222));
  const zb = new Float64Array(w * h).fill(0);
  // light from the upper left behind the camera
  const L = norm(add(add(scl(r, -0.4), scl(u, 0.6)), scl(f, -0.7)));
  const cam3 = (p: V3): V3 => {
    const q = sub(p, cam.at);
    return [dot(q, r), dot(q, u), dot(q, f)];
  };
  const vtx = (i: number): V3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  for (let t = 0; t < T.length; t += 3) {
    const A = vtx(T[t]),
      B = vtx(T[t + 1]),
      C = vtx(T[t + 2]);
    const n = norm(cross(sub(B, A), sub(C, A)));
    // back faces: the face turned away from the camera
    if (dot(n, sub(cam.at, A)) <= 0) continue;
    let poly = [cam3(A), cam3(B), cam3(C)];
    // clip against the near plane
    const out: V3[] = [];
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k],
        b = poly[(k + 1) % poly.length];
      const ia = a[2] >= cam.near,
        ib = b[2] >= cam.near;
      if (ia) out.push(a);
      if (ia !== ib) {
        const s = (cam.near - a[2]) / (b[2] - a[2]);
        out.push([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, cam.near]);
      }
    }
    if (out.length < 3) continue;
    poly = out;
    const k = Math.max(0, dot(n, L));
    const s = Math.min(1, 0.25 + 0.8 * k);
    const base = colour(t / 3);
    const col = base.map((x) => Math.round(255 * Math.min(1, x * s)));
    const pr = poly.map((p) => [
      w / 2 + (p[0] / p[2]) * focal,
      h / 2 - (p[1] / p[2]) * focal,
      1 / p[2],
    ]);
    for (let q = 1; q + 1 < pr.length; q++) {
      const a = pr[0],
        b = pr[q],
        c = pr[q + 1];
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 1e-12) continue;
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
      const x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
      const y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      const lab = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const lbc = Math.hypot(c[0] - b[0], c[1] - b[1]);
      const lca = Math.hypot(a[0] - c[0], a[1] - c[1]);
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5,
            py = y + 0.5;
          const w0 =
            ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
          const w1 =
            ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
          const kk = y * w + x;
          if (z <= zb[kk]) continue;
          zb[kk] = z;
          // edges of the original triangle only (not of the clip fan)
          let e = 1;
          const d = Math.min(
            q === 1 ? (w2 * Math.abs(area)) / (lab || 1) : Infinity,
            (w0 * Math.abs(area)) / (lbc || 1),
            q + 2 === pr.length ? (w1 * Math.abs(area)) / (lca || 1) : Infinity,
          );
          if (d < 0.7) e = 0.7;
          img[kk * 3] = col[0] * e;
          img[kk * 3 + 1] = col[1] * e;
          img[kk * 3 + 2] = col[2] * e;
        }
    }
  }
  return { w, h, img };
}
