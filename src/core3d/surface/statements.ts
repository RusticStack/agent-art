// Surface statements in the asset document (`doc.surface`, the open section kept for it):
//
//   { unwrap: { density?, size?, margin?, angle?, regions? },
//     bake:   { occlusion?, curvature?, pad? },
//     defaults: { colour?, roughness?, metallic? },
//     layers: [ { id, kind: "fill" | "paint" | "stamp" | "mask", ... } ] }
//
// Evaluated after the geometry, like the other kinds: the mesh comes from the rebuild, names are
// matched again each time, so a layer whose region, face, body, landmark or outline is gone is
// skipped and named in the reply (it stays in the document and comes back with its region).
// Unwrap and bake are cached by the mesh and their own statements.

import { createHash } from "node:crypto";
import type { AssetDoc, EditResult, Json, JsonObject } from "../doc/types.ts";
import { DocError } from "../doc/types.ts";
import { setSection } from "../doc/edit.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { RefSource } from "../ref/placed.ts";
import { bake, bakeLine } from "./bake.ts";
import type { Bake, BakeOptions } from "./bake.ts";
import { compose, LAYER_KINDS, stackLine } from "./layers.ts";
import type {
  Flattened,
  LayerSpec,
  StackContext,
  StackDefaults,
} from "./layers.ts";
import { bodyOwners } from "./select.ts";
import { unwrap, unwrapLine } from "./unwrap.ts";
import type { UnwrapOptions, UVLayout } from "./unwrap.ts";

export interface SurfaceSpec {
  unwrap?: Omit<UnwrapOptions, "owners">;
  bake?: Omit<BakeOptions, "owners">;
  defaults?: StackDefaults;
  layers: LayerSpec[];
}

export function surfaceOf(doc: AssetDoc): SurfaceSpec {
  const s = (doc.surface ?? {}) as unknown as Partial<SurfaceSpec>;
  return { ...s, layers: (s.layers ?? []).map((l) => ({ ...l })) };
}

const ID = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/;

/** Checks the statements' shape (names are checked when evaluated). */
export function checkSurface(s: SurfaceSpec): void {
  const ids = new Set<string>();
  for (const l of s.layers) {
    if (!ID.test(l.id ?? ""))
      throw new DocError(
        `surface layer id "${l.id}" must be a letter, then letters, digits, _ or - (at most 48)`,
        l.id,
      );
    if (ids.has(l.id))
      throw new DocError(
        `surface layer "${l.id}" is there twice; ids are unique`,
        l.id,
      );
    ids.add(l.id);
    if (!LAYER_KINDS.includes(l.kind))
      throw new DocError(
        `surface layer "${l.id}": kind "${l.kind}" is not one of ${LAYER_KINDS.join(", ")}`,
        l.id,
      );
  }
}

const save = (
  doc: AssetDoc,
  s: SurfaceSpec,
  text: string,
  ids: string[],
): EditResult => {
  checkSurface(s);
  const r = setSection(doc, "surface", s as unknown as JsonObject);
  return { doc: r.doc, change: { edit: "surface", ids, text } };
};

/** Sets the unwrap and bake statements (merged into what is there). */
export function setUnwrap(
  doc: AssetDoc,
  u: SurfaceSpec["unwrap"],
  b?: SurfaceSpec["bake"],
  defaults?: StackDefaults,
): EditResult {
  const s = surfaceOf(doc);
  if (u) s.unwrap = { ...s.unwrap, ...u };
  if (b) s.bake = { ...s.bake, ...b };
  if (defaults) s.defaults = { ...s.defaults, ...defaults };
  return save(doc, s, "surface: unwrap and bake set", ["unwrap"]);
}

/** Adds layers on top (or before the layer `before`). */
export function addLayers(
  doc: AssetDoc,
  layers: LayerSpec[],
  opts: { before?: string } = {},
): EditResult {
  const s = surfaceOf(doc);
  let at = s.layers.length;
  if (opts.before) {
    at = s.layers.findIndex((l) => l.id === opts.before);
    if (at < 0)
      throw new DocError(
        `no surface layer "${opts.before}" to add before; layers: ${s.layers.map((l) => l.id).join(", ")}`,
      );
  }
  s.layers.splice(at, 0, ...layers.map((l) => ({ ...l })));
  return save(
    doc,
    s,
    `surface: added ${layers.map((l) => l.id).join(", ")}`,
    layers.map((l) => l.id),
  );
}

/** Patches layers by id: keys merged, a key set to null removed. */
export function patchLayers(
  doc: AssetDoc,
  patches: { id: string; set: { [k: string]: Json } }[],
): EditResult {
  const s = surfaceOf(doc);
  for (const p of patches) {
    const l = s.layers.find((x) => x.id === p.id) as unknown as
      { [k: string]: Json } | undefined;
    if (!l)
      throw new DocError(
        `no surface layer "${p.id}"; layers: ${s.layers.map((x) => x.id).join(", ")}`,
        p.id,
      );
    for (const [k, v] of Object.entries(p.set)) {
      if (k === "id")
        throw new DocError(
          `surface layer "${p.id}": the id is not patched; remove and add it`,
          p.id,
        );
      if (v === null) delete l[k];
      else l[k] = v;
    }
  }
  return save(
    doc,
    s,
    `surface: patched ${patches.map((p) => p.id).join(", ")}`,
    patches.map((p) => p.id),
  );
}

export function removeLayers(doc: AssetDoc, ids: string[]): EditResult {
  const s = surfaceOf(doc);
  for (const id of ids)
    if (!s.layers.some((l) => l.id === id))
      throw new DocError(`no surface layer "${id}"`, id);
  s.layers = s.layers.filter((l) => !ids.includes(l.id));
  return save(doc, s, `surface: removed ${ids.join(", ")}`, ids);
}

export interface SurfaceResult {
  layout: UVLayout;
  bake: Bake;
  maps: Flattened;
  /** The reply: the most important fact first. */
  reply: string;
  ms: number;
}

const meshKey = (m: RegionMesh) =>
  createHash("sha1")
    .update(
      new Uint8Array(
        m.positions.buffer,
        m.positions.byteOffset,
        m.positions.byteLength,
      ),
    )
    .update(
      new Uint8Array(
        m.triangles.buffer,
        m.triangles.byteOffset,
        m.triangles.byteLength,
      ),
    )
    .update(
      new Uint8Array(m.region.buffer, m.region.byteOffset, m.region.byteLength),
    )
    .update(JSON.stringify(m.regions.map((r) => r.name)))
    .digest("hex");

/** Keeps the last unwrap and bake per asset, so a layer edit does not unwrap or bake again. */
export class SurfaceCache {
  layout?: { key: string; value: UVLayout };
  bake?: { key: string; value: Bake };
}

/**
 * Evaluates the document's surface on its rebuilt mesh. `ctx` adds landmarks (and the reference
 * picture origins); body owners and the reference set come from the document.
 */
export function evaluateSurface(
  doc: AssetDoc,
  mesh: RegionMesh,
  ctx: Omit<StackContext, "owners" | "refs"> = {},
  cache: SurfaceCache = new SurfaceCache(),
): SurfaceResult {
  const t0 = performance.now();
  const s = surfaceOf(doc);
  checkSurface(s);
  const owners = bodyOwners(doc.ops);
  const mk = meshKey(mesh);
  const uKey = `${mk}|${JSON.stringify(s.unwrap ?? {})}`;
  let layout: UVLayout;
  let unwrapped = false;
  if (cache.layout?.key === uKey) layout = cache.layout.value;
  else {
    layout = unwrap(mesh, { ...s.unwrap, owners });
    cache.layout = { key: uKey, value: layout };
    unwrapped = true;
  }
  const bKey = `${uKey}|${JSON.stringify(s.bake ?? {})}`;
  let baked: Bake;
  let didBake = false;
  if (cache.bake?.key === bKey) baked = cache.bake.value;
  else {
    baked = bake(mesh, layout, { ...s.bake, owners });
    cache.bake = { key: bKey, value: baked };
    didBake = true;
  }
  const refs = (doc.references ?? undefined) as unknown as
    RefSource | undefined;
  const maps = compose(
    mesh,
    layout,
    baked,
    s.layers,
    { ...ctx, owners, refs: refs ?? undefined },
    s.defaults,
  );
  const lines: string[] = [];
  if (maps.lost.length)
    lines.push(
      `surface: ${maps.lost.length} layer${maps.lost.length === 1 ? "" : "s"} LOST after the geometry change, kept in the document: ${maps.lost
        .map((l) => `${l.id} (${l.why})`)
        .join("; ")}. Fix the names with patchLayers or remove them`,
    );
  lines.push(
    `surface: ${maps.applied.length} of ${s.layers.length} layers on ${layout.size} x ${layout.size} texels at ${Math.round(layout.density)} texels/m (${layout.stats.charts} charts)`,
  );
  lines.push(unwrapped ? unwrapLine(layout) : "unwrap: cached");
  lines.push(didBake ? bakeLine(baked) : "bake: cached");
  lines.push(stackLine(maps));
  return {
    layout,
    bake: baked,
    maps,
    reply: lines.join("\n"),
    ms: performance.now() - t0,
  };
}
