// One camera solve with all the evidence one perspective picture of a mirror-symmetric subject
// offers: mirrored pairs and points on the symmetry plane, scene lines (groups parallel in space:
// floor tiles both ways, room verticals, edges along the subject's axes), edges stated along an
// axis, points that touch the floor, a stated length and a field-of-view range. Each kind is a
// residual in pixels with a stated weight under a robust loss (one bad mark does not bend the
// answer; it is named). The field of view is held inside its range by construction; when the
// evidence does not fix it, the answer is the one at the range's middle and the reply says so.
// The symmetry plane is x = 0 (+x the subject's left, +y up, +z forward).
import type { Basis } from "./campairs.ts";
import type { V3 } from "./camera.ts";
import {
  camDirOf,
  lineMissPx,
  sceneClosed,
  vanishingOf,
  type SceneGroup,
} from "./scene.ts";
import {
  dirOf,
  liftOnPlane,
  lm,
  lookAt,
  mirrorX,
  pairClosed,
  pairRes,
  projectB,
  rodrigues,
  SYMMETRY_PLANE,
  type AlongStatement,
  type Cam0,
  type CentreObs,
  type Px,
  type SymPairObs,
} from "./symmetry.ts";

const D2R = Math.PI / 180;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addv = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V3): V3 => mul(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));
const angDeg = (a: V3, b: V3) =>
  Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))) / D2R;

/** Evidence kinds. */
export type Kind =
  "pairs" | "centre" | "scene" | "along" | "on_ground" | "right_angle";

/** The field of view range used when none is stated (vertical, degrees). */
export const DEFAULT_FOV: [number, number] = [5, 90];
/**
 * Weights per kind. Pairs, centre points and scene lines are px on the picture; along and
 * on_ground are metres turned into px at the points' mean depth; right_angle is 100 px per unit of
 * the cosine between the two directions.
 */
export const DEFAULT_WEIGHTS: Record<Kind, number> = {
  pairs: 1,
  centre: 1,
  scene: 1,
  along: 1,
  on_ground: 1,
  right_angle: 1,
};
/** Robust loss scale, px (Cauchy): an item this far off counts about half as much as in least squares. */
const ROBUST_PX = 3;

export type SymOptions = {
  width: number;
  height: number;
  pairs: SymPairObs[];
  centre?: CentreObs[];
  /** Edges stated parallel to the subject's axes. */
  along?: AlongStatement[];
  /** The scale: one known length between two named points (a pair name is its left point). */
  length: { from: string; to: string; m: number };
  /** Field of view bounds, degrees (vertical). Default DEFAULT_FOV; never left. */
  fov?: [number, number];
  /** Free the picture centre shift; default free only when edges along y and z are stated. */
  shift?: boolean;
  /** This point gets y = 0 and z = 0; default the mean of all points. */
  origin?: string;
  /** Scene line groups (see scene.ts). */
  scene?: SceneGroup[];
  /** Groups at right angles, by group name or `is` ("ground.a"). */
  rightAngles?: [string, string][];
  /** Points (pair or centre names) that touch the floor. */
  onGround?: string[];
  /** The subject stands on the floor: its y axis is the floor normal. */
  standsOn?: boolean;
  weights?: Partial<Record<Kind, number>>;
  /** More start cameras (for example the picture's camera from a model fit). */
  starts?: Basis[];
  /** Pairs whose right marks may belong to each other (an edge along x): both ways are tried. */
  twinTests?: [string, string][];
  /** Skip the field-of-view profile (used inside twin tests). */
  quick?: boolean;
};

export type SymPoint = {
  name: string;
  at: V3;
  /** Twin (pairs only). */
  twin?: V3;
  residualPx: number;
  kind: "pair" | "centre";
};

export type KindReport = {
  kind: Kind;
  count: number;
  weight: number;
  /** rms of the items in their own unit. */
  rms: number;
  unit: string;
  worst: { name: string; value: number } | null;
};

export type Freedom = {
  name: "field of view" | "turn about x" | "picture centre";
  fixed: boolean;
  /** Kinds that hold it, with the rise of their squared residual (px^2) when it is moved. */
  by: string;
};

export type SymSolve = {
  basis: Basis;
  fov: number;
  /** View direction from the points' centre: azimuth and elevation, degrees; roll, degrees. */
  az: number;
  el: number;
  roll: number;
  /** Camera distance to the points' centre, metres. */
  distance: number;
  shift: Px;
  points: SymPoint[];
  /** rms over the marks of pairs and centre points, px. */
  rmsPx: number;
  /** Pairs or centre points whose residual is far over the others'. */
  inconsistent: string[];
  /** Items of any kind far over the rest of their kind ("scene tiles_a.3: 9.1 px"). */
  outliers: string[];
  /** Residual of each `along` statement, metres off parallel. */
  alongM: { what: string; m: number }[];
  /** False when the evidence does not fix the field of view: `fov` is then the range's middle. */
  fovFixed: boolean;
  /** Fields of view that fit about as well (squared residual within 4 px^2), degrees. */
  fovRange: [number, number];
  /** The bounds the solve kept, degrees. */
  fovBounds: [number, number];
  /** Notes on the field of view (not fixed, pressed against a bound). */
  fovNote: string | null;
  kinds: KindReport[];
  freedoms: Freedom[];
  /** A second answer that fits about as well, when one was found. */
  second: string | null;
  /** The floor in the subject's frame, when scene lines or floor points were given. */
  floor: {
    up: V3;
    /** Angle between the subject's y axis and the floor normal, degrees. */
    tiltDeg: number;
    /** Height of the floor along its normal, metres (when points touch it). */
    height: number | null;
  } | null;
  /** Per scene group: its vanishing point through the solved camera and how the lines meet it. */
  scene: {
    name: string;
    is: string;
    at: Px | null;
    spreadPx: number;
    off: string[];
  }[];
  /** Twin tests: one line per tested pair. */
  twins: string[];
  /** The pairs as solved (right marks exchanged where a twin test chose that). */
  pairsUsed: SymPairObs[];
  /** What was assumed, one line each. */
  assumed: string[];
  ms: number;
};

// ---------------------------------------------------------------- model

type GroupDir = "axis" | "ga" | "gb" | "up" | "free";

type Model = {
  W: number;
  H: number;
  pairs: SymPairObs[];
  centre: CentreObs[];
  names: string[];
  along: { a: number; b: number; axis: number; what: string }[];
  groups: { g: SceneGroup; dir: GroupDir; axis: V3; slot: number }[];
  /** Structural right angles are built in; these are residuals. */
  rightRes: [number, number][];
  ground: "none" | "stands" | "free";
  /** Param index of the ground frame (θ or a rotation vector). */
  gAt: number;
  /** Param index of b's own angle when b is not at right angles to a, else -1. */
  bAt: number;
  /** Param index of the floor height, else -1. */
  hAt: number;
  onGround: number[];
  freeAt: number[];
  pAt: number;
  cAt: number;
  nv: number;
  weights: Record<Kind, number>;
  logLo: number;
  logHi: number;
  freeShift: boolean;
  items: { kind: Kind; name: string; n: number }[];
};

/** Per start: the bases the rotation vectors turn. */
type Ctx = { c0: Cam0; g0: [V3, V3, V3]; free0: V3[] };

type St = {
  B: Basis;
  pts: V3[];
  ground: { a: V3; up: V3; b: V3 } | null;
  free: V3[];
  h: number;
};

function logFOf(m: Model, t: number) {
  const mid = (m.logLo + m.logHi) / 2;
  const half = (m.logHi - m.logLo) / 2;
  return mid + half * Math.tanh(t);
}
function tOfF(m: Model, F: number) {
  const mid = (m.logLo + m.logHi) / 2;
  const half = (m.logHi - m.logLo) / 2;
  const x = Math.max(-0.995, Math.min(0.995, (Math.log(F) - mid) / half));
  return Math.atanh(x);
}
const fovOfF = (F: number, H: number) => (2 * Math.atan(H / 2 / F)) / D2R;
const FofFov = (fov: number, H: number) => H / 2 / Math.tan((fov * D2R) / 2);

function unpack(v: number[], m: Model, ctx: Ctx): St {
  const w: V3 = [v[3], v[4], v[5]];
  const B: Basis = {
    P: [v[0], v[1], v[2]],
    r: rodrigues(w, ctx.c0.r),
    u: rodrigues(w, ctx.c0.u),
    f: rodrigues(w, ctx.c0.f),
    F: Math.exp(logFOf(m, v[6])),
    cx: m.W / 2 + v[7],
    cy: m.H / 2 + v[8],
  };
  const pts: V3[] = [];
  for (let i = 0; i < m.pairs.length; i++)
    pts.push([v[m.pAt + 3 * i], v[m.pAt + 3 * i + 1], v[m.pAt + 3 * i + 2]]);
  for (let i = 0; i < m.centre.length; i++)
    pts.push([0, v[m.cAt + 2 * i], v[m.cAt + 2 * i + 1]]);
  let ground: St["ground"] = null;
  if (m.ground === "stands") {
    const th = v[m.gAt];
    const a: V3 = [Math.cos(th), 0, Math.sin(th)];
    const b: V3 =
      m.bAt >= 0
        ? [Math.cos(v[m.bAt]), 0, Math.sin(v[m.bAt])]
        : [-Math.sin(th), 0, Math.cos(th)];
    ground = { a, up: [0, 1, 0], b };
  } else if (m.ground === "free") {
    const g: V3 = [v[m.gAt], v[m.gAt + 1], v[m.gAt + 2]];
    const a = rodrigues(g, ctx.g0[0]);
    const up = rodrigues(g, ctx.g0[1]);
    const b0 = rodrigues(g, ctx.g0[2]);
    const b =
      m.bAt >= 0
        ? addv(mul(a, Math.cos(v[m.bAt])), mul(b0, Math.sin(v[m.bAt])))
        : b0;
    ground = { a, up, b };
  }
  const free = m.freeAt.map((k, i) =>
    rodrigues([v[k], v[k + 1], v[k + 2]], ctx.free0[i]),
  );
  return { B, pts, ground, free, h: m.hAt >= 0 ? v[m.hAt] : 0 };
}

function groupDir(m: Model, s: St, gi: number): V3 {
  const g = m.groups[gi];
  switch (g.dir) {
    case "axis":
      return g.axis;
    case "ga":
      return s.ground!.a;
    case "gb":
      return s.ground!.b;
    case "up":
      return s.ground!.up;
    default:
      return s.free[g.slot];
  }
}

/** Homogeneous picture point where lines along direction d meet. */
function vpOf(B: Basis, d: V3): V3 {
  const x = dot(d, B.r);
  const y = dot(d, B.u);
  const z = dot(d, B.f);
  return [B.cx * z + B.F * x, B.cy * z - B.F * y, z];
}

/** Weighted residuals in px, item by item in the order of m.items. */
function resid(m: Model, s: St): number[] {
  const out: number[] = [];
  const big = 1e3;
  const B = s.B;
  const put = (X: V3, o: Px, w: number) => {
    const p = projectB(B, X);
    if (!p) out.push(big, big);
    else out.push(w * (p[0] - o[0]), w * (p[1] - o[1]));
  };
  const W = m.weights;
  m.pairs.forEach((q, i) => {
    put(s.pts[i], q.left, W.pairs);
    put(mirrorX(s.pts[i]), q.right, W.pairs);
  });
  m.centre.forEach((q, i) => put(s.pts[m.pairs.length + i], q.at, W.centre));
  m.groups.forEach((g, gi) => {
    const v = vpOf(B, groupDir(m, s, gi));
    for (const ln of g.g.lines) out.push(W.scene * lineMissPx(ln.p, ln.q, v));
  });
  let depth = 0;
  for (const p of s.pts) depth += dot(sub(p, B.P), B.f);
  const kpx = B.F / Math.max(1e-9, depth / s.pts.length);
  for (const a of m.along) {
    const d = sub(s.pts[a.b], s.pts[a.a]);
    for (let ax = 0; ax < 3; ax++)
      if (ax !== a.axis) out.push(W.along * kpx * d[ax]);
  }
  for (const i of m.onGround) {
    const up = s.ground!.up;
    out.push(W.on_ground * kpx * (dot(s.pts[i], up) - s.h));
    if (i < m.pairs.length && m.ground !== "stands")
      out.push(W.on_ground * kpx * (dot(mirrorX(s.pts[i]), up) - s.h));
  }
  for (const [a, b] of m.rightRes)
    out.push(W.right_angle * 100 * dot(groupDir(m, s, a), groupDir(m, s, b)));
  return out;
}

/** Robust form: each item's block scaled so its squared length is c^2 log(1 + n^2 / c^2). */
function robust(m: Model, r: number[], c: number): number[] {
  if (!(c > 0)) return r;
  const out = r.slice();
  let k = 0;
  for (const it of m.items) {
    let n2 = 0;
    for (let j = 0; j < it.n; j++) n2 += r[k + j] ** 2;
    if (n2 > 1e-24) {
      const s = Math.sqrt((c * c * Math.log(1 + n2 / (c * c))) / n2);
      for (let j = 0; j < it.n; j++) out[k + j] *= s;
    }
    k += it.n;
  }
  return out;
}

const sq = (r: number[]) => r.reduce((a, x) => a + x * x, 0);

/** Item norms (px, weighted) per item. */
function itemNorms(m: Model, r: number[]): number[] {
  const out: number[] = [];
  let k = 0;
  for (const it of m.items) {
    let n2 = 0;
    for (let j = 0; j < it.n; j++) n2 += r[k + j] ** 2;
    out.push(Math.sqrt(n2));
    k += it.n;
  }
  return out;
}

function kindCost(m: Model, r: number[]): Record<Kind, number> {
  const c: Record<Kind, number> = {
    pairs: 0,
    centre: 0,
    scene: 0,
    along: 0,
    on_ground: 0,
    right_angle: 0,
  };
  let k = 0;
  for (const it of m.items) {
    for (let j = 0; j < it.n; j++) c[it.kind] += r[k + j] ** 2;
    k += it.n;
  }
  return c;
}

// ---------------------------------------------------------------- building the model

function buildModel(o: SymOptions): Model {
  const W = o.width;
  const H = o.height;
  const centre = o.centre ?? [];
  const names = [...o.pairs.map((p) => p.name), ...centre.map((c) => c.name)];
  const idx = (n: string, what: string) => {
    const i = names.indexOf(n);
    if (i < 0)
      throw new Error(`${what}: no point "${n}"; points: ${names.join(", ")}`);
    return i;
  };
  const along = (o.along ?? []).map((s) => ({
    a: idx(s.from, "along"),
    b: idx(s.to, "along"),
    axis: "xyz".indexOf(s.axis),
    what: `${s.from}-${s.to} along ${s.axis}`,
  }));
  const axes = new Set(along.map((s) => s.axis));
  const scene = o.scene ?? [];
  for (const g of scene)
    if (g.lines.length < 2)
      throw new Error(
        `scene group "${g.name}" has ${g.lines.length} line; give at least 2`,
      );
  const onGround = (o.onGround ?? []).map((n) => idx(n, "on_ground"));
  const hasGround =
    scene.some((g) => g.is.startsWith("ground.") || g.is === "up") ||
    onGround.length > 0;
  const ground: Model["ground"] = !hasGround
    ? "none"
    : o.standsOn
      ? "stands"
      : "free";
  const isOf = (n: string) => scene.find((g) => g.name === n)?.is ?? n;
  const nameOf = (n: string) =>
    scene.find((g) => g.name === n)?.name ??
    scene.find((g) => g.is === n)?.name ??
    null;
  const ra = (o.rightAngles ?? []).map(
    ([a, b]) => [nameOf(a), nameOf(b)] as [string | null, string | null],
  );
  for (const [i, [a, b]] of ra.entries())
    if (!a || !b)
      throw new Error(
        `right_angle[${i}]: no scene group "${!a ? (o.rightAngles ?? [])[i][0] : (o.rightAngles ?? [])[i][1]}"; groups: ${scene.map((g) => `${g.name} (${g.is})`).join(", ") || "none"}`,
      );
  const abRight = ra.some(
    ([a, b]) => [isOf(a!), isOf(b!)].sort().join("|") === "ground.a|ground.b",
  );
  let nv = 9;
  const gAt = nv;
  if (ground === "stands") nv += 1;
  else if (ground === "free") nv += 3;
  const hasB = scene.some((g) => g.is === "ground.b");
  const bAt = ground !== "none" && hasB && !abRight ? nv++ : -1;
  const hAt = onGround.length ? nv++ : -1;
  const AX: Record<string, V3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  const freeAt: number[] = [];
  const groups = scene.map((g) => {
    let dir: GroupDir;
    if (g.is in AX) dir = "axis";
    else if (g.is === "ground.a") dir = "ga";
    else if (g.is === "ground.b") dir = "gb";
    else if (g.is === "up") dir = "up";
    else dir = "free";
    let slot = -1;
    if (dir === "free") {
      slot = freeAt.length;
      freeAt.push(nv);
      nv += 3;
    }
    return { g, dir, axis: AX[g.is] ?? ([0, 0, 0] as V3), slot };
  });
  const gi = (n: string) => groups.findIndex((g) => g.g.name === n);
  const rightRes: [number, number][] = [];
  for (const [a, b] of ra) {
    const key = [isOf(a!), isOf(b!)].sort().join("|");
    // built in: a and b of the floor, and up with either
    if (
      ground !== "none" &&
      (key === "ground.a|ground.b" ||
        key === "ground.a|up" ||
        key === "ground.b|up")
    )
      continue;
    rightRes.push([gi(a!), gi(b!)]);
  }
  const pAt = nv;
  nv += 3 * o.pairs.length;
  const cAt = nv;
  nv += 2 * centre.length;
  const [fmin, fmax] = o.fov ?? DEFAULT_FOV;
  if (!(fmin > 0 && fmax < 179 && fmin < fmax))
    throw new Error(
      `fov range [${fmin}, ${fmax}] must lie within 0 to 179 degrees, low first`,
    );
  const items: Model["items"] = [];
  for (const p of o.pairs) items.push({ kind: "pairs", name: p.name, n: 4 });
  for (const c of centre) items.push({ kind: "centre", name: c.name, n: 2 });
  for (const g of scene)
    for (const l of g.lines) items.push({ kind: "scene", name: l.name, n: 1 });
  for (const a of along) items.push({ kind: "along", name: a.what, n: 2 });
  for (const i of onGround)
    items.push({
      kind: "on_ground",
      name: names[i],
      n: i < o.pairs.length && ground !== "stands" ? 2 : 1,
    });
  for (const [a, b] of rightRes)
    items.push({
      kind: "right_angle",
      name: `${groups[a].g.name} and ${groups[b].g.name}`,
      n: 1,
    });
  return {
    W,
    H,
    pairs: o.pairs,
    centre,
    names,
    along,
    groups,
    rightRes,
    ground,
    gAt,
    bAt,
    hAt,
    onGround,
    freeAt,
    pAt,
    cAt,
    nv,
    weights: { ...DEFAULT_WEIGHTS, ...(o.weights ?? {}) },
    logLo: Math.log(FofFov(fmax, H)),
    logHi: Math.log(FofFov(fmin, H)),
    freeShift: o.shift ?? (axes.has(1) && axes.has(2)),
    items,
  };
}

// ---------------------------------------------------------------- starts

/** A start from a camera basis: points lifted in closed form, scene directions from the vanishing points. */
function startFrom(
  m: Model,
  B: Basis,
  vps: (V3 | null)[],
): { v: number[]; ctx: Ctx } | null {
  const v = new Array(m.nv).fill(0);
  v[0] = B.P[0];
  v[1] = B.P[1];
  v[2] = B.P[2];
  v[6] = tOfF(m, B.F);
  const Bc: Basis = {
    ...B,
    F: Math.exp(logFOf(m, v[6])),
    cx: m.W / 2,
    cy: m.H / 2,
  };
  const pts: V3[] = [];
  for (const [i, p] of m.pairs.entries()) {
    const L = pairClosed(Bc, p.left, p.right);
    if (L.behind) return null;
    v[m.pAt + 3 * i] = L.X[0];
    v[m.pAt + 3 * i + 1] = L.X[1];
    v[m.pAt + 3 * i + 2] = L.X[2];
    pts.push(L.X);
  }
  for (const [i, q] of m.centre.entries()) {
    const X = liftOnPlane(Bc, q.at, SYMMETRY_PLANE) ?? ([0, 0, 0] as V3);
    v[m.cAt + 2 * i] = X[1];
    v[m.cAt + 2 * i + 1] = X[2];
    pts.push(X);
  }
  const world = (vp: V3): V3 => {
    const c = camDirOf(vp, Bc.F, Bc.cx, Bc.cy);
    return unit(addv(addv(mul(Bc.r, c[0]), mul(Bc.u, c[1])), mul(Bc.f, c[2])));
  };
  const dirOfGroup = (is: string): V3 | null => {
    const k = m.groups.findIndex((g) => g.g.is === is);
    return k >= 0 && vps[k] ? world(vps[k] as V3) : null;
  };
  const ctr: V3 = [0, 0, 0];
  for (const p of pts) for (let k = 0; k < 3; k++) ctr[k] += p[k] / pts.length;
  const ctx: Ctx = {
    c0: { r: Bc.r, u: Bc.u, f: Bc.f },
    g0: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    free0: [],
  };
  if (m.ground !== "none") {
    const ga = dirOfGroup("ground.a");
    const gb = dirOfGroup("ground.b");
    const gu = dirOfGroup("up");
    let up: V3 =
      m.ground === "stands"
        ? [0, 1, 0]
        : (gu ?? (ga && gb ? unit(cross(ga, gb)) : ([0, 1, 0] as V3)));
    if (dot(up, sub(Bc.P, ctr)) < 0 && m.ground !== "stands") up = mul(up, -1);
    let a: V3 = ga ?? (Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]);
    a = unit(sub(a, mul(up, dot(a, up))));
    const b0 = unit(cross(up, a));
    if (m.ground === "stands") {
      v[m.gAt] = Math.atan2(a[2], a[0]);
      if (m.bAt >= 0) {
        const b = gb ?? b0;
        v[m.bAt] = Math.atan2(b[2], b[0]);
      }
    } else {
      ctx.g0 = [a, up, b0];
      if (m.bAt >= 0) {
        const b = gb ?? b0;
        v[m.bAt] = Math.atan2(dot(b, b0), dot(b, a));
      }
    }
    if (m.hAt >= 0) {
      let h = 0;
      for (const i of m.onGround) h += dot(pts[i], up) / m.onGround.length;
      v[m.hAt] = h;
    }
  }
  for (const g of m.groups)
    if (g.dir === "free") {
      const k = m.groups.indexOf(g);
      ctx.free0.push(vps[k] ? world(vps[k] as V3) : [1, 0, 0]);
    }
  return { v, ctx };
}

/** Basis from subject axes expressed in camera coordinates, camera at P. */
function basisOfAxes(
  ex: V3,
  ey: V3,
  ez: V3,
  P: V3,
  F: number,
  W: number,
  H: number,
): Basis {
  return {
    P,
    r: [ex[0], ey[0], ez[0]],
    u: [ex[1], ey[1], ez[1]],
    f: [ex[2], ey[2], ez[2]],
    F,
    cx: W / 2,
    cy: H / 2,
  };
}

// ---------------------------------------------------------------- gauge

/** Turn everything by a rotation that keeps the plane x = 0 (a function on vectors). */
function turn(s: St, R: (p: V3) => V3): St {
  return {
    B: { ...s.B, P: R(s.B.P), r: R(s.B.r), u: R(s.B.u), f: R(s.B.f) },
    pts: s.pts.map(R),
    ground: s.ground
      ? { a: R(s.ground.a), up: R(s.ground.up), b: R(s.ground.b) }
      : null,
    free: s.free.map(R),
    h: s.h,
  };
}
const rotX =
  (ang: number) =>
  (p: V3): V3 => {
    const c = Math.cos(ang);
    const sn = Math.sin(ang);
    return [p[0], p[1] * c - p[2] * sn, p[1] * sn + p[2] * c];
  };

// ---------------------------------------------------------------- solve

type Run = { v: number[]; c: number; ctx: Ctx };

/**
 * Camera and lifted points together from everything stated. The overall scale comes from
 * `length`; the turn of the subject about x from the floor (scene lines, floor points), from
 * `along` statements, or, when nothing fixes it, from the points' long axis taken as level.
 */
export function solveSymmetry(o: SymOptions): SymSolve {
  const t0 = performance.now();
  if (o.pairs.length < 3)
    throw new Error(
      `symmetry camera: ${o.pairs.length} mirrored pairs; give at least 3 (6 or more spread over the subject)`,
    );
  // twin tests first: each flagged pair both ways, the better one kept
  let pairs = o.pairs;
  const twins: string[] = [];
  for (const [a, b] of o.twinTests ?? []) {
    const ia = pairs.findIndex((p) => p.name === a);
    const ib = pairs.findIndex((p) => p.name === b);
    if (ia < 0 || ib < 0)
      throw new Error(
        `twin test: no pair "${ia < 0 ? a : b}"; pairs: ${pairs.map((p) => p.name).join(", ")}`,
      );
    const swapped = pairs.map((p, i) =>
      i === ia
        ? { ...p, right: pairs[ib].right }
        : i === ib
          ? { ...p, right: pairs[ia].right }
          : p,
    );
    const c1 = core({ ...o, pairs, quick: true }).cost;
    const c2 = core({ ...o, pairs: swapped, quick: true }).cost;
    const tie = Math.abs(c1 - c2) <= Math.max(2, 0.1 * Math.min(c1, c2));
    const r = (x: number) => Math.round(x * 10) / 10;
    if (tie)
      twins.push(
        `${a} / ${b}: as marked ${r(c1)}, right marks swapped ${r(c2)} px^2: both fit about equally; one view cannot tell; kept as marked`,
      );
    else if (c2 < c1) {
      twins.push(
        `${a} / ${b}: right marks swapped fits better (${r(c2)} against ${r(c1)} px^2 as marked): used swapped. Mark ${a}'s twin at the other end.`,
      );
      pairs = swapped;
    } else
      twins.push(
        `${a} / ${b}: as marked agrees with the rest (${r(c1)} against ${r(c2)} px^2 swapped)`,
      );
  }
  const S = core({ ...o, pairs }).out;
  S.twins = twins;
  S.pairsUsed = pairs;
  S.ms = Math.round(performance.now() - t0);
  return S;
}

function core(o: SymOptions): { out: SymSolve; cost: number } {
  const W = o.width;
  const H = o.height;
  const m = buildModel(o);
  const names = m.names;
  const idx = (n: string, what: string) => {
    const i = names.indexOf(n);
    if (i < 0)
      throw new Error(`${what}: no point "${n}"; points: ${names.join(", ")}`);
    return i;
  };
  const lenA = idx(o.length.from, "length");
  const lenB = idx(o.length.to, "length");
  const [fmin, fmax] = o.fov ?? DEFAULT_FOV;
  const scene = o.scene ?? [];
  // closed form: vanishing points of the groups; focal and up when they give it
  const vps: (V3 | null)[] = m.groups.map(
    (g) => vanishingOf(g.g.lines, W, H).v,
  );
  const closed = scene.length
    ? sceneClosed(scene, o.rightAngles ?? [], W, H)
    : null;
  const robustCost = (v: number[], ctx: Ctx, c: number) =>
    sq(robust(m, resid(m, unpack(v, m, ctx)), c));
  const freeOf = (fovFree: boolean) => {
    const fr: number[] = [0, 1, 2, 3, 4, 5];
    if (fovFree) fr.push(6);
    if (m.freeShift) fr.push(7, 8);
    for (let k = 9; k < m.nv; k++) fr.push(k);
    return fr;
  };
  const C1 = 10;
  const C2 = ROBUST_PX;
  // starts
  type Start = {
    v: number[];
    ctx: Ctx;
    c: number;
    dir: V3;
    fov: number;
    must: boolean;
  };
  const starts: Start[] = [];
  const add = (B: Basis, must: boolean) => {
    const s = startFrom(m, B, vps);
    if (!s) return;
    const c = robustCost(s.v, s.ctx, C1);
    if (Number.isFinite(c))
      starts.push({ ...s, c, dir: mul(B.f, -1), fov: fovOfF(B.F, H), must });
  };
  const D = 10;
  const fovs = [0.15, 0.4, 0.65, 0.9].map((k) =>
    fovOfF(Math.exp(m.logHi + (m.logLo - m.logHi) * k), H),
  );
  for (let el = -80; el <= 80; el += 20)
    for (let az = -180; az < 180; az += 20)
      for (const roll of [-30, 0, 30])
        for (const fov of fovs) {
          const dir = dirOf(az, el);
          const c0 = lookAt(dir, roll);
          add(
            { P: mul(dir, D), ...c0, F: FofFov(fov, H), cx: W / 2, cy: H / 2 },
            false,
          );
        }
  // from the scene: the floor normal and the focal length in closed form, the subject's x from the pairs
  if (closed && closed.F !== null && closed.up) {
    const vx = vanishingOf(
      m.pairs.map((p) => ({ name: p.name, p: p.left, q: p.right })),
      W,
      H,
    ).v;
    const dx = camDirOf(vx, closed.F, W / 2, H / 2);
    const ey = closed.up;
    const ex0 = unit(sub(dx, mul(ey, dot(dx, ey))));
    for (const sx of [1, -1]) {
      const ex = mul(ex0, sx);
      // camera coordinates (right, up, forward) are left-handed: z = y x x keeps the subject's frame proper
      const ez = cross(ey, ex);
      let best: { B: Basis; c: number } | null = null;
      for (let k = -40; k <= 40; k++) {
        const lam = k / 20;
        const B0 = basisOfAxes(ex, ey, ez, [0, 0, 0], closed.F, W, H);
        const B = { ...B0, P: addv(mul(B0.f, -D), [lam * D, 0, 0] as V3) };
        const s = startFrom(m, B, vps);
        if (!s) continue;
        const c = robustCost(s.v, s.ctx, C1);
        if (!best || c < best.c) best = { B, c };
      }
      if (best) add(best.B, true);
    }
  }
  for (const B of o.starts ?? []) add(B, true);
  if (!starts.length)
    throw new Error(
      "symmetry camera: no camera puts every pair in front of it; check that left and right name twins",
    );
  starts.sort((a, b) => a.c - b.c);
  const picked: Start[] = starts.filter((s) => s.must);
  for (const s of starts) {
    if (picked.length >= 8 + starts.filter((x) => x.must).length) break;
    if (s.must) continue;
    if (
      picked.every(
        (p) => angDeg(p.dir, s.dir) > 12 || Math.abs(p.fov - s.fov) > 1e-6,
      )
    )
      picked.push(s);
  }
  const run = (
    v0: number[],
    ctx: Ctx,
    c: number,
    free: number[],
    it: number,
  ): Run => {
    const r = lm(
      (v) => robust(m, resid(m, unpack(v, m, ctx)), c),
      v0,
      free,
      it,
    );
    return { v: r.v, c: r.c, ctx };
  };
  /**
   * The same pose at another field of view: the camera moved along its line to the points so they
   * keep their size in the picture, the points lifted again in closed form.
   */
  const reseat = (v: number[], ctx: Ctx, t: number): number[] => {
    const s = unpack(v, m, ctx);
    const F2 = Math.exp(logFOf(m, t));
    const ctr: V3 = [0, 0, 0];
    for (const p of s.pts)
      for (let k = 0; k < 3; k++) ctr[k] += p[k] / s.pts.length;
    const P2 = addv(ctr, mul(sub(s.B.P, ctr), F2 / s.B.F));
    const B2: Basis = { ...s.B, P: P2, F: F2 };
    const w = v.slice();
    w[0] = P2[0];
    w[1] = P2[1];
    w[2] = P2[2];
    w[6] = t;
    for (const [i, p] of m.pairs.entries()) {
      const L = pairClosed(B2, p.left, p.right);
      if (L.behind) continue;
      for (let k = 0; k < 3; k++) w[m.pAt + 3 * i + k] = L.X[k];
    }
    for (const [i, q] of m.centre.entries()) {
      const X = liftOnPlane(B2, q.at, SYMMETRY_PLANE);
      if (!X) continue;
      w[m.cAt + 2 * i] = X[1];
      w[m.cAt + 2 * i + 1] = X[2];
    }
    if (m.hAt >= 0 && s.ground) {
      const up = s.ground.up;
      let h = 0;
      for (const i of m.onGround) {
        const X: V3 =
          i < m.pairs.length
            ? [w[m.pAt + 3 * i], w[m.pAt + 3 * i + 1], w[m.pAt + 3 * i + 2]]
            : [
                0,
                w[m.cAt + 2 * (i - m.pairs.length)],
                w[m.cAt + 2 * (i - m.pairs.length) + 1],
              ];
        h += dot(X, up) / m.onGround.length;
      }
      w[m.hAt] = h;
    }
    return w;
  };
  const stage1 = picked
    .map((s) => run(s.v, s.ctx, C1, freeOf(true), o.quick ? 80 : 120))
    .sort((a, b) => a.c - b.c);
  const stage2 = stage1
    .slice(0, 3)
    .map((s) => run(s.v, s.ctx, C2, freeOf(true), o.quick ? 120 : 200))
    .sort((a, b) => a.c - b.c);
  let best = stage2[0];
  // a second answer that fits about as well
  const poseOf = (r: Run) => {
    const s = unpack(r.v, m, r.ctx);
    return {
      x: [s.B.r[0], s.B.u[0], s.B.f[0]] as V3,
      F: s.B.F,
      fov: fovOfF(s.B.F, H),
    };
  };
  let second: string | null = null;
  {
    const p0 = poseOf(best);
    for (const r of stage2.slice(1)) {
      const p = poseOf(r);
      const apart = Math.min(angDeg(p.x, p0.x), angDeg(mul(p.x, -1), p0.x));
      if (
        r.c <= best.c * 1.1 + 2 &&
        (apart > 5 || Math.abs(Math.log(p.F / p0.F)) > Math.log(1.15))
      ) {
        second = `a second answer fits about as well (${Math.round(r.c * 10) / 10} against ${Math.round(best.c * 10) / 10} px^2): fov ${Math.round(p.fov * 10) / 10} deg, the subject's x axis ${Math.round(apart)} deg apart. State more (scene lines, an edge along an axis, a field of view) to tell them apart.`;
        break;
      }
    }
  }
  // the field of view: a profile over the range, everything else settled at each value
  const assumed: string[] = [
    "mirror symmetric about x = 0",
    `scale: ${o.length.from} to ${o.length.to} is ${o.length.m} m`,
  ];
  if (!o.fov)
    assumed.push(
      `field of view within ${DEFAULT_FOV[0]} to ${DEFAULT_FOV[1]} deg (the default range)`,
    );
  let fovFixed = true;
  let fovRange: [number, number] = [fmin, fmax];
  let fovNote: string | null = null;
  const freedoms: Freedom[] = [];
  const kindsAt = (r: Run) => kindCost(m, resid(m, unpack(r.v, m, r.ctx)));
  const byRise = (a: Record<Kind, number>, b: Record<Kind, number>) => {
    const parts = (Object.keys(a) as Kind[])
      .map((k) => [k, b[k] - a[k]] as [Kind, number])
      .filter(([, x]) => x >= 1)
      .sort((x, y) => y[1] - x[1])
      .map(([k, x]) => `${k} +${Math.round(x)} px^2`);
    return parts.length ? parts.join(", ") : "nothing";
  };
  if (!o.quick) {
    const N = 9;
    const tAt = (k: number) =>
      tOfF(m, Math.exp(m.logLo + ((m.logHi - m.logLo) * (k + 0.5)) / N));
    // walk outward from the best's field of view
    const prof: { t: number; r: Run }[] = [];
    const tBest = best.v[6];
    const ks = Array.from({ length: N }, (_, k) => k).sort(
      (a, b) => Math.abs(tAt(a) - tBest) - Math.abs(tAt(b) - tBest),
    );
    for (const k of ks) {
      const t = tAt(k);
      const near = prof.length
        ? prof.reduce((x, y) => (Math.abs(y.t - t) < Math.abs(x.t - t) ? y : x))
        : { t: tBest, r: best };
      prof.push({
        t,
        r: run(
          reseat(near.r.v, near.r.ctx, t),
          near.r.ctx,
          C2,
          freeOf(false),
          120,
        ),
      });
    }
    prof.sort((a, b) => a.t - b.t);
    // the profile may find a better answer than the free solve: take it and settle again
    const pmin = prof.reduce((x, y) => (y.r.c < x.r.c ? y : x));
    if (pmin.r.c < best.c - 1) {
      best = run(pmin.r.v, pmin.r.ctx, C2, freeOf(true), 200);
    }
    const cmin = Math.min(best.c, ...prof.map((p) => p.r.c));
    const fovT = (t: number) => fovOfF(Math.exp(logFOf(m, t)), H);
    const front = (r: Run) => {
      const u = unpack(r.v, m, r.ctx);
      return u.pts.every(
        (p) =>
          dot(sub(p, u.B.P), u.B.f) > 0 &&
          dot(sub(mirrorX(p), u.B.P), u.B.f) > 0,
      );
    };
    const valid = prof.map((p) => front(p.r));
    const inside = prof.map((p, i) => valid[i] && p.r.c <= cmin + 4);
    const vi = valid.map((x, i) => (x ? i : -1)).filter((i) => i >= 0);
    const rise = vi.length ? Math.max(...vi.map((i) => prof[i].r.c)) - cmin : 0;
    const coversAll =
      vi.length > 0 && inside[vi[0]] && inside[vi[vi.length - 1]];
    const ins = inside.map((x, i) => (x ? i : -1)).filter((i) => i >= 0);
    const tB = best.v[6];
    if (coversAll || rise < 4) {
      fovFixed = false;
      // hold the middle of the range
      const mid = prof.reduce((x, y) =>
        Math.abs(y.t) < Math.abs(x.t) ? y : x,
      );
      best = run(
        reseat(mid.r.v, mid.r.ctx, 0),
        mid.r.ctx,
        C2,
        freeOf(false),
        200,
      );
      // samples sorted by t: index 0 is the widest; an end sample inside reaches the bound
      const lo =
        !ins.length || ins[ins.length - 1] === vi[vi.length - 1]
          ? fmin
          : fovT(prof[ins[ins.length - 1]].t);
      const hi = !ins.length || ins[0] === vi[0] ? fmax : fovT(prof[ins[0]].t);
      fovRange = [
        Math.max(fmin, Math.min(lo, hi)),
        Math.min(fmax, Math.max(lo, hi)),
      ];
      fovNote = `field of view not fixed by these marks: state scene lines (floor tiles both ways), an edge along an axis, or a field of view. Answer given at the range's middle, ${Math.round(fovOfF(Math.exp(logFOf(m, 0)), H) * 10) / 10} deg; ${Math.round(fovRange[0] * 10) / 10} to ${Math.round(fovRange[1] * 10) / 10} deg fit about as well.`;
      freedoms.push({ name: "field of view", fixed: false, by: "nothing" });
    } else {
      // the range: a quadratic in log focal length on each side of the best, from a step of 15 %
      // with everything else settled; it grows by 4 px^2 at the range's ends
      const uB = logFOf(m, tB);
      const step = Math.log(1.15);
      const ends: number[] = [];
      const steps: { r: Run; fov: number }[] = [];
      for (const sgn of [1, -1]) {
        const u = Math.min(
          m.logHi - 1e-6,
          Math.max(m.logLo + 1e-6, uB + sgn * step),
        );
        const r = run(
          reseat(best.v, best.ctx, tOfF(m, Math.exp(u))),
          best.ctx,
          C2,
          freeOf(false),
          150,
        );
        steps.push({ r, fov: fovOfF(Math.exp(u), H) });
        const du = u - uB;
        const a = Math.max(1e-9, r.c - best.c) / Math.max(1e-12, du * du);
        const x = Math.sqrt(4 / a);
        ends.push(Math.abs(du) < 1e-9 ? uB : uB + sgn * x);
      }
      const fA = fovOfF(Math.exp(Math.min(m.logHi, ends[0])), H);
      const fB = fovOfF(Math.exp(Math.max(m.logLo, ends[1])), H);
      // the coarse profile can only widen it (a second low place in the range)
      const insideFovs = prof
        .filter((p) => p.r.c <= cmin + 4)
        .map((p) => fovT(p.t));
      const fb = fovT(tB);
      fovRange = [
        Math.max(fmin, Math.min(fA, fB, fb, ...insideFovs)),
        Math.min(fmax, Math.max(fA, fB, fb, ...insideFovs)),
      ];
      const far = steps.reduce((x, y) => (y.r.c > x.r.c ? y : x));
      freedoms.push({
        name: "field of view",
        fixed: true,
        by: `${byRise(kindsAt(best), kindsAt(far.r))} at ${Math.round(far.fov * 10) / 10} deg`,
      });
      const fBest = fovT(tB);
      if (fBest <= fmin * 1.02 || fBest >= fmax * 0.98)
        fovNote = `the field of view is pressed against the bound (${Math.round(fBest * 10) / 10} deg in ${fmin} to ${fmax}): the marks want a field of view outside it, or one mark or statement is wrong`;
    }
  }
  let s = unpack(best.v, m, best.ctx);
  const rawAt = resid(m, s);
  // turn about x: move everything that is not tied to the subject's axes by 3 deg
  {
    const R = rotX(3 * D2R);
    const t = turn(s, R);
    if (m.ground === "stands" && s.ground) t.ground = s.ground;
    const k0 = kindCost(m, rawAt);
    const k1 = kindCost(m, resid(m, t));
    const rise =
      Object.values(k1).reduce((a, x) => a + x, 0) -
      Object.values(k0).reduce((a, x) => a + x, 0);
    freedoms.push({
      name: "turn about x",
      fixed: rise >= 1,
      by: rise >= 1 ? `${byRise(k0, k1)} at 3 deg` : "nothing",
    });
  }
  freedoms.push({
    name: "picture centre",
    fixed: true,
    by: m.freeShift
      ? "solved (shift free)"
      : "stated: the picture centre is the camera's centre",
  });
  const turnFixed = freedoms.find((f) => f.name === "turn about x")!.fixed;
  // gauge: scale, discrete turns, turn about x, origin
  {
    const sc =
      o.length.m /
      Math.max(1e-12, Math.hypot(...sub(s.pts[lenB], s.pts[lenA])));
    s = {
      ...s,
      B: { ...s.B, P: mul(s.B.P, sc) },
      pts: s.pts.map((p) => mul(p, sc)),
      h: s.h * sc,
    };
  }
  const np = m.pairs.length;
  const hy = (p: V3): V3 => [-p[0], p[1], -p[2]];
  if (s.pts.slice(0, np).reduce((a, p) => a + p[0], 0) < 0) s = turn(s, hy);
  if (m.ground !== "none" && s.ground) {
    // the floor's normal points to the camera's side (the camera is above the floor)
    const ref = m.onGround.length ? m.onGround.map((i) => s.pts[i]) : s.pts;
    const rc: V3 = [0, 0, 0];
    for (const p of ref) for (let k = 0; k < 3; k++) rc[k] += p[k] / ref.length;
    let up = s.ground.up;
    if (dot(up, sub(s.B.P, rc)) < 0) up = mul(up, -1);
    if (up[1] < 0) {
      s = turn(s, (p: V3): V3 => [p[0], -p[1], -p[2]]);
      up = [up[0], -up[1], -up[2]];
    }
    s = { ...s, ground: { ...s.ground!, up } };
    assumed.push("the camera is above the floor");
    if (m.ground === "stands")
      assumed.push(
        "the subject stands on the floor: its y axis is the floor normal",
      );
  } else if (!turnFixed || m.along.length) {
    let ang = 0;
    const zs = m.along.filter((a) => a.axis === 2);
    const ys = m.along.filter((a) => a.axis === 1);
    if (zs.length) {
      const d = sub(s.pts[zs[0].b], s.pts[zs[0].a]);
      ang = Math.atan2(d[1], d[2]);
    } else if (ys.length) {
      const d = sub(s.pts[ys[0].b], s.pts[ys[0].a]);
      ang = Math.atan2(d[1], d[2]) - Math.PI / 2;
    } else if (!turnFixed) {
      const n = s.pts.length;
      let cy = 0;
      let cz = 0;
      for (const p of s.pts) {
        cy += p[1] / n;
        cz += p[2] / n;
      }
      let syy = 0;
      let szz = 0;
      let syz = 0;
      for (const p of s.pts) {
        syy += (p[1] - cy) ** 2;
        szz += (p[2] - cz) ** 2;
        syz += (p[1] - cy) * (p[2] - cz);
      }
      const th = 0.5 * Math.atan2(2 * syz, szz - syy);
      let dz: V3 = [0, Math.sin(th), Math.cos(th)];
      if (dot(dz, sub(s.pts[lenB], s.pts[lenA])) < 0) dz = mul(dz, -1);
      ang = Math.atan2(dz[1], dz[2]);
      assumed.push(
        "the subject's long axis (over the marked points) is level: nothing fixes the turn about x (no floor, no edge along y or z)",
      );
    }
    s = turn(s, rotX(ang));
  }
  {
    let oy = 0;
    let oz = 0;
    if (o.origin) {
      const k = idx(o.origin, "origin");
      oy = s.pts[k][1];
      oz = s.pts[k][2];
    } else {
      for (const p of s.pts) {
        oy += p[1] / s.pts.length;
        oz += p[2] / s.pts.length;
      }
    }
    const off: V3 = [0, oy, oz];
    s = {
      ...s,
      B: { ...s.B, P: sub(s.B.P, off) },
      pts: s.pts.map((p) => sub(p, off)),
      h: s.ground ? s.h - dot(off, s.ground.up) : s.h,
    };
  }
  if (!m.freeShift)
    assumed.push("the picture centre is the camera's centre (no shift)");
  if (s.ground && m.onGround.length) {
    const up = s.ground.up;
    s = {
      ...s,
      h:
        m.onGround.reduce((a, i) => a + dot(s.pts[i], up), 0) /
        m.onGround.length,
    };
  }
  const B = s.B;
  const pts = s.pts;
  // collapse guard: points in front, spread out against the distance
  const n = names.length;
  const ctr: V3 = [0, 0, 0];
  for (const p of pts) for (let k = 0; k < 3; k++) ctr[k] += p[k] / n;
  const dv = sub(B.P, ctr);
  const dist = Math.hypot(dv[0], dv[1], dv[2]);
  const extent = Math.max(...pts.map((p) => Math.hypot(...sub(p, ctr))));
  if (!(extent > 1e-3 * dist))
    throw new Error(
      `symmetry camera: the answer collapsed (all points within ${extent.toExponential(1)} m, ${Math.round(dist)} m away): state scene lines, an edge along an axis, or a field of view`,
    );
  // results per point
  const points: SymPoint[] = names.map((nm, i) => {
    if (i < np) {
      const q = m.pairs[i];
      return {
        name: nm,
        at: pts[i],
        twin: mirrorX(pts[i]),
        residualPx: pairRes(B, pts[i], q.left, q.right),
        kind: "pair",
      };
    }
    const q = m.centre[i - np];
    const p = projectB(B, pts[i]);
    return {
      name: nm,
      at: pts[i],
      residualPx: p ? Math.hypot(p[0] - q.at[0], p[1] - q.at[1]) : Infinity,
      kind: "centre",
    };
  });
  const rs = points.map((p) => p.residualPx).sort((a, b) => a - b);
  const med = rs[Math.floor((rs.length - 1) / 2)];
  const lim = Math.max(3 * med, 4);
  const inconsistent = points
    .filter((p) => !(p.residualPx <= lim))
    .map((p) => p.name);
  const leftNeg = points.filter((p) => p.kind === "pair" && p.at[0] < 0);
  if (leftNeg.length && leftNeg.length < np)
    for (const p of leftNeg)
      if (!inconsistent.includes(p.name)) inconsistent.push(p.name);
  for (const p of points)
    if (dot(sub(p.at, B.P), B.f) <= 0 && !inconsistent.includes(p.name))
      inconsistent.push(p.name);
  // per kind
  const raw = resid(m, s);
  const norms = itemNorms(m, raw);
  const kinds: KindReport[] = [];
  const outliers: string[] = [];
  const r2 = (x: number) => Math.round(x * 100) / 100;
  for (const kind of [
    "pairs",
    "centre",
    "scene",
    "along",
    "on_ground",
    "right_angle",
  ] as Kind[]) {
    const ii = m.items
      .map((it, i) => (it.kind === kind ? i : -1))
      .filter((i) => i >= 0);
    if (!ii.length) continue;
    const w = m.weights[kind];
    // own units: px for marks and lines, metres for along and on_ground, degrees for right angles
    let val: number[];
    let unitName = "px";
    if (kind === "pairs")
      val = ii.map((i) => norms[i] / Math.max(1e-12, w) / Math.SQRT2);
    else if (kind === "along") {
      unitName = "m";
      val = m.along.map((a) => {
        const d = sub(pts[a.b], pts[a.a]);
        return Math.hypot(
          ...[0, 1, 2].filter((k) => k !== a.axis).map((k) => d[k]),
        );
      });
    } else if (kind === "on_ground") {
      unitName = "m";
      const up = s.ground!.up;
      val = m.onGround.map((i) => Math.abs(dot(pts[i], up) - s.h));
    } else if (kind === "right_angle") {
      unitName = "deg";
      val = m.rightRes.map(([a, b]) =>
        Math.abs(90 - angDeg(groupDir(m, s, a), groupDir(m, s, b))),
      );
    } else val = ii.map((i) => norms[i] / Math.max(1e-12, w));
    const rms = Math.sqrt(val.reduce((a, x) => a + x * x, 0) / val.length);
    let wi = 0;
    for (let j = 1; j < val.length; j++) if (val[j] > val[wi]) wi = j;
    kinds.push({
      kind,
      count: ii.length,
      weight: w,
      rms: r2(rms),
      unit: unitName,
      worst: { name: m.items[ii[wi]].name, value: r2(val[wi]) },
    });
    // outliers on the weighted px norms within the kind
    const nk = ii.map((i) => norms[i]);
    const sorted = nk.slice().sort((a, b) => a - b);
    const mk = sorted[Math.floor((sorted.length - 1) / 2)];
    const lk = Math.max(3 * mk, 4);
    if (ii.length >= 3 || kind === "along" || kind === "on_ground")
      ii.forEach((i, j) => {
        if (nk[j] > lk)
          outliers.push(
            `${kind} ${m.items[i].name}: ${r2(val[j])} ${unitName}`,
          );
      });
  }
  const alongM = m.along.map((a) => {
    const d = sub(pts[a.b], pts[a.a]);
    const off2 = [0, 1, 2]
      .filter((k) => k !== a.axis)
      .map((k) => d[k] ** 2)
      .reduce((x, y) => x + y, 0);
    return { what: a.what, m: Math.sqrt(off2) };
  });
  // scene groups through the solved camera
  const sceneOut = m.groups.map((g, gi) => {
    const v = vpOf(B, groupDir(m, s, gi));
    const per = g.g.lines.map((l) => ({
      name: l.name,
      px: Math.abs(lineMissPx(l.p, l.q, v)),
    }));
    const so = per.map((x) => x.px).sort((a, b) => a - b);
    const md = so[Math.floor((so.length - 1) / 2)];
    const finite = Math.abs(v[2]) > 1e-9 * Math.hypot(v[0], v[1]);
    return {
      name: g.g.name,
      is: g.g.is,
      at: finite ? ([v[0] / v[2], v[1] / v[2]] as Px) : null,
      spreadPx: r2(
        Math.sqrt(per.reduce((a, x) => a + x.px * x.px, 0) / per.length),
      ),
      off: per.filter((x) => x.px > Math.max(4, 3 * md)).map((x) => x.name),
    };
  });
  const floor = s.ground
    ? {
        up: s.ground.up,
        tiltDeg: r2(angDeg(s.ground.up, [0, 1, 0])),
        height: m.hAt >= 0 ? s.h : null,
      }
    : null;
  // view numbers from the points' centre
  const dn = mul(dv, 1 / dist);
  const az = Math.atan2(dn[0], dn[2]) / D2R;
  const el = Math.asin(Math.max(-1, Math.min(1, dn[1]))) / D2R;
  const lv = lookAt(mul(B.f, -1), 0);
  const roll = Math.atan2(dot(B.r, lv.u), dot(B.r, lv.r)) / D2R;
  const nObs = 4 * np + 2 * m.centre.length;
  const obs = raw.slice(0, nObs);
  const fov = fovOfF(B.F, H);
  return {
    cost: best.c,
    out: {
      basis: B,
      fov,
      az,
      el,
      roll,
      distance: dist,
      shift: [B.cx - W / 2, B.cy - H / 2],
      points,
      rmsPx: Math.sqrt(sq(obs) / Math.max(1, obs.length)),
      inconsistent,
      outliers,
      alongM,
      fovFixed,
      fovRange,
      fovBounds: [fmin, fmax],
      fovNote,
      kinds,
      freedoms,
      second,
      floor,
      scene: sceneOut,
      twins: [],
      pairsUsed: o.pairs,
      assumed: closed ? [...assumed, ...closed.notes] : assumed,
      ms: 0,
    },
  };
}
