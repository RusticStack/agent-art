// Pictures of a rig through the studio sheet (look/sheet.ts takes any mesh with face colours):
// a weight picture (one copy of the body per bone, white to red by the bone's share, laid out in
// a row, each named by a mark), all bones in their own colours, and a posed body. Nothing here
// draws; it builds the meshes the sheet draws.

import type { V3 } from "./math.ts";
import type { TriMesh } from "./geom.ts";
import type { Skeleton } from "./skeleton.ts";
import { boneIndex } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { INFLUENCES, shareOf } from "./weights.ts";

export interface LookMesh {
  positions: Float32Array;
  indices: Uint32Array;
  faceColors: Float32Array;
}

/** Distinct bone colours (sRGB 0..1), repeated by hue turn. */
export function boneColour(i: number): V3 {
  const h = (i * 0.61803398875) % 1;
  const s = 0.65,
    l = 0.55;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

/** White (0) to red (1) through yellow, with blue for exactly 0 so the edge of a bone's reach reads. */
export function heat(x: number): V3 {
  if (x <= 0.001) return [0.32, 0.42, 0.62];
  if (x < 0.5) return [1, 1, 1 - 1.6 * x];
  return [1, 1 - 1.6 * (x - 0.5), 0.2 * (1 - x)];
}

/** Face colours from vertex colours (the mean of the three corners). */
export function faceColours(
  m: TriMesh,
  colourOf: (v: number) => V3,
): Float32Array {
  const T = m.triangles;
  const out = new Float32Array(T.length);
  const cache = new Map<number, V3>();
  const c = (v: number) => {
    let x = cache.get(v);
    if (!x) cache.set(v, (x = colourOf(v)));
    return x;
  };
  for (let t = 0; t < T.length / 3; t++)
    for (let k = 0; k < 3; k++) {
      const x = c(T[3 * t + k]);
      for (let a = 0; a < 3; a++) out[3 * t + a] += x[a] / 3;
    }
  return out;
}

/** Every bone in its own colour, blended by share. */
export function boneColours(w: Weights): (v: number) => V3 {
  return (v) => {
    const c: V3 = [0, 0, 0];
    for (let k = 0; k < INFLUENCES; k++) {
      const b = w.joints[v * INFLUENCES + k];
      if (b < 0) continue;
      const bc = boneColour(b);
      for (let a = 0; a < 3; a++) c[a] += w.shares[v * INFLUENCES + k] * bc[a];
    }
    return c;
  };
}

/** A mesh at stated positions with face colours. */
export function lookOf(
  m: TriMesh,
  positions: ArrayLike<number>,
  colours: Float32Array | V3,
): LookMesh {
  const fc = Array.isArray(colours)
    ? new Float32Array(m.triangles.length).map((_, i) => colours[i % 3])
    : colours;
  return {
    positions: Float32Array.from(positions),
    indices: Uint32Array.from(m.triangles),
    faceColors: fc,
  };
}

/** Several look meshes in one, each moved by an offset (metres). */
export function combineLooks(
  parts: { look: LookMesh; offset: V3 }[],
): LookMesh {
  const n = parts.reduce((a, p) => a + p.look.positions.length, 0);
  const t = parts.reduce((a, p) => a + p.look.indices.length, 0);
  const positions = new Float32Array(n),
    indices = new Uint32Array(t),
    faceColors = new Float32Array(t);
  let pv = 0,
    pt = 0;
  for (const p of parts) {
    for (let i = 0; i < p.look.positions.length; i++)
      positions[pv + i] = p.look.positions[i] + p.offset[i % 3];
    for (let i = 0; i < p.look.indices.length; i++)
      indices[pt + i] = p.look.indices[i] + pv / 3;
    faceColors.set(p.look.faceColors, pt);
    pv += p.look.positions.length;
    pt += p.look.indices.length;
  }
  return { positions, indices, faceColors };
}

/** Where and how the weight picture lays its copies out. */
export interface WeightPictureOptions {
  /** Gap between copies, metres. Default 0.15. */
  gap?: number;
  /** Copies per row; rows stack downward. Default: all in one row. */
  columns?: number;
  /** Keep only faces whose centre lies in this box [min, max] (a close-up of a joint). */
  box?: [V3, V3];
}

/**
 * The weight picture: one copy of the body (or of the part inside `box`) per named bone, in rows
 * of `columns` copies with a gap, white to red by the bone's share (blue where it has none);
 * marks name each copy above it. A plain number is the gap.
 */
export function weightPicture(
  m: TriMesh,
  sk: Skeleton,
  w: Weights,
  bones: string[],
  options: number | WeightPictureOptions = {},
): { look: LookMesh; marks: { name: string; at: V3 }[] } {
  const o = typeof options === "number" ? { gap: options } : options;
  const gap = o.gap ?? 0.15;
  const columns = Math.max(1, o.columns ?? bones.length);
  const P = m.positions;
  let T = m.triangles;
  if (o.box) {
    const [a, b] = o.box;
    const keep: number[] = [];
    for (let t = 0; t < T.length; t += 3) {
      let inside = true;
      for (let c = 0; c < 3 && inside; c++) {
        const x =
          (P[3 * T[t] + c] + P[3 * T[t + 1] + c] + P[3 * T[t + 2] + c]) / 3;
        inside = x >= a[c] && x <= b[c];
      }
      if (inside) keep.push(T[t], T[t + 1], T[t + 2]);
    }
    if (!keep.length)
      throw new Error(
        `weight picture: the box [${o.box.map((p) => `[${p.join(",")}]`).join(",")}] holds no face of the body`,
      );
    T = Uint32Array.from(keep);
  }
  // the part keeps only the vertices its faces use (so a sheet frames the part, not the body)
  const remap = new Int32Array(P.length / 3).fill(-1);
  const used: number[] = [];
  for (let i = 0; i < T.length; i++)
    if (remap[T[i]] < 0) {
      remap[T[i]] = used.length;
      used.push(T[i]);
    }
  const partP = new Float64Array(used.length * 3);
  used.forEach((v, i) =>
    partP.set([P[3 * v], P[3 * v + 1], P[3 * v + 2]], 3 * i),
  );
  const part: TriMesh = {
    positions: partP,
    triangles: Uint32Array.from(T, (v) => remap[v]),
  };
  let lo = Infinity,
    hi = -Infinity,
    top = -Infinity,
    bot = Infinity;
  for (let i = 0; i < partP.length; i += 3) {
    lo = Math.min(lo, partP[i]);
    hi = Math.max(hi, partP[i]);
    top = Math.max(top, partP[i + 1]);
    bot = Math.min(bot, partP[i + 1]);
  }
  const width = hi - lo + gap;
  const height = top - bot + gap * 1.5;
  const at = (k: number): V3 => [
    (k % columns) * width,
    -Math.floor(k / columns) * height,
    0,
  ];
  const parts = bones.map((name, k) => {
    const b = boneIndex(sk, name, "weight picture");
    return {
      look: lookOf(
        part,
        partP,
        faceColours(part, (v) => heat(shareOf(w, used[v], b))),
      ),
      offset: at(k),
    };
  });
  return {
    look: combineLooks(parts),
    marks: bones.map((name, k) => ({
      name,
      at: [at(k)[0] + (lo + hi) / 2, at(k)[1] + top + gap * 0.3, 0] as V3,
    })),
  };
}
