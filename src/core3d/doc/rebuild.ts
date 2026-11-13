// Rebuild: runs the recipe through an evaluator it is given, caching each step's result under
// a key made from the operation, its parameters and its inputs' keys. Only steps whose key
// changed run again. Cached results that fall out of use are handed to `release`.
import { createHash } from "node:crypto";
import type { AssetDoc, JsonObject, Operation } from "./types.ts";
import { refOwner } from "./validate.ts";

/** One input as handed to the evaluator. */
export interface EvalInput<R> {
  /** The reference as written in the recipe (`body` or `body:cap.start`). */
  ref: string;
  /** The result of the operation it points at (for a part: undefined; the tool loads parts). */
  value: R | undefined;
}

/** What an evaluator function returns. */
export interface EvalOutput<R> {
  value: R;
  /** Full names the result carries (`body:cap.start`, ...), beyond those the operation declared. */
  names?: string[];
}

export interface EvalArgs<R> {
  op: Operation;
  params: JsonObject;
  inputs: EvalInput<R>[];
}

/** The evaluator: one function per operation kind, plus how to free a dropped result. */
export interface Evaluator<R> {
  kinds: {
    [kind: string]: (
      args: EvalArgs<R>,
    ) => EvalOutput<R> | Promise<EvalOutput<R>>;
  };
  /** Called once for every cached result that is dropped (P1.2 frees library objects here). */
  release?: (value: R, opId: string) => void;
}

interface Entry<R> {
  value: R;
  names: string[];
  opId: string;
  /** Rebuild number that last used this entry. */
  used: number;
}

export interface RebuildReport<R> {
  ok: boolean;
  /** Operation ids that ran, in order. */
  ran: string[];
  /** Number of steps taken from the cache. */
  reused: number;
  /** Results of every step that has one (all, or those before the failure). */
  results: Map<string, R>;
  /** Every name (declared and produced) with the operation that made it. */
  names: Map<string, string>;
  /** Present when a step failed: the operation id and the message. */
  error?: { id: string; message: string };
  ms: number;
}

/**
 * A per-asset rebuild cache. Entries stay alive while used in one of the last `keep` rebuilds
 * (default 3), so undo right after a patch reuses the steps before it.
 */
export class Rebuilder<R> {
  evaluator: Evaluator<R>;
  keep: number;
  private cache = new Map<string, Entry<R>>();
  private count = 0;

  constructor(evaluator: Evaluator<R>, opts: { keep?: number } = {}) {
    this.evaluator = evaluator;
    this.keep = Math.max(1, opts.keep ?? 3);
  }

  /** Number of cached results. */
  get size(): number {
    return this.cache.size;
  }

  async rebuild(doc: AssetDoc): Promise<RebuildReport<R>> {
    const t0 = performance.now();
    const n = ++this.count;
    const keys = new Map<string, string>();
    const results = new Map<string, R>();
    const names = new Map<string, string>();
    const parts = new Set(doc.parts.map((p) => p.name));
    const ran: string[] = [];
    let reused = 0;
    let error: { id: string; message: string } | undefined;

    for (const op of doc.ops) {
      const inputKeys = op.inputs.map((r) =>
        parts.has(r)
          ? `part:${r}:${JSON.stringify(doc.parts.find((p) => p.name === r))}`
          : (keys.get(refOwner(r)) ?? ""),
      );
      const key = createHash("sha1")
        .update(
          JSON.stringify([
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
      keys.set(op.id, key);
      for (const d of op.names) names.set(`${op.id}:${d.role}`, op.id);
      let entry = this.cache.get(key);
      if (entry) {
        reused++;
      } else {
        const fn = this.evaluator.kinds[op.kind];
        try {
          if (!fn)
            throw new Error(
              `no evaluator for kind "${op.kind}"; known kinds: ${Object.keys(this.evaluator.kinds).join(", ")}`,
            );
          const out = await fn({
            op,
            params: op.params,
            inputs: op.inputs.map((ref) => ({
              ref,
              value: parts.has(ref) ? undefined : results.get(refOwner(ref)),
            })),
          });
          entry = {
            value: out.value,
            names: out.names ?? [],
            opId: op.id,
            used: n,
          };
          this.cache.set(key, entry);
          ran.push(op.id);
        } catch (e) {
          error = {
            id: op.id,
            message: e instanceof Error ? e.message : String(e),
          };
          break;
        }
      }
      entry.used = n;
      results.set(op.id, entry.value);
      for (const name of entry.names) names.set(name, op.id);
    }
    this.evict(n);
    const report: RebuildReport<R> = {
      ok: !error,
      ran,
      reused,
      results,
      names,
      ms: performance.now() - t0,
    };
    if (error) report.error = error;
    return report;
  }

  private evict(n: number): void {
    for (const [k, e] of this.cache) {
      if (n - e.used >= this.keep) {
        this.cache.delete(k);
        this.evaluator.release?.(e.value, e.opId);
      }
    }
  }

  /** Drop every cached result (each is released). */
  dispose(): void {
    for (const e of this.cache.values())
      this.evaluator.release?.(e.value, e.opId);
    this.cache.clear();
  }
}

/** One-line report for a reply. */
export function rebuildLine<R>(r: RebuildReport<R>): string {
  const base = `rebuilt: ${r.ran.length} ran, ${r.reused} cached, ${r.ms.toFixed(1)} ms`;
  return r.error
    ? `failed at "${r.error.id}": ${r.error.message}. ${base}; results before "${r.error.id}" are kept`
    : base;
}
