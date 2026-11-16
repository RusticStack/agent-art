// Displacement: a stated pattern moves a body's surface along its normals by real metres, before
// faceting, so large relief (bark furrows, lumps, rock strata) is form, not texture.
//
// One statement, two routes:
// - inside a field body (`branches`, `foliage`): the offset is added to the distance field before
//   the surface is made, so it is in the form from the start (`displaceOffset`);
// - on any other body (`displace` on a craft body): the mesh is split until its edges are shorter
//   than a third of the wavelength, then each vertex moves along its normal (`displaceMesh`).
//
// The frame: `axis` and `origin` give each point its height along the body (`s`, metres) and its
// position round it (`x`, `y` across, metres). A field body gives its own frame (the nearest
// branch's centre line), so furrows follow every branch and root. Patterns are 3D noise in that
// frame, so they run on across facets and seams with no break.
// Axes: metres, Y up.
import { fbm3, noise3 } from "../surface/effects.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { KernelError } from "../kernel/exact/errors.ts";

export interface DisplaceSpec {
  /**
   * furrows: long grooves along the body (bark), stretched `stretch` times along it;
   * noise: smooth lumps both ways; lumps: rounded bumps only outward; strata: bands across the
   * axis (rock layers), stepped.
   */
  kind: "furrows" | "noise" | "lumps" | "strata";
  /** Largest move, metres (furrows: groove depth inward; noise: either way; lumps: outward). */
  depth: number;
  /** Feature spacing, metres (furrows: spacing round the body; strata: band height). */
  wavelength: number;
  /** furrows: length over spacing (default 6). */
  stretch?: number;
  /** furrows: share of the surface that is groove (default 0.35, 0.1 to 0.8). */
  width?: number;
  /** The body's axis for a mesh body (default [0, 1, 0]); field bodies use their own centre lines. */
  axis?: Vec3;
  /** A point on the axis (default the body's box centre). */
  origin?: Vec3;
  /** Only between these heights along the axis, metres, fading over one wavelength. */
  from?: number;
  to?: number;
  seed?: number;
}

/** A point in a body frame: along the axis, across it (two coordinates), metres. */
export interface FramePoint {
  s: number;
  x: number;
  y: number;
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("displace.spec", cause, place, retry);

export const DISPLACE_EXAMPLE =
  '{ "kind": "furrows", "depth": 0.08, "wavelength": 0.35, "stretch": 8 }';

/** Checks a displacement statement; throws with the call that works. */
export function checkDisplace(d: DisplaceSpec, where: string): void {
  if (!d || !["furrows", "noise", "lumps", "strata"].includes(d.kind))
    throw fail(
      `${where}: displace.kind must be furrows, noise, lumps or strata`,
      where,
      DISPLACE_EXAMPLE,
    );
  if (!(d.depth > 0 && d.depth <= 5))
    throw fail(
      `${where}: displace.depth ${d.depth} m must be above 0 and at most 5 m`,
      where,
      DISPLACE_EXAMPLE,
    );
  if (!(d.wavelength >= 0.005 && d.wavelength <= 50))
    throw fail(
      `${where}: displace.wavelength ${d.wavelength} m must be 0.005 to 50 m`,
      where,
      DISPLACE_EXAMPLE,
    );
  if (d.width !== undefined && !(d.width >= 0.1 && d.width <= 0.8))
    throw fail(
      `${where}: displace.width ${d.width} must be 0.1 to 0.8`,
      where,
      DISPLACE_EXAMPLE,
    );
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The offset (metres, positive outward) at a point of the body frame. */
export function displaceOffset(d: DisplaceSpec, f: FramePoint): number {
  const seed = d.seed ?? 1;
  const w = d.wavelength;
  let fade = 1;
  if (d.from !== undefined) fade *= smooth(d.from - w, d.from, f.s);
  if (d.to !== undefined) fade *= 1 - smooth(d.to, d.to + w, f.s);
  if (fade <= 0) return 0;
  switch (d.kind) {
    case "furrows": {
      const st = d.stretch ?? 6;
      // zero lines of a stretched noise are long grooves along the body; a second, finer field
      // breaks the ridges between them into plates
      const n = fbm3(f.x / w, f.y / w, f.s / (w * st), seed);
      const g = Math.abs(n);
      const half = (d.width ?? 0.35) * 0.5;
      const groove = 1 - smooth(0, half, g);
      const plate =
        0.15 *
        noise3(f.x / (w * 0.5), f.y / (w * 0.5), f.s / (w * 1.5), seed + 7);
      return fade * d.depth * (-groove + plate * (1 - groove));
    }
    case "noise":
      return fade * d.depth * fbm3(f.x / w, f.y / w, f.s / w, seed);
    case "lumps": {
      const n = fbm3(f.x / w, f.y / w, f.s / w, seed);
      return fade * d.depth * Math.max(0, n) * 1.6;
    }
    case "strata": {
      // stepped bands: flat shelves with a short riser, the risers wander a little round the body
      const wob = 0.25 * noise3(f.x / (w * 3), f.y / (w * 3), 0, seed + 3);
      const t = f.s / w + wob;
      const fr = t - Math.floor(t);
      const step = smooth(0.75, 0.95, fr);
      const band = noise3(Math.floor(t) * 1.7, 0, 0, seed + 5);
      return fade * d.depth * (0.5 * band + 0.5 - step * 0.6);
    }
  }
}

type V3 = Vec3;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-15 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/** A frame about an axis: height along it and the two coordinates across it. */
export function axisFrame(axis: V3, origin: V3): (p: V3) => FramePoint {
  const a = unit(axis);
  const ref: V3 = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = unit(cross(ref, a));
  const v = cross(a, u);
  return (p) => {
    const q = sub(p, origin);
    return { s: dot(q, a), x: dot(q, u), y: dot(q, v) };
  };
}

/** Each triangle split in four until every edge is at most `edge` metres (regions kept). */
export function splitTo(
  m: RegionMesh,
  edge: number,
  maxTriangles = 400000,
): { mesh: RegionMesh; rounds: number } {
  let P = Array.from(m.positions);
  let T = Array.from(m.triangles);
  let R = Array.from(m.region);
  let rounds = 0;
  for (;;) {
    let longest = 0;
    for (let t = 0; t < T.length; t += 3)
      for (let k = 0; k < 3; k++) {
        const a = T[t + k] * 3,
          b = T[t + ((k + 1) % 3)] * 3;
        longest = Math.max(
          longest,
          Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]),
        );
      }
    if (longest <= edge || T.length * 4 > maxTriangles * 3) break;
    const mid = new Map<string, number>();
    const midOf = (a: number, b: number) => {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let i = mid.get(key);
      if (i === undefined) {
        i = P.length / 3;
        P.push(
          (P[a * 3] + P[b * 3]) / 2,
          (P[a * 3 + 1] + P[b * 3 + 1]) / 2,
          (P[a * 3 + 2] + P[b * 3 + 2]) / 2,
        );
        mid.set(key, i);
      }
      return i;
    };
    const T2: number[] = [];
    const R2: number[] = [];
    for (let t = 0; t < T.length; t += 3) {
      const [a, b, c] = [T[t], T[t + 1], T[t + 2]];
      const ab = midOf(a, b),
        bc = midOf(b, c),
        ca = midOf(c, a);
      T2.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
      const r = R[t / 3];
      R2.push(r, r, r, r);
    }
    T = T2;
    R = R2;
    rounds++;
  }
  return {
    mesh: {
      positions: Float64Array.from(P),
      triangles: Uint32Array.from(T),
      region: Uint32Array.from(R),
      regions: m.regions,
      hardEdges: new Uint32Array(0),
    },
    rounds,
  };
}

/**
 * Moves a mesh body's vertices along their normals by the stated pattern (split first so the
 * relief has vertices to live on). Vertices at one position move together (seams stay closed).
 */
export function displaceMesh(
  op: string,
  m: RegionMesh,
  d: DisplaceSpec,
): { mesh: RegionMesh; words: string } {
  checkDisplace(d, op);
  const before = m.triangles.length / 3;
  const { mesh, rounds } = splitTo(m, d.wavelength / 3);
  const P = mesh.positions;
  const V = P.length / 3;
  // one normal per position (area weighted over every triangle there)
  const key = (v: number) =>
    `${Math.round(P[v * 3] * 1e6)},${Math.round(P[v * 3 + 1] * 1e6)},${Math.round(P[v * 3 + 2] * 1e6)}`;
  const at = new Map<string, number>();
  const rep = new Int32Array(V);
  for (let v = 0; v < V; v++) {
    const k = key(v);
    const r = at.get(k);
    if (r === undefined) {
      at.set(k, v);
      rep[v] = v;
    } else rep[v] = r;
  }
  const N = new Float64Array(V * 3);
  const T = mesh.triangles;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3,
      b = T[t + 1] * 3,
      c = T[t + 2] * 3;
    const e1: V3 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const e2: V3 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = cross(e1, e2);
    for (const v of [T[t], T[t + 1], T[t + 2]]) {
      const r = rep[v] * 3;
      N[r] += n[0];
      N[r + 1] += n[1];
      N[r + 2] += n[2];
    }
  }
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < V; v++)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], P[v * 3 + k]);
      hi[k] = Math.max(hi[k], P[v * 3 + k]);
    }
  const origin =
    d.origin ?? ([0, 1, 2].map((k) => (lo[k] + hi[k]) / 2) as unknown as V3);
  const frame = axisFrame(d.axis ?? [0, 1, 0], origin);
  const out = new Float64Array(P);
  let most = 0,
    least = 0;
  const done = new Map<number, number>();
  for (let v = 0; v < V; v++) {
    const r = rep[v];
    let o = done.get(r);
    if (o === undefined) {
      o = displaceOffset(d, frame([P[r * 3], P[r * 3 + 1], P[r * 3 + 2]]));
      done.set(r, o);
    }
    const n = unit([N[r * 3], N[r * 3 + 1], N[r * 3 + 2]]);
    for (let k = 0; k < 3; k++) out[v * 3 + k] = P[v * 3 + k] + n[k] * o;
    most = Math.max(most, o);
    least = Math.min(least, o);
  }
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return {
    mesh: { ...mesh, positions: out },
    words: `displace ${op}: ${d.kind}, wavelength ${d.wavelength} m, depth ${d.depth} m; moved ${r3(least)} to +${r3(most)} m along the normals; split ${rounds} time(s), ${before} to ${T.length / 3} triangles (facet it again with the craft's facets)`,
  };
}
