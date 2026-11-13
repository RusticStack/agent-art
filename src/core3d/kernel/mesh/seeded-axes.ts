// Seeded faceting, part 4: tube axes found from the form.
//
// - Found tubes (no axis stated): tips are the far points of the body (local maxima of the
//   distance over the skin from the point nearest the body's centre). From each tip, rings of
//   equal distance over the skin are followed back: past the rounded end their size stays about
//   the same along a tube and jumps where the tube meets a wider part, or the ring splits. A run
//   of steady rings at least 2.5 times as long as its radius is a tube; the centres of the rings
//   are its axis.
// - A region stated as a tube: the same walk from the region's far point, inside the region.
// - Bones (joint chains): each joint is moved to the centre of the skin's section through it
//   (the section loop round the joint), so the axis stays inside the skin; an end in a wider
//   part (a knuckle in the palm) is moved along the bone until the section is the tube's own.

import type { Vec3 } from "./types.ts";
import {
  Heap,
  add,
  dist,
  dot,
  len,
  norm,
  pt,
  scale,
  sub,
} from "./seeded-util.ts";
import type { TriTree } from "./seeded-util.ts";
import type { Adj, AxisSpec, Work } from "./seeded-zones.ts";

export interface TubeNote {
  name: string;
  from: "stated" | "bone" | "region" | "found";
  /** Length of the axis and the median ring radius, metres. */
  length: number;
  radius: number;
  points: number;
  /** Set when a found tube was not used. */
  skipped?: string;
}

/** Distance over the skin (along dense edges) from the sources. */
export function skinDistance(
  W: Work,
  adj: Adj,
  sources: number[],
  allowed?: (v: number) => boolean,
): Float64Array {
  const n = W.P.length / 3;
  const D = new Float64Array(n).fill(Infinity);
  const heap = new Heap();
  for (const s of sources) {
    D[s] = 0;
    heap.push(0, s);
  }
  while (heap.size) {
    const v = heap.pop();
    if (heap.lastKey > D[v]) continue;
    for (let i = adj.off[v]; i < adj.off[v + 1]; i++) {
      const w = adj.nb[i];
      if (allowed && !allowed(w)) continue;
      const nd = D[v] + adj.el[i];
      if (nd < D[w]) {
        D[w] = nd;
        heap.push(nd, w);
      }
    }
  }
  return D;
}

interface Ring {
  level: number;
  loops: number;
  centre: Vec3;
  radius: number;
  tris: number[];
}

/** The line of equal value `level` of D over the triangles: its loops, centre and radius. */
function ringAt(
  W: Work,
  D: Float64Array,
  level: number,
  tris: ArrayLike<number> | null,
): Ring {
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r) as number;
    parent.set(x, r);
    return r;
  };
  const node = (k: number) => {
    if (!parent.has(k)) parent.set(k, k);
    return k;
  };
  let c: Vec3 = [0, 0, 0];
  let total = 0;
  const segs: [Vec3, number][] = [];
  const crossing: number[] = [];
  const T = W.T;
  const count = tris ? tris.length : T.length / 3;
  for (let i = 0; i < count; i++) {
    const t = tris ? tris[i] : i;
    const v = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
    const pts: Vec3[] = [];
    const keys: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = v[k];
      const b = v[(k + 1) % 3];
      const da = D[a] - level;
      const db = D[b] - level;
      if (!Number.isFinite(da) || !Number.isFinite(db)) continue;
      if (da < 0 === db < 0) continue;
      const f = da / (da - db);
      pts.push(add(pt(W.P, a), scale(sub(pt(W.P, b), pt(W.P, a)), f)));
      keys.push(a < b ? a * 4194304 + b : b * 4194304 + a);
    }
    if (pts.length !== 2) continue;
    crossing.push(t);
    const l = dist(pts[0], pts[1]);
    const mid = scale(add(pts[0], pts[1]), 0.5);
    segs.push([mid, l]);
    c = add(c, scale(mid, l));
    total += l;
    const ra = find(node(keys[0]));
    const rb = find(node(keys[1]));
    if (ra !== rb) parent.set(ra, rb);
  }
  const roots = new Set<number>();
  for (const k of parent.keys()) roots.add(find(k));
  if (total === 0)
    return { level, loops: 0, centre: [0, 0, 0], radius: 0, tris: [] };
  c = scale(c, 1 / total);
  let r = 0;
  for (const [m, l] of segs) r += dist(m, c) * l;
  return {
    level,
    loops: roots.size,
    centre: c,
    radius: r / total,
    tris: crossing,
  };
}

interface Walk {
  points: Vec3[];
  radius: number;
  length: number;
  /** Triangles of the tube part (nearer the tip than the last steady ring). */
  part: number[];
}

/**
 * Follows rings of equal skin distance from a tip back along a tube. `force`: accept any steady
 * run (a region stated as a tube). `limit`: stop at this distance from the tip.
 */
function walkFromTip(
  W: Work,
  adj: Adj,
  tip: number,
  h: number,
  taken: Uint8Array,
  force: boolean,
  limit = Infinity,
  allowed?: (v: number) => boolean,
): Walk | null {
  const D = skinDistance(W, adj, [tip], allowed);
  let maxD = 0;
  for (let v = 0; v < D.length; v++)
    if (D[v] < Infinity) maxD = Math.max(maxD, D[v]);
  maxD = Math.min(maxD, limit);
  const step = 1.5 * h;
  const rings: Ring[] = [];
  for (let L = step; L < maxD; L += step) {
    const ring = ringAt(W, D, L, null);
    if (ring.loops !== 1) break;
    if (ring.tris.some((t) => taken[t])) break;
    rings.push(ring);
  }
  if (rings.length < 4) return null;
  // past the rounded end: the first ring farther from the tip than 1.2 times its radius
  let cap = rings.findIndex((r) => r.level >= 1.2 * r.radius);
  if (cap < 0) return null;
  cap = Math.max(cap, 1);
  let end = cap + 1;
  for (; end < rings.length; end++) {
    const prev = rings.slice(Math.max(cap, end - 3), end);
    const avg = prev.reduce((s, r) => s + r.radius, 0) / prev.length;
    const r = rings[end];
    if (r.radius > 1.35 * avg) break;
    if ((r.radius - rings[end - 1].radius) / step > 0.6) break;
  }
  const run = rings.slice(cap, end);
  const radii = run.map((r) => r.radius).sort((a, b) => a - b);
  const rMed = radii[Math.floor(radii.length / 2)];
  const runLen = rings[end - 1].level - rings[cap].level;
  if (!force && runLen < 2.5 * rMed) return null;
  if (run.length < 2) return null;
  // base: back off from where the run ended by about one radius
  let b = end - 1;
  while (b > cap && rings[end - 1].level - rings[b].level < 0.8 * rMed) b--;
  // tip end: the ring about 0.9 radius from the tip (inside the rounded end)
  let t = 0;
  while (t < b && rings[t].level < 0.9 * rMed) t++;
  if (b - t < 1) return null;
  const pick: number[] = [b];
  for (let i = b - 1; i > t; i--)
    if (rings[pick[pick.length - 1]].level - rings[i].level >= rMed)
      pick.push(i);
  if (pick[pick.length - 1] !== t) pick.push(t);
  let pts = pick.map((i) => rings[i].centre);
  // smooth the inner points a little
  pts = pts.map((p, i) =>
    i === 0 || i === pts.length - 1
      ? p
      : scale(add(add(p, p), add(pts[i - 1], pts[i + 1])), 0.25),
  );
  let length = 0;
  for (let i = 1; i < pts.length; i++) length += dist(pts[i - 1], pts[i]);
  const part: number[] = [];
  const stop = rings[end - 1].level;
  for (let tt = 0; tt < W.T.length / 3; tt++) {
    const a = W.T[tt * 3];
    if (D[a] < stop) part.push(tt);
  }
  return { points: pts, radius: rMed, length, part };
}

/** Section loops of the skin by the plane through p with normal n: centre, radius, whether p is inside. */
function sectionLoops(
  W: Work,
  p: Vec3,
  n: Vec3,
): { centre: Vec3; radius: number; inside: boolean; single: boolean }[] {
  const D = new Float64Array(W.P.length / 3);
  for (let v = 0; v < D.length; v++) D[v] = dot(sub(pt(W.P, v), p), n);
  // segments per loop
  const segs = new Map<number, number[]>();
  const pos = new Map<number, Vec3>();
  const T = W.T;
  for (let t = 0; t < T.length / 3; t++) {
    const keys: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = T[t * 3 + k];
      const b = T[t * 3 + ((k + 1) % 3)];
      if (D[a] < 0 === D[b] < 0) continue;
      const key = a < b ? a * 4194304 + b : b * 4194304 + a;
      if (!pos.has(key)) {
        const f = D[a] / (D[a] - D[b]);
        pos.set(key, add(pt(W.P, a), scale(sub(pt(W.P, b), pt(W.P, a)), f)));
      }
      keys.push(key);
    }
    if (keys.length !== 2) continue;
    for (const [x, y] of [
      [keys[0], keys[1]],
      [keys[1], keys[0]],
    ]) {
      const l = segs.get(x);
      if (l) l.push(y);
      else segs.set(x, [y]);
    }
  }
  const seen = new Set<number>();
  const out: {
    centre: Vec3;
    radius: number;
    inside: boolean;
    single: boolean;
  }[] = [];
  const [u, v] = frame(n);
  for (const start of segs.keys()) {
    if (seen.has(start)) continue;
    const loop: number[] = [];
    let cur = start;
    let prev = -1;
    let single = true;
    while (!seen.has(cur)) {
      seen.add(cur);
      loop.push(cur);
      const nx = (segs.get(cur) ?? []).filter((x) => x !== prev);
      if ((segs.get(cur) ?? []).length !== 2) single = false;
      if (!nx.length) break;
      prev = cur;
      cur = nx[0];
    }
    const Q = loop.map((k) => pos.get(k) as Vec3);
    if (Q.length < 3) continue;
    let c: Vec3 = [0, 0, 0];
    let total = 0;
    for (let i = 0; i < Q.length; i++) {
      const l = dist(Q[i], Q[(i + 1) % Q.length]);
      c = add(c, scale(add(Q[i], Q[(i + 1) % Q.length]), l / 2));
      total += l;
    }
    if (total === 0) continue;
    c = scale(c, 1 / total);
    let r = 0;
    for (const q of Q) r += dist(q, c) / Q.length;
    // p inside the loop: crossing count in the plane
    const px = dot(sub(p, c), u);
    const py = dot(sub(p, c), v);
    let inside = false;
    for (let i = 0; i < Q.length; i++) {
      const a = Q[i];
      const b = Q[(i + 1) % Q.length];
      const ax = dot(sub(a, c), u);
      const ay = dot(sub(a, c), v);
      const bx = dot(sub(b, c), u);
      const by = dot(sub(b, c), v);
      if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax)
        inside = !inside;
    }
    out.push({ centre: c, radius: r, inside, single });
  }
  return out;
}

function frame(n: Vec3): [Vec3, Vec3] {
  const ref: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = norm(sub(ref, scale(n, dot(ref, n))));
  const v: Vec3 = [
    n[1] * u[2] - n[2] * u[1],
    n[2] * u[0] - n[0] * u[2],
    n[0] * u[1] - n[1] * u[0],
  ];
  return [u, v];
}

/** The section loop round p (the smallest one holding it), or the nearest. */
function loopRound(W: Work, p: Vec3, n: Vec3) {
  const loops = sectionLoops(W, p, n);
  const holding = loops
    .filter((l) => l.inside)
    .sort((a, b) => a.radius - b.radius);
  if (holding.length) return holding[0];
  return null;
}

/**
 * A bone (joint chain) as a start: the rings are followed back from the skin beyond its last
 * joint, along the bone's length, so the axis runs through the centres of the sections and stops
 * where the tube meets a wider part. Without a clear tip, each joint is moved to the centre of
 * the section through it.
 */
export function fitBone(
  W: Work,
  adj: Adj,
  h: number,
  tree: TriTree,
  joints: Vec3[],
  name: string,
  taken: Set<number>,
): Vec3[] {
  if (joints.length < 2)
    throw new Error(`facet seeded: bone "${name}" needs at least 2 points.`);
  const last = joints[joints.length - 1];
  const dir = norm(sub(last, joints[joints.length - 2]));
  let boneLen = 0;
  for (let i = 1; i < joints.length; i++)
    boneLen += dist(joints[i - 1], joints[i]);
  // the tip: where the bone leaves the skin (looking back when the last joint is outside)
  const fwd = tree.ray(last, dir);
  const back = fwd ? null : tree.ray(last, scale(dir, -1));
  const beyond = fwd ?? (back ? { tri: back.tri, t: -back.t } : null);
  if (beyond) {
    // the skin vertex where the bone leaves the tip
    let tip = -1;
    let bd = Infinity;
    const at = add(last, scale(dir, beyond.t));
    for (let k = 0; k < 3; k++) {
      const v = W.T[beyond.tri * 3 + k];
      if (dist(pt(W.P, v), at) < bd) {
        bd = dist(pt(W.P, v), at);
        tip = v;
      }
    }
    const takenTri = new Uint8Array(W.T.length / 3);
    for (const t of taken) takenTri[t] = 1;
    const w = walkFromTip(
      W,
      adj,
      tip,
      h,
      takenTri,
      true,
      boneLen + Math.max(0, beyond.t),
    );
    if (w && w.points.length >= 2) return w.points;
  }
  return fitBySections(W, joints, name);
}

function fitBySections(W: Work, joints: Vec3[], name: string): Vec3[] {
  // stations: the joints and the middle of each bone
  const S: Vec3[] = [];
  for (let i = 0; i < joints.length; i++) {
    S.push(joints[i]);
    if (i + 1 < joints.length)
      S.push(scale(add(joints[i], joints[i + 1]), 0.5));
  }
  const tangent = (A: Vec3[], i: number) =>
    norm(sub(A[Math.min(A.length - 1, i + 1)], A[Math.max(0, i - 1)]));
  const fitted: { p: Vec3; r: number; ok: boolean }[] = S.map((p, i) => {
    const l = loopRound(W, p, tangent(S, i));
    return l ? { p: l.centre, r: l.radius, ok: true } : { p, r: 0, ok: false };
  });
  const radii = fitted
    .filter((f) => f.ok)
    .map((f) => f.r)
    .sort((a, b) => a - b);
  if (radii.length < 2)
    throw new Error(
      `facet seeded: bone "${name}": its points are not inside the skin; give joints of a tube of this body.`,
    );
  const rMed = radii[Math.floor(radii.length / 2)];
  // keep the stations whose section is the tube's own (not a wider part, not outside)
  const good = fitted.map((f) => f.ok && f.r < 1.4 * rMed && f.r > 0.4 * rMed);
  const a = good.indexOf(true);
  const b = good.lastIndexOf(true);
  if (a < 0 || b - a < 1)
    throw new Error(
      `facet seeded: bone "${name}": no steady tube section along it; check that its joints run along one tube.`,
    );
  // move the base end forward until its section is the tube's own: find a point between
  // the last bad station and the first good one
  const pts: Vec3[] = [];
  if (a > 0) {
    for (let f = 0.25; f < 1; f += 0.25) {
      const q = add(S[a - 1], scale(sub(S[a], S[a - 1]), f));
      const l = loopRound(W, q, tangent(S, a));
      if (l && l.radius < 1.4 * rMed) {
        pts.push(l.centre);
        break;
      }
    }
  }
  for (let i = a; i <= b; i++) if (good[i]) pts.push(fitted[i].p);
  return pts;
}

/**
 * Share of the area of `part` (triangle indices) in flat faces: neighbours within 1 degree of
 * one plane, in groups of at least `minGroup` of the area.
 */
export function flatPart(
  W: Work,
  adj: Adj,
  part: number[],
  minGroup = 0.005,
): number {
  const inPart = new Map<number, number>();
  part.forEach((t, i) => inPart.set(t, i));
  const nrm: Vec3[] = [];
  const ar: number[] = [];
  for (const t of part) {
    const a = pt(W.P, W.T[t * 3]);
    const b = pt(W.P, W.T[t * 3 + 1]);
    const d = pt(W.P, W.T[t * 3 + 2]);
    const n: Vec3 = [
      (b[1] - a[1]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[1] - a[1]),
      (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]),
      (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]),
    ];
    const l = len(n) || 1;
    nrm.push(scale(n, 1 / l));
    ar.push(l / 2);
  }
  const up = part.map((_, i) => i);
  const find = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  const cos1 = Math.cos(Math.PI / 180);
  for (const ts of adj.edgeTris.values()) {
    if (ts.length !== 2) continue;
    const i = inPart.get(ts[0]);
    const j = inPart.get(ts[1]);
    if (i === undefined || j === undefined) continue;
    const a = nrm[i];
    const b = nrm[j];
    if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] >= cos1) up[find(i)] = find(j);
  }
  const group = new Map<number, number>();
  let all = 0;
  for (let i = 0; i < part.length; i++) {
    group.set(find(i), (group.get(find(i)) ?? 0) + ar[i]);
    all += ar[i];
  }
  let flat = 0;
  for (const a of group.values()) if (a >= minGroup * all) flat += a;
  return all ? flat / all : 0;
}

/** Found tubes: from the far points of the body. */
export function findTubes(
  W: Work,
  adj: Adj,
  h: number,
  taken: Set<number>,
): { axes: AxisSpec[]; notes: TubeNote[] } {
  const nV = W.P.length / 3;
  const used = new Uint8Array(nV);
  for (const t of W.T) used[t] = 1;
  // the point of the skin nearest the body's centre (area weighted)
  let c: Vec3 = [0, 0, 0];
  let area = 0;
  for (let t = 0; t < W.T.length / 3; t++) {
    const a = pt(W.P, W.T[t * 3]);
    const b = pt(W.P, W.T[t * 3 + 1]);
    const d = pt(W.P, W.T[t * 3 + 2]);
    const n = len([
      (b[1] - a[1]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[1] - a[1]),
      (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]),
      (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]),
    ]);
    c = add(c, scale(add(add(a, b), d), n / 3));
    area += n;
  }
  c = scale(c, 1 / (area || 1));
  let root = -1;
  let rd = Infinity;
  for (let v = 0; v < nV; v++)
    if (used[v] && dist(pt(W.P, v), c) < rd) {
      rd = dist(pt(W.P, v), c);
      root = v;
    }
  if (root < 0) return { axes: [], notes: [] };
  const D = skinDistance(W, adj, [root]);
  // far points: higher than every vertex within a few edges
  const tips: number[] = [];
  for (let v = 0; v < nV; v++) {
    if (!used[v] || D[v] === Infinity) continue;
    let top = true;
    const stack: [number, number][] = [[v, 0]];
    const seen = new Set<number>([v]);
    while (stack.length && top) {
      const [x, depth] = stack.pop() as [number, number];
      if (depth >= 4) continue;
      for (let i = adj.off[x]; i < adj.off[x + 1]; i++) {
        const w = adj.nb[i];
        if (seen.has(w)) continue;
        seen.add(w);
        if (D[w] > D[v] || (D[w] === D[v] && w < v)) {
          top = false;
          break;
        }
        stack.push([w, depth + 1]);
      }
    }
    if (top) tips.push(v);
  }
  tips.sort((a, b) => D[b] - D[a]);
  const takenTri = new Uint8Array(W.T.length / 3);
  for (const t of taken) takenTri[t] = 1;
  const onBorder = new Uint8Array(nV);
  for (const [key, ts] of adj.edgeTris)
    if (ts.length === 1) {
      onBorder[Math.floor(key / 4194304)] = 1;
      onBorder[key % 4194304] = 1;
    }
  const axes: AxisSpec[] = [];
  const notes: TubeNote[] = [];
  for (const tip of tips.slice(0, 24)) {
    let inTaken = false;
    for (const t of adj.vt[tip]) if (takenTri[t]) inTaken = true;
    if (inTaken) continue;
    // a found tube stays inside one region: its rings must not cross a region border
    const reg = W.R[adj.vt[tip][0]];
    if (adj.vt[tip].some((t) => W.R[t] !== reg)) continue;
    const inReg = (v: number) => adj.vt[v].every((t) => W.R[t] === reg);
    const w = walkFromTip(W, adj, tip, h, takenTri, false, undefined, inReg);
    if (!w || w.length < 3 * w.radius) continue;
    // a tube that reaches an open border (the symmetry cut) is not a tube of this half
    if (
      w.part.some(
        (t) =>
          onBorder[W.T[t * 3]] ||
          onBorder[W.T[t * 3 + 1]] ||
          onBorder[W.T[t * 3 + 2]],
      )
    )
      continue;
    for (const t of w.part) takenTri[t] = 1;
    const name = `tube${axes.length + 1}`;
    axes.push({ name, points: w.points });
    notes.push({
      name,
      from: "found",
      length: w.length,
      radius: w.radius,
      points: w.points.length,
    });
  }
  return { axes, notes };
}

/** A region stated as a tube: its axis from the region's own shape. */
export function regionAxis(
  W: Work,
  adj: Adj,
  h: number,
  regionIndex: number,
  name: string,
): { points: Vec3[]; radius: number; length: number } {
  const nV = W.P.length / 3;
  const inRegion = new Uint8Array(nV);
  const outRegion = new Uint8Array(nV);
  for (let t = 0; t < W.T.length / 3; t++)
    for (let k = 0; k < 3; k++)
      if (W.R[t] === regionIndex) inRegion[W.T[t * 3 + k]] = 1;
      else outRegion[W.T[t * 3 + k]] = 1;
  const border: number[] = [];
  for (let v = 0; v < nV; v++) if (inRegion[v] && outRegion[v]) border.push(v);
  if (!border.length)
    throw new Error(
      `facet seeded: region "${name}" has no border with the rest; state its axis with points.`,
    );
  const Db = skinDistance(W, adj, border, (v) => inRegion[v] === 1);
  let tip = -1;
  let far = -1;
  for (let v = 0; v < nV; v++)
    if (inRegion[v] && Db[v] < Infinity && Db[v] > far) {
      far = Db[v];
      tip = v;
    }
  const w = walkFromTip(
    W,
    adj,
    tip,
    h,
    new Uint8Array(W.T.length / 3),
    true,
    far,
    (v) => inRegion[v] === 1,
  );
  if (!w)
    throw new Error(
      `facet seeded: region "${name}" does not read as a tube (no steady sections from its far end); state its axis with points.`,
    );
  return { points: w.points, radius: w.radius, length: w.length };
}
