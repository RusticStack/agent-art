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

export interface Snap {
  F: number[];
  combos: Combo[];
  label: string[];
  neck: number[];
}

/** Smoothing strength per zone (leaf without side): see the handover. */
export const HEAD_SMOOTH: Record<string, number> = {
  scalp: 1,
  forehead: 1,
  cheek: 0.8,
  jaw: 0.8,
  neck: 0.8,
  brow: 0.35,
  chin: 0.35,
  nose: 0.2,
  lips: 0.06,
  eye: 0.06,
  ear: 0,
};
export const HEAD_SMOOTH_ITERATIONS = Number(process.env.P710_SMOOTH_IT ?? 60);
export const HEAD_SUBDIVISIONS = 2;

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
  const label = ids.map((v) => snap.label[v]);
  const neck = snap.neck.map((v) => local.get(v)!);
  const sub = subdivideLinear(T, n, HEAD_SUBDIVISIONS);
  const subLabel: string[] = label.slice();
  for (let v = n; v < sub.count; v++) {
    const a = sub.parents[(v - n) * 2],
      b = sub.parents[(v - n) * 2 + 1];
    // a midpoint between two zones takes the stronger-kept one (smaller strength)
    const la = subLabel[a],
      lb = subLabel[b];
    subLabel.push((HEAD_SMOOTH[zone(la)] ?? 1) <= (HEAD_SMOOTH[zone(lb)] ?? 1) ? la : lb);
  }
  const subMirror = subdivideMirror(sub, mirror);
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
  for (let v = 0; v < sub.count; v++) raw[v] = bnd[v] ? 0 : (HEAD_SMOOTH[zone(subLabel[v])] ?? 1);
  // ears stay exact; the rest blends over a few rings
  const isEar = (v: number) => zone(subLabel[v]) === "ear" || bnd[v] === 1;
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
  return { ids, T: Uint32Array.from(T), label, mirror, neck, sub, subLabel, subMirror, rings, mask, smooth, densePositions };
}
