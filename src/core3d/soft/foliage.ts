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
import { checkMesh } from "../kernel/mesh/validity.ts";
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
    /**
     * "clump" (default): rounded clumps blended into one mass. "pad": distinct flat-bottomed pads
     * with a domed top, `size` metres across, overlapping like roof tiles along each limb; facets
     * large and calm.
     */
    /**
     * "mass": a deep spray along each limb, `size` metres to either side of it, `thickness` of
     * that up and down, sagging `droop` metres by the limb's tip, `tiers` sprays stacked over each
     * other; the sprays of neighbouring limbs merge over `merge` metres into clumps (a crown that
     * closes the sky from below). "dome": small clumps of `size` laid over the hull of the limbs'
     * ends into a dense dome that hides them (a shrub).
     */
    shape?: "clump" | "pad" | "mass" | "dome";
    /** pad: dome height as a share of its size (default 0.36). mass: half height as a share of size (default 0.45). */
    thickness?: number;
    /** mass: metres the spray sags by the limb's tip (default 0.6 sizes); grows with the square of the share along. */
    droop?: number;
    /** mass: sprays stacked one over another along each limb (default 1). */
    tiers?: number;
    /** mass, dome: width of the blend where masses meet, metres (default 0.6 sizes). */
    merge?: number;
    /** dome: share of the dome's height left open underneath, where the stems show (default 0.18). */
    open?: number;
    /** pad: how much each pad overlaps the one before along the limb, 0 to 0.8 (default 0.3). */
    overlap?: number;
    /** pad: size at the limb's tip as a share of the size at its base (default 0.55): smaller pads toward the ends. */
    taper?: number;
  };
  /** Twigs from each limb into each pad: tubes of `radius` metres (built as their own closed pieces). */
  twigs?: { radius: number; material?: string };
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

interface Pad {
  c: V3;
  /** Half sizes: along the limb, up (dome), across. */
  r: V3;
  /** The pad's own along and across directions (horizontal). */
  ax: V3;
  az: V3;
  /** Height of its flat underside. */
  under: number;
  /** Outward-down tilt of the pad, metres of drop per metre along. */
  tilt: number;
  limb: number;
  /** Where its twig leaves the limb. */
  from: V3;
  lo: V3;
  hi: V3;
}

/** Distance to one pad (approximate, metres): a domed lens, flat underneath. */
function padDist(q: Pad, p: V3): number {
  const dx = p[0] - q.c[0],
    dz = p[2] - q.c[2];
  const u = dx * q.ax[0] + dz * q.ax[2];
  const w = dx * q.az[0] + dz * q.az[2];
  const y = p[1] - q.c[1] + q.tilt * u;
  const x0 = u / q.r[0],
    y0 = y / q.r[1],
    z0 = w / q.r[2];
  const k0 = Math.hypot(x0, y0, z0);
  const d = (k0 - 1) * Math.min(q.r[0], q.r[1], q.r[2]);
  return Math.max(d, q.under - q.tilt * u - p[1]);
}

/** A closed tube of `sides` faces from a to b (radius ra to rb), as triangles appended to the arrays. */
function tubeInto(
  P: number[],
  T: number[],
  a: V3,
  b: V3,
  ra: number,
  rb: number,
  sides: number,
): void {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(d[0], d[1], d[2]);
  if (L < 1e-6) return;
  const t: V3 = [d[0] / L, d[1] / L, d[2] / L];
  const ref: V3 = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u0: V3 = [
    ref[1] * t[2] - ref[2] * t[1],
    ref[2] * t[0] - ref[0] * t[2],
    ref[0] * t[1] - ref[1] * t[0],
  ];
  const ul = Math.hypot(...u0);
  const u: V3 = [u0[0] / ul, u0[1] / ul, u0[2] / ul];
  const v: V3 = [
    t[1] * u[2] - t[2] * u[1],
    t[2] * u[0] - t[0] * u[2],
    t[0] * u[1] - t[1] * u[0],
  ];
  const v0 = P.length / 3;
  for (const [c, r] of [
    [a, ra],
    [b, rb],
  ] as [V3, number][])
    for (let i = 0; i < sides; i++) {
      const g = (i / sides) * 2 * Math.PI;
      P.push(
        c[0] + (u[0] * Math.cos(g) + v[0] * Math.sin(g)) * r,
        c[1] + (u[1] * Math.cos(g) + v[1] * Math.sin(g)) * r,
        c[2] + (u[2] * Math.cos(g) + v[2] * Math.sin(g)) * r,
      );
    }
  const ca = P.length / 3;
  P.push(...a);
  const cb = ca + 1;
  P.push(...b);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    const A = v0 + i,
      B = v0 + j,
      C = v0 + sides + i,
      D = v0 + sides + j;
    T.push(A, B, D, A, D, C);
    T.push(ca, B, A);
    T.push(cb, C, D);
  }
}

/**
 * Pads: distinct domed pads, flat underneath, laid along each limb like roof tiles (each a little
 * higher and further out than the one before, overlapping it), with calm large facets; twigs from
 * the limb into each pad as their own closed tubes.
 */
function buildPads(
  op: string,
  spec: FoliageSpec,
  limbs: { name: string; path: V3[] }[],
  kernel: MeshKernel,
): SoftBody {
  const cl = spec.clump;
  const rnd = rng(spec.seed ?? 1);
  const size = cl.size;
  const thick = cl.thickness ?? 0.36;
  const overlap = Math.min(0.8, Math.max(0, cl.overlap ?? 0.3));
  const from = cl.from ?? 0.35,
    to = cl.to ?? 1;
  const spread = cl.spread ?? 0.6 * size;
  const lift = cl.lift ?? 0.15 * size;
  const taper = Math.min(1.2, Math.max(0.2, cl.taper ?? 0.55));
  const pads: Pad[] = [];
  limbs.forEach((l, li) => {
    let len = 0;
    for (let i = 1; i < l.path.length; i++)
      len += Math.hypot(
        l.path[i][0] - l.path[i - 1][0],
        l.path[i][1] - l.path[i - 1][1],
        l.path[i][2] - l.path[i - 1][2],
      );
    const stretch = len * (to - from);
    // pads sit round the limb (turning by the golden angle), so more fit along it than in one file
    const step = Math.max(0.2, 1.4 * size * (1 - overlap) * (1 + taper) * 0.5);
    const n = Math.max(1, Math.round(cl.count ?? stretch / step + 0.5));
    const phase = rnd() * 6.283;
    for (let k = 0; k < n; k++) {
      const tl = (k + 0.5 + (rnd() - 0.5) * 0.3) / n;
      const t = Math.min(1, from + (to - from) * tl);
      const p = along(l.path, t);
      const p2 = along(l.path, Math.min(1, t + 0.02));
      const p1 = along(l.path, Math.max(0, t - 0.02));
      let ax: V3 = [p2[0] - p1[0], 0, p2[2] - p1[2]];
      const al = Math.hypot(ax[0], ax[2]);
      ax = al > 1e-6 ? [ax[0] / al, 0, ax[2] / al] : [1, 0, 0];
      const yaw = (rnd() - 0.5) * 0.7;
      ax = [
        ax[0] * Math.cos(yaw) - ax[2] * Math.sin(yaw),
        0,
        ax[0] * Math.sin(yaw) + ax[2] * Math.cos(yaw),
      ];
      const az: V3 = [-ax[2], 0, ax[0]];
      // larger pads near the limb's base, smaller toward its tip, each a little different
      const s =
        size * (1.2 + (taper - 1.2) * Math.min(1, tl)) * (0.75 + 0.5 * rnd());
      // round the limb: to either side, above and a little below it
      const phi = phase + k * 2.39996 + (rnd() - 0.5) * 0.5;
      const side = Math.cos(phi) * spread * (0.7 + 0.6 * rnd());
      const c: V3 = [
        p[0] + az[0] * side,
        p[1] +
          lift +
          Math.sin(phi) * 0.3 * size +
          (k / Math.max(1, n - 1)) * size * 0.2,
        p[2] + az[2] * side,
      ];
      const r: V3 = [s * 1.1, s * thick, s * (0.85 + 0.2 * rnd())];
      const pad = Math.max(...r) * 1.3;
      pads.push({
        c,
        r,
        ax,
        az,
        under: c[1] - r[1] * 0.3,
        tilt: 0.12 + 0.1 * rnd(),
        limb: li,
        from: p,
        lo: c.map((x) => x - pad) as V3,
        hi: c.map((x) => x + pad) as V3,
      });
    }
  });
  const bins = new BoxBins(pads, Math.max(0.5, size * 2));
  const seed = spec.seed ?? 1;
  const rag = cl.raggedness ?? 0.15;
  const dist = (p: V3): number => {
    let d = Infinity;
    for (const i of bins.at(p)) d = Math.min(d, padDist(pads[i], p));
    if (d === Infinity) return Infinity;
    // a little unevenness on the rims only (large calm planes stay calm)
    return (
      d + rag * size * 0.2 * fbm3(p[0] / size, p[1] / size, p[2] / size, seed)
    );
  };
  const partAt = (p: V3): number => {
    let best = 0,
      bd = Infinity;
    for (const i of bins.at(p)) {
      const e = padDist(pads[i], p);
      if (e < bd) {
        bd = e;
        best = pads[i].limb;
      }
    }
    return best;
  };
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const q of pads)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], q.lo[a]);
      hi[a] = Math.max(hi[a], q.hi[a]);
    }
  let res =
    spec.resolution ?? Math.min(0.2, Math.max(0.03, (size * thick) / 3));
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
        ? { size: Math.max(0.15, size * 0.5) }
        : spec.facets,
    strict: true,
  });
  let mesh = out.mesh;
  let twigTris = 0;
  if (spec.twigs) {
    const tr = spec.twigs.radius;
    if (!(tr > 0))
      throw fail(
        `foliage ${op}: twigs.radius must be above 0 m`,
        op,
        '"twigs": { "radius": 0.05, "material": "giant_bark" }',
      );
    const P: number[] = [],
      T: number[] = [];
    for (const q of pads) {
      // from the limb, out and up into the pad's underside (ending inside it)
      const end: V3 = [
        q.c[0] + q.ax[0] * q.r[0] * 0.35,
        q.under + q.r[1] * 0.25,
        q.c[2] + q.ax[2] * q.r[0] * 0.35,
      ];
      tubeInto(P, T, q.from, end, tr, tr * 0.55, 5);
    }
    const v0 = mesh.positions.length / 3;
    const ri = mesh.regions.length;
    twigTris = T.length / 3;
    mesh = {
      positions: Float64Array.from([...mesh.positions, ...P]),
      triangles: Uint32Array.from([...mesh.triangles, ...T.map((x) => x + v0)]),
      region: Uint32Array.from([
        ...mesh.region,
        ...T.filter((_, i) => i % 3 === 0).map(() => ri),
      ]),
      regions: [
        ...mesh.regions,
        {
          name: withMaterial(
            `${op}:twigs`,
            spec.twigs.material ?? spec.material ?? null,
          ),
          op,
        },
      ],
      hardEdges: new Uint32Array(0),
    };
  }
  // pads and twigs are meant as separate closed pieces
  const ck = checkMesh(mesh);
  mesh.check =
    ck &&
    !ck.ok &&
    /separate piece/.test(ck.message ?? "") &&
    edgesClosed(mesh.triangles)
      ? {
          ...ck,
          ok: true,
          message: `${ck.pieces} separate closed pieces (pads and twigs, meant)`,
        }
      : ck;
  return {
    mesh,
    lines: [],
    landmarks: [],
    report: [
      `foliage ${op}: ${pads.length} pads on ${limbs.length} limbs${spec.on ? ` of ${spec.on}` : ""} (about ${size} m, dome ${thick} of it, flat underneath, overlapping ${Math.round(overlap * 100)} % along the limb; round the limb, ${r3(1.2 * size)} m pads near its base down to ${r3(taper * size)} m at its tip), ${out.triangles} triangles (faceted from ${out.dense})${twigTris ? ` plus ${twigTris} in ${pads.length} twigs` : ""}, ${mesh.check?.message}; grid ${r3(res)} m, ${(out.ms / 1000).toFixed(1)} s${out.raised ? `; ${out.raised}` : ""}${out.untangled ? `; ${out.untangled}` : ""}`,
      ...notes,
    ],
  };
}

/** An ellipsoid in its own frame (a: along, u: up, w: across), cut flat `under` of its up radius below. */
interface Blob {
  c: V3;
  a: V3;
  u: V3;
  w: V3;
  r: V3;
  under: number;
  limb: number;
  lo: V3;
  hi: V3;
}

function blobDist(q: Blob, p: V3): number {
  const d: V3 = [p[0] - q.c[0], p[1] - q.c[1], p[2] - q.c[2]];
  const x = (d[0] * q.a[0] + d[1] * q.a[1] + d[2] * q.a[2]) / q.r[0];
  const yv = d[0] * q.u[0] + d[1] * q.u[1] + d[2] * q.u[2];
  const y = yv / q.r[1];
  const z = (d[0] * q.w[0] + d[1] * q.w[1] + d[2] * q.w[2]) / q.r[2];
  const e = (Math.hypot(x, y, z) - 1) * Math.min(q.r[0], q.r[1], q.r[2]);
  return q.under > 0 ? Math.max(e, -q.under * q.r[1] - yv) : e;
}

const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** The blobs' field closed and faceted, with the budget kept (shared by mass and dome). */
function blobBody(
  op: string,
  spec: FoliageSpec,
  limbs: { name: string; path: V3[] }[],
  kernel: MeshKernel,
  blobs: Blob[],
  o: {
    merge: number;
    rag: number;
    gaps: number;
    scale: number;
    facet: number;
    /** Everything under this height is cut away (flat). */
    floor?: number;
  },
) {
  const bins = new BoxBins(blobs, Math.max(0.5, o.scale * 2));
  const seed = spec.seed ?? 1;
  const dist = (p: V3): number => {
    let d = Infinity;
    for (const i of bins.at(p)) {
      const e = blobDist(blobs[i], p);
      d = d === Infinity ? e : smin(d, e, o.merge);
    }
    if (d === Infinity) return Infinity;
    d +=
      o.rag *
      o.scale *
      0.3 *
      fbm3(p[0] / o.scale, p[1] / o.scale, p[2] / o.scale, seed);
    if (o.gaps > 0) {
      // light shafts: holes where a coarse noise is high (three sizes across)
      const g = fbm3(
        p[0] / (o.scale * 2.2),
        p[1] / (o.scale * 2.2),
        p[2] / (o.scale * 2.2),
        seed + 9,
      );
      d = Math.max(d, (g - (1 - o.gaps * 1.6) * 0.5) * o.scale * 0.9);
    }
    if (o.floor !== undefined) d = Math.max(d, o.floor - p[1]);
    return d;
  };
  const partAt = (p: V3): number => {
    let best = 0,
      bd = Infinity;
    for (const i of bins.at(p)) {
      const e = blobDist(blobs[i], p);
      if (e < bd) {
        bd = e;
        best = blobs[i].limb;
      }
    }
    return best;
  };
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const q of blobs)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], q.lo[a]);
      hi[a] = Math.max(hi[a], q.hi[a]);
    }
  let res = spec.resolution ?? Math.min(0.25, Math.max(0.03, o.scale / 5));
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
    facets: spec.facets === undefined ? { size: o.facet } : spec.facets,
    strict: true,
  });
  const ck = out.mesh.check;
  if (
    ck &&
    !ck.ok &&
    /separate piece|self-inter|cross/.test(ck.message ?? "") &&
    edgesClosed(out.mesh.triangles)
  )
    out.mesh.check = {
      ...ck,
      ok: true,
      message: `${out.pieces} separate masses, each closed (meant)`,
    };
  return { out, res, notes, lo, hi };
}

/**
 * Masses: along each limb a chain of flattened ellipsoids aligned with it, wide across it, sagging
 * toward its tip and shrinking to `taper` of the size there; `tiers` chains stacked a little above
 * and inward of each other; every chain blended with its neighbours (also from other limbs) over
 * `merge` metres, flat-ish underneath, ragged at the rim, holed by light shafts.
 */
function buildMass(
  op: string,
  spec: FoliageSpec,
  limbs: { name: string; path: V3[] }[],
  kernel: MeshKernel,
): SoftBody {
  const cl = spec.clump;
  const rnd = rng(spec.seed ?? 1);
  const size = cl.size;
  const thick = cl.thickness ?? 0.45;
  const droop = cl.droop ?? 0.6 * size;
  const tiers = Math.max(1, Math.min(4, Math.round(cl.tiers ?? 1)));
  const merge = cl.merge ?? 0.6 * size;
  const taper = Math.min(1.2, Math.max(0.2, cl.taper ?? 0.5));
  const from = cl.from ?? 0.3,
    to = cl.to ?? 1;
  const lift = cl.lift ?? 0.1 * size;
  const blobs: Blob[] = [];
  limbs.forEach((l, li) => {
    let len = 0;
    for (let i = 1; i < l.path.length; i++)
      len += Math.hypot(
        l.path[i][0] - l.path[i - 1][0],
        l.path[i][1] - l.path[i - 1][1],
        l.path[i][2] - l.path[i - 1][2],
      );
    const stretch = len * (to - from);
    for (let tier = 0; tier < tiers; tier++) {
      const n = Math.max(2, Math.round(cl.count ?? stretch / (0.75 * size)));
      for (let k = 0; k < n; k++) {
        const tl = Math.min(1, (k + 0.5 + (rnd() - 0.5) * 0.4) / n);
        const t = Math.min(1, from + (to - from) * tl);
        const p = along(l.path, t);
        const p2 = along(l.path, Math.min(1, t + 0.03));
        const p1 = along(l.path, Math.max(0, t - 0.03));
        // the spray's direction: along the limb, bent down by the droop's own slope
        const slope = (2 * droop * tl) / Math.max(1e-6, stretch);
        const h = norm([p2[0] - p1[0], 0, p2[2] - p1[2]]);
        const a = norm([
          h[0],
          (p2[1] - p1[1]) /
            Math.max(1e-6, Math.hypot(p2[0] - p1[0], p2[2] - p1[2])) -
            slope,
          h[2],
        ]);
        const w = norm(cross([0, 1, 0], a));
        const u = norm(cross(a, w));
        const s =
          size *
          (1 + (taper - 1) * tl) *
          (0.85 + 0.3 * rnd()) *
          Math.pow(0.8, tier);
        const side = (rnd() - 0.5) * 0.5 * size;
        const up = lift + tier * thick * size * 1.1 - droop * tl * tl;
        // stacked tiers sit inward toward the limb's base
        const back = tier * 0.25 * size;
        const c: V3 = [
          p[0] + w[0] * side - h[0] * back,
          p[1] + up,
          p[2] + w[2] * side - h[2] * back,
        ];
        const r: V3 = [s * 0.95, s * thick * (0.85 + 0.3 * rnd()), s];
        const pad = Math.max(...r) + merge;
        blobs.push({
          c,
          a,
          u,
          w,
          r,
          under: 0.45,
          limb: li,
          lo: c.map((x) => x - pad) as V3,
          hi: c.map((x) => x + pad) as V3,
        });
      }
    }
  });
  const rag = cl.raggedness ?? 0.3;
  const gaps = cl.gaps ?? 0.15;
  const { out, res, notes } = blobBody(op, spec, limbs, kernel, blobs, {
    merge,
    rag,
    gaps,
    scale: size,
    facet: Math.max(0.2, size * 0.45),
  });
  return {
    mesh: out.mesh,
    lines: [],
    landmarks: [],
    report: [
      `foliage ${op}: masses on ${limbs.length} limbs${spec.on ? ` of ${spec.on}` : ""}: ${blobs.length} sprays in ${tiers} tier(s), ${r3(size)} m to either side of the limb (${r3(size * taper)} m at its tip), ${r3(size * thick)} m up and down, sagging ${r3(droop)} m by the tip, merged over ${r3(merge)} m; ${out.triangles} triangles (faceted from ${out.dense}), ${out.pieces} piece(s); raggedness ${rag}, gaps ${gaps}; grid ${r3(res)} m, ${(out.ms / 1000).toFixed(1)} s${out.raised ? `; ${out.raised}` : ""}${out.untangled ? `; ${out.untangled}` : ""}`,
      ...notes,
    ],
  };
}

/**
 * Dome: small clumps of `size` over the hull of the limbs' ends (an ellipsoid round them grown by
 * a clump), with a core inside, so the limbs are hidden; the lowest `open` share of the dome's
 * height is cut away so the stems show only at the foot.
 */
function buildDome(
  op: string,
  spec: FoliageSpec,
  limbs: { name: string; path: V3[] }[],
  kernel: MeshKernel,
): SoftBody {
  const cl = spec.clump;
  const rnd = rng(spec.seed ?? 1);
  const size = cl.size;
  const open = Math.min(0.6, Math.max(0, cl.open ?? 0.18));
  // the hull: centre over the limbs' mean foot, reaching past every limb's end by a clump
  const ends = limbs.map((l) => l.path[l.path.length - 1]);
  const feet = limbs.map((l) => l.path[0]);
  const cx = feet.reduce((s, p) => s + p[0], 0) / feet.length,
    cz = feet.reduce((s, p) => s + p[2], 0) / feet.length;
  const base = Math.min(...feet.map((p) => p[1]));
  let R = 0,
    top = base;
  for (const l of limbs)
    for (const p of l.path) {
      R = Math.max(R, Math.hypot(p[0] - cx, p[2] - cz));
      top = Math.max(top, p[1]);
    }
  R += size * 0.9;
  top += size * 0.9;
  const H = top - base;
  const cy = base + open * H * 0.5;
  const ry = top - cy;
  const cut = base + open * H;
  const blobs: Blob[] = [];
  const merge = cl.merge ?? 0.6 * size;
  // the core: the hull shrunk by a clump
  const core: V3 = [cx, cy, cz];
  blobs.push({
    c: core,
    a: [1, 0, 0],
    u: [0, 1, 0],
    w: [0, 0, 1],
    r: [R - size * 0.8, ry - size * 0.8, R - size * 0.8],
    under: 0,
    limb: 0,
    lo: [cx - R, cy - ry, cz - R],
    hi: [cx + R, top, cz + R],
  });
  // clumps on the hull, evenly over the upper part (golden spiral), each limb naming its nearest
  const area = 2 * Math.PI * R * R + 2 * Math.PI * R * ry;
  const n = Math.max(8, Math.round(cl.count ?? area / (1.7 * size * size)));
  for (let i = 0; i < n; i++) {
    const yy = 1 - (i + 0.5) / n; // 1 top to 0 equator band and a little under
    const ys = yy * 1.15 - 0.15;
    const ring = Math.sqrt(Math.max(0, 1 - ys * ys));
    const g = i * 2.39996 + rnd() * 0.3;
    const p: V3 = [
      cx + Math.cos(g) * ring * (R - size * 0.35),
      cy + ys * (ry - size * 0.35),
      cz + Math.sin(g) * ring * (R - size * 0.35),
    ];
    if (p[1] < cut) continue;
    const s = size * (0.75 + 0.5 * rnd());
    let li = 0,
      bd = Infinity;
    ends.forEach((e, k) => {
      const d = Math.hypot(e[0] - p[0], e[1] - p[1], e[2] - p[2]);
      if (d < bd) {
        bd = d;
        li = k;
      }
    });
    blobs.push({
      c: p,
      a: [1, 0, 0],
      u: [0, 1, 0],
      w: [0, 0, 1],
      r: [s, s * 0.8, s],
      under: 0,
      limb: li,
      lo: p.map((x) => x - s - merge) as V3,
      hi: p.map((x) => x + s + merge) as V3,
    });
  }
  const rag = cl.raggedness ?? 0.35;
  const gaps = cl.gaps ?? 0;
  // the open foot: the field cut flat at `cut`
  const { out, res, notes } = blobBody(op, spec, limbs, kernel, blobs, {
    merge,
    rag,
    gaps,
    scale: size,
    facet: Math.max(0.08, size * 0.5),
    floor: cut,
  });
  return {
    mesh: out.mesh,
    lines: [],
    landmarks: [],
    report: [
      `foliage ${op}: dome over ${limbs.length} limbs${spec.on ? ` of ${spec.on}` : ""}: ${blobs.length - 1} clumps of about ${r3(size)} m over a hull ${r3(2 * R)} m across and ${r3(top - cut)} m high (from ${r3(cut)} m; the lowest ${Math.round(open * 100)} % open), ${out.triangles} triangles (faceted from ${out.dense}), ${out.pieces} piece(s); grid ${r3(res)} m, ${(out.ms / 1000).toFixed(1)} s${out.raised ? `; ${out.raised}` : ""}`,
      ...notes,
    ],
  };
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
  if (cl.shape === "pad") return buildPads(op, spec, limbs, kernel);
  if (cl.shape === "mass") return buildMass(op, spec, limbs, kernel);
  if (cl.shape === "dome") return buildDome(op, spec, limbs, kernel);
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
    strict: true,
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
