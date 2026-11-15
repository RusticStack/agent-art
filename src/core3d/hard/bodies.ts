// A statement on a union of separate bodies runs on the body it names. A union keeps its bodies
// separate (no join); a feature after it (a pocket, a boss, a pattern) names faces of one body:
// that body alone is taken out, the statement runs on it as on any part, and the bodies are
// gathered again. So a feature never sees the faces hidden inside an overlap, and costs only
// its own body. A statement naming faces of two bodies is refused with the union to state.

import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import { carryFeatureReply } from "./features.ts";
import { addRefLine, refLines } from "./refs.ts";

type AnyKind = (a: EvalArgs<any>) => EvalOutput<any> | Promise<EvalOutput<any>>;

/** Kinds that take a whole union as it is. */
const WHOLE = new Set(["union", "finish", "mirror", "place"]);

/** Every string in the params (face names, globs, selectors). */
function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === "object")
    for (const x of Object.values(v)) strings(x, out);
  return out;
}

/**
 * The bodies of a group whose faces the params name (by the statement id before ":"), as
 * indexes into `bodies`; empty when the params name no face of any body.
 */
export function namedBodies(params: unknown, bodies: Part[]): number[] {
  const ops = bodies.map(
    (b) => new Set(b.names().map((n) => n.split(":")[0]!.replace(/#\d+$/, ""))),
  );
  const hit = new Set<number>();
  for (const s of strings(params)) {
    const k = s.indexOf(":");
    if (k <= 0) continue;
    const op = s.slice(0, k);
    ops.forEach((set, i) => {
      if (set.has(op)) hit.add(i);
    });
  }
  return [...hit].sort((x, y) => x - y);
}

/** Wraps each kind so that on a group of separate bodies it runs on the body it names. */
export function perBody<K extends Record<string, AnyKind>>(kinds: K): K {
  const out: Record<string, AnyKind> = {};
  for (const [name, fn] of Object.entries(kinds)) {
    if (WHOLE.has(name)) {
      out[name] = fn;
      continue;
    }
    out[name] = (a) => {
      const host = a.inputs[0]?.value;
      if (!(host instanceof Part) || !host.separate || host.bodyCount() < 2)
        return fn(a);
      const bodies = host.bodies();
      const which = namedBodies(a.params, bodies);
      if (which.length !== 1) {
        if (which.length > 1) {
          const ops = which.map((i) => bodies[i]!.names()[0]!.split(":")[0]!);
          for (const b of bodies) b.dispose();
          throw new KernelError(
            "union.bodies",
            `${a.op.kind} "${a.op.id}" names faces of ${which.length} separate bodies of "${a.op.inputs[0]}" (${ops.map((x) => `"${x}"`).join(", ")}); a statement after a union works on one body.`,
            `"${a.op.inputs[0]}" holds ${bodies.length} separate bodies`,
            `join them first: union: [[${ops.map((x) => `"${x}"`).join(", ")}]] in "${a.op.inputs[0]}", or name faces of one body only`,
          );
        }
        // no body named (a face word, a view point): on the bodies as they are
        for (const b of bodies) b.dispose();
        return fn(a);
      }
      const i = which[0]!;
      const one = bodies[i]!;
      const rest = bodies.filter((_, k) => k !== i);
      const gather = (r: EvalOutput<any>): EvalOutput<any> => {
        const v = r.value;
        if (!(v instanceof Part)) {
          for (const b of rest) b.dispose();
          return r;
        }
        const g = Part.group([
          ...bodies.slice(0, i),
          v,
          ...bodies.slice(i + 1),
        ]);
        for (const l of refLines(v)) addRefLine(g, l);
        carryFeatureReply(v, g);
        for (const b of bodies) b.dispose();
        if (v !== one) v.dispose();
        return { ...r, value: g };
      };
      const fail = (e: unknown): never => {
        for (const b of bodies) b.dispose();
        throw e;
      };
      const args = {
        ...a,
        inputs: a.inputs.map((x, k) => (k === 0 ? { ...x, value: one } : x)),
      };
      let res: EvalOutput<any> | Promise<EvalOutput<any>>;
      try {
        res = fn(args);
      } catch (e) {
        return fail(e);
      }
      return res instanceof Promise ? res.then(gather, fail) : gather(res);
    };
  }
  return out as K;
}
