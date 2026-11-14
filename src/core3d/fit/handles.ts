// Fit handles: the unknowns of a fit. A handle is one number the solver may move; it reads and
// writes one or more parameters of one statement (a number tied over several stations is one
// handle). Handles come from explicit parameter paths or from "all sizes and positions of this
// part", expanded per operation kind.
import type { AssetDoc, Json, JsonObject, Operation } from "../doc/types.ts";
import { skinHandles } from "../soft/handles.ts";

export type Axis = 0 | 1 | 2;
export const AXIS_NAMES = ["x", "y", "z"] as const;

/** What a handle stands for, when known: lets the direct step map it onto one error. */
export interface Meaning {
  /** Ledger part the handle sizes or moves. */
  part: string;
  what: "size" | "position";
  /** World axis. */
  axis: Axis;
  /** +1 when a larger value moves the part along +axis (positions only). */
  sign: number;
}

export interface Handle {
  /** Name in replies: `grip.size.y`, `body.position.z`, `grip.inset_from.by`, `<op>.<path>`. */
  name: string;
  op: string;
  /** Parameter paths written (dot separated, numeric indices). */
  paths: string[];
  /** Part the handle belongs to (part-level specs and parts named by the operation). */
  part?: string;
  min?: number;
  max?: number;
  /** Angle in degrees (probe step 1 degree) instead of metres. */
  angle?: boolean;
  meaning?: Meaning | ((ctx: MeaningContext) => Meaning | undefined);
  get(params: JsonObject): number;
  set(params: JsonObject, v: number): JsonObject;
}

/** What a handle's meaning may read: the evaluated part's axes (placed parts). */
export interface MeaningContext {
  axesOf(op: string, part: string): [V3, V3, V3] | undefined;
}
type V3 = [number, number, number];

/** A free number named by statement and parameter path, or a part and what of it may move. */
export type FreeSpec =
  | {
      op: string;
      /** One path, or several written as one number (a shared value). */
      path: string | string[];
      name?: string;
      min?: number;
      max?: number;
    }
  | {
      part: string;
      /** "sections": every section of a skin on its own (width, height, place, lift). */
      what?: ("size" | "position" | "angle" | "sections")[];
    };

export class FitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FitError";
  }
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function walk(o: Json, keys: string[]): Json | undefined {
  let cur: Json | undefined = o;
  for (const k of keys) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = Array.isArray(cur) ? cur[Number(k)] : (cur as JsonObject)[k];
  }
  return cur;
}

export function getPath(params: JsonObject, path: string): number | undefined {
  const v = walk(params, path.split("."));
  return typeof v === "number" ? v : undefined;
}

export function setPath(
  params: JsonObject,
  path: string,
  v: number,
): JsonObject {
  const out = clone(params);
  const keys = path.split(".");
  let cur: Json = out;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    const next: Json | undefined = Array.isArray(cur)
      ? cur[Number(k)]
      : (cur as JsonObject)[k];
    if (next === undefined || next === null || typeof next !== "object")
      throw new FitError(`path ${path}: "${k}" is not an object or list`);
    cur = next;
  }
  const last = keys[keys.length - 1];
  if (Array.isArray(cur)) cur[Number(last)] = v;
  else (cur as JsonObject)[last] = v;
  return out;
}

/** A handle over plain paths: reads the first, writes the same value to all. */
export function pathHandle(
  op: Operation,
  paths: string[],
  name: string,
  extra: Partial<Handle> = {},
): Handle {
  for (const p of paths)
    if (getPath(op.params, p) === undefined)
      throw new FitError(
        `${op.id}: no number at ${p}. Numbers there: ${numberPaths(op.params).slice(0, 12).join(", ") || "none"}.`,
      );
  return {
    name,
    op: op.id,
    paths,
    angle: /rot|angle|turn|deg/i.test(paths[0]),
    ...extra,
    get: (params) => getPath(params, paths[0]) as number,
    set: (params, v) => paths.reduce((acc, p) => setPath(acc, p, v), params),
  };
}

/** Every numeric path in a parameter object. */
export function numberPaths(o: Json, prefix = ""): string[] {
  if (typeof o === "number") return [prefix];
  if (o === null || typeof o !== "object") return [];
  const entries = Array.isArray(o)
    ? o.map((v, i) => [String(i), v] as const)
    : Object.entries(o);
  return entries.flatMap(([k, v]) =>
    numberPaths(v as Json, prefix ? `${prefix}.${k}` : k),
  );
}

/** Operations that make a part: the operation with that id, or a place step naming it. */
export function opsOfPart(
  doc: AssetDoc,
  part: string,
  names: string[],
): Operation[] {
  return doc.ops.filter(
    (o) =>
      names.includes(o.id) ||
      (o.kind === "place" && names.includes(String(o.params.name))) ||
      o.id === part,
  );
}

const RELATION_NUMBERS: Record<string, string[]> = {
  proud_of: ["by"],
  inset_from: ["by"],
  gap_to: ["by"],
  seated_in: ["depth"],
  along: ["distance", "at", "spacing"],
};

/** Part-level handles for one operation, per kind. Unknown kinds are refused with what to do. */
export function partHandles(
  op: Operation,
  part: string,
  what: ("size" | "position" | "angle" | "sections")[],
): Handle[] {
  const out: Handle[] = [];
  const b = { part };
  if (op.kind === "place") {
    const size = op.params.size as (number | null)[] | undefined;
    const pname = String(op.params.name);
    if (what.includes("size") && size)
      size.forEach((v, i) => {
        if (typeof v !== "number") return;
        const local = ["w", "h", "d"][i];
        out.push(
          pathHandle(op, [`size.${i}`], `${part}.size.${local}`, {
            ...b,
            meaning: (ctx) => {
              const ax = ctx.axesOf(op.id, pname)?.[i];
              if (!ax) return undefined;
              const a = dominant(ax);
              if (Math.abs(ax[a]) < 0.98) return undefined;
              return { part, what: "size", axis: a, sign: 1 };
            },
          }),
        );
      });
    if (what.includes("position")) {
      const rels = (op.params.relations ?? []) as JsonObject[];
      rels.forEach((r, i) => {
        for (const key of RELATION_NUMBERS[String(r.rel)] ?? [])
          if (typeof r[key] === "number")
            out.push(
              pathHandle(
                op,
                [`relations.${i}.${key}`],
                `${part}.${r.rel}.${key}`,
                b,
              ),
            );
      });
    }
    if (what.includes("angle")) {
      const rels = (op.params.relations ?? []) as JsonObject[];
      rels.forEach((r, i) => {
        if (typeof r.angle === "number")
          out.push(
            pathHandle(op, [`relations.${i}.angle`], `${part}.${r.rel}.angle`, {
              ...b,
              angle: true,
            }),
          );
      });
    }
    return out;
  }
  if (op.kind === "body" && typeof op.params.along === "string") {
    return bodyHandles(
      op,
      part,
      what.filter((w) => w !== "sections"),
      b,
    );
  }
  if (op.kind === "skin") return skinPartHandles(op, part, what, b);
  throw new FitError(
    `part ${part}: statement ${op.id} is a "${op.kind}"; its sizes and positions are not known to fit. Name its numbers: free:[{op:"${op.id}", path:"<path>"}] (numbers there: ${numberPaths(op.params).slice(0, 10).join(", ")}).`,
  );
}

function dominant(v: V3): Axis {
  const a = v.map(Math.abs);
  return (a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2) as Axis;
}

// Sections along x, y, z are drawn in the left, top and front planes; their width and height
// run along these world axes.
const PLANE_AXES: Record<string, [Axis, Axis, Axis]> = {
  x: [2, 1, 0],
  y: [0, 2, 1],
  z: [0, 1, 2],
};

function bodyHandles(
  op: Operation,
  part: string,
  what: ("size" | "position" | "angle")[],
  b: { part: string },
): Handle[] {
  const along = String(op.params.along);
  const [wa, ha, la] = PLANE_AXES[along];
  const stations = op.params.stations as JsonObject[];
  const out: Handle[] = [];
  const rects = stations.every(
    (s) =>
      s.section &&
      typeof s.section === "object" &&
      "rect" in (s.section as JsonObject),
  );
  const ats = (p: JsonObject) =>
    (p.stations as JsonObject[]).map((s) => s.at as number);
  const n = stations.length;
  if (what.includes("size")) {
    if (rects)
      for (const [i, axis] of [
        [0, wa],
        [1, ha],
      ] as [number, Axis][]) {
        // widest station's size; all stations scale together (tapers kept)
        const paths = stations.map((_, k) => `stations.${k}.section.rect.${i}`);
        out.push({
          name: `${part}.size.${AXIS_NAMES[axis]}`,
          op: op.id,
          paths,
          ...b,
          meaning: { part, what: "size", axis, sign: 1 },
          get: (p) => Math.max(...paths.map((q) => getPath(p, q) as number)),
          set: (p, v) => {
            const cur = Math.max(...paths.map((q) => getPath(p, q) as number));
            const f = v / cur;
            return paths.reduce(
              (acc, q) => setPath(acc, q, (getPath(p, q) as number) * f),
              p,
            );
          },
        });
      }
    out.push({
      name: `${part}.size.${AXIS_NAMES[la]}`,
      op: op.id,
      paths: stations.map((_, k) => `stations.${k}.at`),
      ...b,
      meaning: { part, what: "size", axis: la, sign: 1 },
      get: (p) => ats(p)[n - 1] - ats(p)[0],
      set: (p, v) => {
        const a = ats(p);
        const mid = (a[0] + a[n - 1]) / 2;
        const f = v / (a[n - 1] - a[0]);
        return a.reduce(
          (acc, x, k) => setPath(acc, `stations.${k}.at`, mid + (x - mid) * f),
          p,
        );
      },
    });
  }
  if (what.includes("position")) {
    out.push({
      name: `${part}.position.${AXIS_NAMES[la]}`,
      op: op.id,
      paths: stations.map((_, k) => `stations.${k}.at`),
      ...b,
      meaning: { part, what: "position", axis: la, sign: 1 },
      get: (p) => (ats(p)[0] + ats(p)[n - 1]) / 2,
      set: (p, v) => {
        const a = ats(p);
        const d = v - (a[0] + a[n - 1]) / 2;
        return a.reduce(
          (acc, x, k) => setPath(acc, `stations.${k}.at`, x + d),
          p,
        );
      },
    });
    // the asset is mirrored across X = 0: a centre off that plane would break the symmetry
    if (rects)
      for (const [i, axis] of (
        [
          [0, wa],
          [1, ha],
        ] as [number, Axis][]
      ).filter(([, a]) => a !== 0)) {
        const centre = (p: JsonObject, k: number): number =>
          ((((p.stations as JsonObject[])[k].section as JsonObject).centre as
            number[] | undefined) ?? [0, 0])[i];
        out.push({
          name: `${part}.position.${AXIS_NAMES[axis]}`,
          op: op.id,
          paths: stations.map((_, k) => `stations.${k}.section.centre.${i}`),
          ...b,
          get: (p) => centre(p, 0),
          set: (p, v) => {
            const out2 = clone(p);
            const d = v - centre(p, 0);
            (out2.stations as JsonObject[]).forEach((s, k) => {
              const sec = s.section as JsonObject;
              const c = (
                (sec.centre as number[] | undefined) ?? [0, 0]
              ).slice();
              c[i] = centre(p, k) + d;
              sec.centre = c;
            });
            return out2;
          },
        });
      }
  }
  return out;
}

// ---------------------------------------------------------------- skins

/** The world axes of a straight skin's spine frame (across u, up v, along t), when axis-aligned. */
function skinAxes(
  params: JsonObject,
): { wa: Axis; ha: Axis; la: Axis; us: number; vs: number } | null {
  const sp = (params.spine ?? {}) as JsonObject;
  if ("points" in sp) return null;
  const d = ((sp.dir as number[] | undefined) ?? [0, 0, 1]).slice() as V3;
  const l = Math.hypot(d[0], d[1], d[2]);
  if (!l) return null;
  const t: V3 = [d[0] / l, d[1] / l, d[2] / l];
  const up: V3 = Math.abs(t[1]) > 0.95 ? [0, 0, -Math.sign(t[1])] : [0, 1, 0];
  const k = up[0] * t[0] + up[1] * t[1] + up[2] * t[2];
  let v: V3 = [up[0] - k * t[0], up[1] - k * t[1], up[2] - k * t[2]];
  const vl = Math.hypot(v[0], v[1], v[2]);
  v = [v[0] / vl, v[1] / vl, v[2] / vl];
  const u: V3 = [
    v[1] * t[2] - v[2] * t[1],
    v[2] * t[0] - v[0] * t[2],
    v[0] * t[1] - v[1] * t[0],
  ];
  const wa = dominant(u);
  const ha = dominant(v);
  const la = dominant(t);
  if (
    Math.abs(u[wa]) < 0.98 ||
    Math.abs(v[ha]) < 0.98 ||
    Math.abs(t[la]) < 0.98
  )
    return null;
  return { wa, ha, la, us: Math.sign(u[wa]), vs: Math.sign(v[ha]) };
}

/** Extent of the sections across (i = 0) or up (i = 1): the largest w / h or polygon extent. */
function sectionExtent(params: JsonObject, i: 0 | 1): number {
  let best = 0;
  for (const s of (params.sections ?? []) as JsonObject[]) {
    const key = i === 0 ? "w" : "h";
    if (typeof s[key] === "number") best = Math.max(best, s[key] as number);
    const pts = s.points as Json[] | undefined;
    if (Array.isArray(pts)) {
      const c = pts.map((p) => {
        const at = Array.isArray(p) ? p : ((p as JsonObject).at as number[]);
        return at[i] as number;
      });
      best = Math.max(best, Math.max(...c) - Math.min(...c));
    }
  }
  return best;
}

/** Every section scaled across (i = 0) or up (i = 1) by f: w or h, polygon points, offsets. */
function scaleSections(params: JsonObject, i: 0 | 1, f: number): JsonObject {
  const out = clone(params);
  for (const s of (out.sections ?? []) as JsonObject[]) {
    const key = i === 0 ? "w" : "h";
    if (typeof s[key] === "number") s[key] = (s[key] as number) * f;
    if (Array.isArray(s.offset)) (s.offset as number[])[i] *= f;
    const pts = s.points as Json[] | undefined;
    if (Array.isArray(pts))
      for (const p of pts) {
        const at = Array.isArray(p) ? p : ((p as JsonObject).at as number[]);
        (at as number[])[i] *= f;
      }
  }
  return out;
}

/** Spine length with the end lengths (point or dome), metres. */
function skinLength(params: JsonObject): number {
  const sp = (params.spine ?? {}) as JsonObject;
  const ats = ((params.sections ?? []) as JsonObject[])
    .map((s) => s.at)
    .filter((x): x is number => typeof x === "number");
  const len =
    typeof sp.length === "number"
      ? sp.length
      : ats.length
        ? Math.max(...ats)
        : 1;
  const ends = (params.ends ?? {}) as JsonObject;
  let e = 0;
  for (const k of ["start", "end"]) {
    const v = ends[k];
    if (
      v &&
      typeof v === "object" &&
      typeof (v as JsonObject).length === "number"
    )
      e += (v as JsonObject).length as number;
  }
  return len + e;
}

/**
 * Part-level handles of a skin on a straight spine along a world axis: sizes across, up and along
 * (every section, the spine and the end lengths scale together, so tapers and steps are kept),
 * positions of the spine start (across only for a body off the centre plane, which a mirror
 * copies), and with `"sections"` in `what` every section's own width, height, place and lift.
 */
function skinPartHandles(
  op: Operation,
  part: string,
  what: ("size" | "position" | "angle" | "sections")[],
  b: { part: string },
): Handle[] {
  const out: Handle[] = [];
  const ax = skinAxes(op.params);
  if (!ax)
    throw new FitError(
      `part ${part}: skin ${op.id} has a bent or slanted spine; name its numbers: free:[{op:"${op.id}", path:"sections.0.w"}] (numbers there: ${numberPaths(op.params).slice(0, 10).join(", ")}).`,
    );
  const sp = () => (op.params.spine ?? {}) as JsonObject;
  if (what.includes("size")) {
    for (const [i, axis] of [
      [0, ax.wa],
      [1, ax.ha],
    ] as [0 | 1, Axis][])
      out.push({
        name: `${part}.size.${AXIS_NAMES[axis]}`,
        op: op.id,
        paths: [`sections.*.${i === 0 ? "w" : "h"}`],
        ...b,
        meaning: { part, what: "size", axis, sign: 1 },
        get: (p) => sectionExtent(p, i),
        set: (p, v) => scaleSections(p, i, v / sectionExtent(p, i)),
      });
    out.push({
      name: `${part}.size.${AXIS_NAMES[ax.la]}`,
      op: op.id,
      paths: ["spine.length", "sections.*.at", "ends.*.length"],
      ...b,
      meaning: { part, what: "size", axis: ax.la, sign: 1 },
      get: (p) => skinLength(p),
      set: (p, v) => {
        const f = v / skinLength(p);
        const o = clone(p);
        const s = (o.spine ?? (o.spine = {})) as JsonObject;
        if (typeof s.length === "number") s.length = (s.length as number) * f;
        for (const sec of (o.sections ?? []) as JsonObject[])
          if (typeof sec.at === "number") sec.at = (sec.at as number) * f;
        const ends = (o.ends ?? {}) as JsonObject;
        for (const k of ["start", "end"]) {
          const e = ends[k];
          if (
            e &&
            typeof e === "object" &&
            typeof (e as JsonObject).length === "number"
          )
            (e as JsonObject).length = ((e as JsonObject).length as number) * f;
        }
        return o;
      },
    });
  }
  if (what.includes("position")) {
    const start = () => (sp().start as number[] | undefined) ?? [0, 0, 0];
    const axes: Axis[] = [ax.la, ax.ha];
    if (Math.abs(start()[ax.wa]) > 1e-9) axes.push(ax.wa);
    for (const axis of axes)
      out.push({
        name: `${part}.position.${AXIS_NAMES[axis]}`,
        op: op.id,
        paths: [`spine.start.${axis}`],
        ...b,
        meaning: { part, what: "position", axis, sign: 1 },
        get: (p) =>
          (((p.spine as JsonObject | undefined)?.start as
            number[] | undefined) ?? [0, 0, 0])[axis],
        set: (p, v) => {
          const o = clone(p);
          const s = (o.spine ?? (o.spine = {})) as JsonObject;
          const st = ((s.start as number[] | undefined) ?? [0, 0, 0]).slice();
          st[axis] = v;
          s.start = st;
          return o;
        },
      });
  }
  if (what.includes("sections"))
    for (const h of skinHandles(op))
      if (h.name !== `${op.id}.length`)
        out.push(
          pathHandle(op, [h.path], h.name.replace(`${op.id}.`, `${part}.`), b),
        );
  return out;
}
