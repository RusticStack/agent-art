// Trace ops for lifting by symmetry: named marks on the picture ("points"), the camera from
// mirrored pairs alone ("camera" without a mesh), and "lift" (pairs, points on a plane, traced
// lines with their twins) through the picture's camera. Results are kept in the trace state as
// named 3D points and lines and written to `<state>-lifted.json` for skins (`lines` + `through`).
import { writeFileSync } from "node:fs";
import type { Basis } from "./campairs.ts";
import type { V3 } from "./camera.ts";
import { DEFAULT_FOV, type Kind } from "./camsolve.ts";
import { sceneClosed, type SceneGroup, type SceneLine } from "./scene.ts";
import {
  liftChecks,
  type PlaneInfo,
  type Sense,
  type WarnLimits,
} from "./liftcheck.ts";
import {
  liftLineOnPlane,
  liftLinePair,
  liftNearLine,
  liftOnPlane,
  liftPair,
  liftSame,
  lookOfBasis,
  planeAt,
  planeFit,
  planeThrough,
  projectB,
  rayOf,
  solveSymmetry,
  SYMMETRY_PLANE,
  type AlongStatement,
  type Plane,
  type Px,
  type SymSolve,
} from "./symmetry.ts";

export class LiftFail extends Error {
  next: string;
  constructor(message: string, next: string) {
    super(message);
    this.next = next;
  }
}

export type LiftedPoint = {
  at: V3;
  twin?: V3;
  residual_px: number;
  from: string;
  /** Lifted from one ray and a stated rule (its twin is hidden): the rule. */
  assumed?: string;
};
export type LiftedLineRec = {
  points: V3[];
  twin: boolean;
  closed: boolean;
  /** Median and worst, px. */
  residual_px: [number, number];
  from: string;
};
export type LiftStore = {
  points: Record<string, LiftedPoint>;
  lines: Record<string, LiftedLineRec>;
  planes: Record<string, Plane>;
  /** Mirrored pairs as marked (camera and lift), for the marks picture. */
  pairs?: Record<string, { left: Px; right: Px }>;
  /**
   * The lift statements by the name they make, per kind, as stated: every lift is made again from
   * the marks and these rules after each lift call and each camera solve (relift).
   */
  rules?: LiftRules;
  /** Stated limits of the lift checks ("warn"), kept for later calls. */
  warn?: WarnLimits;
  /** Facet bodies accepted from the picture's lines (op facets): lifted corner names, edges, view. */
  facets?: Record<
    string,
    {
      corners: string[];
      edges: string[][];
      /** Faces stated outright (from a mirrored copy's graph). */
      faces?: string[][];
      view: { eye: V3; at: V3 };
      /** The corners as the facet graph lifted them (kept apart from the lift statements). */
      at?: Record<string, V3>;
    }
  >;
};

/** What a lift call records for its checks (not stored in the state). */
type Sink = {
  sens: Record<string, Sense>;
  planes: Record<string, PlaneInfo & { plane: Plane }>;
};

/** Lift statements kept by output name, each with the step (px) of its call. */
export type LiftRules = Record<
  "planes" | "pairs" | "lines" | "on_plane" | "hidden" | "chains",
  Record<string, { entry: unknown; step?: number }>
>;

/** A named crop: picture rectangle [x, y, w, h], zoom, and the crop picture's margin (px). */
export type CropRec = {
  rect: [number, number, number, number];
  zoom: number;
  margin: [number, number];
};

/** Scene line groups stated on the picture (op "scene"), used by the camera op. */
export type SceneStore = {
  groups: SceneGroup[];
  right_angle: [string, string][];
};

export type LiftState = {
  width: number;
  height: number;
  points?: Record<string, Px>;
  /** The part each mark belongs to (stated with "part", or the crop it was marked in). */
  markPart?: Record<string, string>;
  lifted?: LiftStore;
  crops?: Record<string, CropRec>;
  scene?: SceneStore;
  /** The last mark candidates (op "suggest"), for marks stated by number. */
  suggested?: {
    corners: { n: number; at: Px }[];
    edges: { n: number; a: Px; b: Px }[];
  };
};

/** A traced line of the picture by name: accepted outline points (px), dense. */
export type OutlineOf = (name: string) => { pts: Px[]; closed: boolean } | null;

type Reply = Record<string, unknown>;

const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const m3 = (p: V3) => p.map(r3) as V3;

function store(st: LiftState): LiftStore {
  st.lifted ??= { points: {}, lines: {}, planes: {} };
  return st.lifted;
}

function markOf(
  st: LiftState,
  v: unknown,
  what: string,
): { at: Px; name: string } {
  if (typeof v === "string") {
    const p = st.points?.[v];
    if (!p)
      throw new LiftFail(
        `${what}: no point "${v}" marked on this picture`,
        `{"op":"points","points":{"${v}":[x,y]}} first, or give [x,y]${st.points ? `; marked: ${Object.keys(st.points).slice(0, 20).join(", ")}` : ""}`,
      );
    return { at: p, name: v };
  }
  if (
    Array.isArray(v) &&
    v.length === 2 &&
    v.every((x) => typeof x === "number" && Number.isFinite(x))
  )
    return { at: [v[0], v[1]], name: `[${v[0]},${v[1]}]` };
  throw new LiftFail(
    `${what} must be a marked point's name or [x,y]`,
    '"left":"pod_tip_l" or "left":[412,300]',
  );
}

/** Crop picture pixels (margin included) to picture pixels; refused outside the crop. */
function fromCrop(crop: CropRec, at: Px, what: string, name: string): Px {
  const p: Px = [
    r1(crop.rect[0] + (at[0] - crop.margin[0]) / crop.zoom),
    r1(crop.rect[1] + (at[1] - crop.margin[1]) / crop.zoom),
  ];
  if (
    p[0] < crop.rect[0] - 1 ||
    p[1] < crop.rect[1] - 1 ||
    p[0] > crop.rect[0] + crop.rect[2] + 1 ||
    p[1] > crop.rect[1] + crop.rect[3] + 1
  )
    throw new LiftFail(
      `${what} lies outside crop "${name}"`,
      `give the position in the crop picture's own pixels (0..${Math.round(crop.rect[2] * crop.zoom + crop.margin[0])} x 0..${Math.round(crop.rect[3] * crop.zoom + crop.margin[1])})`,
    );
  return p;
}

function inPicture(st: LiftState, at: Px, what: string): void {
  if (at[0] < 0 || at[1] < 0 || at[0] > st.width || at[1] > st.height)
    throw new LiftFail(
      `${what} [${at.join(", ")}] is outside the picture (${st.width} x ${st.height} px)`,
      'read points off a crop\'s grid labels (picture pixels), or give "in":"<crop name>" with crop pixels',
    );
}

function cropOf(st: LiftState, v: unknown): CropRec | null {
  if (v === undefined) return null;
  const c = st.crops?.[String(v)];
  if (!c)
    throw new LiftFail(
      `no crop named "${String(v)}" on this picture`,
      `{"op":"crop","name":"${String(v)}","rect":[x,y,w,h]} first${st.crops ? `; crops: ${Object.keys(st.crops).join(", ")}` : ""}`,
    );
  return c;
}

const SCENE_SHAPE =
  '{"op":"scene","parallel":[{"name":"tiles_a","is":"ground.a","lines":[[[x,y],[x,y]],[[x,y],[x,y]]]},{"name":"tiles_b","is":"ground.b","lines":[...]}],"right_angle":[["ground.a","ground.b"]]}';

/**
 * Scene groups from a call: `parallel: [{name, is, lines: [[p, q], ...], in?}]`; p and q are
 * [x,y] (picture px, or crop px with `in`) or marked point names. Groups are added to (and
 * replace same names in) the stored ones.
 */
function sceneOfCall(st: LiftState, call: Record<string, unknown>): SceneStore {
  const prev = st.scene ?? { groups: [], right_angle: [] };
  const raw = call.parallel;
  if (raw !== undefined && !Array.isArray(raw))
    throw new LiftFail("parallel must be a list of line groups", SCENE_SHAPE);
  const groups = prev.groups.slice();
  for (const [gi, g0] of ((raw ?? []) as unknown[]).entries()) {
    const g = g0 as {
      name?: unknown;
      is?: unknown;
      lines?: unknown;
      in?: unknown;
    };
    const is =
      typeof g.is === "string"
        ? g.is
        : typeof g.name === "string"
          ? g.name
          : "";
    const name = typeof g.name === "string" ? g.name : is;
    if (!name)
      throw new LiftFail(
        `parallel[${gi}] needs "is" ("ground.a", "ground.b", "up", "x", "y", "z" or a free name) or "name"`,
        SCENE_SHAPE,
      );
    if (!Array.isArray(g.lines) || g.lines.length < 2)
      throw new LiftFail(
        `parallel[${gi}] ("${name}") needs 2 or more lines, each two points [[x,y],[x,y]]`,
        SCENE_SHAPE,
      );
    const crop = cropOf(st, g.in ?? call.in);
    const pt = (v: unknown, what: string): Px => {
      const a = markOf(st, v, what).at;
      const p =
        crop && Array.isArray(v)
          ? fromCrop(crop, a, what, String(g.in ?? call.in))
          : a;
      inPicture(st, p, what);
      return p;
    };
    const lines: SceneLine[] = (g.lines as unknown[]).map((l, i) => {
      const what = `parallel[${gi}].lines[${i}]`;
      if (!Array.isArray(l) || l.length !== 2)
        throw new LiftFail(
          `${what} must be two points [[x,y],[x,y]]`,
          SCENE_SHAPE,
        );
      const p = pt(l[0], `${what}[0]`);
      const q = pt(l[1], `${what}[1]`);
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 10)
        throw new LiftFail(
          `${what} is under 10 px long`,
          "mark two points far apart on the same straight edge",
        );
      return { name: `${name}.${i + 1}`, p, q };
    });
    const k = groups.findIndex((x) => x.name === name);
    const rec: SceneGroup = { name, is, lines };
    if (k >= 0) groups[k] = rec;
    else groups.push(rec);
  }
  for (const [k, v] of Object.entries(
    (call.remove_parallel ?? {}) as Record<string, unknown>,
  ))
    if (v) {
      const i = groups.findIndex((x) => x.name === k);
      if (i >= 0) groups.splice(i, 1);
    }
  let right = prev.right_angle;
  if (call.right_angle !== undefined) {
    if (
      !Array.isArray(call.right_angle) ||
      !call.right_angle.every(
        (p) =>
          Array.isArray(p) &&
          p.length === 2 &&
          p.every((x) => typeof x === "string"),
      )
    )
      throw new LiftFail(
        "right_angle is a list of group pairs",
        '"right_angle":[["ground.a","ground.b"]]',
      );
    right = call.right_angle as [string, string][];
  }
  for (const [a, b] of right)
    for (const n of [a, b])
      if (!groups.some((g) => g.name === n || g.is === n))
        throw new LiftFail(
          `right_angle names "${n}", no such group`,
          `groups: ${groups.map((g) => `${g.name} (${g.is})`).join(", ") || "none"}`,
        );
  return { groups, right_angle: right };
}

const fmtPx = (p: Px | null) =>
  p ? `[${Math.round(p[0])}, ${Math.round(p[1])}]` : "at infinity";

/**
 * {"op":"scene","parallel":[{name, is, lines}],"right_angle":[[a, b]]}: vanishing points, horizon,
 * focal length and field of view from the scene lines alone; stored for the camera op.
 */
export function sceneOp(st: LiftState, call: Record<string, unknown>): Reply {
  const sc = sceneOfCall(st, call);
  if (!sc.groups.length)
    throw new LiftFail("no scene line groups yet", SCENE_SHAPE);
  st.scene = sc;
  const R = sceneClosed(sc.groups, sc.right_angle, st.width, st.height);
  const groups = R.groups.map(
    (g) =>
      `${g.name} (${g.is}): ${g.lines.length} lines meet at ${fmtPx(g.vp.at)}, spread ${r1(g.vp.spreadPx)} px${g.vp.off.length ? `; not meeting it: ${g.vp.off.map((n) => `${n} ${r1(g.vp.perLine.find((x) => x.name === n)!.px)} px`).join(", ")}` : ""}`,
  );
  const focal = R.focal.map((f) =>
    f.F !== null
      ? `${f.pair.join(" x ")}: focal ${Math.round(f.F)} px, fov ${r1(f.fov!)} deg`
      : `${f.pair.join(" x ")}: ${f.why}`,
  );
  return {
    ok: true,
    ...(R.fov !== null
      ? {
          fov_deg: r1(R.fov),
          ...(R.fovSpread !== null
            ? { fov_agreement_deg: r1(R.fovSpread) }
            : {}),
          focal_px: Math.round(R.F!),
        }
      : {}),
    groups,
    right_angles: focal,
    ...(R.horizon
      ? {
          horizon: `tilt ${r1(R.horizon.tiltDeg)} deg (+ = right end lower), at y ${Math.round(R.horizon.yAtCentre)} px over the picture centre`,
          camera: `looks ${R.lookDownDeg! >= 0 ? "down" : "up"} ${r1(Math.abs(R.lookDownDeg!))} deg, roll ${r1(R.rollDeg!)} deg against the floor (up from ${R.upFrom})`,
        }
      : {}),
    ...(R.upCheckDeg !== null ? { up_check_deg: r1(R.upCheckDeg) } : {}),
    ...(R.notes.length ? { notes: R.notes } : {}),
    next: '{"op":"camera","mirror":[...],"centre":[...],"stands_on":"ground","length":{...}} uses these groups (give "scene":false to leave them out)',
  };
}

/** {"op":"points","points":{"name":[x,y],...}}: name marks on the picture (replaces same names). */
export function pointsOp(st: LiftState, call: Record<string, unknown>): Reply {
  const raw = call.points;
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new LiftFail(
      "points must be an object of names and [x,y]",
      '{"op":"points","points":{"nose_tip":[412,388],"pod_front_l":[600,300]}}',
    );
  st.points ??= {};
  const added: string[] = [];
  const part =
    typeof call.part === "string"
      ? call.part
      : call.in !== undefined
        ? String(call.in)
        : null;
  let crop: CropRec | null = null;
  if (call.in !== undefined) {
    crop = st.crops?.[String(call.in)] ?? null;
    if (!crop)
      throw new LiftFail(
        `no crop named "${String(call.in)}" on this picture`,
        `{"op":"crop","name":"${String(call.in)}","rect":[x,y,w,h]} first${st.crops ? `; crops: ${Object.keys(st.crops).join(", ")}` : ""}`,
      );
  }
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null) {
      delete st.points[k];
      if (st.markPart) delete st.markPart[k];
      continue;
    }
    let at: Px;
    let note = "";
    const o = v as { corner?: unknown; edge?: unknown; end?: unknown };
    if (
      o &&
      typeof o === "object" &&
      !Array.isArray(o) &&
      (o.corner !== undefined || o.edge !== undefined)
    ) {
      // a candidate by its number (op "suggest")
      const S = st.suggested;
      if (!S)
        throw new LiftFail(
          `points.${k}: no candidates yet`,
          '{"op":"suggest","rect":[x,y,w,h]} first, then {"corner":12} or {"edge":7,"end":"a"}',
        );
      if (o.corner !== undefined) {
        const c = S.corners.find((q) => q.n === Number(o.corner));
        if (!c)
          throw new LiftFail(
            `points.${k}: no corner ${String(o.corner)} (1 to ${S.corners.length})`,
            "a number from the suggest picture",
          );
        at = c.at;
      } else {
        const e = S.edges.find((q) => q.n === Number(o.edge));
        if (!e || (o.end !== "a" && o.end !== "b"))
          throw new LiftFail(
            `points.${k}: edge ${String(o.edge)} with "end":"a" or "b" (edges 1 to ${S.edges.length})`,
            '{"edge":7,"end":"a"}',
          );
        at = o.end === "a" ? e.a : e.b;
      }
    } else {
      at = markOf(st, v, `points.${k}`).at;
      if (crop && Array.isArray(v))
        at = fromCrop(crop, at, `points.${k}`, String(call.in));
      if (call.snap !== undefined && call.snap !== false && Array.isArray(v)) {
        // a typed point moves to the nearest candidate corner within the radius
        const radius = typeof call.snap === "number" ? call.snap : 4;
        const near = (st.suggested?.corners ?? [])
          .map((c) => ({ c, d: Math.hypot(c.at[0] - at[0], c.at[1] - at[1]) }))
          .sort((a, b) => a.d - b.d)[0];
        if (near && near.d <= radius) {
          at = near.c.at;
          note = ` snapped ${Math.round(near.d * 10) / 10} px to corner ${near.c.n}`;
        } else
          note = ` not snapped: no corner within ${radius} px${st.suggested ? "" : " (no suggest yet)"}`;
      }
    }
    inPicture(st, at, `points.${k}`);
    st.points[k] = at;
    if (part) (st.markPart ??= {})[k] = part;
    added.push(
      crop || note || (o && typeof o === "object" && !Array.isArray(o))
        ? `${k} [${at.join(", ")}]${note}`
        : k,
    );
  }
  return {
    ok: true,
    marked: Object.keys(st.points).length,
    added,
    ...(part ? { part } : {}),
    next: '{"op":"camera","mirror":[{"left":"a_l","right":"a_r"},...],"centre":["nose_tip"],"along":[...],"length":{...}} or {"op":"lift",...} once the picture has a camera',
  };
}

function planeOf(
  st: LiftState,
  v: unknown,
  extra: Record<string, unknown>,
  what: string,
  notes?: string[],
  sink?: Sink,
): Plane {
  if (v === undefined || v === "symmetry") return SYMMETRY_PLANE;
  const L = store(st);
  if (typeof v === "string") {
    const named = L.planes[v];
    if (named) return named;
    const def = extra[v];
    if (def !== undefined)
      return planeOf(st, def, {}, `planes.${v}`, notes, sink);
    throw new LiftFail(
      `${what}: no plane "${v}"`,
      `"plane":"symmetry", {"point":[x,y,z],"normal":[x,y,z]}, {"through":["a","b","c"]} (lifted points), or "planes":{"${v}":{...}}`,
    );
  }
  const o = v as {
    point?: V3 | string;
    normal?: V3;
    through?: string[] | string;
    parallel_to?: unknown;
    tolerance?: number;
  };
  const lifted = (n: string): V3 => {
    const p = L.points[n];
    if (!p)
      throw new LiftFail(
        `${what}: no lifted point "${n}"`,
        `lift it first; lifted: ${Object.keys(L.points).slice(0, 30).join(", ")}`,
      );
    return p.at;
  };
  if (
    o &&
    (Array.isArray(o.point) || typeof o.point === "string") &&
    Array.isArray(o.normal)
  ) {
    const n = o.normal;
    const l = Math.hypot(n[0], n[1], n[2]);
    if (!(l > 0))
      throw new LiftFail(`${what}: the normal is zero`, '"normal":[0,1,0]');
    // the point: coordinates or a lifted point's name
    const at = typeof o.point === "string" ? lifted(o.point) : o.point!;
    return { point: at, normal: [n[0] / l, n[1] / l, n[2] / l] };
  }
  // a plane through a lifted line and level along an axis ("through the spine, level across")
  const tl = (v as { through_line?: unknown; level?: unknown }).through_line;
  if (o && tl !== undefined) {
    const lv = (v as { level?: unknown }).level;
    const axis: V3 | null =
      lv === "x"
        ? [1, 0, 0]
        : lv === "y"
          ? [0, 1, 0]
          : lv === "z"
            ? [0, 0, 1]
            : null;
    if (!axis)
      throw new LiftFail(
        `${what}: through_line needs "level":"x", "y" or "z" (the axis the plane runs along)`,
        '{"through_line":"spine","level":"x"}',
      );
    let a: V3;
    let b: V3;
    if (Array.isArray(tl) && tl.length === 2) {
      a = lifted(String(tl[0]));
      b = lifted(String(tl[1]));
    } else {
      const ln = L.lines[String(tl)];
      if (!ln || ln.points.length < 2)
        throw new LiftFail(
          `${what}: no lifted line "${String(tl)}"`,
          `"through_line":"<lifted line>" or ["<lifted point>","<lifted point>"]; lifted lines: ${Object.keys(L.lines).slice(0, 20).join(", ") || "none"}`,
        );
      a = ln.points[0];
      b = ln.points[ln.points.length - 1];
    }
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const n: V3 = [
      d[1] * axis[2] - d[2] * axis[1],
      d[2] * axis[0] - d[0] * axis[2],
      d[0] * axis[1] - d[1] * axis[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]);
    const dl = Math.hypot(d[0], d[1], d[2]);
    if (!(l > 1e-6 * Math.max(dl, 1e-9)) || !(dl > 1e-9))
      throw new LiftFail(
        `${what}: the line runs along ${String(lv)}, so a plane level along ${String(lv)} through it is not one plane`,
        "give a plane through three lifted points, or level along another axis",
      );
    const N: V3 = [n[0] / l, n[1] / l, n[2] / l];
    if (N[1] < 0 || (N[1] === 0 && N[2] < 0)) N.forEach((x, i) => (N[i] = -x));
    notes?.push(
      `${what}: plane through ${Array.isArray(tl) ? tl.join(" to ") : String(tl)}, level along ${String(lv)}: normal [${N.map(r3).join(", ")}]`,
    );
    return { point: a, normal: N };
  }
  if (o && o.parallel_to !== undefined && typeof o.through === "string") {
    const pr = o.parallel_to;
    const normal: V3 =
      pr === "ground"
        ? [0, 1, 0]
        : pr === "symmetry"
          ? [1, 0, 0]
          : planeOf(st, pr, extra, `${what}.parallel_to`).normal;
    return planeAt(normal, lifted(o.through));
  }
  if (o && Array.isArray(o.through) && o.through.length >= 3) {
    let names = o.through.slice();
    let pts = names.map(lifted);
    const keep = (p: Plane): Plane => {
      if (sink && what.startsWith("planes."))
        sink.planes[what.slice(7)] = { names, pts, plane: p };
      return p;
    };
    if (pts.length === 3) return keep(planeThrough(pts[0], pts[1], pts[2]));
    const tol = o.tolerance ?? 0.05;
    const fit = () => {
      const f = planeFit(pts);
      const worst = f.residual.reduce(
        (a, r, i) => (Math.abs(r) > Math.abs(f.residual[a]) ? i : a),
        0,
      );
      const res = names.map(
        (n, i) =>
          `${n} ${r3(f.residual[i]) >= 0 ? "+" : ""}${r3(f.residual[i])}`,
      );
      return { f, worst, res };
    };
    let r = fit();
    let dropped = "";
    // one point off the rest (a bad mark): dropped and named, the plane through the others
    // (from 5 points: 4 left still test the plane; with 4, any 3 fit and none can be told bad)
    if (Math.abs(r.f.residual[r.worst]) > tol && pts.length >= 5) {
      // the point whose removal leaves the best plane
      let best = -1;
      let bestWorst = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const rest = pts.filter((_, j) => j !== i);
        const g =
          rest.length === 3
            ? 0
            : Math.max(...planeFit(rest).residual.map(Math.abs));
        if (g < bestWorst) {
          bestWorst = g;
          best = i;
        }
      }
      if (bestWorst <= tol) {
        const off = planeFit(pts.filter((_, j) => j !== best));
        const p = pts[best];
        const d = Math.abs(
          (p[0] - off.point[0]) * off.normal[0] +
            (p[1] - off.point[1]) * off.normal[1] +
            (p[2] - off.point[2]) * off.normal[2],
        );
        dropped = `${names[best]} dropped: ${r3(d)} m off the plane of the others (tolerance ${tol} m)`;
        names = names.filter((_, j) => j !== best);
        pts = pts.filter((_, j) => j !== best);
        if (pts.length === 3) {
          notes?.push(`${what}: ${dropped}; plane through the other 3`);
          return keep(planeThrough(pts[0], pts[1], pts[2]));
        }
        r = fit();
      }
    }
    notes?.push(
      `${what}: plane through ${pts.length} points, residual per point (m): ${r.res.join(", ")}${dropped ? `; ${dropped}` : ""}`,
    );
    if (Math.abs(r.f.residual[r.worst]) > tol)
      throw new LiftFail(
        `${what}: the points are not on one plane: ${names[r.worst]} is ${r3(Math.abs(r.f.residual[r.worst]))} m off (tolerance ${tol} m), and no single point left out fixes it; per point (m): ${r.res.join(", ")}`,
        `leave ${names[r.worst]} out, mark it again, or give "tolerance":${r3(Math.abs(r.f.residual[r.worst]) * 1.2)} if that is meant`,
      );
    return keep({ point: r.f.point, normal: r.f.normal });
  }
  throw new LiftFail(
    `${what}: a plane is "symmetry", "ground", a name, {"point","normal"}, {"through":[3 or more lifted points],"tolerance":m} or {"parallel_to":"ground"|"symmetry"|"<plane>","through":"<lifted point>"} or {"through_line":"<lifted line>"|["a","b"],"level":"x"|"y"|"z"}`,
    '"plane":{"through":["wing_root_front","wing_root_rear","wing_tip","wing_tip_rear"]}',
  );
}

function lineOf(
  outlineOf: OutlineOf,
  v: unknown,
  what: string,
): { pts: Px[]; closed: boolean; name: string } {
  if (typeof v === "string") {
    const o = outlineOf(v);
    if (!o)
      throw new LiftFail(
        `${what}: no accepted outline "${v}"`,
        `trace it first ({"op":"shape",...,"closed":false} then accept), or give the points [[x,y],...]`,
      );
    return { ...o, name: v };
  }
  if (Array.isArray(v) && v.length >= 2)
    return {
      pts: v.map((p, i) => {
        if (!Array.isArray(p) || p.length !== 2)
          throw new LiftFail(
            `${what}[${i}] must be [x,y]`,
            "[[x,y],[x,y],...]",
          );
        return [Number(p[0]), Number(p[1])] as Px;
      }),
      closed: false,
      name: "points",
    };
  throw new LiftFail(
    `${what} must be an accepted outline's name or [[x,y],...]`,
    '"left":"chine_l"',
  );
}

/**
 * The point with two stated coordinates (axes ks) nearest the ray through p: the line of those two
 * coordinates, free along the third axis, at its closest approach to the ray. Null when parallel.
 */
function sameTwo(
  B: Basis,
  p: Px,
  want: Partial<Record<0 | 1 | 2, number>>,
  ks: (0 | 1 | 2)[],
): V3 | null {
  const f = ([0, 1, 2] as const).find((k) => !ks.includes(k))!;
  const ray = rayOf(B, p);
  const P0: V3 = [0, 0, 0];
  P0[ks[0]] = want[ks[0]]!;
  P0[ks[1]] = want[ks[1]]!;
  const w0: V3 = [B.P[0] - P0[0], B.P[1] - P0[1], B.P[2] - P0[2]];
  const bb = ray[f];
  const aa = ray[0] ** 2 + ray[1] ** 2 + ray[2] ** 2;
  const dd = ray[0] * w0[0] + ray[1] * w0[1] + ray[2] * w0[2];
  const ee = w0[f];
  const den = aa - bb * bb;
  if (den < 1e-12) return null;
  const cand: V3 = [P0[0], P0[1], P0[2]];
  cand[f] = (aa * ee - bb * dd) / den;
  return cand;
}

const median = (v: number[]) => {
  if (!v.length) return 0;
  const s = v.slice().sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};

/** One lift call's statements applied to the store (no file, no reply). */
function liftCall(
  st: LiftState,
  call: Record<string, unknown>,
  B: Basis,
  outlineOf: OutlineOf,
  sink?: Sink,
): {
  out: string[];
  bad: string[];
  assumedOut: string[];
  notes: string[];
} {
  const L = store(st);
  const extra = (call.planes ?? {}) as Record<string, unknown>;
  const notes: string[] = [];
  for (const [k, v] of Object.entries(extra))
    if (
      typeof v === "object" &&
      v &&
      !("through" in v) &&
      !("through_line" in v)
    )
      L.planes[k] = planeOf(st, v, {}, `planes.${k}`, notes, sink);
  const out: string[] = [];
  const bad: string[] = [];
  const res: number[] = [];
  const assumedOut: string[] = [];
  const step = call.step !== undefined ? Number(call.step) : 6;
  for (const [i, raw] of ((call.pairs ?? []) as unknown[]).entries()) {
    const p = raw as { left?: unknown; right?: unknown; name?: string };
    const a = markOf(st, p.left, `pairs[${i}].left`);
    const b = markOf(st, p.right, `pairs[${i}].right`);
    const name = p.name ?? a.name;
    L.pairs ??= {};
    L.pairs[name] = { left: a.at, right: b.at };
    const x = liftPair(B, a.at, b.at);
    if (x.behind) {
      bad.push(
        `${name}: behind the camera (left and right swapped, or not twins)`,
      );
      continue;
    }
    L.points[name] = {
      at: x.at,
      twin: [-x.at[0], x.at[1], x.at[2]],
      residual_px: r1(x.residualPx),
      from: `pair ${a.name} / ${b.name}`,
    };
    res.push(x.residualPx);
    if (sink)
      sink.sens[name] = {
        marks: [a.at, b.at],
        again: (m) => {
          const y = liftPair(B, m[0], m[1]);
          return y.behind ? null : y.at;
        },
        kind: "pair",
      };
    out.push(
      `${name}: [${m3(x.at).join(", ")}] m, residual ${r1(x.residualPx)} px`,
    );
    if (x.at[0] < 0)
      bad.push(
        `${name}: the left point lies at x < 0: left and right swapped?`,
      );
  }
  // the planes named "through" lifted points, now that pairs are lifted
  for (const [k, v] of Object.entries(extra))
    if (typeof v === "object" && v && ("through" in v || "through_line" in v))
      L.planes[k] = planeOf(st, v, {}, `planes.${k}`, notes, sink);
  for (const [i, raw] of ((call.on_plane ?? []) as unknown[]).entries()) {
    const q = raw as {
      point?: unknown;
      line?: unknown;
      plane?: unknown;
      name?: string;
    };
    const plane = planeOf(
      st,
      q.plane,
      extra,
      `on_plane[${i}].plane`,
      notes,
      sink,
    );
    if (q.point !== undefined) {
      const a = markOf(st, q.point, `on_plane[${i}].point`);
      const X = liftOnPlane(B, a.at, plane);
      const name = q.name ?? a.name;
      if (!X) {
        bad.push(
          `${name}: its ray misses the plane (behind the camera or parallel)`,
        );
        continue;
      }
      const rule = `on plane ${typeof q.plane === "string" ? q.plane : q.plane === undefined ? "symmetry" : "stated"}`;
      if (sink)
        sink.sens[name] = {
          marks: [a.at],
          again: (m) => liftOnPlane(B, m[0], plane),
          kind: plane === SYMMETRY_PLANE ? "symmetry" : "plane",
          plane,
          ...(typeof q.plane === "string" ? { planeName: q.plane } : {}),
        };
      L.points[name] = {
        at: X,
        residual_px: 0,
        from: `point ${a.name} on a plane`,
        ...(plane === SYMMETRY_PLANE ? {} : { assumed: rule }),
      };
      if (plane !== SYMMETRY_PLANE) assumedOut.push(`${name}: ${rule}`);
      out.push(`${name}: [${m3(X).join(", ")}] m (on a plane)`);
    } else {
      const ln = lineOf(outlineOf, q.line, `on_plane[${i}].line`);
      const name = q.name ?? ln.name;
      const r = liftLineOnPlane(B, ln.pts, plane, { step, closed: ln.closed });
      L.lines[name] = {
        points: r.points,
        twin: plane !== SYMMETRY_PLANE && Math.abs(plane.normal[0]) < 0.999,
        closed: ln.closed,
        residual_px: [0, 0],
        from: `line ${ln.name} on a plane`,
      };
      out.push(
        `${name}: ${r.points.length} points on a plane${r.unmatched ? `, ${r.unmatched} missed it` : ""}, ${lineSpan(r.points)}`,
      );
    }
  }
  // hidden twins: one ray and one stated rule each (on a plane, on a lifted line, same x/y/z)
  for (const [i, raw] of ((call.hidden ?? []) as unknown[]).entries()) {
    const q = raw as {
      point?: unknown;
      name?: string;
      plane?: unknown;
      on_line?: unknown;
      same?: Record<string, unknown>;
    };
    const a = markOf(st, q.point, `hidden[${i}].point`);
    const name = q.name ?? a.name;
    let X: V3 | null = null;
    let rule: string;
    let missM = 0;
    let sense: Sense | null = null;
    if (q.plane !== undefined) {
      const plane = planeOf(
        st,
        q.plane,
        extra,
        `hidden[${i}].plane`,
        notes,
        sink,
      );
      X = liftOnPlane(B, a.at, plane);
      rule = `on plane ${typeof q.plane === "string" ? q.plane : "stated"}`;
      sense = {
        marks: [a.at],
        again: (m) => liftOnPlane(B, m[0], plane),
        kind: plane === SYMMETRY_PLANE ? "symmetry" : "plane",
        plane,
        ...(typeof q.plane === "string" ? { planeName: q.plane } : {}),
      };
    } else if (q.on_line !== undefined) {
      let line: V3[] | null = null;
      if (typeof q.on_line === "string")
        line = L.lines[q.on_line]?.points ?? null;
      else if (
        Array.isArray(q.on_line) &&
        q.on_line.length >= 2 &&
        q.on_line.every((n) => typeof n === "string")
      )
        line = (q.on_line as string[]).map((n) => {
          const p = L.points[n];
          if (!p)
            throw new LiftFail(
              `hidden[${i}].on_line: no lifted point "${n}"`,
              `lifted: ${Object.keys(L.points).slice(0, 30).join(", ")}`,
            );
          return p.at;
        });
      if (!line)
        throw new LiftFail(
          `hidden[${i}].on_line must be a lifted line's name or a list of lifted point names`,
          `"on_line":"chine" or "on_line":["pod_front","pod_rear"]; lines: ${Object.keys(L.lines).join(", ") || "none"}`,
        );
      const r = liftNearLine(B, a.at, line);
      const ln = line;
      sense = {
        marks: [a.at],
        again: (m) => liftNearLine(B, m[0], ln)?.at ?? null,
        kind: "line",
      };
      X = r?.at ?? null;
      missM = r?.missM ?? 0;
      rule = `on line ${typeof q.on_line === "string" ? q.on_line : (q.on_line as string[]).join("-")}`;
    } else if (q.same && typeof q.same === "object") {
      const want: Partial<Record<0 | 1 | 2, number>> = {};
      const parts: string[] = [];
      for (const [ax, ref] of Object.entries(q.same)) {
        const k = ["x", "y", "z"].indexOf(ax);
        if (k < 0)
          throw new LiftFail(
            `hidden[${i}].same: axis "${ax}" is not x, y or z`,
            '"same":{"y":"pod_top_front"}',
          );
        let v: number;
        if (typeof ref === "number") v = ref;
        else {
          const p = L.points[String(ref)];
          if (!p)
            throw new LiftFail(
              `hidden[${i}].same.${ax}: no lifted point "${String(ref)}"`,
              `lifted: ${Object.keys(L.points).slice(0, 30).join(", ")}`,
            );
          v = p.at[k];
        }
        // x is taken on the asset's left (+x), where lifted points lie
        want[k as 0 | 1 | 2] = k === 0 ? Math.abs(v) : v;
        parts.push(`${ax} of ${String(ref)}`);
      }
      if (!parts.length)
        throw new LiftFail(
          `hidden[${i}].same names no axis`,
          '"same":{"y":"pod_top_front"}',
        );
      rule = `same ${parts.join(", ")}`;
      const ks = Object.keys(want).map(Number) as (0 | 1 | 2)[];
      if (ks.length === 2) {
        // two coordinates exactly (a station and a height), the third from the ray: the point of
        // the line of those two coordinates nearest the ray, refused when the ray misses it
        const cand = sameTwo(B, a.at, want, ks);
        sense = {
          marks: [a.at],
          again: (m) => sameTwo(B, m[0], want, ks),
          kind: "same",
        };
        if (!cand) X = null;
        else {
          const q = projectB(B, cand);
          const tol =
            Number(q && (raw as { tolerance_px?: number }).tolerance_px) || 3;
          const miss = q
            ? Math.hypot(q[0] - a.at[0], q[1] - a.at[1])
            : Infinity;
          if (miss > tol)
            throw new LiftFail(
              `hidden[${i}] ${name}: the two same rules disagree with the mark: the point at ${parts.join(" and ")} nearest its ray is ${r1(miss)} px from the mark (tolerance ${tol} px)`,
              `state one axis only ("same":{"${["x", "y", "z"][ks[0]]}":"..."}), mark ${a.name} again, or give "tolerance_px":${Math.ceil(miss)}`,
            );
          X = cand;
          rule += ` (exact, ${r1(miss)} px from the mark)`;
        }
      } else {
        const r = liftSame(B, a.at, want);
        sense = {
          marks: [a.at],
          again: (m) => liftSame(B, m[0], want)?.at ?? null,
          kind: "same",
        };
        X = r?.at ?? null;
        missM = r?.missM ?? 0;
      }
    } else
      throw new LiftFail(
        `hidden[${i}] needs one rule: "plane", "on_line" or "same"`,
        '{"point":"pod_rear_low","plane":"pod_side"} or {"point":"fin_tip","on_line":"fin_edge"} or {"point":"pod_low","same":{"y":"pod_low_front"}}',
      );
    if (!X) {
      bad.push(`${name}: its ray does not meet the rule (${rule})`);
      continue;
    }
    L.points[name] = {
      at: X,
      residual_px: 0,
      from: `point ${a.name}, twin hidden`,
      assumed: rule,
    };
    if (sink && sense) sink.sens[name] = sense;
    assumedOut.push(
      `${name}: ${rule}${missM > 1e-3 ? `, misses by ${r3(missM)} m` : ""}`,
    );
    out.push(`${name}: [${m3(X).join(", ")}] m (assumed: ${rule})`);
    if (X[0] < -1e-3)
      bad.push(
        `${name}: lies at x ${r3(X[0])} m (the asset's right): mark the left-side point, or check the rule`,
      );
  }
  // chains: lines through lifted points, in order (for skins and for the look at the lifted model)
  const chains = call.chains as Record<string, unknown> | undefined;
  if (chains !== undefined) {
    if (!chains || typeof chains !== "object" || Array.isArray(chains))
      throw new LiftFail(
        "chains must be an object of line names and lifted point names",
        '"chains":{"pod_top":["pod_top_rear","pod_top_mid","pod_top_front"]}',
      );
    for (const [name, raw] of Object.entries(chains)) {
      const closed =
        Array.isArray(raw) && raw.length > 2 && raw[raw.length - 1] === raw[0];
      const names = (Array.isArray(raw) ? raw : []) as unknown[];
      if (names.length < 2 || !names.every((n) => typeof n === "string"))
        throw new LiftFail(
          `chains.${name} must list 2 or more lifted point names`,
          `"chains":{"${name}":["a","b","c"]} (repeat the first name at the end for a closed outline)`,
        );
      const pts = (closed ? names.slice(0, -1) : names).map((n) => {
        const p = L.points[n as string];
        if (!p)
          throw new LiftFail(
            `chains.${name}: no lifted point "${String(n)}"`,
            `lifted: ${Object.keys(L.points).slice(0, 40).join(", ")}`,
          );
        return p.at;
      });
      L.lines[name] = {
        points: pts,
        twin: pts.some((p) => Math.abs(p[0]) > 1e-3),
        closed,
        residual_px: [0, 0],
        from: `chain of ${pts.length} lifted points`,
      };
      out.push(
        `${name}: chain of ${pts.length} points${closed ? ", closed" : ""}, ${lineSpan(pts)}`,
      );
    }
  }
  for (const [i, raw] of ((call.lines ?? []) as unknown[]).entries()) {
    const q = raw as { name?: string; left?: unknown; right?: unknown };
    const a = lineOf(outlineOf, q.left, `lines[${i}].left`);
    const b = lineOf(outlineOf, q.right, `lines[${i}].right`);
    const name = q.name ?? a.name;
    const r = liftLinePair(B, a.pts, b.pts, {
      step,
      closedA: a.closed,
      closedB: b.closed,
    });
    const med = median(r.residualPx);
    const worst = r.residualPx.length ? Math.max(...r.residualPx) : 0;
    L.lines[name] = {
      points: r.points,
      twin: true,
      closed: a.closed,
      residual_px: [r1(med), r1(worst)],
      from: `lines ${a.name} / ${b.name}`,
    };
    out.push(
      `${name}: ${r.points.length} points, residual median ${r1(med)} px, worst ${r1(worst)} px${r.unmatched ? `, ${r.unmatched} points of the left line have no twin on the right one (ends that do not overlap)` : ""}, ${lineSpan(r.points)}`,
    );
    if (!r.points.length)
      bad.push(
        `${name}: no point of the left line has a twin on the right line`,
      );
    else if (med > 4)
      bad.push(
        `${name}: median residual ${r1(med)} px: the two lines are not twins, or the camera is off`,
      );
  }
  void res;
  return { out, bad, assumedOut, notes };
}

const KINDS = [
  "planes",
  "pairs",
  "lines",
  "on_plane",
  "hidden",
  "chains",
] as const;
type RuleKind = (typeof KINDS)[number];

const emptyRules = (): LiftRules => ({
  planes: {},
  pairs: {},
  lines: {},
  on_plane: {},
  hidden: {},
  chains: {},
});

/** The name a statement makes (the same rule the lift itself uses). */
function ruleName(kind: RuleKind, entry: unknown, i: number): string {
  const e = (entry ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" ? v : undefined);
  const n =
    s(e.name) ??
    (kind === "pairs" || kind === "lines"
      ? s(e.left)
      : kind === "on_plane"
        ? (s(e.point) ?? s(e.line))
        : kind === "hidden"
          ? s(e.point)
          : undefined);
  return n ?? `${kind}[${i}] ${JSON.stringify(entry)}`;
}

/** The statements of a call by kind and name. */
function rulesOfCall(call: Record<string, unknown>): LiftRules {
  const r = emptyRules();
  const step = call.step !== undefined ? Number(call.step) : undefined;
  for (const kind of ["planes", "chains"] as const) {
    const o = call[kind];
    if (o && typeof o === "object" && !Array.isArray(o))
      for (const [k, v] of Object.entries(o)) r[kind][k] = { entry: v, step };
  }
  for (const kind of ["pairs", "lines", "on_plane", "hidden"] as const) {
    const a = call[kind];
    if (a === undefined) continue;
    if (!Array.isArray(a))
      throw new LiftFail(`${kind} must be a list`, `"${kind}":[{...}, ...]`);
    a.forEach((v, i) => {
      r[kind][ruleName(kind, v, i)] = { entry: v, step };
    });
  }
  return r;
}

/** A call made of one statement. */
function callOf(
  kind: RuleKind,
  name: string,
  rule: { entry: unknown; step?: number },
): Record<string, unknown> {
  const step = rule.step !== undefined ? { step: rule.step } : {};
  if (kind === "planes" || kind === "chains")
    return { [kind]: { [name]: rule.entry }, ...step };
  return { [kind]: [rule.entry], ...step };
}

/** A statement that waits for a point or plane another statement makes. */
const waits = (e: unknown) =>
  e instanceof LiftFail && /no lifted point|: no plane "/.test(e.message);

/** Points the camera lifted (its pairs and centre points): kept through a relift. */
const byCamera = (p: LiftedPoint) => /\(camera\)$/.test(p.from);

/**
 * Every lift made again from the marks and the kept statements, through the camera B: points,
 * lines and planes of earlier lifts never stay drawn through an older camera. Statements are
 * tried in passes until those that wait on another one are made, so the order of statements
 * (and of calls) does not change the result. Statements in `fresh` that fail throw; kept ones
 * that fail are reported.
 */
function evaluate(
  st: LiftState,
  B: Basis,
  outlineOf: OutlineOf,
  fresh: Set<string>,
): {
  out: string[];
  bad: string[];
  assumedOut: string[];
  notes: string[];
  relifted: number;
  warnings: string[];
  limits: string;
} {
  const L = store(st);
  const rules = (L.rules ??= emptyRules());
  const sink: Sink = { sens: {}, planes: {} };
  for (const k of Object.keys(L.points))
    if (!byCamera(L.points[k])) delete L.points[k];
  L.lines = {};
  L.planes = {};
  const acc = {
    out: [] as string[],
    bad: [] as string[],
    assumedOut: [] as string[],
    notes: [] as string[],
    relifted: 0,
  };
  let todo = KINDS.flatMap((kind) =>
    Object.keys(rules[kind])
      .sort()
      .map((name) => ({ kind, name })),
  );
  const failed = new Map<string, unknown>();
  for (let pass = 0; todo.length && pass < 50; pass++) {
    const next: typeof todo = [];
    for (const r of todo) {
      const key = `${r.kind}:${r.name}`;
      try {
        const got = liftCall(
          st,
          callOf(r.kind, r.name, rules[r.kind][r.name]),
          B,
          outlineOf,
          sink,
        );
        failed.delete(key);
        if (fresh.has(key)) {
          acc.out.push(...got.out);
          acc.assumedOut.push(...got.assumedOut);
          acc.notes.push(...got.notes);
        } else acc.relifted++;
        acc.bad.push(...got.bad);
      } catch (e) {
        if (!waits(e)) {
          if (fresh.has(key)) throw e;
          acc.bad.push(
            `kept statement ${r.kind} ${r.name} no longer lifts: ${(e as Error).message}`,
          );
          continue;
        }
        failed.set(key, e);
        next.push(r);
      }
    }
    if (next.length === todo.length) break;
    todo = next;
  }
  for (const r of todo) {
    const key = `${r.kind}:${r.name}`;
    const e = failed.get(key);
    if (!e) continue;
    if (fresh.has(key)) throw e;
    acc.bad.push(
      `kept statement ${r.kind} ${r.name} no longer lifts: ${(e as Error).message}`,
    );
  }
  // pairs far over the others are not twins: over a multiple of the rms of every pair (the
  // camera's and the lifted ones), named as soon as the pair is lifted
  const res = Object.entries(L.points).filter(([, p]) =>
    /^pair |mirrored pair \(camera\)/.test(p.from),
  );
  const k = L.warn?.pair_x ?? 3;
  for (const n of Object.keys(rules.pairs)) {
    const r = L.points[n]?.residual_px ?? 0;
    const others = res.filter(([m]) => m !== n).map(([, p]) => p.residual_px);
    const rms = others.length
      ? Math.sqrt(others.reduce((a, x) => a + x * x, 0) / others.length)
      : 0;
    if (fresh.has(`pairs:${n}`) && r > Math.max(k * rms, 2))
      acc.bad.push(
        `${n}: pair residual ${r} px, ${r1(r / (rms || 1))} x the pairs' rms ${r1(rms)} px: not twins? Check its twin with {"op":"suggest","twin_of":"<left mark>"} and drop it or mark it again`,
      );
  }
  // every lifted point checked: metres per pixel of mark, far outside the pair points, grazing planes
  const checks = liftChecks(B, L.points, sink.sens, sink.planes, L.warn);
  return { ...acc, warnings: checks.lines, limits: checks.limits };
}

/** The lift call's "warn" limits, checked. */
function warnOf(v: unknown): WarnLimits | undefined {
  if (v === undefined) return undefined;
  const o = v as Record<string, unknown>;
  const ok = ["m_per_px", "grow", "grazing_deg", "alone", "pair_x"];
  if (!o || typeof o !== "object" || Array.isArray(o))
    throw new LiftFail(
      "warn is an object of limits",
      '"warn":{"m_per_px":0.2,"grow":0.25,"grazing_deg":10}',
    );
  for (const [k, x] of Object.entries(o))
    if (!ok.includes(k) || !(Number(x) > 0))
      throw new LiftFail(
        `warn.${k}: limits are ${ok.join(", ")}, each a number > 0`,
        '"warn":{"m_per_px":0.2,"grow":0.25,"grazing_deg":10}',
      );
  return o as WarnLimits;
}

/**
 * Removes lifted points, lines and planes and their statements by name, or by prefix when no name
 * matches exactly. Returns what was removed.
 */
function dropNames(
  L: LiftStore,
  v: unknown,
): { gone: string[]; missed: string[] } {
  if (v === undefined) return { gone: [], missed: [] };
  const list = typeof v === "string" ? [v] : v;
  if (!Array.isArray(list) || !list.every((x) => typeof x === "string"))
    throw new LiftFail(
      "drop is a list of lifted names or name prefixes",
      '"drop":["pod_front","wing_"]',
    );
  const rules = (L.rules ??= emptyRules());
  const gone: string[] = [];
  const missed: string[] = [];
  let all0: string[] = [];
  for (const raw of list as string[]) {
    const pre = raw.endsWith("*") ? raw.slice(0, -1) : raw;
    const all = new Set([
      ...Object.keys(L.points),
      ...Object.keys(L.lines),
      ...Object.keys(L.planes),
      ...KINDS.flatMap((k) => Object.keys(rules[k])),
    ]);
    const exact = !raw.endsWith("*") && all.has(raw);
    const hit = [...all].filter((n) => (exact ? n === raw : n.startsWith(pre)));
    all0 = [...all];
    if (!hit.length) {
      missed.push(raw);
      continue;
    }
    for (const n of hit) {
      delete L.points[n];
      delete L.lines[n];
      delete L.planes[n];
      delete L.pairs?.[n];
      for (const k of KINDS) delete rules[k][n];
      gone.push(n);
    }
  }
  // nothing at all matched: refused, so a mistyped list is seen
  if (!gone.length && missed.length)
    throw new LiftFail(
      `drop: no lifted name is or starts with ${missed.map((m) => `"${m}"`).join(", ")}`,
      `lifted: ${all0.slice(0, 40).join(", ")}`,
    );
  return { gone: [...new Set(gone)], missed };
}

/**
 * {"op":"lift", "pairs":[{"left","right","name"?}], "on_plane":[{"point"|"line","plane","name"?}],
 *  "hidden":[...], "chains":{...}, "lines":[{"name","left","right"}], "planes":{...}, "step":px,
 *  "drop":["name" | "prefix"]}. The statements are kept; every lift is made again from them.
 */
export function liftOp(
  st: LiftState,
  call: Record<string, unknown>,
  B: Basis,
  outlineOf: OutlineOf,
  file: string,
): Reply {
  const L = store(st);
  const before = JSON.stringify(L);
  try {
    const { gone: dropped, missed } = dropNames(L, call.drop);
    const warn = warnOf(call.warn);
    if (warn) L.warn = { ...L.warn, ...warn };
    const add = rulesOfCall(call);
    const rules = (L.rules ??= emptyRules());
    const fresh = new Set<string>();
    for (const k of KINDS)
      for (const [n, r] of Object.entries(add[k])) {
        rules[k][n] = r;
        fresh.add(`${k}:${n}`);
      }
    const r = evaluate(st, B, outlineOf, fresh);
    writeLifted(st, file);
    return {
      ok: true,
      lifted: r.out,
      ...(dropped.length ? { dropped } : {}),
      ...(missed.length
        ? {
            not_dropped: `${missed.join(", ")}: no lifted name is or starts with ${missed.length > 1 ? "these" : "this"}; the rest were dropped`,
          }
        : {}),
      ...(r.relifted
        ? {
            relifted: `${r.relifted} kept statements made again through the current camera`,
          }
        : {}),
      ...(r.bad.length ? { inconsistent: r.bad } : {}),
      ...(r.warnings.length
        ? {
            warnings:
              r.warnings.length > 12
                ? [
                    ...r.warnings.slice(0, 12),
                    `and ${r.warnings.length - 12} more`,
                  ]
                : r.warnings,
            warn_limits: r.limits,
          }
        : {}),
      ...(r.assumedOut.length ? { assumed: r.assumedOut } : {}),
      ...(r.notes.length ? { planes: r.notes } : {}),
      file,
      next: `Skins through these lines: copy "lines" from ${file} into the skin and give "through":["<line>",...]. Points and lines are on the asset's left (+x); twins are mirrored.`,
    };
  } catch (e) {
    st.lifted = JSON.parse(before) as LiftStore;
    throw e;
  }
}

/** After a camera solve: every kept statement made again through the new camera. Reply lines. */
export function relift(
  st: LiftState,
  B: Basis,
  outlineOf: OutlineOf,
): string[] {
  const L = store(st);
  const n = KINDS.reduce(
    (a, k) => a + Object.keys(L.rules?.[k] ?? {}).length,
    0,
  );
  if (!n) return [];
  const r = evaluate(st, B, outlineOf, new Set());
  return [
    `${r.relifted} kept lift statements made again through the new camera`,
    ...r.bad,
    ...r.warnings.slice(0, 12).map((w) => `warning: ${w}`),
  ];
}

function lineSpan(p: V3[]): string {
  if (!p.length) return "empty";
  const lo = [0, 1, 2].map((k) => Math.min(...p.map((q) => q[k])));
  const hi = [0, 1, 2].map((k) => Math.max(...p.map((q) => q[k])));
  return `x ${r3(lo[0])}..${r3(hi[0])}, y ${r3(lo[1])}..${r3(hi[1])}, z ${r3(lo[2])}..${r3(hi[2])} m`;
}

export function writeLifted(st: LiftState, file: string): void {
  const L = store(st);
  const pts: Record<string, V3> = {};
  for (const [k, v] of Object.entries(L.points)) pts[k] = m3(v.at);
  const lines: Record<string, V3[]> = {};
  for (const [k, v] of Object.entries(L.lines)) lines[k] = v.points.map(m3);
  const assumed: Record<string, string> = {};
  for (const [k, v] of Object.entries(L.points))
    if (v.assumed) assumed[k] = v.assumed;
  // facet bodies with their corners at the lifted places (names that are not lifted are left out)
  const facets: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(L.facets ?? {})) {
    const corners: Record<string, V3> = {};
    for (const n of f.corners) {
      const p = f.at?.[n] ? m3(f.at[n]) : pts[n];
      if (p) corners[n] = p;
    }
    facets[k] = {
      corners,
      edges: f.edges.filter((e) => e.every((n) => corners[n])),
      ...(f.faces
        ? { faces: f.faces.filter((e) => e.every((n) => corners[n])) }
        : {}),
      view: { eye: m3(f.view.eye), at: m3(f.view.at) },
    };
  }
  writeFileSync(
    file,
    JSON.stringify(
      {
        points: pts,
        lines,
        assumed,
        ...(Object.keys(facets).length ? { facets } : {}),
      },
      null,
      1,
    ),
  );
}

/**
 * {"op":"camera","mirror":[{"left","right","name"?}],"centre":["name"|[x,y]],"along":[{"from","to","axis"}],
 *  "length":{"from","to","m"},"fov":[lo,hi],"shift":bool,"origin":"name"} without a mesh.
 */
export function symmetryCamera(
  st: LiftState,
  call: Record<string, unknown>,
): { solve: SymSolve; look: ReturnType<typeof lookOfBasis>; reply: Reply } {
  const shape =
    '{"op":"camera","mirror":[{"left":"a_l","right":"a_r"},...],"centre":["nose"],"along":[{"from":"spine_rear","to":"spine_front","axis":"z"}],"length":{"from":"nose","to":"tail","m":21.5}}';
  const mirror = call.mirror;
  if (!Array.isArray(mirror) || mirror.length < 3)
    throw new LiftFail(
      "mirror needs at least 3 pairs {left, right} (6 or more spread out)",
      shape,
    );
  const pairs = mirror.map((raw, i) => {
    const p = raw as { left?: unknown; right?: unknown; name?: string };
    const a = markOf(st, p.left, `mirror[${i}].left`);
    const b = markOf(st, p.right, `mirror[${i}].right`);
    return { name: p.name ?? a.name, left: a.at, right: b.at };
  });
  const centre = ((call.centre ?? []) as unknown[]).map((v, i) => {
    const a = markOf(st, v, `centre[${i}]`);
    return { name: a.name, at: a.at };
  });
  const len = call.length as
    { from?: string; to?: string; m?: number } | undefined;
  if (
    !len ||
    typeof len.from !== "string" ||
    typeof len.to !== "string" ||
    !(Number(len.m) > 0)
  )
    throw new LiftFail(
      "length states the scale: two point names and metres (a stated assumption, for example the overall length)",
      '"length":{"from":"nose","to":"tail","m":21.5}',
    );
  const along = ((call.along ?? []) as AlongStatement[]).map((a, i) => {
    if (
      !a ||
      typeof a.from !== "string" ||
      typeof a.to !== "string" ||
      !["x", "y", "z"].includes(a.axis)
    )
      throw new LiftFail(
        `along[${i}] needs from, to and axis "x", "y" or "z"`,
        '{"from":"spine_rear","to":"spine_front","axis":"z"}',
      );
    return a;
  });
  // scene lines: stated here, or the picture's stored groups (op "scene") unless "scene":false
  let scene: SceneStore | null = null;
  if (call.parallel !== undefined || call.right_angle !== undefined) {
    scene = sceneOfCall(st, call);
    st.scene = scene;
  } else if (call.scene !== false && st.scene) scene = st.scene;
  const names = (v: unknown, what: string): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string"))
      throw new LiftFail(
        `${what} must be a list of point names (pairs or centre points)`,
        `"${what}":["pod_low_front","nose_low"]`,
      );
    return v as string[];
  };
  const onGround = names(call.on_ground, "on_ground");
  if (call.stands_on !== undefined && call.stands_on !== "ground")
    throw new LiftFail(
      'stands_on takes "ground"',
      '"stands_on":"ground" (the subject\'s y axis is the floor normal)',
    );
  const twinTests = (call.twins_test ?? []) as unknown[];
  if (
    !Array.isArray(twinTests) ||
    !twinTests.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every((x) => typeof x === "string"),
    )
  )
    throw new LiftFail(
      "twins_test is a list of pair-name pairs",
      '"twins_test":[["pod_edge_in","pod_edge_out"]]',
    );
  const weights = call.weights as Partial<Record<Kind, number>> | undefined;
  if (weights !== undefined) {
    const ok = [
      "pairs",
      "centre",
      "scene",
      "along",
      "on_ground",
      "right_angle",
    ];
    for (const [k, v] of Object.entries(weights as Record<string, unknown>))
      if (!ok.includes(k) || !(Number(v) >= 0))
        throw new LiftFail(
          `weights.${k}: kinds are ${ok.join(", ")}, each a number >= 0`,
          '"weights":{"along":0.5}',
        );
  }
  let S: SymSolve;
  try {
    S = solveSymmetry({
      width: st.width,
      height: st.height,
      pairs,
      centre,
      along,
      length: { from: len.from, to: len.to, m: Number(len.m) },
      fov: call.fov as [number, number] | undefined,
      shift: typeof call.shift === "boolean" ? call.shift : undefined,
      origin: typeof call.origin === "string" ? call.origin : undefined,
      ...(scene ? { scene: scene.groups, rightAngles: scene.right_angle } : {}),
      onGround,
      standsOn: call.stands_on === "ground",
      weights,
      twinTests: twinTests as [string, string][],
    });
  } catch (e) {
    throw new LiftFail((e as Error).message, shape);
  }
  const L = store(st);
  // the points of an earlier camera solve go: the camera lifts its own again
  for (const k of Object.keys(L.points))
    if (byCamera(L.points[k])) delete L.points[k];
  L.pairs ??= {};
  for (const p of S.pairsUsed)
    L.pairs[p.name] = { left: p.left, right: p.right };
  for (const p of S.points)
    L.points[p.name] = {
      at: p.at,
      ...(p.twin ? { twin: p.twin } : {}),
      residual_px: r1(p.residualPx),
      from:
        p.kind === "pair" ? "mirrored pair (camera)" : "centre point (camera)",
    };
  const ctr: V3 = [0, 0, 0];
  for (const p of S.points)
    for (let k = 0; k < 3; k++) ctr[k] += p.at[k] / S.points.length;
  const look = lookOfBasis(S.basis, st.width, st.height, ctr);
  const reply: Reply = {
    ok: true,
    ...(S.fovNote ? { note: S.fovNote } : {}),
    camera: look,
    angles_deg: {
      az: r1(S.az),
      el: r1(S.el),
      roll: r1(S.roll),
      fov: r1(S.fov),
    },
    fov_range_deg: S.fovFixed
      ? S.fovRange.map(r1)
      : `not fixed (${S.fovRange.map(r1).join(" to ")} fit)`,
    ...(call.fov === undefined
      ? { fov_bounds_deg: `${DEFAULT_FOV[0]} to ${DEFAULT_FOV[1]} (default)` }
      : {}),
    distance_m: r3(S.distance),
    shift_px: S.shift.map(r1),
    residual_px: { rms: Math.round(S.rmsPx * 100) / 100 },
    evidence: S.kinds.map(
      (k) =>
        `${k.kind}: ${k.count}, rms ${k.rms} ${k.unit}${k.worst && k.count > 1 ? `, worst ${k.worst.name} ${k.worst.value} ${k.unit}` : ""} (weight ${k.weight})`,
    ),
    freedoms: S.freedoms.map(
      (f) => `${f.name}: ${f.fixed ? `fixed by ${f.by}` : "NOT fixed"}`,
    ),
    ...(S.outliers.length
      ? {
          disagree: `${S.outliers.join("; ")}: far off where the rest agree; check these or solve again without them`,
        }
      : {}),
    ...(S.second ? { second: S.second } : {}),
    ...(S.twins.length ? { twins_test: S.twins } : {}),
    ...(S.floor
      ? {
          floor: `normal [${S.floor.up.map(r3).join(", ")}] in the subject's frame, ${r1(S.floor.tiltDeg)} deg from its y axis${S.floor.height !== null ? `; floor at ${r3(S.floor.height)} m along it` : ""}`,
        }
      : {}),
    ...(S.scene.length
      ? {
          scene: S.scene.map(
            (g) =>
              `${g.name}: meets at ${fmtPx(g.at)}, spread ${g.spreadPx} px${g.off.length ? `; not meeting it: ${g.off.join(", ")}` : ""}`,
          ),
        }
      : {}),
    points: S.points.map(
      (p) => `${p.name}: [${m3(p.at).join(", ")}] m, ${r1(p.residualPx)} px`,
    ),
    ...(S.inconsistent.length
      ? {
          inconsistent: `${S.inconsistent.join(", ")}: far off where the others agree. Check that left and right are twins (left = the subject's own left), or solve again without them.`,
        }
      : {}),
    ...(S.alongM.length
      ? {
          along_off_m: S.alongM.map(
            (a) => `${a.what}: ${r3(a.m)} m off parallel`,
          ),
        }
      : {}),
    assumed: S.assumed,
    time_ms: S.ms,
  };
  return { solve: S, look, reply };
}
