// The foot of a thin body (a fin, a blade, a pylon) on another body's surface. The body is stationed
// along its span; its root end (the station nearer the other body) is moved along the body's own
// middle line onto the other body's surface, chord point by chord point, so the root follows that
// surface: no gap under the foot and no slab buried in it. Both sides of the thin section at one
// chord point move together, so they never cross. The root then sinks a stated depth past the
// surface (a join needs overlap), and either meets the surface with a clear crease (`join:
// "crease"`, the default) or runs in: its section widens toward the root over a stated length.
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import { KernelError } from "../kernel/exact/errors.ts";
import { rayCast } from "../kernel/mesh/query.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import type { SoftBody } from "./types.ts";

export interface FootSpec {
  /** The body the foot stands on (built earlier in the craft). */
  body: string;
  /** "crease" (default): the root meets the surface at a clear crease; "run_in": the section widens toward the root. */
  join?: "crease" | "run_in";
  /** How far the root goes past the surface, metres (default 0.02). */
  into?: number;
  /** run_in: how far up from the root the section widens, metres (default a quarter of the span). */
  length?: number;
  /** run_in: how much wider the section is at the root (default 1: twice as thick). */
  flare?: number;
  /** A move back out of the other body fades over this length, metres (default the shortest that keeps the stations in order). */
  blend?: number;
}

export type FootRef = string | FootSpec;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const smooth = (t: number) => t * t * (3 - 2 * t);

export function footSpec(f: FootRef): FootSpec {
  return typeof f === "string" ? { body: f } : f;
}

/** The body named by a foot, from the bodies built so far. */
export function footBody(
  op: string,
  f: FootSpec,
  bodies: Map<string, SoftBody> | Record<string, SoftBody> | undefined,
): SoftBody {
  const b = bodies instanceof Map ? bodies.get(f.body) : bodies?.[f.body ?? ""];
  if (!b)
    throw new KernelError(
      "from_views.on",
      `on: body "${f.body}" is not built before ${op}`,
      op,
      `list "${f.body}" earlier in the craft's bodies, or give on: "<a body built before ${op}>"`,
    );
  return b;
}

export interface FootGeometry {
  /** World axis the stations run along (0 x, 1 y). */
  sAx: 0 | 1;
  /** World axis of the section's thickness (the middle line moves along it). */
  tAx: 0 | 1;
  /** Span value of the root station and of the tip station. */
  rootS: number;
  tipS: number;
  /** The middle line's position on the thickness axis at span s. */
  midAt: (s: number) => number;
}

/**
 * A body stationed along z that stands on another (a nacelle on a wing): every vertex keeps its
 * height fraction between the station's bottom and top, with the bottom replaced by the other
 * body's top surface under it (less `into`), so the base follows that surface across the plan
 * and along the length while the top stays on the profile. Returns the reply lines; the mesh is
 * changed in place.
 */
export function placeBase(
  m: RegionMesh,
  on: SoftBody,
  onName: string,
  stations: { z: number; bottom: number; top: number }[],
  centre: number,
  f: FootSpec,
): { words: string[]; heights: { z: number; h: number }[]; missed: number } {
  const P = m.positions;
  const into = f.into ?? 0.02;
  let yHi = -Infinity;
  for (let i = 1; i < on.mesh.positions.length; i += 3)
    yHi = Math.max(yHi, on.mesh.positions[i]);
  yHi += 1;
  const surf = (x: number, z: number): number | null => {
    const hits = rayCast(on.mesh, [x, yHi, z], [x, yHi - 1e4, z]);
    return hits.length ? yHi - hits[0].distance : null;
  };
  const st = [...stations].sort((a, b) => a.z - b.z);
  const at = (z: number) => {
    if (z <= st[0].z) return st[0];
    if (z >= st[st.length - 1].z) return st[st.length - 1];
    let i = 1;
    while (st[i].z < z) i++;
    const a = st[i - 1];
    const b = st[i];
    const t = (z - a.z) / (b.z - a.z || 1);
    return {
      z,
      bottom: a.bottom + t * (b.bottom - a.bottom),
      top: a.top + t * (b.top - a.top),
    };
  };
  let missed = 0;
  let moved = 0;
  for (let i = 0; i < P.length; i += 3) {
    const s = surf(P[i], P[i + 2]);
    if (s === null) {
      missed++;
      continue;
    }
    const r = at(P[i + 2]);
    const H = r.top - r.bottom;
    if (!(H > 1e-6)) continue;
    const base = s - into;
    if (base >= r.top - 1e-3) continue;
    const fr = (P[i + 1] - r.bottom) / H;
    const y = base + fr * (r.top - base);
    if (Math.abs(y - P[i + 1]) > 1e-6) moved++;
    P[i + 1] = y;
  }
  m.check = checkMesh(m);
  const heights: { z: number; h: number }[] = [];
  for (const s of st) {
    const y = surf(centre, s.z);
    if (y !== null) heights.push({ z: s.z, h: s.top - y });
  }
  const pick =
    heights.length <= 6
      ? heights
      : [0, 0.2, 0.4, 0.6, 0.8, 1].map(
          (q) => heights[Math.round(q * (heights.length - 1))],
        );
  const hs = heights.map((h) => h.h);
  const words = [
    `base on ${onName}: follows its top surface under the plan (${moved} vertices moved, into it ${r3(into)} m)${missed ? `; ${missed} vertices are off ${onName}'s plan and keep the profile's bottom` : ""}`,
    heights.length
      ? `height above ${onName} along the length: ${pick.map((h) => `${r3(h.h)} m at z ${r3(h.z)}`).join(", ")} (lowest ${r3(Math.min(...hs))} m, highest ${r3(Math.max(...hs))} m)`
      : `height above ${onName}: no station's middle lies over it`,
  ];
  return { words, heights, missed };
}

/**
 * Move the root of `m` onto `on`'s surface (see the module comment). Returns the reply lines and the
 * root's gap and depth after the move. The mesh is changed in place.
 */
export function placeFoot(
  op: string,
  m: RegionMesh,
  on: SoftBody,
  onName: string,
  g: FootGeometry,
  f: FootSpec,
): { words: string[]; gap: number; buried: number; moved: number } {
  const P = m.positions;
  const { sAx, tAx, rootS, tipS } = g;
  const span = Math.abs(tipS - rootS);
  const sign = Math.sign(rootS - tipS) || -1; // toward the other body
  // the middle line's slope at the root: the move runs along it, so the foot stays on the line
  const k =
    (g.midAt(rootS + 1e-3 * (tipS - rootS)) - g.midAt(rootS)) /
    (1e-3 * (tipS - rootS) || 1);
  const dir: Vec3 = [0, 0, 0];
  dir[sAx] = sign;
  dir[tAx] = sign * k;
  const dl = Math.hypot(dir[0], dir[1], dir[2]);
  for (let a = 0; a < 3; a++) dir[a] /= dl;
  const reach = span + 50;
  const rootV: number[] = [];
  for (let i = 0; i < P.length; i += 3)
    if (Math.abs(P[i + sAx] - rootS) < 1e-6) rootV.push(i);
  /** Signed move along dir (metres along the span) that puts p on the surface: positive toward it. */
  const moveOf = (p: Vec3): number | null => {
    const ahead: Vec3 = [
      p[0] + dir[0] * reach,
      p[1] + dir[1] * reach,
      p[2] + dir[2] * reach,
    ];
    const hits = rayCast(on.mesh, p, ahead);
    if (hits.length && hits.length % 2 === 0) return hits[0].distance / dl;
    if (hits.length % 2 === 1) {
      const back: Vec3 = [
        p[0] - dir[0] * reach,
        p[1] - dir[1] * reach,
        p[2] - dir[2] * reach,
      ];
      const b = rayCast(on.mesh, p, back);
      return b.length ? -b[0].distance / dl : 0;
    }
    return null;
  };
  const byZ = new Map<number, number>();
  let missed = 0;
  for (const i of rootV) {
    const t = moveOf([P[i], P[i + 1], P[i + 2]]);
    if (t === null) {
      missed++;
      continue;
    }
    const z = Math.round(P[i + 2] * 1e5) / 1e5;
    byZ.set(z, Math.max(byZ.get(z) ?? -Infinity, t));
  }
  if (!byZ.size)
    throw new KernelError(
      "from_views.on",
      `the root of ${op} does not meet ${onName}: no ray along its middle line from the root reaches it`,
      op,
      `check that the plan's root end lies over ${onName} (or give on the body under the root)`,
    );
  const into = f.into ?? 0.02;
  for (const [z, t] of byZ) byZ.set(z, t + into);
  const zs = [...byZ.keys()].sort((a, b) => a - b);
  const moveAt = (z: number): number => {
    if (z <= zs[0]) return byZ.get(zs[0]) as number;
    if (z >= zs[zs.length - 1]) return byZ.get(zs[zs.length - 1]) as number;
    for (let q = 1; q < zs.length; q++)
      if (z <= zs[q]) {
        const fz = (z - zs[q - 1]) / (zs[q] - zs[q - 1]);
        const a = byZ.get(zs[q - 1]) as number;
        const b = byZ.get(zs[q]) as number;
        return a + fz * (b - a);
      }
    return 0;
  };
  // a move toward the other body extends the root over the gap to the next station only (the
  // outline stays as drawn above it); a move back out fades over the blend (at least 1.6 times
  // the move, so the stations never fold)
  let gapNext = Infinity;
  for (let i = sAx; i < P.length; i += 3) {
    const d = Math.abs(P[i] - rootS);
    if (d > 1e-5) gapNext = Math.min(gapNext, d);
  }
  let need = 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (const z of zs) {
    const t = byZ.get(z) as number;
    need = Math.max(need, -1.6 * t);
    lo = Math.min(lo, t);
    hi = Math.max(hi, t);
  }
  const Lout = Math.min(0.95 * span, Math.max(f.blend ?? 0, need));
  const Lin = gapNext * 0.999;
  let moved = 0;
  for (let i = 0; i < P.length; i += 3) {
    const d = Math.abs(P[i + sAx] - rootS);
    const t0 = moveAt(P[i + 2]);
    const L = t0 >= 0 ? Lin : Lout;
    if (d >= L) continue;
    const t = t0 * (1 - smooth(d / L));
    P[i] += dir[0] * t * dl;
    P[i + 1] += dir[1] * t * dl;
    P[i + 2] += dir[2] * t * dl;
    if (Math.abs(t) > 1e-6) moved++;
  }
  const words: string[] = [];
  words.push(
    `foot on ${onName}: the root follows its surface at ${zs.length} chord points (moved ${r3(-lo) > 0 ? `${r3(-lo)} m away from it to ` : ""}${r3(Math.max(0, hi))} m toward it, into it ${r3(into)} m)${missed ? `, ${missed} root vertices miss it (the root is wider than ${onName} there)` : ""}`,
  );
  // run in: the section widens toward the root
  if ((f.join ?? "crease") === "run_in") {
    const len = f.length ?? 0.25 * span;
    const flare = f.flare ?? 1;
    // the new root: the extreme along the span toward the other body
    let root = sign > 0 ? -Infinity : Infinity;
    for (let i = sAx; i < P.length; i += 3)
      root = sign > 0 ? Math.max(root, P[i]) : Math.min(root, P[i]);
    for (let i = 0; i < P.length; i += 3) {
      const d = Math.abs(P[i + sAx] - root);
      if (d >= len) continue;
      const w = flare * (1 - smooth(d / len));
      const mid = g.midAt(P[i + sAx]);
      P[i + tAx] = mid + (P[i + tAx] - mid) * (1 + w);
    }
    words.push(
      `run in: the section widens to ${r3(1 + flare)} times its thickness at the root over ${r3(len)} m`,
    );
  } else
    words.push('crease at the foot (join: "run_in" widens the root instead)');
  // the root after the move: how far it stands off the surface (gap) or lies inside past `into`
  let gap = 0;
  let buried = 0;
  for (const i of rootV) {
    const t = moveOf([P[i], P[i + 1], P[i + 2]]);
    if (t === null) continue;
    if (t > 1e-4) gap = Math.max(gap, t);
    else buried = Math.max(buried, -t);
  }
  m.check = checkMesh(m);
  words.push(
    `root after the move: ${gap > 1e-3 ? `stands off ${onName} by up to ${r3(gap)} m` : "no gap"}, at most ${r3(buried)} m inside it`,
  );
  return { words, gap, buried, moved };
}
