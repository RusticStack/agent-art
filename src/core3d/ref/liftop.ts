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
};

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
  lifted?: LiftStore;
  crops?: Record<string, CropRec>;
  scene?: SceneStore;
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
      continue;
    }
    let at = markOf(st, v, `points.${k}`).at;
    if (crop && Array.isArray(v))
      at = fromCrop(crop, at, `points.${k}`, String(call.in));
    inPicture(st, at, `points.${k}`);
    st.points[k] = at;
    added.push(k);
  }
  return {
    ok: true,
    marked: Object.keys(st.points).length,
    added: crop
      ? added.map((k) => `${k} [${st.points![k].join(", ")}]`)
      : added,
    next: '{"op":"camera","mirror":[{"left":"a_l","right":"a_r"},...],"centre":["nose_tip"],"along":[...],"length":{...}} or {"op":"lift",...} once the picture has a camera',
  };
}

function planeOf(
  st: LiftState,
  v: unknown,
  extra: Record<string, unknown>,
  what: string,
  notes?: string[],
): Plane {
  if (v === undefined || v === "symmetry") return SYMMETRY_PLANE;
  const L = store(st);
  if (typeof v === "string") {
    const named = L.planes[v];
    if (named) return named;
    const def = extra[v];
    if (def !== undefined) return planeOf(st, def, {}, what, notes);
    throw new LiftFail(
      `${what}: no plane "${v}"`,
      `"plane":"symmetry", {"point":[x,y,z],"normal":[x,y,z]}, {"through":["a","b","c"]} (lifted points), or "planes":{"${v}":{...}}`,
    );
  }
  const o = v as {
    point?: V3;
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
  if (o && Array.isArray(o.point) && Array.isArray(o.normal)) {
    const n = o.normal;
    const l = Math.hypot(n[0], n[1], n[2]);
    if (!(l > 0))
      throw new LiftFail(`${what}: the normal is zero`, '"normal":[0,1,0]');
    return { point: o.point, normal: [n[0] / l, n[1] / l, n[2] / l] };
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
    const pts = o.through.map(lifted);
    if (pts.length === 3) return planeThrough(pts[0], pts[1], pts[2]);
    const f = planeFit(pts);
    const tol = o.tolerance ?? 0.05;
    const res = o.through.map(
      (n, i) => `${n} ${r3(f.residual[i]) >= 0 ? "+" : ""}${r3(f.residual[i])}`,
    );
    notes?.push(
      `${what}: plane through ${pts.length} points, residual per point (m): ${res.join(", ")}`,
    );
    const worst = f.residual.reduce(
      (a, r, i) => (Math.abs(r) > Math.abs(f.residual[a]) ? i : a),
      0,
    );
    if (Math.abs(f.residual[worst]) > tol)
      throw new LiftFail(
        `${what}: the points are not on one plane: ${o.through[worst]} is ${r3(Math.abs(f.residual[worst]))} m off (tolerance ${tol} m); per point (m): ${res.join(", ")}`,
        `leave ${o.through[worst]} out, mark it again, or give "tolerance":${r3(Math.abs(f.residual[worst]) * 1.2)} if that is meant`,
      );
    return { point: f.point, normal: f.normal };
  }
  throw new LiftFail(
    `${what}: a plane is "symmetry", "ground", a name, {"point","normal"}, {"through":[3 or more lifted points],"tolerance":m} or {"parallel_to":"ground"|"symmetry"|"<plane>","through":"<lifted point>"}`,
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

const median = (v: number[]) => {
  if (!v.length) return 0;
  const s = v.slice().sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};

/**
 * {"op":"lift", "pairs":[{"left","right","name"?}], "on_plane":[{"point"|"line","plane","name"?}],
 *  "lines":[{"name","left","right"}], "planes":{...}, "step":px}
 */
export function liftOp(
  st: LiftState,
  call: Record<string, unknown>,
  B: Basis,
  outlineOf: OutlineOf,
  file: string,
): Reply {
  const L = store(st);
  const extra = (call.planes ?? {}) as Record<string, unknown>;
  const notes: string[] = [];
  for (const [k, v] of Object.entries(extra))
    if (typeof v === "object" && v && !("through" in v))
      L.planes[k] = planeOf(st, v, {}, `planes.${k}`, notes);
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
    if (typeof v === "object" && v && "through" in v)
      L.planes[k] = planeOf(st, v, {}, `planes.${k}`, notes);
  for (const [i, raw] of ((call.on_plane ?? []) as unknown[]).entries()) {
    const q = raw as {
      point?: unknown;
      line?: unknown;
      plane?: unknown;
      name?: string;
    };
    const plane = planeOf(st, q.plane, extra, `on_plane[${i}].plane`, notes);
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
    if (q.plane !== undefined) {
      const plane = planeOf(st, q.plane, extra, `hidden[${i}].plane`, notes);
      X = liftOnPlane(B, a.at, plane);
      rule = `on plane ${typeof q.plane === "string" ? q.plane : "stated"}`;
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
      const r = liftSame(B, a.at, want);
      X = r?.at ?? null;
      missM = r?.missM ?? 0;
      rule = `same ${parts.join(", ")}`;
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
  const med = median(res);
  for (const [i, raw] of ((call.pairs ?? []) as unknown[]).entries()) {
    const p = raw as { left?: unknown; name?: string };
    const name =
      p.name ?? (typeof p.left === "string" ? p.left : `pairs[${i}]`);
    const r = L.points[name]?.residual_px ?? 0;
    if (r > Math.max(3 * med, 4))
      bad.push(`${name}: residual ${r} px, far over the others: not twins?`);
  }
  writeLifted(st, file);
  return {
    ok: true,
    lifted: out,
    ...(bad.length ? { inconsistent: bad } : {}),
    ...(assumedOut.length ? { assumed: assumedOut } : {}),
    ...(notes.length ? { planes: notes } : {}),
    file,
    next: `Skins through these lines: copy "lines" from ${file} into the skin and give "through":["<line>",...]. Points and lines are on the asset's left (+x); twins are mirrored.`,
  };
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
  writeFileSync(file, JSON.stringify({ points: pts, lines, assumed }, null, 1));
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
