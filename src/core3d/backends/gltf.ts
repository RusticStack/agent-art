// glTF 2 binary (.glb) out of the 3D toolset, and back in: the export service's file format.
//
// `writeGlb` takes what a build and its surface pass give (the plain mesh, its unwrap, the
// flattened maps, the body owners) and writes one textured file: a primitive per material kind
// that needs its own (opaque, glass with alpha blend, emissive), one shared atlas of PNG maps (base
// colour, occlusion-roughness-metallic, normal, emissive) with LINEAR mip samplers, flat facet
// normals with the bake's own tangents, metres, Y up, front +Z, left +X (the toolset's axes, which
// are glTF's own: nothing is turned). `readGlb` loads a file back, checks its structure and gives
// the same numbers, so a round trip can be compared fact for fact.
//
// Why tangents: the normal maps (relief and baked detail) are drawn in each triangle's own UV frame
// (`surface/normalmap.ts`: X +u, Y toward -v, Z the facet's normal). Writing that frame as TANGENT
// makes every viewer read the map exactly as it was baked, instead of trusting its own MikkTSpace
// to agree. Why flat normals: the surface's maps are baked on flat facets and the studio draws the
// textured model faceted; smooth corner normals would tilt every baked texel.

import fs from "node:fs";
import { parseColor } from "../../base/color.js";
import { decodePNG, encodePNG } from "../../base/png.js";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Flattened } from "../surface/layers.ts";
import type { Colour, Material } from "../surface/materials.ts";
import { tangentFrame, uvAxes } from "../surface/normalmap.ts";
import { bodyOf } from "../surface/select.ts";
import type { UVLayout } from "../surface/unwrap.ts";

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
}

export interface GlbOptions {
  /** Asset name: the root node, the merged mesh and the material names (default "asset"). */
  name?: string;
  /**
   * "merged" (default): one node, one mesh. "bodies": a node per body, named by the body. Or
   * groups: `[{ name: "magazine", bodies: ["mag", "mag_lip"] }]`, each a node; bodies in no group
   * go to a node named after the asset. Separate nodes can be moved and animated later.
   */
  nodes?: "merged" | "bodies" | { name: string; bodies: string[] }[];
  /** Warn when the thinnest chart has fewer texels per mm than this (default 2). */
  texelFloor?: number;
  /** Also write the file here. */
  file?: string;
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
  }[];
  textures: { name: string; width: number; height: number; bytes: number }[];
  nodes: {
    name: string;
    triangles: number;
    translation: [number, number, number];
  }[];
  /** Bounding box over every node, mm: min, max, size. */
  box_mm: { min: number[]; max: number[]; size: number[] };
  /** Edges used by one triangle only (positions within 1 micrometre are one point). */
  openEdges: number;
  /** Samplers as written: magnification and minification filter numbers. */
  samplers: { mag: number; min: number }[];
  hasTangents: boolean;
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

/** The axes stated in every file and reply. */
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
} as const;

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

/**
 * Glass alpha for alpha blend: 1 - 0.8 x transmission, so a viewer without the transmission
 * extension shows a pane as the studio draws it (0.28 for the preset's 0.9).
 */
export const glassAlpha = (transmission: number) =>
  r4(Math.max(0.05, Math.min(1, 1 - 0.8 * transmission)));

type Prim = {
  kind: MaterialKind;
  /** Index into maps.materials for glass and emissive; -1 for opaque. */
  mat: number;
  tris: number[];
};

/** Writes the textured asset as a glTF 2 binary. Throws with the call that works on bad input. */
export function writeGlb(input: GlbInput, opts: GlbOptions = {}): GlbResult {
  const t0 = performance.now();
  const { mesh, layout, maps } = input;
  const name = opts.name ?? "asset";
  const T = mesh.triangles.length / 3;
  if (!(layout.uv.length === T * 6))
    throw new Error(
      `glb: the layout has ${layout.uv.length / 6} triangles of UVs, the mesh ${T}; unwrap this mesh (the plain build the surface ran on) and pass its SurfaceResult`,
    );
  if (maps.materialOfRegion.length !== mesh.regions.length)
    throw new Error(
      `glb: the maps were composed for ${maps.materialOfRegion.length} regions, the mesh has ${mesh.regions.length}; pass the mesh evaluateSurface ran on`,
    );
  const S = maps.size;
  const warnings: string[] = [];
  const notes: string[] = [];

  // ---- bodies and nodes
  const bodyOfTri = new Array<string>(T);
  const bodyOfRegion = mesh.regions.map((r) => bodyOf(r.name, input.owners));
  const bodies: string[] = [];
  for (let t = 0; t < T; t++) {
    const b = bodyOfRegion[mesh.region[t]];
    bodyOfTri[t] = b;
    if (!bodies.includes(b)) bodies.push(b);
  }
  const mode = opts.nodes ?? "merged";
  const nodeNames: string[] = [];
  const nodeOfBody = new Map<string, number>();
  if (mode === "merged") {
    nodeNames.push(name);
    for (const b of bodies) nodeOfBody.set(b, 0);
  } else if (mode === "bodies") {
    for (const b of bodies) {
      nodeOfBody.set(b, nodeNames.length);
      nodeNames.push(b);
    }
  } else {
    if (!Array.isArray(mode) || !mode.length)
      throw new Error(
        `glb: nodes is "merged", "bodies" or groups [{ name, bodies: [...] }]; bodies here: ${bodies.join(", ")}`,
      );
    for (const g of mode) {
      if (!g.name || !Array.isArray(g.bodies) || !g.bodies.length)
        throw new Error(
          `glb: a node group needs a name and bodies, e.g. { name: "bolt", bodies: ["${bodies[0]}"] }`,
        );
      if (nodeNames.includes(g.name))
        throw new Error(`glb: two node groups are named "${g.name}"`);
      const k = nodeNames.length;
      nodeNames.push(g.name);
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
      for (const b of rest) nodeOfBody.set(b, k);
      notes.push(
        `bodies in no group went to node "${restName}": ${rest.join(", ")}`,
      );
    }
  }

  // ---- material kind of each triangle
  const kindOfMat = (k: number): MaterialKind => {
    if (k < 0) return "opaque";
    const m = maps.materials[k].material;
    if (m.glass) return "glass";
    if (m.emissive !== undefined) return "emissive";
    return "opaque";
  };
  const emissiveAny = maps.emissive.some((v, i) => i % 4 !== 3 && v > 0);

  // ---- per triangle geometry: facet normal, tangent frame, UV area
  const P = mesh.positions,
    TR = mesh.triangles,
    UV = layout.uv;
  const axes = uvAxes(mesh, layout, layout.size);
  const fn = new Float64Array(T * 3);
  const tg = new Float64Array(T * 4);
  const degenerate: number[] = [];
  const noUv = new Map<string, number>();
  const triOfBody = new Map<string, number>();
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
      degenerate.push(t);
      continue;
    }
    for (let k = 0; k < 3; k++) fn[t * 3 + k] = n[k] / l;
    const nn = fn.subarray(t * 3, t * 3 + 3);
    const A = axes.subarray(t * 9, t * 9 + 9);
    const fr = A[6] === 0 && A[8] === 0 ? null : tangentFrame(A, nn);
    if (!fr) {
      noUv.set(body, (noUv.get(body) ?? 0) + 1);
      // any direction at right angles to the normal keeps the file valid
      const o = Math.abs(nn[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const d = o[0] * nn[0] + o[1] * nn[1] + o[2] * nn[2];
      const v = [0, 1, 2].map((k) => o[k] - d * nn[k]);
      const vl = Math.hypot(v[0], v[1], v[2]);
      tg.set([v[0] / vl, v[1] / vl, v[2] / vl, 1], t * 4);
      continue;
    }
    const c3 = [
      nn[1] * fr.tg[2] - nn[2] * fr.tg[1],
      nn[2] * fr.tg[0] - nn[0] * fr.tg[2],
      nn[0] * fr.tg[1] - nn[1] * fr.tg[0],
    ];
    const w =
      c3[0] * fr.bt[0] + c3[1] * fr.bt[1] + c3[2] * fr.bt[2] >= 0 ? 1 : -1;
    tg.set([fr.tg[0], fr.tg[1], fr.tg[2], w], t * 4);
  }
  if (degenerate.length)
    notes.push(
      `${degenerate.length} triangles with no area left out (no facet normal)`,
    );
  for (const [body, n] of noUv) {
    const all = triOfBody.get(body) ?? n;
    warnings.push(
      n >= all
        ? `body "${body}" has no unwrap: its ${n} triangles have no area in the UV layout (they show one texel); unwrap the mesh with this body in it`
        : `body "${body}": ${n} of ${all} triangles have no area in the UV layout (they show one texel)`,
    );
  }
  const skip = new Uint8Array(T);
  for (const t of degenerate) skip[t] = 1;

  // ---- primitives per node
  const nodePrims: Prim[][] = nodeNames.map(() => []);
  const primOf = new Map<string, Prim>();
  for (let t = 0; t < T; t++) {
    if (skip[t]) continue;
    const node = nodeOfBody.get(bodyOfTri[t])!;
    const k = maps.materialOfRegion[mesh.region[t]];
    const kind = kindOfMat(k);
    const key = `${node}|${kind}|${kind === "opaque" ? -1 : k}`;
    let p = primOf.get(key);
    if (!p) {
      p = { kind, mat: kind === "opaque" ? -1 : k, tris: [] };
      primOf.set(key, p);
      nodePrims[node].push(p);
    }
    p.tris.push(t);
  }

  // ---- maps as PNG images
  const images: { key: keyof typeof MAP_NAMES; png: Uint8Array }[] = [];
  images.push({ key: "base", png: encodePNG(S, S, maps.baseColor) });
  images.push({ key: "orm", png: encodePNG(S, S, maps.metallicRoughness) });
  if (maps.normal)
    images.push({ key: "normal", png: encodePNG(S, S, maps.normal) });
  else
    warnings.push(
      "no normal map: the surface has no relief and no baked detail, so facets shade flat (add a baked layer or relief if detail was meant)",
    );
  if (emissiveAny)
    images.push({ key: "emissive", png: encodePNG(S, S, maps.emissive) });
  const texOf = (key: keyof typeof MAP_NAMES) =>
    images.findIndex((i) => i.key === key);
  if (maps.bakedHeight)
    notes.push(
      "baked height not written: glTF 2 has no height map; the normal map carries the detail",
    );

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
  const clearcoatSkipped: string[] = [];
  const pbrBase = () => ({
    baseColorTexture: { index: texOf("base") },
    metallicRoughnessTexture: { index: texOf("orm") },
    metallicFactor: 1,
    roughnessFactor: 1,
  });
  const common = () => ({
    occlusionTexture: { index: texOf("orm") },
    ...(texOf("normal") >= 0
      ? { normalTexture: { index: texOf("normal") } }
      : {}),
  });
  const materialFor = (p: Prim): number => {
    const key = `${p.kind}|${p.mat}`;
    if (matIndex.has(key)) return matIndex.get(key)!;
    let json: Record<string, unknown>;
    let fact: GlbFacts["materials"][number];
    if (p.kind === "opaque") {
      const emit = texOf("emissive");
      json = {
        name: uniq(name),
        pbrMetallicRoughness: pbrBase(),
        ...common(),
        // emissive layers on opaque materials glow at strength 1
        ...(emit >= 0
          ? { emissiveTexture: { index: emit }, emissiveFactor: [1, 1, 1] }
          : {}),
      };
      fact = { name: json.name as string, kind: "opaque", triangles: 0 };
      for (const am of maps.materials)
        if (
          am.material.clearcoat &&
          kindOfMat(maps.materials.indexOf(am)) === "opaque"
        )
          clearcoatSkipped.push(am.name);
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
        for (const e of Object.keys(ext)) extensionsUsed.add(e);
        json = {
          name: uniq(`${name}_${am.name.replace(/\*$/, "")}`),
          pbrMetallicRoughness: {
            ...pbrBase(),
            baseColorFactor: [...tintLin, alpha],
          },
          ...common(),
          alphaMode: "BLEND",
          doubleSided: true,
          extensions: ext,
        };
        fact = {
          name: json.name as string,
          kind: "glass",
          triangles: 0,
          alpha,
          tint: hexOf(tint),
          transmission: g.transmission,
        };
      } else {
        const strength = m.emissiveStrength ?? 1;
        const emit = texOf("emissive");
        if (emit < 0)
          warnings.push(
            `material "${am.name}" is emissive but the emissive map is black; it exports without glow`,
          );
        json = {
          name: uniq(`${name}_${am.name.replace(/\*$/, "")}`),
          pbrMetallicRoughness: pbrBase(),
          ...common(),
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
      if (m.clearcoat) clearcoatSkipped.push(am.name);
    }
    json.extras = { kind: fact.kind };
    materials.push(json);
    matFacts.push(fact);
    matIndex.set(key, materials.length - 1);
    return materials.length - 1;
  };
  for (const ps of nodePrims) for (const p of ps) materialFor(p);
  if (clearcoatSkipped.length)
    notes.push(
      `clear coat not written for ${[...new Set(clearcoatSkipped)].join(", ")} (one material per kind; the coat is not in the maps)`,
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

  nodeNames.forEach((nodeName, ni) => {
    const prims = nodePrims[ni];
    // the node sits at the centre of its box (merged: at the origin), so it turns about itself
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (const p of prims)
      for (const t of p.tris)
        for (let k = 0; k < 3; k++) {
          const v = TR[t * 3 + k] * 3;
          for (let q = 0; q < 3; q++) {
            if (P[v + q] < lo[q]) lo[q] = P[v + q];
            if (P[v + q] > hi[q]) hi[q] = P[v + q];
          }
        }
    const tr: [number, number, number] =
      mode === "merged" || !prims.length
        ? [0, 0, 0]
        : ([0, 1, 2].map((q) => Math.fround((lo[q] + hi[q]) / 2)) as [
            number,
            number,
            number,
          ]);
    let nodeTris = 0;
    const primitives = prims.map((p) => {
      const pos: number[] = [],
        nrm: number[] = [],
        tan: number[] = [],
        tex: number[] = [],
        idx: number[] = [];
      const weld = new Map<string, number>();
      const f = new Float32Array(12);
      const u = new Uint32Array(f.buffer);
      for (const t of p.tris) {
        for (let k = 0; k < 3; k++) {
          const v = TR[t * 3 + k] * 3;
          f[0] = P[v] - tr[0];
          f[1] = P[v + 1] - tr[1];
          f[2] = P[v + 2] - tr[2];
          f[3] = fn[t * 3];
          f[4] = fn[t * 3 + 1];
          f[5] = fn[t * 3 + 2];
          f[6] = tg[t * 4];
          f[7] = tg[t * 4 + 1];
          f[8] = tg[t * 4 + 2];
          f[9] = tg[t * 4 + 3];
          f[10] = UV[(t * 3 + k) * 2];
          f[11] = UV[(t * 3 + k) * 2 + 1];
          const key = u.join(",");
          let id = weld.get(key);
          if (id === undefined) {
            id = pos.length / 3;
            weld.set(key, id);
            pos.push(f[0], f[1], f[2]);
            nrm.push(f[3], f[4], f[5]);
            tan.push(f[6], f[7], f[8], f[9]);
            tex.push(f[10], f[11]);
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
        attributes: { POSITION, NORMAL, TANGENT, TEXCOORD_0 },
        indices,
        material,
        mode: 4,
      };
    });
    meshes.push({ name: nodeName, primitives });
    nodes.push({
      name: nodeName,
      mesh: meshes.length - 1,
      ...(tr.some((v) => v !== 0) ? { translation: tr } : {}),
    });
    nodeFacts.push({ name: nodeName, triangles: nodeTris, translation: tr });
  });

  const imgView = images.map((i) => addView(i.png));
  // a root node holds the parts, so the asset moves as one
  const rootIndex = nodes.length;
  const sceneNodes = mode === "merged" ? [0] : [rootIndex];
  if (mode !== "merged")
    nodes.push({
      name: uniqNode(name, nodeNames),
      children: nodes.map((_, i) => i),
    });
  const json = {
    asset: {
      version: "2.0",
      generator: "agent-art core3d glb",
      extras: {
        units: "metres",
        up: "+Y",
        front: "+Z",
        left: "+X",
      },
    },
    ...(extensionsUsed.size ? { extensionsUsed: [...extensionsUsed] } : {}),
    scene: 0,
    scenes: [{ name, nodes: sceneNodes }],
    nodes,
    meshes,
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
      name: MAP_NAMES[im.key],
      bufferView: imgView[i],
      mimeType: "image/png",
    })),
    textures: images.map((im, i) => ({
      name: MAP_NAMES[im.key],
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
  const floor = opts.texelFloor ?? 2;
  const lowest = layout.stats.densityRange[0] / 1000;
  if (lowest > 0 && lowest < floor)
    warnings.push(
      `texel density ${lowest.toFixed(2)} texels per mm in the thinnest chart, under the floor of ${floor} (asset ${(layout.density / 1000).toFixed(2)}): raise the unwrap's density or size, or split the maps`,
    );
  const facts: GlbFacts = {
    bytes: glb.byteLength,
    triangles,
    vertices,
    materials: matFacts,
    textures: images.map((im) => ({
      name: MAP_NAMES[im.key],
      width: S,
      height: S,
      bytes: im.png.byteLength,
    })),
    nodes: nodeFacts,
    box_mm: box,
    openEdges,
    samplers: [{ mag: LINEAR, min: LINEAR_MIPMAP_LINEAR }],
    hasTangents: true,
  };
  const ms = Math.round(performance.now() - t0);
  return {
    glb,
    facts,
    warnings,
    notes,
    reply: glbReply(facts, warnings, notes, opts.file, ms),
    ms,
  };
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

function glbReply(
  f: GlbFacts,
  warnings: string[],
  notes: string[],
  file: string | undefined,
  ms: number,
): string {
  const mats = f.materials
    .map((m) =>
      m.kind === "glass"
        ? `${m.name} (glass: alpha blend ${m.alpha}, tint ${m.tint}, transmission ${m.transmission}; ${fmtInt(m.triangles)} triangles)`
        : m.kind === "emissive"
          ? `${m.name} (emissive: map at strength ${m.emissiveStrength}; ${fmtInt(m.triangles)} triangles)`
          : `${m.name} (opaque; ${fmtInt(m.triangles)} triangles)`,
    )
    .join(", ");
  const tex = f.textures
    .map((t) => `${t.name} ${t.width} x ${t.height}`)
    .join(", ");
  const b = f.box_mm;
  const lines = [
    `glb${file ? ` ${file}` : ""}: ${(f.bytes / 1e6).toFixed(2)} MB, ${fmtInt(f.triangles)} triangles, ${fmtInt(f.vertices)} vertices, ${f.materials.length} materials, ${f.textures.length} textures; ${warnings.length ? `${warnings.length} warning(s)` : "no warnings"}`,
    `box ${b.size.join(" x ")} mm (x ${b.min[0]} to ${b.max[0]}, y ${b.min[1]} to ${b.max[1]}, z ${b.min[2]} to ${b.max[2]}); ${GLB_AXES}`,
    `materials: ${mats}`,
    `textures (PNG, LINEAR mip samplers, clamped): ${tex}`,
    `nodes: ${f.nodes.map((n) => `${n.name} ${fmtInt(n.triangles)} triangles`).join(", ")}${f.nodes.length > 1 ? " (each at the centre of its box, under one root)" : ""}`,
    `flat facet normals; tangents written (the bake's own UV frame, so the normal map reads as baked); open edges ${f.openEdges}`,
    ...warnings.map((w) => `WARNING: ${w}`),
    ...notes.map((n) => `note: ${n}`),
    `${ms} ms. Next: read it back with readGlb(bytes) to check it, or look at it with Studio.readMesh(file) in textured mode.`,
  ];
  return lines.join("\n");
}

// ------------------------------------------------------------------ reader

export interface GlbRead {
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
 * and tangents, every image decoding as a PNG. Gives the same facts as `writeGlb`.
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

  // nodes: world translation of each mesh node (translations only; rotation and scale are reported)
  const nodes: any[] = json.nodes ?? [];
  const parent = new Map<number, number>();
  nodes.forEach((n, i) => {
    for (const c of n.children ?? []) {
      if (!nodes[c]) problems.push(`node ${i} has a missing child ${c}`);
      parent.set(c, i);
    }
    if (n.rotation || n.scale || n.matrix)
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
  nodes.forEach((n, ni) => {
    if (n.mesh === undefined) return;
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
      for (const [att, wantW] of [
        ["NORMAL", 3],
        ["TANGENT", 4],
        ["TEXCOORD_0", 2],
      ] as const) {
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
          problems.push(`${what}: TEXCOORD_0 not finite`);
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
      else matTris[p.material] += nt;
      triangles += nt;
      vertices += vc;
      nodeTris += nt;
      world.push({ pos: Float32Array.from(pos), idx, tr });
    }
    nodeFacts.push({
      name: n.name ?? `node${ni}`,
      triangles: nodeTris,
      translation: [tr[0], tr[1], tr[2]],
    });
  });

  // textures and images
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
    if (im.mimeType !== "image/png")
      problems.push(`image ${i}: ${im.mimeType}, not image/png`);
    try {
      const png = decodePNG(data);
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
      f.alpha = c[3];
      f.tint = hexOf(c.slice(0, 3).map(linearToSrgb));
      f.transmission =
        m.extensions?.KHR_materials_transmission?.transmissionFactor ?? 0;
      if (m.alphaMode !== "BLEND")
        problems.push(`material ${i} is glass but not alpha blend`);
    }
    if (kind === "emissive")
      f.emissiveStrength = m.emissiveTexture
        ? (m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1)
        : 0;
    return f;
  });
  const samplers = ((json.samplers ?? []) as any[]).map((s) => ({
    mag: s.magFilter,
    min: s.minFilter,
  }));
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
  };
  const reply = [
    `glb read: ${problems.length ? `${problems.length} problem(s)` : "sound"}; ${(facts.bytes / 1e6).toFixed(2)} MB, ${fmtInt(triangles)} triangles, ${fmtInt(vertices)} vertices, ${matFacts.length} materials, ${texFacts.length} textures (${texFacts.map((t) => `${t.name} ${t.width} x ${t.height}`).join(", ")})`,
    `box ${facts.box_mm.size.join(" x ")} mm; nodes ${nodeFacts.map((n) => `${n.name} ${fmtInt(n.triangles)}`).join(", ")}; open edges ${facts.openEdges}`,
    ...problems.slice(0, 20).map((p) => `PROBLEM: ${p}`),
  ].join("\n");
  return { facts, problems, json, reply };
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
  return out;
}
