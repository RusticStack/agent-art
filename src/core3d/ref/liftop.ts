// Trace ops for lifting by symmetry: named marks on the picture ("points"), the camera from
// mirrored pairs alone ("camera" without a mesh), and "lift" (pairs, points on a plane, traced
// lines with their twins) through the picture's camera. Results are kept in the trace state as
// named 3D points and lines and written to `<state>-lifted.json` for skins (`lines` + `through`).
import { writeFileSync } from "node:fs";
import type { Basis } from "./campairs.ts";
import type { V3 } from "./camera.ts";
import {
  liftLineOnPlane,
  liftLinePair,
  liftOnPlane,
  liftPair,
  lookOfBasis,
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
};

export type LiftState = {
  width: number;
  height: number;
  points?: Record<string, Px>;
  lifted?: LiftStore;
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
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null) {
      delete st.points[k];
      continue;
    }
    st.points[k] = markOf(st, v, `points.${k}`).at;
    added.push(k);
  }
  return {
    ok: true,
    marked: Object.keys(st.points).length,
    added,
    next: '{"op":"camera","mirror":[{"left":"a_l","right":"a_r"},...],"centre":["nose_tip"],"along":[...],"length":{...}} or {"op":"lift",...} once the picture has a camera',
  };
}

function planeOf(
  st: LiftState,
  v: unknown,
  extra: Record<string, unknown>,
  what: string,
): Plane {
  if (v === undefined || v === "symmetry") return SYMMETRY_PLANE;
  const L = store(st);
  if (typeof v === "string") {
    const named = L.planes[v];
    if (named) return named;
    const def = extra[v];
    if (def !== undefined) return planeOf(st, def, {}, what);
    throw new LiftFail(
      `${what}: no plane "${v}"`,
      `"plane":"symmetry", {"point":[x,y,z],"normal":[x,y,z]}, {"through":["a","b","c"]} (lifted points), or "planes":{"${v}":{...}}`,
    );
  }
  const o = v as { point?: V3; normal?: V3; through?: string[] };
  if (o && Array.isArray(o.point) && Array.isArray(o.normal)) {
    const n = o.normal;
    const l = Math.hypot(n[0], n[1], n[2]);
    if (!(l > 0))
      throw new LiftFail(`${what}: the normal is zero`, '"normal":[0,1,0]');
    return { point: o.point, normal: [n[0] / l, n[1] / l, n[2] / l] };
  }
  if (o && Array.isArray(o.through) && o.through.length === 3) {
    const pts = o.through.map((n) => {
      const p = L.points[n];
      if (!p)
        throw new LiftFail(
          `${what}: no lifted point "${n}"`,
          `lift it first; lifted: ${Object.keys(L.points).slice(0, 20).join(", ")}`,
        );
      return p.at;
    });
    return planeThrough(pts[0], pts[1], pts[2]);
  }
  throw new LiftFail(
    `${what}: a plane is "symmetry", a name, {"point","normal"} or {"through":[3 lifted points]}`,
    '"plane":{"through":["wing_root_front","wing_root_rear","wing_tip"]}',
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
  for (const [k, v] of Object.entries(extra))
    if (typeof v === "object" && v && !("through" in v))
      L.planes[k] = planeOf(st, v, {}, `planes.${k}`);
  const out: string[] = [];
  const bad: string[] = [];
  const res: number[] = [];
  const step = call.step !== undefined ? Number(call.step) : 6;
  for (const [i, raw] of ((call.pairs ?? []) as unknown[]).entries()) {
    const p = raw as { left?: unknown; right?: unknown; name?: string };
    const a = markOf(st, p.left, `pairs[${i}].left`);
    const b = markOf(st, p.right, `pairs[${i}].right`);
    const name = p.name ?? a.name;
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
      L.planes[k] = planeOf(st, v, {}, `planes.${k}`);
  for (const [i, raw] of ((call.on_plane ?? []) as unknown[]).entries()) {
    const q = raw as {
      point?: unknown;
      line?: unknown;
      plane?: unknown;
      name?: string;
    };
    const plane = planeOf(st, q.plane, extra, `on_plane[${i}].plane`);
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
      L.points[name] = {
        at: X,
        residual_px: 0,
        from: `point ${a.name} on a plane`,
      };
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
  writeFileSync(file, JSON.stringify({ points: pts, lines }, null, 1));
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
    });
  } catch (e) {
    throw new LiftFail((e as Error).message, shape);
  }
  const L = store(st);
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
    ...(S.fovFixed
      ? {}
      : {
          note: `The field of view is not fixed by these marks (fov ${r1(S.fov)} deg is one of many). State edges along the subject's axes ("along" with axis "z" or "y"), or fit with a model ("mesh").`,
        }),
    camera: look,
    angles_deg: {
      az: r1(S.az),
      el: r1(S.el),
      roll: r1(S.roll),
      fov: r1(S.fov),
    },
    fov_range_deg: S.fovFixed ? S.fovRange.map(r1) : "not fixed",
    distance_m: r3(S.distance),
    shift_px: S.shift.map(r1),
    residual_px: { rms: Math.round(S.rmsPx * 100) / 100 },
    points: S.points.map(
      (p) => `${p.name}: [${m3(p.at).join(", ")}] m, ${r1(p.residualPx)} px`,
    ),
    ...(S.inconsistent.length
      ? {
          inconsistent: `${S.inconsistent.join(", ")}: far off where the others agree. Check that left and right are twins (left = the subject's own left), or solve again without them.`,
        }
      : {}),
    along_off_m: S.alongM.map((a) => `${a.what}: ${r3(a.m)} m off parallel`),
    assumed: S.assumed,
    time_ms: S.ms,
  };
  return { solve: S, look, reply };
}
