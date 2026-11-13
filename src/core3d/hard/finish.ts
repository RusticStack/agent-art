// Finish: chamfers and fillets as the last stage of a solid, in one statement. A `finish`
// step holds rules applied to the part before it; each rule picks edges by name, by face, by
// query (outer, inner), by direction, by length or by box, combined with and / or / not.
// Sizes are checked per edge before the library is called; a too-large size is refused per
// edge with the largest size its faces allow, or reduced per edge with `clamp`. When the
// library still refuses a set, it is applied by face, then edge by edge; what works is kept
// and every edge that failed is named with its place. New faces are `<step>:chamfer.<edge>`
// and `<step>:fillet.<edge>`.

import { CadError } from "../backends/cad.ts";
import type { Cad, ShapeRef, Vec3 } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { fmt, fmtP } from "../kernel/exact/errors.ts";
import type { Part } from "../kernel/exact/part.ts";
import type { EdgeItem, EdgeQuery } from "../kernel/exact/query.ts";
import { DIRECTION_WORDS } from "../place/frame.ts";

// ---------- grammar ----------

/**
 * An edge selection. A string is a shortcut: `outer` (convex edges), `inner` (concave),
 * `all`, a direction word (edges running that way: up, down, left, right, front, back,
 * forward, backward), an edge name or pattern (contains `|`), or a face name or pattern (all
 * its edges). An object combines its fields with and.
 */
export type Selection =
  | string
  | {
      edge?: string;
      face?: string;
      between?: [string, string];
      query?: "outer" | "inner" | "all";
      along?: string;
      /** Metres, [shortest, longest]. */
      length?: [number, number];
      /** Metres, [x0, y0, z0, x1, y1, z1]: edges lying inside. */
      box?: [number, number, number, number, number, number];
      and?: Selection[];
      or?: Selection[];
      not?: Selection;
    };

export interface FinishRule {
  /** Chamfer distance, metres. */
  chamfer?: number;
  /** Fillet radius, metres. */
  fillet?: number;
  /** Default `outer`. */
  edges?: Selection;
  except?: Selection;
  /** Reduce a too-large size per edge instead of refusing. */
  clamp?: boolean;
}

export interface FinishSpec {
  /** Omitted: the default rule, a 0.5 mm chamfer on every outer edge. */
  rules?: FinishRule[];
  /** Clamp for every rule. */
  clamp?: boolean;
}

export const DEFAULT_RULE: FinishRule = { chamfer: 0.0005, edges: "outer" };

export class FinishStepError extends Error {
  readonly code: string;
  constructor(code: string, cause: string, place: string, retry: string) {
    super(
      [cause, place ? `Where: ${place}.` : "", retry ? `Fix: ${retry}` : ""]
        .filter(Boolean)
        .join(" "),
    );
    this.code = code;
  }
}

const ALIASES: Record<string, keyof typeof DIRECTION_WORDS> = {
  forward: "front",
  backward: "back",
};
const dirOf = (w: string): Vec3 | null => {
  const k = (ALIASES[w] ?? w) as keyof typeof DIRECTION_WORDS;
  const d = DIRECTION_WORDS[k];
  return d ? ([...d] as Vec3) : null;
};

const SEL_KEYS = new Set([
  "edge",
  "face",
  "between",
  "query",
  "along",
  "length",
  "box",
  "and",
  "or",
  "not",
]);

// ---------- access to the part's edge table (no public kernel call for these yet) ----------

interface Limit {
  edge: string;
  at: Vec3;
  length: number;
  allows: number;
}
interface FaceNameRec {
  op: string;
  role: string;
  via: "history" | "geometry";
}
interface Inner {
  edgeTable(): { items: EdgeItem[]; refs: ShapeRef[]; faceIdx: number[][] };
  edgeLimits(idx: number[]): Limit[];
  sources(): unknown[];
  adopt(
    shape: ShapeRef,
    sources: unknown[],
    history: unknown,
    generated: { edge: ShapeRef; name: FaceNameRec }[],
  ): void;
  log: {
    op: string;
    kind: string;
    ms: number;
    faces: number;
    unnamed: number;
  }[];
  recs: { name: FaceNameRec | null; piece: number; pieces: number }[];
  faceCache: unknown;
  edgeCache: unknown;
  assignPieces(): void;
}
const inner = (p: Part) => p as unknown as Inner;

// ---------- selection ----------

class Resolver {
  readonly p: Part;
  readonly all: EdgeItem[];
  private convexDone = false;
  constructor(p: Part) {
    this.p = p;
    this.all = p.edges({}).items;
  }
  private query(q: EdgeQuery, what: string, strict: boolean): Set<string> {
    if (q.convexity && !this.convexDone) {
      this.p.edges({ convexity: "convex" });
      this.convexDone = true;
    }
    const r = this.p.edges(q);
    if (strict && !r.items.length)
      throw new FinishStepError(
        "finish.select",
        `No edge matches ${what}.`,
        r.note,
        "use an edge name from the part's edge list, a face name, or a query word (outer, inner, all)",
      );
    return new Set(r.items.map((e) => e.name));
  }
  resolve(s: Selection): Set<string> {
    if (typeof s === "string") {
      if (s === "outer")
        return this.query({ convexity: "convex" }, "outer", false);
      if (s === "inner")
        return this.query({ convexity: "concave" }, "inner", false);
      if (s === "all") return new Set(this.all.map((e) => e.name));
      const d = dirOf(s);
      if (d) return this.query({ along: d }, `direction ${s}`, false);
      if (s.includes("|")) return this.query({ name: s }, `edge "${s}"`, true);
      return this.query({ of: s }, `face "${s}"`, true);
    }
    if (!s || typeof s !== "object" || Array.isArray(s))
      throw new FinishStepError(
        "finish.select",
        `A selection is a string or an object, not ${JSON.stringify(s)}.`,
        "",
        'write "outer", an edge name "a|b", a face name, or { face: "recv:base.*", along: "up" }',
      );
    const bad = Object.keys(s).filter((k) => !SEL_KEYS.has(k));
    if (bad.length)
      throw new FinishStepError(
        "finish.select",
        `Selection field ${bad.map((k) => `"${k}"`).join(", ")} is unknown.`,
        JSON.stringify(s),
        `use ${[...SEL_KEYS].join(", ")}`,
      );
    const parts: Set<string>[] = [];
    if (s.edge !== undefined)
      parts.push(this.query({ name: s.edge }, `edge "${s.edge}"`, true));
    if (s.face !== undefined)
      parts.push(this.query({ of: s.face }, `face "${s.face}"`, true));
    if (s.between)
      parts.push(
        this.query(
          { between: s.between },
          `between "${s.between[0]}" and "${s.between[1]}"`,
          true,
        ),
      );
    if (s.query) parts.push(this.resolve(s.query));
    if (s.along !== undefined) {
      const d = dirOf(s.along);
      if (!d)
        throw new FinishStepError(
          "finish.select",
          `"${s.along}" is not a direction word.`,
          "",
          `use one of ${[...Object.keys(DIRECTION_WORDS), "forward", "backward"].join(", ")}`,
        );
      parts.push(this.query({ along: d }, `direction ${s.along}`, false));
    }
    if (s.length)
      parts.push(
        this.query({ length: s.length }, `length ${fmtP(s.length)} m`, false),
      );
    if (s.box) {
      const b = s.box;
      parts.push(
        this.query(
          {
            inBox: { min: [b[0], b[1], b[2]], max: [b[3], b[4], b[5]] },
            tolerance: 1e-5,
          },
          `box ${fmtP(b)} m`,
          false,
        ),
      );
    }
    if (s.and) for (const x of s.and) parts.push(this.resolve(x));
    if (s.or) {
      const u = new Set<string>();
      for (const x of s.or) for (const n of this.resolve(x)) u.add(n);
      parts.push(u);
    }
    if (s.not) {
      const no = this.resolve(s.not);
      parts.push(
        new Set(this.all.map((e) => e.name).filter((n) => !no.has(n))),
      );
    }
    if (!parts.length) return new Set();
    let out = parts[0];
    for (const p of parts.slice(1))
      out = new Set([...out].filter((n) => p.has(n)));
    return out;
  }
}

// ---------- the step ----------

export interface EdgeOutcome {
  edge: string;
  kind: "chamfer" | "fillet";
  asked: number;
  size: number;
  at: Vec3;
}

export interface FinishReport {
  step: string;
  asked: number;
  done: EdgeOutcome[];
  clamped: EdgeOutcome[];
  refused: (EdgeOutcome & { why: string })[];
  newFaces: number;
  closed: boolean;
}

const reports = new WeakMap<Part, FinishReport>();
const finishedBy = new WeakMap<Part, string>();

/** The report of a part a finish step made. */
export function finishReport(p: Part): FinishReport | undefined {
  return reports.get(p);
}

/** One line: edges asked, done, clamped, refused; new faces; closed. */
export function finishLine(r: FinishReport): string {
  return `finish "${r.step}": ${r.asked} edges asked, ${r.done.length} done, ${r.clamped.length} clamped, ${r.refused.length} refused; ${r.newFaces} new faces; ${r.closed ? "closed" : "NOT closed"}`;
}

/** The detail under the line: which edges were clamped and which were refused, and where. */
export function finishDetails(r: FinishReport, max = 8): string[] {
  const out: string[] = [];
  const list = <T>(xs: T[], f: (x: T) => string, head: string) => {
    if (!xs.length) return;
    out.push(
      `${head}: ${xs.slice(0, max).map(f).join("; ")}${xs.length > max ? `; and ${xs.length - max} more` : ""}`,
    );
  };
  list(
    r.clamped,
    (c) => `"${c.edge}" ${fmt(c.asked)} -> ${fmt(c.size)} m`,
    "clamped",
  );
  list(
    r.refused,
    (c) =>
      `"${c.edge}" (${c.kind} ${fmt(c.asked)} m) at ${fmtP(c.at)} m: ${c.why}`,
    "refused",
  );
  return out;
}

/** Where a point lies on the part, in frame words (left +X, up +Y, front +Z). */
export function placeWords(p: Part, at: Vec3): string {
  const b = p.measure().bounds;
  const words: string[] = [];
  const axes: [number, string, string][] = [
    [1, "top", "bottom"],
    [2, "front", "back"],
    [0, "left", "right"],
  ];
  for (const [k, hi, lo] of axes) {
    const c = (b.min[k] + b.max[k]) / 2;
    const h = (b.max[k] - b.min[k]) / 2 || 1;
    const t = (at[k] - c) / h;
    if (t > 1 / 3) words.push(hi);
    else if (t < -1 / 3) words.push(lo);
  }
  return words.length ? words.join(" ") : "middle";
}

const MARGIN = 0.9;
const floor5 = (v: number) => Math.floor(v * 1e5) / 1e5;

function check(spec: unknown): FinishSpec {
  const s = (spec ?? {}) as FinishSpec;
  const rules = s.rules ?? [DEFAULT_RULE];
  if (!Array.isArray(rules) || !rules.length)
    throw new FinishStepError(
      "finish.rule",
      "A finish step needs at least one rule.",
      "",
      'give rules: [{ chamfer: 0.0005, edges: "outer" }], or leave rules out for that default',
    );
  rules.forEach((r, i) => {
    const k =
      (r.chamfer !== undefined ? 1 : 0) + (r.fillet !== undefined ? 1 : 0);
    const v = r.chamfer ?? r.fillet;
    if (k !== 1 || typeof v !== "number" || !(v > 0))
      throw new FinishStepError(
        "finish.rule",
        `Rule ${i + 1} needs exactly one of chamfer or fillet, a size above 0 m.`,
        JSON.stringify(r),
        `{ chamfer: 0.0005, edges: "outer" } or { fillet: 0.002, edges: "up" }`,
      );
  });
  return { rules, clamp: s.clamp };
}

interface Want {
  edge: string;
  kind: "chamfer" | "fillet";
  asked: number;
  size: number;
  rule: number;
}

/** Apply one set of edges of one kind with per-edge sizes. Returns false if the library refuses. */
function applySet(
  cad: Cad,
  p: Part,
  step: string,
  kind: "chamfer" | "fillet",
  wants: Want[],
): boolean {
  const t = performance.now();
  const n = inner(p);
  const table = n.edgeTable();
  const idx = wants.map((w) => table.items.findIndex((e) => e.name === w.edge));
  if (idx.some((i) => i < 0)) return false;
  const edges = idx.map((i) => table.refs[i]);
  const sizes = wants.map((w) => w.size);
  let ok = false;
  p.scope.run(() => {
    try {
      const r =
        kind === "chamfer"
          ? cad.chamfer(p.shape, edges, sizes)
          : cad.fillet(p.shape, edges, sizes);
      if (!cad.isValid(r.shape) || cad.solidCount(r.shape) !== 1) return;
      const generated = wants.map((w, k) => ({
        edge: edges[k],
        name: { op: step, role: `${kind}.${w.edge}`, via: "history" as const },
      }));
      n.adopt(r.shape, n.sources(), r.history, generated);
      // corner patches where finishes meet belong to no single edge: name them <kind>.corner
      let renamed = false;
      for (const rec of n.recs)
        if (
          rec.name &&
          rec.name.op === step &&
          rec.name.via === "geometry" &&
          rec.name.role.startsWith(`${kind}.`)
        ) {
          rec.name = { ...rec.name, role: `${kind}.corner` };
          renamed = true;
        }
      if (renamed) {
        for (const rec of n.recs) {
          rec.piece = 0;
          rec.pieces = 1;
        }
        n.faceCache = null;
        n.edgeCache = null;
        n.assignPieces();
      }
      ok = true;
    } catch (e) {
      if (!(e instanceof CadError)) throw e;
    }
  });
  if (ok)
    n.log.push({
      op: step,
      kind,
      ms: performance.now() - t,
      faces: p.names().length,
      unnamed: p.unnamedCount,
    });
  return ok;
}

/** Can this edge alone take this size on the part as it is now (tried on a copy)? */
function worksAlone(cad: Cad, p: Part, w: Want, size: number): boolean {
  const c = p.copy();
  try {
    return applySet(cad, c, "probe", w.kind, [{ ...w, size }]);
  } finally {
    c.dispose();
  }
}

/** Largest size up to `start` that this edge alone takes (a few halvings), or null. */
function largestAlone(
  cad: Cad,
  p: Part,
  w: Want,
  start: number,
): number | null {
  let v = floor5(start);
  for (let k = 0; k < 5 && v >= 1e-5; k++) {
    if (worksAlone(cad, p, w, v)) return v;
    v = floor5(v / 2);
  }
  return null;
}

/** Runs a finish step on a copy of `input`; throws when a size is too large and clamp is off. */
export function runFinish(
  cad: Cad,
  step: string,
  input: Part,
  specIn: unknown,
): Part {
  const spec = check(specIn);
  const rules = spec.rules!;
  const p = input.copy();
  try {
    // 1. resolve every rule on the part before the step; an edge two rules pick takes the later
    const res = new Resolver(p);
    const claim = new Map<string, number>();
    rules.forEach((r, i) => {
      const got = res.resolve(r.edges ?? "outer");
      if (r.except !== undefined)
        for (const n of res.resolve(r.except)) got.delete(n);
      for (const n of got) claim.set(n, i);
    });
    const byName = new Map(res.all.map((e) => [e.name, e]));
    const wants: Want[] = [...claim].map(([edge, i]) => {
      const r = rules[i];
      const kind = r.chamfer !== undefined ? "chamfer" : "fillet";
      const v = (r.chamfer ?? r.fillet) as number;
      return { edge, kind, asked: v, size: v, rule: i };
    });
    const report: FinishReport = {
      step,
      asked: wants.length,
      done: [],
      clamped: [],
      refused: [],
      newFaces: 0,
      closed: true,
    };
    // 2. sizes checked per edge against what its two faces allow (co-selected edges share a face)
    const table = inner(p).edgeTable();
    const tooLarge: { w: Want; allows: number }[] = [];
    for (const kind of ["chamfer", "fillet"] as const) {
      const set = wants.filter((w) => w.kind === kind);
      if (!set.length) continue;
      const lim = inner(p).edgeLimits(
        set.map((w) => table.items.findIndex((e) => e.name === w.edge)),
      );
      set.forEach((w, k) => {
        const allows = lim[k].allows;
        if (allows <= w.asked) {
          const clamp = rules[w.rule].clamp ?? spec.clamp ?? false;
          if (clamp) {
            w.size = floor5(allows * MARGIN);
            report.clamped.push({
              edge: w.edge,
              kind,
              asked: w.asked,
              size: w.size,
              at: byName.get(w.edge)!.mid,
            });
          } else tooLarge.push({ w, allows });
        }
      });
    }
    if (tooLarge.length) {
      const lines = tooLarge.slice(0, 8).map(({ w, allows }) => {
        const e = byName.get(w.edge)!;
        const best = largestAlone(
          cad,
          p,
          w,
          Math.min(w.asked, allows * MARGIN),
        );
        return `"${w.edge}" (${placeWords(p, e.mid)}, ${fmt(e.length)} m long): asked ${fmt(w.asked)} m, ${best !== null ? `largest that works ${fmt(best)} m` : "no size down to 0.00001 m works"}`;
      });
      const more =
        tooLarge.length > 8 ? `; and ${tooLarge.length - 8} more` : "";
      const sizes = Object.fromEntries(
        tooLarge
          .slice(0, 3)
          .map(({ w, allows }) => [w.edge, floor5(allows * MARGIN)]),
      );
      throw new FinishStepError(
        "finish.size",
        `finish "${step}": the size is too large for ${tooLarge.length} of ${wants.length} edges.`,
        lines.join("; ") + more,
        `add clamp: true to the step (each of these edges gets the largest size it allows), or leave them out with except: ${JSON.stringify({ or: Object.keys(sizes) })}`,
      );
    }
    // 3. apply: largest sizes first; a refused set is retried by face, then edge by edge
    const faces0 = p.names().length;
    const groups: Want[][] = [];
    for (const r of rules.map((_, i) => i)) {
      const g = wants.filter((w) => w.rule === r);
      if (g.length) groups.push(g);
    }
    groups.sort(
      (a, b) =>
        Math.max(...b.map((w) => w.size)) - Math.max(...a.map((w) => w.size)),
    );
    const outcome = (w: Want): EdgeOutcome => ({
      edge: w.edge,
      kind: w.kind,
      asked: w.asked,
      size: w.size,
      at: byName.get(w.edge)!.mid,
    });
    const present = (w: Want) =>
      inner(p)
        .edgeTable()
        .items.some((e) => e.name === w.edge);
    for (const g of groups) {
      const live = g.filter((w) => {
        if (present(w)) return true;
        report.refused.push({
          ...outcome(w),
          why: "an earlier rule's finish removed this edge",
        });
        return false;
      });
      if (!live.length) continue;
      const kind = live[0].kind;
      if (applySet(cad, p, step, kind, live)) {
        report.done.push(...live.map(outcome));
        continue;
      }
      // by face: each edge goes with the face most of the set shares
      const uses = new Map<string, number>();
      for (const w of live)
        for (const f of byName.get(w.edge)!.faces)
          uses.set(f, (uses.get(f) ?? 0) + 1);
      const byFace = new Map<string, Want[]>();
      for (const w of live) {
        const [a, b] = byName.get(w.edge)!.faces;
        const f = (uses.get(b) ?? 0) > (uses.get(a) ?? 0) ? b : a;
        byFace.set(f, [...(byFace.get(f) ?? []), w]);
      }
      for (const fw of byFace.values()) {
        const still = fw.filter(present);
        if (still.length > 1 && applySet(cad, p, step, kind, still)) {
          report.done.push(...still.map(outcome));
          continue;
        }
        for (const w of still) {
          if (applySet(cad, p, step, kind, [w])) report.done.push(outcome(w));
          else {
            const e = byName.get(w.edge)!;
            const best = largestAlone(cad, p, w, w.size / 2);
            report.refused.push({
              ...outcome(w),
              why: `the library refused it at the ${placeWords(p, e.mid)}${best !== null ? `; ${fmt(best)} m works alone` : ""}`,
            });
          }
        }
      }
    }
    const m = p.measure();
    report.closed = m.closed && m.solids === 1;
    report.newFaces = p.names().length - faces0;
    reports.set(p, report);
    finishedBy.set(p, step);
    return p;
  } catch (e) {
    p.dispose();
    throw e;
  }
}

/** The finish kind for a document evaluator (merge with the exact and form kinds). */
export function finishKinds(cad: Cad) {
  type A = EvalArgs<unknown>;
  return {
    finish: (a: A): EvalOutput<Part> => {
      if (a.op.stage !== "finish")
        throw new FinishStepError(
          "finish.stage",
          `finish "${a.op.id}" is in stage "${a.op.stage}"; a finish step is the last stage of its solid.`,
          `solid "${a.op.solid}"`,
          `add it with stage: "finish" (addOps puts it after every form and features step)`,
        );
      const body = a.inputs[0]?.value as Part | undefined;
      if (!body)
        throw new FinishStepError(
          "finish.input",
          `finish "${a.op.id}" needs input 0: the part to finish.`,
          `inputs ${JSON.stringify(a.op.inputs)}`,
          `give inputs: ["<id of the last form or features step>"]`,
        );
      const p = runFinish(cad, a.op.id, body, a.params);
      return { value: p, names: [...new Set(p.names())] };
    },
  } satisfies Record<string, (a: A) => EvalOutput<Part>>;
}

/**
 * Wraps other kinds so a step that runs on a finished part either keeps the finish faces'
 * names or says to move the finish step after it.
 */
export function afterFinish<K extends Record<string, AnyKind>>(kinds: K): K {
  const out: Record<string, AnyKind> = {};
  for (const [name, fn] of Object.entries(kinds)) {
    if (name === "finish") {
      out[name] = fn;
      continue;
    }
    out[name] = (a) => {
      const src = a.inputs
        .map((i) => i.value as Part | undefined)
        .find((v) => v && finishedBy.has(v));
      if (!src) return fn(a);
      const fin = finishedBy.get(src)!;
      const move = `moveOp(doc, "${fin}", { after: "${a.op.id}" }), and set the finish step's input to "${a.op.id}"`;
      const fail = (e: unknown): never => {
        throw new FinishStepError(
          "finish.order",
          `${a.op.kind} "${a.op.id}" failed on the finished part from "${fin}": ${(e as Error).message}`,
          "",
          `finish last: ${move}`,
        );
      };
      let res: EvalOutput<any> | Promise<EvalOutput<any>>;
      try {
        res = fn(a);
      } catch (e) {
        return fail(e);
      }
      return res instanceof Promise
        ? res.then((r) => keepNames(r, src, fin, a, move), fail)
        : keepNames(res, src, fin, a, move);
    };
  }
  return out as K;
}

type AnyKind = (a: EvalArgs<any>) => EvalOutput<any> | Promise<EvalOutput<any>>;

function keepNames(
  r: EvalOutput<any>,
  src: Part,
  fin: string,
  a: EvalArgs<any>,
  move: string,
): EvalOutput<any> {
  {
    {
      const p = r.value as Part;
      const had = new Set(
        src
          .names()
          .filter((n) => n.startsWith(`${fin}:`))
          .map(baseName),
      );
      const kept = new Set(
        p
          .names()
          .filter((n) => n.startsWith(`${fin}:`))
          .map(baseName),
      );
      const lost = [...had].filter((n) => !kept.has(n));
      if (lost.length) {
        p.dispose();
        throw new FinishStepError(
          "finish.order",
          `${a.op.kind} "${a.op.id}" removes ${lost.length} finish faces of "${fin}" (${lost.slice(0, 3).join(", ")}${lost.length > 3 ? " ..." : ""}).`,
          "",
          `finish last: ${move}`,
        );
      }
      finishedBy.set(p, fin);
      return r;
    }
  }
}

const baseName = (n: string) => n.replace(/#\d+$/, "");

/** Help for the finish kind, with a worked example. */
export const FINISH_HELP = [
  "finish (stage finish, last step of a solid; input 0 the part). Sizes in metres. Rules: [{ chamfer | fillet: size, edges: <selection>, except?: <selection>, clamp? }].",
  'Selections: "outer" (convex edges), "inner" (concave), "all", a direction word (edges running up, down, left, right, front, back, forward, backward), an edge name "a|b" (patterns with *), a face name (all its edges, patterns with *). Objects: { edge, face, between: ["recv.*", "base.*"], query, along, length: [min, max], box: [x0,y0,z0,x1,y1,z1] } combine with and; { and: [...] }, { or: [...] }, { not: ... }.',
  'Example: { rules: [{ chamfer: 0.0005, edges: "outer", except: { or: ["recv:base.top|recv:cover.bottom", "recv:nose.end|recv:nose.top"] } }, { fillet: 0.002, edges: { face: "recv:grip.*", along: "up" } }] }. An edge two rules pick takes the later rule. No rules: a 0.5 mm chamfer on every outer edge.',
  "Sizes are checked per edge first: too large is refused with each edge's name, place and the largest size that works; clamp: true reduces those edges instead. Larger sizes are applied first; a set the library refuses is applied by face, then edge by edge, and the reply names every edge that failed.",
  "New faces: <step>:chamfer.<edge> and <step>:fillet.<edge>. A cut or feature after the finish keeps these names or is refused with the moveOp call that puts the finish last.",
].join("\n");
