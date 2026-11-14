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
//
// The reply lists every refusal with its cause, its place and the call that would work; the
// result is a valid model of what did build. Results are cached by statement (the statement,
// its params and its inputs' keys), so a second build in the same process runs only what
// changed; the reply says what it reused. `check: true` runs the placement and size checks of
// every statement without the costly solid work (see `CHECK_LIMITS`).

import { createHash } from "node:crypto";
import type { Cad } from "../backends/cad.ts";
import type { AssetDoc, Operation } from "../doc/types.ts";
import { refOwner } from "../doc/validate.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import { withChecking } from "./check-mode.ts";
import { buildEvaluator } from "./evaluator.ts";
import type { HardValue, RefOptions } from "./evaluator.ts";
import { refLines } from "./refs.ts";

/** What check mode cannot foresee: said in its reply. */
export const CHECK_LIMITS =
  "check mode places and sizes every statement on the bodies as built, without cutting or joining: it cannot foresee refusals that depend on an earlier feature's cut (a face it makes, a face it splits, an overlap with it), unions, finishes, or the library refusing a cut";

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
  | "unchecked";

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

export interface BuildOptions extends RefOptions {
  /** Statements kept per cache entry: entries unused for this many builds are freed (default 2). */
  keep?: number;
  /**
   * Lean: free a statement's result as soon as every statement that takes it has run, keeping
   * only what the build ends in, the parts a union takes, and every `lean`-th result along a
   * body's chain of changes (a later build with a changed statement starts from the nearest
   * kept one). Less library memory; `results` then holds only the kept results.
   */
  lean?: number;
}

export interface BuildReport {
  /** True when nothing was refused, skipped, buried or unseen. */
  ok: boolean;
  check: boolean;
  /** Statements in the document. */
  statements: number;
  /** Statements that made their own result (a refused change passes its body on: not counted). */
  built: number;
  /** Every statement's result that has one (a refused change: its body as it was). */
  results: Map<string, HardValue>;
  /** Every name (made by a statement) with the statement that made it. */
  names: Map<string, string>;
  refusals: Refusal[];
  /** Statements that ran, in order, with their time in ms. */
  ran: { id: string; ms: number }[];
  /** Statements taken from the cache. */
  reused: string[];
  /** Notes the build adds (unions built without parts, check mode's limits). */
  notes: string[];
  ms: number;
  /** The id of the last statement with a result (the model). */
  last: string | null;
}

interface Entry {
  value: HardValue;
  names: string[];
  /** False for a value passed through from the input (a refused change): never freed here. */
  owned: boolean;
  /** Refusals this statement gave when it ran (replayed when it is reused). */
  refusals: Refusal[];
  notes: string[];
  /** Time it took when it ran, ms. */
  ms: number;
  used: number;
}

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

const opKey = (op: Operation, inputKeys: string[], check: boolean) =>
  createHash("sha1")
    .update(
      JSON.stringify([
        check,
        op.id,
        op.kind,
        op.solid,
        op.stage,
        op.params,
        op.inputs,
        op.names,
        inputKeys,
      ]),
    )
    .digest("hex");

/** True when the params name a face of statement `id` (`"id:..."` or a pattern copy `"id.3:..."`). */
function namesFaceOf(params: unknown, id: string): boolean {
  const s = JSON.stringify(params ?? {});
  return s.includes(`"${id}:`) || new RegExp(`"${id}\\.\\d+[.:]`).test(s);
}

/**
 * A builder that keeps its cache between builds (one per document and library instance).
 * `build(doc)` runs every statement, going past refusals; `build(doc, { check: true })` checks.
 */
export class HardBuilder {
  readonly cad: Cad;
  private readonly opts: BuildOptions;
  private readonly kinds: ReturnType<typeof buildEvaluator>["kinds"];
  private readonly cache = new Map<string, Entry>();
  private count = 0;

  constructor(cad: Cad, opts: BuildOptions = {}) {
    this.cad = cad;
    this.opts = opts;
    this.kinds = buildEvaluator(cad, opts).kinds;
  }

  /** Number of cached statement results. */
  get size(): number {
    return this.cache.size;
  }

  async build(
    doc: AssetDoc,
    o: { check?: boolean } = {},
  ): Promise<BuildReport> {
    const check = !!o.check;
    return check
      ? withChecking(() => this.run(doc, true))
      : this.run(doc, false);
  }

  private async run(doc: AssetDoc, check: boolean): Promise<BuildReport> {
    const t0 = performance.now();
    const n = ++this.count;
    const keys = new Map<string, string>();
    const results = new Map<string, HardValue>();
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
    let stopped: string | null = null;
    const opById = new Map(doc.ops.map((o) => [o.id, o]));
    /** Uncut changes up the chain of first inputs before `op` (check mode). */
    const uncutBefore = (op: Operation): number => {
      let k = 0;
      let c = opById.get(refOwner(op.inputs[0] ?? ""));
      while (c) {
        if (uncut.has(c.id)) k++;
        c = opById.get(refOwner(c.inputs[0] ?? ""));
      }
      return k;
    };

    for (const op0 of doc.ops) {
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
        skip(`the library stopped at "${stopped}"`, stopped, "skipped");
        continue;
      }
      if (check && (op.kind === "finish" || op.stage === "finish")) {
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
          continue;
        }
        const v = results.get(refOwner(op.inputs[0] ?? ""));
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
      const key = opKey(op, inputKeys, check);
      keys.set(op.id, key);
      for (const d of op.names) names.set(`${op.id}:${d.role}`, op.id);
      let entry = this.cache.get(key);
      if (entry) reused.push(op.id);
      else {
        entry = await this.runOne(op, results, parts, check);
        this.cache.set(key, entry);
        ran.push({ id: op.id, ms: entry.ms });
      }
      entry.used = n;
      // check mode: a refusal on a body that earlier uncut changes would have changed (a cut
      // that splits or moves the face it stands on) may not stand in the full build
      const before = check ? uncutBefore(op) : 0;
      refusals.push(
        ...(before
          ? entry.refusals.map((x) =>
              x.class === "refused"
                ? {
                    ...x,
                    cause: `${x.cause} (check mode: ${before} earlier change(s) on this body were not cut; the full build may place it otherwise)`,
                  }
                : x,
            )
          : entry.refusals),
      );
      notes.push(...entry.notes);
      if (entry.refusals.some((r) => r.id === op.id && r.class === "refused")) {
        refused.add(op.id);
        if (entry.refusals.some((r) => r.code === "library.lost"))
          stopped = op.id;
      }
      if (entry.value === undefined) {
        dead.set(op.id, op.id);
        continue;
      }
      results.set(op.id, entry.value);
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

    // after the build: parts a union buried, features whose faces are gone
    if (!check) this.lostFeatures(doc, results, refusals, refused, dead);
    this.evict(n);
    if (check) notes.push(CHECK_LIMITS);
    let last: string | null = null;
    for (const op of doc.ops) if (results.has(op.id)) last = op.id;
    return {
      ok: !refusals.length,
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
  }

  /** Runs one statement; a refusal is caught and turned into an entry. */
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
    ): Entry => ({
      value: value as HardValue,
      names,
      owned,
      refusals,
      notes,
      ms: performance.now() - t,
      used: 0,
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
      return done(v, [], false);
    }
    try {
      const out = await call(op);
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
      return done(v, [], false);
    }
  }

  /** Buried parts (the union's warning) and features whose faces the last part lost. */
  private lostFeatures(
    doc: AssetDoc,
    results: Map<string, HardValue>,
    refusals: Refusal[],
    refused: Set<string>,
    dead: Map<string, string>,
  ): void {
    const byId = new Map(doc.ops.map((o) => [o.id, o]));
    for (const op of doc.ops) {
      if (!COMBINE.has(op.kind)) continue;
      const v = results.get(op.id);
      if (!(v instanceof Part)) continue;
      for (const l of refLines(v)) {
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
      (o) => !used.has(o.id) && results.get(o.id) instanceof Part,
    );
    for (const sink of sinks) {
      const have = new Set(
        (results.get(sink.id) as Part)
          .names()
          .map((x) => x.slice(0, x.indexOf(":"))),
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
        const v = results.get(id);
        if (!(v instanceof Part)) continue;
        const made = v
          .names()
          .some((x) => x.startsWith(`${id}:`) || x.startsWith(`${id}.`));
        if (!made) continue;
        const kept = [...have].some((o) => o === id || o.startsWith(`${id}.`));
        if (kept) continue;
        refusals.push({
          id,
          kind: op.kind,
          class: "unseen",
          code: "feature.unseen",
          cause: `none of "${id}"'s faces is left on "${sink.id}": a later statement cut it away or covered it`,
          place: `"${id}" on "${refOwner(op.inputs[0]!)}"`,
          fix: `move it where it stays seen, or leave it out`,
        });
      }
    }
  }

  private evict(n: number): void {
    const keep = Math.max(1, this.opts.keep ?? 2);
    const live = new Set<HardValue>();
    for (const e of this.cache.values())
      if (n - e.used < keep && e.value !== undefined) live.add(e.value);
    for (const [k, e] of this.cache) {
      if (n - e.used < keep) continue;
      this.cache.delete(k);
      if (e.owned && e.value instanceof Part && !live.has(e.value))
        try {
          e.value.dispose();
        } catch {
          // a part of a library instance that stopped
        }
    }
  }

  /** Frees every cached result. */
  dispose(): void {
    for (const e of this.cache.values())
      if (e.owned && e.value instanceof Part)
        try {
          e.value.dispose();
        } catch {
          // a part of a library instance that stopped
        }
    this.cache.clear();
  }
}

const one = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * The build's reply: the count first, then one line per refusal (cause, place, fix), what was
 * reused, and the notes. Short enough for a weak model to act on each line.
 */
export function buildReply(r: BuildReport): string[] {
  const by = (c: RefusalClass) => r.refusals.filter((x) => x.class === c);
  const counts = (
    ["refused", "skipped", "buried", "unseen", "unchecked"] as const
  )
    .map((c) => [c, by(c).length] as const)
    .filter(([, k]) => k)
    .map(([c, k]) => `${k} ${c}`);
  const head = `${r.check ? "check" : "build"}: ${r.statements} statement(s), ${r.built} ${r.check ? "checked" : "built"}${counts.length ? `; ${counts.join(", ")}` : "; nothing refused"}; ${r.ran.length} ran, ${r.reused.length} reused from the cache, ${(r.ms / 1000).toFixed(1)} s${r.last ? `; the model is "${r.last}"` : ""}.`;
  const lines = [head];
  r.refusals.forEach((x, i) =>
    lines.push(
      one(
        `${i + 1}. ${x.class} "${x.id}" (${x.kind}${x.code !== x.class ? `, ${x.code}` : ""}): ${x.cause}${x.place ? ` Where: ${x.place.replace(/\.$/, "")}.` : ""}${x.fix ? ` Fix: ${x.fix}` : ""}`,
      ),
    ),
  );
  if (r.reused.length)
    lines.push(
      `reused: ${r.reused.length} statement(s) unchanged since the last build (${r.reused.slice(0, 6).join(", ")}${r.reused.length > 6 ? ", ..." : ""})`,
    );
  for (const nt of r.notes) lines.push(`note: ${nt}`);
  return lines;
}
