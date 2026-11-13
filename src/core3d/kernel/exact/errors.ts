// Kernel errors: every failure reaches the caller as a KernelError with a cause, a place
// (names and metres) and the call that would work. Library messages never pass through
// untranslated; the library text is kept on `libraryMessage` for logs only.

import { CadError } from "../../backends/cad.ts";

export type ErrorCode =
  | "section.open"
  | "section.crossing"
  | "section.zero"
  | "section.corner"
  | "section.offset"
  | "section.hole"
  | "section.plane"
  | "section.simplify"
  | "extrude.zero"
  | "extrude.draft"
  | "revolve.axis"
  | "loft.sections"
  | "sweep.path"
  | "shell.thick"
  | "shell.open"
  | "boolean.failed"
  | "boolean.empty"
  | "boolean.miss"
  | "boolean.pieces"
  | "finish.size"
  | "finish.none"
  | "query.empty"
  | "query.name"
  | "memory"
  | "library";

export class KernelError extends Error {
  readonly code: ErrorCode;
  /** Where it failed: names and positions in metres. */
  readonly place: string;
  /** A call that would work, or what to change. */
  readonly retry: string;
  readonly libraryMessage: string;
  constructor(
    code: ErrorCode,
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

export const fmt = (v: number): string => Number(v.toFixed(5)).toString();
export const fmtP = (p: readonly number[]): string =>
  `(${p.map(fmt).join(", ")})`;
