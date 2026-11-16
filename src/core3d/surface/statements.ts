// Surface statements in the asset document (`doc.surface`, the open section kept for it):
//
//   { unwrap: { density?, size?, margin?, angle?, regions? },
//     bake:   { occlusion?, curvature?, pad? },
//     defaults: { colour?, roughness?, metallic? },
//     materials: { <name>: { from?, colour?, roughness?, metallic?, emissive?, glass?, ... } },
//     assign: [ { id?, material, region? | face? | body? | kind? | role? | name? } ],
//     layers: [ { id, kind: "fill" | "paint" | "stamp" | "mask", ... } ],
//     guides: [ { id, picture, camera?, strength?, export? } ],
//     detail: { features: ["<op>" | "<op>.<key>"], cage_mm?, occlusion?, keep? },
//     shading: { crease_deg?, default?, material_seams?, groups? } }   (look/shading.ts)
//
// With `detail`, the plain build is `plainDoc(doc, detail.features).doc`; evaluating the plain mesh
// with `{ high: detailedMesh }` bakes the detail onto it, and `baked` layers lay it in the stack.
//
// A guide is a reference picture projected through its camera onto the texels it sees; sheets show
// it over the base colour at its strength. It is never in the exported maps unless `export: true`.
//
// Materials go under the layers, in the order assigned (a later one wins where both apply).
//
// Evaluated after the geometry, like the other kinds: the mesh comes from the rebuild, names are
// matched again each time, so a layer whose region, face, body, landmark or outline is gone is
// skipped and named in the reply (it stays in the document and comes back with its region).
// Unwrap and bake are cached by the mesh and their own statements.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readImage } from "../../base/image.js";
import { decalLines } from "./decal.ts";
import type { AssetDoc, EditResult, Json, JsonObject } from "../doc/types.ts";
import { DocError } from "../doc/types.ts";
import { setSection } from "../doc/edit.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { RefSource } from "../ref/placed.ts";
import { bake, bakeLine } from "./bake.ts";
import type { Bake, BakeOptions } from "./bake.ts";
import {
  compose,
  LAYER_KINDS,
  materialsText,
  pictureOrigin,
  stackLine,
} from "./layers.ts";
import { bakeDetail } from "./detail.ts";
import type { DetailBake } from "./detail.ts";
import { plainDoc } from "./detail-doc.ts";
import type { DetailSpec } from "./detail-doc.ts";
import { formsOf, listSurface } from "./listing.ts";
import type { ListOptions } from "./listing.ts";
import type { Form } from "./select.ts";
import { readStore, surfaceStoreDir, trimStore, writeStore } from "./store.ts";
import { stripLine, stripOwners } from "./strips.ts";
import type { StripOwners } from "./strips.ts";
import { topology } from "./topology.ts";
import path from "node:path";
import {
  balanceGuide,
  fitLight,
  matchExposure,
  mergeReadings,
  paletteAssignments,
  projectGuide,
  readingsTable,
  samplePalette,
  withGuide,
} from "./guide.ts";
import type {
  Balance,
  Guide,
  Neutral,
  PaletteRow,
  PictureCamera,
} from "./guide.ts";
import { referencesOf } from "../ref/placed.ts";
import { materialOf } from "./materials.ts";
import type { Assignment, MaterialSpec } from "./materials.ts";
import type {
  Flattened,
  LayerSpec,
  StackContext,
  StackDefaults,
} from "./layers.ts";
import { bodyOwners, opKinds, resolve } from "./select.ts";
import { cornerTangents } from "./normalmap.ts";
import { shadingNormals } from "../look/shading.ts";
import type { ShadingSpec, StatedShading } from "../look/shading.ts";
import { unwrap, unwrapLine } from "./unwrap.ts";
import type { UnwrapOptions, UVLayout } from "./unwrap.ts";

export interface SurfaceSpec {
  unwrap?: Omit<UnwrapOptions, "owners">;
  bake?: Omit<BakeOptions, "owners">;
  defaults?: StackDefaults;
  materials?: Record<string, MaterialSpec>;
  assign?: Assignment[];
  layers: LayerSpec[];
  guides?: GuideSpec[];
  /** The look's light the sheets take (values.ts writes it from a look picture). */
  look?: Record<string, unknown>;
  /** What is detail: built in the detailed mesh, dropped from the plain one, baked onto it (`detail-doc.ts`). */
  detail?: DetailSpec;
  /** Smooth or flat shading by body or face group (`look/shading.ts`); flat facets when absent. */
  shading?: ShadingSpec;
}

/**
 * States what is detail (merged into what is there): `features` names statements or
 * "<statement>.<key>" details; `plainDoc(doc, features)` gives the plain build's document.
 */
export function setDetail(doc: AssetDoc, d: Partial<DetailSpec>): EditResult {
  const s = surfaceOf(doc);
  const next = { ...s.detail, ...d } as DetailSpec;
  // checks the names now (throws with the statements there)
  plainDoc(doc, next.features);
  s.detail = next;
  return save(doc, s, `surface: detail ${next.features.join(", ")}`, [
    "detail",
  ]);
}

export interface GuideSpec {
  id: string;
  /** A picture of the reference set, by name, or a picture file's path. */
  picture: string;
  /** Where it was taken from; found for a reference picture with a plain view and a scale. */
  camera?: PictureCamera;
  /** 0 to 1: how strongly sheets show it over the base colour (default 0.5). */
  strength?: number;
  /** Also into the exported base colour (default false: sheets only). */
  export?: boolean;
  /** Faces turned further than this from the camera are left out, degrees (default 70). */
  grazing?: number;
  /** What in this picture is neutral grey (its white balance); default: the tool proposes the picture's border. "none": no balance. */
  neutral?: Neutral | "none";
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

/**
 * Assigns materials: each entry a material (a starting material's name, a named material of the
 * asset, or numbers, optionally `from` a name) on what its selector or query names. An entry whose
 * id is already there replaces it; the others go after (on top of) the earlier ones.
 */
export function assign(
  doc: AssetDoc,
  entries: Assignment[],
  named?: Record<string, MaterialSpec>,
): EditResult {
  const s = surfaceOf(doc);
  if (named) s.materials = { ...s.materials, ...named };
  const list = (s.assign ?? []).map((a) => ({ ...a }));
  entries.forEach((e, k) => {
    // the material must make sense now (names are checked when evaluated)
    try {
      materialOf(e.material, s.materials ?? {});
    } catch (err) {
      throw new DocError(
        `assign entry ${k + 1}: ${(err as Error).message}`,
        e.id,
      );
    }
    const id = e.id ?? `m${list.length + 1}`;
    if (!ID.test(id))
      throw new DocError(
        `assign id "${id}" must be a letter, then letters, digits, _ or - (at most 48)`,
        id,
      );
    const at = list.findIndex((a) => a.id === id);
    if (at >= 0) list[at] = { ...e, id };
    else list.push({ ...e, id });
  });
  s.assign = list;
  return save(
    doc,
    s,
    `surface: assigned ${entries.map((e) => (typeof e.material === "string" ? e.material : "material")).join(", ")}`,
    list.slice(-entries.length).map((a) => a.id!),
  );
}

/** Removes assignments by id. */
export function unassign(doc: AssetDoc, ids: string[]): EditResult {
  const s = surfaceOf(doc);
  for (const id of ids)
    if (!(s.assign ?? []).some((a) => a.id === id))
      throw new DocError(
        `no assignment "${id}"; assignments: ${(s.assign ?? []).map((a) => a.id).join(", ") || "none"}`,
        id,
      );
  s.assign = (s.assign ?? []).filter((a) => !ids.includes(a.id!));
  return save(doc, s, `surface: unassigned ${ids.join(", ")}`, ids);
}

/** Assigns a palette table from the pictures, whole or edited: one material per row, by body (or region). */
export function assignPalette(
  doc: AssetDoc,
  rows: Pick<PaletteRow, "name" | "colour" | "roughness" | "metallic">[],
  by: "body" | "region" = "body",
): EditResult {
  return assign(doc, paletteAssignments(rows, by));
}

/** Adds guides, or replaces those with the same id. */
export function guide(doc: AssetDoc, entries: GuideSpec[]): EditResult {
  const s = surfaceOf(doc);
  const list = (s.guides ?? []).map((g) => ({ ...g }));
  for (const e of entries) {
    if (!ID.test(e.id ?? ""))
      throw new DocError(
        `guide id "${e.id}" must be a letter, then letters, digits, _ or - (at most 48)`,
        e.id,
      );
    const st = e.strength ?? 0.5;
    if (!(st >= 0 && st <= 1))
      throw new DocError(
        `guide "${e.id}": strength ${st} must be 0 to 1`,
        e.id,
      );
    const at = list.findIndex((g) => g.id === e.id);
    if (at >= 0) list[at] = { ...e };
    else list.push({ ...e });
  }
  s.guides = list;
  return save(
    doc,
    s,
    `surface: guides ${entries.map((e) => e.id).join(", ")} (${entries.some((e) => e.export) ? "one or more exported" : "sheets only"})`,
    entries.map((e) => e.id),
  );
}

/** Removes guides by id. */
export function unguide(doc: AssetDoc, ids: string[]): EditResult {
  const s = surfaceOf(doc);
  for (const id of ids)
    if (!(s.guides ?? []).some((g) => g.id === id))
      throw new DocError(
        `no guide "${id}"; guides: ${(s.guides ?? []).map((g) => g.id).join(", ") || "none"}`,
        id,
      );
  s.guides = (s.guides ?? []).filter((g) => !ids.includes(g.id));
  return save(doc, s, `surface: removed guides ${ids.join(", ")}`, ids);
}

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
  /** The guides, projected; empty without guides. */
  guides: Guide[];
  /** The guides' ids, in the same order. */
  guideIds: string[];
  /** The base colour sheets show: the maps' own with the guides over it at their strengths. */
  sheetColor: Uint8ClampedArray;
  /** The reply: the most important fact first. */
  reply: string;
  /** Body owners used (finish strips between bodies given to a neighbour body). */
  owners: Map<string, string>;
  /** The stated shading (`surface.shading`): corner normals and tangents the maps were baked in; absent when flat. */
  shading?: StatedShading;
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

/**
 * Keeps the last unwrap and bake per asset, so a layer edit does not unwrap or bake again. With
 * `disk` (true: `<home>/cache/surface`, home from AGENT_ART_HOME, else ~/.agent-art; or a folder)
 * they are also stored on disk, keyed by the mesh, the body owners and their own statements, so
 * the next process reuses them. Off unless asked.
 */
export class SurfaceCache {
  layout?: { key: string; value: UVLayout };
  bake?: { key: string; value: Bake };
  /** Region centres of the last evaluated mesh: a lost name is answered with what lies there now. */
  places?: Map<string, [number, number, number]>;
  guides?: Map<string, Guide>;
  /** Strip owners and forms of the last mesh (by mesh and recipe). */
  parts?: { key: string; strips: StripOwners; forms: Map<string, Form> };
  /** The disk folder, when stored on disk. */
  disk?: string;
  constructor(opts: { disk?: boolean | string } = {}) {
    if (opts.disk)
      this.disk = opts.disk === true ? surfaceStoreDir() : opts.disk;
  }
}

const sha = (s: string) => createHash("sha1").update(s).digest("hex");

/** Body owners (strips between bodies given to a neighbour) and part forms, cached per mesh and recipe. */
export function surfaceParts(
  doc: AssetDoc,
  mesh: RegionMesh,
  cache: SurfaceCache = new SurfaceCache(),
  mk = meshKey(mesh),
): { strips: StripOwners; forms: Map<string, Form>; key: string } {
  const key = sha(
    `${mk}|${JSON.stringify(doc.ops.map((o) => [o.id, o.kind, o.stage, o.inputs, (o.params as { face?: unknown } | undefined)?.face ?? null]))}`,
  );
  if (cache.parts?.key === key) return cache.parts;
  const topo = topology(mesh);
  const strips = stripOwners(mesh, doc.ops, topo);
  const forms = formsOf(mesh, doc.ops, topo);
  cache.parts = { key, strips, forms };
  return cache.parts;
}

/**
 * One listing: bodies, parts (operations, with kind and form) or regions, with counts and sizes,
 * filtered by the statements' own selector. Short by default (20 lines).
 */
export function surfaceList(
  doc: AssetDoc,
  mesh: RegionMesh,
  opts: ListOptions = {},
  cache: SurfaceCache = new SurfaceCache(),
): ReturnType<typeof listSurface> {
  const { strips, forms } = surfaceParts(doc, mesh, cache);
  return listSurface(
    mesh,
    { owners: strips.owners, kinds: opKinds(doc.ops), forms },
    opts,
  );
}

/** Centre of every region name, metres. */
export function regionPlaces(
  m: RegionMesh,
): Map<string, [number, number, number]> {
  const acc = m.regions.map(() => [0, 0, 0, 0]);
  for (let t = 0; t < m.triangles.length / 3; t++) {
    const a = acc[m.region[t]];
    for (let k = 0; k < 3; k++)
      for (let q = 0; q < 3; q++)
        a[q] += m.positions[m.triangles[t * 3 + k] * 3 + q];
    a[3] += 3;
  }
  const out = new Map<string, [number, number, number]>();
  m.regions.forEach((r, i) => {
    const a = acc[i];
    if (a[3]) out.set(r.name, [a[0] / a[3], a[1] / a[3], a[2] / a[3]]);
  });
  return out;
}

/**
 * Evaluates the document's surface on its rebuilt mesh. `ctx` adds landmarks (and the reference
 * picture origins); body owners and the reference set come from the document.
 */
export function evaluateSurface(
  doc: AssetDoc,
  mesh: RegionMesh,
  ctx: Omit<StackContext, "owners" | "refs" | "detail"> & {
    /** The detailed build's mesh: baked onto `mesh` (the plain build) as `surface.detail` states. */
    high?: RegionMesh;
    /** Body owners of the detailed build (default those of `mesh`). */
    highOwners?: Map<string, string>;
  } = {},
  cache: SurfaceCache = new SurfaceCache(),
): SurfaceResult {
  const t0 = performance.now();
  const s = surfaceOf(doc);
  checkSurface(s);
  const mk = meshKey(mesh);
  const parts = surfaceParts(doc, mesh, cache, mk);
  const owners = parts.strips.owners;
  // keys: the mesh, the recipe's owners (strips given included) and the statements that make it
  const uKey = `${parts.key}|${JSON.stringify(s.unwrap ?? {})}`;
  const store = (kind: string, key: string) =>
    cache.disk ? path.join(cache.disk, `${kind}-${sha(key)}.bin`) : null;
  const diskLines: string[] = [];
  const secs = (t: number) =>
    `${((performance.now() - t) / 1000).toFixed(1)} s`;
  let layout: UVLayout;
  let unwrapped: "memory" | "disk" | "new" = "memory";
  const uFile = store("unwrap", uKey);
  if (cache.layout?.key === uKey) layout = cache.layout.value;
  else {
    const t = performance.now();
    const got = uFile ? readStore<UVLayout>(uFile) : null;
    if (got) {
      layout = got;
      unwrapped = "disk";
      diskLines.push(`unwrap read ${secs(t)}`);
    } else {
      layout = unwrap(mesh, { ...s.unwrap, owners });
      unwrapped = "new";
      if (uFile) {
        const t2 = performance.now();
        const n = writeStore(uFile, layout);
        diskLines.push(
          `unwrap stored (${(n / 1e6).toFixed(0)} MB, ${secs(t2)})`,
        );
      }
    }
    cache.layout = { key: uKey, value: layout };
  }
  // stated shading: the corner normals and tangents every map below is baked in
  let stated: StatedShading | undefined;
  if (s.shading) {
    const sctx = { owners, kinds: opKinds(doc.ops), forms: parts.forms };
    let materials: Int32Array | undefined;
    if (s.shading.material_seams === "hard") {
      const names = mesh.regions.map((r) => r.name);
      materials = new Int32Array(names.length).fill(-1);
      (s.assign ?? []).forEach((a, k) => {
        const { material: _m, id: _id, ...sel } = a;
        const any = Object.keys(sel).length > 0;
        const set = any
          ? resolve(names, sel, sctx).regions
          : new Set(names.map((_, i) => i));
        for (const r of set) materials![r] = k;
      });
    }
    stated = shadingNormals(mesh, s.shading, { ...sctx, materials });
    stated.tangents = cornerTangents(mesh, layout, stated.normals);
  }
  const bKey = `${uKey}|${JSON.stringify(s.bake ?? {})}${stated ? `|shading ${stated.key}` : ""}`;
  const bFile = store("bake", bKey);
  let baked: Bake;
  let didBake: "memory" | "disk" | "new" = "memory";
  if (cache.bake?.key === bKey) baked = cache.bake.value;
  else {
    const t = performance.now();
    const got = bFile ? readStore<Bake>(bFile) : null;
    if (got) {
      baked = got;
      didBake = "disk";
      diskLines.push(`bake read ${secs(t)}`);
    } else {
      baked = bake(mesh, layout, {
        ...s.bake,
        owners,
        ...(stated
          ? {
              normals: stated.normals,
              tangents: stated.tangents,
              shading: stated.key,
            }
          : {}),
      });
      didBake = "new";
      if (bFile) {
        const t2 = performance.now();
        const n = writeStore(bFile, baked);
        diskLines.push(`bake stored (${(n / 1e6).toFixed(0)} MB, ${secs(t2)})`);
      }
    }
    cache.bake = { key: bKey, value: baked };
  }
  if (cache.disk && (unwrapped === "new" || didBake === "new"))
    trimStore(cache.disk, undefined, bFile ?? undefined);
  const refs = (doc.references ?? undefined) as unknown as
    RefSource | undefined;
  // the guides' cameras and pictures, for decals placed through a picture or cut from one
  const cameras: Record<string, PictureCamera> = {};
  for (const g of s.guides ?? [])
    try {
      cameras[g.id] = guidePicture(g, refs, ctx.origin_px).camera;
    } catch {
      // a guide without a camera is reported where it is projected
    }
  const pictures = (id: string) => {
    const g = (s.guides ?? []).find((x) => x.id === id);
    if (!g) return null;
    const { file } = guidePicture(g, refs, ctx.origin_px);
    if (!existsSync(file)) return null;
    const image = readImage(new Uint8Array(readFileSync(file)));
    let gains: [number, number, number] | undefined;
    const n = g.neutral;
    if (n !== "none" && !(n && (n.body || n.region))) {
      const fake = { image, weight: new Float32Array(0) } as unknown as Guide;
      gains = balanceGuide(fake, baked, n || undefined)?.gains;
    }
    return { ...image, gains };
  };
  // the detailed build baked onto this layout (cached by both meshes, the layout and the options)
  let detail: DetailBake | undefined;
  if (ctx.high) {
    const d = s.detail ?? { features: [] };
    detail = bakeDetail(mesh, ctx.high, {
      layout,
      cage_mm: d.cage_mm,
      occlusion: d.occlusion,
      keep: d.keep,
      owners,
      highOwners: ctx.highOwners,
      store: cache.disk,
      ...(stated ? { normals: stated.normals, tangents: stated.tangents } : {}),
    });
  }
  const { high: _high, highOwners: _ho, ...stackCtx } = ctx;
  const maps = compose(
    mesh,
    layout,
    baked,
    s.layers,
    {
      ...stackCtx,
      detail,
      owners,
      kinds: opKinds(doc.ops),
      forms: parts.forms,
      places: ctx.places ?? cache.places,
      refs: refs ?? undefined,
      cameras,
      pictures,
    },
    s.defaults,
    { named: s.materials, assign: s.assign },
  );
  cache.places = regionPlaces(mesh);
  // guides: projected once per bake and statement, shown on sheets, exported only when asked
  const guides: Guide[] = [];
  const guideLines: string[] = [];
  let sheetColor = maps.baseColor;
  if (maps.sheetOverlay) {
    // picture decals that are not exported: shown on sheets only
    sheetColor = sheetColor.slice();
    const o = maps.sheetOverlay;
    for (let i = 0; i < o.length; i += 4) {
      const a = o[i + 3] / 255;
      if (!a) continue;
      for (let c = 0; c < 3; c++)
        sheetColor[i + c] = sheetColor[i + c] * (1 - a) + o[i + c] * a;
    }
  }
  const gcache = (cache.guides ??= new Map());
  const ids = new Set<string>();
  for (const g of s.guides ?? []) {
    if (!ID.test(g.id ?? "") || ids.has(g.id))
      throw new DocError(
        `surface guide id "${g.id}" must be unique: a letter, then letters, digits, _ or -`,
        g.id,
      );
    ids.add(g.id);
    const st = g.strength ?? 0.5;
    if (!(st >= 0 && st <= 1))
      throw new DocError(
        `surface guide "${g.id}": strength ${st} must be 0 to 1`,
        g.id,
      );
    const gk = `${bKey}|${JSON.stringify(g)}`;
    let gd = gcache.get(gk);
    if (!gd) {
      const { file, camera } = guidePicture(g, refs, ctx.origin_px);
      gd = projectGuide(mesh, baked, file, camera, { grazing: g.grazing });
      gcache.set(gk, gd);
    }
    guides.push(gd);
    sheetColor = withGuide(sheetColor, [gd], st);
    if (g.export) maps.baseColor = withGuide(maps.baseColor, [gd], st);
    guideLines.push(
      `${g.id} (${gd.seen} texels seen, ${gd.hidden} hidden behind parts, strength ${st}, ${g.export ? "EXPORTED into the base colour" : "sheets only"})`,
    );
  }
  if (gcache.size > 8)
    for (const k of [...gcache.keys()].slice(0, gcache.size - 8))
      gcache.delete(k);
  const lines: string[] = [];
  if (maps.lost.length)
    lines.push(
      `surface: ${maps.lost.length} layer${maps.lost.length === 1 ? "" : "s"} LOST after the geometry change, kept in the document: ${maps.lost
        .map((l) => `${l.id} (${l.why})`)
        .join("; ")}. Fix the names with patchLayers or assign, or remove them`,
    );
  lines.push(
    `surface: ${maps.materials.length} materials, ${maps.applied.length} of ${s.layers.length} layers on ${layout.size} x ${layout.size} texels at ${Math.round(layout.density)} texels/m (${layout.stats.charts} charts)`,
  );
  const reused = [
    unwrapped === "disk" ? "unwrap" : "",
    didBake === "disk" ? "bake" : "",
  ].filter(Boolean);
  if (cache.disk && diskLines.length)
    lines.push(
      `cache: ${reused.length ? `REUSED ${reused.join(" and ")} from disk` : "nothing on disk for this mesh and these statements"}; ${diskLines.join(", ")} (${cache.disk})`,
    );
  const sl = stripLine(parts.strips);
  if (sl) lines.push(sl);
  lines.push(
    unwrapped === "new"
      ? unwrapLine(layout)
      : `unwrap: cached${unwrapped === "disk" ? " (disk)" : ""}`,
  );
  lines.push(
    didBake === "new"
      ? bakeLine(baked)
      : `bake: cached${didBake === "disk" ? " (disk)" : ""}`,
  );
  if (detail)
    lines.push(
      detail.from === "new"
        ? detail.text
        : `bake detail: cached (${detail.from}); ${detail.text.split("\n")[0].replace(/^bake detail: /, "")}`,
    );
  lines.push(materialsText(maps));
  lines.push(stackLine(maps));
  lines.push(...decalLines(maps.decals));
  lines.push(...maps.effects);
  if (guideLines.length) lines.push(`guides: ${guideLines.join("; ")}`);
  if (stated)
    lines.push(
      `${stated.text}; the bake, the normal map and the occlusion follow these normals (pass SurfaceResult.shading to texturedMesh and writeGlb)`,
    );
  return {
    layout,
    bake: baked,
    maps,
    guides,
    guideIds: [...ids],
    sheetColor,
    reply: lines.join("\n"),
    owners,
    ...(stated ? { shading: stated } : {}),
    ms: performance.now() - t0,
  };
}

/**
 * What the guides say: the pictures' key light (direction toward it and the ambient share) and a
 * palette per body (or region) with the light taken out, as rows and as the reply table.
 */
export function readGuides(
  r: SurfaceResult,
  doc: AssetDoc,
  mesh: RegionMesh,
  by: "body" | "region" = "body",
  opts: {
    /** Colours darker than this (sRGB brightness 0..1, default 0.1) are flagged "dark: check by eye". */
    floor?: number;
  } = {},
): {
  /** The light of the picture that explains most; `lights` has every picture's. */
  light?: ReturnType<typeof fitLight>;
  lights: Record<string, ReturnType<typeof fitLight> | undefined>;
  balances: Record<string, Balance | null>;
  rows: PaletteRow[];
  text: string;
} {
  if (!r.guides.length)
    throw new DocError(
      "no guides: add one with guide({ id, picture, camera? }) first",
    );
  const owners = r.owners ?? bodyOwners(doc.ops);
  const specs = surfaceOf(doc).guides ?? [];
  const floor = opts.floor ?? 0.1;
  // every picture on its own: its white balance, its light, its palette; never pooled
  const lights: Record<string, ReturnType<typeof fitLight> | undefined> = {};
  const balances: Record<string, Balance | null> = {};
  const per: { picture: string; rows: PaletteRow[] }[] = [];
  const head: string[] = [];
  r.guides.forEach((g, k) => {
    const id = r.guideIds?.[k] ?? `g${k + 1}`;
    const spec = specs.find((s) => s.id === id);
    let bal: Balance | null = null;
    let balText: string;
    if (spec?.neutral === "none") balText = "no white balance (neutral: none)";
    else {
      try {
        bal = balanceGuide(g, r.bake, spec?.neutral, owners);
        balText = bal
          ? `neutral ${bal.proposed ? "PROPOSED" : "stated"}: ${bal.from}, seen as #${bal.seen.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}; cast removed: ${bal.cast} (gains R ${bal.gains[0].toFixed(2)} G ${bal.gains[1].toFixed(2)} B ${bal.gains[2].toFixed(2)})`
          : "no neutral: the border is coloured; state one with neutral: { box_px | body | region }";
      } catch (e) {
        balText = `no white balance (${(e as Error).message})`;
      }
    }
    balances[id] = bal;
    let light: ReturnType<typeof fitLight> | undefined;
    let lightText: string;
    try {
      light = fitLight(r.bake, [g], owners, mesh);
      lightText = `key toward [${light.key.map((v) => v.toFixed(2)).join(", ")}] (world), ambient ${light.ambient}, explains ${Math.round(light.explained * 100)} % over ${light.texels} texels`;
      if (light.explained < 0.2) {
        // a light that explains little would only add its error: colours are read as seen
        lightText += "; too little to take out: colours read as seen";
      }
    } catch (e) {
      lightText = `light not fitted (${(e as Error).message}); colours read as seen`;
    }
    lights[id] = light;
    per.push({
      picture: id,
      rows: samplePalette(r.bake, [g], {
        owners,
        by,
        light: light && light.explained >= 0.2 ? light : undefined,
        mesh,
        balance: bal?.gains,
      }),
    });
    head.push(`picture ${id}: ${balText}; ${lightText}`);
  });
  // exposure: to the picture whose neutral has a stated value, else the one under the most neutral
  // light (the smallest cast removed)
  const castOf = (id: string) => {
    const b = balances[id];
    return b ? Math.max(...b.gains.map((v) => Math.abs(Math.log(v)))) : 9;
  };
  const valued =
    specs.find((s) => typeof s.neutral === "object" && s.neutral.value)?.id ??
    [...per].sort((a, b) => castOf(a.picture) - castOf(b.picture))[0].picture;
  head.push(...matchExposure(per, valued));
  const rows = mergeReadings(per, floor);
  const light = Object.values(lights)
    .filter((l): l is NonNullable<typeof l> => !!l)
    .sort((a, b) => b.explained - a.explained)[0];
  return {
    light,
    lights,
    balances,
    rows,
    text: `${head.join("\n")}\n${readingsTable(rows, floor)}`,
  };
}

/** A guide's picture file and camera: a reference picture by name (plain view with a scale), or a path with its camera. */
function guidePicture(
  g: GuideSpec,
  refs: RefSource | undefined,
  origins: StackContext["origin_px"],
): { file: string; camera: PictureCamera } {
  const pic = refs
    ? referencesOf(refs).pictures.find((p) => p.name === g.picture)
    : undefined;
  if (!pic) {
    if (!g.camera)
      throw new DocError(
        `surface guide "${g.id}": "${g.picture}" is not a reference picture; a picture file needs camera ({ basis } or { view, mpp, origin_px })`,
        g.id,
      );
    return { file: g.picture, camera: g.camera };
  }
  if (g.camera) return { file: pic.file, camera: g.camera };
  if (pic.crop || (pic.turned && (pic.turned.rotate || pic.turned.flip)))
    throw new DocError(
      `surface guide "${g.id}": picture "${pic.name}" was cropped or turned when opened; give camera in the file's pixels`,
      g.id,
    );
  const plain = ["front", "back", "left", "right", "top", "bottom"];
  if (!plain.includes(pic.view) || !pic.scale)
    throw new DocError(
      `surface guide "${g.id}": picture "${pic.name}" is not a plain view with a scale; give camera ({ basis: { P, r, u, f, F, cx, cy } })`,
      g.id,
    );
  const origin = pictureOrigin(
    pic as {
      name: string;
      size_px: [number, number];
      origin_px?: [number, number];
    },
    origins,
    `surface guide "${g.id}"`,
  );
  return {
    file: pic.file,
    camera: {
      view: pic.view as "front",
      mpp: pic.scale.metres_per_px,
      origin_px: origin,
      mirrored: pic.mirrored,
    },
  };
}
