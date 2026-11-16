// Finish: chamfers and fillets as the last stage of a solid, in one statement. A `finish`
// step holds rules applied to the part before it; each rule picks edges by name, by face, by
// query (outer, inner), by direction, by length or by box, combined with and / or / not.
// Sizes are checked per edge before the library is called; a too-large size is refused per
// edge with the largest size its faces allow, or reduced per edge with `clamp`. When the
// library still refuses a set, it is applied by face, then edge by edge; what works is kept
// and every edge that failed is named with its place. New faces are `<step>:chamfer.<edge>`
// and `<step>:fillet.<edge>`.

import type { Cad, ShapeRef, Vec3 } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError, fmt, fmtP } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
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
  /**
   * true: list every refused edge in the reply (default: grouped by reason when there are many).
   * "include": also finish the edges of fine detail, which are left out by default (texture
   * cells, knurl, teeth, rings, pattern copies under FINE_PATTERN, edges under FINE_SHORT x size).
   */
  detail?: boolean | "include";
}

/** Pattern copies smaller than this (metres, across their edges) are fine detail. */
export const FINE_PATTERN = 0.004;
/** Edges shorter than this multiple of their finish size are fine detail. */
export const FINE_SHORT = 0.5;

export const DEFAULT_RULE: FinishRule = { chamfer: 0.0005, edges: "outer" };

/** A refused finish step: a `KernelError` with a `finish.*` code. */
export class FinishStepError extends KernelError {}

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

// ---------- selection ----------

/**
 * An edge between two facets of a pillowed piece (`shaped.ts`): two pillow facets, a facet and
 * the middle, or two pieces of the middle. The facets are the shape; "outer" and "inner" leave
 * them out (a chamfer there would only add faces).
 */
export function facetEdge(name: string): boolean {
  const [a, b] = name
    .replace(/#\d+$/, "")
    .split("|")
    .map((f) => f.replace(/#\d+$/, ""));
  if (!a || !b) return false;
  const pil = (f: string) => /:(pillow|border)_[a-z]+$/.test(f);
  const mid = (f: string) => /:side_[a-z]+$/.test(f);
  // a bar lying on a face (details.ts): its facets and its foot are the shape
  const bar = (f: string) => /:ridge_(top|foot)$/.test(f);
  const opA = a.split(":")[0];
  const opB = b.split(":")[0];
  if (opA !== opB) return false;
  if (bar(a) && bar(b) && (a.endsWith("foot") || b.endsWith("foot") || a === b))
    return true;
  return (
    (pil(a) && (pil(b) || mid(b))) || (pil(b) && mid(a)) || (a === b && mid(a))
  );
}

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
      if (s === "outer" || s === "inner")
        return new Set(
          [
            ...this.query(
              { convexity: s === "outer" ? "convex" : "concave" },
              s,
              false,
            ),
          ].filter((n) => !facetEdge(n)),
        );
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
  /** Clamped after the library refused the size asked (not by its faces' room). */
  smaller?: boolean;
  /** Gone under the finish of its neighbours (their corner patch covers it). */
  covered?: boolean;
}

export interface FinishReport {
  step: string;
  asked: number;
  done: EdgeOutcome[];
  clamped: EdgeOutcome[];
  refused: (EdgeOutcome & { why: string })[];
  newFaces: number;
  closed: boolean;
  /** Every refused edge listed in the reply, not grouped. */
  detail?: boolean;
  /** Edges of fine detail left as cut, by group ("texture grip_panel": 300). */
  fine?: { group: string; count: number }[];
  /** Peak library memory during the step (bytes) and the step's time (ms). */
  peak?: number;
  ms?: number;
  /** The finish ran on a new library instance; the build's instance held this much (bytes). */
  build?: number;
  /** Seconds spent moving the part to the new instance and back. */
  moveMs?: number;
  /** Library memory (bytes) and live library objects of the part after each stage of the step. */
  stages?: { stage: string; ms: number; bytes: number; objects: number }[];
  /**
   * Finished part by part before a union: the parts, and the edges left as joined (their middle
   * lies on or inside another part, where the union buries or merges them).
   */
  perPart?: { parts: number; joined: number };
  /** Rules that selected no edge (on every part, for a step run part by part). */
  empty?: string[];
}

const reports = new WeakMap<Part, FinishReport>();
const finishedBy = new WeakMap<Part, string>();

/** The report of a part a finish step made. */
export function finishReport(p: Part): FinishReport | undefined {
  return reports.get(p);
}

/** One line: edges asked, done, clamped, refused; new faces; closed. */
export function finishLine(r: FinishReport): string {
  const pp = r.perPart
    ? ` (on each of ${r.perPart.parts} parts before the union; ${r.perPart.joined} edges where parts meet left as joined)`
    : "";
  const em = r.empty?.length ? `; ${r.empty.join("; ")}` : "";
  return `finish "${r.step}": ${r.asked} edges asked, ${r.done.length} done, ${r.clamped.length} clamped, ${r.refused.length} refused${whyLine(r)}; ${r.newFaces} new faces; ${r.closed ? "closed" : "NOT closed"}${pp}${em}`;
}

/** Why, by reason, when more than a tenth of the edges asked were refused: ` (why: 300 no room ...; ...)`. */
function whyLine(r: FinishReport): string {
  if (!r.refused.length || r.refused.length * 10 <= r.asked) return "";
  const n = new Map<string, number>();
  for (const c of r.refused) {
    const g = refusalGroup(c.why);
    n.set(g, (n.get(g) ?? 0) + 1);
  }
  return ` (why: ${[...n]
    .sort((a, b) => b[1] - a[1])
    .map(([g, k]) => `${k} ${g}`)
    .join("; ")})`;
}

/** The step a part was finished by, when it was. */
export function finishedStep(p: Part): string | undefined {
  return finishedBy.get(p);
}

/** Marks a part as finished by `step` (with its report), or clears the mark (`step` null). */
export function markFinished(
  p: Part,
  step: string | null,
  report?: FinishReport,
): void {
  if (step === null) {
    finishedBy.delete(p);
    return;
  }
  finishedBy.set(p, step);
  if (report) reports.set(p, report);
}

/**
 * The reports of one step run on each part of a union, as one: the counts summed, the fine
 * detail merged, `closed` the united part's.
 */
export function mergeFinishReports(
  step: string,
  parts: FinishReport[],
  closed: boolean,
  joined: number,
): FinishReport {
  const fine = new Map<string, number>();
  for (const r of parts)
    for (const f of r.fine ?? [])
      fine.set(f.group, (fine.get(f.group) ?? 0) + f.count);
  return {
    step,
    asked: parts.reduce((k, r) => k + r.asked, 0),
    done: parts.flatMap((r) => r.done),
    clamped: parts.flatMap((r) => r.clamped),
    refused: parts.flatMap((r) => r.refused),
    newFaces: parts.reduce((k, r) => k + r.newFaces, 0),
    closed,
    ...(parts.some((r) => r.detail) ? { detail: true } : {}),
    ...(fine.size
      ? {
          fine: [...fine]
            .map(([group, count]) => ({ group, count }))
            .sort((a, b) => b.count - a.count),
        }
      : {}),
    peak: Math.max(0, ...parts.map((r) => r.peak ?? 0)),
    ms: parts.reduce((k, r) => k + (r.ms ?? 0), 0),
    perPart: { parts: parts.length, joined },
    // a rule is said as selecting nothing only when it selected nothing on every part
    ...(parts.length && parts.every((r) => r.empty?.length)
      ? {
          empty: (parts[0]!.empty ?? []).filter((e) =>
            parts.every((r) =>
              r.empty!.some((x) => x.split(" (")[0] === e.split(" (")[0]),
            ),
          ),
        }
      : {}),
  };
}

/** The group a refusal reason belongs to (one line each in the reply). */
export function refusalGroup(why: string): string {
  if (why.startsWith(NO_ROOM))
    return "no room: a join or cut meets the edge away from its ends";
  if (why.startsWith(TOO_SHORT)) return TOO_SHORT;
  if (why.startsWith("a finish applied before"))
    return "a finish applied before it in this step cut into its faces";
  return "the library refused the size there";
}

/**
 * The detail under the line: which edges were clamped and which were refused, and where.
 * Up to `max` refused edges are listed one by one; more are grouped by reason with a count
 * and three example places, unless `detail` asks for every edge.
 */
export function finishDetails(
  r: FinishReport,
  max = 8,
  detail = r.detail ?? false,
): string[] {
  const cov = r.done.filter((c) => c.covered).length;
  const covLine = [
    ...(cov
      ? [
          `covered (${cov}): gone under the corner patches of their neighbours' finish; counted done`,
        ]
      : []),
  ];
  // the fine-detail line last (the memory and time line is fineLines' second line)
  covLine.push(...fineLines(r).filter((l) => l.includes("fine detail")));
  if (!detail && r.refused.length > max)
    return [...groupedDetails(r, max), ...covLine];
  if (detail) max = Infinity;
  const out: string[] = [];
  const list = <T>(xs: T[], f: (x: T) => string, head: string) => {
    if (!xs.length) return;
    out.push(
      `${head}: ${xs.slice(0, max).map(f).join("; ")}${xs.length > max ? `; and ${xs.length - max} more` : ""}`,
    );
  };
  list(r.clamped, clampText, "clamped");
  const short = r.refused.filter((c) => c.why.startsWith(TOO_SHORT));
  if (short.length)
    out.push(
      `${TOO_SHORT} (${short.length}, each tried once alone): ${short
        .slice(0, max)
        .map((c) => `"${c.edge}"`)
        .join(
          ", ",
        )}${short.length > max ? ` and ${short.length - max} more` : ""}`,
    );
  list(
    r.refused.filter((c) => !c.why.startsWith(TOO_SHORT)),
    (c) =>
      `"${c.edge}" (${c.kind} ${fmt(c.asked)} m) at ${fmtP(c.at)} m: ${c.why}`,
    "refused",
  );
  return [...out, ...covLine];
}

/** The fine-detail line and the memory and time line, when the report has them. */
export function fineLines(r: FinishReport): string[] {
  const out: string[] = [];
  if (r.fine?.length) {
    const n = r.fine.reduce((s, g) => s + g.count, 0);
    const list = r.fine
      .slice(0, 6)
      .map((g) =>
        g.group === "short"
          ? `shorter than ${FINE_SHORT} x their size ${g.count}`
          : `${g.group} ${g.count}`,
      )
      .join(", ");
    out.push(
      `${n} edges of fine detail left as cut: ${list}${r.fine.length > 6 ? ", ..." : ""}; detail: "include" finishes them too`,
    );
  }
  if (r.peak !== undefined && r.ms !== undefined)
    out.push(
      `finish took ${(r.ms / 1000).toFixed(1)} s; library memory peak ${(r.peak / 2 ** 30).toFixed(2)} GB${r.build !== undefined ? ` on a new library instance (the build's holds ${(r.build / 2 ** 30).toFixed(2)} GB; moving the part there and back ${((r.moveMs ?? 0) / 1000).toFixed(1)} s)` : ""}`,
    );
  return out;
}

function groupedDetails(r: FinishReport, max: number): string[] {
  const out: string[] = [];
  if (r.clamped.length)
    out.push(
      `clamped (${r.clamped.length}): ${r.clamped
        .slice(0, 3)
        .map(clampText)
        .join(
          "; ",
        )}${r.clamped.length > 3 ? `; and ${r.clamped.length - 3} more` : ""}`,
    );
  const groups = new Map<string, FinishReport["refused"]>();
  for (const c of r.refused) {
    const g = refusalGroup(c.why);
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }
  out.push(
    `refused ${r.refused.length} in ${groups.size} group(s), largest first; detail: true lists every edge`,
  );
  for (const [g, list] of [...groups].sort(
    (a, b) => b[1].length - a[1].length,
  )) {
    // three examples from different kinds of edge where there are such
    const seen = new Set<string>();
    const ex: typeof list = [];
    for (const c of list)
      if (ex.length < 3 && !seen.has(edgeKind(c.edge))) {
        seen.add(edgeKind(c.edge));
        ex.push(c);
      }
    for (const c of list) if (ex.length < 3 && !ex.includes(c)) ex.push(c);
    const works = list.filter((c) => /m works alone/.test(c.why)).length;
    out.push(
      `- ${g} (${list.length}${seen.size > 1 ? `, ${new Set(list.map((c) => edgeKind(c.edge))).size} kinds of edge` : ""}${works ? `; a smaller size works alone on ${works}` : ""}): ${ex
        .map(
          (c) =>
            `"${c.edge}" at ${fmtP(c.at)} m${c.size > 0 && c.size < c.asked ? ` (${fmt(c.size)} m tried)` : ""}`,
        )
        .join("; ")}`,
    );
  }
  void max;
  return out;
}

/** Where a point lies on the part, in frame words (left +X, up +Y, front +Z). */
export function placeWords(
  p: Part,
  at: Vec3,
  box?: { min: Vec3; max: Vec3 },
): string {
  // the box only (a whole measure checks validity and volume: seconds on a large part)
  const b = box ?? p.bounds();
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
const TOO_SHORT = "too short: under twice the size";
const NO_ROOM = "no room";
const SMALLER = "the library refused the size asked there";
const clampText = (c: EdgeOutcome) =>
  `"${c.edge}" ${fmt(c.asked)} -> ${fmt(c.size)} m${c.smaller ? ` (${SMALLER})` : ""}`;
/** Refused edges probed for a smaller size that works alone, per step. */
const PROBES = 6;
/** Library objects a finishing part's scope may hold before it is compacted (`Part.compact`). */
const COMPACT_AT = 1_500_000;
/** Library calls per step for the smaller sizes clamp tries on refused edges. */
const RETRY_CALLS = 40;

/** An edge name with pattern copy numbers and piece numbers taken out: the same edge on every copy. */
const edgeBase = (edge: string) => edge.replace(/#\d+/g, "");

export function edgeKind(edge: string): string {
  return edge.replace(/([A-Za-z_][\w-]*)\.\d+:/g, "$1.*:").replace(/#\d+/g, "");
}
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
  if (
    s.detail !== undefined &&
    s.detail !== true &&
    s.detail !== false &&
    s.detail !== "include"
  )
    throw new FinishStepError(
      "finish.rule",
      `detail ${JSON.stringify(s.detail)} is not a detail choice.`,
      "",
      'give detail: true (list every refused edge) or detail: "include" (also finish fine detail)',
    );
  return { rules, clamp: s.clamp, detail: s.detail };
}

/** The fine-detail group of an edge (by its faces' operations), or null. */
function fineGroups(
  p: Part,
  all: EdgeItem[],
): (e: EdgeItem, size: number) => string | null {
  const opOf = (face: string) => face.split(":")[0];
  // pattern copies: ops "<base>.<k>" with at least two copies; extent from their edges
  const box = new Map<string, { min: Vec3; max: Vec3 }>();
  for (const e of all)
    for (const f of e.faces) {
      const op = opOf(f);
      if (!/\.\d+$/.test(op)) continue;
      const b = box.get(op) ?? {
        min: [...e.mid] as Vec3,
        max: [...e.mid] as Vec3,
      };
      for (const q of [e.mid])
        for (let k = 0; k < 3; k++) {
          b.min[k] = Math.min(b.min[k], q[k]);
          b.max[k] = Math.max(b.max[k], q[k]);
        }
      box.set(op, b);
    }
  const copies = new Map<string, number>();
  for (const op of box.keys()) {
    const base = op.replace(/\.\d+$/, "");
    copies.set(base, (copies.get(base) ?? 0) + 1);
  }
  const groupOfOp = new Map<string, string | null>();
  const ofOp = (op: string): string | null => {
    if (groupOfOp.has(op)) return groupOfOp.get(op)!;
    let g: string | null = null;
    const base = op.replace(/\.[ar]?\d+$/, "");
    const kind = p.fine.get(op) ?? p.fine.get(base);
    if (kind) g = `${kind} ${p.fine.has(op) ? op : base}`;
    else if (/\.\d+$/.test(op) && (copies.get(base) ?? 0) >= 2) {
      const b = box.get(op)!;
      const ext = Math.max(...[0, 1, 2].map((k) => b.max[k] - b.min[k]));
      if (ext < FINE_PATTERN) g = `pattern ${base}`;
    }
    groupOfOp.set(op, g);
    return g;
  };
  return (e, size) => {
    for (const f of e.faces) {
      const g = ofOp(opOf(f));
      if (g) return g;
    }
    return e.length < FINE_SHORT * size ? "short" : null;
  };
}

interface Want {
  edge: string;
  kind: "chamfer" | "fillet";
  asked: number;
  size: number;
  rule: number;
  /** The name asked, when an earlier finish in this step renamed the edge (`edge` is the new one). */
  orig?: string;
}

/** Apply one set of edges of one kind with per-edge sizes. Returns false if the library refuses. */
function applySet(
  cad: Cad,
  p: Part,
  step: string,
  kind: "chamfer" | "fillet",
  wants: Want[],
): boolean {
  // an edge an earlier set renamed or removed: refused here, as the library would
  const names = wants.map((w) => w.edge);
  if (p.edges({ names }).items.length !== new Set(names).size) return false;
  return p.finishSet(
    kind,
    step,
    wants.map((w) => ({ edge: w.edge, size: w.size })),
    { cad, check: CHECK },
  );
}
/** How a finish step checks each library result: the changed faces, then the whole part once. */
let CHECK: "whole" | "local" = "local";
/** Can this edge alone take this size on the part as it is now (tried on a copy)? */
function worksAlone(cad: Cad, p: Part, w: Want, size: number): boolean {
  const c = p.copy({ measures: true });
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
  opts: FinishOptions = {},
): Part {
  CHECK = "local";
  const t0 = performance.now();
  // the library's memory only grows: its size after the step is the peak so far
  const stamp = (q: Part): Part => {
    const r = finishReport(q)!;
    r.ms = performance.now() - t0;
    r.peak = cad.memoryBytes();
    return q;
  };
  const p = finishOnce(cad, step, input, specIn, opts);
  if (finishReport(p)!.closed) return stamp(p);
  // a result whose changed faces passed but the whole part fails: the step again, each
  // library result checked whole
  p.dispose();
  CHECK = "whole";
  try {
    return stamp(finishOnce(cad, step, input, specIn, opts));
  } finally {
    CHECK = "local";
  }
}

/** Options of a finish run. */
export interface FinishOptions {
  /**
   * Edges left out (by name): on a part finished before a union, the edges where it meets the
   * other parts (`joinedEdges`), which the union buries or merges. Counted in `perPart.joined`.
   */
  exclude?: Set<string>;
}

type Box = { min: Vec3; max: Vec3 };
const faceBoxes = new WeakMap<Part, { face: ShapeRef; box: Box }[]>();
const inBox = (m: Vec3, b: Box, tol: number) =>
  m[0] >= b.min[0] - tol &&
  m[1] >= b.min[1] - tol &&
  m[2] >= b.min[2] - tol &&
  m[0] <= b.max[0] + tol &&
  m[1] <= b.max[1] + tol &&
  m[2] <= b.max[2] + tol;

/**
 * The edges of `part` where it meets `others` before they are joined: an edge whose middle lies
 * within `reach` metres of a face of another part (default 0.001 mm: on it). The union merges or
 * buries them, or a finish there would cut into the contact (two finished parts that touched
 * along such an edge may no longer touch), so a finish run on the part alone leaves them out.
 * An edge that lies wholly inside another part is not found here; finishing it is wasted work
 * the union hides.
 */
export function joinedEdges(
  cad: Cad,
  part: Part,
  others: Part[],
  reach = 1e-6,
): Set<string> {
  const tol = Math.max(1e-6, reach);
  const out = new Set<string>();
  const sc = cad.scope();
  try {
    sc.run(() => {
      const lists = others.map((q) => {
        let l = faceBoxes.get(q);
        if (!l) {
          l = q.scope.run(() =>
            cad.faces(q.shape).map((face) => ({ face, box: cad.bounds(face) })),
          );
          faceBoxes.set(q, l);
        }
        // the library's plain box (a prefilter; no measure of the whole part)
        return { all: q.box(), l };
      });
      for (const e of part.edges({}).items) {
        const m = e.mid;
        let hit = false;
        for (const { all, l } of lists) {
          if (!inBox(m, all, tol)) continue;
          for (const f of l) {
            if (!inBox(m, f.box, tol)) continue;
            if (cad.distanceToPoint(f.face, m) <= tol) {
              hit = true;
              break;
            }
          }
          if (hit) break;
        }
        if (hit) out.add(e.name);
      }
    });
  } finally {
    sc.free();
  }
  return out;
}

function finishOnce(
  cad: Cad,
  step: string,
  input: Part,
  specIn: unknown,
  opts: FinishOptions = {},
): Part {
  const spec = check(specIn);
  const rules = spec.rules!;
  const t0 = performance.now();
  const stages: NonNullable<FinishReport["stages"]> = [];
  let p = input.copy();
  const mark = (stage: string) =>
    stages.push({
      stage,
      ms: Math.round(performance.now() - t0),
      bytes: cad.memoryBytes(),
      objects: p.scope.size,
    });
  mark("copy");
  // between sets: when the part's scope holds more than COMPACT_AT objects (every library call
  // leaves its results there), the part is copied into a new scope and the old one freed; the
  // library reuses that memory, so the instance stops growing
  let compactions = 0;
  const compactNow = () => {
    if (p.scope.size < COMPACT_AT) return;
    const q = p.compact();
    p.dispose();
    p = q;
    compactions++;
    mark(`compacted ${compactions}`);
  };
  let box: { min: Vec3; max: Vec3 } | undefined;
  const words = (at: Vec3) => placeWords(p, at, (box ??= p.bounds()));
  try {
    // 1. resolve every rule on the part before the step; an edge two rules pick takes the later
    const res = new Resolver(p);
    const claim = new Map<string, number>();
    // a rule that selects no edge is said in the reply, never dropped without a line
    const empty: string[] = [];
    rules.forEach((r, i) => {
      const got = res.resolve(r.edges ?? "outer");
      const before = got.size;
      if (r.except !== undefined)
        for (const n of res.resolve(r.except)) got.delete(n);
      if (!got.size)
        empty.push(
          `rule ${i} (edges ${JSON.stringify(r.edges ?? "outer").slice(0, 120)}${r.except !== undefined ? `, except ${JSON.stringify(r.except).slice(0, 120)}` : ""}) selects no edge${before ? `: its ${before} edge(s) are all in except` : ""}; nothing done by it`,
        );
      for (const n of got) claim.set(n, i);
    });
    const byName = new Map(res.all.map((e) => [e.name, e]));
    // finished before a union: the edges where the part meets the others are the union's
    let joined = 0;
    for (const n of opts.exclude ?? []) if (claim.delete(n)) joined++;
    const all: Want[] = [...claim].map(([edge, i]) => {
      const r = rules[i];
      const kind = r.chamfer !== undefined ? "chamfer" : "fillet";
      const v = (r.chamfer ?? r.fillet) as number;
      return { edge, kind, asked: v, size: v, rule: i };
    });
    // fine detail (texture cells, knurl, teeth, rings, small pattern copies, edges shorter than
    // their size) is left as cut unless asked: hundreds of tiny edges cost minutes and memory
    // and the library refuses most of them
    const fineCount = new Map<string, number>();
    let wants = all;
    if (spec.detail !== "include") {
      const groupOf = fineGroups(p, res.all);
      wants = all.filter((w) => {
        const g = groupOf(byName.get(w.edge)!, w.size);
        if (g) fineCount.set(g, (fineCount.get(g) ?? 0) + 1);
        return !g;
      });
    }
    const report: FinishReport = {
      step,
      asked: wants.length,
      done: [],
      clamped: [],
      refused: [],
      newFaces: 0,
      closed: true,
      ...(opts.exclude ? { perPart: { parts: 1, joined } } : {}),
      ...(empty.length ? { empty } : {}),
      ...(spec.detail === true ? { detail: true } : {}),
      ...(fineCount.size
        ? {
            fine: [...fineCount]
              .map(([group, count]) => ({ group, count }))
              .sort((a, b) => b.count - a.count),
          }
        : {}),
    };
    // 2. sizes checked per edge against what its two faces allow (co-selected edges share a face)
    const tooLarge: { w: Want; allows: number }[] = [];
    const dropped = new Set<Want>();
    for (const kind of ["chamfer", "fillet"] as const) {
      const set = wants.filter((w) => w.kind === kind);
      if (!set.length) continue;
      // only neighbours that could limit an edge below its size are measured
      const cap = Math.max(...set.map((w) => w.asked)) * 1.01 + 1e-9;
      const lim = p.limits(
        set.map((w) => w.edge),
        cap,
      );
      set.forEach((w, k) => {
        const allows = lim[k].allows;
        if (allows <= w.asked) {
          const clamp = rules[w.rule].clamp ?? spec.clamp ?? false;
          if (clamp && floor5(allows * MARGIN) < 1e-5) {
            // nothing fits: another edge of one of its faces touches it away from its ends
            // (a T where a join or a cut meets it); dropped, never the whole step
            dropped.add(w);
            const e = byName.get(w.edge)!;
            report.refused.push({
              edge: w.edge,
              kind,
              asked: w.asked,
              size: 0,
              at: e.mid,
              why: `${NO_ROOM}: another edge of its faces is ${fmt(allows)} m from it${lim[k].near ? ` at ${fmtP(lim[k].near!)} m` : ""} (a join or cut meets it there)`,
            });
          } else if (clamp) {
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
        return `"${w.edge}" (${words(e.mid)}, ${fmt(e.length)} m long): asked ${fmt(w.asked)} m, ${best !== null ? `largest that works ${fmt(best)} m` : "no size down to 0.00001 m works"}`;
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
    // 3. an edge shorter than twice its size often makes a whole set fail: kept out of the
    // sets and tried once alone at the end, without probes
    const isShort = (w: Want) => byName.get(w.edge)!.length < 2 * w.size;
    const shorts: Want[] = [];
    // 4. apply: largest sizes first; a refused set is split into edges of one kind (the same
    // edge on every copy of a pattern), then halved down to single edges; a kind of edge the
    // library refused alone is not tried again
    mark("resolve and limits");
    const faces0 = p.names().length;
    const groups: Want[][] = [];
    for (const r of rules.map((_, i) => i)) {
      const g = wants.filter((w) => w.rule === r && !dropped.has(w));
      if (g.length) groups.push(g);
    }
    groups.sort(
      (a, b) =>
        Math.max(...b.map((w) => w.size)) - Math.max(...a.map((w) => w.size)),
    );
    const outcome = (w: Want): EdgeOutcome => ({
      edge: w.orig ?? w.edge,
      kind: w.kind,
      asked: w.asked,
      size: w.size,
      at: byName.get(w.orig ?? w.edge)!.mid,
    });
    const present = (w: Want) => p.edges({ names: [w.edge] }).items.length > 0;
    // kinds of edge the library refused alone: signature -> first edge and the probe's answer
    const failed = new Map<string, { edge: string; best: number | null }>();
    let probes = 0;
    let sets = 0;
    const sig = (w: Want) =>
      `${w.kind} ${fmt(w.size)} ${edgeKind(w.orig ?? w.edge)} ${fmt(byName.get(w.orig ?? w.edge)!.length)}`;
    const refuse = (w: Want) => {
      const s = sig(w);
      const seen = failed.get(s);
      if (seen) {
        report.refused.push({
          ...outcome(w),
          why: `the library refused this edge on another copy or piece at "${seen.edge}" (same faces, size and length), not tried again${seen.best !== null ? `; ${fmt(seen.best)} m works alone` : ""}`,
        });
        return;
      }
      const e = byName.get(w.orig ?? w.edge)!;
      // each probe is a whole library call on a copy of the part: a few per step, so a large
      // joined model is not probed edge by edge
      const probe = probes++ < PROBES;
      const best = probe ? largestAlone(cad, p, w, w.size / 2) : null;
      failed.set(s, { edge: w.edge, best });
      report.refused.push({
        ...outcome(w),
        why: `the library refused it at the ${words(e.mid)}${best !== null ? `; ${fmt(best)} m works alone` : probe ? "" : " (not probed for a smaller size)"}`,
      });
    };
    // an edge an earlier set in this step renamed (its faces were split): the edge between
    // faces of the same names nearest to where it was
    const relocate = (w: Want): Want | null => {
      const was = byName.get(w.orig ?? w.edge)!;
      const key = edgeBase(w.orig ?? w.edge);
      let best: EdgeItem | null = null;
      let bd = Math.max(4 * w.size, 1e-4);
      for (const e of p.edges({}).items) {
        if (edgeBase(e.name) !== key) continue;
        const d = Math.hypot(
          e.mid[0] - was.mid[0],
          e.mid[1] - was.mid[1],
          e.mid[2] - was.mid[2],
        );
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
      return best ? { ...w, edge: best.name, orig: w.orig ?? w.edge } : null;
    };
    // an edge that is gone because the finish of its neighbours covers it (their corner patch
    // or chamfer meets both of its faces where it was): finished, not refused
    const covered = (w: Want): boolean => {
      const was = byName.get(w.orig ?? w.edge)!;
      const own = new Set(was.faces.map((f) => f.replace(/#\d+$/, "")));
      const reach = 1.25 * w.size + 1e-5;
      return p
        .edges({})
        .items.some(
          (e) =>
            e.faces.some((f) => f.startsWith(`${step}:`)) &&
            e.faces.some((f) => own.has(f.replace(/#\d+$/, ""))) &&
            Math.hypot(
              e.mid[0] - was.mid[0],
              e.mid[1] - was.mid[1],
              e.mid[2] - was.mid[2],
            ) <= reach,
        );
    };
    const apply = (set: Want[]): void => {
      const live: Want[] = [];
      for (const w of set) {
        const at = present(w) ? w : relocate(w);
        if (at) live.push(at);
        else if (covered(w)) report.done.push({ ...outcome(w), covered: true });
        else
          report.refused.push({
            ...outcome(w),
            why: "a finish applied before it in this step cut into its faces; the edge is gone or no longer between the same faces",
          });
      }
      // a kind of edge already refused alone: refused again without a library call
      const todo = live.filter((w) => {
        if (!failed.has(sig(w))) return true;
        refuse(w);
        return false;
      });
      if (!todo.length) return;
      if (++sets % 100 === 0) mark(`${sets} sets`);
      compactNow();
      if (applySet(cad, p, step, todo[0].kind, todo)) {
        report.done.push(...todo.map(outcome));
        return;
      }
      if (todo.length === 1) return refuse(todo[0]);
      const kinds = new Map<string, Want[]>();
      for (const w of todo)
        kinds.set(sig(w), [...(kinds.get(sig(w)) ?? []), w]);
      if (kinds.size > 1) {
        // halve by kind: each half keeps whole kinds together, so few library calls succeed
        // apart (each change of the part costs a new face and edge table)
        const ks = [...kinds.values()];
        const h = Math.ceil(ks.length / 2);
        apply(ks.slice(0, h).flat());
        apply(ks.slice(h).flat());
        return;
      }
      const half = Math.ceil(todo.length / 2);
      apply(todo.slice(0, half));
      apply(todo.slice(half));
    };
    for (const g of groups) {
      compactNow();
      const sh = g.filter(isShort);
      // the common case: the whole set at once
      if (
        sh.length &&
        g.every(present) &&
        applySet(cad, p, step, g[0].kind, g)
      ) {
        report.done.push(...g.map(outcome));
        continue;
      }
      shorts.push(...sh);
      apply(g.filter((w) => !isShort(w)));
      mark(`rule ${g[0]!.rule} (${g.length} edges)`);
    }
    for (const w0 of shorts) {
      compactNow();
      const w = present(w0) ? w0 : relocate(w0);
      if (w && applySet(cad, p, step, w.kind, [w])) {
        report.done.push(outcome(w));
        continue;
      }
      if (!w && covered(w0)) {
        report.done.push({ ...outcome(w0), covered: true });
        continue;
      }
      report.refused.push({
        ...outcome(w ?? w0),
        why: `${TOO_SHORT}: ${fmt(byName.get(w0.edge)!.length)} m long${w ? "" : ", and an earlier finish removed it"}`,
      });
    }
    mark("short edges");
    // 5. clamp: an edge the library refused at its size gets a smaller size where one goes
    // (the probe's answer, else a half and a quarter), tried on the part itself, one call per
    // kind of edge; what goes is clamped and said, the rest stays refused
    const anyClamp = spec.clamp || rules.some((r) => r.clamp);
    if (anyClamp) {
      const byKind = new Map<string, number[]>();
      report.refused.forEach((c, i) => {
        if (refusalGroup(c.why) !== "the library refused the size there")
          return;
        if (!(rules[claim.get(c.edge) ?? 0]?.clamp ?? spec.clamp)) return;
        const k = `${c.kind} ${edgeKind(c.edge)}`;
        byKind.set(k, [...(byKind.get(k) ?? []), i]);
      });
      let calls = 0;
      const moved = new Set<number>();
      for (const idx of byKind.values()) {
        const first = report.refused[idx[0]!]!;
        const probed = /; ([\d.]+) m works alone/.exec(first.why);
        const sizes = [
          ...(probed ? [Number(probed[1])] : []),
          floor5(first.size / 2),
          floor5(first.size / 4),
        ].filter((v, i, a) => v >= 1e-4 && a.indexOf(v) === i);
        for (const size of sizes) {
          if (calls >= RETRY_CALLS) break;
          const live = idx
            .map((i) => ({ i, w: report.refused[i]! }))
            .map(({ i, w }) => {
              const want: Want = {
                edge: w.edge,
                kind: w.kind,
                asked: w.asked,
                size,
                rule: claim.get(w.edge) ?? 0,
              };
              return { i, want: present(want) ? want : relocate(want) };
            })
            .filter((x) => x.want && !moved.has(x.i)) as {
            i: number;
            want: Want;
          }[];
          if (!live.length) break;
          calls++;
          compactNow();
          if (
            applySet(
              cad,
              p,
              step,
              first.kind,
              live.map((x) => x.want),
            )
          ) {
            for (const x of live) {
              moved.add(x.i);
              const o = { ...outcome(x.want), size };
              report.done.push(o);
              report.clamped.push({ ...o, smaller: true });
            }
            break;
          }
        }
      }
      if (moved.size)
        report.refused = report.refused.filter((_, i) => !moved.has(i));
    }
    mark("clamp");
    const m = p.measure();
    report.closed = m.closed && m.solids === 1;
    report.stages = stages;
    report.newFaces = p.names().length - faces0;
    reports.set(p, report);
    finishedBy.set(p, step);
    return p;
  } catch (e) {
    p.dispose();
    throw e;
  }
}

/**
 * A finish step on a new library instance: the part is moved there, finished, and moved back.
 * The build leaves its instance large (memory only grows), and every refused attempt of the
 * finish leaves its objects in the instance it ran in; the new instance starts small and is
 * dropped with all of that afterwards. The report says both sizes.
 */
export async function runFinishRenewed(
  cad: Cad,
  step: string,
  input: Part,
  spec: unknown,
): Promise<Part> {
  const t0 = performance.now();
  const build = cad.memoryBytes();
  let fresh: Cad | null = await cad.sibling();
  let moved: Part | null = Part.unpack(fresh, input.pack());
  let moveMs = performance.now() - t0;
  let done: Part;
  try {
    done = runFinish(fresh, step, moved, spec);
  } finally {
    moved.dispose();
    moved = null;
  }
  const t1 = performance.now();
  const report = finishReport(done)!;
  let back: Part;
  try {
    back = Part.unpack(cad, done.pack());
  } finally {
    done.dispose();
    fresh = null;
  }
  moveMs += performance.now() - t1;
  reports.set(back, {
    ...report,
    ms: performance.now() - t0,
    build,
    moveMs,
  });
  finishedBy.set(back, step);
  return back;
}

/** The finish kind on a new library instance per step (`runFinishRenewed`), for the evaluator. */
export function renewedFinishKinds(cad: Cad) {
  type A = EvalArgs<unknown>;
  return {
    finish: async (a: A): Promise<EvalOutput<Part>> => {
      const body = finishInput(a);
      const p = await runFinishRenewed(cad, a.op.id, body, a.params);
      return { value: p, names: [...new Set(p.names())] };
    },
  };
}

/** The checked input of a finish step. */
function finishInput(a: EvalArgs<unknown>): Part {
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
  return body;
}

/** The finish kind for a document evaluator (merge with the exact and form kinds). */
export function finishKinds(cad: Cad) {
  type A = EvalArgs<unknown>;
  return {
    finish: (a: A): EvalOutput<Part> => {
      const p = runFinish(cad, a.op.id, finishInput(a), a.params);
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
  "Sizes are checked per edge first: too large is refused with each edge's name, place and the largest size that works; clamp: true reduces those edges instead. Edges shorter than twice the size are not tried and listed as too short in one line. Larger sizes are applied first; a set the library refuses is split by kind of edge (the same edge on every copy of a pattern), then halved down to single edges; a kind refused alone is not tried again. The reply names every edge that failed.",
  "New faces: <step>:chamfer.<edge> and <step>:fillet.<edge>. A cut or feature after the finish keeps these names or is refused with the moveOp call that puts the finish last.",
].join("\n");
