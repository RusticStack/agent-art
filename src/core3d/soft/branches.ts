// Kind `branches`: a stated tree of tubes (a trunk, limbs, roots) made as one closed body whose
// joints are blended unions, not tubes stuck on. Each branch has a path of points in metres,
// radii along it, a section (round, or fluted: `flutes` grooves round it) and thin fins (buttress
// walls) stated on their own: a fin stands out of the branch at a stated angle, reaches a stated
// distance beyond the surface at each path point, and is as thin as stated (down to two grid
// steps). A branch leaves its parent (`from`) through a blend of a stated radius. With `ground`
// the body is cut flat a stated depth under the ground plane, so roots that run below it dive in
// and grip. `displace` moves the surface by real metres before faceting (soft/displace.ts), in
// each branch's own frame (along its centre line and round it), so furrows follow every root.
//
// Built as a distance field sampled on a grid (`resolution` metres), closed by the mesh library,
// then faceted to `facets.size` metres (soft/field-body.ts). Regions `<op>:<branch>` and
// `<op>:<branch>.fin<k>` (with `~<material>`).
// Axes: metres, Y up.
import { KernelError } from "../kernel/exact/errors.ts";
import type { MeshKernel } from "../kernel/mesh/index.ts";
import type { Vec3 } from "../kernel/mesh/types.ts";
import {
  checkDisplace,
  displaceOffset,
  type DisplaceSpec,
  type FramePoint,
} from "./displace.ts";
import { BoxBins, fieldBody, smin } from "./field-body.ts";
import { withMaterial } from "./rails-paint.ts";
import type { SoftBody } from "./types.ts";

export interface FinSpec {
  /** Degrees round the branch from its own across direction (0 = +x for an upright trunk). */
  angle: number;
  /** Metres beyond the branch's surface, one per path point (0 where the fin ends). */
  reach: number[];
  /** Metres thick where it leaves the branch (at least two grid steps). */
  thickness: number;
  /** Metres thick at its outer edge (default half `thickness`). */
  edge?: number;
}

export interface BranchSpec {
  name: string;
  /** The branch it leaves (an earlier one); the first branch has none. */
  from?: string;
  path: Vec3[];
  /** Radius, metres: one number or one per path point. */
  radius: number | number[];
  /** Grooves round the section: `{ count, depth }` (depth a share of the radius, 0 to 0.6). */
  flutes?: { count: number; depth: number };
  fins?: FinSpec[];
  /** Metres: the blended union with its parent (default 0.6 times its first radius). */
  blend?: number;
  material?: string;
}

export interface BranchesSpec {
  branches: BranchSpec[];
  /** A ground plane: the body ends `depth` metres under it (default 0.3), flat. */
  ground?: { y: number; depth?: number };
  /** Grid step, metres (default: two and a half steps across the thinnest wall, 0.02 to 0.25). */
  resolution?: number;
  /** Facet size, metres (default 0.25), or a triangle count; false keeps the dense surface. */
  facets?: { size?: number; triangles?: number } | false;
  displace?: DisplaceSpec;
  material?: string;
}

/** What a later body (foliage) reads from a branches body: its centre lines. */
export interface BranchLines {
  name: string;
  path: Vec3[];
  radius: number[];
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("branches.spec", cause, place, retry);

export const BRANCHES_EXAMPLE =
  '{ "branches": [{ "name": "trunk", "path": [[0, -0.5, 0], [0, 4, 0]], "radius": [1.2, 0.8], "fins": [{ "angle": 0, "reach": [2, 0], "thickness": 0.25 }] }, { "name": "root1", "from": "trunk", "path": [[0.8, 0.3, 0], [3, -0.6, 0.4]], "radius": [0.35, 0.15] }], "ground": { "y": 0 } }';

type V3 = Vec3;
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => {
  const l = len(a);
  return l > 1e-15 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** One run of a branch: a round cone between two path points with its own across frame. */
interface Seg {
  branch: number;
  a: V3;
  d: V3;
  L: number;
  ra: number;
  rb: number;
  U: V3;
  V: V3;
  s0: number;
  flutes?: { count: number; depth: number };
  lo: V3;
  hi: V3;
}

interface Fin {
  branch: number;
  part: number;
  seg: Seg;
  w: V3;
  fa: number;
  fb: number;
  t: number;
  te: number;
  lo: V3;
  hi: V3;
}

/** Distance to a run's surface and its frame point (along the branch, across it). */
function segDist(g: Seg, p: V3): { d: number; f: FramePoint } {
  const q = sub(p, g.a);
  const h = Math.min(1, Math.max(0, dot(q, g.d) / g.L));
  const w = sub(q, [g.d[0] * h * g.L, g.d[1] * h * g.L, g.d[2] * h * g.L]);
  const x = dot(w, g.U),
    y = dot(w, g.V);
  let r = g.ra + (g.rb - g.ra) * h;
  if (g.flutes) {
    const th = Math.atan2(y, x);
    r *= 1 - g.flutes.depth * 0.5 * (1 - Math.cos(g.flutes.count * th));
  }
  return { d: len(w) - r, f: { s: g.s0 + h * g.L, x, y } };
}

/** Distance to a fin: a thin wall in the plane through the run's axis, out to its reach. */
function finDist(f: Fin, p: V3): number {
  const g = f.seg;
  const q = sub(p, g.a);
  const hu = dot(q, g.d) / g.L;
  const h = Math.min(1, Math.max(0, hu));
  const w = sub(q, [g.d[0] * h * g.L, g.d[1] * h * g.L, g.d[2] * h * g.L]);
  const rho = dot(w, f.w);
  const tau = len(sub(w, [f.w[0] * rho, f.w[1] * rho, f.w[2] * rho]));
  const r = g.ra + (g.rb - g.ra) * h;
  const reach = f.fa + (f.fb - f.fa) * h;
  const out = Math.min(1, Math.max(0, (rho - r) / Math.max(reach, 1e-6)));
  const t = f.t + (f.te - f.t) * out;
  return Math.max(
    tau - t / 2,
    rho - (r + reach),
    -rho,
    Math.max(-hu, hu - 1) * g.L,
  );
}

/** Builds a branches body. Needs the mesh kernel (the field is closed by the mesh library). */
export function buildBranches(
  op: string,
  spec: BranchesSpec,
  kernel: MeshKernel | undefined,
): SoftBody & { branchLines: BranchLines[] } {
  if (!kernel)
    throw fail(
      `branches ${op} needs the mesh kernel`,
      op,
      "build it in a craft with the kernel: buildCraft(op, spec, { refs, kernel: await MeshKernel.load() })",
    );
  const list = spec.branches ?? [];
  if (!list.length)
    throw fail(`branches ${op}: no branches`, op, BRANCHES_EXAMPLE);
  const names = new Map<string, number>();
  const segs: Seg[] = [];
  const fins: Fin[] = [];
  const parts: { name: string }[] = [];
  const lines: BranchLines[] = [];
  const blendOf: number[] = [];
  const finBlend: number[] = [];
  const partOfBranch: number[] = [];
  let thinnest = Infinity;
  let thinWhat = "";
  list.forEach((b, bi) => {
    const where = `${op}: branch ${b.name ?? bi}`;
    if (!b.name || names.has(b.name))
      throw fail(
        `${where}: every branch needs its own name`,
        where,
        BRANCHES_EXAMPLE,
      );
    if (bi > 0 && (!b.from || !names.has(b.from)))
      throw fail(
        `${where}: "from" must name an earlier branch (${[...names.keys()].join(", ")})`,
        where,
        `{ "name": "${b.name}", "from": "${list[0].name}", ... }`,
      );
    const pts = (b.path ?? []).filter(
      (p, i, a) => i === 0 || len(sub(p, a[i - 1])) > 1e-6,
    );
    if (pts.length < 2 || pts.some((p) => !Array.isArray(p) || p.length !== 3))
      throw fail(
        `${where}: its path needs two or more points [x, y, z] in metres`,
        where,
        BRANCHES_EXAMPLE,
      );
    const R = Array.isArray(b.radius)
      ? b.radius
      : pts.map(() => b.radius as number);
    if (R.length !== pts.length || R.some((r) => !(r > 0)))
      throw fail(
        `${where}: "radius" needs one value above 0 per path point (${pts.length}), or one number`,
        where,
        `"radius": [${pts.map(() => 0.3).join(", ")}]`,
      );
    if (
      b.flutes &&
      !(b.flutes.count >= 2 && b.flutes.depth >= 0 && b.flutes.depth <= 0.6)
    )
      throw fail(
        `${where}: flutes need count 2 or more and depth 0 to 0.6 (share of the radius)`,
        where,
        '"flutes": { "count": 12, "depth": 0.15 }',
      );
    names.set(b.name, bi);
    partOfBranch[bi] = parts.length;
    parts.push({
      name: withMaterial(
        `${op}:${b.name}`,
        b.material ?? spec.material ?? null,
      ),
    });
    lines.push({ name: b.name, path: pts, radius: R });
    blendOf[bi] = b.blend ?? 0.6 * R[0];
    const minR = Math.min(...R) * (1 - (b.flutes?.depth ?? 0));
    if (2 * minR < thinnest) {
      thinnest = 2 * minR;
      thinWhat = `branch ${b.name}`;
    }
    // runs with frames carried from run to run without twist
    let U: V3 | null = null;
    let s0 = 0;
    const first: Seg[] = [];
    for (let j = 0; j + 1 < pts.length; j++) {
      const dv = sub(pts[j + 1], pts[j]);
      const L = len(dv);
      const d = unit(dv);
      if (!U) {
        const ref: V3 = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        // an upright branch: across is +x; otherwise the horizontal across its run
        U =
          Math.abs(d[1]) >= 0.9
            ? unit(sub([1, 0, 0], [d[0] * d[0], d[0] * d[1], d[0] * d[2]]))
            : unit(cross(ref, d));
      } else
        U = unit(
          sub(U, [d[0] * dot(U, d), d[1] * dot(U, d), d[2] * dot(U, d)]),
        );
      const V = cross(d, U);
      const rmax = Math.max(R[j], R[j + 1]);
      const pad = rmax + blendOf[bi] + (spec.displace?.depth ?? 0) + 0.05;
      const lo = [0, 1, 2].map(
        (k) => Math.min(pts[j][k], pts[j + 1][k]) - pad,
      ) as V3;
      const hi = [0, 1, 2].map(
        (k) => Math.max(pts[j][k], pts[j + 1][k]) + pad,
      ) as V3;
      const g: Seg = {
        branch: bi,
        a: pts[j],
        d,
        L,
        ra: R[j],
        rb: R[j + 1],
        U,
        V,
        s0,
        ...(b.flutes ? { flutes: b.flutes } : {}),
        lo,
        hi,
      };
      segs.push(g);
      first.push(g);
      s0 += L;
    }
    (b.fins ?? []).forEach((fs, k) => {
      const fw = `${where}: fin ${k}`;
      if (
        !Array.isArray(fs.reach) ||
        fs.reach.length !== pts.length ||
        fs.reach.some((x) => !(x >= 0))
      )
        throw fail(
          `${fw}: "reach" needs one value of 0 or more per path point (${pts.length})`,
          fw,
          `{ "angle": 0, "reach": [${pts.map((_, i) => (i === 0 ? 2 : 0)).join(", ")}], "thickness": 0.25 }`,
        );
      if (!(fs.thickness > 0))
        throw fail(
          `${fw}: "thickness" must be above 0 m`,
          fw,
          '"thickness": 0.25',
        );
      const te = fs.edge ?? fs.thickness / 2;
      if (Math.min(fs.thickness, te) < thinnest) {
        thinnest = Math.min(fs.thickness, te);
        thinWhat = `fin ${k} of ${b.name}`;
      }
      const part = parts.length;
      parts.push({
        name: withMaterial(
          `${op}:${b.name}.fin${k}`,
          b.material ?? spec.material ?? null,
        ),
      });
      const a = (fs.angle * Math.PI) / 180;
      first.forEach((g, j) => {
        const fa = fs.reach[j],
          fb = fs.reach[j + 1];
        if (fa <= 0 && fb <= 0) return;
        const w: V3 = unit([
          g.U[0] * Math.cos(a) + g.V[0] * Math.sin(a),
          g.U[1] * Math.cos(a) + g.V[1] * Math.sin(a),
          g.U[2] * Math.cos(a) + g.V[2] * Math.sin(a),
        ]);
        const pad =
          Math.max(g.ra, g.rb) +
          Math.max(fa, fb) +
          (spec.displace?.depth ?? 0) +
          0.1;
        const b2: V3 = [
          g.a[0] + g.d[0] * g.L,
          g.a[1] + g.d[1] * g.L,
          g.a[2] + g.d[2] * g.L,
        ];
        fins.push({
          branch: bi,
          part,
          seg: g,
          w,
          fa,
          fb,
          t: fs.thickness,
          te,
          lo: [0, 1, 2].map((q) => Math.min(g.a[q], b2[q]) - pad) as V3,
          hi: [0, 1, 2].map((q) => Math.max(g.a[q], b2[q]) + pad) as V3,
        });
      });
    });
    finBlend[bi] = Math.min(
      ...(b.fins ?? []).map((f) => f.thickness),
      Infinity,
    );
  });
  if (spec.displace) checkDisplace(spec.displace, `${op}: displace`);
  const ground = spec.ground;
  const gDepth = ground ? (ground.depth ?? 0.3) : 0;
  // the grid: two and a half steps across the thinnest wall, within a cell budget
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const x of [...segs, ...fins])
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], x.lo[k]);
      hi[k] = Math.max(hi[k], x.hi[k]);
    }
  if (ground) lo[1] = Math.max(lo[1], ground.y - gDepth - 0.05);
  const notes: string[] = [];
  let res = spec.resolution ?? Math.min(0.25, Math.max(0.02, thinnest / 2.5));
  const vol = (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]);
  const cap = 6e6;
  if (vol / res ** 3 > cap) {
    const r2 = Math.cbrt(vol / cap);
    notes.push(
      `grid coarsened from ${r3(res)} to ${r3(r2)} m to stay within ${cap / 1e6} million samples; walls under ${r3(2 * r2)} m may break: state a smaller body or accept thicker fins`,
    );
    res = r2;
  }
  if (thinnest < 2 * res)
    notes.push(
      `the thinnest wall (${thinWhat}, ${r3(thinnest)} m) is under two grid steps (${r3(res)} m): it may break into holes; set "resolution": ${r3(thinnest / 2.5)}`,
    );
  const segBins = new BoxBins(segs, 1);
  const finBins = new BoxBins(fins, 1);
  const B = list.length;
  const dB = new Float64Array(B);
  const dF = new Float64Array(B);
  const disp = spec.displace;
  const dispReach = Math.max(0.3, 4 * (disp?.depth ?? 0), 3 * res);
  const dist = (p: V3): number => {
    dB.fill(Infinity);
    dF.fill(Infinity);
    // the displacement is a weighted mean over the nearby segments' frames (weight falls with
    // the distance to each surface), so it runs on smoothly where branches and segments meet
    let wSum = 0,
      oSum = 0;
    for (const i of segBins.at(p)) {
      const g = segs[i];
      const r = segDist(g, p);
      if (r.d < dB[g.branch]) dB[g.branch] = r.d;
      if (disp) {
        const x = Math.abs(r.d) / dispReach;
        if (x < 1) {
          const w = (1 - x) * (1 - x) * (1 - x);
          wSum += w;
          oSum += w * displaceOffset(disp, r.f);
        }
      }
    }
    for (const i of finBins.at(p)) {
      const f = fins[i];
      const d = finDist(f, p);
      if (d < dF[f.branch]) dF[f.branch] = d;
    }
    let total = Infinity;
    for (let b = 0; b < B; b++) {
      let d = dB[b];
      if (dF[b] < Infinity) d = smin(d, dF[b], finBlend[b]);
      if (d === Infinity) continue;
      total = total === Infinity ? d : smin(total, d, blendOf[b]);
    }
    if (total === Infinity) return Infinity;
    if (disp && wSum > 0) total -= oSum / wSum;
    if (ground) total = Math.max(total, ground.y - gDepth - p[1]);
    return total;
  };
  const partAt = (p: V3): number => {
    let best = 0;
    let bd = Infinity;
    for (const i of segBins.at(p)) {
      const d = segDist(segs[i], p).d;
      if (d < bd) {
        bd = d;
        best = partOfBranch[segs[i].branch];
      }
    }
    for (const i of finBins.at(p)) {
      const d = finDist(fins[i], p);
      if (d < bd) {
        bd = d;
        best = fins[i].part;
      }
    }
    return best;
  };
  const out = fieldBody(kernel, {
    op,
    dist,
    partAt,
    parts,
    lo,
    hi,
    resolution: res,
    facets: spec.facets === undefined ? { size: 0.25 } : spec.facets,
  });
  // joints: a branch blends into its parent when its start lies within the parent plus the blend
  const joints: string[] = [];
  const unjoined: string[] = [];
  const dives: string[] = [];
  list.forEach((b, bi) => {
    const L = lines[bi];
    if (b.from) {
      const pi = names.get(b.from)!;
      let d = Infinity;
      for (const g of segs)
        if (g.branch === pi) d = Math.min(d, segDist(g, L.path[0]).d);
      if (d > blendOf[bi])
        unjoined.push(
          `${b.name} starts ${r3(d)} m off ${b.from}'s surface, beyond its blend ${r3(blendOf[bi])} m: not joined; move its first point inside ${b.from}`,
        );
      else joints.push(`${b.name} from ${b.from} (blend ${r3(blendOf[bi])} m)`);
    }
    if (ground) {
      let s = 0;
      for (let j = 0; j < L.path.length; j++) {
        if (j) s += len(sub(L.path[j], L.path[j - 1]));
        if (L.path[j][1] < ground.y) {
          if (j > 0)
            dives.push(
              `${b.name} dives under the ground ${r3(s)} m from its start`,
            );
          break;
        }
      }
    }
  });
  const nFins = list.reduce((n, b) => n + (b.fins?.length ?? 0), 0);
  const box = out.mesh.positions.length
    ? (() => {
        const P = out.mesh.positions;
        const a = [Infinity, Infinity, Infinity],
          z = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < P.length; i += 3)
          for (let k = 0; k < 3; k++) {
            a[k] = Math.min(a[k], P[i + k]);
            z[k] = Math.max(z[k], P[i + k]);
          }
        return z.map((v, k) => r3(v - a[k]));
      })()
    : [0, 0, 0];
  const report = [
    `branches ${op}: ${list.length} branches (${list.map((b) => b.name).join(", ")}), ${nFins} fins, ${out.triangles} triangles (faceted from ${out.dense}${out.crumbs ? `, ${out.crumbs} triangles of loose crumbs left out` : ""}), box ${box.join(" x ")} m, ${out.mesh.check?.ok ? "closed" : `not closed: ${out.mesh.check?.message}`}${out.pieces > 1 ? `, ${out.pieces} pieces` : ""}; thinnest wall ${r3(thinnest)} m (${thinWhat}); grid ${r3(res)} m, ${(out.ms / 1000).toFixed(1)} s${out.raised ? `; ${out.raised}` : ""}`,
    ...(unjoined.length ? [`not blended: ${unjoined.join("; ")}`] : []),
    ...(joints.length ? [`joints blended: ${joints.join(", ")}`] : []),
    ...(ground
      ? [
          `ground at y ${ground.y} m: cut flat ${gDepth} m under it${dives.length ? `; ${dives.join("; ")}` : "; no branch runs under it"}`,
        ]
      : []),
    ...(disp
      ? [
          `displaced: ${disp.kind}, ${disp.depth} m deep, wavelength ${disp.wavelength} m, in each branch's own frame (along it and round it)`,
        ]
      : []),
    ...notes,
  ];
  return {
    mesh: out.mesh,
    lines: [],
    landmarks: lines.map((l) => ({
      name: `${op}:${l.name}.start`,
      at: l.path[0],
    })),
    report,
    branchLines: lines,
  };
}
