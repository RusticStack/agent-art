// Faceting of a soft body, by its kind:
// - a skin is faceted from its own structure (stations and section corners, facet-skin.ts);
//   after sculpt statements that only moved the surface, the structured facets are moved with
//   it (each corner by the move of its nearest point on the skin as built); when the moved
//   facets miss the sculpted surface by more than the tolerance, or a crease was cut, the body
//   falls back to the seeded method and the reply says so;
// - a join of such bodies faces every body first and joins the faceted bodies again (seams kept);
// - anything else (blends, meshes, sculpted joins) uses the seeded method.
import type { MeshKernel } from "../kernel/mesh/index.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import { closestOnTri } from "../kernel/mesh/seeded-util.ts";
import type { SeededReport } from "../kernel/mesh/seeded.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { facetTone } from "../kernel/mesh/facet.ts";
import { dist, metres, PointGrid, pointOf } from "./geom.ts";
import { facetSkinSpec, landmarksOnto } from "./facet-skin.ts";
import type { StructuredReport } from "./facet-skin.ts";
import { joinBodies, seededFacetBody } from "./join.ts";
import type { FacetBodyOptions, JoinPart } from "./join.ts";
import { blendLines } from "./facet-blend.ts";
import { mendSeams } from "./seams.ts";
import type { SoftBody } from "./types.ts";

export type FacetedBody = SoftBody & {
  facet?: SeededReport;
  structured?: StructuredReport[];
  /** Per body: which method held, and why when it fell back. */
  methods: { body: string; method: "structured" | "seeded"; why?: string }[];
};

/** Closest-point lookup on a mesh: triangle and barycentric weights. */
class Surface {
  private grid: PointGrid;
  private cents: Float64Array;
  private reach: number;
  private P: ArrayLike<number>;
  private T: ArrayLike<number>;
  constructor(P: ArrayLike<number>, T: ArrayLike<number>) {
    this.P = P;
    this.T = T;
    const n = T.length / 3;
    this.cents = new Float64Array(n * 3);
    let edge = 0;
    for (let t = 0; t < n; t++) {
      const a = pointOf(P, T[t * 3]);
      const b = pointOf(P, T[t * 3 + 1]);
      const c = pointOf(P, T[t * 3 + 2]);
      for (let q = 0; q < 3; q++)
        this.cents[t * 3 + q] = (a[q] + b[q] + c[q]) / 3;
      edge = Math.max(edge, dist(a, b), dist(b, c), dist(c, a));
    }
    this.reach = Math.max(edge, 1e-4);
    this.grid = new PointGrid(this.cents, this.reach);
  }
  closest(p: Vec3): { t: number; q: Vec3; d: number } {
    let r = this.reach;
    let found: number[] = [];
    for (let i = 0; i < 40 && !found.length; i++, r *= 2)
      found = this.grid.within(p, r);
    // every triangle whose centroid lies within the nearest distance plus one edge
    let near = Infinity;
    for (const t of found)
      near = Math.min(
        near,
        Math.hypot(
          this.cents[t * 3] - p[0],
          this.cents[t * 3 + 1] - p[1],
          this.cents[t * 3 + 2] - p[2],
        ),
      );
    const cand = this.grid.within(p, near + this.reach);
    let best = { t: -1, q: p, d: Infinity };
    for (const t of cand) {
      const q = closestOnTri(
        p,
        pointOf(this.P, this.T[t * 3]),
        pointOf(this.P, this.T[t * 3 + 1]),
        pointOf(this.P, this.T[t * 3 + 2]),
      );
      const d = dist(p, q);
      if (d < best.d) best = { t, q, d };
    }
    return best;
  }
}

/** Barycentric weights of q in triangle abc. */
function bary(q: Vec3, a: Vec3, b: Vec3, c: Vec3): [number, number, number] {
  const v0 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v1 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const v2 = [q[0] - a[0], q[1] - a[1], q[2] - a[2]];
  const d00 = v0[0] * v0[0] + v0[1] * v0[1] + v0[2] * v0[2];
  const d01 = v0[0] * v1[0] + v0[1] * v1[1] + v0[2] * v1[2];
  const d11 = v1[0] * v1[0] + v1[1] * v1[1] + v1[2] * v1[2];
  const d20 = v2[0] * v0[0] + v2[1] * v0[1] + v2[2] * v0[2];
  const d21 = v2[0] * v1[0] + v2[1] * v1[1] + v2[2] * v1[2];
  const den = d00 * d11 - d01 * d01 || 1e-30;
  const v = (d11 * d20 - d01 * d21) / den;
  const w = (d00 * d21 - d01 * d20) / den;
  return [1 - v - w, v, w];
}

/** Largest distance from the given points to a mesh. */
function gapTo(m: RegionMesh, pts: Vec3[]): number {
  const s = new Surface(m.positions, m.triangles);
  let worst = 0;
  for (const p of pts) worst = Math.max(worst, s.closest(p).d);
  return worst;
}

function seeded(
  k: MeshKernel,
  body: SoftBody,
  opts: FacetBodyOptions,
  name: string,
  why?: string,
): FacetedBody {
  const extra = body.structure ? {} : blendLines(body, opts);
  const r = seededFacetBody(k, body, { ...opts, ...extra.options });
  return {
    ...r,
    report: [
      ...(why ? [`${name}: seeded method (${why}).`] : []),
      ...(extra.report ?? []),
      ...r.report,
    ],
    methods: [{ body: name, method: "seeded", why }],
  };
}

function structuredSkin(
  k: MeshKernel,
  body: SoftBody,
  opts: FacetBodyOptions,
): FacetedBody {
  const st = body.structure;
  if (!st || st.kind !== "skin") throw new Error("not a skin");
  const size = opts.size as number;
  const r = facetSkinSpec(st.op, st.spec, {
    size,
    corners: opts.corners,
    stations: opts.stations,
    unevenness: opts.unevenness,
    seed: opts.seed,
    minAngle: opts.minAngle,
    light: opts.light,
  });
  let mesh = r.mesh;
  const dense = body.mesh;
  const D = st.dense;
  const sameTopology = D.length === dense.positions.length;
  let movedMax = 0;
  if (sameTopology)
    for (let i = 0; i < D.length; i += 3)
      movedMax = Math.max(
        movedMax,
        Math.hypot(
          dense.positions[i] - D[i],
          dense.positions[i + 1] - D[i + 1],
          dense.positions[i + 2] - D[i + 2],
        ),
      );
  const notes: string[] = [];
  if (!sameTopology)
    return seeded(
      k,
      body,
      opts,
      st.op,
      "the mesh changed its vertices after it was built, so its sections no longer describe it",
    );
  if (body.lines.some((l) => l.kind === "crease"))
    return seeded(
      k,
      body,
      opts,
      st.op,
      "a crease was cut into the skin; structured faceting does not yet add crease lines as corners",
    );
  if (movedMax > 1e-9) {
    // move every facet corner by the sculpt move of its nearest point on the skin as built
    const base = new Surface(D, dense.triangles);
    const P = Float64Array.from(mesh.positions);
    for (let v = 0; v < P.length / 3; v++) {
      const p = pointOf(P, v);
      const c = base.closest(p);
      if (c.t < 0) continue;
      const ids = [
        dense.triangles[c.t * 3],
        dense.triangles[c.t * 3 + 1],
        dense.triangles[c.t * 3 + 2],
      ];
      const w = bary(
        c.q,
        pointOf(D, ids[0]),
        pointOf(D, ids[1]),
        pointOf(D, ids[2]),
      );
      for (let q = 0; q < 3; q++) {
        let m = 0;
        for (let i = 0; i < 3; i++)
          m += w[i] * (dense.positions[ids[i] * 3 + q] - D[ids[i] * 3 + q]);
        P[v * 3 + q] += m;
      }
    }
    const moved: RegionMesh = { ...mesh, positions: P };
    moved.check = checkMesh(moved);
    // how far the moved facets miss the sculpted surface, beyond what the facets miss anyway
    const changed: number[] = [];
    for (let v = 0; v < D.length / 3; v++)
      if (
        Math.hypot(
          dense.positions[v * 3] - D[v * 3],
          dense.positions[v * 3 + 1] - D[v * 3 + 1],
          dense.positions[v * 3 + 2] - D[v * 3 + 2],
        ) > 1e-6
      )
        changed.push(v);
    const step = Math.max(1, Math.floor(changed.length / 1500));
    const pick = changed.filter((_, i) => i % step === 0);
    const before = gapTo(
      mesh,
      pick.map((v) => pointOf(D, v)),
    );
    const after = gapTo(
      moved,
      pick.map((v) => pointOf(dense.positions, v)),
    );
    const tol = opts.tolerance ?? 0.1 * size;
    if (!moved.check.ok)
      return seeded(
        k,
        body,
        opts,
        st.op,
        `the sculpted facets would not be valid (${moved.check.message})`,
      );
    if (after - before > tol)
      return seeded(
        k,
        body,
        opts,
        st.op,
        `the sculpt is finer than the structure: the moved facets miss the sculpted surface by ${metres(after)} where the unsculpted ones miss by ${metres(before)}, more than the tolerance ${metres(tol)}`,
      );
    moved.tone = facetTone(moved, opts.light);
    mesh = moved;
    notes.push(
      `sculpt followed: corners moved with the surface (largest move ${metres(movedMax)}), gap to the sculpted surface ${metres(after)}.`,
    );
  }
  if (!mesh.check?.ok)
    return seeded(
      k,
      body,
      opts,
      st.op,
      `the structured result is not valid (${mesh.check?.message})`,
    );
  const kept = body.lines.filter((l) => l.kind !== "chine" && l.kind !== "rim");
  const lines = [...r.lines, ...kept];
  if (movedMax > 1e-9) {
    const P = mesh.positions;
    const g = new PointGrid(r.mesh.positions, size);
    for (const l of r.lines)
      l.points = l.points.map((p) => {
        const v = g.nearest(p);
        return v < 0 ? p : pointOf(P, v);
      });
  }
  const rep = r.report;
  return {
    mesh,
    lines,
    landmarks: landmarksOnto(mesh, body.landmarks),
    report: [
      `${rep.summary}`,
      `faceted from structure: ${rep.facets} facets, ${rep.triangles} triangles, smallest angle ${rep.smallestAngleOutsideFan.toFixed(1)} deg${rep.fanAngle !== null ? ` (the pointed end is one fan of long triangles, ${rep.fanAngle.toFixed(1)} deg)` : ""}, closed and valid.`,
      ...notes,
    ],
    structured: [rep],
    methods: [{ body: st.op, method: "structured" }],
  };
}

/**
 * Faceting of a soft body: from its structure when it has one (skins, joins of them) and the
 * size is one number, else by the seeded method. `method` forces one.
 */
export function facetBody(
  k: MeshKernel,
  body: SoftBody,
  opts: FacetBodyOptions,
): FacetedBody {
  const st = body.structure;
  const want =
    opts.method ??
    (st && typeof opts.size === "number" ? "structured" : "seeded");
  const name = body.mesh.regions[0]?.op ?? "body";
  if (want === "seeded" || !st) return seeded(k, body, opts, name);
  if (typeof opts.size !== "number")
    return seeded(
      k,
      body,
      opts,
      name,
      "the structured method takes one size in metres",
    );
  if (st.kind === "skin") return structuredSkin(k, body, opts);
  if (st.kind === "plate") {
    // a plate's faces are flat polygons already: kept as built
    const mesh = { ...body.mesh, tone: facetTone(body.mesh, opts.light) };
    return {
      ...body,
      mesh,
      report: [
        `${st.op}: plate kept as built (its faces are flat), ${mesh.triangles.length / 3} triangles.`,
      ],
      methods: [{ body: st.op, method: "structured" }],
    };
  }
  // a join: facet each body, then join the faceted bodies again
  const parts: JoinPart[] = [];
  const report: string[] = [];
  const structured: StructuredReport[] = [];
  const methods: FacetedBody["methods"] = [];
  for (const p of st.parts) {
    const f = facetBody(k, p.body, opts);
    parts.push({ ...p, body: f });
    report.push(...f.report.slice(0, 1));
    structured.push(...(f.structured ?? []));
    methods.push(...f.methods);
  }
  const j = joinBodies(k, st.op, parts);
  const mended = mendSeams(j.mesh, opts.minAngle ?? 12);
  const mesh = mended.mesh;
  mesh.tone = facetTone(mesh, opts.light);
  let smallest = 180;
  for (let t = 0; t < mesh.triangles.length / 3; t++) {
    const a = pointOf(mesh.positions, mesh.triangles[t * 3]);
    const b = pointOf(mesh.positions, mesh.triangles[t * 3 + 1]);
    const c = pointOf(mesh.positions, mesh.triangles[t * 3 + 2]);
    smallest = Math.min(smallest, minAngle(a, b, c));
  }
  return {
    ...j,
    mesh,
    report: [
      `${st.op}: bodies faceted first, then joined (seams kept): ${mesh.triangles.length / 3} triangles, smallest angle ${smallest.toFixed(1)} deg, ${mesh.check?.ok ? "closed and valid" : "NOT valid"}.`,
      `seam slivers mended: ${mended.collapses} corners merged along seams and facets, ${mended.flips} edges flipped in flat facets; ${mended.left} triangles left under ${opts.minAngle ?? 12} deg.`,
      ...report,
      ...j.report.slice(2),
    ],
    structured,
    methods,
    structure: st,
  };
}

function minAngle(a: Vec3, b: Vec3, c: Vec3): number {
  const ang = (p: Vec3, q: Vec3, r: Vec3) => {
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const w = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const l = Math.hypot(u[0], u[1], u[2]) * Math.hypot(w[0], w[1], w[2]);
    return l > 0
      ? (Math.acos(
          Math.max(
            -1,
            Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / l),
          ),
        ) *
          180) /
          Math.PI
      : 0;
  };
  return Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b));
}
