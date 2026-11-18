// P7.10 (development time, called by build.ts): the head above the neck ring from a smooth
// reference surface S. A: the dense source head (before the face patch), subdivided twice and
// Taubin-smoothed with a strength per zone; the same fixed linear map is applied to every shape
// array (frame, female, male, expressions) and to the source bone weights.
import type { Combo, V3 } from "../P7.1/source.ts";
import * as Src from "../P7.1/source.ts";
import {
  applySubdivision,
  subdivideLinear,
  subdivideMirror,
  type Subdivision,
} from "../../../../../src/core3d/soft/remesh/subdivide.ts";
import { blendMask, taubinSmooth, vertexRings } from "../../../../../src/core3d/soft/remesh/smooth.ts";
import { HEAD_SMOOTH } from "../../../../../src/core3d/human/statement.ts";

export interface Snap {
  F: number[];
  combos: Combo[];
  label: string[];
  neck: number[];
}

const HEAD_SMOOTH_ZONES = HEAD_SMOOTH.zones;
export const HEAD_SMOOTH_ITERATIONS = Number(process.env.P710_SMOOTH_IT ?? HEAD_SMOOTH.iterations);
export const HEAD_SUBDIVISIONS = HEAD_SMOOTH.subdivisions;
/** The pinna inside the source ear label: skin is coarser (mean edge over `fine` m near the
 * membrane, or over `coarse` m anywhere); `membrane` m off a membrane spanned over the label. */
const PINNA = { membrane: 0.004, fine: 0.0045, coarse: 0.006, far: 0.007 };

export interface HeadSource {
  /** Snapshot (dense) ids of the head vertices; local index = position in this list. */
  ids: number[];
  /** Local triangles of the dense head (above the neck ring). */
  T: Uint32Array;
  label: string[];
  /** Local mirror map. */
  mirror: Int32Array;
  /** Local ids of the neck ring corners (the boundary), as in the snapshot ring order. */
  neck: number[];
  sub: Subdivision;
  subLabel: string[];
  subMirror: Int32Array;
  rings: Int32Array[];
  mask: Float64Array;
  /** The source ear label before the pinna split (1), and the membrane spanned over it (frame). */
  earLabel: Uint8Array;
  membrane: Float64Array;
  /** The pinna (1) per dense head vertex and per subdivided vertex. */
  pinna: Uint8Array;
  subPinna: Uint8Array;
  /** S evaluated for an array per dense head vertex (stride values each). */
  smooth(X: ArrayLike<number>, stride?: number): Float64Array;
  /** Local dense head positions of a source shape. */
  densePositions(shape: V3[]): Float64Array;
}

const zone = (l: string) => l.replace(/^(left|right)_/, "").replace(/_\d$/, "");

export function headSource(snap: Snap, frame: V3[]): HeadSource {
  const Pall = Src.evalCombos(snap.combos, frame);
  const F = snap.F;
  const ek = (a: number, b: number) => (a < b ? a * 1e6 + b : b * 1e6 + a);
  const chords = new Set<number>();
  snap.neck.forEach((x, i) => chords.add(ek(x, snap.neck[(i + 1) % snap.neck.length])));
  const ef = new Map<number, number[]>();
  for (let t = 0; t < F.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const key = ek(F[t + k], F[t + ((k + 1) % 3)]);
      (ef.get(key) ?? ef.set(key, []).get(key)!).push(t);
    }
  // the crown: the highest vertex; its faces flood without crossing a chord
  let crown = 0;
  for (let i = 0; i < F.length; i++) if (Pall[F[i] * 3 + 1] > Pall[F[crown] * 3 + 1]) crown = i;
  const start = crown - (crown % 3);
  const seen = new Set([start]);
  const st = [start];
  while (st.length) {
    const t = st.pop()!;
    for (let k = 0; k < 3; k++) {
      const key = ek(F[t + k], F[t + ((k + 1) % 3)]);
      if (chords.has(key)) continue;
      for (const u of ef.get(key)!) if (!seen.has(u)) (seen.add(u), st.push(u));
    }
  }
  const local = new Map<number, number>();
  const ids: number[] = [];
  const T: number[] = [];
  for (const t of [...seen].sort((a, b) => a - b))
    for (let k = 0; k < 3; k++) {
      const v = F[t + k];
      if (!local.has(v)) (local.set(v, ids.length), ids.push(v));
      T.push(local.get(v)!);
    }
  const n = ids.length;
  const P = new Float64Array(n * 3);
  ids.forEach((v, i) => P.set([Pall[v * 3], Pall[v * 3 + 1], Pall[v * 3 + 2]], i * 3));
  // mirror by position
  const mirror = new Int32Array(n).fill(-1);
  {
    const cell = 0.003;
    const grid = new Map<string, number[]>();
    const key = (x: number, y: number, z: number) =>
      `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    for (let i = 0; i < n; i++) {
      const k = key(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
    }
    for (let i = 0; i < n; i++) {
      const q = [-P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
      let bd = 2e-4;
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++)
            for (const j of grid.get(
              `${Math.floor(q[0] / cell) + dx},${Math.floor(q[1] / cell) + dy},${Math.floor(q[2] / cell) + dz}`,
            ) ?? []) {
              const d = Math.hypot(q[0] - P[j * 3], q[1] - P[j * 3 + 1], q[2] - P[j * 3 + 2]);
              if (d < bd) ((bd = d), (mirror[i] = j));
            }
    }
  }
  // a few source faces are not mirrored (a quad split the other way on one side): the right half
  // is rebuilt as the mirror of the left, so S and every point on it mirror exactly
  {
    const cx = (t: number) => (P[T[t] * 3] + P[T[t + 1] * 3] + P[T[t + 2] * 3]) / 3;
    const key = (a: number, b: number, c: number) => [a, b, c].sort((x, y) => x - y).join(",");
    const out: number[] = [];
    const have = new Set<string>();
    const push = (a: number, b: number, c: number) => {
      const k = key(a, b, c);
      if (have.has(k)) return;
      have.add(k);
      out.push(a, b, c);
    };
    let ok = true;
    for (let t = 0; t < T.length; t += 3) {
      if (cx(t) < -1e-5) continue;
      push(T[t], T[t + 1], T[t + 2]);
      const m = [mirror[T[t]], mirror[T[t + 1]], mirror[T[t + 2]]];
      if (m.some((x) => x < 0)) ok = false;
      else push(m[0], m[2], m[1]);
    }
    if (ok && out.length === T.length) T.splice(0, T.length, ...out);
  }
  const label = ids.map((v) => snap.label[v]);
  // the pinna: the source "ear" label also covers a patch of skin round the ear; that skin is
  // flooded in from the label's border (coarse, or near a membrane spanned over the label); it
  // keeps the ear label (its region) but is smoothed a little and remeshed with the head
  const earLabel = new Uint8Array(n);
  const earSkin = new Uint8Array(n);
  const membrane = P.slice();
  {
    const R = vertexRings(T, n);
    const isE = (v: number) => zone(label[v]) === "ear";
    for (let v = 0; v < n; v++) earLabel[v] = isE(v) ? 1 : 0;
    const Q = membrane;
    for (let it = 0; it < 800; it++)
      for (let v = 0; v < n; v++)
        if (isE(v))
          for (let k = 0; k < 3; k++) {
            let s = 0;
            for (const u of R[v]) s += Q[u * 3 + k];
            Q[v * 3 + k] = s / R[v].length;
          }
    const edge = new Float64Array(n);
    for (let v = 0; v < n; v++) {
      let s = 0;
      for (const u of R[v]) s += Math.hypot(P[v * 3] - P[u * 3], P[v * 3 + 1] - P[u * 3 + 1], P[v * 3 + 2] - P[u * 3 + 2]);
      edge[v] = s / (R[v].length || 1);
    }
    const disp = (v: number) => Math.hypot(P[v * 3] - Q[v * 3], P[v * 3 + 1] - Q[v * 3 + 1], P[v * 3 + 2] - Q[v * 3 + 2]);
    const skin = new Uint8Array(n);
    const st: number[] = [];
    for (let v = 0; v < n; v++) if (isE(v) && R[v].some((u) => !isE(u))) ((skin[v] = 1), st.push(v));
    while (st.length) {
      const v = st.pop()!;
      for (const u of R[v])
        if (!skin[u] && isE(u) && ((disp(u) < PINNA.membrane && edge[u] > PINNA.fine) || (edge[u] > PINNA.coarse && disp(u) < PINNA.far)))
          ((skin[u] = 1), st.push(u));
    }
    // both sides alike
    for (let v = 0; v < n; v++) if (skin[v] && mirror[v] >= 0) skin[mirror[v]] = 1;
    let moved = 0;
    for (let v = 0; v < n; v++) if (skin[v]) ((earSkin[v] = 1), moved++);
    void moved;
  }
  const neck = snap.neck.map((v) => local.get(v)!);
  const sub = subdivideLinear(T, n, HEAD_SUBDIVISIONS);
  const subLabel: string[] = label.slice();
  for (let v = n; v < sub.count; v++) {
    const a = sub.parents[(v - n) * 2],
      b = sub.parents[(v - n) * 2 + 1];
    // a midpoint between two zones takes the stronger-kept one (smaller strength)
    const la = subLabel[a],
      lb = subLabel[b];
    subLabel.push((HEAD_SMOOTH_ZONES[zone(la)] ?? 1) <= (HEAD_SMOOTH_ZONES[zone(lb)] ?? 1) ? la : lb);
  }
  const subMirror = subdivideMirror(sub, mirror);
  {
    // a midpoint whose mirrored edge does not exist (a few source faces are not mirrored): the
    // nearest subdivided vertex to its mirrored place
    const Xs = applySubdivision(sub, P, 3);
    const miss: number[] = [];
    for (let v = 0; v < sub.count; v++) if (subMirror[v] < 0) miss.push(v);
    for (const v of miss) {
      let best = -1,
        bd = Infinity;
      for (let u = 0; u < sub.count; u++) {
        const d = Math.hypot(Xs[u * 3] + Xs[v * 3], Xs[u * 3 + 1] - Xs[v * 3 + 1], Xs[u * 3 + 2] - Xs[v * 3 + 2]);
        if (d < bd) ((bd = d), (best = u));
      }
      subMirror[v] = best;
    }
  }
  const rings = vertexRings(sub.triangles, sub.count);
  // boundary (the neck ring chords): kept
  const bnd = new Uint8Array(sub.count);
  {
    const cnt = new Map<number, number>();
    const T2 = sub.triangles;
    for (let t = 0; t < T2.length; t += 3)
      for (let k = 0; k < 3; k++) {
        const key = ek(T2[t + k], T2[t + ((k + 1) % 3)]);
        cnt.set(key, (cnt.get(key) ?? 0) + 1);
      }
    for (const [key, c] of cnt)
      if (c === 1) {
        bnd[Math.floor(key / 1e6)] = 1;
        bnd[key % 1e6] = 1;
      }
  }
  const raw = new Float64Array(sub.count);
  // the skin round the pinna (the crease behind it) is smoothed only a little
  const subSkin = Array.from(applySubdivision(sub, earSkin, 1), (x) => x > 0);
  for (let v = 0; v < sub.count; v++)
    raw[v] = bnd[v] ? 0 : subSkin[v] ? (HEAD_SMOOTH_ZONES.ear_skin ?? 0.15) : (HEAD_SMOOTH_ZONES[zone(subLabel[v])] ?? 1);
  // ears stay exact; the rest blends over a few rings
  const pinna = Uint8Array.from(earLabel, (e, v) => (e && !earSkin[v] ? 1 : 0));
  const subPinna = Uint8Array.from(applySubdivision(sub, pinna, 1), (x) => (x > 0.999 ? 1 : 0));
  const isEar = (v: number) => subPinna[v] === 1 || bnd[v] === 1;
  const mask = blendMask(raw, rings, 12, isEar);
  const smooth = (X: ArrayLike<number>, stride = 3) =>
    taubinSmooth(applySubdivision(sub, X, stride), stride, rings, {
      mask,
      iterations: HEAD_SMOOTH_ITERATIONS,
    });
  const densePositions = (shape: V3[]) => {
    const all = Src.evalCombos(ids.map((v) => snap.combos[v]), shape);
    return all;
  };
  return { ids, T: Uint32Array.from(T), label, mirror, neck, sub, subLabel, subMirror, rings, mask, smooth, densePositions, earLabel, membrane, pinna, subPinna };
}
