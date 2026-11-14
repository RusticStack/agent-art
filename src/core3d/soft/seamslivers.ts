// Slivers of a join, at its seams only: the union of several bodies makes thin triangles where the
// bodies cross. The triangles the join made (those not in any input body) are re-meshed by the
// sliver steps of slivers.ts; every corner that belongs only to the bodies' own triangles stays
// where it is, so each body's creases and flat faces are kept. The reply gives the counts before
// and after, and names the triangles under the limit that stay (region and reason).
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { removeSlivers } from "./slivers.ts";

const DEG = 180 / Math.PI;

function minAngle(
  P: ArrayLike<number>,
  a: number,
  b: number,
  c: number,
): number {
  const p = [a, b, c].map((v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]);
  let lo = 180;
  for (let k = 0; k < 3; k++) {
    const o = p[k];
    const q = p[(k + 1) % 3];
    const r = p[(k + 2) % 3];
    const u = [q[0] - o[0], q[1] - o[1], q[2] - o[2]];
    const w = [r[0] - o[0], r[1] - o[1], r[2] - o[2]];
    const l = Math.hypot(...u) * Math.hypot(...w);
    if (!(l > 0)) return 0;
    lo = Math.min(
      lo,
      Math.acos(
        Math.max(
          -1,
          Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / l),
        ),
      ) * DEG,
    );
  }
  return lo;
}

const key = (P: ArrayLike<number>, a: number, b: number, c: number): string =>
  [a, b, c]
    .map((v) =>
      [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
        .map((x) => Math.round(x * 1e5))
        .join(","),
    )
    .sort()
    .join("|");

/** The join's own slivers re-meshed (see the module comment). `bodies`: the input meshes (mirrors are added). */
export function seamSlivers(
  joined: RegionMesh,
  bodies: RegionMesh[],
  opts: { minDeg?: number } = {},
): {
  mesh: RegionMesh;
  before: number;
  after: number;
  bodiesOwn: number;
  reply: string;
} {
  const minDeg = opts.minDeg ?? 5;
  const own = new Set<string>();
  for (const m of bodies)
    for (const sx of [1, -1]) {
      const P =
        sx === 1
          ? m.positions
          : Float64Array.from(m.positions, (v, i) => (i % 3 === 0 ? -v : v));
      const T = m.triangles;
      for (let t = 0; t < T.length; t += 3)
        own.add(key(P, T[t], T[t + 1], T[t + 2]));
    }
  const count = (m: RegionMesh) => {
    let made = 0;
    let kept = 0;
    const where = new Map<string, number>();
    const T = m.triangles;
    for (let t = 0; t < T.length; t += 3) {
      if (minAngle(m.positions, T[t], T[t + 1], T[t + 2]) >= minDeg) continue;
      if (own.has(key(m.positions, T[t], T[t + 1], T[t + 2]))) kept++;
      else {
        made++;
        const r = m.regions[m.region[t / 3]]?.name ?? "?";
        where.set(r, (where.get(r) ?? 0) + 1);
      }
    }
    return { made, kept, where };
  };
  const b = count(joined);
  // corners of the bodies' own triangles that no join-made triangle uses stay where they are
  const T = joined.triangles;
  const P = joined.positions;
  const onSeam = new Uint8Array(P.length / 3);
  const onOwn = new Uint8Array(P.length / 3);
  for (let t = 0; t < T.length; t += 3) {
    const mine = own.has(key(P, T[t], T[t + 1], T[t + 2]));
    for (let k = 0; k < 3; k++) (mine ? onOwn : onSeam)[T[t + k]] = 1;
  }
  const keep: Vec3[] = [];
  for (let v = 0; v < onOwn.length; v++)
    if (onOwn[v] && !onSeam[v])
      keep.push([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]);
  const r = removeSlivers(joined, { minDeg, keep, keepRadius: 1e-7 });
  const ok = r.mesh.check?.ok !== false;
  const out = ok ? r.mesh : joined;
  const a = count(out);
  const left = [...a.where.entries()]
    .sort((x, y) => y[1] - x[1])
    .slice(0, 6)
    .map(([n, c]) => `${n} ${c}`);
  return {
    mesh: out,
    before: b.made,
    after: a.made,
    bodiesOwn: a.kept,
    reply: `seam slivers: ${b.made} triangles under ${minDeg} deg made by the join before, ${a.made} after (${r.collapses} edges collapsed, ${r.flips} flipped, ${r.splits} split; the bodies' own creases and flat faces kept)${a.made ? `; left in ${left.join(", ")}: no step there keeps every body's crease and the mesh valid` : ""}; ${a.kept} under ${minDeg} deg are the bodies' own (inside their flat faces or at point ends)${ok ? "" : "; the re-meshed seams were not valid, the join is kept as it was"}`,
  };
}
