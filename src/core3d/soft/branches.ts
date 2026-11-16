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
import { BoxBins, fieldBody, smin, yWarp } from "./field-body.ts";
import { noise3 } from "../surface/effects.ts";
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
  /**
   * How each end closes: "round" (default), "cut" (flat, square to the path: a next piece or a
   * crown joins there), "taper" (narrows to a point), "torn" (cut, broken into splinters).
   */
  start?: "round" | "cut" | "taper" | "torn";
  end?: "round" | "cut" | "taper" | "torn";
  /** A seeded sideways snake: metres either way, over a wavelength in metres (fades in from the start). */
  wander?: { amplitude: number; wavelength: number; seed?: number };
  /** Metres the path's top moves sideways [x, z], growing along it (a leaning trunk). */
  lean?: [number, number];
  /**
   * A buttress flange: a thin wall standing on this branch's centre line (a root), its crest
   * sweeping down from `top` (metres, world height) where it leaves the parent to the branch at
   * `reach` metres along it. `sweep` 2 (default) is concave; `edge` the crest's thickness, rounded.
   */
  flange?: FlangeSpec;
  /**
   * Hollows in this branch between its children's flanges, `depth` a share of the radius, fading out
   * by `to` metres along it. `wall` (0.15 to 1, default 1): the share of the way from a flange to
   * the middle of the gap over which the hollow reaches its full depth; small values give a deep
   * hollow with steep walls right beside each flange, so each flange stands as its own board.
   */
  hollows?: { depth: number; to: number; wall?: number };
  /**
   * A root plate at this branch's start (a fallen trunk torn out with its roots): the faces within
   * `depth` metres of its start that look back along it (its own and those of the branches that
   * leave it) become the region `<op>:<branch>.plate` with `material` (soil and stone caught
   * between the roots), so the bark does not run onto the plate face.
   */
  plate?: { depth: number; material?: string };
}

export interface FlangeSpec {
  top: number;
  thickness: number;
  edge?: number;
  reach?: number;
  sweep?: number;
  /** Metres the crest wavers up and down (default 0). */
  wave?: number;
}

export interface BranchesSpec {
  branches: BranchSpec[];
  /**
   * A ground plane: the body ends `depth` metres under it (default 0.3), flat. `skirt`: "cut"
   * (default) cuts the body as it is; "in" draws it in under the ground (a metre in for a metre
   * down), so no band of it shows past its footprint at ground level; "wall" carries the body's
   * outline at ground level straight down to the cut, so a wide low dome meets it at a steep
   * edge (no thin slivers where a grazing surface met the cut).
   */
  ground?: { y: number; depth?: number; skirt?: "cut" | "in" | "wall" };
  /**
   * A rock's form, cut into the body by flat planes (faceted faces): "boulder" (chips all round),
   * "slab" (flat top and bottom, chipped edges), "shard" (a few large steep faces, a tilted top),
   * "split" (a boulder with a crack through it, open at the top). `chips`: how many small cuts
   * (default by form); `seed`: same seed, same cuts.
   */
  rock?: {
    form: "boulder" | "slab" | "shard" | "split";
    chips?: number;
    seed?: number;
  };
  /** Grid step, metres (default: two and a half steps across the thinnest wall, 0.02 to 0.25). */
  resolution?: number;
  /**
   * A grid whose step along y changes with height, for a tall body (a giant trunk): `steps`
   * `[[y, step], ...]` metres, heights rising, straight between stops and held beyond them; x and
   * z keep `resolution`. Fine at the foot, coarse up the column, one closed surface (no seam).
   */
  grid?: { steps: [number, number][] };
  /** Facet size, metres (default 0.25), or a triangle count; false keeps the dense surface. */
  facets?: { size?: number; triangles?: number } | false;
  /**
   * Keep the facet budget (default false: the budget rises until the surface stays closed): the
   * grid is sampled coarser until each closed piece reduces to its share, and the reply says
   * what was left out. For a whole tree of many thin limbs on a small budget.
   */
  strict?: boolean;
  displace?: DisplaceSpec;
  material?: string;
  /** Varies each flange (top, reach, thickness within 15 %) and the torn ends: same seed, same body. */
  seed?: number;
}

/** What a later body (foliage) reads from a branches body: its centre lines. */
export interface BranchLines {
  name: string;
  path: Vec3[];
  radius: number[];
  /** The flange on it (a bark pattern's frame line takes this as it is). */
  flange?: {
    top: number;
    reach: number;
    sweep: number;
    from: number;
    y0: number;
  };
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

/** A seeded random stream (same seed, same values). */
function rngOf(seed: number) {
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
  /** A cut end at the run's start (A) or end (B): 1 flat, 2 torn. */
  endA?: number;
  endB?: number;
  seed: number;
  hollow?: { depth: number; to: number; angles: number[]; width: number };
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
  const hu = dot(q, g.d) / g.L;
  // a cut end: the run goes on to the plane at that end instead of a round cap
  const cutA = g.endA !== undefined && hu < 0;
  const cutB = g.endB !== undefined && hu > 1;
  const h = cutA || cutB ? hu : Math.min(1, Math.max(0, hu));
  const w = sub(q, [g.d[0] * h * g.L, g.d[1] * h * g.L, g.d[2] * h * g.L]);
  const x = dot(w, g.U),
    y = dot(w, g.V);
  const hc = Math.min(1, Math.max(0, h));
  let r = g.ra + (g.rb - g.ra) * hc;
  const lw = len(w);
  if (g.flutes && lw > 1e-12) {
    const th = Math.atan2(y, x);
    // beyond an end the point's angle round the axis is undefined on the axis itself: the grooves
    // fade with the share of `w` that lies across the run, so the field has no jump there
    const across = Math.hypot(x, y) / lw;
    r *=
      1 - across * g.flutes.depth * 0.5 * (1 - Math.cos(g.flutes.count * th));
  }
  if (g.hollow && lw > 1e-12)
    r *= 1 - hollowAt(g.hollow, x, y, g.s0 + hc * g.L);
  let d = lw - r;
  const s = g.s0 + hc * g.L;
  const endAt = (kind: number, ax: number) => {
    // torn: the end plane broken into splinters (seeded noise across the section). Fine and low:
    // a coarse noise stood up as one or two tall points that the faceting turned into pyramids.
    if (kind === 2)
      ax -=
        0.32 *
        r *
        Math.min(
          1,
          Math.max(
            -0.4,
            noise3(x / (r * 0.2 + 1e-6), y / (r * 0.2 + 1e-6), 0.5, g.seed),
          ),
        );
    return d > 0 && ax > 0 ? Math.hypot(d, ax) : Math.max(d, ax);
  };
  if (cutB) d = endAt(g.endB!, (hu - 1) * g.L);
  else if (cutA) d = endAt(g.endA!, -hu * g.L);
  return { d, f: { s, x, y } };
}

/** The share of the radius a hollow between flanges takes at a point (0 at a flange). */
function hollowAt(
  o: { depth: number; to: number; angles: number[]; width: number },
  x: number,
  y: number,
  s: number,
): number {
  if (s >= o.to || !o.angles.length) return 0;
  const th = Math.atan2(y, x);
  let near = Math.PI;
  for (const a of o.angles) {
    let dd = Math.abs(th - a) % (2 * Math.PI);
    if (dd > Math.PI) dd = 2 * Math.PI - dd;
    near = Math.min(near, dd);
  }
  const t = Math.min(1, near / o.width);
  const across = t * t * (3 - 2 * t);
  const u = Math.min(1, Math.max(0, (s - o.to * 0.35) / (o.to * 0.65)));
  return o.depth * across * (1 - u * u * (3 - 2 * u));
}

/** A flange: a thin wall standing on a branch's centre line, its crest sweeping up to the parent. */
interface Flange {
  branch: number;
  part: number;
  segs: Seg[];
  top: number;
  y0: number;
  /** Metres along the branch where it leaves its parent's surface (the crest's reach counts from there). */
  from: number;
  reach: number;
  sweep: number;
  t: number;
  e: number;
  wave: number;
  seed: number;
  rmin: number;
  lo: V3;
  hi: V3;
}

/** The frame point of the last langeDist call: along its run, across the wall, up it (a share of the crest height times half the flange's height). */
const flangeFrame: FramePoint = { s: 0, x: 0, y: 0 };

/** Distance to a flange (metres, negative inside): a rounded wall, narrow at its crest. */
function flangeDist(F: Flange, p: V3): number {
  let best = Infinity;
  let tau = 0,
    s = 0,
    yc = 0,
    out = 0;
  for (const g of F.segs) {
    const hx = g.d[0] * g.L,
      hz = g.d[2] * g.L;
    const L2 = Math.hypot(hx, hz);
    if (L2 < 1e-9) continue;
    const qx = p[0] - g.a[0],
      qz = p[2] - g.a[2];
    const hu = (qx * hx + qz * hz) / (L2 * L2);
    const h = Math.min(1, Math.max(0, hu));
    const ta = (qx * hz - qz * hx) / L2;
    const o = Math.max(0, -hu, hu - 1) * L2;
    const k = Math.hypot(ta, o);
    if (k < best) {
      best = k;
      tau = ta;
      s = g.s0 + h * g.L;
      yc = g.a[1] + g.d[1] * h * g.L;
      out = o;
    }
  }
  if (best === Infinity) return Infinity;
  const f = Math.max(0, 1 - Math.max(0, s - F.from) / F.reach);
  let H = (F.top - F.y0) * Math.pow(f, F.sweep);
  if (F.wave > 0) H += F.wave * f * noise3(s / 1.3, 0.5, 0.5, F.seed);
  const hgt = p[1] - yc;
  const share = H > 1e-6 ? Math.min(1, Math.max(0, hgt / H)) : 1;
  flangeFrame.s = s;
  flangeFrame.x = tau;
  flangeFrame.y = share * Math.max(0.5, (F.top - F.y0) * 0.5);
  const half = F.t / 2 + (F.e / 2 - F.t / 2) * Math.sqrt(share);
  const e = F.e / 2;
  const qx = Math.max(Math.abs(tau), out) - (half - e);
  const qy = hgt - (H - e);
  const rb =
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    e;
  return Math.max(rb, -(hgt + F.rmin * 0.5));
}

/** A path resampled with a seeded sideways snake (`wander`) and a lean (`lean`), with its radii. */
function shapePath(
  pts: V3[],
  R: number[],
  extra: number[][],
  o: {
    wander?: { amplitude: number; wavelength: number; seed?: number };
    lean?: [number, number];
  },
): { pts: V3[]; R: number[]; extra: number[][] } {
  if (!o.wander && !o.lean) return { pts, R, extra };
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1] + len(sub(pts[i], pts[i - 1])));
  const total = cum[cum.length - 1];
  const step = o.wander
    ? Math.min(o.wander.wavelength / 4, total / 3)
    : total / Math.max(1, pts.length - 1);
  const n = o.wander
    ? Math.max(pts.length, Math.ceil(total / step) + 1)
    : pts.length;
  const outP: V3[] = [];
  const outR: number[] = [];
  const outX: number[][] = extra.map(() => []);
  for (let i = 0; i < n; i++) {
    const s = o.wander ? (total * i) / (n - 1) : cum[i];
    let j = 0;
    while (j + 2 < cum.length && cum[j + 1] < s) j++;
    const f = Math.min(
      1,
      Math.max(0, (s - cum[j]) / Math.max(1e-12, cum[j + 1] - cum[j])),
    );
    const p: V3 = [0, 1, 2].map(
      (k) => pts[j][k] + (pts[j + 1][k] - pts[j][k]) * f,
    ) as V3;
    const t = unit(sub(pts[j + 1], pts[j]));
    const share = s / Math.max(1e-12, total);
    if (o.lean) {
      const k = Math.pow(share, 1.5);
      p[0] += o.lean[0] * k;
      p[2] += o.lean[1] * k;
    }
    if (o.wander) {
      const w = o.wander;
      const side = unit(
        Math.abs(t[1]) > 0.95 ? [1, 0, 0] : cross([0, 1, 0], t),
      );
      const fadeIn = Math.min(1, s / w.wavelength);
      const a =
        w.amplitude * fadeIn * noise3(s / w.wavelength, 0.5, 0.5, w.seed ?? 1);
      const b =
        0.35 *
        w.amplitude *
        fadeIn *
        noise3(s / w.wavelength, 3.5, 0.5, (w.seed ?? 1) + 5);
      for (let k = 0; k < 3; k++) p[k] += side[k] * a;
      p[1] += b;
    }
    outP.push(p);
    outR.push(R[j] + (R[j + 1] - R[j]) * f);
    extra.forEach((x, xi) => outX[xi].push(x[j] + (x[j + 1] - x[j]) * f));
  }
  return { pts: outP, R: outR, extra: outX };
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
  const flanges: Flange[] = [];
  const flangeOf: number[] = [];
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
    const pts0 = (b.path ?? []).filter(
      (p, i, a) => i === 0 || len(sub(p, a[i - 1])) > 1e-6,
    );
    if (
      pts0.length < 2 ||
      pts0.some((p) => !Array.isArray(p) || p.length !== 3)
    )
      throw fail(
        `${where}: its path needs two or more points [x, y, z] in metres`,
        where,
        BRANCHES_EXAMPLE,
      );
    const R0 = Array.isArray(b.radius)
      ? b.radius
      : pts0.map(() => b.radius as number);
    if (R0.length !== pts0.length || R0.some((r) => !(r > 0)))
      throw fail(
        `${where}: "radius" needs one value above 0 per path point (${pts0.length}), or one number`,
        where,
        `"radius": [${pts0.map(() => 0.3).join(", ")}]`,
      );
    (b.fins ?? []).forEach((fs, k) => {
      if (
        !Array.isArray(fs.reach) ||
        fs.reach.length !== pts0.length ||
        fs.reach.some((x) => !(x >= 0))
      )
        throw fail(
          `${where}: fin ${k}: "reach" needs one value of 0 or more per path point (${pts0.length})`,
          `${where}: fin ${k}`,
          `{ "angle": 0, "reach": [${pts0.map((_, i) => (i === 0 ? 2 : 0)).join(", ")}], "thickness": 0.25 }`,
        );
    });
    const ENDS = ["round", "cut", "taper", "torn"];
    for (const [key, v] of [
      ["start", b.start],
      ["end", b.end],
    ] as const)
      if (v !== undefined && !ENDS.includes(v))
        throw fail(
          `${where}: "${key}" must be round, cut, taper or torn`,
          where,
          `"${key}": "cut"`,
        );
    if (b.wander && !(b.wander.amplitude >= 0 && b.wander.wavelength > 0.05))
      throw fail(
        `${where}: wander needs amplitude 0 m or more and wavelength above 0.05 m`,
        where,
        '"wander": { "amplitude": 0.4, "wavelength": 2.5, "seed": 3 }',
      );
    const shaped = shapePath(
      pts0,
      R0,
      (b.fins ?? []).map((f) => f.reach),
      { wander: b.wander, lean: b.lean },
    );
    const pts = shaped.pts;
    const R = shaped.R.slice();
    const finReach = shaped.extra;
    // a tapered end narrows to a point over its last run
    if (b.end === "taper") R[R.length - 1] = Math.min(R[R.length - 1], 0.04);
    if (b.start === "taper") R[0] = Math.min(R[0], 0.04);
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
    // a tapered end is meant to narrow to a point: it does not set the grid
    const minR = Math.min(...shaped.R) * (1 - (b.flutes?.depth ?? 0));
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
        ...(j === 0 && (b.start === "cut" || b.start === "torn")
          ? { endA: b.start === "cut" ? 1 : 2 }
          : {}),
        ...(j + 2 === pts.length && (b.end === "cut" || b.end === "torn")
          ? { endB: b.end === "cut" ? 1 : 2 }
          : {}),
        seed: (spec.seed ?? 1) * 31 + bi,
        lo,
        hi,
      };
      segs.push(g);
      first.push(g);
      s0 += L;
    }
    (b.fins ?? []).forEach((fs, k) => {
      const fw = `${where}: fin ${k}`;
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
        const fa = finReach[k][j],
          fb = finReach[k][j + 1];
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
    if (b.flange) {
      const F = b.flange;
      const fw = `${where}: flange`;
      if (bi === 0)
        throw fail(
          `${fw}: a flange stands on a branch that leaves another (a root from the trunk); the first branch has no parent`,
          fw,
          '{ "name": "root1", "from": "trunk", "path": [...], "radius": [...], "flange": { "top": 4, "thickness": 0.4 } }',
        );
      if (!(F.thickness > 0) || !(F.top > pts[0][1]))
        throw fail(
          `${fw}: needs "thickness" above 0 m and "top" (world height, m) above its start ${r3(pts[0][1])} m`,
          fw,
          `"flange": { "top": ${r3(pts[0][1] + 3)}, "thickness": 0.4, "edge": 0.14, "reach": 4 }`,
        );
      const total = first.reduce((s, g) => s + g.L, 0);
      const horiz = first.reduce(
        (s, g) => s + Math.hypot(g.d[0], g.d[2]) * g.L,
        0,
      );
      if (horiz < 0.4 * total)
        throw fail(
          `${fw}: a flange stands on a branch that runs out more than up (${b.name} runs ${r3(horiz)} m out over ${r3(total)} m)`,
          fw,
          "state the flange on a root that runs out over the ground",
        );
      const jr = rngOf((spec.seed ?? 1) * 7919 + bi);
      const vary = (v: number) =>
        spec.seed === undefined ? v : v * (1 + (jr() * 2 - 1) * 0.15);
      const e = Math.min(F.thickness, F.edge ?? F.thickness / 3);
      // where the branch comes out of its parent's surface: the crest counts its reach from there
      const pi = names.get(b.from!)!;
      const psegs = segs.filter((g) => g.branch === pi);
      let sExit = 0,
        yExit = pts[0][1];
      for (let ss = 0, j = 0, acc = 0; ss <= total; ss += 0.05) {
        while (j < first.length - 1 && acc + first[j].L < ss)
          acc += first[j++].L;
        const g = first[j];
        const h = Math.min(g.L, ss - acc);
        const q: V3 = [
          g.a[0] + g.d[0] * h,
          g.a[1] + g.d[1] * h,
          g.a[2] + g.d[2] * h,
        ];
        if (Math.min(...psegs.map((p) => segDist(p, q).d)) > 0) {
          sExit = ss;
          yExit = q[1];
          break;
        }
      }
      const reach = Math.min(
        total - sExit,
        vary(F.reach ?? 0.6 * (total - sExit)),
      );
      const top = pts[0][1] + vary(F.top - pts[0][1]);
      if (e < thinnest) {
        thinnest = e;
        thinWhat = `flange of ${b.name} (its crest)`;
      }
      const flo: V3 = [0, 1, 2].map(
        (k) => Math.min(...pts.map((q) => q[k])) - F.thickness - 0.3,
      ) as V3;
      const fhi: V3 = [0, 1, 2].map(
        (k) => Math.max(...pts.map((q) => q[k])) + F.thickness + 0.3,
      ) as V3;
      fhi[1] = Math.max(fhi[1], top + 0.3 + (F.wave ?? 0));
      parts.push({
        name: withMaterial(
          `${op}:${b.name}.flange`,
          b.material ?? spec.material ?? null,
        ),
      });
      flanges.push({
        branch: bi,
        part: parts.length - 1,
        segs: first,
        top,
        y0: yExit,
        from: sExit,
        reach,
        sweep: F.sweep ?? 2,
        t: vary(F.thickness),
        e,
        wave: F.wave ?? 0,
        seed: (spec.seed ?? 1) * 13 + bi,
        rmin: Math.min(...R),
        lo: flo,
        hi: fhi,
      });
      flangeOf[bi] = flanges.length - 1;
      lines[bi].flange = {
        top,
        reach,
        sweep: F.sweep ?? 2,
        from: sExit,
        y0: yExit,
      };
    }
  });
  // hollows: a branch narrows between the flanges of the branches that leave it
  list.forEach((b, bi) => {
    if (!b.hollows) return;
    const own = segs.filter((g) => g.branch === bi);
    const angles: number[] = [];
    list.forEach((c, ci) => {
      if (c.from !== b.name || flangeOf[ci] === undefined) return;
      const F = flanges[flangeOf[ci]];
      const p0 = F.segs[0].a;
      const g = own[0];
      const w = sub(p0, g.a);
      const k = dot(w, g.d);
      const x = dot(sub(w, [g.d[0] * k, g.d[1] * k, g.d[2] * k]), g.U);
      const y = dot(sub(w, [g.d[0] * k, g.d[1] * k, g.d[2] * k]), g.V);
      // the flange's run out from the parent sets its angle
      const dir = F.segs[0].d;
      const ax = dot(dir, g.U),
        ay = dot(dir, g.V);
      angles.push(
        Math.hypot(ax, ay) > 0.2 ? Math.atan2(ay, ax) : Math.atan2(y, x),
      );
    });
    if (!angles.length) return;
    const wall = Math.min(1, Math.max(0.15, b.hollows.wall ?? 1));
    const width = (wall * Math.PI) / Math.max(2, angles.length);
    for (const g of own)
      g.hollow = { depth: b.hollows.depth, to: b.hollows.to, angles, width };
  });
  if (spec.displace) checkDisplace(spec.displace, `${op}: displace`);
  const ground = spec.ground;
  const gDepth = ground ? (ground.depth ?? 0.3) : 0;
  const skirtIn = ground?.skirt === "in";
  const skirtWall = ground?.skirt === "wall";
  // the grid: two and a half steps across the thinnest wall, within a cell budget
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const x of [...segs, ...fins, ...flanges])
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], x.lo[k]);
      hi[k] = Math.max(hi[k], x.hi[k]);
    }
  if (ground)
    lo[1] =
      ground.skirt === "wall"
        ? ground.y - gDepth - 0.05
        : Math.max(lo[1], ground.y - gDepth - 0.05);
  const notes: string[] = [];
  let res = spec.resolution ?? Math.min(0.25, Math.max(0.02, thinnest / 2.5));
  const vol = (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]);
  const cap = 6e6;
  let ySteps = spec.grid?.steps;
  if (ySteps) {
    const ok =
      ySteps.length > 0 &&
      ySteps.every(
        (s, i) =>
          s[1] > 0 &&
          Number.isFinite(s[0]) &&
          (i === 0 || s[0] > ySteps![i - 1][0]),
      );
    if (!ok)
      throw new KernelError(
        "branches.spec",
        `${op}: grid.steps must be [height, step] pairs with heights rising and steps above 0 m`,
        op,
        '"grid": { "steps": [[0, 0.07], [12, 0.07], [30, 0.4], [72, 0.5]] }',
      );
    // samples: x and z at the resolution, y layer by layer as the steps say
    const k0 = res;
    const layers = (r: number) =>
      yWarp(
        ySteps!.map(([y, s]) => [y, (s * r) / k0] as [number, number]),
        lo[1],
        hi[1],
      ).layers;
    const count = (r: number) =>
      ((hi[0] - lo[0]) / r) * ((hi[2] - lo[2]) / r) * layers(r);
    if (count(res) > cap) {
      let r2 = res;
      while (count(r2) > cap) r2 *= 1.05;
      notes.push(
        `grid coarsened from ${r3(res)} to ${r3(r2)} m (and its steps up the height alike) to stay within ${cap / 1e6} million samples`,
      );
      ySteps = ySteps.map(([y, s]) => [y, (s * r2) / res]);
      res = r2;
    }
  } else if (vol / res ** 3 > cap) {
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
  const flBins = new BoxBins(flanges, 1);
  const dL = new Float64Array(list.length);
  const B = list.length;
  const dB = new Float64Array(B);
  const dF = new Float64Array(B);
  const disp = spec.displace;
  const dispReach = Math.max(0.3, 4 * (disp?.depth ?? 0), 3 * res);
  const raw = (p: V3): number => {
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
    if (flanges.length) {
      dL.fill(Infinity);
      for (const i of flBins.at(p)) {
        const F = flanges[i];
        const d = flangeDist(F, p);
        dL[F.branch] = Math.min(dL[F.branch], d);
        if (disp) {
          const x = Math.abs(d) / dispReach;
          if (x < 1) {
            const w = (1 - x) * (1 - x) * (1 - x);
            wSum += w;
            oSum += w * displaceOffset(disp, flangeFrame);
          }
        }
      }
    }
    let total = Infinity;
    for (let b = 0; b < B; b++) {
      let d = dB[b];
      if (dF[b] < Infinity) d = smin(d, dF[b], finBlend[b]);
      if (flanges.length && dL[b] < Infinity)
        d =
          d === Infinity ? dL[b] : smin(d, dL[b], 0.6 * flanges[flangeOf[b]].t);
      if (d === Infinity) continue;
      total = total === Infinity ? d : smin(total, d, blendOf[b]);
    }
    if (total === Infinity) return Infinity;
    // a weighted mean where segments overlap; where only one reaches, its weight fades the move
    // to nothing at the reach (dividing by the weight alone left a cliff of the full depth there,
    // which folded the grid's surface into itself)
    if (disp && wSum > 0) total -= oSum / Math.max(wSum, 1);
    return total;
  };
  // the rock's cuts are set against the body's own box (path points and radii, no padding)
  const bLo: V3 = [Infinity, Infinity, Infinity];
  const bHi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const g of segs)
    for (const [q, r] of [
      [g.a, g.ra],
      [
        [g.a[0] + g.d[0] * g.L, g.a[1] + g.d[1] * g.L, g.a[2] + g.d[2] * g.L],
        g.rb,
      ],
    ] as [V3, number][])
      for (let k = 0; k < 3; k++) {
        bLo[k] = Math.min(bLo[k], q[k] - r);
        bHi[k] = Math.max(bHi[k], q[k] + r);
      }
  const cuts = spec.rock ? rockCuts(spec.rock, bLo, bHi, op) : null;
  const dist = (p: V3): number => {
    let total =
      skirtWall && ground && p[1] < ground.y
        ? raw([p[0], ground.y, p[2]])
        : raw(p);
    if (total === Infinity) return Infinity;
    if (cuts) total = cuts.apply(p, total);
    if (ground) {
      if (skirtIn && p[1] < ground.y) total += ground.y - p[1];
      total = Math.max(total, ground.y - gDepth - p[1]);
    }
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
    for (const i of flBins.at(p)) {
      const d = flangeDist(flanges[i], p);
      if (d < bd) {
        bd = d;
        best = flanges[i].part;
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
    ...(spec.strict ? { strict: true } : {}),
    ...(ySteps ? { yStep: ySteps } : {}),
  });
  // root plates: faces near a branch's start that look back along it take their own region
  const plateWords: string[] = [];
  list.forEach((b, bi) => {
    if (!b.plate) return;
    const g0 = segs.find((g) => g.branch === bi)!;
    const m = out.mesh;
    const P = m.positions,
      T = m.triangles;
    const ri = m.regions.length;
    let n = 0;
    for (let t = 0; t < T.length / 3; t++) {
      const a = T[t * 3] * 3,
        bb = T[t * 3 + 1] * 3,
        cc = T[t * 3 + 2] * 3;
      const c: V3 = [
        (P[a] + P[bb] + P[cc]) / 3,
        (P[a + 1] + P[bb + 1] + P[cc + 1]) / 3,
        (P[a + 2] + P[bb + 2] + P[cc + 2]) / 3,
      ];
      if (dot(sub(c, g0.a), g0.d) > b.plate.depth) continue;
      const nn = unit(
        cross(
          [P[bb] - P[a], P[bb + 1] - P[a + 1], P[bb + 2] - P[a + 2]],
          [P[cc] - P[a], P[cc + 1] - P[a + 1], P[cc + 2] - P[a + 2]],
        ),
      );
      if (dot(nn, g0.d) > -0.3) continue;
      // a face that lies on another branch (a root stub) stays bark: the plate is the soil
      // between the roots, on this branch's own end
      let own = Infinity,
        other = Infinity;
      for (const i of segBins.at(c)) {
        const d = Math.abs(segDist(segs[i], c).d);
        if (segs[i].branch === bi) own = Math.min(own, d);
        else other = Math.min(other, d);
      }
      if (other < own) continue;
      m.region[t] = ri;
      n++;
    }
    if (n) {
      m.regions = [
        ...m.regions,
        {
          name: withMaterial(
            `${op}:${b.name}.plate`,
            b.plate.material ?? b.material ?? spec.material ?? null,
          ),
          op,
        },
      ];
      plateWords.push(
        `plate: ${n} triangles within ${b.plate.depth} m of ${b.name}'s start, facing back along it, are region ${op}:${b.name}.plate${b.plate.material ? ` (${b.plate.material})` : ""}`,
      );
    }
  });
  // cut and torn ends: their end faces take their own region (end grain, not bark)
  const endWords: string[] = [];
  list.forEach((b, bi) => {
    const own = segs.filter((g) => g.branch === bi);
    for (const key of ["start", "end"] as const) {
      const kind = b[key];
      if (kind !== "cut" && kind !== "torn") continue;
      const g = key === "end" ? own[own.length - 1] : own[0];
      const o: V3 =
        key === "end"
          ? [
              g.a[0] + g.d[0] * g.L,
              g.a[1] + g.d[1] * g.L,
              g.a[2] + g.d[2] * g.L,
            ]
          : g.a;
      const dir: V3 = key === "end" ? g.d : [-g.d[0], -g.d[1], -g.d[2]];
      const rr = key === "end" ? g.rb : g.ra;
      // torn: the splinters stand at most 0.32 x radius out and sink as far in
      const band = kind === "cut" ? Math.max(0.6 * res, 0.03) : 0.45 * rr;
      const m = out.mesh;
      const P = m.positions,
        T = m.triangles;
      const ri = m.regions.length;
      let n = 0;
      for (let t = 0; t < T.length / 3; t++) {
        if (m.regions[m.region[t]]?.name.includes(".plate")) continue;
        const a = T[t * 3] * 3,
          bb = T[t * 3 + 1] * 3,
          cc = T[t * 3 + 2] * 3;
        const c: V3 = [
          (P[a] + P[bb] + P[cc]) / 3,
          (P[a + 1] + P[bb + 1] + P[cc + 1]) / 3,
          (P[a + 2] + P[bb + 2] + P[cc + 2]) / 3,
        ];
        const along = dot(sub(c, o), dir);
        if (along < -band) continue;
        // only on the end itself: a face of another branch beyond the end plane that happens to
        // face the same way (a trunk under a limb stub) is not this end's grain
        if (along > 0.5 * rr + res) continue;
        const off = sub(sub(c, o), [
          dir[0] * along,
          dir[1] * along,
          dir[2] * along,
        ]);
        if (len(off) > 1.3 * rr + res) continue;
        const nn = unit(
          cross(
            [P[bb] - P[a], P[bb + 1] - P[a + 1], P[bb + 2] - P[a + 2]],
            [P[cc] - P[a], P[cc + 1] - P[a + 1], P[cc + 2] - P[a + 2]],
          ),
        );
        if (dot(nn, dir) < (kind === "cut" ? 0.7 : 0.3)) continue;
        m.region[t] = ri;
        n++;
      }
      if (n) {
        m.regions = [
          ...m.regions,
          {
            name: withMaterial(
              `${op}:${b.name}.${key}`,
              b.material ?? spec.material ?? null,
            ),
            op,
          },
        ];
        endWords.push(`${op}:${b.name}.${key} (${n} triangles)`);
      }
    }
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
    `branches ${op}: ${list.length} branches (${list.map((b) => b.name).join(", ")}), ${nFins} fins, ${out.triangles} triangles (faceted from ${out.dense}${out.crumbs ? `, ${out.crumbs} triangles of loose crumbs left out` : ""}), box ${box.join(" x ")} m, ${out.mesh.check?.ok ? "closed" : `not closed: ${out.mesh.check?.message}`}${out.pieces > 1 ? `, ${out.pieces} pieces` : ""}; thinnest wall ${r3(thinnest)} m (${thinWhat}); grid ${r3(res)} m${ySteps ? ` across, along y ${ySteps.map(([y, st]) => `${r3(st)} m at ${r3(y)} m`).join(", ")} (one grid, one surface)` : ""}, ${(out.ms / 1000).toFixed(1)} s${out.raised ? `; ${out.raised}` : ""}${out.untangled ? `; ${out.untangled}` : ""}`,
    ...(cuts ? [cuts.words] : []),
    ...(unjoined.length ? [`not blended: ${unjoined.join("; ")}`] : []),
    ...(joints.length ? [`joints blended: ${joints.join(", ")}`] : []),
    ...(ground
      ? [
          `ground at y ${ground.y} m: cut flat ${gDepth} m under it${skirtIn ? ", the skirt drawn in under the ground (nothing past the footprint)" : skirtWall ? ", the outline at ground level carried straight down to the cut (a steep edge, no slivers)" : ""}${dives.length ? `; ${dives.join("; ")}` : "; no branch runs under it"}`,
        ]
      : []),
    ...(disp
      ? [
          `displaced: ${disp.kind}, ${disp.depth} m deep, wavelength ${disp.wavelength} m, in each branch's own frame (along it and round it)`,
        ]
      : []),
    ...(flanges.length
      ? [
          `flanges: ${flanges.map((F) => `${list[F.branch].name} (top ${r3(F.top)} m, down to it ${r3(F.reach)} m out from the parent's surface, ${r3(F.t)} m thick, crest ${r3(F.e)} m, sweep ${F.sweep})`).join(", ")}`,
        ]
      : []),
    ...list
      .filter((b) => b.hollows)
      .map(
        (b) =>
          `hollows: ${b.name} narrows by up to ${Math.round(b.hollows!.depth * 100)} % of its radius between the flanges of the branches that leave it${b.hollows!.wall !== undefined ? ` (full depth ${Math.round(Math.min(1, Math.max(0.15, b.hollows!.wall)) * 100)} % of the way from a flange to the gap's middle)` : ""}, gone by ${b.hollows!.to} m along it`,
      ),
    ...(() => {
      const ends: string[] = [];
      list.forEach((b, bi) => {
        const L = lines[bi];
        for (const [key, kind] of [
          ["start", b.start],
          ["end", b.end],
        ] as const) {
          if (!kind || kind === "round") continue;
          const at = key === "end" ? L.path[L.path.length - 1] : L.path[0];
          const rr =
            key === "end" ? L.radius[L.radius.length - 1] : L.radius[0];
          ends.push(
            kind === "cut"
              ? `${b.name} ${key} cut flat at [${at.map(r3).join(", ")}] m, radius ${r3(rr)} m: a next piece or a crown joins there`
              : `${b.name} ${key} ${kind === "taper" ? "tapers to a point" : "torn into splinters"}`,
          );
        }
      });
      return ends.length ? [`ends: ${ends.join("; ")}`] : [];
    })(),
    ...(list.some((b) => b.wander || b.lean)
      ? [
          `shaped: ${list
            .filter((b) => b.wander || b.lean)
            .map(
              (b) =>
                `${b.name}${b.wander ? ` snakes ${b.wander.amplitude} m either way over ${b.wander.wavelength} m` : ""}${b.lean ? ` leans [${b.lean.join(", ")}] m at its top` : ""}`,
            )
            .join(
              ", ",
            )}; craft.frames.${op} holds the lines as built (a bark pattern's paths)`,
        ]
      : []),
    ...plateWords,
    ...(endWords.length
      ? [
          `ends: end faces are their own regions (end grain: rings, not bark): ${endWords.join(", ")}`,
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

/**
 * A rock's form as flat cuts into its distance: planes (normal, offset from the body's centre,
 * as a share of its half size along the normal) and, for "split", a crack open at the top.
 */
export function rockCuts(
  r: NonNullable<BranchesSpec["rock"]>,
  lo: V3,
  hi: V3,
  op: string,
) {
  const forms = ["boulder", "slab", "shard", "split"];
  if (!forms.includes(r.form))
    throw new KernelError(
      "branches.spec",
      `${op}: rock.form must be one of ${forms.join(", ")}`,
      op,
      '"rock": { "form": "boulder", "chips": 9 }',
    );
  const rnd = rngOf(r.seed ?? 1);
  const c: V3 = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2) as V3;
  const h: V3 = [0, 1, 2].map((k) => (hi[k] - lo[k]) / 2) as V3;
  const reach = (n: V3) => Math.hypot(n[0] * h[0], n[1] * h[1], n[2] * h[2]);
  const planes: { n: V3; d: number }[] = [];
  const add = (n: V3, share: number) => {
    const l = Math.hypot(...n);
    const u: V3 = [n[0] / l, n[1] / l, n[2] / l];
    planes.push({ n: u, d: share * reach(u) });
  };
  const randDir = (yMin: number, yMax: number): V3 => {
    const a = rnd() * Math.PI * 2;
    const y = yMin + (yMax - yMin) * rnd();
    const q = Math.sqrt(Math.max(0, 1 - y * y));
    return [Math.cos(a) * q, y, Math.sin(a) * q];
  };
  const chips =
    r.chips ?? { boulder: 9, slab: 7, shard: 3, split: 7 }[r.form] ?? 8;
  if (r.form === "slab") {
    add([0.08 * (rnd() - 0.5), 1, 0.08 * (rnd() - 0.5)], 0.4);
    add([0, -1, 0], 0.55);
  }
  if (r.form === "shard") {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + rnd() * 0.6;
      add([Math.cos(a), 0.15 + rnd() * 0.25, Math.sin(a)], 0.45 + rnd() * 0.15);
    }
    add([0.5 * (rnd() - 0.5), 1, 0.5 * (rnd() - 0.5)], 0.6);
  }
  for (let i = 0; i < chips; i++)
    add(
      randDir(r.form === "slab" ? -0.3 : -0.2, r.form === "slab" ? 0.5 : 0.95),
      0.72 + rnd() * 0.2,
    );
  // the split: a vertical crack through the centre, widest at the top, closed in the lowest third
  const sa = rnd() * Math.PI;
  const sn: V3 = [Math.cos(sa), 0, Math.sin(sa)];
  const w = 0.07 * Math.min(h[0], h[2]) + 0.02;
  const y0 = c[1] - h[1] * 0.35;
  const words = `rock ${r.form}: ${planes.length} flat cut(s) (${chips} chip(s))${r.form === "split" ? `, a crack ${Math.round(2 * w * 1000)} mm wide at the top, closed below ${Math.round((y0 - lo[1]) * 1000) / 1000} m over the body's foot` : ""}`;
  return {
    words,
    apply(p: V3, d: number): number {
      let out = d;
      for (const q of planes) {
        const s =
          q.n[0] * (p[0] - c[0]) +
          q.n[1] * (p[1] - c[1]) +
          q.n[2] * (p[2] - c[2]) -
          q.d;
        if (s > out) out = s;
      }
      if (r.form === "split" && p[1] > y0) {
        const t = Math.min(1, (p[1] - y0) / Math.max(1e-6, hi[1] - y0));
        const s = Math.abs(
          sn[0] * (p[0] - c[0]) + sn[1] * (p[1] - c[1]) + sn[2] * (p[2] - c[2]),
        );
        const cr = w * t - s;
        if (cr > out) out = cr;
      }
      return out;
    },
  };
}
