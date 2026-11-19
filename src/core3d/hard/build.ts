// One build, every refusal. A build runs every statement of a document; a statement the tools
// refuse is left out and the build goes on:
// - a refused change of a body (a feature, a pattern, a finish) leaves that body as it was, so
//   the statements after it on the same body still build;
// - a refused body (nothing to leave as it was) and every statement that takes it as input are
//   named as skipped, with the refusal they wait on; a union leaves the missing parts out;
// - a statement that names a face of a refused statement (`"s1:top"`) is skipped, saying so;
// - a union that refuses some of its parts (they do not touch, or make an invalid solid) is
//   built without them, and each is listed.
// After the build, a part a union buried (it adds nothing) and a feature whose faces are all
// gone from the last part (cut away or covered) are refusal-class entries in the same list.
// `stopAtFirst: true` stops at the first refusal instead (the statements after it are skipped).
//
// The reply lists every refusal with its cause, its place and the call that would work; the
// result is a valid model of what did build. Results are cached by statement (the statement,
// its params and its inputs' keys), so a second build in the same process runs only what
// changed; the reply says what it reused. `check: true` runs the placement and size checks of
// every statement without the costly solid work (see `CHECK_LIMITS`).
//
// Cost (P2.19):
// - A finish whose input is a union that only it takes runs on each part before the union, in
//   the build's own library instance, each part's result cached by the part and the edges where
//   it meets the others; the finished parts are then joined. A late change re-finishes only the
//   part it changed. Edges where parts meet (merged or buried by the union) are left as joined;
//   `per_part: false` in the finish's params (or `perPart: false` here) finishes the joined part.
// - `lean: true`: no cache; each result is freed once every statement that takes it has run;
//   the model is the caller's to free.
// - The cache holds the results of the last `keep` builds, at most `maxEntries` entries (entries
//   of earlier builds go first, oldest used first).
// - `disk: true` (or a folder): statements' results kept under <home>/cache/hard-build
//   (`build-store.ts`); a new process reads what is unchanged instead of building it.

import { createHash } from "node:crypto";
import type { Cad } from "../backends/cad.ts";
import { CadPool, poolSize, serveCadWorker } from "../backends/host.ts";
import type { AssetDoc, Operation } from "../doc/types.ts";
import { refOwner } from "../doc/validate.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type { PackedPart } from "../kernel/exact/part.ts";
import { nearestNames } from "../place/index.ts";
import { decodeRecord, encodeRecord } from "../surface/store.ts";
import {
  BUILD_STORE_VERSION,
  BuildStore,
  buildStoreDir,
} from "./build-store.ts";
import type { StoredMeta } from "./build-store.ts";
import {
  dropPrint,
  hasPrint,
  printGap,
  withChecking,
  withoutChecking,
} from "./check-mode.ts";
import { featureReply, fmtMm, setFeatureReply } from "./features.ts";
import { facesLine } from "./face-names.ts";
import { buildEvaluator } from "./evaluator.ts";
import type { HardValue, RefOptions } from "./evaluator.ts";
import {
  finishReport,
  joinedEdges,
  markFinished,
  mergeFinishReports,
  runFinish,
} from "./finish.ts";
import type { FinishReport } from "./finish.ts";
import { apartByBox, setHiddenStore } from "./forms.ts";
import type { UnionSpec } from "./forms.ts";
import { addRefLine, isRef, refLines } from "./refs.ts";
import type { RefContext, RefSpec } from "./refs.ts";
import { isPicturePoint, isPictureSpan } from "./picture-points.ts";
import { referencesOf } from "../ref/placed.ts";
import { turnedAxis } from "./turned.ts";
import { withoutMeshRules } from "../place/mesh.ts";

/** What check mode cannot foresee: said in its reply. */
export const CHECK_LIMITS =
  "check mode places and sizes every statement on the bodies as built, without cutting or joining, with the same tests as the build; a statement that names a face of a change it did not cut, stands within 1 mm of one or overlaps one is checked on its body as the build makes it (those changes built for real, said in a note), and is a caution (cannot tell without a build) only when a union stands in that body's chain; it cannot foresee unions, finishes, or the library refusing a cut";

/** The class of an entry in the refusal list. */
export type RefusalClass =
  /** The tools refused the statement; it is left out. */
  | "refused"
  /** It waits on a refused statement (its input, or a face that statement would make). */
  | "skipped"
  /** A union joined it but it adds nothing: it lies wholly inside the other parts. */
  | "buried"
  /** Its faces are all gone from the last part: cut away or covered by a later statement. */
  | "unseen"
  /** Check mode could not check it (it stands on what an unchecked cut would make). */
  | "unchecked"
  /**
   * Check mode: its checks failed, but an earlier change it stands near was not cut, so only a
   * build can tell (never counted as a refusal).
   */
  | "caution";

/** Check mode: an uncut change within this many metres of a refused statement makes it a caution. */
export const NEAR = 0.001;

export interface Refusal {
  /** The statement's id. */
  id: string;
  kind: string;
  class: RefusalClass;
  /** The tool's code (`section.plane`, `union.touch`, ...), or the class for entries the build adds. */
  code: string;
  cause: string;
  /** Names and metres. */
  place: string;
  /** The call that would work. */
  fix: string;
  /** The statement it waits on (skipped, unchecked). */
  waits?: string;
}

/** Default bound on cached entries (results of earlier builds beyond it go first). */
export const MAX_ENTRIES = 512;

export interface BuildOptions extends RefOptions {
  /** Builds an unused entry is kept for (default 2: the build before stays for an undo). */
  keep?: number;
  /** Entries the cache holds at most (default MAX_ENTRIES); earlier builds' go first, oldest first. */
  maxEntries?: number;
  /**
   * No cache: each result is freed as soon as every statement that takes it has run, and
   * nothing is kept for the next build; `results` then holds only the model (the statements
   * nothing takes), which the caller frees. Least library memory; a second build is cold.
   */
  lean?: boolean;
  /** A finish on a union finishes each part before the union (default true). */
  perPart?: boolean;
  /**
   * Opt-in disk cache: true for <home>/cache/hard-build (home from AGENT_ART_HOME, else
   * ~/.agent-art), a folder, or { dir, limit } (bytes). A new process reads unchanged
   * statements from it instead of building them.
   */
  disk?: boolean | string | { dir?: string; limit?: number };
  /** Called after each statement that ran: its time, the library's memory, live objects held. */
  trace?: (t: {
    id: string;
    kind: string;
    ms: number;
    bytes: number;
    live: number;
  }) => void;
  /**
   * Worker threads that compute statements ahead of the build's own loop (default: the
   * `AGENT_ART_CAD_WORKERS` setting, else chosen from the machine; 0 or 1: every statement runs
   * in this thread). A worker's result is used only when its key is the statement's key, the way
   * a stored record is, so the reply and the parts are the same.
   */
  workers?: number;
  /** "each": a new worker for every statement (a test switch). */
  recycle?: "each";
  /** Statements a build must have to compute before workers start (default AHEAD_MIN). */
  aheadMin?: number;
}

/** A build computes statements ahead in workers only when it has this many to compute. */
export const AHEAD_MIN = 24;

/** A statement sent to a worker: its inputs as plain records, with their reply lines. */
interface AheadTask {
  op: Operation;
  parts: string[];
  inputs: { id: string; buf: Uint8Array; lines: string[] }[];
}

/** A worker's answer: the part as a plain record and the entry's fields, or why it has none. */
type AheadAnswer =
  | {
      ok: true;
      buf: Uint8Array;
      names: string[];
      partNames: string[];
      notes: string[];
      ms: number;
      lines: string[];
      reply?: string;
    }
  | { ok: false; why: string };

/** What the workers did in the last build (not in the reply: the reply is the same without them). */
export interface AheadStats {
  workers: number;
  sent: number;
  used: number;
  /** Results not used: refused, read other steps, a worker failed, or a key that changed. */
  unused: number;
}

export interface BuildReport {
  /** True when nothing was refused, skipped, buried or unseen. */
  ok: boolean;
  check: boolean;
  /** Statements in the document. */
  statements: number;
  /** Statements that made their own result (a refused change passes its body on: not counted). */
  built: number;
  /**
   * Every statement's result that has one (a refused change: its body as it was). With `lean`,
   * only the model; with the disk cache, what ran or was read, and the model.
   */
  results: Map<string, HardValue>;
  /** Every name (made by a statement) with the statement that made it. */
  names: Map<string, string>;
  refusals: Refusal[];
  /** Statements that ran, in order, with their time in ms (a finish per part: `fin[part]`). */
  ran: { id: string; ms: number }[];
  /** Statements taken from the cache (memory or disk). */
  reused: string[];
  /** Notes the build adds (unions built without parts, check mode's limits, the finish per part). */
  notes: string[];
  ms: number;
  /** The id of the last statement with a result (the model). */
  last: string | null;
  /** A partial build (`only`, `upto`): the statements left out, in document order. */
  left?: string[];
  /** The disk cache, when on: statements read, parts loaded, files written and their bytes. */
  disk?: {
    dir: string;
    read: number;
    loaded: number;
    written: number;
    bytes: number;
    ms: number;
  };
}

interface Entry {
  key: string;
  /** The result; undefined when it has none, or (hasValue) when it is on disk or was freed. */
  value: HardValue | undefined;
  hasValue: boolean;
  /** The result is the first input's (a refused change). */
  pass: boolean;
  names: string[];
  /** The part's face names, for the unseen check. */
  partNames: string[];
  /** The part's reply lines (a union's buried warnings). */
  lines: string[];
  /** False for a value passed through from the input (a refused change): never freed here. */
  owned: boolean;
  /** Refusals this statement gave when it ran (replayed when it is reused). */
  refusals: Refusal[];
  notes: string[];
  /** Time it took when it ran, ms. */
  ms: number;
  used: number;
  kind: string;
  finish?: FinishReport;
  /** Its part is kept on disk (the model, a union's part, a part finished before a union). */
  stored?: boolean;
  /** Read from disk in this process. */
  fromDisk?: boolean;
}

/** A vertex looser than this (metres) after a statement is named at that statement. */
export const LOOSE_LIMIT = 0.0001;
/** A vertex looser than this (metres) that the repair cannot tighten refuses its statement. */
export const LOOSE_REFUSE = 0.0005;

/** A statement that ran this long (ms) keeps its part on disk. */
const KEEP_SLOW_MS = 2000;

/** Kinds that combine several inputs (a missing input is left out, not waited on). */
const COMBINE = new Set(["union"]);

function parseError(e: unknown): {
  code: string;
  cause: string;
  place: string;
  fix: string;
} {
  // a kernel error, or any tool's error of the same shape (code, place, retry)
  const k = e as { code?: unknown; place?: unknown; retry?: unknown };
  const msg = e instanceof Error ? e.message : String(e);
  if (
    e instanceof KernelError ||
    (e instanceof Error &&
      typeof k.code === "string" &&
      typeof k.place === "string" &&
      typeof k.retry === "string")
  ) {
    const cause = msg.split(" Where:")[0]!.split(" Fix:")[0]!;
    return {
      code: k.code as string,
      cause,
      place: k.place as string,
      fix: k.retry as string,
    };
  }
  const w = /^(.*?)(?: Where: (.*?))?(?: Fix: (.*))?$/s.exec(msg);
  return {
    code: "error",
    cause: w?.[1] ?? msg,
    place: w?.[2] ?? "",
    fix: w?.[3] ?? "",
  };
}

const hash = (v: unknown) =>
  createHash("sha1").update(JSON.stringify(v)).digest("hex");

/**
 * What a statement reads besides its params and inputs, for its cache key: the traced outlines
 * its refs name (from the reference set or the state they name, with their pictures), every
 * picture when it states picture points or spans, the origin pixels, the default weld of a
 * union when refs are in use, and the keys of earlier statements whose faces it names that are
 * not its inputs. A changed outline under the same name changes the key.
 */
export function readsOf(
  op: Operation,
  opts: RefOptions,
  earlier: { id: string; key: string }[],
): unknown {
  const named = new Map<string, RefSpec>();
  let pictures = false;
  const walk = (v: unknown, k?: string): void => {
    if (Array.isArray(v)) {
      if (k === "refs")
        for (const x of v)
          if (typeof x === "string") named.set(JSON.stringify([x]), { ref: x });
      for (const x of v) walk(x);
      return;
    }
    if (!v || typeof v !== "object") return;
    if (isRef(v))
      named.set(JSON.stringify([v.ref, v.state ?? "", v.picture ?? ""]), v);
    if (isPicturePoint(v) || isPictureSpan(v)) pictures = true;
    for (const [kk, x] of Object.entries(v)) walk(x, kk);
  };
  walk(op.params);
  const out: unknown[] = [];
  const srcOf = (state?: string) => (state ? opts.states?.[state] : opts.refs);
  if (named.size || pictures) {
    const pics = new Set<string>();
    for (const r of named.values()) {
      const s = srcOf(r.state);
      if (!s) {
        out.push(["no-source", r.ref, r.state ?? ""]);
        continue;
      }
      const set = referencesOf(s);
      const os = set.outlines.filter(
        (o) => o.name === r.ref && (!r.picture || o.picture === r.picture),
      );
      out.push(["outline", r.ref, r.state ?? "", r.picture ?? "", os]);
      for (const o of os) pics.add(`${r.state ?? ""}\u0000${o.picture}`);
    }
    for (const p of pics) {
      const [state, name] = p.split("\u0000");
      const s = srcOf(state || undefined);
      if (s)
        out.push([
          "picture",
          state,
          referencesOf(s).pictures.filter((x) => x.name === name),
        ]);
    }
    if (pictures)
      out.push([
        "pictures",
        opts.refs ? referencesOf(opts.refs).pictures : null,
        Object.fromEntries(
          Object.entries(opts.states ?? {}).map(([k, s]) => [
            k,
            referencesOf(s).pictures,
          ]),
        ),
      ]);
    out.push(["origin", opts.origin_px ?? null]);
  }
  if (COMBINE.has(op.kind)) out.push(["weld", opts.weld ?? null, !!opts.refs]);
  const text = JSON.stringify(op.params ?? {});
  for (const e of earlier)
    if (
      text.includes(`"${e.id}`) &&
      !op.inputs.some((r) => refOwner(r) === e.id) &&
      namesFaceOf(op.params, e.id)
    )
      out.push(["faces-of", e.id, e.key]);
  return out;
}

const opKey = (
  op: Operation,
  inputKeys: string[],
  check: boolean,
  reads: unknown = [],
) =>
  hash([
    reads,
    BUILD_STORE_VERSION,
    check,
    op.id,
    op.kind,
    op.solid,
    op.stage,
    op.params,
    op.inputs,
    op.names,
    inputKeys,
  ]);

/** True when the params name a face of statement `id` (`"id:..."` or a pattern copy `"id.3:..."`). */
function namesFaceOf(params: unknown, id: string): boolean {
  const s = JSON.stringify(params ?? {});
  return s.includes(`"${id}:`) || new RegExp(`"${id}\\.\\d+[.:]`).test(s);
}

/** A partial build: these statements and what they depend on, or the document up to one. */
export interface PartialOptions {
  /** Build these statements and every statement they depend on (inputs, faces they name). */
  only?: string[];
  /** Build the document up to and including this statement. */
  upto?: string;
}

/**
 * The document cut to a partial build: the statements `only` names with what they depend on
 * (their inputs, and the statements whose faces their params name, down to the forms), or every
 * statement up to `upto`. Refuses a name that is not a statement, with the nearest.
 */
export function partialDoc(
  doc: AssetDoc,
  o: PartialOptions,
): { doc: AssetDoc; left: string[]; note: string } {
  if (!o.only?.length && o.upto === undefined)
    return { doc, left: [], note: "" };
  const ids = doc.ops.map((x) => x.id);
  const byId = new Map(doc.ops.map((x) => [x.id, x]));
  for (const n of [
    ...(o.only ?? []),
    ...(o.upto !== undefined ? [o.upto] : []),
  ])
    if (!byId.has(n))
      throw new KernelError(
        "query.name",
        `partial build: no statement "${n}".`,
        `nearest: ${nearestNames(n, ids, 3).join(", ")}`,
        `name statements of the document (only: ["${nearestNames(n, ids, 1)[0]}"])`,
      );
  const keep = new Set<string>();
  if (o.upto !== undefined) {
    for (const x of doc.ops) {
      keep.add(x.id);
      if (x.id === o.upto) break;
    }
  } else {
    const walk = (id: string) => {
      if (keep.has(id)) return;
      const op = byId.get(id);
      if (!op) return;
      keep.add(id);
      for (const r of op.inputs) walk(refOwner(r));
      // a face of an earlier statement named in the params (a feature on a feature's floor)
      for (const x of doc.ops) {
        if (x.id === id) break;
        if (namesFaceOf(op.params, x.id)) walk(x.id);
      }
    };
    for (const n of o.only!) walk(n);
  }
  const left = ids.filter((x) => !keep.has(x));
  const what =
    o.upto !== undefined
      ? `up to "${o.upto}"`
      : `${o.only!.map((x) => `"${x}"`).join(", ")} and what ${o.only!.length > 1 ? "they depend" : "it depends"} on`;
  return {
    doc: { ...doc, ops: doc.ops.filter((x) => keep.has(x.id)) },
    left,
    note: `partial build: ${keep.size} of ${ids.length} statement(s), ${what}; left out ${left.length}${left.length ? ` (${left.slice(0, 8).join(", ")}${left.length > 8 ? ", ..." : ""})` : ""}`,
  };
}

/**
 * The document without its finish statements (a draft build, `finish: "later"`): a statement
 * that takes a finish takes the finish's input instead, and a partial build naming a finish
 * names its input.
 */
export function withoutFinish(
  doc: AssetDoc,
  o: PartialOptions,
): { doc: AssetDoc; partial: PartialOptions; owed: string[] } {
  const to = new Map<string, string>();
  for (const op of doc.ops)
    if (op.kind === "finish" && op.inputs[0]) {
      const src = refOwner(op.inputs[0]);
      to.set(op.id, to.get(src) ?? src);
    }
  if (!to.size) return { doc, partial: o, owed: [] };
  const map = (id: string) => to.get(id) ?? id;
  const ops = doc.ops
    .filter((op) => !to.has(op.id))
    .map((op) => ({
      ...op,
      inputs: op.inputs.map((r) => (to.has(r) ? map(r) : r)),
    }));
  return {
    doc: { ...doc, ops },
    partial: {
      ...(o.only ? { only: [...new Set(o.only.map(map))] } : {}),
      ...(o.upto !== undefined ? { upto: map(o.upto) } : {}),
    },
    owed: [...to.keys()],
  };
}

const isFinish = (op: Operation) => op.kind === "finish";
const uniqueNames = (v: HardValue | undefined) =>
  v instanceof Part ? [...new Set(v.names())] : [];

/**
 * A builder that keeps its cache between builds (one per document and library instance).
 * `build(doc)` runs every statement, going past refusals; `build(doc, { check: true })` checks.
 */
export class HardBuilder {
  readonly cad: Cad;
  private readonly opts: BuildOptions;
  private readonly kinds: ReturnType<typeof buildEvaluator>["kinds"];
  private readonly cache = new Map<string, Entry>();
  /** Edges where a part meets the others, by the part's key and its neighbours' keys. */
  private readonly joinedCache = new Map<string, Set<string>>();
  /** The distance between two parts (metres), by their two keys. */
  private readonly gapCache = new Map<string, number>();
  private readonly store: BuildStore | null;
  private count = 0;
  /** The parts the evaluator's refs know (a worker's result is recorded there when taken). */
  private readonly refs: RefContext | undefined;
  private pool: Promise<CadPool | null> | null = null;
  /** What the workers did in the last build (null: none ran). */
  ahead: AheadStats | null = null;
  /** The time each statement took when it last ran on this builder, ms (worker order). */
  private readonly lastMs = new Map<string, number>();

  constructor(cad: Cad, opts: BuildOptions = {}) {
    this.cad = cad;
    this.opts = opts;
    const ev = buildEvaluator(cad, opts);
    this.kinds = ev.kinds;
    this.refs = ev.refs;
    const d = opts.disk;
    this.store =
      d && !opts.lean
        ? typeof d === "string"
          ? new BuildStore(d)
          : typeof d === "object"
            ? new BuildStore(d.dir ?? buildStoreDir(), d.limit)
            : new BuildStore()
        : null;
  }

  /** Number of cached statement results. */
  get size(): number {
    return this.cache.size;
  }

  /** Library objects held by the cached results (each part's scope counted once). */
  liveObjects(): number {
    const seen = new Set<Part>();
    let n = 0;
    for (const e of this.cache.values())
      if (e.owned && e.value instanceof Part && !seen.has(e.value)) {
        seen.add(e.value);
        n += e.value.scope.size;
      }
    return n;
  }

  async build(
    stated: AssetDoc,
    o: PartialOptions & {
      check?: boolean;
      stopAtFirst?: boolean;
      /** "later": the finish statements are not run (a draft to look at); the reply says the finish is owed. */
      finish?: "later" | "now";
    } = {},
  ): Promise<BuildReport> {
    // mesh rules change no statement's result: left out of what is built and cached
    const doc = withoutMeshRules(stated);
    const check = !!o.check;
    // the union's hidden-face counts of unchanged pairs are kept beside the statements' records
    setHiddenStore(this.store ? this.store.dir : null);
    const later = o.finish === "later" ? withoutFinish(doc, o) : null;
    const part = partialDoc(later?.doc ?? doc, later?.partial ?? o);
    const r = await (check
      ? withChecking(() => this.run(part.doc, true, !!o.stopAtFirst))
      : this.run(part.doc, false, !!o.stopAtFirst));
    if (part.left.length) {
      r.left = part.left;
      r.notes.unshift(part.note);
    }
    if (later?.owed.length)
      r.notes.unshift(
        `finish owed: ${later.owed.map((x) => `"${x}"`).join(", ")} not run (finish: "later"); the model${r.last ? ` "${r.last}"` : ""} is unfinished; build again without finish: "later" to finish it (the parts built now are reused)`,
      );
    return r;
  }

  private async run(
    doc: AssetDoc,
    check: boolean,
    stopAtFirst: boolean,
  ): Promise<BuildReport> {
    const t0 = performance.now();
    const n = ++this.count;
    const lean = !!this.opts.lean;
    const store = check ? null : this.store;
    const diskRead0 = store?.readFiles ?? 0;
    const diskBytes0 = store?.written ?? 0;
    const diskFiles0 = store?.writtenFiles ?? 0;
    let diskMs = 0;
    let loaded = 0;
    const keys = new Map<string, string>();
    /** Statements keyed so far, in order (a statement naming their faces reads them). */
    const earlier: { id: string; key: string }[] = [];
    const results = new Map<string, HardValue>();
    /** The entry each statement has in this build. */
    const meta = new Map<string, Entry>();
    /** The statement as it ran in this build (missing union inputs left out). */
    const asRun = new Map<string, Operation>();
    const names = new Map<string, string>();
    const refusals: Refusal[] = [];
    const notes: string[] = [];
    const ran: { id: string; ms: number }[] = [];
    let built = 0;
    const reused: string[] = [];
    const parts = new Set(doc.parts.map((p) => p.name));
    /** Statements with no result, and the refused statement each waits on. */
    const dead = new Map<string, string>();
    /** Statements that were refused (with or without a passed-through result). */
    const refused = new Set<string>();
    /** Statements check mode left uncut (their faces do not exist). */
    const uncut = new Set<string>();
    /** An unchecked statement stands on a face of this one: its footprint stands in. */
    const standIn = new Map<string, string>();
    let stopped: { id: string; why: string } | null = null;
    const opById = new Map(doc.ops.map((o) => [o.id, o]));
    /**
     * Uncut changes up the chain of first inputs before `op` that come within NEAR of it, or
     * whose footprint is not known (check mode). A statement refused before it was placed (no
     * footprint: its own sizes, its count on the face) is refused alike in the build.
     */
    const nearUncut = (
      op: Operation,
      limit: number,
      knownToo = true,
    ): string[] => {
      const out: string[] = [];
      if (!hasPrint(op.id)) return out;
      let c = opById.get(refOwner(op.inputs[0] ?? ""));
      while (c) {
        if (uncut.has(c.id)) {
          let w = c.id;
          while (!hasPrint(w) && standIn.has(w)) w = standIn.get(w)!;
          const g = printGap(op.id, w);
          if (g === null || (knownToo && g < limit)) out.push(c.id);
        }
        c = opById.get(refOwner(c.inputs[0] ?? ""));
      }
      return out.reverse();
    };
    // who takes each statement's result (lean frees it after the last; the disk keeps the
    // parts a union takes)
    const takers = new Map<string, Operation[]>();
    for (const op of doc.ops)
      for (const r of op.inputs)
        if (!parts.has(r)) {
          const w = refOwner(r);
          takers.getOrInsertComputed(w, () => []).push(op);
        }
    // a finish whose input is a union only it takes: finished per part (decided at the union)
    const perPartOn = this.opts.perPart !== false && !check;
    const perPartOf = new Map<string, string>();
    if (perPartOn)
      for (const op of doc.ops) {
        if (!isFinish(op) || op.inputs.length !== 1) continue;
        if ((op.params as { per_part?: unknown }).per_part === false) continue;
        const u = opById.get(refOwner(op.inputs[0]!));
        if (!u || !COMBINE.has(u.kind) || op.inputs[0] !== u.id) continue;
        if ((takers.get(u.id) ?? []).length !== 1) continue;
        perPartOf.set(u.id, op.id);
      }
    const deferred = new Map<string, Operation>();
    /** A union built without inputs: the statements refused first that they wait on. */
    const unionMissing = new Map<string, string[]>();
    /** A union's refusal of a part apart, or its note, names the refusal it may follow from. */
    const followOn = (
      id: string,
      rs: Refusal[],
      ns: string[],
      lines: string[],
    ) => {
      const first = [...new Set(unionMissing.get(id) ?? [])];
      if (!first.length) return { rs, ns };
      const why = `the union was built without ${first.map((x) => `"${x}"`).join(", ")} (refused first): a part standing on ${first.length > 1 ? "them" : "it"} stands apart now; answer the refusal of "${first[0]}" first`;
      const out = rs.map((x) =>
        x.id === id && x.code === "union.touch"
          ? {
              ...x,
              cause: `${x.cause} Note: ${why}`,
              fix: `answer the refusal of "${first[0]}" first; then: ${x.fix}`,
            }
          : x,
      );
      const more = lines.some((l) => /apart, kept as their own bodies/.test(l))
        ? [`"${id}": ${why}`]
        : [];
      return { rs: out, ns: [...ns, ...more] };
    };
    /** Statements this build read from disk (a turned statement's axis must then be made). */
    let usedDisk = false;

    // ---- a result when it is needed: memory, the input passed on, disk, or run again ----
    const ensure = async (id: string): Promise<HardValue | undefined> => {
      if (results.has(id)) return results.get(id);
      const e = meta.get(id);
      if (!e || !e.hasValue) return undefined;
      if (e.value !== undefined) {
        results.set(id, e.value);
        return e.value;
      }
      const op = asRun.get(id) ?? opById.get(id)!;
      if (e.pass) {
        const v = await ensure(refOwner(op.inputs[0] ?? ""));
        e.value = v;
        if (v !== undefined) results.set(id, v);
        return v;
      }
      if (e.stored && store) {
        const t = performance.now();
        const pk = store.part(e.key);
        if (pk) {
          const p = Part.unpack(this.cad, pk);
          for (const l of e.lines) addRefLine(p, l);
          if (e.finish) markFinished(p, e.finish.step, e.finish);
          e.value = p;
          e.owned = true;
          loaded++;
          diskMs += performance.now() - t;
          results.set(id, p);
          return p;
        }
      }
      // run it again (its result was freed, or not kept on disk)
      for (const r of op.inputs) if (!parts.has(r)) await ensure(refOwner(r));
      await this.makeAxes(op, opById, results, parts);
      const fresh = await this.runOne(op, results, parts, false);
      ran.push({ id: op.id, ms: fresh.ms });
      e.value = fresh.value;
      e.owned = fresh.owned;
      if (fresh.value !== undefined) results.set(id, fresh.value);
      return fresh.value;
    };
    /** The entry for a key: memory, else disk. */
    const lookup = (key: string): Entry | undefined => {
      const m = this.cache.get(key);
      if (m) return m;
      if (!store) return undefined;
      const t = performance.now();
      const s = store.meta(key);
      diskMs += performance.now() - t;
      if (!s) return undefined;
      usedDisk = true;
      const e: Entry = {
        key,
        value: undefined,
        hasValue: s.hasValue,
        pass: s.pass,
        names: s.names,
        partNames: s.partNames,
        lines: s.lines,
        owned: s.owned,
        refusals: s.refusals as Refusal[],
        notes: s.notes,
        ms: s.ms,
        used: n,
        kind: s.kind,
        ...(s.finish ? { finish: s.finish } : {}),
        stored: s.part,
        fromDisk: true,
      };
      this.cache.set(key, e);
      return e;
    };
    // lean: a result is freed once every statement that takes it has run
    const left = new Map<string, number>();
    for (const [w, list] of takers) left.set(w, list.length);
    const release = (id: string) => {
      if (!lean) return;
      const k = (left.get(id) ?? 0) - 1;
      left.set(id, k);
      if (k > 0) return;
      const e = meta.get(id);
      const v = results.get(id);
      results.delete(id);
      if (!e) return;
      this.cache.delete(e.key);
      const still = [...results.values()].includes(v as HardValue);
      if (e.owned && v instanceof Part && !still)
        try {
          v.dispose();
        } catch {
          // a part of a library instance that stopped
        }
      e.value = undefined;
    };

    // ---- check mode: a body as the build makes it, for a statement that stands on cut faces ----
    /** Real results by statement (check mode), and the parts made for them (freed after). */
    const realVals = new Map<string, HardValue | undefined>();
    const realMade: Part[] = [];
    let realRuns = 0;
    /** Check mode: the check result of `id` is not the build's (an uncut change up its chain). */
    const staleOf = new Map<string, boolean>();
    const stale = (id: string): boolean => {
      if (uncut.has(id)) return true;
      const known = staleOf.get(id);
      if (known !== undefined) return known;
      const o = opById.get(id);
      const s =
        !!o &&
        (COMBINE.has(o.kind) ||
          o.inputs.some((r) => !parts.has(r) && stale(refOwner(r))));
      // only settled once the statement has run (uncut is known then)
      if (meta.has(id)) staleOf.set(id, s);
      return s;
    };
    /**
     * Check mode: statement `id`'s result as the full build makes it: its chain run with check
     * mode off. Undefined when a union, finish or refusal stands in the chain (not foreseen).
     */
    const realOf = async (id: string): Promise<HardValue | undefined> => {
      if (realVals.has(id)) return realVals.get(id);
      realVals.set(id, undefined);
      const o = asRun.get(id) ?? opById.get(id);
      if (!o || COMBINE.has(o.kind) || isFinish(o) || o.stage === "finish")
        return undefined;
      const tmp = new Map<string, HardValue>();
      for (const r of o.inputs) {
        if (parts.has(r)) continue;
        const w = refOwner(r);
        const v = stale(w) ? await realOf(w) : results.get(w);
        if (v === undefined) return undefined;
        tmp.set(w, v);
      }
      await this.makeAxes(o, opById, tmp, parts);
      const e = await withoutChecking(() => this.runOne(o, tmp, parts, false));
      realRuns++;
      if (e.refusals.some((x) => x.class === "refused" && x.id === o.id)) {
        // refused: the build passes its first input on
        if (e.owned && e.value instanceof Part) e.value.dispose();
        const v = COMBINE.has(o.kind)
          ? undefined
          : tmp.get(refOwner(o.inputs[0] ?? ""));
        realVals.set(id, v);
        return v;
      }
      if (e.owned && e.value instanceof Part) realMade.push(e.value);
      realVals.set(id, e.value);
      return e.value;
    };
    /**
     * Check mode: statement `op` checked on its first input as the build makes it (refusals as
     * the build gives them), or null when that body cannot be made here.
     */
    const checkOnReal = async (op: Operation): Promise<Refusal[] | null> => {
      const w = refOwner(op.inputs[0] ?? "");
      const base = await realOf(w);
      if (base === undefined) return null;
      const tmp = new Map(results);
      tmp.set(w, base);
      for (const r of op.inputs.slice(1))
        if (!parts.has(r) && stale(refOwner(r))) {
          const v = await realOf(refOwner(r));
          if (v === undefined) return null;
          tmp.set(refOwner(r), v);
        }
      dropPrint(op.id);
      const e = await this.runOne(op, tmp, parts, true);
      if (e.owned && e.value instanceof Part && e.value !== base)
        e.value.dispose();
      return e.refusals.map((x) =>
        x.id === op.id
          ? {
              ...x,
              cause: `${x.cause} (checked on the body as the build makes it)`,
            }
          : x,
      );
    };

    // statements computed ahead in workers (not in check mode)
    const ahead = check
      ? null
      : await this.planAhead(doc, parts, perPartOf, meta, keys, results);
    this.ahead = ahead?.stats ?? null;

    for (const op0 of doc.ops) {
      ahead?.pump();
      let op = op0;
      const skip = (why: string, waits: string, cls: RefusalClass) => {
        dead.set(op.id, dead.get(waits) ?? waits);
        refusals.push({
          id: op.id,
          kind: op.kind,
          class: cls,
          code: cls,
          cause: why,
          place: "",
          fix:
            cls === "unchecked"
              ? "run the full build to check it"
              : `answer the refusal of "${dead.get(waits) ?? waits}" first`,
          waits: dead.get(waits) ?? waits,
        });
      };
      if (stopped) {
        skip(stopped.why, stopped.id, "skipped");
        continue;
      }
      if (check && (isFinish(op) || op.stage === "finish")) {
        // a finish needs the real edges: not foreseen
        const v = results.get(refOwner(op.inputs[0] ?? ""));
        if (v) results.set(op.id, v);
        notes.push(
          `"${op.id}" (${op.kind}) not checked: a finish needs the cut edges`,
        );
        continue;
      }
      // inputs: a missing one is left out of a union, else the statement waits on it
      const missing = op.inputs.filter(
        (r) => !parts.has(r) && dead.has(refOwner(r)),
      );
      if (missing.length) {
        const alive = op.inputs.filter((r) => !missing.includes(r));
        if (COMBINE.has(op.kind) && alive.length) {
          unionMissing.set(
            op.id,
            missing.map((r) => dead.get(refOwner(r)) ?? refOwner(r)),
          );
          notes.push(
            `"${op.id}" built without ${missing.map((r) => `"${r}"`).join(", ")} (refused or skipped)`,
          );
          op = { ...op, inputs: alive };
        } else {
          const w = refOwner(missing[0]!);
          skip(
            `its input "${missing[0]}" has no result: "${dead.get(w) ?? w}" was refused`,
            w,
            "skipped",
          );
          continue;
        }
      }
      // a face of a refused (or, in check mode, uncut) statement named in the params
      const waitsOn = [...refused, ...uncut].find(
        (r) => r !== op.id && namesFaceOf(op.params, r),
      );
      if (waitsOn) {
        if (uncut.has(waitsOn) && !refused.has(waitsOn)) {
          const v = results.get(refOwner(op.inputs[0] ?? ""));
          if (v) results.set(op.id, v);
          // checked on the body as the build makes it (its statements built for real)
          const real = COMBINE.has(op.kind) ? null : await checkOnReal(op);
          if (real) {
            refusals.push(...real);
            if (real.some((x) => x.id === op.id && x.class === "refused"))
              refused.add(op.id);
            else {
              uncut.add(op.id);
              standIn.set(op.id, waitsOn);
            }
            continue;
          }
          refusals.push({
            id: op.id,
            kind: op.kind,
            class: "unchecked",
            code: "unchecked",
            cause: `it names a face of "${waitsOn}", which check mode does not cut`,
            place: "",
            fix: "run the full build to check it",
            waits: waitsOn,
          });
          uncut.add(op.id);
          standIn.set(op.id, waitsOn);
          continue;
        }
        const v = await ensure(refOwner(op.inputs[0] ?? ""));
        refused.add(op.id);
        if (v && !COMBINE.has(op.kind)) results.set(op.id, v);
        else dead.set(op.id, dead.get(waitsOn) ?? waitsOn);
        refusals.push({
          id: op.id,
          kind: op.kind,
          class: "skipped",
          code: "skipped",
          cause: `it names a face of "${waitsOn}", which was refused`,
          place: "",
          fix: `answer the refusal of "${waitsOn}" first`,
          waits: waitsOn,
        });
        continue;
      }
      const inputKeys = op.inputs.map((r) =>
        parts.has(r)
          ? `part:${r}:${JSON.stringify(doc.parts.find((p) => p.name === r))}`
          : (keys.get(refOwner(r)) ?? ""),
      );
      const key = opKey(op, inputKeys, check, readsOf(op, this.opts, earlier));
      keys.set(op.id, key);
      earlier.push({ id: op.id, key });
      asRun.set(op.id, op);
      for (const d of op.names) names.set(`${op.id}:${d.role}`, op.id);
      // a union that a finish takes part by part: joined there, from the finished parts
      if (perPartOf.has(op.id) && op.inputs.length >= 2) {
        deferred.set(op.id, op);
        continue;
      }
      let entry: Entry | undefined;
      if (isFinish(op) && deferred.has(refOwner(op.inputs[0] ?? ""))) {
        const u = deferred.get(refOwner(op.inputs[0]!))!;
        entry = lookup(key);
        if (entry) reused.push(op.id);
        else {
          entry = await this.perPart(op, u, keys, ensure, parts, ran, reused);
          entry.key = key;
          this.cache.set(key, entry);
        }
        meta.set(u.id, entry);
        entry.used = n;
        const finRefused = entry.refusals.some(
          (r) => r.id === op.id && r.class === "refused",
        );
        if (finRefused) refused.add(op.id);
        // the union and the finish each made their result
        if (entry.hasValue) built += finRefused ? 1 : 2;
        {
          const f = followOn(u.id, entry.refusals, entry.notes, entry.lines);
          refusals.push(...f.rs);
          notes.push(...f.ns);
        }
        meta.set(op.id, entry);
        if (entry.value !== undefined) {
          results.set(op.id, entry.value);
          results.set(u.id, entry.value);
        }
        for (const nm of entry.names) names.set(nm, op.id);
        for (const r of u.inputs) release(refOwner(r));
        continue;
      }
      let entry0 = lookup(key);
      if (entry0) reused.push(op.id);
      else {
        // computed ahead in a worker with this key: taken as a stored record is
        entry0 = (await ahead?.take(op.id, key)) ?? undefined;
        if (!entry0) {
          for (const r of op.inputs)
            if (!parts.has(r)) await ensure(refOwner(r));
          if (usedDisk) await this.makeAxes(op, opById, results, parts);
          if (check) dropPrint(op.id);
          entry0 = await this.runOne(op, results, parts, check);
        }
        entry0.key = key;
        this.cache.set(key, entry0);
        ran.push({ id: op.id, ms: entry0.ms });
        this.lastMs.set(op.id, entry0.ms);
        this.opts.trace?.({
          id: op.id,
          kind: op.kind,
          ms: entry0.ms,
          bytes: this.cad.memoryBytes(),
          live: this.liveObjects(),
        });
      }
      entry = entry0;
      entry.used = n;
      meta.set(op.id, entry);
      // check mode: a refusal near an earlier uncut change on its body (a cut that would split,
      // move or cover the face it stands on) cannot be told without the cut: a caution, not a
      // refusal. Far from every uncut change it stands as the full build gives it.
      const failed = entry.refusals.some(
        (x) => x.class === "refused" && x.id === op.id,
      );
      // a refusal: any uncut change within NEAR; a pass: one it overlaps (a gap leaves the
      // build's overlap test nothing to find)
      // (a pass that allows overlaps: only an uncut change whose footprint is not known)
      const allows =
        (op.params as { allow_overlap?: unknown }).allow_overlap === true;
      const near = check
        ? nearUncut(op, failed ? NEAR : 1e-6, failed || !allows)
        : [];
      const nearText = `it ${failed ? `stands within ${fmtMm(NEAR)} of` : "may overlap"} ${near
        .slice(0, 3)
        .map((u) => `"${u}"`)
        .join(
          ", ",
        )}${near.length > 3 ? ` and ${near.length - 3} more` : ""}, not cut in check mode`;
      // near an uncut change: checked again on the body as the build makes it, when it can be made
      const onReal =
        near.length && !COMBINE.has(op.kind) ? await checkOnReal(op) : null;
      const mine: Refusal[] =
        onReal ??
        entry.refusals.map((x) =>
          near.length && x.class === "refused" && x.id === op.id
            ? {
                ...x,
                class: "caution" as const,
                cause: `cannot tell without a build: ${nearText}; as the body stands uncut: ${x.cause}`,
                fix: `build it (only: ["${op.id}"]) to know; if the build refuses it: ${x.fix}`,
              }
            : x,
        );
      // passed its checks, but next to an uncut change (an overlap with it, a face it splits):
      // also only a build can tell
      if (onReal && !mine.some((r) => r.id === op.id && r.class === "refused"))
        uncut.add(op.id);
      if (!onReal && near.length && !mine.some((r) => r.id === op.id))
        mine.push({
          id: op.id,
          kind: op.kind,
          class: "caution",
          code: "check.near",
          cause: `cannot tell without a build: ${nearText}; it passed its checks on the body as it stands uncut`,
          place: "",
          fix: `build it (only: ["${op.id}"]) to know`,
        });
      {
        const f = COMBINE.has(op.kind)
          ? followOn(op.id, mine, entry.notes, entry.lines)
          : { rs: mine, ns: entry.notes };
        refusals.push(...f.rs);
        notes.push(...f.ns);
      }
      if (mine.some((r) => r.id === op.id && r.class === "caution"))
        uncut.add(op.id);
      else if (mine.some((r) => r.id === op.id && r.class === "refused")) {
        refused.add(op.id);
        if (entry.refusals.some((r) => r.code === "library.lost"))
          stopped = {
            id: op.id,
            why: `the library stopped at "${op.id}"`,
          };
        else if (stopAtFirst)
          stopped = {
            id: op.id,
            why: `the build stops at the first refusal ("${op.id}"; stopAtFirst)`,
          };
      }
      for (const r of op.inputs) if (!parts.has(r)) release(refOwner(r));
      if (!entry.hasValue) {
        dead.set(op.id, op.id);
        continue;
      }
      if (entry.pass) {
        const v = results.get(refOwner(op.inputs[0] ?? ""));
        if (v !== undefined) {
          entry.value = v;
          results.set(op.id, v);
        }
      } else if (entry.value !== undefined) results.set(op.id, entry.value);
      if (entry.owned) built++;
      for (const nm of entry.names) names.set(nm, op.id);
      // check mode: a change that made no faces of its own was not cut
      if (
        check &&
        op.inputs.length &&
        !COMBINE.has(op.kind) &&
        !entry.names.some(
          (x) => x.startsWith(`${op.id}:`) || x.startsWith(`${op.id}.`),
        )
      )
        uncut.add(op.id);
    }

    ahead?.end();
    if (realRuns)
      notes.push(
        `check mode built ${realRuns} statement(s) for real, to check the statements that stand on faces or next to changes it does not cut as the build checks them`,
      );
    {
      const kept = new Set(results.values());
      for (const p of realMade) if (!kept.has(p)) p.dispose();
    }
    // after the build: parts a union buried, features whose faces are gone
    if (!check) this.lostFeatures(doc, meta, refusals, refused, dead);
    let last: string | null = null;
    for (const op of doc.ops)
      if (meta.get(op.id)?.hasValue || results.has(op.id)) last = op.id;
    if (last) await ensure(last);
    // the disk: every statement's record, and the parts a later build needs
    if (store) {
      const t = performance.now();
      this.writeDisk(store, doc, meta, takers, last);
      store.trim();
      diskMs += performance.now() - t;
    }
    if (lean) {
      // nothing kept: the model is handed over, every other result freed
      const sinks = new Set(
        doc.ops.filter((o) => !takers.has(o.id)).map((o) => o.id),
      );
      const keepVals = new Set(
        [...sinks].map((id) => results.get(id)).filter((v) => v !== undefined),
      );
      for (const id of [...results.keys()])
        if (!sinks.has(id)) results.delete(id);
      const freed = new Set<HardValue>();
      for (const e of this.cache.values()) {
        const v = e.value;
        if (!e.owned || !(v instanceof Part) || keepVals.has(v) || freed.has(v))
          continue;
        freed.add(v);
        try {
          v.dispose();
        } catch {
          // a part of a library instance that stopped
        }
      }
      this.cache.clear();
      this.joinedCache.clear();
      this.gapCache.clear();
    } else this.evict(n);
    if (check) notes.push(CHECK_LIMITS);
    const report: BuildReport = {
      ok: !refusals.some((x) => x.class !== "caution"),
      check,
      statements: doc.ops.length,
      built,
      results,
      names,
      refusals,
      ran: ran.map((r) => ({ id: r.id, ms: r.ms })),
      reused,
      notes,
      ms: performance.now() - t0,
      last,
    };
    if (store)
      report.disk = {
        dir: store.dir,
        read: store.readFiles - diskRead0,
        loaded,
        written: store.writtenFiles - diskFiles0,
        bytes: store.written - diskBytes0,
        ms: diskMs,
      };
    return report;
  }

  /**
   * The finish `f` on each part of the union `u`, then the finished parts joined. Each part's
   * result is cached by the finish, the part's key and the edges where it meets the others; the
   * join by the finished parts' keys. A part whose finish is refused refuses the finish: the
   * union of the unfinished parts is then the result, as a refused finish leaves its body.
   */
  private async perPart(
    f: Operation,
    u: Operation,
    keys: Map<string, string>,
    ensure: (id: string) => Promise<HardValue | undefined>,
    parts: Set<string>,
    ran: { id: string; ms: number }[],
    reused: string[],
  ): Promise<Entry> {
    const t = performance.now();
    const separate = (u.params as UnionSpec).union !== "all";
    const heads: Part[] = [];
    for (const r of u.inputs) {
      const v = await ensure(refOwner(r));
      if (!(v instanceof Part)) {
        // not a part: the finish on the joined part
        const joined = await this.runOne(u, new Map(), parts, false);
        return joined;
      }
      heads.push(v);
    }
    const headsBy = new Map<string, HardValue>(
      u.inputs.map((r, i) => [refOwner(r), heads[i]!]),
    );
    // the joined part finished whole (as per_part: false would), when the parts cannot be
    const whole = async (why: string): Promise<Entry> => {
      const joined = await this.runOne(u, headsBy, parts, false);
      const base = joined.value;
      if (!(base instanceof Part)) return joined;
      const tw = performance.now();
      try {
        const p = runFinish(this.cad, f.id, base, f.params);
        base.dispose();
        joined.value = p;
        joined.names = uniqueNames(p);
        joined.partNames = joined.names;
        joined.lines = refLines(base);
        for (const l of joined.lines) addRefLine(p, l);
        joined.finish = finishReport(p);
        markFinished(p, f.id, joined.finish);
      } catch (err) {
        joined.refusals.push({
          id: f.id,
          kind: f.kind,
          class: "refused",
          ...parseError(err),
        });
      }
      // the cost said with the cause: every later build pays it again until the parts join
      joined.notes.push(
        `"${f.id}" finished the joined part (${((performance.now() - tw) / 1000).toFixed(1)} s for the whole finish, ${((performance.now() - t) / 1000).toFixed(1)} s in all; a late change pays it again until the finished parts join): ${why}`,
      );
      joined.ms = performance.now() - t;
      ran.push({ id: f.id, ms: joined.ms });
      return joined;
    };
    // edges within twice the finish's largest size of another part are the union's: a finish
    // there would cut into the contact
    const rules = ((
      f.params as { rules?: { chamfer?: number; fillet?: number }[] }
    ).rules ?? [{ chamfer: 0.0005 }]) as {
      chamfer?: number;
      fillet?: number;
    }[];
    const reach =
      2 * Math.max(0.0005, ...rules.map((r) => r.chamfer ?? r.fillet ?? 0));
    // parts the union welds are welded before their finish, so the finished parts touch
    const welded = this.weldHeads(u, heads, keys);
    const wparts = welded.parts;
    const boxes = wparts.map((p) => p.box());
    const overlap = (i: number, j: number) =>
      [0, 1, 2].every(
        (k) =>
          boxes[i]!.min[k]! <= boxes[j]!.max[k]! + reach &&
          boxes[j]!.min[k]! <= boxes[i]!.max[k]! + reach,
      );
    const finished: Part[] = [];
    const fkeys: string[] = [];
    const reports: FinishReport[] = [];
    let joinedAll = 0;
    let failed: unknown = null;
    for (let i = 0; i < heads.length; i++) {
      const ref = u.inputs[i]!;
      const pk = welded.keys[i]!;
      const near = wparts
        .map((_, j) => j)
        .filter((j) => j !== i && overlap(i, j));
      const jkey = hash([pk, near.map((j) => welded.keys[j]!)]);
      let joined = this.joinedCache.get(jkey);
      if (!joined) {
        joined = joinedEdges(
          this.cad,
          wparts[i]!,
          near.map((j) => wparts[j]!),
          reach,
        );
        this.joinedCache.set(jkey, joined);
      }
      joinedAll += joined.size;
      const key = hash([
        BUILD_STORE_VERSION,
        "finish-part",
        f.id,
        f.kind,
        f.params,
        pk,
        [...joined].sort(),
      ]);
      const label = `${f.id}[${refOwner(ref)}]`;
      let e = this.cache.get(key) ?? this.diskEntry(key);
      if (e && e.value === undefined && e.stored && this.store) {
        const pkd = this.store.part(key);
        if (pkd) {
          const p = Part.unpack(this.cad, pkd);
          e.value = p;
          e.owned = true;
        } else e = undefined;
      }
      if (e && e.value instanceof Part) reused.push(label);
      else {
        const t1 = performance.now();
        let p: Part;
        try {
          p = runFinish(this.cad, f.id, wparts[i]!, f.params, {
            exclude: joined,
          });
        } catch (err) {
          failed = err;
          break;
        }
        const report = finishReport(p)!;
        // only the finished part is kept: what the finish's attempts left in its scope is freed
        {
          const c = p.compact();
          p.dispose();
          p = c;
        }
        e = {
          key,
          value: p,
          hasValue: true,
          pass: false,
          names: [],
          partNames: [],
          lines: [],
          owned: true,
          refusals: [],
          notes: [],
          ms: performance.now() - t1,
          used: 0,
          kind: "finish",
          finish: report,
          stored: true,
        };
        ran.push({ id: label, ms: e.ms });
        this.opts.trace?.({
          id: label,
          kind: "finish",
          ms: e.ms,
          bytes: this.cad.memoryBytes(),
          live: this.liveObjects(),
        });
      }
      e.used = this.count;
      this.cache.set(key, e);
      finished.push(e.value as Part);
      fkeys.push(key);
      reports.push(e.finish!);
    }
    if (failed) {
      // the finish refused on a part: the union of the parts as they were, the finish refused
      const joined = await this.runOne(u, headsBy, parts, false);
      const p = parseError(failed);
      joined.refusals.push({ id: f.id, kind: f.kind, class: "refused", ...p });
      joined.ms = performance.now() - t;
      return joined;
    }
    // the finished parts joined (the union's refusals are the union's)
    const ukey = hash([
      BUILD_STORE_VERSION,
      "finished-union",
      u.params,
      u.inputs,
      fkeys,
    ]);
    let ue = this.cache.get(ukey);
    if (ue) reused.push(u.id);
    else {
      const over = new Map<string, HardValue>(
        u.inputs.map((r, i) => [refOwner(r), finished[i]!]),
      );
      // in one library call only: a chain of joins of finished parts costs minutes and GB
      ue = await this.runOne(
        { ...u, params: { ...u.params, chain: false } },
        over,
        parts,
        false,
      );
      if (!(ue.value instanceof Part) || ue.refusals.length) {
        const why = ue.refusals[0]?.cause ?? "the finished parts did not join";
        if (ue.value instanceof Part) ue.value.dispose();
        return whole(
          `the finished parts do not join in one call: ${welded.apart ? `${welded.apart}; ` : ""}${why.replace(/^join of .*? (leaves|made|left|is refused)/i, "the join $1").slice(0, 600)}`,
        );
      }
      ue.key = ukey;
      ran.push({ id: u.id, ms: ue.ms });
      this.opts.trace?.({
        id: u.id,
        kind: u.kind,
        ms: ue.ms,
        bytes: this.cad.memoryBytes(),
        live: this.liveObjects(),
      });
      if (ue.value instanceof Part) {
        const rep = mergeFinishReports(
          f.id,
          reports,
          ue.value.measure().closed,
          joinedAll,
        );
        markFinished(ue.value, f.id, rep);
        ue.finish = rep;
      }
    }
    ue.used = this.count;
    this.cache.set(ukey, ue);
    const v = ue.value;
    return {
      key: "",
      value: v,
      hasValue: v !== undefined,
      pass: false,
      names: v instanceof Part ? uniqueNames(v) : [],
      partNames: ue.partNames,
      lines: ue.lines,
      // the joined part is the union entry's
      owned: false,
      refusals: ue.refusals,
      notes: [
        ...ue.notes,
        `"${f.id}" ran on each of the ${heads.length} parts of "${u.id}" ${separate ? "(kept as separate bodies)" : "before joining them"}: ${joinedAll} edges where parts meet left as ${separate ? "they are" : "joined (the union merges or buries them)"}${welded.welds.length ? `; ${welded.welds.length} weld(s) made on the parts before their finish (${welded.welds.slice(0, 3).join("; ")}${welded.welds.length > 3 ? "; ..." : ""})` : ""}; give per_part: false in "${f.id}" to finish the joined part instead`,
      ],
      ms: performance.now() - t,
      used: this.count,
      kind: f.kind,
      ...(ue.finish ? { finish: ue.finish } : {}),
      stored: true,
    };
  }

  /**
   * The union's parts as the finished parts must be to join in one call: parts that touch no
   * other part are welded (the union's `weld`: their flat sides facing a part they nearly touch
   * extended into it, as the union's chain does) before their finish, so the finished parts
   * touch. Contacts are measured once per pair of part keys. Returns the parts (welded copies
   * cached by key), their keys, one line per weld, and the parts still apart (with the gap).
   */
  private weldHeads(
    u: Operation,
    heads: Part[],
    keys: Map<string, string>,
  ): { parts: Part[]; keys: string[]; welds: string[]; apart: string } {
    const ids = u.inputs.map(refOwner);
    const ks = ids.map((id) => keys.get(id) ?? "");
    const weld = Number((u.params as { weld?: unknown }).weld ?? 0) || 0;
    const parts = [...heads];
    const pk = [...ks];
    const boxes = heads.map((p) => p.box());
    const TOUCH = 1e-6;
    const boxGap = (i: number, j: number) =>
      Math.max(
        0,
        ...[0, 1, 2].map((k) =>
          Math.max(
            boxes[i]!.min[k]! - boxes[j]!.max[k]!,
            boxes[j]!.min[k]! - boxes[i]!.max[k]!,
          ),
        ),
      );
    const gap = (i: number, j: number, upTo: number): number => {
      const bg = boxGap(i, j);
      if (bg > upTo) return bg;
      const key =
        ks[i] && ks[j]
          ? ks[i]! < ks[j]!
            ? `${ks[i]}|${ks[j]}`
            : `${ks[j]}|${ks[i]}`
          : "";
      let d = key ? this.gapCache.get(key) : undefined;
      if (d === undefined) {
        const sc = this.cad.scope();
        try {
          d = sc.run(() => this.cad.distance(heads[i]!.shape, heads[j]!.shape));
        } finally {
          sc.free();
        }
        if (key) this.gapCache.set(key, d);
      }
      return d;
    };
    const up = ids.map((_, i) => i);
    const find = (i: number): number =>
      up[i] === i ? i : (up[i] = find(up[i]!));
    const join = (i: number, j: number) => {
      up[find(i)] = find(j);
    };
    const welds: string[] = [];
    const weldOne = (i: number, j: number): boolean => {
      const wkey = hash([BUILD_STORE_VERSION, "weld", ks[i], ks[j], weld]);
      let e = this.cache.get(wkey);
      if (!e || !(e.value instanceof Part)) {
        const c = heads[i]!.copy();
        let r: { face: string; into: string; gap: number; by: number }[] = [];
        try {
          r = c.weldInto(heads[j]!, weld, weld, `${u.id}_${ids[i]}`);
        } catch {
          r = [];
        }
        if (!r.length) {
          c.dispose();
          return false;
        }
        e = {
          key: wkey,
          value: c,
          hasValue: true,
          pass: false,
          names: [],
          partNames: [],
          lines: r.map(
            (x) =>
              `"${ids[i]}" extended ${fmtMm(x.by)} into "${ids[j]}" (gap ${fmtMm(Math.max(0, x.gap))}, face ${x.face})`,
          ),
          owned: true,
          refusals: [],
          notes: [],
          ms: 0,
          used: this.count,
          kind: "weld",
        };
      }
      e.used = this.count;
      this.cache.set(wkey, e);
      parts[i] = e.value as Part;
      pk[i] = wkey;
      welds.push(...e.lines);
      return true;
    };
    // separate bodies (the default union): contact by box, as the union judges it; a part whose
    // box stands apart is welded toward the nearest within the weld (no distance between solids)
    if ((u.params as UnionSpec).union !== "all") {
      const apart: string[] = [];
      for (const x of apartByBox(boxes))
        if (!(weld > 0 && x.gap <= weld && weldOne(x.i, x.nearest)))
          apart.push(
            `"${ids[x.i]}" stands ${fmtMm(x.gap)} from every other body (nearest "${ids[x.nearest]}")`,
          );
      return { parts, keys: pk, welds, apart: apart.join("; ") };
    }
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++)
        if (find(i) !== find(j) && gap(i, j, TOUCH) <= TOUCH) join(i, j);
    // each part apart from the first part's group: welded into a part of that group it nearly
    // touches (within the weld), then counted in the group
    let progress = weld > 0;
    while (progress) {
      progress = false;
      for (let i = 0; i < ids.length; i++) {
        if (find(i) === find(0)) continue;
        for (let j = 0; j < ids.length; j++) {
          if (find(j) !== find(0)) continue;
          const d = gap(i, j, weld);
          if (d > weld) continue;
          if (!weldOne(i, j)) continue;
          // its group comes along: the parts touching it touch the welded part
          join(i, j);
          progress = true;
          break;
        }
      }
    }
    const rest = ids.filter((_, i) => find(i) !== find(0));
    const apart = rest.length
      ? `${rest.map((x) => `"${x}"`).join(", ")} ${rest.length === 1 ? "touches" : "touch"} no part of "${ids[0]}"'s group${weld > 0 ? ` within the weld (${fmtMm(weld)})` : " (no weld given)"}`
      : "";
    return { parts, keys: pk, welds, apart };
  }

  /** The worker pool, started once per builder (null: no pool on this machine or library). */
  private poolFor(size: number): Promise<CadPool | null> {
    this.pool ??= CadPool.start(this.cad, {
      entry: new URL(import.meta.url),
      role: "hard-build",
      size,
      ...(this.opts.recycle ? { recycle: this.opts.recycle } : {}),
    }).then(
      (p) => {
        const o = this.opts;
        p?.init({
          refs: o.refs,
          states: o.states,
          origin_px: o.origin_px,
          weld: o.weld,
        } satisfies RefOptions);
        return p;
      },
      () => null,
    );
    return this.pool;
  }

  /** The pool's workers, ready (null: no pool). For the `pool-start` measure and tests. */
  async startPool(
    size = this.opts.workers ?? poolSize(),
  ): Promise<CadPool | null> {
    if (size < 2) return null;
    const p = await this.poolFor(size);
    await p?.ready();
    return p;
  }

  /**
   * Statements to compute ahead in workers while the loop runs in order. Each statement is keyed
   * as if nothing before it is refused; one is sent once its inputs are parts (built here with
   * that key, or by a worker). Not sent: unions, finishes, turned statements and what stands on
   * them (they keep state in this library instance), statements naming faces of steps that are
   * not their inputs, and statements already in the cache or the store. `take` gives the entry
   * when the worker's key is the statement's key and its part has no refusal, else null (the
   * statement then runs here).
   */
  private async planAhead(
    doc: AssetDoc,
    parts: Set<string>,
    perPartOf: Map<string, string>,
    meta: Map<string, Entry>,
    keys: Map<string, string>,
    results: Map<string, HardValue>,
  ) {
    const size = this.opts.workers ?? poolSize();
    if (size < 2) return null;
    const spec = new Map<string, string>();
    const specEarlier: { id: string; key: string }[] = [];
    const blocked = new Set<string>();
    const sent: Operation[] = [];
    for (const op of doc.ops) {
      const inputKeys = op.inputs.map((r) =>
        parts.has(r)
          ? `part:${r}:${JSON.stringify(doc.parts.find((p) => p.name === r))}`
          : (spec.get(refOwner(r)) ?? ""),
      );
      const reads = readsOf(op, this.opts, specEarlier);
      const key = opKey(op, inputKeys, false, reads);
      spec.set(op.id, key);
      specEarlier.push({ id: op.id, key });
      if (
        op.kind === "turned" ||
        isFinish(op) ||
        op.stage === "finish" ||
        op.inputs.some((r) => !parts.has(r) && blocked.has(refOwner(r)))
      ) {
        blocked.add(op.id);
        continue;
      }
      if (
        COMBINE.has(op.kind) ||
        op.kind === "place" ||
        perPartOf.has(op.id) ||
        !this.kinds[op.kind] ||
        (reads as unknown[]).some(
          (x) => Array.isArray(x) && x[0] === "faces-of",
        )
      )
        continue;
      if (this.cache.has(key) || this.store?.has(key)) continue;
      sent.push(op);
    }
    if (!sent.length || sent.length < (this.opts.aheadMin ?? AHEAD_MIN))
      return null;
    const pool = await this.poolFor(size);
    if (!pool) return null;
    const stats: AheadStats = {
      workers: pool.size,
      sent: 0,
      used: 0,
      unused: 0,
    };
    type St = {
      op: Operation;
      key: string;
      state: "wait" | "run" | "done" | "off";
      p?: Promise<void>;
      r?: AheadAnswer;
    };
    const st = new Map<string, St>(
      sent.map((op) => [op.id, { op, key: spec.get(op.id)!, state: "wait" }]),
    );
    /** Inputs built here, as plain records (null: not a part a worker can take). */
    const packed = new Map<
      string,
      { buf: Uint8Array; lines: string[] } | null
    >();
    let open = true;
    /** Statement `w`'s part for a worker: undefined while not made yet, null when never. */
    const inputOf = (
      w: string,
    ): { buf: Uint8Array; lines: string[] } | null | undefined => {
      const s = st.get(w);
      if (s?.state === "done" && s.r?.ok)
        return { buf: s.r.buf, lines: s.r.lines };
      if (!meta.has(w)) return undefined;
      if (keys.get(w) !== spec.get(w)) return null;
      if (packed.has(w)) return packed.get(w)!;
      const e = meta.get(w)!;
      const v = results.get(w);
      let x: { buf: Uint8Array; lines: string[] } | null = null;
      if (
        v instanceof Part &&
        e.hasValue &&
        !e.pass &&
        !e.refusals.some((r) => r.class === "refused")
      )
        try {
          x = { buf: encodeRecord(v.pack()), lines: refLines(v) };
        } catch {
          x = null;
        }
      packed.set(w, x);
      return x;
    };
    /**
     * Expected cost, for the workers' order (largest first): the time it last took on this
     * builder, else the size of its statement (a longer outline or pattern is more work).
     */
    const costOf = (op: Operation): number =>
      this.lastMs.get(op.id) ?? JSON.stringify(op.params ?? {}).length / 100;
    const pump = (): void => {
      if (!open) return;
      for (const s of st.values()) {
        if (s.state !== "wait") continue;
        const ins: AheadTask["inputs"] = [];
        let ready = true;
        for (const r of s.op.inputs) {
          if (parts.has(r)) continue;
          const w = refOwner(r);
          if (ins.some((x) => x.id === w)) continue;
          const x = inputOf(w);
          if (x === undefined) {
            ready = false;
            break;
          }
          if (x === null) {
            s.state = "off";
            ready = false;
            break;
          }
          ins.push({ id: w, buf: x.buf.slice(), lines: x.lines });
        }
        if (!ready) continue;
        s.state = "run";
        stats.sent++;
        const task: AheadTask = { op: s.op, parts: [...parts], inputs: ins };
        s.p = pool
          .run<AheadAnswer>(
            task,
            ins.map((x) => x.buf.buffer as ArrayBuffer),
            costOf(s.op),
          )
          .then(
            (r) => {
              s.r = r;
            },
            (e: unknown) => {
              s.r = { ok: false, why: String((e as Error)?.message ?? e) };
            },
          )
          .then(() => {
            s.state = "done";
            pump();
          });
      }
    };
    const take = async (id: string, key: string): Promise<Entry | null> => {
      const s = st.get(id);
      if (!s || s.state === "off") return null;
      if (s.state === "wait" || s.key !== key) {
        if (s.state === "wait") s.state = "off";
        else stats.unused++;
        return null;
      }
      if (s.state === "run") await s.p;
      const r = s.r;
      if (!r?.ok) {
        stats.unused++;
        return null;
      }
      let p: Part;
      try {
        p = Part.unpack(this.cad, decodeRecord<PackedPart>(r.buf));
      } catch {
        stats.unused++;
        return null;
      }
      for (const l of r.lines) addRefLine(p, l);
      if (r.reply !== undefined) setFeatureReply(p, r.reply);
      this.refs?.keep(id, p);
      stats.used++;
      return {
        key,
        value: p,
        hasValue: true,
        pass: false,
        names: r.names,
        partNames: r.partNames,
        lines: [],
        owned: true,
        refusals: [],
        notes: r.notes,
        ms: r.ms,
        used: 0,
        kind: s.op.kind,
      };
    };
    const end = () => {
      open = false;
    };
    return { pump, take, end, stats };
  }

  /**
   * On a worker: statement `t.op` on its inputs (plain records), as `runOne` runs it here. Its
   * part comes back as a plain record (transferred), or why there is none: refused, no part of
   * its own, or a lookup past its inputs (a face or body of another step, which this worker
   * does not have). The worker keeps nothing between statements.
   */
  async runAhead(
    t: AheadTask,
  ): Promise<{ result: AheadAnswer; transfer?: ArrayBuffer[] }> {
    const results = new Map<string, HardValue>();
    const made: Part[] = [];
    try {
      for (const x of t.inputs) {
        const p = Part.unpack(this.cad, decodeRecord<PackedPart>(x.buf));
        for (const l of x.lines) addRefLine(p, l);
        made.push(p);
        results.set(x.id, p);
      }
      this.refs?.clear();
      const outer = this.refs?.outer ?? 0;
      const e = await this.runOne(t.op, results, new Set(t.parts), false);
      const v = e.value;
      if (v instanceof Part && !made.includes(v)) made.push(v);
      const why = e.refusals.length
        ? "refused"
        : !e.hasValue || e.pass || !e.owned || !(v instanceof Part)
          ? "no part of its own"
          : (this.refs?.outer ?? 0) !== outer
            ? "reads other steps"
            : "";
      if (why) return { result: { ok: false, why } };
      const part = v as Part;
      const buf = encodeRecord(part.pack());
      const reply = featureReply(part);
      return {
        result: {
          ok: true,
          buf,
          names: e.names,
          partNames: e.partNames,
          notes: e.notes,
          ms: e.ms,
          lines: refLines(part),
          ...(reply !== undefined ? { reply } : {}),
        },
        transfer: [buf.buffer as ArrayBuffer],
      };
    } finally {
      for (const p of made)
        try {
          p.dispose();
        } catch {
          // a part of a library instance that stopped
        }
      this.refs?.clear();
    }
  }

  /** A disk record as an entry (no part loaded yet), or undefined. */
  private diskEntry(key: string): Entry | undefined {
    const s = this.store?.meta(key);
    if (!s) return undefined;
    return {
      key,
      value: undefined,
      hasValue: s.hasValue,
      pass: s.pass,
      names: s.names,
      partNames: s.partNames,
      lines: s.lines,
      owned: s.owned,
      refusals: s.refusals as Refusal[],
      notes: s.notes,
      ms: s.ms,
      used: this.count,
      kind: s.kind,
      ...(s.finish ? { finish: s.finish } : {}),
      stored: s.part,
      fromDisk: true,
    };
  }

  /** Writes the records of this build that the disk lacks; parts for the model and the union's. */
  private writeDisk(
    store: BuildStore,
    doc: AssetDoc,
    meta: Map<string, Entry>,
    takers: Map<string, Operation[]>,
    last: string | null,
  ): void {
    const unionTaken = new Set<string>();
    for (const [id, list] of takers)
      if (list.some((o) => COMBINE.has(o.kind))) unionTaken.add(id);
    const put = (e: Entry, id: string, kind: string, part: boolean) => {
      if (!e.key || store.has(e.key) || e.fromDisk) return;
      const v = e.value;
      const withPart = part && e.owned && v instanceof Part;
      const m: StoredMeta = {
        version: BUILD_STORE_VERSION,
        id,
        kind,
        hasValue: e.hasValue,
        pass: e.pass,
        owned: e.owned,
        names: e.names,
        partNames: e.partNames,
        lines: e.lines,
        refusals: e.refusals,
        notes: e.notes,
        ms: e.ms,
        ...(e.finish ? { finish: e.finish } : {}),
        part: withPart || (part && v instanceof Part),
      };
      store.put(e.key, m, v instanceof Part && m.part ? v.pack() : undefined);
    };
    // last first: a union finished part by part shares the finish's record, which keeps the part.
    // A slow statement keeps its part too: a later change after it starts from there instead of
    // running it again (the compact weapon's grip body: 10 s of a 60 s late change)
    for (const op of [...doc.ops].reverse()) {
      const e = meta.get(op.id);
      if (!e) continue;
      const sink = op.id === last;
      put(
        e,
        op.id,
        op.kind,
        sink || unionTaken.has(op.id) || e.ms >= KEEP_SLOW_MS,
      );
    }
    // the parts finished before a union and the joins of finished parts
    for (const e of this.cache.values())
      if (e.used === this.count && e.kind === "finish" && e.stored && e.owned)
        put(e, "", "finish", true);
  }

  /**
   * Before a statement runs in a build that read results from disk: every turned statement up
   * its inputs whose axis this library instance does not know is run once (features on a turned
   * body read its axis).
   */
  private async makeAxes(
    op: Operation,
    opById: Map<string, Operation>,
    results: Map<string, HardValue>,
    parts: Set<string>,
  ): Promise<void> {
    const seen = new Set<string>();
    const walk = async (id: string): Promise<void> => {
      if (seen.has(id)) return;
      seen.add(id);
      const o = opById.get(id);
      if (!o) return;
      if (o.kind === "turned" && !turnedAxis(this.cad, o.id)) {
        const e = await this.runOne(o, results, parts, false);
        if (e.owned && e.value instanceof Part) e.value.dispose();
      }
      for (const r of o.inputs) if (!parts.has(r)) await walk(refOwner(r));
    };
    for (const r of op.inputs) if (!parts.has(r)) await walk(refOwner(r));
  }

  /** Runs one statement; a refusal is caught and turned into an entry. */
  /**
   * A statement whose part has a vertex looser than LOOSE_LIMIT (the library bridged a gap
   * there): named here, at the statement that made it. Repaired when the tolerances set again
   * from the geometry bring it under the limit and the part stays valid (said in a note);
   * otherwise refused (the body stays as it was). A vertex that was as loose in the input is the
   * input's, not this statement's.
   */
  private looseCheck(
    op: Operation,
    p: Part,
    results: Map<string, HardValue>,
    notes: string[],
  ): void {
    const cad = this.cad;
    const tol = p.scope.run(() => cad.tolerance(p.shape));
    if (tol.vertex <= LOOSE_LIMIT) return;
    const input = results.get(refOwner(op.inputs[0] ?? ""));
    if (input instanceof Part) {
      const t0 = input.scope.run(() => cad.tolerance(input.shape));
      if (t0.vertex >= tol.vertex - 1e-9) return;
    }
    const before = tol.vertex;
    p.scope.run(() => cad.updateTolerances(p.shape));
    const after = p.scope.run(() => cad.tolerance(p.shape));
    const valid = p.scope.run(() => cad.isValid(p.shape));
    const at = `(${tol.at.map((v) => v.toFixed(4)).join(", ")}) m`;
    if (after.vertex <= LOOSE_LIMIT && valid) {
      notes.push(
        `"${op.id}" (${op.kind}) left a vertex ${fmtMm(before)} loose at ${at}; repaired: the tolerances set again from the geometry (the library's UpdateTolerances), now ${fmtMm(after.vertex)}, the part valid`,
      );
      return;
    }
    if (after.vertex <= LOOSE_REFUSE && valid) {
      notes.push(
        `warning: "${op.id}" (${op.kind}) leaves a vertex ${fmtMm(after.vertex)} loose at ${at} (more than ${fmtMm(LOOSE_LIMIT)}; the library bridged a gap there); kept: a finish or a join near it may be refused. Fix: make the sides meet there exactly (an arc tangent to its line, no side under 0.5 mm)`,
      );
      return;
    }
    p.dispose();
    throw new KernelError(
      "part.loose",
      `${op.kind} "${op.id}" leaves a vertex ${fmtMm(after.vertex)} loose at ${at} (more than ${fmtMm(LOOSE_REFUSE)}, and setting the tolerances again from the geometry does not tighten it): the library bridged a gap there, and the part would not finish or join cleanly.`,
      `made by "${op.id}"; its input${input instanceof Part ? ` had none looser than ${fmtMm(LOOSE_LIMIT)}` : " is none"}`,
      "make the sides meet there exactly: an arc tangent to the line it meets, or one arc in place of a line and an arc; merge sides under 0.5 mm into their neighbours",
    );
  }

  private async runOne(
    op: Operation,
    results: Map<string, HardValue>,
    parts: Set<string>,
    check: boolean,
  ): Promise<Entry> {
    const t = performance.now();
    const refusals: Refusal[] = [];
    const notes: string[] = [];
    const call = async (o: Operation) => {
      const fn = this.kinds[o.kind];
      if (!fn)
        throw new KernelError(
          "query.name",
          `no evaluator for kind "${o.kind}".`,
          `statement "${o.id}"`,
          `use one of ${Object.keys(this.kinds).join(", ")}`,
        );
      return fn({
        op: o,
        params: o.params,
        inputs: o.inputs.map((ref) => ({
          ref,
          value: parts.has(ref) ? undefined : results.get(refOwner(ref)),
        })),
      });
    };
    const done = (
      value: HardValue | undefined,
      names: string[],
      owned: boolean,
      pass = false,
    ): Entry => ({
      key: "",
      value: value as HardValue,
      hasValue: value !== undefined,
      pass,
      names,
      partNames: uniqueNames(value),
      lines:
        COMBINE.has(op.kind) && value instanceof Part ? refLines(value) : [],
      owned,
      refusals,
      notes,
      ms: performance.now() - t,
      used: 0,
      kind: op.kind,
    });
    const refuse = (e: unknown, id = op.id) => {
      const p = parseError(e);
      refusals.push({ id, kind: op.kind, class: "refused", ...p });
    };
    if (check && COMBINE.has(op.kind)) {
      // a union is not built in check mode: the first part stands for it
      const v = results.get(refOwner(op.inputs[0] ?? ""));
      notes.push(
        `"${op.id}" (${op.kind}) not checked: unions are not built in check mode`,
      );
      return done(v, [], false, true);
    }
    try {
      const out = await call(op);
      if (out.value instanceof Part && !COMBINE.has(op.kind) && !isFinish(op))
        this.looseCheck(op, out.value, results, notes);
      return done(out.value, out.names ?? [], true);
    } catch (e) {
      // a union that names the parts it refuses: built again without them
      if (COMBINE.has(op.kind)) {
        // the parts the union names as its subject: `"a", "b" do(es) not touch`, `joining "a" makes`
        const cause = parseError(e).cause;
        const subject =
          /^union "[^"]*": (.*?) do(?:es)? not touch/.exec(cause)?.[1] ??
          /^union "[^"]*": joining (.*?) makes an invalid solid/.exec(
            cause,
          )?.[1] ??
          "";
        const named = op.inputs.filter((r) => subject.includes(`"${r}"`));
        const rest = op.inputs.filter((r) => !named.includes(r));
        if (named.length && rest.length) {
          refuse(e);
          if (rest.length === 1) {
            notes.push(
              `"${op.id}" is "${rest[0]}" alone: ${named.map((r) => `"${r}"`).join(", ")} refused`,
            );
            const v = results.get(refOwner(rest[0]!));
            return done(
              v instanceof Part ? v.copy() : v,
              v instanceof Part ? [...new Set(v.names())] : [],
              v instanceof Part,
            );
          }
          try {
            const out = await call({ ...op, inputs: rest });
            notes.push(
              `"${op.id}" built without ${named.map((r) => `"${r}"`).join(", ")}`,
            );
            return done(out.value, out.names ?? [], true);
          } catch (e2) {
            refuse(e2);
            return done(undefined, [], false);
          }
        }
      }
      refuse(e);
      // a refused change of a body leaves the body as it was
      const first = op.inputs[0];
      const v =
        first && !parts.has(first) && !COMBINE.has(op.kind)
          ? results.get(refOwner(first))
          : undefined;
      return done(v, [], false, v !== undefined);
    }
  }

  /** Buried parts (the union's warning) and features whose faces the last part lost. */
  private lostFeatures(
    doc: AssetDoc,
    meta: Map<string, Entry>,
    refusals: Refusal[],
    refused: Set<string>,
    dead: Map<string, string>,
  ): void {
    const byId = new Map(doc.ops.map((o) => [o.id, o]));
    for (const op of doc.ops) {
      if (!COMBINE.has(op.kind)) continue;
      for (const l of meta.get(op.id)?.lines ?? []) {
        const m =
          /^warning: "([^"]+)" lies wholly inside the other parts(.*)$/.exec(l);
        if (!m) continue;
        refusals.push({
          id: refOwner(m[1]!),
          kind: byId.get(refOwner(m[1]!))?.kind ?? "",
          class: "buried",
          code: "union.buried",
          cause: `"${m[1]}" lies wholly inside the other parts${m[2]!.split(";")[0]}`,
          place: `union "${op.id}"`,
          fix: `move "${m[1]}" out of the parts round it, or leave it out${m[2]!.includes("if an axis sign slipped") ? `;${m[2]!.split(";").slice(1).join(";")}` : ""}`,
        });
      }
    }
    // the parts nothing later takes as input: what the build ends in
    const used = new Set(doc.ops.flatMap((o) => o.inputs.map(refOwner)));
    const sinks = doc.ops.filter(
      (o) => !used.has(o.id) && (meta.get(o.id)?.partNames.length ?? 0) > 0,
    );
    for (const sink of sinks) {
      const have = new Set(
        meta.get(sink.id)!.partNames.map((x) => x.slice(0, x.indexOf(":"))),
      );
      // every statement that leads into the sink
      const seen = new Set<string>();
      const walk = (id: string) => {
        if (seen.has(id)) return;
        seen.add(id);
        for (const r of byId.get(id)?.inputs ?? []) walk(refOwner(r));
      };
      walk(sink.id);
      for (const id of seen) {
        const op = byId.get(id)!;
        if (!op || !op.inputs.length || COMBINE.has(op.kind)) continue;
        if (op.stage !== "features" || refused.has(id) || dead.has(id))
          continue;
        // a feature's own faces: `<id>:...` or a pattern copy `<id>.<i>:...`
        const pn = meta.get(id)?.partNames ?? [];
        const made = pn.some(
          (x) => x.startsWith(`${id}:`) || x.startsWith(`${id}.`),
        );
        if (!made) continue;
        const kept = [...have].some((o) => o === id || o.startsWith(`${id}.`));
        if (kept) continue;
        // the statement that took its faces away: one whose inputs still had them and it has not
        const ownsFace = (sid: string) =>
          (meta.get(sid)?.partNames ?? []).some(
            (x) => x.startsWith(`${id}:`) || x.startsWith(`${id}.`),
          );
        const taker = doc.ops.find(
          (o) =>
            seen.has(o.id) &&
            o.id !== id &&
            !ownsFace(o.id) &&
            meta.has(o.id) &&
            o.inputs.some((r) => ownsFace(refOwner(r))),
        );
        const host = (op.params as { face?: unknown }).face;
        const onWhat =
          typeof host === "string"
            ? `face "${host}"`
            : `"${refOwner(op.inputs[0]!)}"`;
        refusals.push({
          id,
          kind: op.kind,
          class: "unseen",
          code: "feature.unseen",
          cause: `none of "${id}"'s faces is left on "${sink.id}": ${taker ? `"${taker.id}" (${taker.kind}) ${COMBINE.has(taker.kind) ? "covered it with another part" : "cut it away or covered it"}` : "a later statement cut it away or covered it"}`,
          place: `"${id}" on ${onWhat}${taker ? `, gone at "${taker.id}"` : ""}`,
          fix: `move it where it stays seen, or leave it out`,
        });
      }
    }
  }

  private evict(n: number): void {
    const keep = Math.max(1, this.opts.keep ?? 2);
    const max = Math.max(1, this.opts.maxEntries ?? MAX_ENTRIES);
    const drop = new Set<string>();
    for (const [k, e] of this.cache) if (n - e.used >= keep) drop.add(k);
    // the bound: earlier builds' entries, oldest used first
    const older = [...this.cache]
      .filter(([k, e]) => !drop.has(k) && e.used < n)
      .sort((a, b) => a[1].used - b[1].used);
    for (const [k] of older) {
      if (this.cache.size - drop.size <= max) break;
      drop.add(k);
    }
    const live = new Set<HardValue>();
    for (const [k, e] of this.cache)
      if (!drop.has(k) && e.value !== undefined) live.add(e.value);
    for (const k of drop) {
      const e = this.cache.get(k)!;
      this.cache.delete(k);
      if (e.owned && e.value instanceof Part && !live.has(e.value))
        try {
          e.value.dispose();
        } catch {
          // a part of a library instance that stopped
        }
    }
    for (const [k] of this.joinedCache)
      if (this.joinedCache.size > 4 * max) this.joinedCache.delete(k);
    for (const [k] of this.gapCache)
      if (this.gapCache.size > 16 * max) this.gapCache.delete(k);
  }

  /** Frees every cached result and stops the workers. */
  dispose(): void {
    const pool = this.pool;
    this.pool = null;
    void pool?.then((p) => p?.close());
    const seen = new Set<Part>();
    for (const e of this.cache.values())
      if (e.owned && e.value instanceof Part && !seen.has(e.value)) {
        seen.add(e.value);
        try {
          e.value.dispose();
        } catch {
          // a part of a library instance that stopped
        }
      }
    this.cache.clear();
    this.joinedCache.clear();
    this.gapCache.clear();
  }
}

const one = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * The build's reply: the count first, then one line per refusal (cause, place, fix), what was
 * reused, and the notes. Short enough for a weak model to act on each line. `faces: true` (or
 * a list of statement ids) adds one line per statement with the names its faces go by.
 */
export function buildReply(
  r: BuildReport,
  o: { faces?: boolean | string[] } = {},
): string[] {
  const by = (c: RefusalClass) => r.refusals.filter((x) => x.class === c);
  const counts = (
    ["refused", "skipped", "buried", "unseen", "unchecked", "caution"] as const
  )
    .map((c) => [c, by(c).length] as const)
    .filter(([, k]) => k)
    .map(([c, k]) => `${k} ${c}`);
  // a statement found in the cache whose part was not kept (on disk only its record) runs
  // again when a later one needs it: counted once, as ran
  const ranIds = new Set(r.ran.map((x) => x.id));
  const again = r.reused.filter((id) => ranIds.has(id)).length;
  const kept = r.reused.length - again;
  const head = `${r.check ? "check" : "build"}: ${r.statements} statement(s), ${r.built} ${r.check ? "checked" : "built"}${counts.length ? `; ${counts.join(", ")}` : "; nothing refused"}; ${r.ran.length} ran${again ? ` (${again} found in the cache ran again: their parts were not kept)` : ""}, ${kept} reused from the cache, ${(r.ms / 1000).toFixed(1)} s${r.last ? `; the model is "${r.last}"` : ""}.`;
  const lines = [head];
  r.refusals.forEach((x, i) =>
    lines.push(
      one(
        `${i + 1}. ${x.class} "${x.id}" (${x.kind}${x.code !== x.class ? `, ${x.code}` : ""}): ${x.cause}${x.place ? ` Where: ${x.place.replace(/\.$/, "")}.` : ""}${x.fix ? ` Fix: ${x.fix}` : ""}`,
      ),
    ),
  );
  const reusedOnly = r.reused.filter((id) => !ranIds.has(id));
  if (reusedOnly.length)
    lines.push(
      `reused: ${reusedOnly.length} statement(s) unchanged since the last build (${reusedOnly.slice(0, 6).join(", ")}${reusedOnly.length > 6 ? ", ..." : ""})`,
    );
  if (r.disk)
    lines.push(
      `disk: ${r.disk.read} record(s) read and ${r.disk.loaded} part(s) loaded from ${r.disk.dir}; ${r.disk.written} file(s) written (${(r.disk.bytes / 2 ** 20).toFixed(1)} MB), ${(r.disk.ms / 1000).toFixed(1)} s`,
    );
  for (const nt of r.notes) lines.push(`note: ${nt}`);
  if (o.faces) {
    const want = Array.isArray(o.faces) ? new Set(o.faces) : null;
    const owners = new Set([...r.names.values()]);
    for (const id of owners) {
      if (want && !want.has(id)) continue;
      const l = facesLine(r.names.keys(), id);
      if (l) lines.push(l);
    }
  }
  return lines;
}

// a pool worker of the hard build: statements computed ahead (see `HardBuilder.runAhead`)
serveCadWorker("hard-build", (cad, init) => {
  const b = new HardBuilder(cad, (init as RefOptions | undefined) ?? {});
  return (data) => b.runAhead(data as AheadTask);
});
