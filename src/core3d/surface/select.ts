// Names for the surface layer: which triangles a region, face or body name means.
//
// - face: one region name of the mesh, exactly (an exact solid's named face, `body:cap.end`),
//   with its pieces (`body:cap.end#2`).
// - region: a name, an operation id (`body` takes every `body:...`), or a prefix up to a dot.
// - body: everything one body is made of. A feature or finish step with one input belongs to the
//   body it was applied to (from the recipe, `bodyOwners`); a finish face between two faces
//   (`fin:chamfer.a:x|b:y`) belongs to the body of its first face.

import type { RegionMesh } from "../kernel/mesh/types.ts";

export interface Selector {
  region?: string | string[];
  face?: string | string[];
  body?: string | string[];
  /**
   * Query by kind: the kind of the operation that made the face (`boss`, `pocket`, `teeth`, a
   * pattern copy takes its pattern's kind), or a finish kind (`chamfer`, `fillet`, `round` for a
   * rounded rim). With `role`, `name` or both, the query is a filter: all its parts must hold, and
   * a region, face or body given beside it narrows it further ("every chamfer on body X").
   */
  kind?: string | string[];
  /** The role word of a face: `floor`, `wall`, `top`, `rim`, `side`, `end`... */
  role?: string | string[];
  /** Region names by pattern, `*` for any run of characters (`fastener_*:top`). */
  name?: string | string[];
  /**
   * Query by form of the operation that made the face (measured on its top face, `formsOf`):
   * round (a top outline within 10 % of a circle), its diameter in millimetres from-to, and a
   * recess cut into its top (a pocket or hole placed on it). A screw boss is
   * `{ kind: "boss", round: true, diameter_mm: [2, 6] }`; a tab or lever is `round: false`.
   */
  round?: boolean;
  diameter_mm?: [number, number];
  recess?: boolean;
}

/** The form of an operation's part, measured on its top face. */
export interface Form {
  /** 4 pi area / perimeter² of the top outline: 1 a circle, 0.785 a square. */
  roundness: number;
  round: boolean;
  /** Diameter of the circle of the same area, mm. */
  diameter_mm: number;
  /** Long and short side of the top outline, mm. */
  size_mm: [number, number];
  recess: boolean;
}

/** What a query needs besides the names: body owners and the kind of each operation. */
export interface SelectContext {
  owners?: Map<string, string>;
  /** Operation id to its kind (from the recipe, `opKinds`). */
  kinds?: Map<string, string>;
  /** Operation id to its form (`formsOf`), for queries by form. */
  forms?: Map<string, Form>;
}

/** Kind per operation id, from the recipe. */
export function opKinds(
  ops: { id: string; kind: string }[],
): Map<string, string> {
  return new Map(ops.map((o) => [o.id, o.kind]));
}

const FINISH_KINDS = ["chamfer", "fillet", "round"];

/** The kind of a region: a finish kind when its role names one, else its operation's kind. */
export function kindOf(name: string, kinds?: Map<string, string>): string {
  const i = name.indexOf(":");
  const op = i < 0 ? name : name.slice(0, i);
  const role = i < 0 ? "" : name.slice(i + 1);
  for (const f of FINISH_KINDS)
    if (role === f || role.startsWith(`${f}.`) || role.startsWith(`${f}_`))
      return f;
  if (!kinds) return op;
  const k = kinds.get(op);
  if (k) return k;
  const d = op.indexOf(".");
  return (d > 0 ? kinds.get(op.slice(0, d)) : undefined) ?? op;
}

/** The role word of a region: the role's first word (`wall.0.left#2` gives `wall`). */
export function roleOf(name: string): string {
  const i = name.indexOf(":");
  const role = i < 0 ? "" : name.slice(i + 1);
  return role.split(/[._#|]/)[0].replace(/_\d+$/, "");
}

/** The operation id of a region name (before the first colon). */
export const opOfName = (name: string): string => {
  const i = name.indexOf(":");
  return i < 0 ? name : name.slice(0, i);
};

const globRe = (g: string) =>
  new RegExp(
    `^${g.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
  );

const list = (v: string | string[] | undefined): string[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

/** Owner body per operation id, from the recipe: a step with one input belongs to that input's body. */
export function bodyOwners(
  ops: { id: string; stage?: string; inputs: string[] }[],
): Map<string, string> {
  const own = new Map<string, string>();
  for (const op of ops) {
    const ins = op.inputs.map((r) => {
      const i = r.indexOf(":");
      return i < 0 ? r : r.slice(0, i);
    });
    const one = new Set(ins);
    if (op.stage !== "form" && one.size === 1) {
      const src = [...one][0];
      own.set(op.id, own.get(src) ?? src);
    } else own.set(op.id, op.id);
  }
  return own;
}

/** The body a region name belongs to. */
export function bodyOf(name: string, owners?: Map<string, string>): string {
  // a region given to a body by name (a finish strip between bodies, `stripOwners`); operation
  // ids hold no colon, so a region name never meets one
  const given = name.includes(":") ? owners?.get(name) : undefined;
  if (given) return given;
  const i = name.indexOf(":");
  const op = i < 0 ? name : name.slice(0, i);
  const role = i < 0 ? "" : name.slice(i + 1);
  // a finish face names the faces it lies between: `chamfer.<face a>|<face b>`
  const dot = role.indexOf(".");
  if (dot >= 0 && role.indexOf(":", dot) > 0) {
    const first = role.slice(dot + 1).split("|")[0];
    const j = first.indexOf(":");
    if (j > 0) return ownerOf(first.slice(0, j), owners);
  }
  return ownerOf(op, owners);
}

/** A pattern copy `rail.3` belongs to the step `rail`. */
function ownerOf(op: string, owners?: Map<string, string>): string {
  if (!owners) return op;
  const o = owners.get(op);
  if (o) return o;
  const d = op.indexOf(".");
  return d > 0 ? (owners.get(op.slice(0, d)) ?? op) : op;
}

const matchRegion = (name: string, n: string) =>
  name === n ||
  name.startsWith(`${n}:`) ||
  name.startsWith(`${n}.`) ||
  name.startsWith(`${n}#`);
const matchFace = (name: string, n: string) =>
  name === n || name.startsWith(`${n}#`);

export interface Resolved {
  /** Region indices of the mesh. */
  regions: Set<number>;
  /** Names that matched nothing, as `face "x"` / `region "x"` / `body "x"`. */
  missing: string[];
}

/**
 * Key prefix in an owners map: a joined body (the whole model) whose finish strips were all given
 * to neighbour bodies (`stripOwners`). A body selector naming it matches nothing and is not missing.
 */
export const JOINED_MARK = "\u0000joined:";

/** Region indices a selector names. An empty selector names nothing. */
export function resolve(
  names: string[],
  sel: Selector,
  ctxOrOwners?: Map<string, string> | SelectContext,
): Resolved {
  const ctx: SelectContext =
    ctxOrOwners instanceof Map ? { owners: ctxOrOwners } : (ctxOrOwners ?? {});
  const owners = ctx.owners;
  const regions = new Set<number>();
  const missing: string[] = [];
  const pass = (
    kind: string,
    want: string[],
    hit: (name: string, n: string) => boolean,
  ) => {
    for (const n of want) {
      let any = false;
      names.forEach((name, i) => {
        if (hit(name, n)) {
          regions.add(i);
          any = true;
        }
      });
      if (!any && !(kind === "body" && owners?.has(JOINED_MARK + n)))
        missing.push(`${kind} "${n}"`);
    }
  };
  pass("region", list(sel.region), matchRegion);
  pass("face", list(sel.face), matchFace);
  const byForm =
    sel.round !== undefined ||
    sel.diameter_mm !== undefined ||
    sel.recess !== undefined;
  const query =
    sel.kind !== undefined ||
    sel.role !== undefined ||
    sel.name !== undefined ||
    byForm;
  if (byForm && !ctx.forms)
    throw new Error(
      "a query by form (round, diameter_mm, recess) needs the forms of the mesh (formsOf)",
    );
  if (
    sel.diameter_mm !== undefined &&
    !(
      Array.isArray(sel.diameter_mm) &&
      sel.diameter_mm.length === 2 &&
      sel.diameter_mm.every((v) => Number.isFinite(v))
    )
  )
    throw new Error(
      `diameter_mm takes [from, to] in millimetres, e.g. [2, 6]; got ${JSON.stringify(sel.diameter_mm)}`,
    );
  if (!query) {
    pass("body", list(sel.body), (name, n) => bodyOf(name, owners) === n);
    return { regions, missing };
  }
  // a query: every part must hold; region, face and body narrow it
  const kinds = list(sel.kind),
    roles = list(sel.role),
    pats = list(sel.name).map(globRe),
    bodies = list(sel.body);
  const narrow = list(sel.region).length + list(sel.face).length > 0;
  const within = new Set(regions);
  regions.clear();
  const what = [
    kinds.length ? `kind ${kinds.join("|")}` : "",
    roles.length ? `role ${roles.join("|")}` : "",
    pats.length ? `name ${list(sel.name).join("|")}` : "",
    bodies.length ? `body ${bodies.join("|")}` : "",
    sel.round !== undefined ? `round ${sel.round}` : "",
    sel.diameter_mm ? `diameter ${sel.diameter_mm.join("-")} mm` : "",
    sel.recess !== undefined ? `recess ${sel.recess}` : "",
  ]
    .filter(Boolean)
    .join(", ");
  names.forEach((name, i) => {
    if (narrow && !within.has(i)) return;
    if (byForm) {
      const f = ctx.forms!.get(opOfName(name));
      if (!f) return;
      if (sel.round !== undefined && f.round !== sel.round) return;
      if (
        sel.diameter_mm &&
        (f.diameter_mm < Math.min(...sel.diameter_mm) ||
          f.diameter_mm > Math.max(...sel.diameter_mm))
      )
        return;
      if (sel.recess !== undefined && f.recess !== sel.recess) return;
    }
    if (kinds.length && !kinds.includes(kindOf(name, ctx.kinds))) return;
    if (roles.length) {
      const r = roleOf(name);
      if (!roles.some((w) => r === w || r.startsWith(`${w}_`))) return;
    }
    if (pats.length && !pats.some((r) => r.test(name))) return;
    if (bodies.length && !bodies.includes(bodyOf(name, owners))) return;
    regions.add(i);
  });
  if (!regions.size) missing.push(`query "${what}"`);
  return { regions, missing };
}

/** Closest names to a missing one (shared prefix first), for an error that says what exists. */
export function nearestNames(names: string[], want: string, n = 5): string[] {
  const score = (s: string) => {
    let k = 0;
    while (k < s.length && k < want.length && s[k] === want[k]) k++;
    return -k * 10 + Math.min(9, Math.abs(s.length - want.length));
  };
  return [...new Set(names)].sort((a, b) => score(a) - score(b)).slice(0, n);
}

/** Region names of a mesh. */
export const regionNames = (m: RegionMesh): string[] =>
  m.regions.map((r) => r.name);

/** Body names present in a mesh (sorted). */
export function bodies(m: RegionMesh, owners?: Map<string, string>): string[] {
  return [...new Set(m.regions.map((r) => bodyOf(r.name, owners)))].sort();
}
