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
}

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

/** Region indices a selector names. An empty selector names nothing. */
export function resolve(
  names: string[],
  sel: Selector,
  owners?: Map<string, string>,
): Resolved {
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
      if (!any) missing.push(`${kind} "${n}"`);
    }
  };
  pass("region", list(sel.region), matchRegion);
  pass("face", list(sel.face), matchFace);
  pass("body", list(sel.body), (name, n) => bodyOf(name, owners) === n);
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
