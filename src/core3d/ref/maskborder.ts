// A mask's border as outlines: loops at half coverage (sub-pixel, marching squares), outer loops and
// holes told apart, then each loop simplified into the fewest straight and arc sides within a
// tolerance, corners kept. Picture coordinates: pixel (i, j) covers [i, i+1] x [j, j+1], its centre
// is (i + 0.5, j + 0.5), the same as the edge finder's.
import type { Pt } from "./contour.ts";
import type { SideSpec, Stated } from "./stated.ts";

/** Coverage 0..255 per pixel, row major. */
export type ByteMask = { width: number; height: number; a: Uint8Array };

export type Loop = {
  pts: Pt[];
  /** Area in px (positive). */
  area: number;
  hole: boolean;
  /** Bounds [x, y, w, h]. */
  bounds: [number, number, number, number];
};

const T = 127.5;

/** Closed loops of the mask's border at half coverage, largest first; holes flagged. */
export function maskLoops(m: ByteMask, minArea = 12): Loop[] {
  const { width: w, height: h, a } = m;
  const v = (x: number, y: number) =>
    x < 0 || y < 0 || x >= w || y >= h ? 0 : a[y * w + x];
  // crossing points keyed by edge: horizontal edge (x,y)-(x+1,y) and vertical (x,y)-(x,y+1)
  const W = w + 2;
  const hKey = (x: number, y: number) => ((y + 1) * W + (x + 1)) * 2;
  const vKey = (x: number, y: number) => ((y + 1) * W + (x + 1)) * 2 + 1;
  const point = new Map<number, Pt>();
  const link = new Map<number, number[]>();
  const cross = (
    key: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ) => {
    if (!point.has(key)) {
      const a0 = v(x0, y0);
      const a1 = v(x1, y1);
      const t = (T - a0) / (a1 - a0);
      point.set(key, [x0 + (x1 - x0) * t + 0.5, y0 + (y1 - y0) * t + 0.5]);
    }
    return key;
  };
  const seg = (p: number, q: number) => {
    const lp = link.get(p);
    if (lp) lp.push(q);
    else link.set(p, [q]);
    const lq = link.get(q);
    if (lq) lq.push(p);
    else link.set(q, [p]);
  };
  for (let y = -1; y < h; y++)
    for (let x = -1; x < w; x++) {
      const tl = v(x, y) > T ? 1 : 0;
      const tr = v(x + 1, y) > T ? 1 : 0;
      const br = v(x + 1, y + 1) > T ? 1 : 0;
      const bl = v(x, y + 1) > T ? 1 : 0;
      const c = tl | (tr << 1) | (br << 2) | (bl << 3);
      if (c === 0 || c === 15) continue;
      const top = () => cross(hKey(x, y), x, y, x + 1, y);
      const bottom = () => cross(hKey(x, y + 1), x, y + 1, x + 1, y + 1);
      const left = () => cross(vKey(x, y), x, y, x, y + 1);
      const right = () => cross(vKey(x + 1, y), x + 1, y, x + 1, y + 1);
      switch (c) {
        case 1:
        case 14:
          seg(left(), top());
          break;
        case 2:
        case 13:
          seg(top(), right());
          break;
        case 4:
        case 11:
          seg(right(), bottom());
          break;
        case 8:
        case 7:
          seg(bottom(), left());
          break;
        case 3:
        case 12:
          seg(left(), right());
          break;
        case 6:
        case 9:
          seg(top(), bottom());
          break;
        case 5:
        case 10: {
          const centre =
            (v(x, y) + v(x + 1, y) + v(x + 1, y + 1) + v(x, y + 1)) / 4 > T;
          // inside corners joined through the centre when it is inside
          if ((c === 5) === centre) {
            seg(left(), bottom());
            seg(top(), right());
          } else {
            seg(left(), top());
            seg(right(), bottom());
          }
          break;
        }
      }
    }
  // walk the links into loops
  const used = new Set<number>();
  const loops: Loop[] = [];
  for (const start of link.keys()) {
    if (used.has(start)) continue;
    const keys: number[] = [start];
    used.add(start);
    let prev = -1;
    let cur = start;
    for (;;) {
      const ns = link.get(cur) as number[];
      const next = ns.find((k) => k !== prev && !used.has(k));
      if (next === undefined) break;
      used.add(next);
      keys.push(next);
      prev = cur;
      cur = next;
    }
    if (keys.length < 4) continue;
    const pts = keys.map((k) => point.get(k) as Pt);
    const sa = signedArea(pts);
    if (Math.abs(sa) < minArea) continue;
    loops.push({ pts, area: Math.abs(sa), hole: false, bounds: boundsOf(pts) });
  }
  // a loop inside an odd number of others is a hole
  for (const L of loops) {
    let depth = 0;
    for (const M of loops)
      if (M !== L && M.area > L.area && inside(M.pts, L.pts[0])) depth++;
    L.hole = depth % 2 === 1;
  }
  return loops.sort((p, q) => q.area - p.area);
}

export function signedArea(p: Pt[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function boundsOf(p: Pt[]): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const q of p) {
    x0 = Math.min(x0, q[0]);
    y0 = Math.min(y0, q[1]);
    x1 = Math.max(x1, q[0]);
    y1 = Math.max(y1, q[1]);
  }
  return [x0, y0, x1 - x0, y1 - y0];
}

export function inside(poly: Pt[], p: Pt): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      c = !c;
  }
  return c;
}

function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t =
    l2 > 0
      ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
      : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Douglas-Peucker on the open run pts[i..j] (indices into a closed loop, j > i, wrapping). */
function dp(pts: Pt[], i: number, j: number, tol: number, out: number[]): void {
  const n = pts.length;
  const a = pts[i % n];
  const b = pts[j % n];
  let worst = -1;
  let at = -1;
  for (let k = i + 1; k < j; k++) {
    const d = distToSeg(pts[k % n], a, b);
    if (d > worst) {
      worst = d;
      at = k;
    }
  }
  if (worst > tol && at > 0) {
    dp(pts, i, at, tol, out);
    out.push(at);
    dp(pts, at, j, tol, out);
  }
}

/** A circle through points (algebraic fit); null when they are nearly on a line. */
export function circleFit(pts: Pt[]): { c: Pt; r: number } | null {
  const n = pts.length;
  if (n < 3) return null;
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p[0];
    my += p[1];
  }
  mx /= n;
  my /= n;
  let suu = 0;
  let svv = 0;
  let suv = 0;
  let suuu = 0;
  let svvv = 0;
  let suvv = 0;
  let svuu = 0;
  for (const p of pts) {
    const u = p[0] - mx;
    const v = p[1] - my;
    suu += u * u;
    svv += v * v;
    suv += u * v;
    suuu += u * u * u;
    svvv += v * v * v;
    suvv += u * v * v;
    svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-9) return null;
  const b1 = 0.5 * (suuu + suvv);
  const b2 = 0.5 * (svvv + svuu);
  const uc = (b1 * svv - b2 * suv) / det;
  const vc = (suu * b2 - suv * b1) / det;
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n);
  if (!Number.isFinite(r)) return null;
  return { c: [uc + mx, vc + my], r };
}

export type BorderSide = { from: Pt; to: Pt; through?: Pt };

function turnAt(pts: Pt[], prev: number, k: number, next: number): number {
  const n = pts.length;
  const a = pts[((prev % n) + n) % n];
  const b = pts[k % n];
  const c = pts[next % n];
  const a1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const a2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
  let d = a2 - a1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/**
 * The fewest straight and arc sides that stay within `tol` px of a closed loop. Corners (turns
 * over `cornerDeg` between neighbouring pieces) are kept; runs of short pieces that lie on one
 * circle within the tolerance become one arc.
 */
export function simplifyLoop(
  loop: Pt[],
  tol: number,
  cornerDeg = 35,
): BorderSide[] {
  const n = loop.length;
  // start at the point farthest from the first, so the run is split at a real extreme
  let far = 0;
  let fd = -1;
  for (let k = 0; k < n; k++) {
    const d = Math.hypot(loop[k][0] - loop[0][0], loop[k][1] - loop[0][1]);
    if (d > fd) {
      fd = d;
      far = k;
    }
  }
  const idx: number[] = [0];
  dp(loop, 0, far, tol, idx);
  idx.push(far);
  dp(loop, far, n, tol, idx);
  // vertices as indices in 0..n-1, in order; begin at the sharpest corner
  const V = idx.map((k) => k % n);
  // the two forced splits (first point, farthest point) need not be corners: drop any vertex whose
  // neighbours' straight line still holds the points between within the tolerance
  for (let changed = true; changed && V.length > 3;) {
    changed = false;
    for (let q = 0; q < V.length && V.length > 3; q++) {
      const a = V[(q - 1 + V.length) % V.length];
      const c = V[(q + 1) % V.length];
      const end = c > a ? c : c + n;
      let ok = true;
      for (let k = a + 1; k < end && ok; k++)
        if (distToSeg(loop[k % n], loop[a], loop[c % n]) > tol) ok = false;
      if (ok) {
        V.splice(q, 1);
        changed = true;
        q--;
      }
    }
  }
  const m = V.length;
  const turn = (q: number) =>
    Math.abs(turnAt(loop, V[(q - 1 + m) % m], V[q], V[(q + 1) % m]));
  let s0 = 0;
  for (let q = 1; q < m; q++) if (turn(q) > turn(s0)) s0 = q;
  // increasing indices from V[s0] once round the loop to V[s0] + n
  const VV: number[] = V.slice(s0).concat(V.slice(0, s0).map((k) => k + n));
  VV.push(V[s0] + n);
  const P = (k: number) => loop[((k % n) + n) % n];
  const run = (a: number, b: number) => {
    const out: Pt[] = [];
    for (let k = a; k <= b; k++) out.push(P(k));
    return out;
  };
  const cornerRad = (cornerDeg * Math.PI) / 180;
  const sides: BorderSide[] = [];
  const span: [number, number][] = [];
  let q = 0;
  const last = VV.length - 1;
  while (q < last) {
    // try the longest arc from VV[q]
    let best = q + 1;
    let bestArc: { c: Pt; r: number } | null = null;
    let sign = 0;
    for (let e = q + 2; e <= last; e++) {
      // an inner vertex with a sharp turn is a corner: stop
      const tv = turnAt(loop, VV[e - 2], VV[e - 1], VV[e]);
      if (Math.abs(tv) > cornerRad) break;
      const s = Math.sign(tv);
      if (sign === 0) sign = s;
      else if (s !== 0 && s !== sign) break;
      const pts = run(VV[q], VV[e]);
      const c = circleFit(pts);
      if (!c) break;
      let worst = 0;
      for (const p of pts)
        worst = Math.max(
          worst,
          Math.abs(Math.hypot(p[0] - c.c[0], p[1] - c.c[1]) - c.r),
        );
      const a = P(VV[q]);
      const b = P(VV[e]);
      const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
      // keep arcs under a half turn and clearly curved
      const sag = c.r - Math.sqrt(Math.max(0, c.r * c.r - (chord * chord) / 4));
      if (worst > tol || chord < 1 || sag < tol * 0.5 || chord > 1.98 * c.r) {
        if (worst > tol) break;
        continue;
      }
      best = e;
      bestArc = c;
    }
    const a = P(VV[q]);
    const b = P(VV[best]);
    if (bestArc && best > q + 1) {
      const mid = P(Math.round((VV[q] + VV[best]) / 2));
      sides.push({ from: a, to: b, through: mid });
    } else sides.push({ from: a, to: b });
    span.push([VV[q], VV[best]]);
    q = best;
  }
  // the start may fall inside a round: join the last and first sides when one circle holds both
  if (sides.length > 2) {
    const k0 = span[span.length - 1][0];
    const k1 = span[0][1] + n;
    const pts = run(k0, k1);
    const c = circleFit(pts);
    const a = P(k0);
    const b = P(k1);
    const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (c && chord < 1.98 * c.r) {
      let worst = 0;
      for (const p of pts)
        worst = Math.max(
          worst,
          Math.abs(Math.hypot(p[0] - c.c[0], p[1] - c.c[1]) - c.r),
        );
      const sag = c.r - Math.sqrt(Math.max(0, c.r * c.r - (chord * chord) / 4));
      if (worst <= tol && sag >= tol * 0.5) {
        sides.pop();
        sides.shift();
        sides.unshift({
          from: a,
          to: b,
          through: P(Math.round((k0 + k1) / 2)),
        });
      }
    }
  }
  return sides;
}

/** A stated outline (sharp corners) from border sides, snapped within `search` px. */
export function statedFromBorder(sides: BorderSide[], search: number): Stated {
  const sp: SideSpec[] = sides.map((s) =>
    s.through
      ? { from: s.from, to: s.to, through: s.through }
      : { from: s.from, to: s.to },
  );
  return {
    closed: true,
    kind: "sides",
    sides: sp,
    corners: sp.map(() => 0),
    pref: "nearest",
    step: "any",
    search,
  };
}

/** Largest distance from the loop's points to the sides (px). */
export function sidesDeviation(loop: Pt[], sides: BorderSide[]): number {
  let worst = 0;
  for (const p of loop) {
    let d = Infinity;
    for (const s of sides) {
      if (s.through) {
        const c = circleFit([s.from, s.through, s.to]);
        if (c) {
          // distance to the circle, limited to the arc's span by the chord ends
          const dc = Math.abs(Math.hypot(p[0] - c.c[0], p[1] - c.c[1]) - c.r);
          const de = Math.min(
            Math.hypot(p[0] - s.from[0], p[1] - s.from[1]),
            Math.hypot(p[0] - s.to[0], p[1] - s.to[1]),
          );
          const onSpan = distToSeg(p, s.from, s.to) < c.r;
          d = Math.min(d, onSpan ? dc : de);
          continue;
        }
      }
      d = Math.min(d, distToSeg(p, s.from, s.to));
    }
    worst = Math.max(worst, d);
  }
  return worst;
}
