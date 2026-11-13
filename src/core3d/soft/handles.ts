// Proportion handles of a skin: the named numbers the fit solver may move, as plain parameter
// paths (one handle writes one number), so the solver's `free: [{ op, path, name }]` takes them
// as they are. Names: `<op>.length` (straight spine), and per section `<op>.<section>.w`, `.h`,
// `.at` (or `.t` when the section is placed by fraction), `.up` (the centre's height offset).
// Sections without a name are `s1`, `s2`, ... For the length to carry the sections with it,
// place them with `t` (fraction of the length) rather than `at`.
import type { FreeSpec } from "../fit/handles.ts";
import type { JsonObject, Operation } from "../doc/types.ts";

export interface ProportionHandle {
  name: string;
  path: string;
  value: number;
  /** What it measures, in words, for replies. */
  meaning: string;
}

export function skinHandles(op: Operation): ProportionHandle[] {
  if (op.kind !== "skin") return [];
  const p = op.params as JsonObject;
  const out: ProportionHandle[] = [];
  const spine = (p.spine ?? {}) as JsonObject;
  if (typeof spine.length === "number")
    out.push({
      name: `${op.id}.length`,
      path: "spine.length",
      value: spine.length,
      meaning: "spine length, metres",
    });
  const secs = (p.sections ?? []) as JsonObject[];
  secs.forEach((s, i) => {
    const label = typeof s.name === "string" ? s.name : `s${i + 1}`;
    const add = (key: string, path: string, meaning: string) => {
      const v = path
        .split(".")
        .reduce<unknown>(
          (o, k) =>
            o && typeof o === "object" ? (o as JsonObject)[k] : undefined,
          s,
        );
      if (typeof v === "number")
        out.push({
          name: `${op.id}.${label}.${key}`,
          path: `sections.${i}.${path}`,
          value: v,
          meaning,
        });
    };
    add("w", "w", `width of section ${label}, metres`);
    add("h", "h", `height of section ${label}, metres`);
    add("at", "at", `position of section ${label} along the spine, metres`);
    add("t", "t", `position of section ${label} as a fraction of the length`);
    add(
      "up",
      "offset.1",
      `height of the centre of section ${label} off the spine, metres`,
    );
  });
  return out;
}

/**
 * Free specs for the fit solver: every handle of the skin, or only those whose names (or name
 * endings, such as `w` or `rear.h`) are listed.
 */
export function skinFreeSpecs(op: Operation, only?: string[]): FreeSpec[] {
  return skinHandles(op)
    .filter(
      (h) =>
        !only || only.some((o) => h.name === o || h.name.endsWith(`.${o}`)),
    )
    .map((h) => ({ op: op.id, path: h.path, name: h.name }));
}
