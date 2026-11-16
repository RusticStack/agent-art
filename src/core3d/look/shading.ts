// Shading as a stated property of the document (`doc.surface.shading`): which triangles shade flat
// (the faceted look, the default) and which smooth (round parts: drums, barrels, grips), and the
// crease angle past which an edge stays hard. The outline and the triangles never change: only the
// normals each triangle corner carries.
//
//   surface.shading: {
//     crease_deg?: 40,                 // the document's crease angle for "smooth" (degrees)
//     default?: "flat",                // what no group names: "flat" | "smooth" | { crease_deg }
//     material_seams?: "smooth",       // "hard": an edge between two materials is always hard
//     groups?: [ { body: "drum", shading: "smooth" },
//                { face: "grip:side", shading: { crease_deg: 60 }, border: "hard" } ] }
//   (a group selects as surface layers do: region, face, body, kind, role, name, round, ...;
//   a later group wins; border "hard": its edges to anything outside it are hard)
//
// A smooth corner's normal is the mean of the face normals round it that smooth edges join,
// weighted by each triangle's area times its angle at that corner. An edge is smooth when both
// sides are smooth and it folds less than the smaller crease angle of the two; flat triangles keep
// their facet normal at every corner. The same normals go to the bake (its rays and its tangent
// frame), the sheets and the export.

import { createHash } from "node:crypto";
import { setSection } from "../doc/edit.ts";
import type { AssetDoc, EditResult, JsonObject } from "../doc/types.ts";
import { DocError } from "../doc/types.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { nearestNames, resolve } from "../surface/select.ts";
import type { SelectContext, Selector } from "../surface/select.ts";

export type ShadingMode = "flat" | "smooth" | { crease_deg: number };

export interface ShadingGroup extends Selector {
  shading: ShadingMode;
  /** "hard": every edge between this group and the rest is hard (a stated seam). */
  border?: "hard" | "smooth";
}

export interface ShadingSpec {
  /** The crease angle "smooth" means, degrees (default 40). */
  crease_deg?: number;
  /** Shading of what no group names (default "flat": the faceted look). */
  default?: ShadingMode;
  /** "hard": an edge where two materials meet is hard; default "smooth" (only the crease angle counts). */
  material_seams?: "hard" | "smooth";
  groups?: ShadingGroup[];
}

/** Stated normals for one mesh: per triangle corner (9 numbers per triangle). */
export interface StatedShading {
  normals: Float32Array;
  /** Per triangle corner tangents (12 numbers per triangle: x, y, z, w), once a layout is known. */
  tangents?: Float32Array;
  /** A hash of the normals: a bake made with them carries it, so a map is never reused on others. */
  key: string;
  counts: {
    smoothEdges: number;
    creases: number;
    borders: number;
    seams: number;
    flatTriangles: number;
    smoothTriangles: number;
  };
  notes: string[];
  /** The reply line. */
  text: string;
}

export const DEFAULT_CREASE_DEG = 40;

const MODE_HELP = `"flat", "smooth" or { crease_deg: 30 }`;

function creaseOf(m: unknown, docCrease: number, where: string): number {
  if (m === "flat") return 0;
  if (m === "smooth") return docCrease;
  if (m && typeof m === "object" && !Array.isArray(m)) {
    const c = (m as { crease_deg?: unknown }).crease_deg;
    if (typeof c === "number" && c > 0 && c <= 180) return c;
    throw new DocError(
      `shading: ${where} crease_deg ${JSON.stringify(c)} must be degrees above 0 up to 180; e.g. { crease_deg: 30 }`,
    );
  }
  throw new DocError(
    `shading: ${where} is ${JSON.stringify(m)}; use ${MODE_HELP}`,
  );
}

const SPEC_KEYS = new Set([
  "crease_deg",
  "default",
  "material_seams",
  "groups",
]);
const GROUP_KEYS = new Set([
  "region",
  "face",
  "body",
  "kind",
  "role",
  "name",
  "round",
  "diameter_mm",
  "recess",
  "shading",
  "border",
]);

/** Checks a shading statement's shape; throws a DocError with the call that works. */
export function checkShading(spec: ShadingSpec): void {
  if (!spec || typeof spec !== "object" || Array.isArray(spec))
    throw new DocError(
      `shading must be { crease_deg?, default?, material_seams?, groups? }; e.g. { default: "flat", groups: [{ body: "drum", shading: "smooth" }] }`,
    );
  for (const k of Object.keys(spec))
    if (!SPEC_KEYS.has(k))
      throw new DocError(
        `shading has no "${k}"; it takes crease_deg, default, material_seams and groups`,
      );
  const c = spec.crease_deg ?? DEFAULT_CREASE_DEG;
  if (!(typeof c === "number" && c > 0 && c <= 180))
    throw new DocError(
      `shading crease_deg ${JSON.stringify(spec.crease_deg)} must be degrees above 0 up to 180 (default ${DEFAULT_CREASE_DEG})`,
    );
  creaseOf(spec.default ?? "flat", c, "default");
  if (
    spec.material_seams !== undefined &&
    spec.material_seams !== "hard" &&
    spec.material_seams !== "smooth"
  )
    throw new DocError(
      `shading material_seams "${String(spec.material_seams)}" must be "hard" or "smooth" (default)`,
    );
  if (spec.groups !== undefined && !Array.isArray(spec.groups))
    throw new DocError(
      `shading groups must be a list, e.g. [{ body: "drum", shading: "smooth" }]`,
    );
  (spec.groups ?? []).forEach((g, i) => {
    const where = `group ${i + 1}`;
    if (!g || typeof g !== "object")
      throw new DocError(
        `shading ${where} must be { body | face | region | ..., shading }`,
      );
    for (const k of Object.keys(g))
      if (!GROUP_KEYS.has(k))
        throw new DocError(
          `shading ${where} has no "${k}"; it takes a selector (body, face, region, kind, role, name, round, diameter_mm, recess), shading and border`,
        );
    creaseOf(g.shading, c, `${where} shading`);
    if (g.border !== undefined && g.border !== "hard" && g.border !== "smooth")
      throw new DocError(
        `shading ${where} border "${String(g.border)}" must be "hard" or "smooth"`,
      );
    const sel =
      g.region ??
      g.face ??
      g.body ??
      g.kind ??
      g.role ??
      g.name ??
      g.round ??
      g.diameter_mm ??
      g.recess;
    if (sel === undefined)
      throw new DocError(
        `shading ${where} names nothing; give body, face, region or a query, e.g. { body: "drum", shading: "smooth" }`,
      );
  });
}

/** The document's stated shading, or null (flat facets as always). */
export function shadingOfDoc(doc: AssetDoc): ShadingSpec | null {
  const s = (doc.surface ?? {}) as { shading?: ShadingSpec };
  return s.shading ?? null;
}

/** States the document's shading (replaces what was there; null removes it). */
export function setShading(
  doc: AssetDoc,
  spec: ShadingSpec | null,
): EditResult {
  if (spec) checkShading(spec);
  const s = { ...((doc.surface ?? {}) as JsonObject) };
  if (spec) s.shading = structuredClone(spec) as unknown as JsonObject;
  else delete s.shading;
  const r = setSection(doc, "surface", s);
  const groups = spec?.groups?.length ?? 0;
  return {
    doc: r.doc,
    change: {
      edit: "surface",
      ids: ["shading"],
      text: spec
        ? `surface: shading ${typeof spec.default === "object" ? `crease ${spec.default.crease_deg} deg` : (spec.default ?? "flat")} by default, crease ${spec.crease_deg ?? DEFAULT_CREASE_DEG} deg, ${groups} group(s)`
        : "surface: shading removed (flat facets)",
    },
  };
}

export interface ShadingContext extends SelectContext {
  /** Material index per region (-1 none), for material_seams "hard". */
  materials?: ArrayLike<number>;
}

/**
 * The stated normals of a mesh (9 numbers per triangle). Vertices at the same place (to 1
 * micrometre) are one, so a mesh split at face borders shades across them where smooth.
 */
export function shadingNormals(
  m: RegionMesh,
  spec: ShadingSpec,
  ctx: ShadingContext = {},
): StatedShading {
  checkShading(spec);
  const docCrease = spec.crease_deg ?? DEFAULT_CREASE_DEG;
  const names = m.regions.map((r) => r.name);
  const R = names.length;
  const crease = new Float64Array(R).fill(
    creaseOf(spec.default ?? "flat", docCrease, "default"),
  );
  const group = new Int32Array(R).fill(-1);
  const hardBorder = new Uint8Array((spec.groups?.length ?? 0) + 1);
  const notes: string[] = [];
  (spec.groups ?? []).forEach((g, gi) => {
    const { shading, border, ...sel } = g;
    const r = resolve(names, sel, ctx);
    for (const x of r.missing) {
      const want = x.replace(/^[a-z]+ "|"$/g, "");
      notes.push(
        `shading group ${gi + 1}: ${x} matches nothing (near: ${nearestNames(names, want, 3).join(", ")})${r.regions.size ? `; kept the ${r.regions.size} region(s) the rest names` : ""}`,
      );
    }
    const c = creaseOf(shading, docCrease, `group ${gi + 1} shading`);
    for (const i of r.regions) {
      crease[i] = c;
      group[i] = gi;
    }
    if (border === "hard") hardBorder[gi] = 1;
  });
  const mats = spec.material_seams === "hard" ? ctx.materials : undefined;
  if (spec.material_seams === "hard" && !mats)
    notes.push(
      "material_seams hard: no materials given here, so no seam is split",
    );

  const P = m.positions;
  const I = m.triangles;
  const T = I.length / 3;
  const weld = new Int32Array(P.length / 3);
  const at = new Map<string, number>();
  for (let v = 0; v < weld.length; v++) {
    const k = `${Math.round(P[v * 3] * 1e6)},${Math.round(P[v * 3 + 1] * 1e6)},${Math.round(P[v * 3 + 2] * 1e6)}`;
    let id = at.get(k);
    if (id === undefined) {
      id = at.size;
      at.set(k, id);
    }
    weld[v] = id;
  }
  const W = at.size;
  const fn = new Float64Array(T * 3);
  const wt = new Float64Array(T * 3); // area x corner angle
  for (let t = 0; t < T; t++) {
    const p = [0, 1, 2].map((k) => {
      const v = I[t * 3 + k] * 3;
      return [P[v], P[v + 1], P[v + 2]];
    });
    const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const n = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]);
    if (l > 0) for (let k = 0; k < 3; k++) fn[t * 3 + k] = n[k] / l;
    const area = l / 2;
    for (let k = 0; k < 3; k++) {
      const a = p[k],
        b = p[(k + 1) % 3],
        c = p[(k + 2) % 3];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const d =
        (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) /
        (Math.hypot(u[0], u[1], u[2]) * Math.hypot(w[0], w[1], w[2]) || 1);
      wt[t * 3 + k] = area * Math.acos(Math.max(-1, Math.min(1, d)));
    }
  }
  const ek = (a: number, b: number) => (a < b ? a * W + b : b * W + a);
  const onEdge = new Map<number, number[]>();
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const key = ek(weld[I[t * 3 + k]], weld[I[t * 3 + ((k + 1) % 3)]]);
      const l = onEdge.get(key);
      if (l) l.push(t);
      else onEdge.set(key, [t]);
    }
  const parent = new Int32Array(T * 3).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const cornerOf = (t: number, w: number) => {
    for (let k = 0; k < 3; k++) if (weld[I[t * 3 + k]] === w) return t * 3 + k;
    return -1;
  };
  const counts = {
    smoothEdges: 0,
    creases: 0,
    borders: 0,
    seams: 0,
    flatTriangles: 0,
    smoothTriangles: 0,
  };
  for (let t = 0; t < T; t++)
    if (crease[m.region[t]] > 0) counts.smoothTriangles++;
    else counts.flatTriangles++;
  const deg = 180 / Math.PI;
  for (const [key, ts] of onEdge) {
    if (ts.length !== 2) continue;
    const [t1, t2] = ts;
    const r1 = m.region[t1],
      r2 = m.region[t2];
    const c = Math.min(crease[r1], crease[r2]);
    if (!(c > 0)) continue; // a flat side: hard, not counted
    const d =
      fn[t1 * 3] * fn[t2 * 3] +
      fn[t1 * 3 + 1] * fn[t2 * 3 + 1] +
      fn[t1 * 3 + 2] * fn[t2 * 3 + 2];
    const fold = Math.acos(Math.max(-1, Math.min(1, d))) * deg;
    if (fold >= c) {
      counts.creases++;
      continue;
    }
    const g1 = group[r1],
      g2 = group[r2];
    if (
      g1 !== g2 &&
      ((g1 >= 0 && hardBorder[g1]) || (g2 >= 0 && hardBorder[g2]))
    ) {
      counts.borders++;
      continue;
    }
    if (mats && mats[r1] !== mats[r2]) {
      counts.seams++;
      continue;
    }
    counts.smoothEdges++;
    const a = Math.floor(key / W);
    const b = key % W;
    for (const w of [a, b]) {
      const c1 = cornerOf(t1, w);
      const c2 = cornerOf(t2, w);
      if (c1 >= 0 && c2 >= 0) parent[find(c1)] = find(c2);
    }
  }
  const sum = new Float64Array(T * 9);
  for (let c = 0; c < T * 3; c++) {
    const r = find(c);
    const t = Math.floor(c / 3);
    for (let a = 0; a < 3; a++) sum[r * 3 + a] += fn[t * 3 + a] * wt[c];
  }
  const out = new Float32Array(T * 9);
  for (let c = 0; c < T * 3; c++) {
    const r = find(c);
    const t = Math.floor(c / 3);
    let x = sum[r * 3],
      y = sum[r * 3 + 1],
      z = sum[r * 3 + 2];
    let l = Math.hypot(x, y, z);
    if (!(l > 1e-18)) {
      x = fn[t * 3];
      y = fn[t * 3 + 1];
      z = fn[t * 3 + 2];
      l = Math.hypot(x, y, z);
      if (!(l > 0)) {
        x = 0;
        y = 0;
        z = 1;
        l = 1;
      }
    }
    out[c * 3] = x / l;
    out[c * 3 + 1] = y / l;
    out[c * 3 + 2] = z / l;
  }
  const key = createHash("sha1")
    .update(new Uint8Array(out.buffer, out.byteOffset, out.byteLength))
    .digest("hex")
    .slice(0, 16);
  const text =
    `shading stated: ${counts.smoothTriangles} triangles smooth, ${counts.flatTriangles} flat (default ${typeof spec.default === "object" ? `crease ${spec.default.crease_deg} deg` : (spec.default ?? "flat")}, crease ${docCrease} deg, ${spec.groups?.length ?? 0} group(s)); ` +
    `smooth across ${counts.smoothEdges} edges, hard at ${counts.creases} creases${counts.borders ? `, ${counts.borders} stated group borders` : ""}${counts.seams ? `, ${counts.seams} material seams` : ""}; normals area and angle weighted; outline and triangles unchanged` +
    (notes.length ? `; ${notes.join("; ")}` : "");
  return { normals: out, key, counts, notes, text };
}
