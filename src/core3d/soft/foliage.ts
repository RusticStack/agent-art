// Kind `foliage`: faceted masses of leaves built from clumps scattered along a set of limbs:
// rounded clumps of a stated size, blended where they touch, broken by a stated raggedness, cut
// through by gaps, with a flat-ish underside when asked. `on` names a branches body built earlier
// in the same craft (soft/branches.ts): one statement fills a crown from its limbs. Or `limbs`
// states the centre lines directly.
//
// Built as a distance field closed by the mesh library and faceted (soft/field-body.ts). One
// region per limb, `<op>:<limb>` (with `~<material>`).
// Axes: metres, Y up.
import { KernelError } from "../kernel/exact/errors.ts";
import type { MeshKernel } from "../kernel/mesh/index.ts";
import type { Vec3 } from "../kernel/mesh/types.ts";
import { fbm3 } from "../surface/effects.ts";
import type { BranchLines } from "./branches.ts";
import { BoxBins, edgesClosed, fieldBody, smin } from "./field-body.ts";
import { withMaterial } from "./rails-paint.ts";
import type { SoftBody } from "./types.ts";

export interface FoliageSpec {
  /** A branches body built earlier in the craft: its limbs carry the clumps. */
  on?: string;
  /** Which of its branches (default every branch but the first, the trunk). */
  branches?: string[];
  /** Or the limbs stated here: centre lines in metres. */
  limbs?: { name: string; path: Vec3[] }[];
  clump: {
    /** Clump radius, metres. */
    size: number;
    /** Clumps a limb (default: one per 1.1 sizes of limb length in the stretch). */
    count?: number;
    /** How far a clump's centre strays from the limb, metres (default 0.6 sizes). */
    spread?: number;
    /** Lift of the clumps above the limb, metres (default 0.3 sizes). */
    lift?: number;
    /** 0 smooth to 1 ragged (default 0.5). */
    raggedness?: number;
    /** 0 none to 1 many holes through the mass (default 0.3). */
    gaps?: number;
    /** "flat" (default): each clump cut flat-ish underneath; "round". */
    underside?: "flat" | "round";
    /** The stretch of each limb that carries clumps, 0 base to 1 tip (default 0.35 to 1). */
    from?: number;
    to?: number;
  };
  seed?: number;
  resolution?: number;
  facets?: { size?: number; triangles?: number } | false;
  material?: string;
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("foliage.spec", cause, place, retry);

export const FOLIAGE_EXAMPLE =
  '{ "on": "crown", "clump": { "size": 0.9, "raggedness": 0.5, "gaps": 0.3, "underside": "flat" }, "seed": 2 }';

type V3 = Vec3;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

interface Clump {
  c: V3;
  r: V3;
  limb: number;
  flat: number;
  lo: V3;
  hi: V3;
}

/** Point on a polyline at share t of its length. */
function along(path: V3[], t: number): V3 {
  const L: number[] = [0];
  for (let i = 1; i < path.length; i++)
    L.push(
      L[i - 1] +
        Math.hypot(
          path[i][0] - path[i - 1][0],
          path[i][1] - path[i - 1][1],
          path[i][2] - path[i - 1][2],
        ),
    );
  const s = t * L[L.length - 1];
  for (let i = 1; i < path.length; i++)
    if (s <= L[i] + 1e-12) {
      const f = (s - L[i - 1]) / Math.max(1e-12, L[i] - L[i - 1]);
      return [0, 1, 2].map(
        (k) => path[i - 1][k] + (path[i][k] - path[i - 1][k]) * f,
      ) as V3;
    }
  return path[path.length - 1];
}

/** Builds a foliage body (needs the mesh kernel; `on` needs the bodies built so far). */
export function buildFoliage(
  op: string,
  spec: FoliageSpec,
  kernel: MeshKernel | undefined,
  built?: Map<string, SoftBody>,
): SoftBody {
  const where = `foliage ${op}`;
  if (!kernel)
    throw fail(
      `${where} needs the mesh kernel`,
      where,
      "buildCraft(op, spec, { refs, kernel: await MeshKernel.load() })",
    );
  const cl = spec.clump;
  if (!cl || !(cl.size > 0))
    throw fail(
      `${where}: clump.size must be above 0 m`,
      where,
      FOLIAGE_EXAMPLE,
    );
  let limbs: { name: string; path: V3[] }[] = spec.limbs ?? [];
  if (spec.on) {
    const b = built?.get(spec.on) as
      (SoftBody & { branchLines?: BranchLines[] }) | undefined;
    if (!b?.branchLines)
      throw fail(
        `${where}: "on" names ${spec.on}, which is not a branches body built before it`,
        where,
        `list a branches body before ${op}, or state "limbs": [{ "name": "l1", "path": [[0, 3, 0], [2, 4, 0]] }]`,
      );
    const pick = spec.branches;
    limbs = b.branchLines
      .filter((l, i) => (pick ? pick.includes(l.name) : i > 0))
      .map((l) => ({ name: l.name, path: l.path }));
    if (pick)
      for (const n of pick)
        if (!b.branchLines.some((l) => l.name === n))
          throw fail(
            `${where}: ${spec.on} has no branch "${n}"`,
            where,
            `name some of ${b.branchLines.map((l) => l.name).join(", ")}`,
          );
  }
  if (!limbs.length)
    throw fail(`${where}: no limbs to carry clumps`, where, FOLIAGE_EXAMPLE);
  const rnd = rng(spec.seed ?? 1);
  const size = cl.size;
  const spread = cl.spread ?? 0.6 * size;
  const lift = cl.lift ?? 0.3 * size;
  const rag = cl.raggedness ?? 0.5;
  const gaps = cl.gaps ?? 0.3;
  const flatUnder = (cl.underside ?? "flat") === "flat";
  const from = cl.from ?? 0.35,
    to = cl.to ?? 1;
  const clumps: Clump[] = [];
  limbs.forEach((l, li) => {
    let len = 0;
    for (let i = 1; i < l.path.length; i++)
      len += Math.hypot(
        l.path[i][0] - l.path[i - 1][0],
        l.path[i][1] - l.path[i - 1][1],
        l.path[i][2] - l.path[i - 1][2],
      );
    const n = Math.max(
      1,
      Math.round(cl.count ?? (len * (to - from)) / (1.1 * size)),
    );
    for (let k = 0; k < n; k++) {
      const t = from + ((to - from) * (k + 0.5 + (rnd() - 0.5) * 0.6)) / n;
      const p = along(l.path, Math.min(1, Math.max(0, t)));
      const s = size * (0.75 + 0.5 * rnd());
      const c: V3 = [
        p[0] + (rnd() * 2 - 1) * spread,
        p[1] + lift + (rnd() * 2 - 1) * spread * 0.4,
        p[2] + (rnd() * 2 - 1) * spread,
      ];
      const r: V3 = [
        s * (1 + 0.3 * rnd()),
        s * (0.55 + 0.2 * rnd()),
        s * (1 + 0.3 * rnd()),
      ];
      const pad = Math.max(...r) + size * (0.6 + rag * 0.4);
      clumps.push({
        c,
        r,
        limb: li,
        flat: c[1] - r[1] * (flatUnder ? 0.45 : 2),
        lo: c.map((x) => x - pad) as V3,
        hi: c.map((x) => x + pad) as V3,
      });
    }
  });
  const bins = new BoxBins(clumps, Math.max(0.5, size * 2));
  const k = size * 0.45;
  const seed = spec.seed ?? 1;
  const thr = 1 - gaps * 1.4;
  const one = (q: Clump, p: V3): number => {
    // an ellipsoid (approximate distance), cut flat underneath
    const x = (p[0] - q.c[0]) / q.r[0],
      y = (p[1] - q.c[1]) / q.r[1],
      z = (p[2] - q.c[2]) / q.r[2];
    const k0 = Math.hypot(x, y, z);
    let d = (k0 - 1) * Math.min(q.r[0], q.r[1], q.r[2]);
    d = Math.max(d, q.flat - p[1]);
    return d;
  };
  const dist = (p: V3): number => {
    let d = Infinity;
    for (const i of bins.at(p)) {
      const e = one(clumps[i], p);
      d = d === Infinity ? e : smin(d, e, k);
    }
    if (d === Infinity) return Infinity;
    // ragged: the surface pushed in and out by a noise of a little under the clump size
    d +=
      rag *
      size *
      0.35 *
      fbm3(
        p[0] / (size * 0.55),
        p[1] / (size * 0.55),
        p[2] / (size * 0.55),
        seed,
      );
    // gaps: holes where a coarser noise is high
    if (gaps > 0) {
      const g = fbm3(
        p[0] / (size * 1.3),
        p[1] / (size * 1.3),
        p[2] / (size * 1.3),
        seed + 9,
      );
      d = Math.max(d, (g - thr * 0.5) * size * 0.8);
    }
    return d;
  };
  const partAt = (p: V3): number => {
    let best = 0,
      bd = Infinity;
    for (const i of bins.at(p)) {
      const e = one(clumps[i], p);
      if (e < bd) {
        bd = e;
        best = clumps[i].limb;
      }
    }
    return best;
  };
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const q of clumps)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], q.lo[a]);
      hi[a] = Math.max(hi[a], q.hi[a]);
    }
  let res = spec.resolution ?? Math.min(0.2, Math.max(0.03, size / 6));
  const vol = (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]);
  const notes: string[] = [];
  if (vol / res ** 3 > 6e6) {
    const r2 = Math.cbrt(vol / 6e6);
    notes.push(
      `grid coarsened from ${r3(res)} to ${r3(r2)} m (6 million samples)`,
    );
    res = r2;
  }
  const out = fieldBody(kernel, {
    op,
    dist,
    partAt,
    parts: limbs.map((l) => ({
      name: withMaterial(`${op}:${l.name}`, spec.material ?? null),
    })),
    lo,
    hi,
    resolution: res,
    facets:
      spec.facets === undefined
        ? { size: Math.max(0.12, size * 0.35) }
        : spec.facets,
  });
  // clumps are meant as separate masses: separate closed pieces count as valid
  const ck = out.mesh.check;
  if (
    ck &&
    !ck.ok &&
    /separate piece/.test(ck.message ?? "") &&
    edgesClosed(out.mesh.triangles)
  )
    out.mesh.check = {
      ...ck,
      ok: true,
      message: `${out.pieces} separate masses, each closed (meant)`,
    };
  return {
    mesh: out.mesh,
    lines: [],
    landmarks: [],
    report: [
      `foliage ${op}: ${clumps.length} clumps on ${limbs.length} limbs${spec.on ? ` of ${spec.on}` : ""}, ${out.triangles} triangles (faceted from ${out.dense}), ${out.pieces} piece(s); clump ${size} m, raggedness ${rag}, gaps ${gaps}, underside ${flatUnder ? "flat" : "round"}; grid ${r3(res)} m, ${(out.ms / 1000).toFixed(1)} s${out.raised ? `; ${out.raised}` : ""}`,
      ...notes,
    ],
  };
}
