// Kernel errors: every failure reaches the caller as a KernelError with a cause, a place
// (names and metres) and the call that would work. Library messages never pass through
// untranslated; the library text is kept on `libraryMessage` for logs only.

import { CadError } from "../../backends/cad.ts";

/**
 * Every code the kernel raises, stable strings (callers compare on them; existing codes never
 * change). Callers' own refusals use `<kind>.<cause>` codes on the same KernelError type.
 */
export const ERROR_CODES = [
  "section.open",
  "section.crossing",
  "section.zero",
  "section.corner",
  "section.offset",
  "section.hole",
  "section.plane",
  "section.simplify",
  "extrude.zero",
  "extrude.draft",
  "revolve.axis",
  "loft.sections",
  "sweep.path",
  "shell.thick",
  "shell.open",
  "boolean.failed",
  "boolean.empty",
  "boolean.miss",
  "boolean.pieces",
  "finish.size",
  "finish.none",
  "query.empty",
  "query.name",
  "memory",
  "library",
  "rename.clash",
  "rename.empty",
  "transform.matrix",
  "mirror.plane",
  "finish.stage",
  "finish.select",
  "finish.rule",
  "finish.order",
  "finish.input",
  "library.lost",
] as const;

/** A caller's own code, `<kind>.<cause>` (for example `form.touch`). */
export type CallerCode = `${string}.${string}`;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class KernelError extends Error {
  readonly code: ErrorCode | CallerCode;
  /** Where it failed: names and positions in metres. */
  readonly place: string;
  /** A call that would work, or what to change. */
  readonly retry: string;
  readonly libraryMessage: string;
  constructor(
    code: ErrorCode | CallerCode,
    cause: string,
    place: string,
    retry: string,
    libraryMessage = "",
  ) {
    super(
      [
        cause,
        place ? `Where: ${place.replace(/\.$/, "")}.` : "",
        retry ? `Fix: ${retry}` : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
    this.code = code;
    this.place = place;
    this.retry = retry;
    this.libraryMessage = libraryMessage;
  }
}

const OOM =
  /out of memory|memory access out of bounds|Cannot enlarge memory|allocation failed|bad_alloc/i;

/**
 * Translates a thrown library error. `op` names the operation kind, `place` the operation
 * id and positions, `retry` the call that would work. A KernelError passes through.
 */
export function translate(
  e: unknown,
  op: string,
  place: string,
  retry: string,
): KernelError {
  if (e instanceof KernelError) return e;
  const text =
    e instanceof CadError
      ? e.libraryMessage
      : String((e as Error)?.message ?? e);
  if (OOM.test(text) || e instanceof RangeError)
    return new KernelError(
      "memory",
      `${op} ran out of library memory.`,
      place,
      "free finished parts with dispose(), or split the work into smaller parts, then retry",
      text,
    );
  return new KernelError(
    op === "cut" || op === "join" || op === "intersect"
      ? "boolean.failed"
      : "library",
    `${op} failed in the CAD library.`,
    place,
    retry,
    text,
  );
}

/**
 * True for an exception the library threw from inside its own code without our wrapper (a
 * WebAssembly exception carrying a library failure). The instance is still sound after it:
 * the call failed, nothing else did.
 */
export function isLibraryThrow(e: unknown): boolean {
  return (
    (typeof WebAssembly !== "undefined" &&
      "Exception" in WebAssembly &&
      e instanceof
        (WebAssembly as unknown as { Exception: new () => object })
          .Exception) ||
    typeof e === "number"
  );
}

/** True when the library instance itself stopped: an abort, a memory fault, a broken call table. */
export function isLibraryLost(e: unknown): boolean {
  if (e instanceof KernelError) return e.code === "library.lost";
  const text = String((e as Error)?.message ?? "");
  return (
    (typeof WebAssembly !== "undefined" &&
      e instanceof WebAssembly.RuntimeError) ||
    /Aborted\(|memory access out of bounds|function signature mismatch|unreachable|table index is out of bounds/.test(
      text,
    )
  );
}

/**
 * A lost library instance as a refusal with its place; any other error passes through as it is.
 * After it no part made on that instance can be read: the evaluator starts a new instance on
 * the next rebuild.
 */
export function libraryLost(e: unknown, where: string): unknown {
  if (!isLibraryLost(e) || e instanceof KernelError) return e;
  return new KernelError(
    "library.lost",
    `The CAD library stopped during ${where}: ${String((e as Error)?.message ?? e).slice(0, 120)}.`,
    where,
    "rebuild the document again: a new library instance is started for it; if it stops at the same step, leave that step out and say where",
    String((e as Error)?.message ?? e),
  );
}

export const fmt = (v: number): string => Number(v.toFixed(5)).toString();
export const fmtP = (p: readonly number[]): string =>
  `(${p.map(fmt).join(", ")})`;

/**
 * Up to `n` existing names nearest to `name` (edit distance, then alphabetical), for a refusal
 * that names an unknown face, edge, part or operation.
 */
export function nearestNames(
  name: string,
  names: Iterable<string>,
  n = 3,
): string[] {
  return [...new Set(names)]
    .map((x) => ({ x, d: editDistance(name, x) }))
    .sort((a, b) => a.d - b.d || a.x.localeCompare(b.x, "en"))
    .slice(0, n)
    .map((e) => e.x);
}

/** The refusal for an unknown name: code `query.name`, the nearest names as place, the fix. */
export function unknownName(
  what: string,
  name: string,
  names: Iterable<string>,
  retry = `use one of the names listed`,
): KernelError {
  const near = nearestNames(name, names);
  return new KernelError(
    "query.name",
    `No ${what} is named "${name}".`,
    near.length
      ? `nearest names: ${near.map((x) => `"${x}"`).join(", ")}`
      : `there is no ${what} yet`,
    retry,
  );
}

/** True for a KernelError, and with `code` for that code only. */
export function isKernelError(
  e: unknown,
  code?: ErrorCode | CallerCode,
): e is KernelError {
  return e instanceof KernelError && (code === undefined || e.code === code);
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(
        row[j] + 1,
        row[j - 1] + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = cur;
    }
  }
  return row[b.length];
}
