// Camera of a perspective picture, fitted to the silhouette: the camera whose render of the model's
// silhouette lies on the picture's mask. No point pairs are read. Coarse search over directions at a
// low size (distance, shift and roll follow from the mask's size, centre and long axis), then
// refinement of all seven numbers (direction, roll, distance, field of view, picture shift) against
// the border distance at growing sizes. The reply names the second-best direction and the places of
// the worst gaps, so a wrong model is not mistaken for a wrong camera.
//
// Camera convention as the look service: Y up, the camera looks at `target` from `position`, vertical
// field of view `fov` over the picture height. Roll turns the picture about the view axis; shift moves
// the picture's centre (pixels, + right and down). With roll or shift the look service needs `matrix`
// (camera to world) and `projection`; both are given.

import {
  disagreeing,
  measurePairs,
  pairBias,
  pairCost,
  preparePairs,
  type CamPair,
  type PairResult,
} from "./campairs.ts";

export type { CamPair, PairResult } from "./campairs.ts";
import { camBasis } from "./campairs.ts";
import { liftPair, mirrorCost, type SymPairObs } from "./symmetry.ts";

export type V3 = [number, number, number];

export type FitMesh = {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
};

/** The numbers searched. Angles in degrees. */
export type CamParams = {
  az: number;
  el: number;
  roll: number;
  /** Distance from the target (the model's bounding-box centre), metres. */
  distance: number;
  /** Vertical field of view, degrees. */
  fov: number;
  /** Shift of the picture centre in picture pixels (+ right, + down). */
  sx: number;
  sy: number;
};

export type Target = {
  width: number;
  height: number;
  /** Coverage 0..255 per pixel. */
  a: Uint8Array;
  /**
   * Where to compare (255 inside), for a model that covers only part of the subject: mask and
   * render are both cut to it, so its border is no gap.
   */
  window?: Uint8Array;
};

type Level = {
  scale: number;
  w: number;
  h: number;
  mask: Uint8Array;
  /** Distance (px at this level) to the mask's border, per pixel. */
  dist: Float32Array;
  border: Int32Array;
  area: number;
  cx: number;
  cy: number;
  axis: number;
  win: Uint8Array | null;
  /** Bounding box of the mask, px at this level. */
  box: Box;
};

/** Inclusive pixel box. */
export type Box = { x0: number; y0: number; x1: number; y1: number };

const D2R = Math.PI / 180;

// ---------------------------------------------------------------- projection

type Basis = { P: V3; r: V3; u: V3; f: V3; F: number; cx: number; cy: number };

function basisOf(c: CamParams, centre: V3, W: number, H: number): Basis {
  const az = c.az * D2R;
  const el = c.el * D2R;
  const dir: V3 = [
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    Math.cos(az) * Math.cos(el),
  ];
  const P: V3 = [
    centre[0] + dir[0] * c.distance,
    centre[1] + dir[1] * c.distance,
    centre[2] + dir[2] * c.distance,
  ];
  const f: V3 = [-dir[0], -dir[1], -dir[2]];
  let up: V3 = [0, 1, 0];
  if (Math.abs(f[1]) > 0.999) up = [0, 0, -1];
  let r = cross(f, up);
  r = norm(r);
  let u = cross(r, f);
  const k = c.roll * D2R;
  const cs = Math.cos(k);
  const sn = Math.sin(k);
  const r2: V3 = [
    r[0] * cs + u[0] * sn,
    r[1] * cs + u[1] * sn,
    r[2] * cs + u[2] * sn,
  ];
  u = [u[0] * cs - r[0] * sn, u[1] * cs - r[1] * sn, u[2] * cs - r[2] * sn];
  r = r2;
  const F = H / 2 / Math.tan((c.fov * D2R) / 2);
  return { P, r, u, f, F, cx: W / 2 + c.sx, cy: H / 2 + c.sy };
}

function cross(a: V3, b: V3): V3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function norm(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** Picture position (px) of a point, or null behind the camera. */
export function projectPoint(
  c: CamParams,
  centre: V3,
  W: number,
  H: number,
  p: V3,
): [number, number] | null {
  const B = basisOf(c, centre, W, H);
  const v: V3 = [p[0] - B.P[0], p[1] - B.P[1], p[2] - B.P[2]];
  const z = v[0] * B.f[0] + v[1] * B.f[1] + v[2] * B.f[2];
  if (z <= 1e-9) return null;
  const x = v[0] * B.r[0] + v[1] * B.r[1] + v[2] * B.r[2];
  const y = v[0] * B.u[0] + v[1] * B.u[1] + v[2] * B.u[2];
  return [B.cx + (B.F * x) / z, B.cy - (B.F * y) / z];
}

/**
 * Silhouette of the mesh for a camera, rendered at `scale` of the picture's size (w x h pixels):
 * 1 where any triangle covers the pixel centre. Triangles reaching behind the camera are skipped.
 */
export function silhouette(
  mesh: FitMesh,
  centre: V3,
  c: CamParams,
  W: number,
  H: number,
  scale: number,
  w: number,
  h: number,
  out?: Uint8Array,
  box?: Box,
  /**
   * Only triangles turned one way on the picture. For a closed mesh with consistent winding this is
   * the same silhouette (every line of sight through it crosses both ways), at half the cost.
   */
  oneWay = false,
): Uint8Array {
  const B = basisOf(c, centre, W, H);
  const pos = mesh.positions;
  const nv = pos.length / 3;
  const X = new Float64Array(nv);
  const Y = new Float64Array(nv);
  const Z = new Float64Array(nv);
  let bx0 = Infinity;
  let by0 = Infinity;
  let bx1 = -Infinity;
  let by1 = -Infinity;
  for (let i = 0; i < nv; i++) {
    const vx = pos[3 * i] - B.P[0];
    const vy = pos[3 * i + 1] - B.P[1];
    const vz = pos[3 * i + 2] - B.P[2];
    const z = vx * B.f[0] + vy * B.f[1] + vz * B.f[2];
    Z[i] = z;
    const x = vx * B.r[0] + vy * B.r[1] + vz * B.r[2];
    const y = vx * B.u[0] + vy * B.u[1] + vz * B.u[2];
    X[i] = (B.cx + (B.F * x) / z) * scale - 0.5;
    Y[i] = (B.cy - (B.F * y) / z) * scale - 0.5;
    if (box && z > 1e-6) {
      if (X[i] < bx0) bx0 = X[i];
      if (X[i] > bx1) bx1 = X[i];
      if (Y[i] < by0) by0 = Y[i];
      if (Y[i] > by1) by1 = Y[i];
    }
  }
  if (box) {
    box.x0 = Math.max(0, Math.floor(bx0));
    box.y0 = Math.max(0, Math.floor(by0));
    box.x1 = Math.min(w - 1, Math.ceil(bx1));
    box.y1 = Math.min(h - 1, Math.ceil(by1));
  }
  const m = out ?? new Uint8Array(w * h);
  m.fill(0);
  const idx = mesh.indices;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t];
    const b = idx[t + 1];
    const d = idx[t + 2];
    if (Z[a] <= 1e-6 || Z[b] <= 1e-6 || Z[d] <= 1e-6) continue;
    if (
      oneWay &&
      (X[b] - X[a]) * (Y[d] - Y[a]) - (X[d] - X[a]) * (Y[b] - Y[a]) <= 0
    )
      continue;
    fillTri(m, w, h, X[a], Y[a], X[b], Y[b], X[d], Y[d]);
  }
  return m;
}

function fillTri(
  m: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (area === 0) return;
  const s = area > 0 ? 1 : -1;
  const minX = Math.max(0, Math.ceil(Math.min(x0, x1, x2)));
  const maxX = Math.min(w - 1, Math.floor(Math.max(x0, x1, x2)));
  const minY = Math.max(0, Math.ceil(Math.min(y0, y1, y2)));
  const maxY = Math.min(h - 1, Math.floor(Math.max(y0, y1, y2)));
  if (minX > maxX || minY > maxY) return;
  for (let y = minY; y <= maxY; y++) {
    // the span of this row inside the triangle, from the three edges (no allocation per row)
    const span = { lo: minX, hi: maxX };
    if (
      !edgeSpan(span, s, y, x0, y0, x1, y1) ||
      !edgeSpan(span, s, y, x1, y1, x2, y2) ||
      !edgeSpan(span, s, y, x2, y2, x0, y0) ||
      span.lo > span.hi
    )
      continue;
    if (span.lo === span.hi) m[y * w + span.lo] = 1;
    else m.fill(1, y * w + span.lo, y * w + span.hi + 1);
  }
}

/** Narrow the row span to one edge's inside; false when the row is outside it. */
function edgeSpan(
  span: { lo: number; hi: number },
  s: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): boolean {
  // inside: s * ((bx-ax)*(y-ay) - (by-ay)*(x-ax)) >= 0, linear in x
  const k = -s * (by - ay);
  const c = s * (bx - ax) * (y - ay) + s * (by - ay) * ax;
  if (k === 0) return c >= 0;
  if (k > 0) span.lo = Math.max(span.lo, Math.ceil(-c / k));
  else span.hi = Math.min(span.hi, Math.floor(-c / k));
  return true;
}

/** Closed with consistent winding: every directed edge once, and its reverse once. */
export function closedOneWay(mesh: FitMesh): boolean {
  const idx = mesh.indices;
  const n = mesh.positions.length / 3;
  const edges = new Map<number, number>();
  for (let t = 0; t < idx.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = idx[t + k];
      const b = idx[t + ((k + 1) % 3)];
      const key = a * n + b;
      if (edges.has(key)) return false;
      edges.set(key, 1);
    }
  for (const key of edges.keys()) {
    const a = Math.floor(key / n);
    const b = key - a * n;
    if (!edges.has(b * n + a)) return false;
  }
  return idx.length > 0;
}

/**
 * A lighter mesh with about the same silhouette: vertices merged per cube of side `cell` metres
 * (vertex clustering, the mean of each cube's vertices), collapsed and repeated triangles dropped.
 * The outline moves by under a cell.
 */
export function clusterMesh(mesh: FitMesh, cell: number): FitMesh {
  const p = mesh.positions;
  const nv = p.length / 3;
  let lx = Infinity;
  let ly = Infinity;
  let lz = Infinity;
  for (let i = 0; i < nv; i++) {
    lx = Math.min(lx, p[3 * i]);
    ly = Math.min(ly, p[3 * i + 1]);
    lz = Math.min(lz, p[3 * i + 2]);
  }
  const M = 1 << 16;
  let hx = -Infinity;
  for (let i = 0; i < p.length; i++) hx = Math.max(hx, Math.abs(p[i]));
  cell = Math.max(cell, (2 * hx + 1e-9) / (M - 2));
  const ids = new Map<number, number>();
  const remap = new Int32Array(nv);
  const sum: number[] = [];
  const cnt: number[] = [];
  for (let i = 0; i < nv; i++) {
    const ix = Math.floor((p[3 * i] - lx) / cell);
    const iy = Math.floor((p[3 * i + 1] - ly) / cell);
    const iz = Math.floor((p[3 * i + 2] - lz) / cell);
    const key = (ix * M + iy) * M + iz;
    let id = ids.get(key);
    if (id === undefined) {
      id = cnt.length;
      ids.set(key, id);
      cnt.push(0);
      sum.push(0, 0, 0);
    }
    remap[i] = id;
    cnt[id]++;
    sum[3 * id] += p[3 * i];
    sum[3 * id + 1] += p[3 * i + 1];
    sum[3 * id + 2] += p[3 * i + 2];
  }
  const n = cnt.length;
  const pos = new Float64Array(3 * n);
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 3; k++) pos[3 * i + k] = sum[3 * i + k] / cnt[i];
  const idx = mesh.indices;
  const seen = new Set<number>();
  const out: number[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = remap[idx[t]];
    const b = remap[idx[t + 1]];
    const c = remap[idx[t + 2]];
    if (a === b || b === c || a === c) continue;
    const lo = Math.min(a, b, c);
    const hi = Math.max(a, b, c);
    const key = (lo * n + (a + b + c - lo - hi)) * n + hi;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a, b, c);
  }
  return { positions: pos, indices: Uint32Array.from(out) };
}

// ---------------------------------------------------------------- picture side

/** Exact squared Euclidean distance transform to the set pixels (Felzenszwalb and Huttenlocher). */
export function edt(feature: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e20;
  const d = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = feature[i] ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const o = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const pass = (len: number) => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      o[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = d[y * w + x];
    pass(h);
    for (let y = 0; y < h; y++) d[y * w + x] = o[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = d[y * w + x];
    pass(w);
    for (let x = 0; x < w; x++) d[y * w + x] = o[x];
  }
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = Math.sqrt(d[i]);
  return out;
}

/** Border pixels of a 0/1 mask: set pixels with an unset 4-neighbour (or on the frame). */
function borderOf(m: Uint8Array, w: number, h: number): Uint8Array {
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!m[i]) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === w - 1 ||
        y === h - 1 ||
        !m[i - 1] ||
        !m[i + 1] ||
        !m[i - w] ||
        !m[i + w]
      )
        o[i] = 1;
    }
  return o;
}

function moments(
  m: Uint8Array,
  w: number,
  h: number,
): { area: number; cx: number; cy: number; axis: number } {
  let n = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (m[y * w + x]) {
        n++;
        sx += x;
        sy += y;
      }
  if (!n) return { area: 0, cx: w / 2, cy: h / 2, axis: 0 };
  const cx = sx / n;
  const cy = sy / n;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (m[y * w + x]) {
        xx += (x - cx) * (x - cx);
        yy += (y - cy) * (y - cy);
        xy += (x - cx) * (y - cy);
      }
  return { area: n, cx, cy, axis: 0.5 * Math.atan2(2 * xy, xx - yy) };
}

function boxOf(m: Uint8Array, w: number, h: number): Box {
  let x0 = w;
  let x1 = -1;
  let y0 = h;
  let y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (m[y * w + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return { x0, y0, x1, y1 };
}

/** The mask's larger bounding-box side at this level, px. */
function extentPx(L: Level): number {
  const b = L.box;
  return b.x1 < 0 ? 0 : Math.max(b.x1 - b.x0, b.y1 - b.y0) + 1;
}

function level(t: Target, scale: number): Level {
  const w = Math.max(8, Math.round(t.width * scale));
  const h = Math.max(8, Math.round(t.height * scale));
  const sx = t.width / w;
  const sy = t.height / h;
  const mask = new Uint8Array(w * h);
  const win = t.window ? new Uint8Array(w * h) : null;
  // area average of the coverage, then half
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const X0 = Math.floor(x * sx);
      const X1 = Math.max(X0 + 1, Math.floor((x + 1) * sx));
      const Y0 = Math.floor(y * sy);
      const Y1 = Math.max(Y0 + 1, Math.floor((y + 1) * sy));
      let s = 0;
      let sw = 0;
      let n = 0;
      for (let Y = Y0; Y < Math.min(Y1, t.height); Y++)
        for (let X = X0; X < Math.min(X1, t.width); X++) {
          s += t.a[Y * t.width + X];
          if (t.window) sw += t.window[Y * t.width + X];
          n++;
        }
      const inWin = !win || (n > 0 && sw / n > 127.5);
      if (win) win[y * w + x] = inWin ? 1 : 0;
      mask[y * w + x] = inWin && n && s / n > 127.5 ? 1 : 0;
    }
  const b = borderOf(mask, w, h);
  const dist = edt(b, w, h);
  const border: number[] = [];
  for (let i = 0; i < w * h; i++) if (b[i]) border.push(i);
  const mo = moments(mask, w, h);
  return {
    scale: w / t.width,
    w,
    h,
    mask,
    dist,
    border: Int32Array.from(border),
    area: mo.area,
    cx: mo.cx,
    cy: mo.cy,
    axis: mo.axis,
    win,
    box: boxOf(mask, w, h),
  };
}

// ---------------------------------------------------------------- scores

type Score = {
  iou: number;
  /** Symmetric mean border distance, px at this level. */
  mean: number;
  cost: number;
};

/**
 * Overlap and border distance. `both`: the mean of both ways (model border to the mask's border and
 * back, one distance transform more); else the model's border only, with the overlap standing in
 * for the other way (fast, used while searching).
 */
function score(L: Level, r: Uint8Array, both = true, box?: Box): Score {
  if (!both && box) return quickScore(L, r, box);
  let inter = 0;
  let uni = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = L.mask[i];
    if (a && b) inter++;
    if (a || b) uni++;
  }
  const iou = uni ? inter / uni : 0;
  if (!inter) return { iou, mean: 1e6, cost: 1e6 };
  const rb = borderOf(r, L.w, L.h);
  let s1 = 0;
  let n1 = 0;
  for (let i = 0; i < rb.length; i++)
    if (rb[i]) {
      s1 += L.dist[i];
      n1++;
    }
  if (!both) {
    const m1 = s1 / (n1 || 1);
    return {
      iou,
      mean: m1,
      cost: m1 + 0.25 * Math.sqrt(L.w * L.h) * (1 - iou),
    };
  }
  const rd = edt(rb, L.w, L.h);
  let s2 = 0;
  for (const i of L.border) s2 += rd[i];
  const n2 = L.border.length || 1;
  const mean = 0.5 * (s1 / (n1 || 1) + s2 / n2);
  // the border distance leads; overlap keeps a far-off start from settling on a sliver
  return { iou, mean, cost: mean + 0.25 * Math.sqrt(L.w * L.h) * (1 - iou) };
}

/**
 * The one-sided score of `score(L, r, false)`, counted only inside the box round the render and the
 * mask (outside both nothing is set, so the numbers are the same) and without a border picture.
 */
function quickScore(L: Level, r: Uint8Array, box: Box): Score {
  const { w, h } = L;
  const x0 = Math.max(0, Math.min(box.x0, L.box.x0) - 1);
  const y0 = Math.max(0, Math.min(box.y0, L.box.y0) - 1);
  const x1 = Math.min(w - 1, Math.max(box.x1, L.box.x1) + 1);
  const y1 = Math.min(h - 1, Math.max(box.y1, L.box.y1) + 1);
  let inter = 0;
  let uni = 0;
  let s1 = 0;
  let n1 = 0;
  const m = L.mask;
  const dist = L.dist;
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    const edgeY = y === 0 || y === h - 1;
    for (let x = x0; x <= x1; x++) {
      const i = row + x;
      const a = r[i];
      const b = m[i];
      if (a) {
        uni++;
        if (b) inter++;
        if (
          edgeY ||
          x === 0 ||
          x === w - 1 ||
          !r[i - 1] ||
          !r[i + 1] ||
          !r[i - w] ||
          !r[i + w]
        ) {
          s1 += dist[i];
          n1++;
        }
      } else if (b) uni++;
    }
  }
  const iou = uni ? inter / uni : 0;
  if (!inter) return { iou, mean: 1e6, cost: 1e6 };
  const m1 = s1 / (n1 || 1);
  return { iou, mean: m1, cost: m1 + 0.25 * Math.sqrt(w * h) * (1 - iou) };
}

// ---------------------------------------------------------------- search

export type FitOptions = {
  /** Field of view bounds, degrees (vertical). Default [8, 100]. */
  fov?: [number, number];
  /**
   * A rough direction ({az, el}, from a view name or "az:el"). The search keeps to directions within
   * `within` degrees of it. Not required.
   */
  from?: { az: number; el: number } | null;
  /** Largest angle from `from`, degrees (default 60). */
  within?: number;
  /** Which side of the model's horizontal plane the camera is on: el >= 0 or el <= 0. */
  side?: "above" | "below" | null;
  /** Coarse direction step, degrees (default 15). */
  step?: number;
  /** Largest picture side at the last refinement (default 1024). */
  finest?: number;
  /** false: the full mesh at every stage (slower; the default uses a lighter mesh until the last). */
  proxy?: boolean;
  /**
   * Parts of the picture stated as parts of the model (a pod, the canopy, the nose tip). Their
   * centres are fitted with the silhouette, which breaks the mirror and horizon answers.
   */
  pairs?: CamPair[];
  /** Weight of the pairs against the silhouette (default 1). */
  pairWeight?: number;
  /**
   * Mirrored point pairs: a point of the asset's left and its twin, both marked on the picture.
   * Each adds how far the two rays miss a symmetric point (x = 0 is the mirror plane).
   */
  mirror?: SymPairObs[];
};

export type Gap = {
  at: [number, number];
  px: number;
  /** "model outside the mask" or "mask outside the model". */
  kind: string;
};

export type CamFit = {
  params: CamParams;
  iou: number;
  meanPx: number;
  worstPx: number;
  gaps: Gap[];
  second: {
    params: CamParams;
    iou: number;
    meanPx: number;
    apartDeg: number;
    /** With pairs: their mean residual at this second answer, px. */
    pairMeanPx?: number;
  } | null;
  /**
   * Set when nothing was stated and the two mirror answers fit about as well: the one from above was
   * put first, and `second` is the one from below.
   */
  mirrorFromBelow?: boolean;
  ms: number;
  evals: number;
  /** Time per stage, ms. */
  stages: Record<string, number>;
  /** Each stated pair measured as the picture shows it (hidden pieces left out). */
  pairs?: PairResult[];
  /** Pairs whose residual is far over the others': likely a wrong pair or a wrong model part. */
  disagree?: string[];
  /** Each mirrored pair lifted through the fitted camera. */
  mirror?: { name: string; at: V3; residualPx: number }[];
};

/** Unit view direction (from the target to the camera) of az and el in degrees. */
function dirOf(az: number, el: number): V3 {
  return [
    Math.sin(az * D2R) * Math.cos(el * D2R),
    Math.sin(el * D2R),
    Math.cos(az * D2R) * Math.cos(el * D2R),
  ];
}

/**
 * The nearest direction allowed by the stated side and cone: el moved to the side, a direction
 * outside the cone turned towards `from` onto its rim.
 */
export function allowedDir(
  az: number,
  el: number,
  opt: Pick<FitOptions, "from" | "within" | "side">,
): { az: number; el: number } {
  if (opt.from) {
    const lim = (opt.within ?? 60) * D2R;
    const p = dirOf(opt.from.az, opt.from.el);
    const q = dirOf(az, el);
    const c = Math.max(
      -1,
      Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]),
    );
    const ang = Math.acos(c);
    if (ang > lim) {
      // q's part across p, then the direction at angle lim from p in that plane
      let t: V3 = [q[0] - c * p[0], q[1] - c * p[1], q[2] - c * p[2]];
      const tl = Math.hypot(t[0], t[1], t[2]);
      t =
        tl > 1e-9
          ? [t[0] / tl, t[1] / tl, t[2] / tl]
          : norm(cross(p, [0, 1, 0]));
      const r: V3 = [
        p[0] * Math.cos(lim) + t[0] * Math.sin(lim),
        p[1] * Math.cos(lim) + t[1] * Math.sin(lim),
        p[2] * Math.cos(lim) + t[2] * Math.sin(lim),
      ];
      el = Math.asin(Math.max(-1, Math.min(1, r[1]))) / D2R;
      az = Math.atan2(r[0], r[2]) / D2R;
    }
  }
  if (opt.side === "above") el = Math.max(0, el);
  if (opt.side === "below") el = Math.min(0, el);
  return { az, el };
}

export function meshCentre(mesh: FitMesh): { centre: V3; size: number } {
  const p = mesh.positions;
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p[i + k]);
      hi[k] = Math.max(hi[k], p[i + k]);
    }
  return {
    centre: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2],
    size: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]),
  };
}

function wrapDeg(a: number): number {
  return ((((a + 180) % 360) + 360) % 360) - 180;
}

/** Angle between two view directions, degrees. */
export function apart(a: CamParams, b: CamParams): number {
  const d = (c: CamParams): V3 => [
    Math.sin(c.az * D2R) * Math.cos(c.el * D2R),
    Math.sin(c.el * D2R),
    Math.cos(c.az * D2R) * Math.cos(c.el * D2R),
  ];
  const p = d(a);
  const q = d(b);
  const c = Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]));
  return Math.acos(c) / D2R;
}

/** Fit the camera of a picture to the mesh's silhouette. */
export function fitCameraToMask(
  mesh: FitMesh,
  target: Target,
  opt: FitOptions = {},
): CamFit {
  const t0 = performance.now();
  const stages: Record<string, number> = {};
  let tl = t0;
  const lap = (name: string) => {
    const t = performance.now();
    stages[name] = Math.round(t - tl);
    tl = t;
  };
  const { centre, size } = meshCentre(mesh);
  const W = target.width;
  const H = target.height;
  const [fmin, fmax] = opt.fov ?? [8, 100];
  const step = opt.step ?? 15;
  let evals = 0;
  const longest = Math.max(W, H);
  const coarse = level(target, Math.min(1, 128 / longest));
  if (!coarse.area)
    throw new Error("the mask is empty at the search size; give a larger mask");
  const prepared = opt.pairs?.length ? preparePairs(mesh, opt.pairs, W, H) : [];
  const pairW = opt.pairWeight ?? 1;
  /** The pairs' share of the cost, px at the level's scale. */
  const mirror = opt.mirror ?? [];
  const pcost = (c: CamParams, L: Level): number =>
    (prepared.length
      ? pairW * pairCost(c, centre, W, H, prepared) * L.scale
      : 0) +
    (mirror.length
      ? pairW * mirrorCost(camBasis(c, centre, W, H), mirror, W, H) * L.scale
      : 0);
  const withPairs = (s: Score, c: CamParams, L: Level): Score =>
    prepared.length || mirror.length ? { ...s, cost: s.cost + pcost(c, L) } : s;
  const buf = new Map<Level, Uint8Array>();
  // a lighter stand-in mesh per search size (vertex clusters of about `k` px there); the full mesh
  // only in the last refinement and the measures
  const proxies = new Map<Level, FitMesh>();
  const tris = (m: FitMesh) => m.indices.length / 3;
  const fullClosed = closedOneWay(mesh);
  const proxyFor = (L: Level, k: number): FitMesh => {
    const e = extentPx(L);
    const m = e > 0 ? clusterMesh(mesh, (k * size) / e) : mesh;
    // a closed full mesh renders one way at half its triangles
    const fullCost = tris(mesh) * (fullClosed ? 0.5 : 1);
    const use = tris(m) < 0.8 * fullCost ? m : mesh;
    proxies.set(L, use);
    return use;
  };
  let useFull = false;
  const oneWay = new Map<FitMesh, boolean>();
  /** The last render's box. */
  const rbox: Box = { x0: 0, y0: 0, x1: -1, y1: -1 };
  const render = (L: Level, c: CamParams) => {
    let b = buf.get(L);
    if (!b) {
      b = new Uint8Array(L.w * L.h);
      buf.set(L, b);
    }
    evals++;
    const m = useFull || opt.proxy === false ? mesh : (proxies.get(L) ?? mesh);
    let ow = oneWay.get(m);
    if (ow === undefined) {
      ow = opt.proxy !== false && (m === mesh ? fullClosed : closedOneWay(m));
      oneWay.set(m, ow);
    }
    silhouette(m, centre, c, W, H, L.scale, L.w, L.h, b, rbox, ow);
    if (L.win)
      for (let y = rbox.y0; y <= rbox.y1; y++)
        for (let i = y * L.w + rbox.x0; i <= y * L.w + rbox.x1; i++)
          b[i] &= L.win[i];
    return b;
  };
  const stated = !!(opt.from || opt.side);
  const clampP = (c: CamParams): CamParams => {
    const d = stated ? allowedDir(c.az, c.el, opt) : c;
    return {
      ...c,
      el: Math.max(-89.5, Math.min(89.5, d.el)),
      az: wrapDeg(d.az),
      roll: wrapDeg(c.roll),
      fov: Math.max(fmin, Math.min(fmax, c.fov)),
      distance: Math.max(size * 0.51, c.distance),
    };
  };
  // distance, shift and roll from the mask's area, centre and long axis
  const align = (L: Level, c0: CamParams): CamParams => {
    let c = clampP(c0);
    for (let it = 0; it < 4; it++) {
      const r = render(L, c);
      const mo = moments(r, L.w, L.h);
      if (!mo.area) {
        c = clampP({ ...c, distance: c.distance * 1.6 });
        continue;
      }
      const k = Math.sqrt(mo.area / L.area);
      let dr = (L.axis - mo.axis) / D2R;
      dr = ((((dr + 90) % 180) + 180) % 180) - 90;
      c = clampP({
        ...c,
        distance: Math.max(size * 0.51, c.distance * k),
        sx: c.sx + (L.cx - mo.cx) / L.scale,
        sy: c.sy + (L.cy - mo.cy) / L.scale,
        // the long axis says little when the mask is round
        roll: it < 2 ? c.roll + dr * 0.8 : c.roll,
      });
    }
    return c;
  };
  proxyFor(coarse, 1);
  const startDistance = (fov: number) =>
    // the model's size fills about the mask's share of the picture height
    (size / 2 / Math.tan((fov * D2R) / 2)) *
    Math.sqrt(
      (W * H) / Math.max(1, coarse.area / (coarse.scale * coarse.scale)),
    ) *
    0.6;
  // coarse: every direction, a few fields of view
  const fovs = [0.25, 0.5, 0.75].map((k) => fmin + k * (fmax - fmin));
  // a narrow cone gets a finer grid, so it still holds a few dozen starts
  const gstep = opt.from ? Math.min(step, (opt.within ?? 60) / 3) : step;
  const all: { az: number; el: number }[] = [];
  for (let el = -90 + gstep; el < 90; el += gstep)
    for (
      let az = -180;
      az < 180;
      az += gstep / Math.max(0.25, Math.cos(el * D2R))
    )
      all.push({ az, el });
  all.push({ az: 0, el: 89 }, { az: 0, el: -89 });
  if (opt.from) all.push(opt.from);
  // only the stated directions (a start on the rim is moved onto it, so keep those that do not move)
  const dirs = all.filter((d) => {
    if (!stated) return true;
    const a = allowedDir(d.az, d.el, opt);
    return (
      Math.abs(a.el - d.el) < 1e-6 && Math.abs(wrapDeg(a.az - d.az)) < 1e-6
    );
  });
  if (!dirs.length) dirs.push(allowedDir(0, 0, opt));
  type Cand = { c: CamParams; s: Score };
  const cands: Cand[] = [];
  for (const d of dirs)
    for (const fov of fovs) {
      const c = align(coarse, {
        az: d.az,
        el: d.el,
        roll: 0,
        fov,
        distance: startDistance(fov),
        sx: 0,
        sy: 0,
      });
      cands.push({
        c,
        s: withPairs(score(coarse, render(coarse, c)), c, coarse),
      });
    }
  cands.sort((a, b) => a.s.cost - b.s.cost);
  lap("coarse");
  // keep the best few with distinct directions
  const picked: Cand[] = [];
  for (const k of cands) {
    if (picked.length >= 6) break;
    if (picked.every((p) => apart(p.c, k.c) > 20)) picked.push(k);
  }
  if (opt.from) {
    const near = cands.find((k) => apart(k.c, { ...k.c, ...opt.from }) < step);
    if (near && !picked.includes(near)) picked.push(near);
  }
  // refinement at growing sizes
  const finest = Math.min(longest, opt.finest ?? 1024);
  const sizes = [192, 384, finest].filter(
    (s, i, a) => s <= finest && (i === 0 || s > a[i - 1]),
  );
  const levels = sizes.map((s) => level(target, s / longest));
  levels.forEach((L, i) => proxyFor(L, i === levels.length - 1 ? 0.5 : 1));
  lap("proxies");
  const refine = (c0: CamParams, L: Level, stepScale: number): Cand => {
    const pxs = 1 / L.scale;
    const steps = [3, 3, 2, 0.03, 4, 6 * pxs, 6 * pxs].map(
      (v) => v * stepScale,
    );
    // size on the picture (focal length over distance) instead of distance: the field of view
    // then moves alone, without the long valley where a wider view and a nearer camera trade off
    const focal = (fov: number) => H / 2 / Math.tan((fov * D2R) / 2);
    const toVec = (c: CamParams) => [
      c.az,
      c.el,
      c.roll,
      Math.log(focal(c.fov) / c.distance),
      c.fov,
      c.sx,
      c.sy,
    ];
    const toCam = (v: number[]): CamParams => {
      const fov = Math.max(fmin, Math.min(fmax, v[4]));
      return clampP({
        az: v[0],
        el: v[1],
        roll: v[2],
        distance: focal(fov) / Math.exp(v[3]),
        fov,
        sx: v[5],
        sy: v[6],
      });
    };
    const f = (v: number[]) => {
      const c = toCam(v);
      return score(L, render(L, c), false, rbox).cost + pcost(c, L);
    };
    const best = nelderMead(f, toVec(c0), steps, 160 + 40 * levels.indexOf(L));
    const c = toCam(best);
    return { c, s: withPairs(score(L, render(L, c)), c, L) };
  };
  // fewer candidates at each larger size: 6, then 3, then 2 (the mirror answer stays in)
  const distinct = (list: Cand[], n: number): Cand[] => {
    const out: Cand[] = [];
    for (const k of list)
      if (out.length < n && out.every((o) => apart(o.c, k.c) > 10)) out.push(k);
    return out;
  };
  let finals: Cand[] = picked;
  levels.forEach((L, i) => {
    finals = distinct(finals, [6, 3][i] ?? 2)
      .map((k) => refine(k.c, L, i === 0 ? 1 : 0.5 / i))
      .sort((a, b) => a.s.cost - b.s.cost);
    lap(`refine${L.w}`);
  });
  const top = levels[levels.length - 1];
  const best = finals[0];
  // one more pass on the best at the finest size, then the measures at full size
  useFull = true;
  const bestFull: Cand = {
    c: best.c,
    s: withPairs(score(top, render(top, best.c)), best.c, top),
  };
  const b2 = refine(best.c, top, 0.25);
  let winner = b2.s.cost < bestFull.s.cost ? b2.c : best.c;
  let pairResults: PairResult[] | undefined;
  if (prepared.length) {
    // the part centres as seen differ from the projected ones (hidden pieces, perspective): take
    // that offset at the answer and refine once more against it
    pairResults = measurePairs(mesh, winner, centre, W, H, prepared);
    pairBias(pairResults, winner, centre, W, H, prepared);
    const before: Cand = {
      c: winner,
      s: withPairs(score(top, render(top, winner)), winner, top),
    };
    const b3 = refine(winner, top, 0.25);
    if (b3.s.cost < before.s.cost) winner = b3.c;
    pairResults = measurePairs(mesh, winner, centre, W, H, prepared);
  }
  lap("last");
  const full = level(target, 1);
  const cut = (r: Uint8Array) => {
    if (full.win) for (let i = 0; i < r.length; i++) r[i] &= full.win[i];
    return r;
  };
  const r = cut(silhouette(mesh, centre, winner, W, H, 1, W, H));
  const meas = measure(full, r);
  const secondC = finals.slice(1).find((k) => apart(k.c, winner) > 10) ?? null;
  let second: CamFit["second"] = null;
  let m2: ReturnType<typeof measure> | null = null;
  if (secondC) {
    const r2 = cut(silhouette(mesh, centre, secondC.c, W, H, 1, W, H));
    m2 = measure(full, r2);
    second = {
      params: secondC.c,
      iou: m2.iou,
      meanPx: m2.mean,
      apartDeg: apart(secondC.c, winner),
    };
  }
  lap("final");
  const out: CamFit = {
    params: winner,
    iou: meas.iou,
    meanPx: meas.mean,
    worstPx: meas.worst,
    gaps: meas.gaps,
    second,
    ms: Math.round(performance.now() - t0),
    evals,
    stages,
  };
  if (mirror.length) {
    const Bw = camBasis(winner, centre, W, H);
    out.mirror = mirror.map((q) => {
      const L = liftPair(Bw, q.left, q.right);
      return { name: q.name, at: L.at, residualPx: L.residualPx };
    });
  }
  if (pairResults) {
    out.pairs = pairResults;
    out.disagree = disagreeing(pairResults, W, H);
    if (out.second) {
      const r2 = measurePairs(mesh, out.second.params, centre, W, H, prepared);
      const fin = r2.map((x) => x.residualPx).filter((v) => Number.isFinite(v));
      out.second.pairMeanPx = fin.length
        ? fin.reduce((a, b) => a + b, 0) / fin.length
        : Infinity;
    }
  }
  // nothing stated and a mirror pair that fits about as well: the view from above comes first
  if (
    !stated &&
    !prepared.length &&
    !mirror.length &&
    second &&
    m2 &&
    winner.el < 0 &&
    second.params.el > 0 &&
    aboutAsWell(meas.mean, second.meanPx)
  ) {
    out.params = second.params;
    out.iou = m2.iou;
    out.meanPx = m2.mean;
    out.worstPx = m2.worst;
    out.gaps = m2.gaps;
    out.second = {
      ...second,
      params: winner,
      iou: meas.iou,
      meanPx: meas.mean,
    };
    out.mirrorFromBelow = true;
  }
  return out;
}

/** Two border distances (px) that count as fitting about as well. */
export function aboutAsWell(best: number, other: number): boolean {
  return other <= Math.max(2, 2 * best);
}

/** Overlap and border distances at full size, with the places of the largest gaps. */
export function measure(
  L: Level,
  r: Uint8Array,
): { iou: number; mean: number; worst: number; gaps: Gap[] } {
  const s = score(L, r);
  const rb = borderOf(r, L.w, L.h);
  const rd = edt(rb, L.w, L.h);
  type G = { i: number; d: number; kind: string };
  const all: G[] = [];
  let worst = 0;
  for (let i = 0; i < rb.length; i++)
    if (rb[i]) {
      const d = L.dist[i];
      worst = Math.max(worst, d);
      if (d > 2) all.push({ i, d, kind: "model outside the mask" });
    }
  for (const i of L.border) {
    const d = rd[i];
    worst = Math.max(worst, d);
    if (d > 2) all.push({ i, d, kind: "mask outside the model" });
  }
  all.sort((a, b) => b.d - a.d);
  const gaps: Gap[] = [];
  const minApart = 0.08 * Math.max(L.w, L.h);
  for (const g of all) {
    const x = g.i % L.w;
    const y = (g.i / L.w) | 0;
    if (gaps.some((q) => Math.hypot(q.at[0] - x, q.at[1] - y) < minApart))
      continue;
    gaps.push({ at: [x, y], px: Math.round(g.d * 10) / 10, kind: g.kind });
    if (gaps.length >= 5) break;
  }
  return { iou: s.iou, mean: s.mean, worst, gaps };
}

/** Nelder-Mead minimisation; `steps` sizes the first simplex. */
export function nelderMead(
  f: (v: number[]) => number,
  x0: number[],
  steps: number[],
  iters: number,
): number[] {
  const n = x0.length;
  let pts: number[][] = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const p = x0.slice();
    p[i] += steps[i];
    pts.push(p);
  }
  let vals = pts.map(f);
  for (let it = 0; it < iters; it++) {
    const order = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]);
    pts = order.map((i) => pts[i]);
    vals = order.map((i) => vals[i]);
    const c = new Array(n).fill(0);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < n; k++) c[k] += pts[i][k] / n;
    const worst = pts[n];
    const at = (t: number) => c.map((v, k) => v + t * (worst[k] - v));
    const xr = at(-1);
    const fr = f(xr);
    if (fr < vals[0]) {
      const xe = at(-2);
      const fe = f(xe);
      if (fe < fr) {
        pts[n] = xe;
        vals[n] = fe;
      } else {
        pts[n] = xr;
        vals[n] = fr;
      }
    } else if (fr < vals[n - 1]) {
      pts[n] = xr;
      vals[n] = fr;
    } else {
      const xc = at(fr < vals[n] ? -0.5 : 0.5);
      const fc = f(xc);
      if (fc < Math.min(fr, vals[n])) {
        pts[n] = xc;
        vals[n] = fc;
      } else {
        for (let i = 1; i <= n; i++) {
          pts[i] = pts[i].map((v, k) => pts[0][k] + 0.5 * (v - pts[0][k]));
          vals[i] = f(pts[i]);
        }
      }
    }
  }
  let b = 0;
  for (let i = 1; i <= n; i++) if (vals[i] < vals[b]) b = i;
  return pts[b];
}

// ---------------------------------------------------------------- the look service's camera form

export type LookCamera = {
  fov: number;
  position: V3;
  target: V3;
  /** Camera to world, column-major (needed when roll is not 0). */
  matrix?: number[];
  /** Projection, column-major (needed when the picture is shifted). */
  projection?: number[];
};

/** The fitted camera as the look service takes it (`views: [{camera}]` with `reference`). */
export function lookCamera(
  c: CamParams,
  mesh: FitMesh,
  W: number,
  H: number,
): LookCamera {
  const { centre, size } = meshCentre(mesh);
  const B = basisOf(c, centre, W, H);
  const r3 = (v: number) => Math.round(v * 1e5) / 1e5;
  const out: LookCamera = {
    fov: Math.round(c.fov * 100) / 100,
    position: B.P.map(r3) as V3,
    target: centre.map(r3) as V3,
  };
  if (
    Math.abs(c.roll) > 0.01 ||
    Math.abs(c.sx) > 0.01 ||
    Math.abs(c.sy) > 0.01
  ) {
    // three.js camera: x = right, y = up, z = back (towards the viewer)
    const z: V3 = [-B.f[0], -B.f[1], -B.f[2]];
    out.matrix = [
      B.r[0],
      B.r[1],
      B.r[2],
      0,
      B.u[0],
      B.u[1],
      B.u[2],
      0,
      z[0],
      z[1],
      z[2],
      0,
      B.P[0],
      B.P[1],
      B.P[2],
      1,
    ].map((v) => Math.round(v * 1e7) / 1e7);
  }
  if (Math.abs(c.sx) > 0.01 || Math.abs(c.sy) > 0.01) {
    const far = c.distance + size * 1.5;
    const near = Math.max(far / 20000, 1e-4);
    const t = Math.tan((c.fov * D2R) / 2);
    const aspect = W / H;
    // a principal point moved by (sx, sy) px: x_ndc gains 2 sx / W, y_ndc loses 2 sy / H
    const ox = (2 * c.sx) / W;
    const oy = (-2 * c.sy) / H;
    out.projection = [
      1 / (t * aspect),
      0,
      0,
      0,
      0,
      1 / t,
      0,
      0,
      -ox,
      -oy,
      -(far + near) / (far - near),
      -1,
      0,
      0,
      (-2 * far * near) / (far - near),
      0,
    ].map((v) => Math.round(v * 1e7) / 1e7);
  }
  return out;
}
