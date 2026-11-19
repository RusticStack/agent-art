// glTF 2 binary (.glb) out of the 3D toolset, and back in: the export service's file format.
//
// `writeGlb` takes what a build and its surface pass give (the plain mesh, its unwrap, the
// flattened maps, the body owners; one such set or several, each its own maps) and writes one
// textured file: a primitive per material kind that needs its own (opaque, glass with alpha blend,
// emissive), PNG maps (base colour, occlusion-roughness-metallic, normal, emissive) with LINEAR mip
// samplers, normals and the bake's own tangents. `readGlb` loads a file back, checks its structure
// and gives the same numbers, so a round trip can be compared fact for fact.
//
// Normals: flat facets by default (the faceted look). With the document's stated shading
// (`SurfaceResult.shading`, `look/shading.ts`) each corner carries its stated normal, smooth where
// the document says so, and its tangent from `cornerTangents`: the frame the bake drew the normal
// map in, so every viewer reads the map as baked (the file's TANGENT is used, MikkTSpace is not
// assumed). A map baked for other normals is named in a warning: rebake before export.
//
// Engines: the maps follow glTF 2.0 as written. Occlusion is the R channel of the ORM map (G
// roughness, B metal), the channel glTFast (every URP graph), UnityGLTF's PBRGraph and Godot read;
// it is never repacked for URP Lit's G. A clear coat is KHR_materials_clearcoat on the material of
// its triangles (opaque triangles get one material per coat). Checked against glTFast 6.9.1 on
// URP 17: the coat's factor and roughness are read, KHR_materials_emissive_strength is not (the
// reply says so), sRGB base and emissive, linear ORM and normal, no COLOR_0, no texture transform.
//
// Frame: metres; by default Y up, front +Z, left +X (the toolset's axes, glTF's own: nothing is
// turned). `axes` turns the asset so its front looks along a stated axis (a game's -Z forward, +Y
// up) and `origin` moves a stated point (or a named anchor: an empty, a node's pivot, a body's box
// centre) to the file's origin. Nodes by body or group sit at a stated pivot (default the centre of
// their box) with an axis and a motion in `extras`, so a drum turns and a bolt slides about the
// right place; empties are named points (a muzzle, an ejection port).

import { tilingUVs } from "./tiling.ts";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { parseColor } from "../../base/color.js";
import { readImage } from "../../base/image.js";
import { decodePNG, encodePNG } from "../../base/png.js";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Flattened } from "../surface/layers.ts";
import type { Colour, Material } from "../surface/materials.ts";
import { cornerTangents, tangentFrame, uvAxes } from "../surface/normalmap.ts";
import { cover } from "../surface/raster.ts";
import { bodyOf } from "../surface/select.ts";
import type { UVLayout } from "../surface/unwrap.ts";
import { vertexWeights, type WeightSpec } from "../surface/weights.ts";
import { encodeJPEG } from "./jpeg.ts";

type V3 = [number, number, number];

/** What a build and its surface pass give: `evaluateSurface`'s result with the plain mesh. */
export interface GlbInput {
  /** The mesh the surface ran on (the plain build), metres. */
  mesh: RegionMesh;
  /** Its unwrap (`SurfaceResult.layout`). */
  layout: UVLayout;
  /** The flattened maps (`SurfaceResult.maps`). */
  maps: Flattened;
  /** Body owners (`SurfaceResult.owners`): finish strips go with their body's node. */
  owners?: Map<string, string>;
  /**
   * The stated shading (`SurfaceResult.shading`): its corner normals and tangents are written.
   * Default: flat facet normals, as before.
   */
  shading?: { normals: Float32Array; tangents?: Float32Array; key?: string };
  /** The bake the maps came from (`SurfaceResult.bake`): checks that the maps were baked for these normals. */
  bake?: { shading?: string };
  /** The map set's name when several sets are written (default "a", "b", ...). */
  set?: string;
  /**
   * Morph targets (a frozen mesh's morphs): offsets in metres, 3 per mesh vertex, toolset frame.
   * Written as named glTF morph targets (`extras.targetNames`), weights 0. Every set that has
   * morphs must have the same names in the same order.
   */
  morphs?: { name: string; offsets: ArrayLike<number> }[];
  /** This set's opaque material name as stated (a bare slot name such as `planks`). */
  material?: string;
}

/** A point in the toolset's frame (metres), or a name: an empty, a node (its pivot) or a body (its box centre). */
export type GlbPoint = V3 | string;

export type GlbAxis = "+X" | "-X" | "+Y" | "-Y" | "+Z" | "-Z";

export interface GlbNodeGroup {
  name: string;
  bodies: string[];
  /** Where the node's origin sits, so it turns or slides about the right place (default its box centre). */
  pivot?: GlbPoint;
  /** The axis it turns about or slides along, in the toolset's frame (written turned, in `extras`). */
  axis?: V3;
  /** "turn" or "slide" (written in `extras`). */
  motion?: "turn" | "slide";
}

export interface GlbEmpty {
  name: string;
  at: GlbPoint;
  /** A direction for it (a muzzle's line of fire), toolset frame; written turned, in `extras`. */
  axis?: V3;
}

export interface GlbOptions {
  /** Asset name: the root node, the merged mesh and the material names (default "asset"). */
  name?: string;
  /**
   * "merged" (default): one node, one mesh. "bodies": a node per body, named by the body. Or
   * groups: `[{ name: "magazine", bodies: ["mag", "mag_lip"], pivot?, axis?, motion? }]`, each a
   * node; bodies in no group go to a node named after the asset.
   */
  nodes?: "merged" | "bodies" | GlbNodeGroup[];
  /** Named points written as empty nodes (no mesh) under the root. */
  empties?: GlbEmpty[];
  /** The point that becomes the file's origin (default the toolset's origin). */
  origin?: GlbPoint;
  /** Where the asset's front and up point in the file (default front +Z, up +Y: nothing turned). */
  axes?: { forward?: GlbAxis; up?: GlbAxis };
  /** Warn when the thinnest chart has fewer texels per mm than this (default 2, or the class's floor). */
  texelFloor?: number;
  /**
   * The asset's class sets the texel floor: "weapon" (default) 2 texels per mm, "prop" 0.25 (a texel
   * of 4 mm), "large_nature" 0.05 (20 mm: a giant trunk seen from metres away). `texelFloor` wins.
   */
  densityClass?: "weapon" | "prop" | "large_nature";
  /** Largest side of a glass's own map, texels (default 1024). */
  glassMap?: number;
  /** Also write the file here. */
  file?: string;
  /**
   * A weight per vertex for sway, written as the custom attribute `_SWAY` (one float per vertex,
   * 0 rooted to 1 free; the base colour is untouched, there is no COLOR_0): `{ from: [0, 0, 0],
   * radius: [0.1, 0.9] }` or `{ along: { axis: [0, 1, 0], from: 0, to: 3 } }` (surface/weights.ts).
   * `on`: only the map sets of these names or material slots carry it (default every set).
   * A three.js loader exposes it as `geometry.attributes._sway`. Read back by `readGlb`.
   */
  colour?: WeightSpec & { on?: string[] };
  /**
   * Map compression: `{ base: "jpeg", orm: "jpeg", quality: 85 }` (normal and emissive stay PNG unless
   * stated). Default every map PNG, as before.
   */
  maps?: {
    base?: "png" | "jpeg";
    orm?: "png" | "jpeg";
    normal?: "png" | "jpeg";
    emissive?: "png" | "jpeg";
    /** JPEG quality, 1 to 100 (default 85). */
    quality?: number;
  };
  /**
   * The opaque material's name, stated apart from the asset's (default the asset's name, as before).
   * With several map sets, a set's own `material` (GlbInput) names that set's material.
   */
  material?: string;
  /**
   * Tiling UVs in metres as a second UV set beside the atlas (TEXCOORD_1, or TEXCOORD_2 when a
   * glass has its own map), so a shared tiling material (a bark or wood slot whose maps repeat
   * every `metres`) can be laid on the body. With `lines` (centre lines, e.g. `craft.frames.<body>`)
   * u runs round each branch, a whole number of tiles round it (no seam), and v along it; without,
   * each face takes the box side it faces most (seams where the side changes). `texels` states the
   * shared material's map size, for the density said in the reply.
   */
  tiling?: {
    metres: number;
    lines?: { path: V3[]; radius?: number | number[] }[];
    texels?: number;
    /** Tiling UVs made by another tool (one pair per triangle corner, in metres / `metres`), with its words. */
    uvOf?: (m: RegionMesh) => { uv: Float32Array; words: string };
  };
  /** true: opaque materials double-sided (default: only when the mesh has one-sheet regions `:sheet.`). */
  doubleSided?: boolean;
  /**
   * A skeleton, skin weights and clips (rig/ `glbRig` builds this): written as joint nodes, a
   * skin with inverse bind matrices, JOINTS_0 and WEIGHTS_0, and rotation channels. Merged nodes,
   * nothing turned; with several map sets (a body and its wearables) the weights run over the
   * sets' mesh vertices in order and every set shares the one skin.
   */
  rig?: GlbRig;
}

/** A rig as plain data, in the toolset's frame. */
export interface GlbRig {
  /** In order, parents first: name, parent index (-1: a root), rest head and rest rotation (world, [x, y, z, w]). */
  bones: {
    name: string;
    parent: number;
    head: V3;
    rotation: [number, number, number, number];
  }[];
  /** Per vertex of the mesh: four bone indices (-1: none) and four shares. */
  joints: ArrayLike<number>;
  shares: ArrayLike<number>;
  /** Clips: key times (s) and per bone one local rotation per key; roots may move. */
  clips?: {
    name: string;
    times: number[];
    rotations: [number, number, number, number][][];
    rootMoves?: V3[][];
    /** Morph target weights over time (correctives driven by the clip): one row per time, one weight per target in the mesh's order. */
    morphWeights?: { times: number[]; values: number[][] };
  }[];
  /** Said as a warning (a body skinned in the toolset by a method a file cannot carry). */
  warning?: string;
}

export type MaterialKind = "opaque" | "glass" | "emissive";

export interface GlbFacts {
  bytes: number;
  triangles: number;
  vertices: number;
  materials: {
    name: string;
    kind: MaterialKind;
    triangles: number;
    /** Glass: the base colour's alpha (alpha blend). */
    alpha?: number;
    /** Glass: its tint as #rrggbb (sRGB). */
    tint?: string;
    transmission?: number;
    /** Emissive: KHR_materials_emissive_strength (1 when not written). */
    emissiveStrength?: number;
    /** Glass with its own map (an emissive mark on it stays lit): the map's size. */
    ownMap?: string;
    /** KHR_materials_clearcoat: the coat's factor (absent without a coat). */
    clearcoat?: number;
  }[];
  textures: { name: string; width: number; height: number; bytes: number }[];
  nodes: {
    name: string;
    triangles: number;
    /** World position of the node's origin (its pivot), metres in the file's frame. */
    translation: [number, number, number];
    axis?: [number, number, number];
    motion?: string;
    /** A named point without a mesh. */
    empty?: true;
  }[];
  /** Bounding box over every node, mm: min, max, size. */
  box_mm: { min: number[]; max: number[]; size: number[] };
  /** Edges used by one triangle only (positions within 1 micrometre are one point). */
  openEdges: number;
  /** Samplers as written: magnification and minification filter numbers. */
  samplers: { mag: number; min: number }[];
  hasTangents: boolean;
  /** The file's frame: where the asset's front, up and left point. */
  axes: { forward: string; up: string; left: string };
  /** "flat" facet normals or "stated" (the document's shading). */
  normals: "flat" | "stated";
  /** The stated origin, as given (absent: the toolset's origin). */
  origin?: string;
  /** Named morph targets with their largest offset, mm (absent: none). */
  morphs?: { name: string; largest_mm: number }[];
  /** The sway weight (`_SWAY`, or COLOR_0's red in older files): vertices carrying it and its range. */
  colour?: { vertices: number; min: number; max: number };
  /** A skinned file: joints, the largest bone count on one vertex, clip names. */
  rig?: { joints: number; influences: number; clips: string[] };
}

export interface GlbResult {
  glb: Uint8Array;
  facts: GlbFacts;
  warnings: string[];
  notes: string[];
  /** The reply: the most important fact first. */
  reply: string;
  ms: number;
}

/** The axes stated in every file and reply when nothing is turned. */
export const GLB_AXES =
  "metres; Y up, front +Z, left +X (the toolset's axes are glTF's own: nothing is turned)";

const LINEAR = 9729;
const LINEAR_MIPMAP_LINEAR = 9987;
const CLAMP = 33071;
const MAP_NAMES = {
  base: "base_colour",
  orm: "occlusion_roughness_metallic",
  normal: "normal",
  emissive: "emissive",
  glassBase: "glass_base_colour",
  glassEmissive: "glass_emissive",
} as const;
type MapKey = keyof typeof MAP_NAMES;

const AXIS: Record<GlbAxis, V3> = {
  "+X": [1, 0, 0],
  "-X": [-1, 0, 0],
  "+Y": [0, 1, 0],
  "-Y": [0, -1, 0],
  "+Z": [0, 0, 1],
  "-Z": [0, 0, -1],
};
const axisName = (v: number[]): string =>
  (Object.keys(AXIS) as GlbAxis[]).find(
    (k) =>
      AXIS[k][0] === Math.round(v[0]) &&
      AXIS[k][1] === Math.round(v[1]) &&
      AXIS[k][2] === Math.round(v[2]),
  ) ?? `[${v.join(", ")}]`;

/**
 * Kinds of material that are never metal, and the least roughness each has in life. A material
 * whose name says one of these and whose maps have metalness over 0.05 or roughness under this is
 * listed in the reply.
 */
export const KIND_FLOORS: Record<string, number> = {
  wood: 0.4,
  rubber: 0.6,
  cloth: 0.7,
  paint: 0.25,
  polymer: 0.3,
  rust: 0.55,
};
const KIND_WORDS: [RegExp, string][] = [
  [/wood|timber/, "wood"],
  [/rubber/, "rubber"],
  [/cloth|fabric|rag|canvas|strap_cloth/, "cloth"],
  [/paint/, "paint"],
  [/polymer|plastic|nylon/, "polymer"],
  [/rust/, "rust"],
];

const srgbToLinear = (c: number) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const linearToSrgb = (c: number) =>
  c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;

/** A material colour as sRGB 0..1. */
function rgb01(c: Colour): [number, number, number] {
  if (Array.isArray(c)) return [c[0], c[1], c[2]];
  const p = parseColor(c);
  return [p[0] / 255, p[1] / 255, p[2] / 255];
}
const hexOf = (c: number[]) =>
  `#${c
    .map((v) =>
      Math.round(Math.max(0, Math.min(1, v)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const mm1 = (v: number) => Math.round(v * 10000) / 10;
const fmtP = (p: number[]) => `[${p.map((v) => r4(v)).join(", ")}] m`;

/**
 * Glass alpha for alpha blend: 1 - 0.8 x transmission, so a viewer without the transmission
 * extension shows a pane as the studio draws it (0.28 for the preset's 0.9).
 */
export const glassAlpha = (transmission: number) =>
  r4(Math.max(0.05, Math.min(1, 1 - 0.8 * transmission)));

/** The key of stated normals (the same `shadingNormals` gives and a bake carries). */
export const normalsKey = (n: Float32Array) =>
  createHash("sha1")
    .update(new Uint8Array(n.buffer, n.byteOffset, n.byteLength))
    .digest("hex")
    .slice(0, 16);

type Prim = {
  set: number;
  kind: MaterialKind;
  /** Index into maps.materials for glass and emissive; -1 for opaque. */
  mat: number;
  /** Opaque: the clear coat its triangles share (`coatKey`), "" for none. */
  coat: string;
  tris: number[];
};

/** KHR_materials_clearcoat of a material; undefined when it has no coat. */
const clearcoatExt = (m: Material) =>
  m.clearcoat
    ? {
        clearcoatFactor: m.clearcoat.factor,
        // the look sheet's default coat roughness (look/materials.ts)
        clearcoatRoughnessFactor: m.clearcoat.roughness ?? 0.05,
      }
    : undefined;
const coatKey = (m: Material | undefined) => {
  const c = m && clearcoatExt(m);
  return c ? `${c.clearcoatFactor}/${c.clearcoatRoughnessFactor}` : "";
};

type SetData = {
  input: GlbInput;
  name: string;
  T: number;
  bodyOfTri: string[];
  skip: Uint8Array;
  /** Corner normals and tangents (9 and 12 per triangle), toolset frame. */
  cn: Float32Array;
  ct: Float32Array;
  stated: boolean;
  cov?: ReturnType<typeof cover>;
};

/** The rotation from the toolset's frame (front +Z, up +Y, left +X) to the stated one. */
function frameOf(axes: GlbOptions["axes"]) {
  const fN = axes?.forward ?? "+Z";
  const uN = axes?.up ?? "+Y";
  const F = AXIS[fN],
    U = AXIS[uN];
  if (!F || !U)
    throw new Error(
      `glb: axes take forward and up from +X, -X, +Y, -Y, +Z, -Z (got forward ${String(axes?.forward)}, up ${String(axes?.up)}); e.g. { forward: "-Z", up: "+Y" }`,
    );
  if (F[0] * U[0] + F[1] * U[1] + F[2] * U[2] !== 0)
    throw new Error(
      `glb: forward ${fN} and up ${uN} must be at right angles; e.g. { forward: "-Z", up: "+Y" }`,
    );
  // left = up x forward, so (left, up, front) stays right-handed: a turn, never a mirror
  const L: V3 = [
    U[1] * F[2] - U[2] * F[1],
    U[2] * F[0] - U[0] * F[2],
    U[0] * F[1] - U[1] * F[0],
  ];
  const identity = fN === "+Z" && uN === "+Y";
  const rot = (v: ArrayLike<number>, o = 0): V3 =>
    identity
      ? [v[o], v[o + 1], v[o + 2]]
      : [
          L[0] * v[o] + U[0] * v[o + 1] + F[0] * v[o + 2],
          L[1] * v[o] + U[1] * v[o + 1] + F[1] * v[o + 2],
          L[2] * v[o] + U[2] * v[o + 1] + F[2] * v[o + 2],
        ];
  return {
    forward: fN as string,
    up: uN as string,
    left: axisName(L),
    identity,
    rot,
  };
}

/** Morph target names of one node's sets; every set there must carry the same names (glTF: one target list per mesh). */
function morphNames(inputs: GlbInput[]): string[] {
  const lists = inputs.map((i) => (i.morphs ?? []).map((m) => m.name));
  const first = lists[0] ?? [];
  for (const l of lists)
    if (l.join("|") !== first.join("|"))
      throw new Error(
        `glb: the map sets of one node carry different morphs (${first.join(", ") || "none"} / ${l.join(", ") || "none"}); give every set the same morphs, or write them as separate nodes`,
      );
  inputs.forEach((i) =>
    (i.morphs ?? []).forEach((m) => {
      if (m.offsets.length !== i.mesh.positions.length)
        throw new Error(
          `glb: morph "${m.name}" has ${m.offsets.length} numbers; it needs 3 per mesh vertex (${i.mesh.positions.length})`,
        );
    }),
  );
  return first;
}

/** The facts of the written morphs: names and largest offset, mm. */
function morphFacts(inputs: GlbInput[]): Pick<GlbFacts, "morphs"> {
  const byName = new Map<string, number>();
  for (const i of inputs)
    for (const m of i.morphs ?? []) {
      let l = 0;
      for (let v = 0; v < m.offsets.length; v += 3)
        l = Math.max(
          l,
          Math.hypot(m.offsets[v], m.offsets[v + 1], m.offsets[v + 2]),
        );
      byName.set(m.name, Math.max(byName.get(m.name) ?? 0, l));
    }
  return byName.size
    ? {
        morphs: [...byName].map(([name, l]) => ({
          name,
          largest_mm: Math.round(l * 10000) / 10,
        })),
      }
    : {};
}

/** Writes the textured asset as a glTF 2 binary. Throws with the call that works on bad input. */
export function writeGlb(
  input: GlbInput | GlbInput[],
  opts: GlbOptions = {},
): GlbResult {
  const t0 = performance.now();
  const inputs = Array.isArray(input) ? input : [input];
  if (!inputs.length)
    throw new Error(
      "glb: no map set given; pass { mesh, layout, maps } (a SurfaceResult with its mesh) or a list of them",
    );
  const name = opts.name ?? "asset";
  const warnings: string[] = [];
  const notes: string[] = [];
  const multi = inputs.length > 1;
  const frame = frameOf(opts.axes);

  // ---- per set: bodies, normals, tangents
  const sets: SetData[] = inputs.map((inp, si) => {
    const { mesh, layout, maps } = inp;
    const setName = inp.set ?? String.fromCharCode(97 + si);
    const where = multi ? `map set "${setName}": ` : "";
    const T = mesh.triangles.length / 3;
    if (!(layout.uv.length === T * 6))
      throw new Error(
        `glb: ${where}the layout has ${layout.uv.length / 6} triangles of UVs, the mesh ${T}; unwrap this mesh (the plain build the surface ran on) and pass its SurfaceResult`,
      );
    if (maps.materialOfRegion.length !== mesh.regions.length)
      throw new Error(
        `glb: ${where}the maps were composed for ${maps.materialOfRegion.length} regions, the mesh has ${mesh.regions.length}; pass the mesh evaluateSurface ran on`,
      );
    const bodyOfRegion = mesh.regions.map((r) => bodyOf(r.name, inp.owners));
    const bodyOfTri = new Array<string>(T);
    for (let t = 0; t < T; t++) bodyOfTri[t] = bodyOfRegion[mesh.region[t]];
    const P = mesh.positions,
      TR = mesh.triangles;
    const axes = uvAxes(mesh, layout, layout.size);
    const skip = new Uint8Array(T);
    const noUv = new Map<string, number>();
    const triOfBody = new Map<string, number>();
    const cn = new Float32Array(T * 9);
    const ct = new Float32Array(T * 12);
    let degenerate = 0;
    const st = inp.shading;
    if (st && st.normals.length !== T * 9)
      throw new Error(
        `glb: ${where}the shading normals hold ${st.normals.length / 9} triangles, the mesh ${T}; pass the SurfaceResult.shading of this mesh`,
      );
    const stT = st
      ? (st.tangents ?? cornerTangents(mesh, layout, st.normals))
      : null;
    for (let t = 0; t < T; t++) {
      const a = TR[t * 3],
        b = TR[t * 3 + 1],
        c = TR[t * 3 + 2];
      const e1 = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]);
      const e2 = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
      const n = [
        e1[1] * e2[2] - e1[2] * e2[1],
        e1[2] * e2[0] - e1[0] * e2[2],
        e1[0] * e2[1] - e1[1] * e2[0],
      ];
      const l = Math.hypot(n[0], n[1], n[2]);
      const body = bodyOfTri[t];
      triOfBody.set(body, (triOfBody.get(body) ?? 0) + 1);
      if (!(l > 1e-14)) {
        skip[t] = 1;
        degenerate++;
        continue;
      }
      const A = axes.subarray(t * 9, t * 9 + 9);
      const hasUv = !(A[6] === 0 && A[8] === 0);
      if (!hasUv) noUv.set(body, (noUv.get(body) ?? 0) + 1);
      if (st && stT) {
        cn.set(st.normals.subarray(t * 9, t * 9 + 9), t * 9);
        ct.set(stT.subarray(t * 12, t * 12 + 12), t * 12);
        continue;
      }
      const nn = [n[0] / l, n[1] / l, n[2] / l];
      const fr = hasUv ? tangentFrame(A, nn) : null;
      let tg: number[];
      if (!fr) {
        // any direction at right angles to the normal keeps the file valid
        const o = Math.abs(nn[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        const d = o[0] * nn[0] + o[1] * nn[1] + o[2] * nn[2];
        const v = [0, 1, 2].map((k) => o[k] - d * nn[k]);
        const vl = Math.hypot(v[0], v[1], v[2]);
        tg = [v[0] / vl, v[1] / vl, v[2] / vl, 1];
      } else {
        const c3 = [
          nn[1] * fr.tg[2] - nn[2] * fr.tg[1],
          nn[2] * fr.tg[0] - nn[0] * fr.tg[2],
          nn[0] * fr.tg[1] - nn[1] * fr.tg[0],
        ];
        const w =
          c3[0] * fr.bt[0] + c3[1] * fr.bt[1] + c3[2] * fr.bt[2] >= 0 ? 1 : -1;
        tg = [fr.tg[0], fr.tg[1], fr.tg[2], w];
      }
      for (let k = 0; k < 3; k++) {
        cn.set(nn, t * 9 + k * 3);
        ct.set(tg, t * 12 + k * 4);
      }
    }
    if (degenerate)
      notes.push(
        `${where}${degenerate} triangles with no area left out (no facet normal)`,
      );
    for (const [body, n] of noUv) {
      const all = triOfBody.get(body) ?? n;
      warnings.push(
        n >= all
          ? `body "${body}" has no unwrap: its ${n} triangles have no area in the UV layout (they show one texel); unwrap the mesh with this body in it`
          : `body "${body}": ${n} of ${all} triangles have no area in the UV layout (they show one texel)`,
      );
    }
    // a map is drawn in the frame it was baked in: flat facets and stated normals do not mix
    const bakedFor = inp.bake?.shading;
    const key = st ? (st.key ?? normalsKey(st.normals)) : undefined;
    if (maps.normal) {
      if (st && inp.bake && bakedFor !== key)
        warnings.push(
          `${where}the normal map was baked for ${bakedFor ? "other stated normals" : "the faces' own normals"}, not the stated smooth normals written here: it would tilt the shading. Rebake: state surface.shading in the document, evaluate again and pass that SurfaceResult (its shading and bake)`,
        );
      else if (!st && bakedFor)
        warnings.push(
          `${where}the maps were baked for stated smooth normals, but flat facet normals are written: pass the SurfaceResult's shading (writeGlb({ ..., shading: r.shading }))`,
        );
      else if (st && !inp.bake)
        notes.push(
          `${where}stated normals written; pass the SurfaceResult's bake too, so the export can check the maps were baked for them`,
        );
    }
    return {
      input: inp,
      name: setName,
      T,
      bodyOfTri,
      skip,
      cn,
      ct,
      stated: !!st,
    };
  });
  if (multi) {
    const names = sets.map((s) => s.name);
    const dup = names.find((n, i) => names.indexOf(n) !== i);
    if (dup)
      throw new Error(
        `glb: two map sets are named "${dup}"; give each set its own name ({ ..., set: "b" })`,
      );
  }

  // ---- bodies and nodes
  const bodies: string[] = [];
  for (const s of sets)
    for (let t = 0; t < s.T; t++)
      if (!bodies.includes(s.bodyOfTri[t])) bodies.push(s.bodyOfTri[t]);
  const mode = opts.nodes ?? "merged";
  const nodeNames: string[] = [];
  const nodeOfBody = new Map<string, number>();
  const groupOf: (GlbNodeGroup | null)[] = [];
  if (mode === "merged") {
    nodeNames.push(name);
    groupOf.push(null);
    for (const b of bodies) nodeOfBody.set(b, 0);
  } else if (mode === "bodies") {
    for (const b of bodies) {
      nodeOfBody.set(b, nodeNames.length);
      nodeNames.push(b);
      groupOf.push(null);
    }
  } else {
    if (!Array.isArray(mode) || !mode.length)
      throw new Error(
        `glb: nodes is "merged", "bodies" or groups [{ name, bodies: [...], pivot?, axis?, motion? }]; bodies here: ${bodies.join(", ")}`,
      );
    for (const g of mode) {
      if (!g.name || !Array.isArray(g.bodies) || !g.bodies.length)
        throw new Error(
          `glb: a node group needs a name and bodies, e.g. { name: "bolt", bodies: ["${bodies[0]}"] }`,
        );
      if (nodeNames.includes(g.name))
        throw new Error(`glb: two node groups are named "${g.name}"`);
      if (g.motion !== undefined && g.motion !== "turn" && g.motion !== "slide")
        throw new Error(
          `glb: node "${g.name}" motion "${String(g.motion)}" must be "turn" or "slide"`,
        );
      if (g.axis !== undefined && !unitish(g.axis))
        throw new Error(
          `glb: node "${g.name}" axis must be [x, y, z] with a length, e.g. [1, 0, 0]`,
        );
      const k = nodeNames.length;
      nodeNames.push(g.name);
      groupOf.push(g);
      for (const b of g.bodies) {
        if (!bodies.includes(b))
          throw new Error(
            `glb: node "${g.name}" names body "${b}", which the mesh does not have; bodies: ${bodies.join(", ")}`,
          );
        if (nodeOfBody.has(b))
          throw new Error(
            `glb: body "${b}" is in two node groups ("${nodeNames[nodeOfBody.get(b)!]}" and "${g.name}")`,
          );
        nodeOfBody.set(b, k);
      }
    }
    const rest = bodies.filter((b) => !nodeOfBody.has(b));
    if (rest.length) {
      let restName = name;
      while (nodeNames.includes(restName)) restName += "_rest";
      const k = nodeNames.length;
      nodeNames.push(restName);
      groupOf.push(null);
      for (const b of rest) nodeOfBody.set(b, k);
      notes.push(
        `bodies in no group went to node "${restName}": ${rest.join(", ")}`,
      );
    }
  }

  // ---- boxes of bodies and nodes (toolset frame), anchors, the origin
  const bodyBox = new Map<string, { lo: V3; hi: V3 }>();
  for (const s of sets) {
    const P = s.input.mesh.positions,
      TR = s.input.mesh.triangles;
    for (let t = 0; t < s.T; t++) {
      if (s.skip[t]) continue;
      const b = s.bodyOfTri[t];
      let bx = bodyBox.get(b);
      if (!bx)
        bodyBox.set(
          b,
          (bx = {
            lo: [Infinity, Infinity, Infinity],
            hi: [-Infinity, -Infinity, -Infinity],
          }),
        );
      for (let k = 0; k < 3; k++) {
        const v = TR[t * 3 + k] * 3;
        for (let q = 0; q < 3; q++) {
          if (P[v + q] < bx.lo[q]) bx.lo[q] = P[v + q];
          if (P[v + q] > bx.hi[q]) bx.hi[q] = P[v + q];
        }
      }
    }
  }
  const centreOf = (bs: string[]): V3 | null => {
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (const b of bs) {
      const bx = bodyBox.get(b);
      if (!bx) continue;
      for (let q = 0; q < 3; q++) {
        lo[q] = Math.min(lo[q], bx.lo[q]);
        hi[q] = Math.max(hi[q], bx.hi[q]);
      }
    }
    return lo[0] <= hi[0]
      ? [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2]
      : null;
  };
  const empties = opts.empties ?? [];
  for (const e of empties) {
    if (!e || !e.name)
      throw new Error(
        `glb: an empty needs a name and a point, e.g. { name: "muzzle", at: [0, 0.05, 0.2] }`,
      );
    if (
      nodeNames.includes(e.name) ||
      empties.filter((x) => x.name === e.name).length > 1
    )
      throw new Error(
        `glb: the empty "${e.name}" has the name of another node or empty; names are unique`,
      );
    if (e.axis !== undefined && !unitish(e.axis))
      throw new Error(
        `glb: empty "${e.name}" axis must be [x, y, z] with a length, e.g. [0, 0, 1]`,
      );
  }
  const anchorNames = () =>
    [
      ...empties.map((e) => e.name),
      ...nodeNames,
      ...bodies.filter((b) => !nodeNames.includes(b)),
    ].join(", ");
  const point = (p: GlbPoint, what: string, depth = 0): V3 => {
    if (Array.isArray(p)) {
      if (!(p.length === 3 && p.every((v) => Number.isFinite(v))))
        throw new Error(
          `glb: ${what} [${p.join(", ")}] must be three numbers in metres, or a name (${anchorNames()})`,
        );
      return [p[0], p[1], p[2]];
    }
    if (typeof p === "string" && depth < 4) {
      const e = empties.find((x) => x.name === p);
      if (e) return point(e.at, `empty "${e.name}" at`, depth + 1);
      const ni = nodeNames.indexOf(p);
      if (ni >= 0) {
        const g = groupOf[ni];
        if (g?.pivot !== undefined)
          return point(g.pivot, `node "${g.name}" pivot`, depth + 1);
        const c = centreOf(bodies.filter((b) => nodeOfBody.get(b) === ni));
        if (c) return c;
      }
      const c = bodyBox.has(p) ? centreOf([p]) : null;
      if (c) return c;
    }
    throw new Error(
      `glb: ${what} "${String(p)}" is not a point or a name; names: ${anchorNames()}; or give [x, y, z] in metres`,
    );
  };
  const origin: V3 =
    opts.origin === undefined ? [0, 0, 0] : point(opts.origin, "origin");
  const turned = !frame.identity;
  const moved = origin[0] !== 0 || origin[1] !== 0 || origin[2] !== 0;
  /** A toolset point in the file's frame. */
  const outP = (v: ArrayLike<number>, o = 0): V3 =>
    moved
      ? frame.rot([
          v[o] - origin[0],
          v[o + 1] - origin[1],
          v[o + 2] - origin[2],
        ])
      : frame.rot(v, o);
  const rig = opts.rig;
  // a rig's weights run over the sets' mesh vertices in order (a dressed person: the body, then
  // each piece with its own maps, sharing one skin)
  const rigBase: number[] = [];
  let rigVertices = 0;
  for (const s of sets) {
    rigBase.push(rigVertices);
    rigVertices += s.input.mesh.positions.length / 3;
  }
  if (rig) {
    const nv = rigVertices;
    const why =
      mode !== "merged"
        ? `nodes "${typeof mode === "string" ? mode : "groups"}" (a skinned body is one mesh: leave nodes merged)`
        : turned
          ? "turned axes (keep the toolset's axes for a skinned file)"
          : !rig.bones.length
            ? "no bones"
            : rig.joints.length !== nv * 4 || rig.shares.length !== nv * 4
              ? `${rig.joints.length / 4} vertices of weights for a mesh of ${nv}`
              : "";
    if (why)
      throw new Error(
        `glb: a rig is written with one map set, merged nodes and the toolset's axes; here: ${why}`,
      );
    rig.bones.forEach((b, i) => {
      if (b.parent >= i)
        throw new Error(
          `glb: rig bone "${b.name}" comes before its parent; list parents first`,
        );
    });
    if (rig.warning) warnings.push(rig.warning);
  }

  // ---- material kind of each triangle, primitives per node
  const kindOf = (s: SetData, k: number): MaterialKind => {
    if (k < 0) return "opaque";
    const m = s.input.maps.materials[k].material;
    if (m.glass) return "glass";
    if (m.emissive !== undefined) return "emissive";
    return "opaque";
  };
  const nodePrims: Prim[][] = nodeNames.map(() => []);
  const primOf = new Map<string, Prim>();
  sets.forEach((s, si) => {
    const { mesh, maps } = s.input;
    for (let t = 0; t < s.T; t++) {
      if (s.skip[t]) continue;
      const node = nodeOfBody.get(s.bodyOfTri[t])!;
      const k = maps.materialOfRegion[mesh.region[t]];
      const kind = kindOf(s, k);
      // opaque triangles share one material per clear coat (none for most models)
      const coat =
        kind === "opaque" && k >= 0 ? coatKey(maps.materials[k].material) : "";
      const key = `${node}|${si}|${kind}|${kind === "opaque" ? -1 : k}|${coat}`;
      let p = primOf.get(key);
      if (!p) {
        p = { set: si, kind, mat: kind === "opaque" ? -1 : k, coat, tris: [] };
        primOf.set(key, p);
        nodePrims[node].push(p);
      }
      p.tris.push(t);
    }
  });

  // ---- maps as PNG images, per set
  const images: {
    set: number;
    key: MapKey;
    mat?: number;
    png: Uint8Array;
    w: number;
    h: number;
    mime?: string;
  }[] = [];
  // stated compression: JPEG for the chosen maps (alpha dropped), PNG for the rest
  const jq = Math.min(100, Math.max(1, Math.round(opts.maps?.quality ?? 85)));
  const enc = (
    key: "base" | "orm" | "normal" | "emissive",
    w: number,
    h: number,
    px: Uint8Array | Uint8ClampedArray,
  ): { png: Uint8Array; mime?: string } =>
    opts.maps?.[key] === "jpeg"
      ? { png: encodeJPEG(w, h, px, jq), mime: "image/jpeg" }
      : { png: encodePNG(w, h, px) };
  sets.forEach((s, si) => {
    const maps = s.input.maps;
    const S = maps.size;
    images.push({
      set: si,
      key: "base",
      ...enc("base", S, S, maps.baseColor),
      w: S,
      h: S,
    });
    images.push({
      set: si,
      key: "orm",
      ...enc("orm", S, S, maps.metallicRoughness),
      w: S,
      h: S,
    });
    if (maps.normal)
      images.push({
        set: si,
        key: "normal",
        ...enc("normal", S, S, maps.normal),
        w: S,
        h: S,
      });
    else
      warnings.push(
        `${multi ? `map set "${s.name}": ` : ""}no normal map: the surface has no relief and no baked detail, so facets shade flat (add a baked layer or relief if detail was meant)`,
      );
    if (maps.emissive.some((v, i) => i % 4 !== 3 && v > 0))
      images.push({
        set: si,
        key: "emissive",
        ...enc("emissive", S, S, maps.emissive),
        w: S,
        h: S,
      });
    if (maps.bakedHeight && !notes.some((n) => n.startsWith("baked height")))
      notes.push(
        "baked height not written: glTF 2 has no height map; the normal map carries the detail",
      );
  });
  const texOf = (si: number, key: MapKey, mat?: number) =>
    images.findIndex(
      (i) =>
        i.set === si && i.key === key && (mat === undefined || i.mat === mat),
    );

  // ---- glass with a lit mark: its own small map (alpha 1 where it glows), on TEXCOORD_1
  const coverOf = (s: SetData) => (s.cov ??= cover(s.input.layout));
  const glassCrop = new Map<
    string,
    {
      /** Chart index to its shift in texels from the atlas into the own map. */
      place: Map<number, number[]>;
      w: number;
      h: number;
      alpha: number;
    }
  >();
  const maxGlass = Math.max(16, Math.round(opts.glassMap ?? 1024));
  sets.forEach((s, si) => {
    const maps = s.input.maps;
    const glassMats = new Set<number>();
    for (const ps of nodePrims)
      for (const p of ps)
        if (p.set === si && p.kind === "glass") glassMats.add(p.mat);
    for (const k of glassMats) {
      const S = maps.size;
      const cov = coverOf(s);
      const mesh = s.input.mesh;
      const chartOf = s.input.layout.chartOf;
      let lit = 0;
      // each glass chart's own box in the atlas (charts lie anywhere: one box round all is large)
      const boxes = new Map<number, [number, number, number, number]>();
      for (let i = 0; i < S * S; i++) {
        const t = cov.tri[i];
        if (t < 0 || maps.materialOfRegion[mesh.region[t]] !== k) continue;
        const x = i % S,
          y = (i - x) / S;
        const c = chartOf[t];
        const b = boxes.get(c);
        if (!b) boxes.set(c, [x, y, x, y]);
        else {
          if (x < b[0]) b[0] = x;
          if (y < b[1]) b[1] = y;
          if (x > b[2]) b[2] = x;
          if (y > b[3]) b[3] = y;
        }
        if (
          Math.max(
            maps.emissive[i * 4],
            maps.emissive[i * 4 + 1],
            maps.emissive[i * 4 + 2],
          ) > 8
        )
          lit++;
      }
      if (!lit || !boxes.size) continue;
      const pad = 2;
      // shelf packing, tallest first, into a near-square map
      const rects = [...boxes].map(([c, b]) => {
        const x0 = Math.max(0, b[0] - pad),
          y0 = Math.max(0, b[1] - pad);
        return {
          c,
          x0,
          y0,
          w: Math.min(S - 1, b[2] + pad) - x0 + 1,
          h: Math.min(S - 1, b[3] + pad) - y0 + 1,
          nx: 0,
          ny: 0,
        };
      });
      rects.sort((a, b) => b.h - a.h || b.w - a.w);
      const area = rects.reduce((a, r) => a + r.w * r.h, 0);
      const rowW = Math.max(
        ...rects.map((r) => r.w),
        Math.ceil(Math.sqrt(area) * 1.15),
      );
      let cx = 0,
        cy = 0,
        shelf = 0,
        w = 0;
      for (const r of rects) {
        if (cx + r.w > rowW) {
          cy += shelf;
          cx = 0;
          shelf = 0;
        }
        r.nx = cx;
        r.ny = cy;
        cx += r.w;
        if (cx > w) w = cx;
        if (r.h > shelf) shelf = r.h;
      }
      const h = cy + shelf;
      const place = new Map(
        rects.map((r) => [r.c, [r.nx - r.x0, r.ny - r.y0]]),
      );
      const m = maps.materials[k].material;
      const alpha = glassAlpha(m.glass!.transmission);
      const base = new Uint8ClampedArray(w * h * 4);
      const emit = new Uint8ClampedArray(w * h * 4);
      for (const r of rects)
        for (let y = 0; y < r.h; y++)
          for (let x = 0; x < r.w; x++) {
            const i = (r.y0 + y) * S + (r.x0 + x),
              o = ((r.ny + y) * w + (r.nx + x)) * 4;
            const e = Math.max(
              maps.emissive[i * 4],
              maps.emissive[i * 4 + 1],
              maps.emissive[i * 4 + 2],
            );
            for (let c = 0; c < 3; c++) {
              base[o + c] = maps.baseColor[i * 4 + c];
              emit[o + c] = maps.emissive[i * 4 + c];
            }
            // a glowing texel is opaque, so blending does not fade its light
            base[o + 3] = Math.round(
              255 * (alpha + (1 - alpha) * Math.min(1, e / 64)),
            );
            emit[o + 3] = 255;
          }
      images.push({
        set: si,
        key: "glassBase",
        mat: k,
        png: encodePNG(w, h, base),
        w,
        h,
      });
      images.push({
        set: si,
        key: "glassEmissive",
        mat: k,
        png: encodePNG(w, h, emit),
        w,
        h,
      });
      glassCrop.set(`${si}|${k}`, { place, w, h, alpha });
      if (Math.max(w, h) > maxGlass)
        warnings.push(
          `glass "${maps.materials[k].name}" own map is ${w} x ${h} texels (over ${maxGlass}): its charts are large at this density; lower the unwrap's density for the glass, or raise glassMap`,
        );
    }
  });

  // ---- materials
  const materials: Record<string, unknown>[] = [];
  const matFacts: GlbFacts["materials"] = [];
  const matIndex = new Map<string, number>();
  const usedNames = new Set<string>();
  const uniq = (n: string) => {
    let s = n,
      i = 2;
    while (usedNames.has(s)) s = `${n}_${i++}`;
    usedNames.add(s);
    return s;
  };
  const extensionsUsed = new Set<string>();
  const clearcoatWritten: string[] = [];
  const pbrBase = (si: number) => ({
    baseColorTexture: { index: texOf(si, "base") },
    metallicRoughnessTexture: { index: texOf(si, "orm") },
    metallicFactor: 1,
    roughnessFactor: 1,
  });
  const common = (si: number) => ({
    occlusionTexture: { index: texOf(si, "orm") },
    ...(texOf(si, "normal") >= 0
      ? { normalTexture: { index: texOf(si, "normal") } }
      : {}),
  });
  const setSuffix = (si: number) => (multi ? `_${sets[si].name}` : "");
  // one-sheet bodies (soft/sheet.ts) are open surfaces seen from both sides
  const twoSided = (si: number) =>
    opts.doubleSided ??
    sets[si].input.mesh.regions.some((r) => /:sheet\./.test(r.name));
  const materialFor = (p: Prim): number => {
    const key = `${p.set}|${p.kind}|${p.mat}|${p.coat}`;
    if (matIndex.has(key)) return matIndex.get(key)!;
    const s = sets[p.set];
    const maps = s.input.maps;
    const si = p.set;
    let json: Record<string, unknown>;
    let fact: GlbFacts["materials"][number];
    if (p.kind === "opaque") {
      const emit = texOf(si, "emissive");
      json = {
        name: uniq(
          (sets[si].input.material ??
            `${opts.material ?? name}${setSuffix(si)}`) +
            (p.coat ? "_coat" : ""),
        ),
        pbrMetallicRoughness: pbrBase(si),
        ...common(si),
        ...(twoSided(si) ? { doubleSided: true } : {}),
        // emissive layers on opaque materials glow at strength 1
        ...(emit >= 0
          ? { emissiveTexture: { index: emit }, emissiveFactor: [1, 1, 1] }
          : {}),
      };
      fact = { name: json.name as string, kind: "opaque", triangles: 0 };
      if (p.coat) {
        const coated = maps.materials.filter(
          (am, k) =>
            kindOf(s, k) === "opaque" && coatKey(am.material) === p.coat,
        );
        const cc = clearcoatExt(coated[0].material)!;
        json.extensions = { KHR_materials_clearcoat: cc };
        fact.clearcoat = cc.clearcoatFactor;
        clearcoatWritten.push(...coated.map((am) => am.name));
      }
    } else {
      const am = maps.materials[p.mat];
      const m: Material = am.material;
      if (p.kind === "glass") {
        const g = m.glass!;
        const tintLin = rgb01(g.tint ?? "#ffffff").map((c) =>
          r4(srgbToLinear(c)),
        );
        // the fact is what a reader gets back from the file's numbers
        const tint = tintLin.map(linearToSrgb);
        const alpha = glassAlpha(g.transmission);
        const ext: Record<string, unknown> = {
          KHR_materials_transmission: { transmissionFactor: g.transmission },
        };
        if (g.ior !== undefined) ext.KHR_materials_ior = { ior: g.ior };
        if (g.thickness)
          ext.KHR_materials_volume = {
            thicknessFactor: g.thickness,
            attenuationColor: tintLin,
          };
        const own = glassCrop.get(`${si}|${p.mat}`);
        const strength = m.emissiveStrength ?? 1;
        if (own && strength !== 1)
          ext.KHR_materials_emissive_strength = { emissiveStrength: strength };
        for (const e of Object.keys(ext)) extensionsUsed.add(e);
        const gname = uniq(
          `${name}_${am.name.replace(/\*$/, "")}${setSuffix(si)}`,
        );
        json = own
          ? {
              name: gname,
              pbrMetallicRoughness: {
                ...pbrBase(si),
                // its own map on TEXCOORD_1: alpha in the texture, 1 where a mark glows
                baseColorTexture: {
                  index: texOf(si, "glassBase", p.mat),
                  texCoord: 1,
                },
                baseColorFactor: [...tintLin, 1],
              },
              ...common(si),
              emissiveTexture: {
                index: texOf(si, "glassEmissive", p.mat),
                texCoord: 1,
              },
              emissiveFactor: [1, 1, 1],
              alphaMode: "BLEND",
              doubleSided: true,
              extensions: ext,
            }
          : {
              name: gname,
              pbrMetallicRoughness: {
                ...pbrBase(si),
                baseColorFactor: [...tintLin, alpha],
              },
              ...common(si),
              alphaMode: "BLEND",
              doubleSided: true,
              extensions: ext,
            };
        fact = {
          name: gname,
          kind: "glass",
          triangles: 0,
          alpha,
          tint: hexOf(tint),
          transmission: g.transmission,
          ...(own ? { ownMap: `${own.w} x ${own.h}` } : {}),
        };
        if (own)
          json.extras = { kind: "glass", alpha, ownMap: `${own.w} x ${own.h}` };
      } else {
        const strength = m.emissiveStrength ?? 1;
        const emit = texOf(si, "emissive");
        if (emit < 0)
          warnings.push(
            `material "${am.name}" is emissive but the emissive map is black; it exports without glow`,
          );
        json = {
          name: uniq(`${name}_${am.name.replace(/\*$/, "")}${setSuffix(si)}`),
          pbrMetallicRoughness: pbrBase(si),
          ...common(si),
          ...(emit >= 0
            ? { emissiveTexture: { index: emit }, emissiveFactor: [1, 1, 1] }
            : {}),
          ...(strength !== 1 && emit >= 0
            ? {
                extensions: {
                  KHR_materials_emissive_strength: {
                    emissiveStrength: strength,
                  },
                },
              }
            : {}),
        };
        if (strength !== 1 && emit >= 0)
          extensionsUsed.add("KHR_materials_emissive_strength");
        fact = {
          name: json.name as string,
          kind: "emissive",
          triangles: 0,
          emissiveStrength: emit >= 0 ? strength : 0,
        };
      }
      const cc = clearcoatExt(m);
      if (cc) {
        json.extensions = {
          ...((json.extensions as object) ?? {}),
          KHR_materials_clearcoat: cc,
        };
        fact.clearcoat = cc.clearcoatFactor;
        clearcoatWritten.push(am.name);
      }
    }
    if (fact.clearcoat !== undefined)
      extensionsUsed.add("KHR_materials_clearcoat");
    json.extras = { ...((json.extras as object) ?? {}), kind: fact.kind };
    materials.push(json);
    matFacts.push(fact);
    matIndex.set(key, materials.length - 1);
    return materials.length - 1;
  };
  for (const ps of nodePrims) for (const p of ps) materialFor(p);
  if (clearcoatWritten.length)
    notes.push(
      `clear coat written as KHR_materials_clearcoat for ${[...new Set(clearcoatWritten.map((n) => n.replace(/\*$/, "")))].join(", ")}: glTFast on URP reads its factor and roughness (no coat normal), UnityGLTF reads it on PBRGraph, Godot 4 does not import it`,
    );
  if (extensionsUsed.has("KHR_materials_emissive_strength"))
    notes.push(
      "emissive strength is KHR_materials_emissive_strength: Godot and UnityGLTF read it, glTFast does not (its glow shows at strength 1)",
    );

  if (images.some((im) => im.mime === "image/jpeg")) {
    const kb = (k: MapKey) =>
      Math.round(
        images
          .filter((im) => im.key === k)
          .reduce((a, im) => a + im.png.byteLength, 0) / 1024,
      );
    const jp = images.filter((im) => im.mime === "image/jpeg");
    notes.push(
      `maps compressed: ${[...new Set(jp.map((im) => MAP_NAMES[im.key]))].join(", ")} as JPEG at quality ${jq} (alpha dropped); the rest PNG; base ${kb("base")} KB, ORM ${kb("orm")} KB, normal ${kb("normal")} KB`,
    );
  }
  if (sets.some((_, si) => twoSided(si)))
    notes.push(
      "double-sided: the opaque material is seen from both sides (one-sheet leaves and blades; open edges there are meant)",
    );
  // ---- binary buffer
  const chunks: Uint8Array[] = [];
  let len = 0;
  const views: Record<string, unknown>[] = [];
  const addView = (b: Uint8Array, target?: number) => {
    const pad = (4 - (len % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      len += pad;
    }
    views.push({
      buffer: 0,
      byteOffset: len,
      byteLength: b.byteLength,
      ...(target ? { target } : {}),
    });
    chunks.push(b);
    len += b.byteLength;
    return views.length - 1;
  };
  const bytesOf = (a: ArrayBufferView) =>
    new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const accessors: Record<string, unknown>[] = [];
  const meshes: Record<string, unknown>[] = [];
  const nodes: Record<string, unknown>[] = [];
  const nodeFacts: GlbFacts["nodes"] = [];
  let triangles = 0,
    vertices = 0;
  const world: { pos: Float32Array; idx: Uint32Array; tr: number[] }[] = [];

  // the stated vertex weight per set, written as _SWAY
  const colours = new Map<number, Float32Array>();
  let colN = 0,
    colLo = Infinity,
    colHi = -Infinity;
  // the stated tiling UVs per set, one pair per triangle corner
  const tilings = new Map<number, Float32Array>();
  const tilingOf = (si: number): Float32Array | null => {
    if (!opts.tiling) return null;
    let w = tilings.get(si);
    if (!w) {
      const r = opts.tiling.uvOf
        ? opts.tiling.uvOf(sets[si].input.mesh)
        : tilingUVs(sets[si].input.mesh, opts.tiling);
      w = r.uv;
      tilings.set(si, w);
      if (!notes.some((n) => n.startsWith("tiling UVs"))) notes.push(r.words);
    }
    return w;
  };
  const colourOf = (si: number): Float32Array | null => {
    if (!opts.colour) return null;
    const on = opts.colour.on;
    if (
      on &&
      !on.includes(sets[si].name) &&
      !on.includes(sets[si].input.material ?? "")
    )
      return null;
    let w = colours.get(si);
    if (!w) {
      const r = vertexWeights(sets[si].input.mesh, opts.colour);
      w = r.weights;
      colours.set(si, w);
      if (!notes.some((n) => n.startsWith("vertex weight")))
        notes.push(
          `${r.words}, written as _SWAY (one float a vertex; base colour untouched, no COLOR_0)${on ? ` on ${on.join(", ")} only` : ""}`,
        );
    }
    return w;
  };
  nodeNames.forEach((nodeName, ni) => {
    const prims = nodePrims[ni];
    const g = groupOf[ni];
    // the node's origin: its stated pivot, else the centre of its box (merged: the file's origin)
    let tr: [number, number, number];
    if (mode === "merged" || !prims.length) tr = [0, 0, 0];
    else if (g?.pivot !== undefined) {
      const p = outP(point(g.pivot, `node "${g.name}" pivot`));
      tr = [Math.fround(p[0]), Math.fround(p[1]), Math.fround(p[2])];
    } else {
      const lo = [Infinity, Infinity, Infinity],
        hi = [-Infinity, -Infinity, -Infinity];
      for (const p of prims) {
        const P = sets[p.set].input.mesh.positions,
          TR = sets[p.set].input.mesh.triangles;
        for (const t of p.tris)
          for (let k = 0; k < 3; k++) {
            const q3 = outP(P, TR[t * 3 + k] * 3);
            for (let q = 0; q < 3; q++) {
              if (q3[q] < lo[q]) lo[q] = q3[q];
              if (q3[q] > hi[q]) hi[q] = q3[q];
            }
          }
      }
      tr = [0, 1, 2].map((q) => Math.fround((lo[q] + hi[q]) / 2)) as [
        number,
        number,
        number,
      ];
    }
    let nodeTris = 0;
    const primitives = prims.map((p) => {
      const s = sets[p.set];
      const P = s.input.mesh.positions,
        TR = s.input.mesh.triangles,
        UV = s.input.layout.uv;
      const S = s.input.maps.size;
      const own =
        p.kind === "glass" ? glassCrop.get(`${p.set}|${p.mat}`) : undefined;
      const W0 = own ? 14 : 12;
      const cw = colourOf(p.set);
      const tl = tilingOf(p.set);
      const WT = cw ? W0 + 1 : W0;
      const W = tl ? WT + 2 : WT;
      // a rig gets four joints and four weights per vertex
      const jnt: number[] = [],
        wgt: number[] = [];
      const pos: number[] = [],
        nrm: number[] = [],
        tan: number[] = [],
        tex: number[] = [],
        tex1: number[] = [],
        tex2: number[] = [],
        col: number[] = [],
        idx: number[] = [];
      // morph targets: the mesh vertex of each written vertex (never welded across two)
      const morphs = s.input.morphs ?? [];
      const src: number[] = [];
      const weld = new Map<string, number>();
      const f = new Float32Array(W);
      const u = new Uint32Array(f.buffer);
      for (const t of p.tris) {
        for (let k = 0; k < 3; k++) {
          const v = TR[t * 3 + k] * 3;
          const q = outP(P, v);
          f[0] = q[0] - tr[0];
          f[1] = q[1] - tr[1];
          f[2] = q[2] - tr[2];
          const n = frame.rot(s.cn, t * 9 + k * 3);
          f[3] = n[0];
          f[4] = n[1];
          f[5] = n[2];
          const tg = frame.rot(s.ct, t * 12 + k * 4);
          f[6] = tg[0];
          f[7] = tg[1];
          f[8] = tg[2];
          f[9] = s.ct[t * 12 + k * 4 + 3];
          f[10] = UV[(t * 3 + k) * 2];
          f[11] = UV[(t * 3 + k) * 2 + 1];
          if (own) {
            const d = own.place.get(s.input.layout.chartOf[t]) ?? [0, 0];
            f[12] = (UV[(t * 3 + k) * 2] * S + d[0]) / own.w;
            f[13] = (UV[(t * 3 + k) * 2 + 1] * S + d[1]) / own.h;
          }
          if (cw) f[W0] = cw[TR[t * 3 + k]];
          if (tl) {
            f[WT] = tl[(t * 3 + k) * 2];
            f[WT + 1] = tl[(t * 3 + k) * 2 + 1];
          }
          // morphs and a rig weld by mesh vertex too (one vertex, one offset, one set of weights)
          const key =
            morphs.length || rig
              ? `${u.join(",")}|${TR[t * 3 + k]}`
              : u.join(",");
          let id = weld.get(key);
          if (id === undefined) {
            id = pos.length / 3;
            weld.set(key, id);
            src.push(TR[t * 3 + k]);
            pos.push(f[0], f[1], f[2]);
            nrm.push(f[3], f[4], f[5]);
            tan.push(f[6], f[7], f[8], f[9]);
            tex.push(f[10], f[11]);
            if (own) tex1.push(f[12], f[13]);
            if (cw) col.push(f[W0]);
            if (tl) tex2.push(f[WT], f[WT + 1]);
            if (rig) {
              const rv = (rigBase[p.set] + v / 3) * 4;
              let sum = 0;
              for (let j = 0; j < 4; j++)
                if (rig.joints[rv + j] >= 0) sum += rig.shares[rv + j];
              for (let j = 0; j < 4; j++) {
                const b = rig.joints[rv + j];
                jnt.push(b >= 0 ? b : 0);
                wgt.push(b >= 0 && sum > 0 ? rig.shares[rv + j] / sum : 0);
              }
            }
          }
          idx.push(id);
        }
      }
      const vc = pos.length / 3;
      const P32 = new Float32Array(pos);
      const pmin = [Infinity, Infinity, Infinity],
        pmax = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < vc; i++)
        for (let q = 0; q < 3; q++) {
          const x = P32[i * 3 + q];
          if (x < pmin[q]) pmin[q] = x;
          if (x > pmax[q]) pmax[q] = x;
        }
      const I32 = new Uint32Array(idx);
      world.push({ pos: P32, idx: I32, tr });
      const acc = (
        data: ArrayBufferView,
        type: string,
        componentType: number,
        count: number,
        target: number,
        extra: object = {},
      ) => {
        accessors.push({
          bufferView: addView(bytesOf(data), target),
          componentType,
          count,
          type,
          ...extra,
        });
        return accessors.length - 1;
      };
      const POSITION = acc(P32, "VEC3", 5126, vc, 34962, {
        min: pmin,
        max: pmax,
      });
      const NORMAL = acc(new Float32Array(nrm), "VEC3", 5126, vc, 34962);
      const TANGENT = acc(new Float32Array(tan), "VEC4", 5126, vc, 34962);
      const TEXCOORD_0 = acc(new Float32Array(tex), "VEC2", 5126, vc, 34962);
      const TEXCOORD_1 = own
        ? acc(new Float32Array(tex1), "VEC2", 5126, vc, 34962)
        : -1;
      for (let i = 0; i < col.length; i++) {
        colN++;
        colLo = Math.min(colLo, Math.fround(col[i]));
        colHi = Math.max(colHi, Math.fround(col[i]));
      }
      const TEXCOORD_T = tl
        ? acc(new Float32Array(tex2), "VEC2", 5126, vc, 34962)
        : -1;
      const _SWAY = cw
        ? acc(new Float32Array(col), "SCALAR", 5126, vc, 34962)
        : -1;
      const JOINTS_0 = rig
        ? acc(new Uint16Array(jnt), "VEC4", 5123, vc, 34962)
        : -1;
      const WEIGHTS_0 = rig
        ? acc(new Float32Array(wgt), "VEC4", 5126, vc, 34962)
        : -1;
      const targets = morphs.map((mo) => {
        const d = new Float32Array(vc * 3);
        const lo = [Infinity, Infinity, Infinity],
          hi = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < vc; i++) {
          const r = frame.rot(mo.offsets, src[i] * 3);
          for (let q = 0; q < 3; q++) {
            d[i * 3 + q] = r[q];
            lo[q] = Math.min(lo[q], d[i * 3 + q]);
            hi[q] = Math.max(hi[q], d[i * 3 + q]);
          }
        }
        return {
          POSITION: acc(d, "VEC3", 5126, vc, 34962, { min: lo, max: hi }),
        };
      });
      const small = vc <= 65535;
      const indices = acc(
        small ? new Uint16Array(idx) : I32,
        "SCALAR",
        small ? 5123 : 5125,
        idx.length,
        34963,
      );
      const material = materialFor(p);
      matFacts[material].triangles += p.tris.length;
      nodeTris += p.tris.length;
      triangles += p.tris.length;
      vertices += vc;
      return {
        attributes: {
          POSITION,
          NORMAL,
          TANGENT,
          TEXCOORD_0,
          ...(own ? { TEXCOORD_1 } : {}),
          ...(tl ? { [own ? "TEXCOORD_2" : "TEXCOORD_1"]: TEXCOORD_T } : {}),
          ...(cw ? { _SWAY } : {}),
          ...(rig ? { JOINTS_0, WEIGHTS_0 } : {}),
        },
        indices,
        material,
        mode: 4,
        ...(targets.length ? { targets } : {}),
      };
    });
    const names = morphNames(prims.map((p) => sets[p.set].input));
    const axis = g?.axis ? unit(frame.rot(g.axis)) : undefined;
    const extras =
      g && (g.pivot !== undefined || g.axis || g.motion)
        ? {
            ...(axis ? { axis } : {}),
            ...(g.motion ? { motion: g.motion } : {}),
            ...(g.pivot !== undefined
              ? { pivot: typeof g.pivot === "string" ? g.pivot : "stated" }
              : {}),
          }
        : undefined;
    meshes.push({
      name: nodeName,
      primitives,
      ...(names.length
        ? { weights: names.map(() => 0), extras: { targetNames: names } }
        : {}),
    });
    nodes.push({
      name: nodeName,
      mesh: meshes.length - 1,
      ...(tr.some((v) => v !== 0) ? { translation: tr } : {}),
      ...(extras ? { extras } : {}),
      ...(rig ? { skin: 0 } : {}),
    });
    nodeFacts.push({
      name: nodeName,
      triangles: nodeTris,
      translation: tr,
      ...(axis ? { axis } : {}),
      ...(g?.motion ? { motion: g.motion } : {}),
    });
  });
  // empties: named points, no mesh
  for (const e of empties) {
    const p = outP(point(e.at, `empty "${e.name}" at`));
    const tr: [number, number, number] = [
      Math.fround(p[0]),
      Math.fround(p[1]),
      Math.fround(p[2]),
    ];
    const axis = e.axis ? unit(frame.rot(e.axis)) : undefined;
    nodes.push({
      name: e.name,
      ...(tr.some((v) => v !== 0) ? { translation: tr } : {}),
      extras: { empty: true, ...(axis ? { axis } : {}) },
    });
    nodeFacts.push({
      name: e.name,
      triangles: 0,
      translation: tr,
      ...(axis ? { axis } : {}),
      empty: true,
    });
  }

  const imgView = images.map((i) => addView(i.png));
  // a root node holds the parts, so the asset moves as one
  const rootIndex = nodes.length;
  const withRoot = mode !== "merged" || empties.length > 0 || !!rig;
  const sceneNodes = withRoot ? [rootIndex] : [0];
  if (withRoot)
    nodes.push({
      name: uniqNode(name, [
        ...nodeNames,
        ...empties.map((e) => e.name),
        ...(rig?.bones.map((b) => b.name) ?? []),
      ]),
      children: nodes.map((_, i) => i),
    });
  const skins: Record<string, unknown>[] = [];
  const animations: Record<string, unknown>[] = [];
  if (rig)
    writeRig(
      rig,
      outP,
      nodes,
      rootIndex,
      skins,
      animations,
      (d, type, ct, n, extra) => {
        accessors.push({
          bufferView: addView(bytesOf(d)),
          componentType: ct,
          count: n,
          type,
          ...extra,
        });
        return accessors.length - 1;
      },
    );
  const stated = sets.some((s) => s.stated);
  const imageName = (im: (typeof images)[number]) =>
    `${multi ? `${sets[im.set].name}_` : ""}${MAP_NAMES[im.key]}${im.mat !== undefined ? `_${sets[im.set].input.maps.materials[im.mat].name.replace(/\*$/, "")}` : ""}`;
  const json = {
    asset: {
      version: "2.0",
      generator: "agent-art core3d glb",
      extras: {
        units: "metres",
        up: frame.up,
        front: frame.forward,
        left: frame.left,
        ...(stated ? { normals: "stated" } : {}),
        ...(opts.origin !== undefined
          ? { origin: originText(opts.origin, origin) }
          : {}),
      },
    },
    ...(extensionsUsed.size ? { extensionsUsed: [...extensionsUsed] } : {}),
    scene: 0,
    scenes: [{ name, nodes: sceneNodes }],
    nodes,
    meshes,
    ...(skins.length ? { skins } : {}),
    ...(animations.length ? { animations } : {}),
    materials,
    samplers: [
      {
        magFilter: LINEAR,
        minFilter: LINEAR_MIPMAP_LINEAR,
        wrapS: CLAMP,
        wrapT: CLAMP,
      },
    ],
    images: images.map((im, i) => ({
      name: imageName(im),
      bufferView: imgView[i],
      mimeType: im.mime ?? "image/png",
    })),
    textures: images.map((im, i) => ({
      name: imageName(im),
      sampler: 0,
      source: i,
    })),
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: 0 }],
  };
  const binLen = len + ((4 - (len % 4)) % 4);
  json.buffers[0].byteLength = binLen;
  const glb = assemble(json, chunks, binLen);
  if (opts.file) fs.writeFileSync(opts.file, glb);

  // ---- facts (the reader computes the same from the file)
  const box = boxOf(world);
  const openEdges = openEdgeCount(world);
  if (openEdges)
    warnings.push(
      `${openEdges} open edges: the mesh is not closed there (a viewer may show holes or see-through seams)`,
    );
  const FLOORS = { weapon: 2, prop: 0.25, large_nature: 0.05 } as const;
  if (opts.densityClass && !(opts.densityClass in FLOORS))
    throw new Error(
      `densityClass "${opts.densityClass}" must be weapon, prop or large_nature (it sets the texel floor: 2, 0.25 or 0.05 texels per mm)`,
    );
  const floor = opts.texelFloor ?? FLOORS[opts.densityClass ?? "weapon"];
  for (const s of sets) {
    const layout = s.input.layout;
    const lowest = layout.stats.densityRange[0] / 1000;
    if (lowest > 0 && lowest < floor)
      warnings.push(
        `${multi ? `map set "${s.name}": ` : ""}texel density ${lowest.toFixed(2)} texels per mm in the thinnest chart, under the floor of ${floor}${opts.densityClass ? ` (class ${opts.densityClass})` : ""} (asset ${(layout.density / 1000).toFixed(2)}): raise the unwrap's density or size, or split the maps`,
      );
    warnings.push(...mapChecks(s, multi, coverOf(s)));
  }
  const facts: GlbFacts = {
    bytes: glb.byteLength,
    triangles,
    vertices,
    materials: matFacts,
    textures: images.map((im) => ({
      name: imageName(im),
      width: im.w,
      height: im.h,
      bytes: im.png.byteLength,
    })),
    nodes: nodeFacts,
    box_mm: box,
    openEdges,
    samplers: [{ mag: LINEAR, min: LINEAR_MIPMAP_LINEAR }],
    hasTangents: true,
    axes: { forward: frame.forward, up: frame.up, left: frame.left },
    normals: stated ? "stated" : "flat",
    ...(opts.origin !== undefined
      ? { origin: originText(opts.origin, origin) }
      : {}),
    ...(colN
      ? {
          colour: {
            vertices: colN,
            min: Math.round(colLo * 1000) / 1000,
            max: Math.round(colHi * 1000) / 1000,
          },
        }
      : {}),
    ...morphFacts(inputs),
    ...(rig ? { rig: rigFacts(rig) } : {}),
  };
  const ms = Math.round(performance.now() - t0);
  return {
    glb,
    facts,
    warnings,
    notes,
    reply: glbReply(facts, warnings, notes, opts.file, ms, turned),
    ms,
  };
}

const unitish = (v: unknown): v is V3 =>
  Array.isArray(v) &&
  v.length === 3 &&
  v.every((x) => Number.isFinite(x)) &&
  Math.hypot(v[0], v[1], v[2]) > 1e-9;
const unit = (v: number[]): [number, number, number] => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [r4(v[0] / l), r4(v[1] / l), r4(v[2] / l)];
};
const originText = (o: GlbPoint, p: V3) =>
  typeof o === "string" ? `${o} (${fmtP(p)} in the toolset's frame)` : fmtP(p);

/**
 * Checks on the maps a game reads as they are: occlusion that is black over a whole chart or
 * steps hard inside one, and materials of a kind that is never metal or never glossy with maps
 * that say otherwise.
 */
function mapChecks(
  s: SetData,
  multi: boolean,
  cov: ReturnType<typeof cover>,
): string[] {
  const out: string[] = [];
  const { maps, layout, mesh } = s.input;
  const S = maps.size;
  const where = multi ? `map set "${s.name}": ` : "";
  const mr = maps.metallicRoughness;
  const chartOf = layout.chartOf;
  const C = layout.stats.charts;
  const max = new Uint8Array(C),
    count = new Int32Array(C),
    steps = new Int32Array(C);
  const body = new Array<string>(C);
  for (let i = 0; i < S * S; i++) {
    const t = cov.tri[i];
    if (t < 0) continue;
    const c = chartOf[t];
    count[c]++;
    if (mr[i * 4] > max[c]) max[c] = mr[i * 4];
    body[c] ??= s.bodyOfTri[t];
    const x = i % S;
    // a hard step: next texel right or down in the same chart, a jump over 0.4
    for (const j of [x < S - 1 ? i + 1 : -1, i + S < S * S ? i + S : -1]) {
      if (j < 0) continue;
      const tj = cov.tri[j];
      if (tj < 0 || chartOf[tj] !== c) continue;
      if (Math.abs(mr[i * 4] - mr[j * 4]) > 102) steps[c]++;
    }
  }
  const black: number[] = [];
  const stepped: number[] = [];
  for (let c = 0; c < C; c++) {
    if (count[c] < 16) continue;
    if (max[c] < 13) black.push(c);
    if (steps[c] >= Math.max(8, count[c] * 0.02)) stepped.push(c);
  }
  const list = (cs: number[], f: (c: number) => string) =>
    cs
      .sort((a, b) => count[b] - count[a])
      .slice(0, 5)
      .map(f)
      .join(", ");
  if (black.length) {
    const tex = black.reduce((a, c) => a + count[c], 0);
    out.push(
      `${where}occlusion is under 0.05 on every texel of ${black.length} charts (${tex} texels): ${list(black, (c) => `chart ${c} (${body[c]}, ${count[c]} texels)`)}. Right for faces hidden inside other parts; for a face that is seen, rebake (a part sitting on it, or its own cage, closes it in)`,
    );
  }
  if (stepped.length)
    out.push(
      `${where}occlusion steps hard (over 0.4 from one texel to the next) inside ${stepped.length} charts: ${list(stepped, (c) => `chart ${c} (${body[c]}, ${steps[c]} steps)`)}. A game shows that as a dark band: rebake, or smooth the occlusion`,
    );
  // material kinds that are never metal, and their least roughness
  const byMat = new Map<number, { m: number[]; r: number[] }>();
  for (let i = 0; i < S * S; i++) {
    const t = cov.tri[i];
    if (t < 0 || (i & 3) !== 0) continue; // every fourth texel is plenty
    const k = maps.materialOfRegion[mesh.region[t]];
    if (k < 0) continue;
    let e = byMat.get(k);
    if (!e) byMat.set(k, (e = { m: [], r: [] }));
    e.r.push(mr[i * 4 + 1] / 255);
    e.m.push(mr[i * 4 + 2] / 255);
  }
  const listed: string[] = [];
  for (const [k, e] of byMat) {
    const nm = maps.materials[k].name.toLowerCase();
    const kind = KIND_WORDS.find(([re]) => re.test(nm))?.[1];
    if (!kind || e.m.length < 8) continue;
    const pct = (a: number[], p: number) => {
      const b = [...a].sort((x, y) => x - y);
      return b[Math.min(b.length - 1, Math.floor(p * b.length))];
    };
    const metal = pct(e.m, 0.9);
    const rough = pct(e.r, 0.1);
    const floorR = KIND_FLOORS[kind];
    const why: string[] = [];
    if (metal > 0.05) why.push(`metalness ${metal.toFixed(2)} (over 0.05)`);
    if (rough < floorR)
      why.push(`roughness ${rough.toFixed(2)} (under ${kind}'s ${floorR})`);
    if (why.length)
      listed.push(`"${maps.materials[k].name}" (${kind}): ${why.join(", ")}`);
  }
  if (listed.length)
    out.push(
      `${where}material kind check: ${listed.join("; ")}. A ${listed.length === 1 ? "material" : "material"} of a non-metal kind reads as metal or glossy plastic in a game: set metallic 0 and roughness at or over the floor`,
    );
  return out;
}

function uniqNode(n: string, taken: string[]) {
  let s = n;
  while (taken.includes(s)) s += "_root";
  return s;
}

function assemble(json: object, chunks: Uint8Array[], binLen: number) {
  const enc = new TextEncoder().encode(JSON.stringify(json));
  const jsLen = enc.length + ((4 - (enc.length % 4)) % 4);
  const total = 12 + 8 + jsLen + 8 + binLen;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(enc, 20);
  out.fill(0x20, 20 + enc.length, 20 + jsLen);
  let o = 20 + jsLen;
  dv.setUint32(o, binLen, true);
  dv.setUint32(o + 4, 0x004e4942, true);
  o += 8;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out;
}

type WorldPart = {
  pos: Float32Array;
  idx: ArrayLike<number>;
  tr: number[];
};

function boxOf(parts: WorldPart[]): GlbFacts["box_mm"] {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts)
    for (let i = 0; i < p.pos.length; i += 3)
      for (let q = 0; q < 3; q++) {
        const x = p.pos[i + q] + p.tr[q];
        if (x < lo[q]) lo[q] = x;
        if (x > hi[q]) hi[q] = x;
      }
  if (!(lo[0] <= hi[0]))
    return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] };
  return {
    min: lo.map(mm1),
    max: hi.map(mm1),
    size: hi.map((h, q) => mm1(h - lo[q])),
  };
}

/** Edges used by exactly one triangle, over every part, with points within 1 micrometre as one. */
function openEdgeCount(parts: WorldPart[]): number {
  const ids = new Map<string, number>();
  const id = (x: number, y: number, z: number) => {
    const k = `${Math.round(x * 1e6)},${Math.round(y * 1e6)},${Math.round(z * 1e6)}`;
    let v = ids.get(k);
    if (v === undefined) ids.set(k, (v = ids.size));
    return v;
  };
  const uses = new Map<string, number>();
  for (const p of parts) {
    const vid = new Int32Array(p.pos.length / 3);
    for (let i = 0; i < vid.length; i++)
      vid[i] = id(
        p.pos[i * 3] + p.tr[0],
        p.pos[i * 3 + 1] + p.tr[1],
        p.pos[i * 3 + 2] + p.tr[2],
      );
    for (let t = 0; t < p.idx.length; t += 3)
      for (let k = 0; k < 3; k++) {
        const a = vid[p.idx[t + k]],
          b = vid[p.idx[t + ((k + 1) % 3)]];
        if (a === b) continue;
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        uses.set(key, (uses.get(key) ?? 0) + 1);
      }
  }
  let open = 0;
  for (const n of uses.values()) if (n === 1) open++;
  return open;
}

const fmtInt = (n: number) => n.toLocaleString("en-US");

function frameLine(f: GlbFacts, turned: boolean): string {
  const base = turned
    ? `metres; front ${f.axes.forward}, up ${f.axes.up}, the asset's left ${f.axes.left} (turned from the toolset's front +Z, up +Y, left +X)`
    : GLB_AXES;
  return `${base}${f.origin ? `; origin at ${f.origin}` : ""}`;
}

const coatOf = (m: GlbFacts["materials"][number]) =>
  m.clearcoat !== undefined ? `, clear coat ${m.clearcoat}` : "";

function glbReply(
  f: GlbFacts,
  warnings: string[],
  notes: string[],
  file: string | undefined,
  ms: number,
  turned: boolean,
): string {
  const mats = f.materials
    .map((m) =>
      m.kind === "glass"
        ? `${m.name} (glass: alpha blend ${m.alpha}, tint ${m.tint}, transmission ${m.transmission}${m.ownMap ? `, its own ${m.ownMap} map with the lit mark opaque` : ""}${coatOf(m)}; ${fmtInt(m.triangles)} triangles)`
        : m.kind === "emissive"
          ? `${m.name} (emissive: map at strength ${m.emissiveStrength}${coatOf(m)}; ${fmtInt(m.triangles)} triangles)`
          : `${m.name} (opaque${coatOf(m)}; ${fmtInt(m.triangles)} triangles)`,
    )
    .join(", ");
  const tex = f.textures
    .map((t) => `${t.name} ${t.width} x ${t.height}`)
    .join(", ");
  const b = f.box_mm;
  const meshNodes = f.nodes.filter((n) => !n.empty);
  const empties = f.nodes.filter((n) => n.empty);
  const pivots =
    meshNodes.length > 1 || meshNodes.some((n) => n.axis || n.motion);
  const lines = [
    `glb${file ? ` ${file}` : ""}: ${(f.bytes / 1e6).toFixed(2)} MB, ${fmtInt(f.triangles)} triangles, ${fmtInt(f.vertices)} vertices, ${f.materials.length} materials, ${f.textures.length} textures; ${warnings.length ? `${warnings.length} warning(s)` : "no warnings"}`,
    `box ${b.size.join(" x ")} mm (x ${b.min[0]} to ${b.max[0]}, y ${b.min[1]} to ${b.max[1]}, z ${b.min[2]} to ${b.max[2]}); ${frameLine(f, turned)}`,
    `materials: ${mats}`,
    `textures (PNG, LINEAR mip samplers, clamped): ${tex}`,
    pivots
      ? `nodes (each at its pivot, under one root): ${meshNodes.map((n) => `${n.name} ${fmtInt(n.triangles)} triangles, pivot ${fmtP(n.translation)}${n.axis ? `, ${n.motion === "slide" ? "slides along" : "turns about"} [${n.axis.join(", ")}]` : n.motion ? `, ${n.motion}` : ""}`).join("; ")}`
      : `nodes: ${meshNodes.map((n) => `${n.name} ${fmtInt(n.triangles)} triangles`).join(", ")}`,
    ...(empties.length
      ? [
          `empties: ${empties.map((n) => `${n.name} at ${fmtP(n.translation)}${n.axis ? ` pointing [${n.axis.join(", ")}]` : ""}`).join("; ")}`,
        ]
      : []),
    ...(f.rig
      ? [
          `skin: ${f.rig.joints} joints (rest pose as bind pose), up to ${f.rig.influences} bones per vertex (JOINTS_0, WEIGHTS_0), linear blend in any player; clips: ${f.rig.clips.length ? f.rig.clips.join(", ") : "none"}`,
        ]
      : []),
    f.normals === "stated"
      ? `normals as the document states them (smooth where stated, flat elsewhere); tangents per vertex, the frame the maps were baked in (a viewer reads the file's TANGENT; MikkTSpace not assumed); open edges ${f.openEdges}`
      : `flat facet normals; tangents written (the bake's own UV frame, so the normal map reads as baked); open edges ${f.openEdges}`,
    ...warnings.map((w) => `WARNING: ${w}`),
    ...notes.map((n) => `note: ${n}`),
    `${ms} ms. Next: read it back with readGlb(bytes) to check it, or look at it with Studio.readMesh(file) in textured mode.`,
  ];
  return lines.join("\n");
}

// ------------------------------------------------------------------ rig (skin, joints, clips)

type Q4 = [number, number, number, number];
const qmul = (a: Q4, b: Q4): Q4 => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qconj = (q: Q4): Q4 => [-q[0], -q[1], -q[2], q[3]];
const qrot = (q: Q4, v: number[]): V3 => {
  const r = qmul(qmul(q, [v[0], v[1], v[2], 0]), qconj(q));
  return [r[0], r[1], r[2]];
};
/** Column-major 4x4 of rotation q then translation t. */
function mat4Of(q: Q4, t: number[]): number[] {
  const x = qrot(q, [1, 0, 0]),
    y = qrot(q, [0, 1, 0]),
    z = qrot(q, [0, 0, 1]);
  return [...x, 0, ...y, 0, ...z, 0, t[0], t[1], t[2], 1];
}

function rigFacts(rig: GlbRig): NonNullable<GlbFacts["rig"]> {
  let influences = 0;
  for (let v = 0; v < rig.joints.length / 4; v++) {
    let n = 0;
    for (let j = 0; j < 4; j++)
      if (rig.joints[v * 4 + j] >= 0 && rig.shares[v * 4 + j] > 0) n++;
    influences = Math.max(influences, n);
  }
  return {
    joints: rig.bones.length,
    influences,
    clips: (rig.clips ?? []).map((c) => c.name),
  };
}

/** Joint nodes under the root, the skin with inverse bind matrices, and clips as rotation channels. */
function writeRig(
  rig: GlbRig,
  outP: (v: ArrayLike<number>) => V3,
  nodes: Record<string, unknown>[],
  rootIndex: number,
  skins: Record<string, unknown>[],
  animations: Record<string, unknown>[],
  acc: (
    d: ArrayBufferView,
    type: string,
    ct: number,
    n: number,
    extra?: object,
  ) => number,
): void {
  const first = nodes.length;
  const heads = rig.bones.map((b) => outP(b.head));
  const f3 = (v: number[]) => v.map((x) => Math.fround(x));
  const local = (i: number): { t: V3; q: Q4 } => {
    const b = rig.bones[i];
    if (b.parent < 0) return { t: heads[i], q: b.rotation };
    const p = rig.bones[b.parent];
    const d = [0, 1, 2].map((k) => heads[i][k] - heads[b.parent][k]);
    return {
      t: qrot(qconj(p.rotation), d),
      q: qmul(qconj(p.rotation), b.rotation),
    };
  };
  rig.bones.forEach((b, i) => {
    const l = local(i);
    const children = rig.bones
      .map((c, k) => (c.parent === i ? first + k : -1))
      .filter((k) => k >= 0);
    nodes.push({
      name: b.name,
      translation: f3(l.t),
      rotation: f3(l.q),
      ...(children.length ? { children } : {}),
    });
    if (b.parent < 0) (nodes[rootIndex].children as number[]).push(first + i);
  });
  // inverse bind: the rest world frame of each joint, inverted (the mesh sits at the file origin)
  const ibm = new Float32Array(rig.bones.length * 16);
  rig.bones.forEach((b, i) => {
    const qi = qconj(b.rotation);
    const t = qrot(qi, heads[i]).map((x) => -x);
    ibm.set(mat4Of(qi, t), i * 16);
  });
  const roots = rig.bones.flatMap((b, i) => (b.parent < 0 ? [first + i] : []));
  skins.push({
    name: "skin",
    joints: rig.bones.map((_, i) => first + i),
    inverseBindMatrices: acc(ibm, "MAT4", 5126, rig.bones.length),
    ...(roots.length === 1 ? { skeleton: roots[0] } : {}),
  });
  for (const c of rig.clips ?? []) {
    if (c.rotations.length !== rig.bones.length)
      throw new Error(
        `glb: clip "${c.name}" has rotations for ${c.rotations.length} bones, the rig ${rig.bones.length}`,
      );
    const times = new Float32Array(c.times);
    const input = acc(times, "SCALAR", 5126, times.length, {
      min: [times[0]],
      max: [times[times.length - 1]],
    });
    const samplers: Record<string, unknown>[] = [];
    const channels: Record<string, unknown>[] = [];
    rig.bones.forEach((_, i) => {
      const r = c.rotations[i];
      if (r.length !== times.length)
        throw new Error(
          `glb: clip "${c.name}" bone ${rig.bones[i].name}: ${r.length} rotations for ${times.length} keys`,
        );
      samplers.push({
        input,
        output: acc(new Float32Array(r.flat()), "VEC4", 5126, r.length),
        interpolation: "LINEAR",
      });
      channels.push({
        sampler: samplers.length - 1,
        target: { node: first + i, path: "rotation" },
      });
      const mv = c.rootMoves?.[i];
      if (rig.bones[i].parent < 0 && mv) {
        samplers.push({
          input,
          output: acc(
            new Float32Array(mv.flatMap((p) => outP(p))),
            "VEC3",
            5126,
            mv.length,
          ),
          interpolation: "LINEAR",
        });
        channels.push({
          sampler: samplers.length - 1,
          target: { node: first + i, path: "translation" },
        });
      }
    });
    // corrective weights: one weights channel on the skinned mesh's node
    const mw = c.morphWeights;
    const meshNode = nodes.findIndex(
      (n) => n.skin === 0 && n.mesh !== undefined,
    );
    if (mw && mw.times.length && meshNode >= 0) {
      const wt = new Float32Array(mw.times);
      samplers.push({
        input: acc(wt, "SCALAR", 5126, wt.length, {
          min: [wt[0]],
          max: [wt[wt.length - 1]],
        }),
        output: acc(
          new Float32Array(mw.values.flat()),
          "SCALAR",
          5126,
          mw.values.flat().length,
        ),
        interpolation: "LINEAR",
      });
      channels.push({
        sampler: samplers.length - 1,
        target: { node: meshNode, path: "weights" },
      });
    }
    animations.push({ name: c.name, samplers, channels });
  }
}

// ------------------------------------------------------------------ reader

/** A skinned file's rig as read: enough to pose the loaded mesh (rig/ `poseGlb`). */
export interface GlbRigRead {
  /** Joints in skin order: name, parent joint (-1: under no joint), local rest translation and rotation. */
  bones: {
    name: string;
    parent: number;
    translation: [number, number, number];
    rotation: [number, number, number, number];
  }[];
  /** Column-major 4x4 per joint. */
  inverseBind: number[];
  /** The skinned mesh, welded as in the file: positions, triangle indices, four joints and weights per vertex. */
  positions: number[];
  indices: number[];
  joints: number[];
  weights: number[];
  clips: {
    name: string;
    channels: {
      bone: number;
      path: "rotation" | "translation";
      times: number[];
      values: number[];
    }[];
    /** The skinned mesh's morph weights over time, when the clip drives them. */
    morphWeights?: { times: number[]; values: number[] };
  }[];
  /** The skinned mesh's morph targets, offsets per written vertex (absent: none). */
  targets?: { name: string; offsets: number[] }[];
}

export interface GlbRead {
  /** Present when the file has a skin. */
  rig?: GlbRigRead;
  facts: GlbFacts;
  /** Structural faults found; empty when the file is sound. */
  problems: string[];
  json: Record<string, any>;
  reply: string;
}

const COMPONENT: Record<number, { size: number; read: string }> = {
  5120: { size: 1, read: "getInt8" },
  5121: { size: 1, read: "getUint8" },
  5122: { size: 2, read: "getInt16" },
  5123: { size: 2, read: "getUint16" },
  5125: { size: 4, read: "getUint32" },
  5126: { size: 4, read: "getFloat32" },
};
const WIDTH: Record<string, number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT4: 16,
};

/**
 * Loads a .glb back and checks its structure: header and chunks, buffer views inside the buffer,
 * accessors inside their views, POSITION bounds equal to the data, indices in range, unit normals
 * and tangents, every image decoding (PNG or JPEG). Gives the same facts as `writeGlb`: nodes with
 * their pivots, axes and motions, empties, the frame and the origin.
 */
export function readGlb(bytes: Uint8Array): GlbRead {
  const problems: string[] = [];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fail = (m: string): never => {
    throw new Error(`glb read: ${m}`);
  };
  if (bytes.byteLength < 20) fail(`${bytes.byteLength} bytes is too short`);
  if (dv.getUint32(0, true) !== 0x46546c67) fail("no glTF magic");
  if (dv.getUint32(4, true) !== 2)
    fail(`version ${dv.getUint32(4, true)}, not 2`);
  if (dv.getUint32(8, true) !== bytes.byteLength)
    problems.push(
      `header length ${dv.getUint32(8, true)} is not the file's ${bytes.byteLength} bytes`,
    );
  const jsLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a) fail("first chunk is not JSON");
  if (jsLen % 4) problems.push("JSON chunk length is not a multiple of 4");
  const json = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + jsLen)),
  ) as Record<string, any>;
  let bin: Uint8Array = new Uint8Array(0);
  const o = 20 + jsLen;
  if (o + 8 <= bytes.byteLength) {
    const bl = dv.getUint32(o, true);
    if (dv.getUint32(o + 4, true) !== 0x004e4942)
      problems.push("second chunk is not BIN");
    bin = bytes.subarray(o + 8, o + 8 + bl);
    if (bin.byteLength !== bl)
      problems.push(`BIN chunk says ${bl} bytes, ${bin.byteLength} present`);
  }
  if (json.asset?.version !== "2.0")
    problems.push(`asset.version ${json.asset?.version}, not "2.0"`);
  const buffers = json.buffers ?? [];
  if (buffers.length !== 1 || buffers[0].uri !== undefined)
    problems.push("expected one buffer, the BIN chunk");
  else if (buffers[0].byteLength > bin.byteLength)
    problems.push(
      `buffer 0 says ${buffers[0].byteLength} bytes, the BIN chunk has ${bin.byteLength}`,
    );
  const views: any[] = json.bufferViews ?? [];
  views.forEach((v, i) => {
    if ((v.byteOffset ?? 0) + v.byteLength > bin.byteLength)
      problems.push(`bufferView ${i} runs past the buffer`);
  });
  const bdv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const accessors: any[] = json.accessors ?? [];
  const readAcc = (i: number): number[] | null => {
    const a = accessors[i];
    if (!a) {
      problems.push(`accessor ${i} is missing`);
      return null;
    }
    const c = COMPONENT[a.componentType];
    const w = WIDTH[a.type];
    const v = views[a.bufferView];
    if (!c || !w || !v) {
      problems.push(`accessor ${i}: bad component type, type or view`);
      return null;
    }
    const stride = v.byteStride ?? c.size * w;
    const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    if (start % c.size)
      problems.push(`accessor ${i}: offset ${start} not aligned to ${c.size}`);
    const need = (a.count - 1) * stride + c.size * w;
    if ((a.byteOffset ?? 0) + need > v.byteLength) {
      problems.push(`accessor ${i} runs past bufferView ${a.bufferView}`);
      return null;
    }
    const out = new Array<number>(a.count * w);
    const rd = (bdv as any)[c.read].bind(bdv) as (
      o: number,
      le: boolean,
    ) => number;
    for (let e = 0; e < a.count; e++)
      for (let k = 0; k < w; k++)
        out[e * w + k] = rd(start + e * stride + k * c.size, true);
    return out;
  };

  // nodes: world translation of each node (translations only; rotation and scale are reported)
  const nodes: any[] = json.nodes ?? [];
  const parent = new Map<number, number>();
  // joints of a skin may turn (their rotations are the rig's); other nodes carry translations only
  const skinJ: number[] = json.skins?.[0]?.joints ?? [];
  const jointSet = new Set<number>(skinJ);
  if ((json.skins?.length ?? 0) > 1)
    problems.push(`${json.skins.length} skins; the reader reads the first`);
  nodes.forEach((n, i) => {
    for (const c of n.children ?? []) {
      if (!nodes[c]) problems.push(`node ${i} has a missing child ${c}`);
      parent.set(c, i);
    }
    if (jointSet.has(i)) {
      if (n.scale || n.matrix)
        problems.push(`joint ${i} "${n.name}" has a scale or matrix`);
    } else if (n.rotation || n.scale || n.matrix)
      problems.push(
        `node ${i} "${n.name}" has a rotation, scale or matrix (the reader adds translations only)`,
      );
  });
  const worldTr = (i: number): number[] => {
    const t = nodes[i]?.translation ?? [0, 0, 0];
    const p = parent.get(i);
    if (p === undefined) return t;
    const pt = worldTr(p);
    return [t[0] + pt[0], t[1] + pt[1], t[2] + pt[2]];
  };

  const textures: any[] = json.textures ?? [];
  const images: any[] = json.images ?? [];
  const materialsJ: any[] = json.materials ?? [];
  const meshesJ: any[] = json.meshes ?? [];
  const matTris = new Array(materialsJ.length).fill(0);
  const world: WorldPart[] = [];
  const nodeFacts: GlbFacts["nodes"] = [];
  let triangles = 0,
    vertices = 0,
    hasTangents = true;
  let colourLo = Infinity,
    colourHi = -Infinity,
    colourN = 0;
  const skinned: {
    pos: number[];
    idx: number[];
    joints: number[];
    weights: number[];
  } = { pos: [], idx: [], joints: [], weights: [] };
  const morphLargest = new Map<string, number>();
  const skinnedTargets = new Map<string, number[]>();
  nodes.forEach((n, ni) => {
    if (n.mesh === undefined) {
      // a named point: no mesh, no children (a joint is not one)
      if (!n.children?.length && !jointSet.has(ni)) {
        const tr = worldTr(ni);
        nodeFacts.push({
          name: n.name ?? `node${ni}`,
          triangles: 0,
          translation: [tr[0], tr[1], tr[2]],
          ...(n.extras?.axis ? { axis: n.extras.axis } : {}),
          empty: true,
        });
      }
      return;
    }
    const m = meshesJ[n.mesh];
    if (!m) {
      problems.push(`node ${ni} names a missing mesh ${n.mesh}`);
      return;
    }
    const tr = worldTr(ni);
    let nodeTris = 0;
    for (const [pi, p] of (m.primitives as any[]).entries()) {
      const what = `mesh "${m.name}" primitive ${pi}`;
      if ((p.mode ?? 4) !== 4) problems.push(`${what}: not triangles`);
      const posA = accessors[p.attributes?.POSITION];
      const pos = readAcc(p.attributes?.POSITION);
      if (!pos || !posA) {
        problems.push(`${what}: no POSITION`);
        continue;
      }
      const vc = posA.count;
      if (!posA.min || !posA.max)
        problems.push(`${what}: POSITION has no min and max`);
      else
        for (let q = 0; q < 3; q++) {
          let lo = Infinity,
            hi = -Infinity;
          for (let i = 0; i < vc; i++) {
            lo = Math.min(lo, pos[i * 3 + q]);
            hi = Math.max(hi, pos[i * 3 + q]);
          }
          if (
            lo !== Math.fround(posA.min[q]) ||
            hi !== Math.fround(posA.max[q])
          )
            problems.push(
              `${what}: POSITION bounds ${posA.min[q]}..${posA.max[q]} on axis ${q} are not the data's ${lo}..${hi}`,
            );
        }
      // morph targets: one POSITION per target, as many as the mesh names, same count as POSITION
      const tg = (p.targets ?? []) as any[];
      const tnames: string[] = m.extras?.targetNames ?? [];
      if (tg.length && tnames.length !== tg.length)
        problems.push(
          `${what}: ${tg.length} morph targets but ${tnames.length} target names`,
        );
      tg.forEach((t, ti) => {
        const a = accessors[t?.POSITION];
        const d = readAcc(t?.POSITION);
        if (!a || !d || a.count !== vc) {
          problems.push(
            `${what}: morph target ${ti} POSITION count ${a?.count} is not ${vc}`,
          );
          return;
        }
        let l = 0;
        for (let i = 0; i < vc; i++)
          l = Math.max(l, Math.hypot(d[i * 3], d[i * 3 + 1], d[i * 3 + 2]));
        const name = tnames[ti] ?? `target${ti}`;
        morphLargest.set(name, Math.max(morphLargest.get(name) ?? 0, l));
      });
      const atts: [string, number][] = [
        ["NORMAL", 3],
        ["TANGENT", 4],
        ["TEXCOORD_0", 2],
      ];
      if (p.attributes?.TEXCOORD_1 !== undefined) atts.push(["TEXCOORD_1", 2]);
      // the vertex weight (`_SWAY`; COLOR_0's red in files written before it): its range
      const swayAtt =
        p.attributes?._SWAY !== undefined
          ? p.attributes._SWAY
          : p.attributes?.COLOR_0;
      if (swayAtt !== undefined) {
        const d = readAcc(swayAtt);
        if (d) {
          const w = WIDTH[accessors[swayAtt].type] ?? 4;
          for (let i = 0; i < d.length; i += w) {
            colourLo = Math.min(colourLo, d[i]);
            colourHi = Math.max(colourHi, d[i]);
            colourN++;
          }
        }
      }
      for (const [att, wantW] of atts) {
        const ai = p.attributes?.[att];
        if (ai === undefined) {
          if (att === "TANGENT") hasTangents = false;
          else problems.push(`${what}: no ${att}`);
          continue;
        }
        const a = accessors[ai];
        if (a?.count !== vc)
          problems.push(`${what}: ${att} count ${a?.count} is not ${vc}`);
        const d = readAcc(ai);
        if (!d) continue;
        if (WIDTH[a.type] !== wantW)
          problems.push(`${what}: ${att} is ${a.type}`);
        if (att === "NORMAL" || att === "TANGENT") {
          let bad = 0;
          for (let i = 0; i < vc; i++) {
            const l = Math.hypot(
              d[i * wantW],
              d[i * wantW + 1],
              d[i * wantW + 2],
            );
            if (Math.abs(l - 1) > 1e-3) bad++;
            if (att === "TANGENT" && Math.abs(d[i * 4 + 3]) !== 1) bad++;
          }
          if (bad) problems.push(`${what}: ${bad} ${att} values not unit`);
        } else if (d.some((x) => !Number.isFinite(x)))
          problems.push(`${what}: ${att} not finite`);
      }
      let idx: number[];
      if (p.indices === undefined) idx = [...Array(vc).keys()];
      else {
        const d = readAcc(p.indices);
        if (!d) continue;
        idx = d;
      }
      if (idx.length % 3)
        problems.push(`${what}: index count not a multiple of 3`);
      let out = 0;
      for (const i of idx) if (i < 0 || i >= vc) out++;
      if (out)
        problems.push(`${what}: ${out} indices out of range 0..${vc - 1}`);
      const nt = Math.floor(idx.length / 3);
      if (p.material === undefined || !materialsJ[p.material])
        problems.push(`${what}: missing material`);
      else {
        matTris[p.material] += nt;
        const mj = materialsJ[p.material];
        for (const r of [
          mj.pbrMetallicRoughness?.baseColorTexture,
          mj.emissiveTexture,
          mj.normalTexture,
          mj.occlusionTexture,
          mj.pbrMetallicRoughness?.metallicRoughnessTexture,
        ])
          if (
            r?.texCoord &&
            p.attributes?.[`TEXCOORD_${r.texCoord}`] === undefined
          )
            problems.push(
              `${what}: its material reads TEXCOORD_${r.texCoord}, which it does not have`,
            );
      }
      if (n.skin !== undefined) {
        // a skinned primitive: four joints and four weights per vertex, weights summing to 1
        const ja = p.attributes?.JOINTS_0,
          wa = p.attributes?.WEIGHTS_0;
        const jd = ja === undefined ? null : readAcc(ja),
          wd = wa === undefined ? null : readAcc(wa);
        if (!jd || !wd || jd.length !== vc * 4 || wd.length !== vc * 4)
          problems.push(
            `${what}: skinned without JOINTS_0 and WEIGHTS_0 for each vertex`,
          );
        else {
          let badSum = 0,
            badJoint = 0;
          for (let i = 0; i < vc; i++) {
            const s = wd[i * 4] + wd[i * 4 + 1] + wd[i * 4 + 2] + wd[i * 4 + 3];
            if (Math.abs(s - 1) > 2e-3) badSum++;
            for (let j = 0; j < 4; j++)
              if (wd[i * 4 + j] > 0 && jd[i * 4 + j] >= skinJ.length)
                badJoint++;
          }
          if (badSum)
            problems.push(
              `${what}: ${badSum} vertices with weights not summing to 1`,
            );
          if (badJoint)
            problems.push(
              `${what}: ${badJoint} weights name a joint the skin does not have`,
            );
          const base = skinned.pos.length / 3;
          // morph targets of the skinned mesh, read back so a posed file can apply them
          tg.forEach((t, ti) => {
            const d = readAcc(t?.POSITION);
            if (!d || d.length !== vc * 3) return;
            const name = tnames[ti] ?? `target${ti}`;
            let e = skinnedTargets.get(name);
            if (!e) skinnedTargets.set(name, (e = new Array(base * 3).fill(0)));
            for (const x of d) e.push(x);
          });
          for (const x of pos) skinned.pos.push(x);
          for (const i of idx) skinned.idx.push(i + base);
          for (const x of jd) skinned.joints.push(x);
          for (const x of wd) skinned.weights.push(x);
        }
      }
      triangles += nt;
      vertices += vc;
      nodeTris += nt;
      world.push({ pos: Float32Array.from(pos), idx, tr });
    }
    nodeFacts.push({
      name: n.name ?? `node${ni}`,
      triangles: nodeTris,
      translation: [tr[0], tr[1], tr[2]],
      ...(n.extras?.axis ? { axis: n.extras.axis } : {}),
      ...(n.extras?.motion ? { motion: n.extras.motion } : {}),
    });
  });

  // textures and images (PNG or JPEG)
  const texFacts: GlbFacts["textures"] = [];
  images.forEach((im, i) => {
    const v = views[im.bufferView];
    if (!v) {
      problems.push(`image ${i} has no bufferView`);
      return;
    }
    const data = bin.subarray(
      v.byteOffset ?? 0,
      (v.byteOffset ?? 0) + v.byteLength,
    );
    if (im.mimeType !== "image/png" && im.mimeType !== "image/jpeg")
      problems.push(`image ${i}: ${im.mimeType}, not image/png or image/jpeg`);
    try {
      const png =
        im.mimeType === "image/jpeg" ? readImage(data) : decodePNG(data);
      texFacts.push({
        name: im.name ?? `image${i}`,
        width: png.width,
        height: png.height,
        bytes: data.byteLength,
      });
    } catch (e) {
      problems.push(`image ${i} does not decode: ${(e as Error).message}`);
    }
  });
  textures.forEach((t, i) => {
    if (!images[t.source]) problems.push(`texture ${i} names a missing image`);
    if (t.sampler !== undefined && !json.samplers?.[t.sampler])
      problems.push(`texture ${i} names a missing sampler`);
  });
  const texRef = (r: any, what: string) => {
    if (r && !textures[r.index])
      problems.push(`${what} names a missing texture ${r.index}`);
  };
  const matFacts: GlbFacts["materials"] = materialsJ.map((m, i) => {
    const pbr = m.pbrMetallicRoughness ?? {};
    texRef(pbr.baseColorTexture, `material ${i} base colour`);
    texRef(pbr.metallicRoughnessTexture, `material ${i} metallic-roughness`);
    texRef(m.normalTexture, `material ${i} normal`);
    texRef(m.occlusionTexture, `material ${i} occlusion`);
    texRef(m.emissiveTexture, `material ${i} emissive`);
    const kind: MaterialKind =
      m.extras?.kind ??
      (m.alphaMode === "BLEND"
        ? "glass"
        : m.emissiveTexture && m.extensions?.KHR_materials_emissive_strength
          ? "emissive"
          : "opaque");
    const f: GlbFacts["materials"][number] = {
      name: m.name ?? `material${i}`,
      kind,
      triangles: matTris[i],
    };
    if (kind === "glass") {
      const c = pbr.baseColorFactor ?? [1, 1, 1, 1];
      f.alpha = m.extras?.alpha ?? c[3];
      f.tint = hexOf(c.slice(0, 3).map(linearToSrgb));
      f.transmission =
        m.extensions?.KHR_materials_transmission?.transmissionFactor ?? 0;
      if (m.extras?.ownMap) f.ownMap = m.extras.ownMap;
      if (m.alphaMode !== "BLEND")
        problems.push(`material ${i} is glass but not alpha blend`);
    }
    if (kind === "emissive")
      f.emissiveStrength = m.emissiveTexture
        ? (m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1)
        : 0;
    const cc = m.extensions?.KHR_materials_clearcoat;
    if (cc) f.clearcoat = cc.clearcoatFactor ?? 0;
    return f;
  });
  const samplers = ((json.samplers ?? []) as any[]).map((s) => ({
    mag: s.magFilter,
    min: s.minFilter,
  }));
  // the skin: joints, inverse bind matrices, clips
  let rig: GlbRigRead | undefined;
  if (skinJ.length) {
    const slot = new Map<number, number>(skinJ.map((nj, i) => [nj, i]));
    const ib =
      json.skins[0].inverseBindMatrices === undefined
        ? null
        : readAcc(json.skins[0].inverseBindMatrices);
    if (!ib || ib.length !== skinJ.length * 16)
      problems.push("the skin has no inverse bind matrix for each joint");
    if (!skinned.pos.length) problems.push("a skin, but no skinned mesh");
    const clips: GlbRigRead["clips"] = ((json.animations ?? []) as any[]).map(
      (a, ai) => ({
        name: a.name ?? `clip${ai}`,
        ...(() => {
          // a weights channel on the skinned mesh's node: the clip drives its morph targets
          const c = ((a.channels ?? []) as any[]).find(
            (x) =>
              x.target?.path === "weights" &&
              nodes[x.target?.node]?.skin !== undefined,
          );
          const s = c ? a.samplers?.[c.sampler] : null;
          const times = s ? readAcc(s.input) : null;
          const values = s ? readAcc(s.output) : null;
          if (!times || !values) return {};
          if (values.length !== times.length * skinnedTargets.size)
            problems.push(
              `clip "${a.name}": morph weights ${values.length} for ${times.length} keys and ${skinnedTargets.size} targets`,
            );
          return { morphWeights: { times, values } };
        })(),
        channels: ((a.channels ?? []) as any[]).flatMap((c) => {
          const s = a.samplers?.[c.sampler];
          const bone = slot.get(c.target?.node);
          const path = c.target?.path;
          if (path === "weights" && nodes[c.target?.node]?.skin !== undefined)
            return [];
          if (
            !s ||
            bone === undefined ||
            (path !== "rotation" && path !== "translation")
          ) {
            problems.push(
              `clip "${a.name}": a channel on node ${c.target?.node} (${path}) the reader does not play`,
            );
            return [];
          }
          const times = readAcc(s.input),
            values = readAcc(s.output);
          if (!times || !values) return [];
          if (values.length !== times.length * (path === "rotation" ? 4 : 3))
            problems.push(
              `clip "${a.name}": ${path} of ${nodes[c.target.node].name} has ${values.length} values for ${times.length} keys`,
            );
          return [{ bone, path, times, values }];
        }),
      }),
    );
    rig = {
      bones: skinJ.map((nj) => {
        const n = nodes[nj] ?? {};
        const p = parent.get(nj);
        return {
          name: n.name ?? `joint${nj}`,
          parent: p !== undefined && slot.has(p) ? slot.get(p)! : -1,
          translation: n.translation ?? [0, 0, 0],
          rotation: n.rotation ?? [0, 0, 0, 1],
        };
      }),
      inverseBind: ib ?? [],
      positions: skinned.pos,
      indices: skinned.idx,
      joints: skinned.joints,
      weights: skinned.weights,
      clips,
      ...(skinnedTargets.size
        ? {
            targets: [...skinnedTargets].map(([name, offsets]) => ({
              name,
              offsets:
                offsets.length < skinned.pos.length
                  ? [
                      ...offsets,
                      ...new Array(skinned.pos.length - offsets.length).fill(0),
                    ]
                  : offsets,
            })),
          }
        : {}),
    };
  }
  const ex = json.asset?.extras ?? {};
  const facts: GlbFacts = {
    bytes: bytes.byteLength,
    triangles,
    vertices,
    materials: matFacts,
    textures: texFacts,
    nodes: nodeFacts,
    box_mm: boxOf(world),
    openEdges: openEdgeCount(world),
    samplers,
    hasTangents,
    axes: {
      forward: ex.front ?? "+Z",
      up: ex.up ?? "+Y",
      left: ex.left ?? "+X",
    },
    normals: ex.normals === "stated" ? "stated" : "flat",
    ...(ex.origin !== undefined ? { origin: ex.origin } : {}),
    ...(colourN
      ? {
          colour: {
            vertices: colourN,
            min: Math.round(colourLo * 1000) / 1000,
            max: Math.round(colourHi * 1000) / 1000,
          },
        }
      : {}),
    ...(morphLargest.size
      ? {
          morphs: [...morphLargest].map(([name, l]) => ({
            name,
            largest_mm: Math.round(l * 10000) / 10,
          })),
        }
      : {}),
    ...(rig
      ? {
          rig: {
            joints: rig.bones.length,
            influences: (() => {
              let most = 0;
              for (let v = 0; v < rig.weights.length / 4; v++) {
                let k = 0;
                for (let j = 0; j < 4; j++) if (rig.weights[v * 4 + j] > 0) k++;
                most = Math.max(most, k);
              }
              return most;
            })(),
            clips: rig.clips.map((c) => c.name),
          },
        }
      : {}),
  };
  const meshNodes = nodeFacts.filter((n) => !n.empty);
  const empties = nodeFacts.filter((n) => n.empty);
  const reply = [
    `glb read: ${problems.length ? `${problems.length} problem(s)` : "sound"}; ${(facts.bytes / 1e6).toFixed(2)} MB, ${fmtInt(triangles)} triangles, ${fmtInt(vertices)} vertices, ${matFacts.length} materials, ${texFacts.length} textures (${texFacts.map((t) => `${t.name} ${t.width} x ${t.height}`).join(", ")})`,
    `box ${facts.box_mm.size.join(" x ")} mm; nodes ${meshNodes.map((n) => `${n.name} ${fmtInt(n.triangles)}`).join(", ")}; open edges ${facts.openEdges}`,
    ...(facts.morphs
      ? [
          `morph targets: ${facts.morphs.map((x) => `${x.name} (largest ${x.largest_mm} mm)`).join(", ")}`,
        ]
      : []),
    ...(meshNodes.length > 1 || meshNodes.some((n) => n.axis)
      ? [
          `pivots: ${meshNodes.map((n) => `${n.name} ${fmtP(n.translation)}${n.axis ? ` ${n.motion ?? "axis"} [${n.axis.join(", ")}]` : ""}`).join("; ")}`,
        ]
      : []),
    ...(empties.length
      ? [
          `empties: ${empties.map((n) => `${n.name} ${fmtP(n.translation)}`).join("; ")}`,
        ]
      : []),
    ...(facts.rig
      ? [
          `skin: ${facts.rig.joints} joints, up to ${facts.rig.influences} bones per vertex; clips: ${facts.rig.clips.length ? facts.rig.clips.join(", ") : "none"}`,
        ]
      : []),
    `frame: front ${facts.axes.forward}, up ${facts.axes.up}, left ${facts.axes.left}${facts.origin ? `, origin at ${facts.origin}` : ""}; ${facts.normals === "stated" ? "stated normals" : "flat normals"}`,
    ...problems.slice(0, 20).map((p) => `PROBLEM: ${p}`),
  ].join("\n");
  return { ...(rig ? { rig } : {}), facts, problems, json, reply };
}

/** Differences between two fact sets (a write and its read back); empty when they agree. */
export function compareGlbFacts(a: GlbFacts, b: GlbFacts): string[] {
  const out: string[] = [];
  const eq = (what: string, x: unknown, y: unknown) => {
    if (JSON.stringify(x) !== JSON.stringify(y))
      out.push(`${what}: ${JSON.stringify(x)} against ${JSON.stringify(y)}`);
  };
  eq("bytes", a.bytes, b.bytes);
  eq("triangles", a.triangles, b.triangles);
  eq("vertices", a.vertices, b.vertices);
  eq("materials", a.materials, b.materials);
  eq("textures", a.textures, b.textures);
  eq("nodes", a.nodes, b.nodes);
  eq("box_mm", a.box_mm, b.box_mm);
  eq("openEdges", a.openEdges, b.openEdges);
  eq("samplers", a.samplers, b.samplers);
  eq("hasTangents", a.hasTangents, b.hasTangents);
  eq("axes", a.axes, b.axes);
  eq("normals", a.normals, b.normals);
  eq("origin", a.origin, b.origin);
  eq("rig", a.rig, b.rig);
  return out;
}

// ---------------------------------------------------------------- the look's mesh from a .glb

/** A .glb's triangles for the look (positions in the scene's frame), as the page's loader read them. */
export interface GlbLookMesh {
  positions: Float32Array;
  indices: Uint32Array;
  /** sRGB 0..1 per triangle: vertex colour (the first corner's) or material colour; null when all white. */
  faceColors: Float32Array | null;
  /** A material has a base colour texture. */
  textured: boolean;
  /** What the cpu renderer draws the textured mode from: per triangle corner, in triangle order. */
  surface: GlbLookSurface;
}

/** The surface of a .glb as the look draws it (glTF 2.0 core material, first UV set). */
export interface GlbLookSurface {
  /** 6 per triangle (TEXCOORD_0), zeros where a primitive has none. */
  uv: Float32Array;
  /** 9 per triangle, world frame, or null when a primitive has no NORMAL. */
  normals: Float32Array | null;
  /** 12 per triangle (TANGENT, xyz turned, w kept), or null when a primitive has none. */
  tangents: Float32Array | null;
  /** Material per triangle: index + 1, 0 for none. */
  matOf: Uint32Array;
  /** The file's materials, as JSON. */
  materials: any[];
  /** Texture index to image index. */
  textures: number[];
  /** Per texture: its sampler magnifies by nearest texel (magFilter 9728). */
  nearest: boolean[];
  /** Image bytes and MIME type by image index (null when not in the binary chunk). */
  images: ({ data: Uint8Array; mime: string } | null)[];
}

const NORM: Record<number, number> = {
  5120: 127,
  5121: 255,
  5122: 32767,
  5123: 65535,
};

/**
 * Reads a .glb's triangle meshes for the look service in Node (package B5; the studio page's
 * GLTFLoader did this before): the default scene's nodes depth first, each node's primitives
 * before its children, positions through the node's world matrix (matrix or TRS, three.js's
 * compose and multiply order) and stored as f32, the first corner's COLOR_0 or else the
 * material's base colour (linear to sRGB) per triangle. Triangles only (mode 4); compressed or
 * sparse geometry is refused by name.
 */
export function glbLookMesh(bytes: Uint8Array): GlbLookMesh {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fail = (m: string): never => {
    throw new Error(`glb: ${m}`);
  };
  if (bytes.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67)
    fail("not a .glb file (no glTF magic)");
  const jsLen = dv.getUint32(12, true);
  const json = JSON.parse(
    new TextDecoder().decode(bytes.subarray(20, 20 + jsLen)),
  ) as Record<string, any>;
  for (const ext of json.extensionsRequired ?? [])
    if (
      ext === "KHR_draco_mesh_compression" ||
      ext === "EXT_meshopt_compression"
    )
      fail(`${ext} is not read; export the file without mesh compression`);
  let bin: Uint8Array = new Uint8Array(0);
  const o = 20 + jsLen;
  if (o + 8 <= bytes.byteLength)
    bin = bytes.subarray(o + 8, o + 8 + dv.getUint32(o, true));
  const bdv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const views: any[] = json.bufferViews ?? [];
  const accessors: any[] = json.accessors ?? [];
  const read = (i: number): { v: number[]; w: number; count: number } => {
    const a = accessors[i];
    const c = a && COMPONENT[a.componentType];
    const w = a && WIDTH[a.type];
    if (!a || !c || !w) return fail(`accessor ${i} is missing or bad`);
    if (a.sparse)
      fail(`accessor ${i} is sparse; sparse accessors are not read`);
    const v = new Array<number>(a.count * w).fill(0);
    if (a.bufferView !== undefined) {
      const bv = views[a.bufferView];
      const stride = bv.byteStride ?? c.size * w;
      const start = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
      const rd = (bdv as any)[c.read].bind(bdv) as (
        o: number,
        le: boolean,
      ) => number;
      for (let e = 0; e < a.count; e++)
        for (let k = 0; k < w; k++)
          v[e * w + k] = rd(start + e * stride + k * c.size, true);
    }
    if (a.normalized && NORM[a.componentType]) {
      const n = NORM[a.componentType];
      for (let k = 0; k < v.length; k++) v[k] = Math.max(v[k] / n, -1);
    }
    return { v, w, count: a.count };
  };
  type M = number[]; // column-major 4 x 4, as three.js
  const compose = (t: number[], q: number[], s: number[]): M => {
    const [x, y, z, w] = q;
    const x2 = x + x,
      y2 = y + y,
      z2 = z + z;
    const xx = x * x2,
      xy = x * y2,
      xz = x * z2;
    const yy = y * y2,
      yz = y * z2,
      zz = z * z2;
    const wx = w * x2,
      wy = w * y2,
      wz = w * z2;
    const [sx, sy, sz] = s;
    return [
      (1 - (yy + zz)) * sx,
      (xy + wz) * sx,
      (xz - wy) * sx,
      0,
      (xy - wz) * sy,
      (1 - (xx + zz)) * sy,
      (yz + wx) * sy,
      0,
      (xz + wy) * sz,
      (yz - wx) * sz,
      (1 - (xx + yy)) * sz,
      0,
      t[0],
      t[1],
      t[2],
      1,
    ];
  };
  const mul = (a: M, b: M): M => {
    const r = new Array<number>(16);
    for (let col = 0; col < 4; col++)
      for (let row = 0; row < 4; row++)
        r[col * 4 + row] =
          a[row] * b[col * 4] +
          a[4 + row] * b[col * 4 + 1] +
          a[8 + row] * b[col * 4 + 2] +
          a[12 + row] * b[col * 4 + 3];
    return r;
  };
  const toSrgb = (c: number) =>
    c < 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 0.41666) - 0.055;
  const nodes: any[] = json.nodes ?? [];
  const meshes: any[] = json.meshes ?? [];
  const materials: any[] = json.materials ?? [];
  const pos: number[] = [],
    idx: number[] = [],
    cols: number[] = [];
  const uvs: number[] = [],
    nrms: number[] = [],
    tans: number[] = [],
    matOf: number[] = [];
  let allNormals = true,
    allTangents = true;
  let hasColor = false,
    hasTexture = false;
  const visit = (ni: number, parent: M) => {
    const n = nodes[ni];
    if (!n) fail(`node ${ni} is missing`);
    const local: M = n.matrix
      ? n.matrix.slice()
      : compose(
          n.translation ?? [0, 0, 0],
          n.rotation ?? [0, 0, 0, 1],
          n.scale ?? [1, 1, 1],
        );
    const e = mul(parent, local);
    if (n.mesh !== undefined)
      for (const p of meshes[n.mesh]?.primitives ?? []) {
        if ((p.mode ?? 4) !== 4) continue;
        if (p.attributes?.POSITION === undefined) continue;
        if (p.extensions?.KHR_draco_mesh_compression)
          fail(
            "KHR_draco_mesh_compression is not read; export without mesh compression",
          );
        const P = read(p.attributes.POSITION);
        const base = pos.length / 3;
        for (let i = 0; i < P.count; i++) {
          const x = P.v[i * 3],
            y = P.v[i * 3 + 1],
            z = P.v[i * 3 + 2];
          const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
          pos.push(
            (e[0] * x + e[4] * y + e[8] * z + e[12]) * w,
            (e[1] * x + e[5] * y + e[9] * z + e[13]) * w,
            (e[2] * x + e[6] * y + e[10] * z + e[14]) * w,
          );
        }
        const ind =
          p.indices !== undefined
            ? read(p.indices).v
            : Array.from({ length: P.count }, (_, i) => i);
        const UV =
          p.attributes.TEXCOORD_0 !== undefined
            ? read(p.attributes.TEXCOORD_0)
            : null;
        const N =
          p.attributes.NORMAL !== undefined ? read(p.attributes.NORMAL) : null;
        const TG =
          p.attributes.TANGENT !== undefined
            ? read(p.attributes.TANGENT)
            : null;
        if (!N) allNormals = false;
        if (!TG) allTangents = false;
        // the normal matrix: the inverse transpose of the upper 3 x 3
        const [a0, a1, a2, b0, b1, b2, c0, c1, c2] = [
          e[0],
          e[1],
          e[2],
          e[4],
          e[5],
          e[6],
          e[8],
          e[9],
          e[10],
        ];
        const det =
          a0 * (b1 * c2 - b2 * c1) -
          b0 * (a1 * c2 - a2 * c1) +
          c0 * (a1 * b2 - a2 * b1);
        const id = det === 0 ? 0 : 1 / det;
        const nm = [
          (b1 * c2 - b2 * c1) * id,
          (b2 * c0 - b0 * c2) * id,
          (b0 * c1 - b1 * c0) * id,
          (a2 * c1 - a1 * c2) * id,
          (a0 * c2 - a2 * c0) * id,
          (a1 * c0 - a0 * c1) * id,
          (a1 * b2 - a2 * b1) * id,
          (a2 * b0 - a0 * b2) * id,
          (a0 * b1 - a1 * b0) * id,
        ];
        const corner = (vi: number) => {
          if (UV) uvs.push(UV.v[vi * 2], UV.v[vi * 2 + 1]);
          else uvs.push(0, 0);
          if (N) {
            const x = N.v[vi * 3],
              y = N.v[vi * 3 + 1],
              z = N.v[vi * 3 + 2];
            const q = [
              nm[0] * x + nm[1] * y + nm[2] * z,
              nm[3] * x + nm[4] * y + nm[5] * z,
              nm[6] * x + nm[7] * y + nm[8] * z,
            ];
            const l = Math.hypot(q[0], q[1], q[2]) || 1;
            nrms.push(q[0] / l, q[1] / l, q[2] / l);
          } else nrms.push(0, 0, 1);
          if (TG) {
            const x = TG.v[vi * 4],
              y = TG.v[vi * 4 + 1],
              z = TG.v[vi * 4 + 2];
            tans.push(
              e[0] * x + e[4] * y + e[8] * z,
              e[1] * x + e[5] * y + e[9] * z,
              e[2] * x + e[6] * y + e[10] * z,
              TG.v[vi * 4 + 3],
            );
          } else tans.push(1, 0, 0, 1);
        };
        const mat = p.material !== undefined ? materials[p.material] : null;
        if (mat?.pbrMetallicRoughness?.baseColorTexture) hasTexture = true;
        const f = mat?.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
        const mc = [toSrgb(f[0]), toSrgb(f[1]), toSrgb(f[2])];
        const C =
          p.attributes.COLOR_0 !== undefined
            ? read(p.attributes.COLOR_0)
            : null;
        for (let t = 0; t + 2 < ind.length; t += 3) {
          idx.push(base + ind[t], base + ind[t + 1], base + ind[t + 2]);
          for (let k = 0; k < 3; k++) corner(ind[t + k]);
          matOf.push(p.material !== undefined ? p.material + 1 : 0);
          if (C) {
            hasColor = true;
            const k = ind[t] * C.w;
            cols.push(C.v[k], C.v[k + 1], C.v[k + 2]);
          } else {
            cols.push(mc[0], mc[1], mc[2]);
            if (mc[0] < 0.99 || mc[1] < 0.99 || mc[2] < 0.99) hasColor = true;
          }
        }
      }
    for (const c of n.children ?? []) visit(c, e);
  };
  const I: M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const scene = (json.scenes ?? [])[json.scene ?? 0];
  for (const ni of scene?.nodes ?? []) visit(ni, I);
  return {
    positions: Float32Array.from(pos),
    indices: Uint32Array.from(idx),
    faceColors: hasColor ? Float32Array.from(cols) : null,
    textured: hasTexture,
    surface: {
      uv: Float32Array.from(uvs),
      normals: allNormals && idx.length ? Float32Array.from(nrms) : null,
      tangents: allTangents && idx.length ? Float32Array.from(tans) : null,
      matOf: Uint32Array.from(matOf),
      materials,
      textures: (json.textures ?? []).map((t: any) => t.source ?? -1),
      nearest: (json.textures ?? []).map(
        (t: any) => (json.samplers ?? [])[t.sampler]?.magFilter === 9728,
      ),
      images: (json.images ?? []).map((im: any) => {
        if (im.bufferView === undefined) return null;
        const bv = views[im.bufferView];
        const at = bv.byteOffset ?? 0;
        return {
          data: bin.subarray(at, at + bv.byteLength),
          mime: im.mimeType ?? "image/png",
        };
      }),
    },
  };
}
