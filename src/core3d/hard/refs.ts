// Traced outlines by name in recipe params. Any outline param of a form or feature kind takes
// `{ ref: "<outline>", state?, picture?, offset?, simplify?, clean? }`: the accepted outline in
// metres, in its view's plane, at its traced place (the world origin's picture pixel is an
// evaluator option). Before a step runs, its refs are replaced by plain numbers:
// - stack blocks and profiles: the loop in the view's plane (plane defaults to the view);
// - features: the host face that the view sees at the outline's centre (found by a ray along
//   the view), the loop mapped onto that face, and an `offset_from` point at its centre;
//   `at: { ref }` places a feature's centre on a traced outline's centre;
// - patterns: `refs: [names]` (or two names and `count`) become points on the face;
// - union: `weld` defaults to the reference tolerance when refs are in use.
// Each step that used a ref gets one reply line per ref (`refLines`).

import type { Cad, Vec3 } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import { robustLoop } from "../kernel/exact/loop-clean.ts";
import { Part } from "../kernel/exact/part.ts";
import { PLANES } from "../kernel/exact/section.ts";
import type { LoopSpec, PlaneName, V2 } from "../kernel/exact/section.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import {
  Geometry,
  describeDirection,
  fmtP,
  partMesh,
  pointTriangle,
} from "../place/index.ts";
import { placedOutline } from "../ref/placed.ts";
import { project as projectPersp } from "../ref/perspective.ts";
import { pictureOfWorld, resolvePicturePoints } from "./picture-points.ts";
import { facesByWay } from "./face-words.ts";
import { namesOf, ownerOf, unknownFaceHint } from "./face-names.ts";
import { faceOrPiece } from "./face-piece.ts";
import type { PlacedOutline, RefSource } from "../ref/placed.ts";

/** Evaluator options for traced outlines. */
export interface RefOptions {
  /** The reference set, or an asset document holding one. */
  refs?: RefSource;
  /** Other reference sets, by the `state` a ref names. */
  states?: Record<string, RefSource>;
  /** Picture pixel of the world origin, per picture name or one for all (default the picture centre). */
  origin_px?: V2 | Record<string, V2>;
  /** Default union weld when refs are in use, metres (default 0.0005). */
  weld?: number;
}

export interface RefSpec {
  ref: string;
  state?: string;
  picture?: string;
  /** Grow (positive) or shrink (negative), metres. */
  offset?: number;
  /** Smallest feature, metres (the kernel's simplify). */
  simplify?: number;
  /** Sides shorter than this are merged, metres (default 0.0002). */
  clean?: number;
  /** A band round the outline (an opening): offset is its width, the opening stays open. */
  ring?: boolean;
  /** A ring's inner edge: the opening grown by this much (metres, default 0: the opening's own edge). */
  inner?: number;
}

export const isRef = (v: unknown): v is RefSpec =>
  !!v &&
  typeof v === "object" &&
  typeof (v as { ref?: unknown }).ref === "string";

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [
  a[0] + b[0] * k,
  a[1] + b[1] * k,
  a[2] + b[2] * k,
];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** World axes of a plane: u (picture right), v (picture up), n (towards the viewer). */
export function planeAxes(plane: PlaneName): { u: Vec3; v: Vec3; n: Vec3 } {
  const f = PLANES[plane];
  return {
    u: f.xDir as Vec3,
    v: cross(f.normal as Vec3, f.xDir as Vec3),
    n: f.normal as Vec3,
  };
}

const lines = new WeakMap<Part, string[]>();
/** The reply lines of the refs a step resolved (which face, where). */
export const refLines = (p: Part): string[] => lines.get(p) ?? [];
/** Adds one reply line to a step's result (a kind that changed what was asked says so). */
export const addRefLine = (p: Part, line: string): void => {
  lines.set(p, [...(lines.get(p) ?? []), line]);
};

/** The parts an evaluator's refs know, as the build sees them (see `refContext`). */
export interface RefContext {
  /** Records `v` as step `id`'s latest part, as the step itself does when it runs here. */
  keep(id: string, v: unknown): void;
  /** Lookups past a step's own input so far. */
  readonly outer: number;
  /** Forgets every part (a worker between tasks). */
  clear(): void;
}

const contexts = new WeakMap<object, Ctx>();

/** The ref context of kinds wrapped by `withRefs` (undefined for other kinds). */
export function refContext(kinds: object): RefContext | undefined {
  const c = contexts.get(kinds);
  if (!c) return undefined;
  return {
    keep: (id, v) => c.keep(id, v),
    get outer() {
      return c.outer;
    },
    clear: () => c.parts.clear(),
  };
}

class Ctx {
  readonly opts: RefOptions;
  /** The latest part each step built in this evaluator (latest last), for picture points and joins. */
  readonly parts = new Map<string, Part>();
  /**
   * Lookups that went past the step's own input (a face or body of another step): a result
   * computed apart from this evaluator (a worker's) is not used when it made any.
   */
  outer = 0;
  constructor(opts: RefOptions) {
    this.opts = opts;
  }
  keep(id: string, v: unknown): void {
    if (!(v instanceof Part)) return;
    this.parts.delete(id);
    this.parts.set(id, v);
  }
  /** A built part that carries this face name: the host first, then the latest step that has it. */
  withFace(name: string, host?: Part): Part | undefined {
    const has = (p: Part) => {
      try {
        const ns = p.names();
        return (
          ns.includes(name) || ns.some((n) => n.replace(/#\d+$/, "") === name)
        );
      } catch {
        return false;
      }
    };
    if (host && has(host)) return host;
    this.outer++;
    for (const p of [...this.parts.values()].reverse()) if (has(p)) return p;
    return undefined;
  }
  /** The latest part of step `id` (a lookup past the step's input). */
  other(id: string): Part | undefined {
    this.outer++;
    return this.parts.get(id);
  }
  get active(): boolean {
    return !!this.opts.refs || !!this.opts.states;
  }
  lookup(r: RefSpec, where: string): PlacedOutline {
    const src = r.state ? this.opts.states?.[r.state] : this.opts.refs;
    if (!src)
      throw new KernelError(
        "ref.state",
        `${where}: ref "${r.ref}" needs a reference set${r.state ? ` for state "${r.state}"` : ""}, and the evaluator has none.`,
        "",
        r.state
          ? `give buildEvaluator(cad, { states: { "${r.state}": <reference set> } })`
          : "give buildEvaluator(cad, { refs: <reference set or tracing document> })",
      );
    try {
      return placedOutline(src, r.ref, {
        picture: r.picture,
        origin_px: this.opts.origin_px,
      });
    } catch (e) {
      throw new KernelError(
        "ref.name",
        `${where}: ${(e as Error).message.replace(/ Fix: .*$/, "")}`,
        "",
        (e as { retry?: string }).retry ?? "",
      );
    }
  }
  /** The ref as a clean loop in its view's plane (offset and simplify applied). */
  loop(
    r: RefSpec,
    where: string,
    notes: string[],
  ): { loop: LoopSpec; plane: PlaneName; po: PlacedOutline } {
    const po = this.lookup(r, where);
    if (!po.closed)
      throw new KernelError(
        "ref.open",
        `${where}: outline "${r.ref}" is open; a section needs a closed outline.`,
        "",
        "trace it closed, or use it as a point (at: { ref })",
      );
    const base = {
      ...(po.loop as unknown as LoopSpec),
      ...(r.simplify ? { simplify: r.simplify } : {}),
    };
    const c = robustLoop(base, { tol: r.clean, offset: r.offset });
    notes.push(
      `"${r.ref}" (${po.view} view, ${po.loop.segments.length} sides${c.notes.length ? `; ${c.notes.join("; ")}` : ""}) at ${fmtP2(po.centre)} m in the ${po.plane} plane${po.origin_from === "picture centre" ? " (origin: picture centre; give origin_px to set it)" : ""}`,
    );
    return { loop: c.loop, plane: po.plane as PlaneName, po };
  }
}

const fmtP2 = (p: V2) => `(${p.map((v) => v.toFixed(4)).join(", ")})`;

/** First triangle hit along a ray: its region and distance. */
function firstHit(
  m: RegionMesh,
  o: Vec3,
  d: Vec3,
): { region: number; t: number } | null {
  const P = m.positions;
  const T = m.triangles;
  let best: { region: number; t: number } | null = null;
  for (let t = 0; t < T.length / 3; t++) {
    const a: Vec3 = [P[T[t * 3] * 3], P[T[t * 3] * 3 + 1], P[T[t * 3] * 3 + 2]];
    const b: Vec3 = [
      P[T[t * 3 + 1] * 3],
      P[T[t * 3 + 1] * 3 + 1],
      P[T[t * 3 + 1] * 3 + 2],
    ];
    const c: Vec3 = [
      P[T[t * 3 + 2] * 3],
      P[T[t * 3 + 2] * 3 + 1],
      P[T[t * 3 + 2] * 3 + 2],
    ];
    const e1 = sub(b, a);
    const e2 = sub(c, a);
    const p = cross(d, e2);
    const det = dot(e1, p);
    if (Math.abs(det) < 1e-18) continue;
    const s = sub(o, a);
    const u = dot(s, p) / det;
    if (u < -1e-9 || u > 1 + 1e-9) continue;
    const q = cross(s, e1);
    const v = dot(d, q) / det;
    if (v < -1e-9 || u + v > 1 + 1e-9) continue;
    const k = dot(e2, q) / det;
    if (k > 1e-9 && (!best || k < best.t)) best = { region: m.region[t], t: k };
  }
  return best;
}

/** The face of `body` the view sees at plane point (u, v); its name and frame. */
function seenFace(
  body: Part,
  cad: Cad,
  plane: PlaneName,
  uv: V2,
  where: string,
  mesh?: RegionMesh,
  around: V2[] = [],
) {
  const ax = planeAxes(plane);
  const m = mesh ?? partMesh(cad, body);
  const big = 10;
  let at = add(add([0, 0, 0], ax.u, uv[0]), ax.v, uv[1]);
  const down: Vec3 = [-ax.n[0], -ax.n[1], -ax.n[2]];
  let h = firstHit(m, add(at, ax.n, big), down);
  // nothing at the centre (an opening over a hole the part already has): the face most
  // points just outside the outline see
  if (!h && around.length) {
    type Hit = NonNullable<ReturnType<typeof firstHit>>;
    const count = new Map<string, { n: number; at: Vec3; h: Hit }>();
    for (const q of around) {
      const a = add(add([0, 0, 0], ax.u, q[0]), ax.v, q[1]);
      const g = firstHit(m, add(a, ax.n, big), down);
      if (!g) continue;
      const k = m.regions[g.region].name.replace(/#\d+$/, "");
      const c = count.get(k);
      count.set(k, { n: (c?.n ?? 0) + 1, at: c?.at ?? a, h: c?.h ?? g });
    }
    const best = [...count.values()].sort((x, y) => y.n - x.n)[0];
    if (best) {
      h = best.h;
      at = best.at;
    }
  }
  if (!h)
    throw new KernelError(
      "ref.face",
      `${where}: seen from the ${plane} view, the part has no face at ${fmtP2(uv)} m.`,
      `the point ${fmtP(at)} m (any depth)`,
      "check the outline is over this part, or name the face",
    );
  // the face's name; a face in pieces (a swelled side) keeps the piece the view sees there,
  // whose frame the outline is mapped into (the feature then counts every piece as the face)
  const exact = m.regions[h.region].name;
  const baseName = exact.replace(/#\d+$/, "");
  const pieces = m.regions.filter(
    (r) => r.name.replace(/#\d+$/, "") === baseName,
  ).length;
  const name = pieces > 1 ? exact : baseName;
  const geo = new Geometry(m);
  const f = geo.face(name, where);
  if (dot(f.normal, ax.n) < 0.2)
    throw new KernelError(
      "ref.face",
      `${where}: the face the ${plane} view sees there, "${name}", faces ${describeDirection(f.normal)}, almost square to the view.`,
      `at ${fmtP(add(at, ax.n, big - h.t))} m`,
      "name the face (face: ...), or trace the outline on a view that looks at that face",
    );
  return { name, f, hit: add(at, ax.n, big - h.t), mesh: m };
}

/** Projects a plane point along the view onto a face's plane, in the face's (across, up). */
function ontoFace(
  plane: PlaneName,
  f: { normal: Vec3; frame: { origin: Vec3; across: Vec3; up: Vec3 } },
  p: V2,
  notes?: string[],
): V2 {
  const ax = planeAxes(plane);
  const P = add(add([0, 0, 0], ax.u, p[0]), ax.v, p[1]);
  const nn = dot(ax.n, f.normal);
  // a face the view sees edge on (a top face from the left): the view's line does not meet
  // it; the point keeps its place along the face and goes onto it along the face's own normal
  const edgeOn = Math.abs(nn) < 0.08;
  if (edgeOn && notes)
    notes.push(
      `the ${plane} view sees this face edge on: its points fix the place along the face; across it they take the view's centre plane, carried onto the face along its normal`,
    );
  const t = edgeOn ? 0 : dot(sub(f.frame.origin, P), f.normal) / nn;
  const Q0 = add(P, ax.n, t);
  const Q = edgeOn
    ? add(Q0, f.normal, dot(sub(f.frame.origin, Q0), f.normal))
    : Q0;
  const d = sub(Q, f.frame.origin);
  return [r6(dot(d, f.frame.across)), r6(dot(d, f.frame.up))];
}

function mapLoop(loop: LoopSpec, fn: (p: V2) => V2): LoopSpec {
  return {
    ...loop,
    start: fn(loop.start),
    segments: loop.segments.map((s) => {
      const o = { ...s } as Record<string, unknown>;
      o.to = fn(s.to);
      if ("through" in s) o.through = fn(s.through);
      return o as unknown as LoopSpec["segments"][number];
    }),
  };
}

function loopBounds(loop: LoopSpec): { min: V2; max: V2 } {
  const pts: V2[] = [loop.start];
  for (const s of loop.segments) {
    pts.push(s.to);
    if ("through" in s) pts.push(s.through);
  }
  return {
    min: [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))],
    max: [Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))],
  };
}

type Params = Record<string, unknown>;

const WORDS: [string, Vec3][] = [
  ["left", [1, 0, 0]],
  ["right", [-1, 0, 0]],
  ["top", [0, 1, 0]],
  ["bottom", [0, -1, 0]],
  ["front", [0, 0, 1]],
  ["back", [0, 0, -1]],
];

/** Direction words of a normal: "front", or "raked front-bottom" for a sloped one. */
export function directionWords(n: Vec3): string {
  const w = WORDS.map(([k, d]) => ({ k, s: dot(n, d) }))
    .filter((x) => x.s > 0.25)
    .sort((a, b) => b.s - a.s);
  if (!w.length) return "none";
  if (w[0].s > 0.97 || w.length === 1) return w[0].k;
  return `raked ${w
    .slice(0, 2)
    .map((x) => x.k)
    .join("-")}`;
}

/** Every face of a part: name, direction words, size (m), centre (m). One line each. */
export function faceList(cad: Cad, p: Part): string[] {
  const geo = new Geometry(partMesh(cad, p));
  const all = geo.faceNames();
  const bases = [...new Set(all.map((n) => n.replace(/#\d+$/, "")))];
  const line = (n: string, label = n) => {
    const f = geo.face(n, "faces");
    return `${label}: ${f.planar ? directionWords(f.normal) : `curved, mostly ${directionWords(f.normal)}`}, ${f.width.toFixed(4)} x ${f.height.toFixed(4)} m, centre ${fmtP(add(add(f.frame.origin, f.frame.across, (f.across[0] + f.across[1]) / 2), f.frame.up, (f.up[0] + f.up[1]) / 2))}`;
  };
  // a face in pieces: one line for the whole name (features by that name use every piece),
  // then one per piece, so no name is left out and none throws
  return bases.flatMap((n) => {
    const pieces = all.filter((x) => x.replace(/#\d+$/, "") === n);
    if (pieces.length <= 1 || all.includes(n)) return [line(pieces[0] ?? n, n)];
    return [
      `${n}: ${pieces.length} pieces (one face for features: ${pieces.join(", ")})`,
      ...pieces.map((x) => `  ${line(x)}`),
    ];
  });
}

/**
 * A face by direction: `{ toward: [x, y, z] }` or a word ("front", "front_raked",
 * "raked front-bottom"): the flat face whose normal points most that way (largest area among
 * near ties). Refused when two faces of different parts tie.
 */
function faceToward(
  cad: Cad,
  body: Part,
  sel: unknown,
  where: string,
  near?: Vec3,
) {
  let dir: Vec3 | null = null;
  if (sel && typeof sel === "object" && Array.isArray((sel as Params).toward))
    dir = (sel as { toward: Vec3 }).toward;
  else if (typeof sel === "string" && !sel.includes(":")) {
    const parts = sel
      .replace(/^raked[ _]/, "")
      .replace(/_raked$/, "")
      .split(/[-_ ]/)
      .map((x) => WORDS.find(([k]) => k === x)?.[1]);
    if (parts.length && parts.every(Boolean)) {
      const s = parts.reduce((a, b) => add(a!, b!), [0, 0, 0] as Vec3) as Vec3;
      dir = s;
      if (/raked/.test(sel) && parts.length === 1) dir = null;
    }
  }
  if (!dir) return null;
  const L = Math.hypot(...dir) || 1;
  const d: Vec3 = [dir[0] / L, dir[1] / L, dir[2] / L];
  const geo = new Geometry(partMesh(cad, body));
  // a name the part knows: the whole face, or each piece of a face a feature split
  const known = new Set(body.names());
  const base = (n: string) => n.replace(/#\d+$/, "");
  const raked = typeof sel === "string" && /raked/.test(sel);
  // every piece is measured on its own; a piece of a known face answers with the face's name
  // (a feature by that name counts every piece). Curved faces count by their mean normal when
  // they bend little (a traced arc, a swelled side), after flat faces on a tie.
  const cands = geo
    .faceNames()
    .map((x) => ({
      n: known.has(base(x)) ? base(x) : x,
      f: geo.face(x, where),
    }))
    .filter((x) => x.f.planar || bendsLittle(geo, x.f))
    .filter((x) => !raked || Math.max(...x.f.normal.map(Math.abs)) < 0.97)
    .map((x) => ({ ...x, s: dot(x.f.normal, d) }))
    .filter((x) => x.s > 0.5)
    .sort((a, b) => b.s - a.s || b.f.area - a.f.area);
  if (!cands.length)
    throw new KernelError(
      "ref.face",
      `${where}: no face points ${JSON.stringify(sel)} (flat, or curved by at most about 20 degrees).`,
      "",
      "list the part's faces (faceList) and name one",
    );
  // outer faces first: the walls and floors of a cut only when no outer face points there;
  // then the largest face among those within a few degrees of the best direction
  // a stated place: the face that way seen first from outside at that place (a boss's top
  // over the side it stands on), when it is one of the candidates
  if (near) {
    const m = geo.mesh;
    const back: Vec3 = [-d[0], -d[1], -d[2]];
    // at the place, else the face most rays round it meet (a ring's centre lies in its opening)
    const e1 = cross(d, Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
    const L1 = Math.hypot(...e1) || 1;
    const u1: Vec3 = [e1[0] / L1, e1[1] / L1, e1[2] / L1];
    const u2 = cross(d, u1);
    const tries: Vec3[] = [near];
    for (const r of [0.003, 0.008, 0.015, 0.025])
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        tries.push(add(add(near, u1, r * Math.cos(a)), u2, r * Math.sin(a)));
      }
    let pick: (typeof cands)[number] | undefined;
    const votes = new Map<(typeof cands)[number], number>();
    for (const [i, q] of tries.entries()) {
      const h = firstHit(m, add(q, d, 0.5), back);
      if (!h) continue;
      const hn = m.regions[h.region].name;
      const c = cands.find((x) => x.n === hn || x.n === base(hn));
      if (!c) {
        if (i === 0) break;
        continue;
      }
      if (i === 0) {
        pick = c;
        break;
      }
      votes.set(c, (votes.get(c) ?? 0) + 1);
    }
    if (!pick && votes.size)
      pick = [...votes.entries()].sort((x, y) => y[1] - x[1])[0]![0];
    {
      const c = pick;
      if (c) {
        const others = cands.filter((x) => x !== c && x.s > c.s - 0.1).length;
        return { name: c.n, f: c.f, others, by: "place" as const };
      }
    }
  }
  const outer = cands.filter((c) => !/:(wall|floor)\b/.test(c.n));
  const pool = outer.length ? outer : cands;
  const top = pool.filter((c) => c.s > pool[0].s - 0.1);
  top.sort((a, b) => b.f.area - a.f.area);
  return {
    name: top[0].n,
    f: top[0].f,
    others: top.length - 1,
    by: "area" as const,
  };
}

/**
 * A curved face that bends little: its area is at most 1.06 times its extent seen along its
 * mean normal (a bend of about 20 degrees either way at most; a quarter round is 1.11).
 */
function bendsLittle(
  _geo: Geometry,
  f: { area: number; width: number; height: number },
): boolean {
  return f.area > 0 && f.area <= 1.06 * f.width * f.height;
}

/** Feature params with refs replaced. */
function featureParams(
  ctx: Ctx,
  cad: Cad,
  id: string,
  p: Params,
  body: Part | undefined,
  notes: string[],
  kind = "",
  seen: PlacedOutline[] = [],
): Params {
  const out: Params = { ...p };
  const where = `feature "${id}"`;
  let mesh: RegionMesh | undefined;
  if (body instanceof Part && p.face !== undefined) {
    const at0 = Array.isArray(p.at)
      ? (p.at[0] as Params | undefined)
      : undefined;
    const near =
      at0 &&
      at0.rel === "offset_from" &&
      Array.isArray(at0.point) &&
      at0.point.length === 3
        ? (at0.point as Vec3)
        : undefined;
    const t = faceToward(cad, body, p.face, where, near);
    if (t) {
      out.face = t.name;
      notes.push(
        `face ${JSON.stringify(p.face)} is "${t.name}" (${directionWords(t.f.normal)}, ${t.f.width.toFixed(4)} x ${t.f.height.toFixed(4)} m${t.by === "place" ? ", the face that way at the stated place" : ""}${t.others ? `; ${t.others} other face(s) point the same way` : ""})`,
      );
    }
  }
  const needBody = () => {
    if (!(body instanceof Part))
      throw new KernelError(
        "ref.input",
        `${where}: a ref needs input 0 to be an exact part.`,
        "",
        'give inputs: ["<body step>"]',
      );
    return body;
  };
  const host = (plane: PlaneName, uv: V2, around: V2[] = []) => {
    const b = needBody();
    const s = seenFace(b, cad, plane, uv, where, mesh, around);
    mesh = s.mesh;
    if (typeof out.face === "string" && out.face !== s.name) {
      const geo = new Geometry(s.mesh);
      const f = faceOrPiece(geo, s.mesh, out.face, where);
      return { name: out.face, f };
    }
    return { name: s.name, f: s.f };
  };
  const outline = (p.outline as Record<string, unknown> | undefined) ?? null;
  if (outline && isRef(outline)) {
    const { loop, plane, po } = ctx.loop(outline, where, notes);
    seen.push(po);
    // points 1, 3 and 6 mm outside the outline's corners, for an opening over a hole
    const outside = (q: V2, by: number): V2 => {
      const d = Math.hypot(q[0] - po.centre[0], q[1] - po.centre[1]) || 1;
      const k = 1 + by / d;
      return [
        po.centre[0] + (q[0] - po.centre[0]) * k,
        po.centre[1] + (q[1] - po.centre[1]) * k,
      ];
    };
    const corners = [loop.start, ...loop.segments.map((s) => s.to)];
    const h = host(
      plane,
      po.centre,
      [0.001, 0.003, 0.006].flatMap((by) => corners.map((q) => outside(q, by))),
    );
    const mapped = mapLoop(loop, (q) => ontoFace(plane, h.f, q));
    const b = loopBounds(mapped);
    const c: V2 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
    const centre = add(
      add(h.f.frame.origin, h.f.frame.across, c[0]),
      h.f.frame.up,
      c[1],
    );
    out.face = h.name;
    out.outline = { loop: mapped };
    if ((outline as { ring?: unknown }).ring === true) {
      out.ring = true;
    }
    if (
      (outline as { ring?: unknown }).ring === true &&
      (kind === "texture_cut" || kind === "boss")
    ) {
      // the opening itself, for kinds that keep out of it (a texture on the band, a raised band)
      const inner = ctx.loop(
        {
          ...(outline as RefSpec),
          offset: Number((outline as RefSpec).inner ?? 0),
          ring: false,
        },
        where,
        [],
      );
      out.holes = [
        { loop: mapLoop(inner.loop, (q) => ontoFace(plane, h.f, q)) },
      ];
    }
    out.at = [
      ...((Array.isArray(p.at) ? p.at : []) as unknown[]),
      {
        rel: "offset_from",
        point: centre.map(r6) as Vec3,
        by: [0, 0],
      },
    ];
    notes.push(
      `on face "${h.name}" (facing ${describeDirection(h.f.normal)}), centre ${fmtP(centre)} m`,
    );
  }
  if (isRef(p.at)) {
    const r = p.at;
    const po = ctx.lookup(r, where);
    seen.push(po);
    const plane = po.plane as PlaneName;
    const h = host(plane, po.centre);
    const q = ontoFace(plane, h.f, po.centre);
    const centre = add(
      add(h.f.frame.origin, h.f.frame.across, q[0]),
      h.f.frame.up,
      q[1],
    );
    out.face = h.name;
    out.at = [
      { rel: "offset_from", point: centre.map(r6) as Vec3, by: [0, 0] },
    ];
    notes.push(
      `at "${r.ref}" (${po.view} view): face "${h.name}", centre ${fmtP(centre)} m`,
    );
  }
  return out;
}

/** The face of a part nearest a world point (the region of the nearest triangle centre). */
function nearestFace(cad: Cad, body: Part, X: Vec3, where: string): string {
  const m = partMesh(cad, body);
  const P = m.positions;
  const T = m.triangles;
  let best = Infinity;
  let reg = -1;
  for (let t = 0; t < T.length / 3; t++) {
    const c: Vec3 = [0, 0, 0];
    for (let k = 0; k < 3; k++)
      for (let i = 0; i < 3; i++) c[i] += P[T[t * 3 + k] * 3 + i] / 3;
    const d = Math.hypot(...sub(c, X));
    if (d < best) {
      best = d;
      reg = m.region[t];
    }
  }
  if (reg < 0)
    throw new KernelError(
      "ref.face",
      `${where}: the part has no faces.`,
      "",
      "",
    );
  const name = m.regions[reg].name;
  const base = name.replace(/#\d+$/, "");
  return body.names().includes(base) ? base : name;
}

/** Pattern params: `refs` (names, or two names and `count`) become points on the face. */
function patternParams(
  ctx: Ctx,
  cad: Cad,
  id: string,
  p: Params,
  body: Part | undefined,
  notes: string[],
): Params {
  const layout = (p.layout ?? {}) as Params;
  const refs = (p.refs ?? layout.refs) as unknown;
  const where = `pattern "${id}"`;
  const sel = p.on ?? p.face;
  if (body instanceof Part && sel !== undefined) {
    const t = faceToward(cad, body, sel, where);
    if (t) {
      notes.push(
        `face ${JSON.stringify(sel)} is "${t.name}" (${directionWords(t.f.normal)}, ${t.f.width.toFixed(4)} x ${t.f.height.toFixed(4)} m)`,
      );
      p = { ...p, on: t.name };
      delete p.face;
    }
  }
  // a row by its first and last copy: { row: { first, last, count, view } }, each end a traced
  // outline's name ({ ref }) or a point [u, v] in metres in the view's plane (as outlines are placed)
  const row = (p.row ?? layout.row) as Params | undefined;
  if (row && typeof row === "object" && "first" in row) {
    const { row: _rw, ...prest } = p;
    const { row: _lrw, ...lrest } = layout;
    return patternParams(
      ctx,
      cad,
      id,
      {
        ...prest,
        layout: lrest,
        refs: [row.first, row.last].map((e) =>
          Array.isArray(e) ? { point: e, view: row.view } : e,
        ),
        count: row.count,
      },
      body,
      notes,
    );
  }
  if (!Array.isArray(refs)) return p;
  if (!(body instanceof Part))
    throw new KernelError(
      "ref.input",
      `${where}: refs need input 0 to be an exact part.`,
      "",
      'give inputs: ["<body step>"]',
    );
  const count = (p.count ?? layout.count) as number | undefined;
  // ends given as world points (picture points resolved before): face points directly
  const worlds = refs.map((r) =>
    r &&
    typeof r === "object" &&
    Array.isArray((r as { world?: unknown }).world)
      ? ((r as { world: Vec3 }).world as Vec3)
      : null,
  );
  if (worlds.some(Boolean)) {
    if (!worlds.every(Boolean))
      throw new KernelError(
        "ref.view",
        `${where}: mix of picture points and other ends.`,
        "",
        "give both ends as picture points ({ point, view, on }), or both as traced outlines",
      );
    let ws = worlds as Vec3[];
    if (count && count > 2 && ws.length === 2) {
      const [a, b] = ws as [Vec3, Vec3];
      ws = Array.from(
        { length: count },
        (_, k) => add(a, sub(b, a), k / (count - 1)).map(r6) as Vec3,
      );
    }
    const face =
      typeof (p.on ?? p.face) === "string"
        ? String(p.on ?? p.face)
        : nearestFace(cad, body, ws[0]!, where);
    const fm = partMesh(cad, body);
    const geo = new Geometry(fm);
    const f = faceOrPiece(geo, fm, face, where, ws[0]);
    const points = ws.map((w): V2 => [
      r6(dot(sub(w, f.frame.origin), f.frame.across)),
      r6(dot(sub(w, f.frame.origin), f.frame.up)),
    ]);
    const { refs: _r, count: _c, ...rest } = p;
    const { refs: _lr, count: _lc, ...lrest } = layout;
    notes.push(
      `${points.length} copies from picture points ${fmtP(ws[0]!)} to ${fmtP(ws[ws.length - 1]!)} m on face "${face}"`,
    );
    return {
      ...rest,
      on: face,
      at: [
        {
          rel: "offset_from",
          point: f.frame.origin.map(r6) as Vec3,
          by: [0, 0],
        },
      ],
      layout: { ...lrest, type: "points", points },
    };
  }
  const pos = refs.map(
    (r, k): Pick<PlacedOutline, "name" | "plane" | "view" | "centre"> => {
      const pt = (r as { point?: unknown }).point;
      if (Array.isArray(pt)) {
        const view = String((r as { view?: unknown }).view ?? "");
        if (!(view in PLANES) || pt.length !== 2)
          throw new KernelError(
            "ref.view",
            `${where}: point ${k + 1} needs [u, v] metres and view: one of ${Object.keys(PLANES).join(", ")}.`,
            "",
            'give row: { first: [u, v], last: [u, v], count: 7, view: "left" }',
          );
        return { name: `point ${k + 1}`, plane: view, view, centre: pt as V2 };
      }
      return ctx.lookup(
        typeof r === "string" ? { ref: r } : (r as RefSpec),
        where,
      );
    },
  );
  if (!pos.length)
    throw new KernelError(
      "ref.name",
      `${where}: refs is empty.`,
      "",
      'give refs: ["notch_1", "notch_2"]',
    );
  const plane = pos[0].plane as PlaneName;
  if (pos.some((x) => x.plane !== plane))
    throw new KernelError(
      "ref.view",
      `${where}: the refs lie on different views.`,
      pos.map((x) => `${x.name}: ${x.view}`).join(", "),
      "use outlines of one view",
    );
  let centres: V2[] = pos.map((x) => x.centre);
  if (count && count > 2 && centres.length === 2) {
    const [a, b] = centres;
    centres = Array.from({ length: count }, (_, k) => [
      r6(a[0] + ((b[0] - a[0]) * k) / (count - 1)),
      r6(a[1] + ((b[1] - a[1]) * k) / (count - 1)),
    ]);
  }
  const face =
    typeof (p.on ?? p.face) === "string"
      ? String(p.on ?? p.face)
      : seenFace(body, cad, plane, centres[0], where).name;
  const fm = partMesh(cad, body);
  const geo = new Geometry(fm);
  const f = faceOrPiece(geo, fm, face, where);
  // points are (across, up) on the face from the pattern's centre, put at the face's origin
  const edge: string[] = [];
  const points = centres.map((c) => ontoFace(plane, f, c, edge));
  if (edge.length) notes.push(`face "${face}": ${edge[0]}`);
  const { refs: _r, count: _c, ...rest } = p;
  const { refs: _lr, count: _lc, ...lrest } = layout;
  notes.push(
    `${points.length} copies at ${refs.length === 2 && count ? `"${pos[0].name}" to "${pos[1].name}"` : pos.map((x) => `"${x.name}"`).join(", ")} on face "${face}"`,
  );
  return {
    ...rest,
    on: face,
    at: [
      {
        rel: "offset_from",
        point: f.frame.origin.map(r6) as Vec3,
        by: [0, 0],
      },
    ],
    layout: { ...lrest, type: "points", points },
  };
}

/** Form params (stack blocks, profile outlines, sections, views and swell stations). */
function formParams(
  ctx: Ctx,
  kind: string,
  id: string,
  p: Params,
  notes: string[],
): Params {
  const where = `${kind} "${id}"`;
  if (kind === "stack" && Array.isArray(p.blocks))
    return {
      ...p,
      blocks: (p.blocks as Params[]).map((b) => {
        if (!isRef(b.outline)) return b;
        const { loop, plane } = ctx.loop(
          b.outline,
          `${where} block "${b.name}"`,
          notes,
        );
        return { ...b, outline: loop, plane: b.plane ?? plane };
      }),
    };
  if (kind === "profile") {
    const out: Params = { ...p };
    if (isRef(p.outline)) {
      const { loop, plane } = ctx.loop(p.outline, where, notes);
      out.outline = loop;
      out.plane = p.plane ?? plane;
    }
    const across = p.across as Params | undefined;
    if (across && typeof across === "object" && isRef(across.section)) {
      const { loop } = ctx.loop(across.section, `${where} section`, notes);
      out.across = { ...across, section: loop };
    }
    if (Array.isArray(p.views))
      out.views = (p.views as unknown[]).map((v) => {
        if (!isRef(v)) return v;
        const { loop, plane } = ctx.loop(v, `${where} view`, notes);
        return { outline: loop, plane };
      });
    if (Array.isArray(p.holes))
      out.holes = (p.holes as unknown[]).map((h, k) => {
        if (!isRef(h)) return h;
        const { loop, plane } = ctx.loop(h, `${where} hole ${k}`, notes);
        const want = (out.plane ?? p.plane ?? "left") as string;
        if (plane !== want)
          throw new KernelError(
            "ref.view",
            `${where}: hole "${h.ref}" is traced in the ${plane} plane, the outline in the ${want} plane.`,
            "",
            "use an opening traced on the same view as the outline",
          );
        return loop;
      });
    // a loop's inner outline, traced on the same view as the outline
    const lp = p.loop as Params | undefined;
    if (lp && typeof lp === "object" && isRef(lp.inner)) {
      const { loop, plane } = ctx.loop(lp.inner, `${where} loop inner`, notes);
      const want = (out.plane ?? p.plane ?? "left") as string;
      if (plane !== want)
        throw new KernelError(
          "ref.view",
          `${where}: loop inner "${lp.inner.ref}" is traced in the ${plane} plane, the outline in the ${want} plane.`,
          "",
          "use an opening traced on the same view as the outline",
        );
      out.loop = { ...lp, inner: loop };
    }
    if (Array.isArray(p.swell))
      out.swell = (p.swell as Params[]).map((s) => {
        if (!isRef(s.at)) return s;
        const po = ctx.lookup(s.at, `${where} swell`);
        return { ...s, at: po.centre[0] };
      });
    else if (p.swell && typeof p.swell === "object") {
      // the object form: stations along u or v; a picture point gives its place on that axis
      const sw = p.swell as Params;
      const k = sw.axis === "v" ? 1 : 0;
      if (Array.isArray(sw.stations))
        out.swell = {
          ...sw,
          stations: (sw.stations as Params[]).map((s) => {
            if (!isRef(s.at)) return s;
            const po = ctx.lookup(s.at, `${where} swell`);
            return { ...s, at: po.centre[k] };
          }),
        };
    }
    // a panel's region traced on the same view as the outline
    const panels = p.panel;
    if (panels && typeof panels === "object") {
      const want = (out.plane ?? p.plane ?? "left") as string;
      const one = (q: Params, k: number): Params => {
        if (!q || typeof q !== "object" || !isRef(q.region)) return q;
        const { loop, plane } = ctx.loop(
          q.region,
          `${where} panel ${k} region`,
          notes,
        );
        if (plane !== want)
          throw new KernelError(
            "ref.view",
            `${where}: panel region "${(q.region as { ref: string }).ref}" is traced in the ${plane} plane, the outline in the ${want} plane.`,
            "",
            "use a region traced on the same view as the outline",
          );
        return { ...q, region: loop };
      };
      out.panel = Array.isArray(panels)
        ? (panels as Params[]).map(one)
        : one(panels as Params, 0);
    }
    return out;
  }
  return p;
}

type AnyKind = (
  a: EvalArgs<unknown>,
) => EvalOutput<unknown> | Promise<EvalOutput<unknown>>;

const FEATURES = new Set([
  "texture_cut",
  "pocket",
  "step",
  "slot",
  "opening",
  "boss",
  "panel",
  "plate",
  "framed",
]);

/** The pieces of a face a cut split (`<name>#k`): centre and place words (front, rear, upper, lower, left, right). */
export function facePieces(
  cad: Cad,
  p: Part,
  base: string,
): { name: string; centre: Vec3; words: string[] }[] {
  const geo = new Geometry(partMesh(cad, p));
  const names = geo
    .faceNames()
    .filter((n) => n.replace(/#\d+$/, "") === base && n !== base);
  const out = names.map((n) => {
    const f = geo.face(n, "pieces");
    const c = add(
      add(f.frame.origin, f.frame.across, (f.across[0] + f.across[1]) / 2),
      f.frame.up,
      (f.up[0] + f.up[1]) / 2,
    );
    return { name: n, centre: c, words: [] as string[] };
  });
  if (out.length < 2) return out;
  const AX: [number, string, string][] = [
    [2, "front", "rear"],
    [1, "upper", "lower"],
    [0, "left", "right"],
  ];
  const spread = AX.map(([k]) => {
    const v = out.map((o) => o.centre[k]);
    return Math.max(...v) - Math.min(...v);
  });
  const big = Math.max(...spread);
  AX.forEach(([k, hi, lo], i) => {
    if (spread[i]! < Math.max(0.002, 0.2 * big)) return;
    const mean = out.reduce((s, o) => s + o.centre[k], 0) / out.length;
    for (const o of out) o.words.push(o.centre[k] >= mean ? hi : lo);
  });
  return out;
}

const piecesText = (ps: { name: string; centre: Vec3; words: string[] }[]) =>
  ps
    .map(
      (x) =>
        `${x.name.replace(/^.*#/, "#")} ${x.words.join(" ") || "(same place)"} at ${fmtP(x.centre)} m`,
    )
    .join(", ");

/**
 * A face piece by place: `{ face: "<name>", part: "front" | "rear" | "upper" | "lower" |
 * "left" | "right" (or two words), near?: [x, y, z] }`; plain names pass. A plain name that is in
 * pieces gets a reply line with each piece's place.
 */
function pieceSelect(
  cad: Cad,
  ctx: Ctx,
  host: Part | undefined,
  v: unknown,
  where: string,
  notes: string[],
): unknown {
  if (typeof v === "string") {
    if (!v.includes(":") || /#\d+$/.test(v)) return v;
    const p = ctx.withFace(v, host);
    if (!p) return v;
    let ps: ReturnType<typeof facePieces> = [];
    try {
      ps = facePieces(cad, p, v);
    } catch {
      return v;
    }
    if (ps.length > 1)
      notes.push(
        `face "${v}" is in ${ps.length} pieces: ${piecesText(ps)}; name one by place: { face: "${v}", part: "${ps[0]!.words[0] ?? "front"}" }`,
      );
    return v;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return v;
  const o = v as Params;
  if (
    typeof o.face !== "string" ||
    (o.part === undefined && o.near === undefined)
  )
    return v;
  const base = o.face.replace(/#\d+$/, "");
  const p = ctx.withFace(base, host);
  if (!p)
    throw new KernelError(
      "ref.face",
      `${where}: no part built so far has a face "${base}".`,
      "",
      "name a face listed in an earlier step's reply",
    );
  const ps = facePieces(cad, p, base);
  if (ps.length < 2) {
    notes.push(
      `face "${base}" is in one piece; part ${JSON.stringify(o.part ?? o.near)} not needed`,
    );
    return base;
  }
  let best = ps[0]!;
  if (Array.isArray(o.near)) {
    // the piece the point lies on (nearest of its triangles), not the nearest centre: an L-shaped
    // piece round a window has its centre off its own area
    const q = o.near as Vec3;
    const m = partMesh(cad, p);
    const P = m.positions;
    const T = m.triangles;
    const vx = (i: number): Vec3 => [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!];
    const dist = new Map<string, number>();
    for (let t = 0; t < T.length / 3; t++) {
      const n = m.regions[m.region[t]!]!.name;
      if (!ps.some((x) => x.name === n)) continue;
      const d = pointTriangle(
        q,
        vx(T[t * 3]!),
        vx(T[t * 3 + 1]!),
        vx(T[t * 3 + 2]!),
      );
      if (d < (dist.get(n) ?? Infinity)) dist.set(n, d);
    }
    best = ps
      .slice()
      .sort(
        (a, b) =>
          (dist.get(a.name) ?? Infinity) - (dist.get(b.name) ?? Infinity),
      )[0]!;
  } else {
    const words = String(o.part).split(/[ _-]+/);
    const known = ["front", "rear", "upper", "lower", "left", "right"];
    if (!words.every((w) => known.includes(w)))
      throw new KernelError(
        "ref.face",
        `${where}: part "${String(o.part)}" is not a place word.`,
        `pieces: ${piecesText(ps)}`,
        `give part: one or two of ${known.join(", ")}, or near: [x, y, z]`,
      );
    const AXK: Record<string, [number, number]> = {
      front: [2, 1],
      rear: [2, -1],
      upper: [1, 1],
      lower: [1, -1],
      left: [0, 1],
      right: [0, -1],
    };
    const score = (x: (typeof ps)[number]) =>
      words.reduce((s, w) => s + AXK[w]![1] * x.centre[AXK[w]![0]], 0);
    best = ps.slice().sort((a, b) => score(b) - score(a))[0]!;
  }
  notes.push(
    `face ${JSON.stringify(v)} is "${best.name}" (of ${ps.length} pieces: ${piecesText(ps)})`,
  );
  return best.name;
}

type JoinSpec = { to: string; gap: number; by: number };

/** `join: "<body>" | { to, gap?, by? } | [...]` on a body step; null when none (mirror's `join: true` is its own). */
function joinSpecs(v: unknown, id: string): JoinSpec[] | null {
  if (v === undefined || typeof v === "boolean") return null;
  const one = (x: unknown): JoinSpec => {
    if (typeof x === "string") return { to: x, gap: 0.02, by: 0.0005 };
    if (x && typeof x === "object" && typeof (x as Params).to === "string") {
      const o = x as Params;
      const gap = o.gap === undefined ? 0.02 : Number(o.gap);
      const by = o.by === undefined ? 0.0005 : Number(o.by);
      if (gap > 0 && gap <= 0.1 && by > 0 && by <= 0.01)
        return { to: String(o.to), gap, by };
    }
    throw new KernelError(
      "join.spec",
      `step "${id}": join is ${JSON.stringify(x)}.`,
      "",
      'give join: "<earlier body step>", or { to: "<step>", gap: 0.02, by: 0.0005 } (metres; gap up to 0.1)',
    );
  };
  return Array.isArray(v) ? v.map(one) : [one(v)];
}

const mmT = (v: number) => `${(v * 1000).toFixed(2)} mm`;

/**
 * Extends a body to meet another: its flat sides that face a flat side of `other` across at most
 * `gap` are carried over the gap and `by` into it (`Part.weldInto`). One reply line; refused
 * with the distance and the reason when nothing faces.
 */
function joinBody(
  cad: Cad,
  id: string,
  part: Part,
  other: Part | undefined,
  j: JoinSpec,
): string {
  if (!other)
    throw new KernelError(
      "join.to",
      `step "${id}": join names "${j.to}", which is not built before this step.`,
      "",
      "name a body step that comes earlier in the document (its id)",
    );
  const before = cad.distance(part.shape, other.shape);
  if (before < 1e-6)
    return `join "${j.to}": already touches it, nothing extended`;
  const r = part.weldInto(other, j.gap, j.by, `${id}_join`);
  if (!r.length) {
    const a = part.measure().bounds;
    const b = other.measure().bounds;
    throw new KernelError(
      "join.faces",
      `step "${id}": join "${j.to}": it stands ${mmT(before)} from "${j.to}", and no flat side of it faces a flat side of "${j.to}" within ${mmT(j.gap)} (sides must face each other within 10 degrees and overlap seen along their normal).`,
      `"${id}" spans ${fmtP(a.min as Vec3)} to ${fmtP(a.max as Vec3)} m; "${j.to}" spans ${fmtP(b.min as Vec3)} to ${fmtP(b.max as Vec3)} m`,
      before > j.gap
        ? `give join: { to: "${j.to}", gap: ${(Math.ceil(before * 1000 + 1) / 1000).toFixed(3)} }, or move the body`
        : "move or turn the body so a flat side faces the other, or bridge the gap with a bar",
    );
  }
  return `join "${j.to}": stood ${mmT(before)} from it; extended ${r.map((x) => `${x.face} over ${mmT(Math.max(0, x.gap))}`).join(", ")}, ${mmT(j.by)} into it`;
}

/** Wraps kinds so their refs are resolved before they run (unchanged when no ref is used). */
export function withRefs<K extends Record<string, AnyKind>>(
  cad: Cad,
  kinds: K,
  opts: RefOptions,
): K {
  const ctx = new Ctx(opts);
  const out: Record<string, AnyKind> = {};
  contexts.set(out, ctx);
  for (const [name, fn] of Object.entries(kinds)) {
    out[name] = (a) => {
      const p = (a.params ?? {}) as Params;
      const notes: string[] = [];
      const body = a.inputs[0]?.value as Part | undefined;
      const keep = (r: EvalOutput<unknown>) => {
        ctx.keep(a.op.id, r.value);
        return r;
      };
      // picture points ({ point: [px, py], view, on }) and spans, wherever a place is stated
      const host = body instanceof Part ? body : undefined;
      const sel = p.face ?? p.on;
      const resolvePts = (...xs: Parameters<typeof resolvePicturePoints>) => {
        try {
          return resolvePicturePoints(...xs);
        } catch (e) {
          throw withFaceNames(e, ctx, host);
        }
      };
      const pA = resolvePts(
        name,
        a.op.id,
        p,
        {
          cad,
          src: opts.refs,
          origin_px: opts.origin_px,
          host,
          get face() {
            if (typeof sel === "string" && sel.includes(":")) return sel;
            // a piece named by place: its face (the pieces share its plane)
            const fs = (sel as Params | undefined)?.face;
            if (typeof fs === "string" && fs.includes(":")) {
              // by place word or a metres point now; a picture point as `near` is not yet carried
              // through: the plain name (its pieces share one plane)
              const o = sel as Params;
              if (o.part === undefined && !Array.isArray(o.near)) return fs;
              const r = pieceSelect(
                cad,
                ctx,
                host,
                sel,
                `step "${a.op.id}"`,
                [],
              );
              return typeof r === "string" ? r : fs;
            }
            if (!host || sel === undefined) return undefined;
            return faceToward(cad, host, sel, `step "${a.op.id}"`)?.name;
          },
          partWithFace: (n) => ctx.withFace(n, host),
          partOf: (s) => ctx.other(s),
        },
        notes,
      );
      // a face piece named by place ({ face, part | near }); pieces of a plain name are listed
      let p0 = pA;
      if (name !== "union")
        for (const key of ["face", "on"]) {
          const v = p0[key];
          if (v === undefined) continue;
          const nv = Array.isArray(v)
            ? v.map((x) =>
                pieceSelect(cad, ctx, host, x, `step "${a.op.id}"`, notes),
              )
            : pieceSelect(cad, ctx, host, v, `step "${a.op.id}"`, notes);
          const same = Array.isArray(v)
            ? (nv as unknown[]).every((x, i) => x === v[i])
            : nv === v;
          if (!same) p0 = { ...p0, [key]: nv };
        }
      // join: "<other body>": the body is extended over the gap to meet it, once built
      const joins = joinSpecs(p0.join, a.op.id);
      let q: Params = p0;
      if (joins) {
        const { join: _j, ...rest } = p0;
        q = rest;
      }
      const joinAfter = (r: EvalOutput<unknown>) => {
        if (joins && r.value instanceof Part)
          for (const j of joins) {
            const other = ctx.other(j.to);
            notes.push(joinBody(cad, a.op.id, r.value, other, j));
          }
        return r;
      };
      const p1 = q;
      const seen: PlacedOutline[] = [];
      let res: ReturnType<typeof fn>;
      try {
        if (FEATURES.has(name))
          q = featureParams(ctx, cad, a.op.id, p1, body, notes, name, seen);
        else if (name === "pattern")
          q = patternParams(ctx, cad, a.op.id, p1, body, notes);
        else if (name === "stack" || name === "profile")
          q = formParams(ctx, name, a.op.id, p1, notes);
        else if (name === "union" && ctx.active && p1.weld === undefined)
          q = { ...p1, weld: opts.weld ?? 0.0005 };
        if (q === p && !notes.length) {
          const r0 = fn(a);
          return r0 instanceof Promise ? r0.then(keep) : keep(r0);
        }
        try {
          res = fn({ ...a, params: q as typeof a.params });
        } catch (e) {
          throw withPixels(e, seen);
        }
      } catch (e) {
        throw withWays(
          cad,
          withFaceNames(withPictureMove(e, p, opts), ctx, host),
          host,
        );
      }
      const tag = (r: EvalOutput<unknown>) => {
        joinAfter(r);
        // a cut that split its face: each piece's place, so the next step can name one
        if (
          FEATURES.has(name) &&
          typeof q.face === "string" &&
          r.value instanceof Part &&
          host
        ) {
          const base = q.face.replace(/#\d+$/, "");
          const count = (pt: Part) => {
            try {
              return pt.names().filter((n) => n.startsWith(`${base}#`)).length;
            } catch {
              return 0;
            }
          };
          if (count(r.value) > count(host)) {
            const ps = facePieces(cad, r.value, base);
            if (ps.length > 1)
              notes.push(
                `split face "${base}" into ${ps.length} pieces: ${piecesText(ps)}; name one by place: { face: "${base}", part: "${ps[0]!.words[0] ?? "front"}" }`,
              );
          }
        }
        keep(r);
        if (r.value instanceof Part && notes.length)
          lines.set(r.value, [...notes, ...(lines.get(r.value) ?? [])]);
        return r;
      };
      return res instanceof Promise ? res.then(tag) : tag(res);
    };
  }
  return out as K;
}

/** The first picture point stated anywhere in the params ({ point: [x, y], view | picture }). */
function firstPicturePoint(v: unknown): Params | null {
  if (!v || typeof v !== "object") return null;
  if (Array.isArray(v)) {
    for (const x of v) {
      const r = firstPicturePoint(x);
      if (r) return r;
    }
    return null;
  }
  const o = v as Params;
  const pt = o.point;
  if (
    Array.isArray(pt) &&
    pt.length === 2 &&
    pt.every((x) => typeof x === "number") &&
    (typeof o.view === "string" || typeof o.picture === "string")
  )
    return o;
  for (const x of Object.values(o)) {
    const r = firstPicturePoint(x);
    if (r) return r;
  }
  return null;
}

/**
 * A refusal that advises a move (overlap, past the face), on a statement placed by picture
 * points: the same move in that picture's pixels, so it can be read where the point was read.
 */
function withPictureMove(e: unknown, p: Params, opts: RefOptions): unknown {
  const mv = (e as { move?: { from: Vec3; to: Vec3 } }).move;
  if (!(e instanceof KernelError) || !mv || !opts.refs) return e;
  const spec = firstPicturePoint(p);
  if (!spec) return e;
  const a = pictureOfWorld(opts.refs, spec, mv.from, opts.origin_px);
  const b = pictureOfWorld(opts.refs, spec, mv.to, opts.origin_px);
  if (!a || !b) return e;
  const f = (q: V2) => `(${q[0].toFixed(1)}, ${q[1].toFixed(1)})`;
  const d: V2 = [b.px[0] - a.px[0], b.px[1] - a.px[1]];
  const text = `in picture "${a.pic}" the centre moves from ${f(a.px)} px to ${f(b.px)} px (by ${d[0] >= 0 ? "+" : ""}${d[0].toFixed(1)}, ${d[1] >= 0 ? "+" : ""}${d[1].toFixed(1)} px)`;
  const cause = e.message.split(" Where:")[0]!.split(" Fix:")[0]!;
  const out = new KernelError(
    e.code,
    cause,
    e.place,
    e.retry.replace(/(move its centre [^;]*?)(;|$)/, `$1, ${text}$2`),
  );
  for (const k of ["points", "move"] as const)
    (out as unknown as Params)[k] = (e as unknown as Params)[k];
  return out;
}

/**
 * A refusal for a face of a statement by a name that statement does not have (`p1:floor` where
 * it has `p1:floor.left` and `p1:floor.right`): its names and the nearest one are said, and the
 * fix names the nearest.
 */
function withFaceNames(e: unknown, ctx: Ctx, host: Part | undefined): unknown {
  if (!(e instanceof Error)) return e;
  const m =
    /(?:has a face|no face is named|no such face|is no face|names face|no face) "([^"]+:[^"]+)"/.exec(
      e.message,
    );
  if (!m || /its faces: /.test(e.message)) return e;
  const asked = m[1]!;
  const owner = ownerOf(asked) || asked.split(":")[0]!;
  const pool = new Set<string>();
  for (const p of [host, ctx.other(owner), ...ctx.parts.values()]) {
    if (!p) continue;
    try {
      for (const n of p.names()) pool.add(n);
    } catch {
      // a part of a library instance that stopped
    }
    if (namesOf(pool, owner).length) break;
  }
  if ([...pool].some((n) => n.replace(/#\d+$/, "") === asked)) return e;
  const hint = unknownFaceHint(pool, asked);
  if (!hint) return e;
  const k = e as { code?: string; place?: string; retry?: string };
  const cause = e.message.split(" Where:")[0]!.split(" Fix:")[0]!;
  return new KernelError(
    (k.code as KernelError["code"]) ?? "query.name",
    `${cause.replace(/\.$/, "")}: ${hint.text}.`,
    k.place ?? "",
    `name face "${hint.nearest}"${k.retry ? `; or ${k.retry}` : ""}`,
  );
}

/**
 * A refusal for a name that is no face: the largest face each way is added (a wrong name for the
 * top of a rail is answered with the top's own name).
 */
function withWays(cad: Cad, e: unknown, host: Part | undefined): unknown {
  if (
    !(e instanceof Error) ||
    !host ||
    !/no face is named/.test(e.message) ||
    /by the way they face/.test(e.message)
  )
    return e;
  try {
    const ways = facesByWay(new Geometry(partMesh(cad, host)));
    if (ways)
      e.message = e.message.replace(
        /no face is named ("[^"]*")\./,
        `no face is named $1 (the faces by the way they face: ${ways}; or name one by direction, "top").`,
      );
  } catch {
    // the list is a hint only
  }
  return e;
}

/** A world point in a placed outline's picture: pixels (the inverse of the outline's placing). */
export function pictureOf(po: PlacedOutline, p: Vec3): V2 {
  if (po.camera) {
    // a perspective picture: through its camera
    const q = projectPersp(po.camera, p as [number, number, number]);
    if (q) return q;
  }
  const ax = planeAxes(po.plane as PlaneName);
  const u = dot(p, ax.u);
  const v = dot(p, ax.v);
  const m = po.metres_per_px;
  // (a picture stored mirrored would run u the other way; placed outlines do not carry that flag)
  return [po.origin_px[0] + u / m, po.origin_px[1] - v / m];
}

/**
 * A feature refusal that names points (the face's border, the outline's point past it), on a
 * step whose outline came from a traced ref: the same points in that picture's pixels, so the
 * agent can find the edge on the picture it traced.
 */
function withPixels(e: unknown, seen: PlacedOutline[]): unknown {
  const pts = (e as { points?: { label: string; at: Vec3 }[] }).points;
  if (!(e instanceof Error) || !pts?.length || !seen.length) return e;
  const po = seen[0]!;
  const text = pts
    .map((p) => {
      const q = pictureOf(po, p.at);
      return `${p.label} at px (${q[0].toFixed(1)}, ${q[1].toFixed(1)})`;
    })
    .join(", ");
  const line = ` In picture "${po.picture}" (${po.view} view): ${text}.`;
  e.message = e.message.includes(" Fix: ")
    ? e.message.replace(" Fix: ", `${line} Fix: `)
    : e.message + line;
  return e;
}
