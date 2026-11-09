// fp3 animation: placement (hip), stations, clip solver. This file starts with the hip placement;
// the clip solver joins it in step 6 of plan-fp.md.
import { norm, cross, fromCols, mv, sub } from './fp.js';
import { cam3, proj3, unproj3, rasterG, m34 } from './fp3raster.js';

const D2R = Math.PI / 180;
/** Hip placement defaults (all overridable). */
// depth: the grip anchor's eye depth (cm). The frame extent of a gun pointing into the screen is
// nearly independent of depth (the muzzle sits near the bore's vanishing point and the grip is pinned
// to place.grip), so depth is placed directly; pass place.extent to solve depth for an extent instead.
// toe_in 12 (plan default 4): at 4 deg a gun at the grip point recedes almost straight into the
// crosshair and shows only its rear; 12 shows the near side and the barrel's length (G1 still < 25 deg).
export const PLACE3 = { grip: [0.70, 0.90], depth: 29, toe_in: 12, pitch: 4, cant: 7, fov: 50, clean_slope: true };
const SLOPES = [[1, 3], [1, 2], [2, 3], [1, 1], [3, 2], [2, 1], [3, 1]];

/** Hip rotation (gun -> eye) from toe-in, pitch, cant (deg). left: mirror. */
export function hipRotation(toe = 4, pitch = 3, cant = 7, left = false) {
  const s = left ? -1 : 1;
  const b = norm([-Math.tan(toe * D2R) * s, Math.tan(pitch * D2R), -1]);
  const u0 = [-Math.sin(cant * D2R) * s, Math.cos(cant * D2R), 0];
  const Zg = [-b[0], -b[1], -b[2]], Xg = norm(cross(u0, Zg)), Yg = cross(Zg, Xg);
  return fromCols(Xg, Yg, Zg);
}

/** Extent of a set of drawables at a pose: max(bbox w / W, bbox h / H) of their pixels. */
export function extentOf(G, classes = [2, 3, 4]) {
  let x0 = Infinity, x1 = -1, y0 = Infinity, y1 = -1, n = 0;
  for (let p = 0; p < G.W * G.H; p++) {
    if (G.mat[p] < 0 || !classes.includes(G.cls[p])) continue;
    const x = p % G.W, y = (p / G.W) | 0; n++;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return n ? Math.max((x1 - x0 + 1) / G.W, (y1 - y0 + 1) / G.H) : 0;
}

/**
 * Hip placement: {P, R, fov, depth, extent, slope}. drawablesAt(eyeM) -> drawables of the
 * viewmodel parts that count for the extent (gun + hands). bore: {muzzle:[x,y,z], up} in gun space.
 */
export function placeHip(drawablesAt, size, place = {}, bore = null) {
  const pl = { ...PLACE3, ...place };
  const [W, H] = size, cam = cam3(W, H, pl.fov);
  const left = !!pl.left_handed;
  const gx = (left ? 1 - pl.grip[0] : pl.grip[0]) * W, gy = pl.grip[1] * H;
  const camLo = cam3(Math.round(W / 2), Math.round(H / 2), pl.fov);
  const measure = (R, d) => {
    const P = unproj3(cam, gx, gy, d);
    return extentOf(rasterG(drawablesAt(m34(R, P)), camLo, { ss: 1 }));
  };
  const solveD = (R) => {
    if (pl.extent == null) return pl.depth;
    let lo = 14, hi = 70;
    for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2, e = measure(R, mid); if (Math.abs(e - pl.extent) <= 0.004) return mid; if (e > pl.extent) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  };
  let toe = pl.toe_in, pitch = pl.pitch, R = hipRotation(toe, pitch, pl.cant, left), d = solveD(R), slope = null;
  if (pl.clean_slope && bore) {
    const slopeAt = (Rr) => {
      const P = unproj3(cam, gx, gy, d), a = proj3(cam, add(P, mv(Rr, [bore.muzzle[0], bore.muzzle[1], 0]))), b = proj3(cam, add(P, mv(Rr, bore.muzzle)));
      return Math.abs(b[1] - a[1]) / Math.max(1e-6, Math.abs(b[0] - a[0]));
    };
    let best = null;
    for (let dt = -1.5; dt <= 1.5001; dt += 0.25) for (let dp = -1.5; dp <= 1.5001; dp += 0.25) {
      const Rr = hipRotation(pl.toe_in + dt, pl.pitch + dp, pl.cant, left), s = slopeAt(Rr);
      for (const [r, n] of SLOPES) { const e = Math.abs(Math.log(s / (r / n))) + 0.002 * (Math.abs(dt) + Math.abs(dp)); if (!best || e < best.e) best = { e, dt, dp, r, n }; }
    }
    toe = pl.toe_in + best.dt; pitch = pl.pitch + best.dp; slope = `${best.r}:${best.n}`;
    R = hipRotation(toe, pitch, pl.cant, left); d = solveD(R);
  }
  const P = unproj3(cam, gx, gy, d);
  return { P, R, fov: pl.fov, depth: d, extent: measure(R, d), toe_in: toe, pitch, cant: pl.cant, slope, cam };
}
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export { sub };
